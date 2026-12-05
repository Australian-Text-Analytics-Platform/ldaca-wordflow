import { describe, expect, it } from 'vitest';
import { buildDedupeBodies } from '../../dedupe/dedupeModel';
import { buildSegmentBody } from '../../segment/segmentModel';
import {
  type DateBinsGrouping,
  type DateIntervalGrouping,
  dateBinCut,
  dateRangeSql,
  defaultStartDay,
  formatDay,
  formatMinute,
  groupBlockName,
  groupCountSql,
  MAX_GROUPS,
  momentFromMicros,
  parseMoment,
  toGroups,
  utcMoment,
} from '../../split-group/splitGroups';
import { buildGroupSummaryBody, defaultSummary } from '../../summarise/groupSummaryModel';
import type { BuilderInput } from '../builderTypes';

const input: BuilderInput = {
  id: 'node-1',
  name: 'posts',
  column: 'text',
  columns: [
    { name: 'id', kind: 'number' },
    { name: 'party', kind: 'text' },
    { name: 'text', kind: 'text' },
    { name: 'created', kind: 'date' },
  ],
};

describe('Data Builder request models (issues 148 to 151)', () => {
  it('builds segment requests, requiring a pattern and a fresh lead column', () => {
    const form = {
      unit: 'sentence' as const,
      pattern: '',
      lead: 'column' as const,
      leadColumn: 'speaker',
      name: '',
    };
    expect(buildSegmentBody(input, form)).toEqual({
      kind: 'segment',
      source_node_id: 'node-1',
      column: 'text',
      unit: 'sentence',
      name: undefined,
    });
    expect(buildSegmentBody(input, { ...form, unit: 'pattern' })).toBeNull();
    expect(
      buildSegmentBody(input, { ...form, unit: 'pattern', pattern: '^\\w+:', leadColumn: 'party' }),
    ).toBeNull();
    expect(buildSegmentBody(input, { ...form, unit: 'pattern', pattern: '^\\w+:' })).toMatchObject({
      lead: 'column',
      lead_column: 'speaker',
    });
    expect(
      buildSegmentBody(input, { ...form, unit: 'pattern', pattern: ',', lead: 'drop' }),
    ).toMatchObject({ lead: 'drop' });
  });

  it('summarises with cautious defaults: join the text, keep date ranges, leave the rest out', () => {
    expect(defaultSummary({ name: 'text', kind: 'text' }, 'text')).toBe('join_text');
    expect(defaultSummary({ name: 'created', kind: 'date' }, 'text')).toBe('earliest_latest');
    expect(defaultSummary({ name: 'id', kind: 'number' }, 'text')).toBe('leave');
    expect(
      buildGroupSummaryBody(input, { groupBy: [], choices: {}, separator: '\n\n', name: '' }),
    ).toBeNull();
    expect(
      buildGroupSummaryBody(input, {
        groupBy: ['party'],
        choices: { id: 'sum' },
        separator: ' | ',
        name: 'by party',
      }),
    ).toEqual({
      kind: 'group_summary',
      source_node_id: 'node-1',
      group_by: ['party'],
      summaries: [
        { column: 'id', summary: 'sum' },
        { column: 'text', summary: 'join_text', separator: ' | ' },
        { column: 'created', summary: 'earliest_latest' },
      ],
      name: 'by party',
    });
  });

  it('always compares the deduplicating column, plus any additional columns (issue 158)', () => {
    const form = { additional: [], nearText: false, ignoreLinks: true, name: '' };
    expect(buildDedupeBodies(input, form)).toEqual({
      kept: expect.objectContaining({
        columns: ['text'],
        near_text_column: null,
        ignore_links_mentions: false,
        output: 'kept',
        name: 'posts_deduplicated',
      }) as unknown,
      duplicates: expect.objectContaining({
        columns: ['text'],
        output: 'duplicates',
        name: 'posts_duplicates',
      }) as unknown,
    });
    // Additional columns follow the Data Block's order; "Select all" compares whole rows.
    expect(
      buildDedupeBodies(input, { ...form, additional: ['created', 'party', 'text', 'gone'] })?.kept,
    ).toMatchObject({ columns: ['text', 'party', 'created'] });
    expect(buildDedupeBodies(input, { ...form, nearText: true })?.kept).toMatchObject({
      columns: ['text'],
      near_text_column: 'text',
      ignore_links_mentions: true,
    });
    // Near-duplicate matching needs a text column, and a basis column is required.
    expect(
      buildDedupeBodies({ ...input, column: 'id' }, { ...form, nearText: true })?.kept,
    ).toMatchObject({ columns: ['id'], near_text_column: null });
    expect(buildDedupeBodies({ ...input, column: '' }, form)).toBeNull();
  });

  it('turns counted values, dates and ranges into filter groups', () => {
    expect(groupCountSql('n1', 'party', { kind: 'values' })).toContain('ORDER BY n DESC');
    // A category column lists its values in its own order, empty last (issue 318).
    expect(groupCountSql('n1', 'party', { kind: 'values' }, true)).toContain(
      'GROUP BY value ORDER BY value ASC NULLS LAST',
    );
    expect(
      toGroups('party', { kind: 'values' }, [
        { value: 'Labor', n: 2 },
        { value: null, n: 1 },
      ]),
    ).toEqual([
      {
        key: 'v:Labor',
        label: 'Labor',
        rows: 2,
        conditions: [{ column: 'party', operator: 'eq', value: 'Labor' }],
      },
      {
        key: '__null__',
        label: '(empty)',
        rows: 1,
        conditions: [{ column: 'party', operator: 'is_null' }],
      },
    ]);
    // One Data Block per month: ranges of 1 month, named by the month.
    expect(
      toGroups(
        'created',
        { kind: 'dateInterval', start: Date.UTC(2020, 0, 1), size: 1, unit: 'months' },
        [{ value: 11, n: 3 }],
      )[0],
    ).toMatchObject({
      label: '2020-12',
      conditions: [
        { operator: 'gte', value: '2020-12-01T00:00:00Z' },
        { operator: 'lt', value: '2021-01-01T00:00:00Z' },
      ],
    });
    const bins = toGroups('id', { kind: 'bins', count: 2, low: 0, high: 10 }, [
      { value: 0, n: 4 },
      { value: 1, n: 3 },
      { value: 2, n: 1 },
    ]);
    // The maximum (bin index 2) closes the last range instead of opening a third.
    expect(bins.map((group) => [group.label, group.rows])).toEqual([
      ['0 to under 5', 4],
      ['5 to 10', 4],
    ]);
    expect(bins[1]?.conditions[1]).toEqual({ column: 'id', operator: 'lte', value: 10 });
    // Ranges of a fixed size: the last one is named up to the highest value
    // in the data, not to the end of the range (Chao, 4 Dec 2026).
    const ranges = toGroups('id', { kind: 'interval', start: 0, size: 10, max: 93 }, [
      { value: 0, n: 2 },
      { value: 9, n: 5 },
    ]);
    expect(ranges.map((group) => group.label)).toEqual(['0 to under 10', '90 to 93']);
    expect(ranges[1]?.conditions).toEqual([
      { column: 'id', operator: 'gte', value: 90 },
      { column: 'id', operator: 'lt', value: 100 },
    ]);
    // A highest value on the start of its range names the range by itself.
    expect(
      toGroups('id', { kind: 'interval', start: 0, size: 10, max: 90 }, [{ value: 9, n: 1 }])[0]
        ?.label,
    ).toBe('90');
    // Without the highest value the range keeps its full name.
    expect(
      toGroups('id', { kind: 'interval', start: 0, size: 10 }, [{ value: 9, n: 1 }])[0]?.label,
    ).toBe('90 to under 100');
    expect(MAX_GROUPS).toBe(50);
  });

  it('makes group names safe for Data Block names', () => {
    expect(groupBlockName('posts', 'a/b..c\u0007')).toBe('posts · a-b.c');
    expect(groupBlockName('posts', '   ')).toBe('posts · (blank)');
  });

  it('splits elapsed time into steps of minutes, selected by Filter (issue 324)', () => {
    expect(groupCountSql('n1', 'start', { kind: 'elapsed', minutes: 5 })).toContain(
      'FLOOR(CAST("start" AS BIGINT) / 300000000)',
    );
    const groups = toGroups('start', { kind: 'elapsed', minutes: 5 }, [
      { value: 1, n: 3 },
      { value: 12, n: 1 },
    ]);
    expect(groups.map((group) => group.label)).toEqual([
      '5:00 to under 10:00',
      '1:00:00 to under 1:05:00',
    ]);
    expect(groups[0]?.conditions).toEqual([
      { column: 'start', operator: 'gte', value: '5:00' },
      { column: 'start', operator: 'lt', value: '10:00' },
    ]);
  });

  it('reads typed and counted dates as UTC moments', () => {
    expect(utcMoment(1990, 7)).toBe(Date.UTC(1990, 6, 1));
    expect(utcMoment(2024, 2, 29, 9, 15)).toBe(Date.UTC(2024, 1, 29, 9, 15));
    // Not real: 29 February 2023, month 13, year 0, half a year.
    expect(utcMoment(2023, 2, 29)).toBeNull();
    expect(utcMoment(1990, 13)).toBeNull();
    expect(utcMoment(0, 1)).toBeNull();
    expect(utcMoment(1990.5, 1)).toBeNull();
    // Years below 100 are not read as 19xx.
    expect(formatDay(utcMoment(45, 3, 15) ?? 0)).toBe('0045-03-15');

    expect(parseMoment('2024-01-05')).toBe(Date.UTC(2024, 0, 5));
    expect(parseMoment('2024-01-05', '09:15')).toBe(Date.UTC(2024, 0, 5, 9, 15));
    expect(parseMoment('2024-01-05', '09:15:30')).toBe(Date.UTC(2024, 0, 5, 9, 15));
    expect(parseMoment('', '09:15')).toBeNull();
    expect(parseMoment('2024-02-30')).toBeNull();
    expect(parseMoment('2024-01-05', '')).toBeNull();

    // The column's first and last moments arrive as microseconds since 1970.
    expect(dateRangeSql('n1', 'date')).toBe(
      'SELECT MIN(CAST(CAST("date" AS TIMESTAMP) AS BIGINT)) AS low, MAX(CAST(CAST("date" AS TIMESTAMP) AS BIGINT)) AS high FROM "n1"',
    );
    expect(momentFromMicros(1_704_446_100_000_000n)).toBe(Date.UTC(2024, 0, 5, 9, 15));
    expect(momentFromMicros(-1)).toBe(-1);
    expect(momentFromMicros(null)).toBeNull();
    expect(momentFromMicros(undefined)).toBeNull();
    expect(formatMinute(Date.UTC(2024, 0, 5, 9, 15, 59))).toBe('2024-01-05 09:15');

    // Ranges start on the first day of the data; weeks on the Monday before it.
    const friday = Date.UTC(2024, 0, 5, 9, 15);
    expect(defaultStartDay(friday, 'days')).toBe('2024-01-05');
    expect(defaultStartDay(friday, 'minutes')).toBe('2024-01-05');
    expect(defaultStartDay(friday, 'weeks')).toBe('2024-01-01');
    expect(defaultStartDay(Date.UTC(2024, 0, 1), 'weeks')).toBe('2024-01-01');
    expect(defaultStartDay(Date.UTC(2024, 0, 7, 23, 59), 'weeks')).toBe('2024-01-01');
  });

  it('splits dates into ranges of years from a start, with earlier dates as one group', () => {
    const everyFiveYears: DateIntervalGrouping = {
      kind: 'dateInterval',
      start: Date.UTC(1990, 0, 1),
      size: 5,
      unit: 'years',
    };
    // Months are counted from year 0: January 1990 is 1990 * 12, and a range is 60 months.
    expect(groupCountSql('n1', 'date', everyFiveYears)).toContain(
      'CASE WHEN (EXTRACT(YEAR FROM "date") * 12 + EXTRACT(MONTH FROM "date") - 1) < 23880 THEN -1 ELSE FLOOR(((EXTRACT(YEAR FROM "date") * 12 + EXTRACT(MONTH FROM "date") - 1) - 23880) / 60) END AS value',
    );
    const groups = toGroups('date', everyFiveYears, [
      { value: -1, n: 7 },
      { value: 0, n: 4 },
      { value: 2, n: 1 },
      { value: null, n: 2 },
    ]);
    expect(groups.map((group) => [group.label, group.rows])).toEqual([
      ['Before 1990', 7],
      ['1990 to 1994', 4],
      ['2000 to 2004', 1],
      ['(empty)', 2],
    ]);
    expect(groups[0]?.conditions).toEqual([
      { column: 'date', operator: 'lt', value: '1990-01-01T00:00:00Z' },
    ]);
    expect(groups[1]?.conditions).toEqual([
      { column: 'date', operator: 'gte', value: '1990-01-01T00:00:00Z' },
      { column: 'date', operator: 'lt', value: '1995-01-01T00:00:00Z' },
    ]);
    expect(new Set(groups.map((group) => group.key)).size).toBe(4);

    // The last range is named up to the last date in the data, here 20 January
    // 2026, and still selects its whole range (Chao, 4 Dec 2026).
    const toTheData = toGroups('date', { ...everyFiveYears, last: Date.UTC(2026, 0, 20) }, [
      { value: 6, n: 4 },
      { value: 7, n: 9 },
    ]);
    expect(toTheData.map((group) => group.label)).toEqual(['2020 to 2024', '2025 to 2026']);
    expect(toTheData[1]?.conditions).toEqual([
      { column: 'date', operator: 'gte', value: '2025-01-01T00:00:00Z' },
      { column: 'date', operator: 'lt', value: '2030-01-01T00:00:00Z' },
    ]);
    expect(
      toGroups('date', { ...everyFiveYears, last: Date.UTC(2025, 5, 1) }, [{ value: 7, n: 9 }])[0]
        ?.label,
    ).toBe('2025');

    // One year at a time is named by the year alone.
    expect(toGroups('date', { ...everyFiveYears, size: 1 }, [{ value: 3, n: 1 }])[0]?.label).toBe(
      '1993',
    );
    // Years that do not start in January are named by month: financial years.
    const financialYears = toGroups(
      'date',
      { ...everyFiveYears, start: Date.UTC(1990, 6, 1), size: 1, last: Date.UTC(1992, 1, 3) },
      [
        { value: -1, n: 1 },
        { value: 0, n: 1 },
        { value: 1, n: 1 },
      ],
    );
    expect(financialYears.map((group) => group.label)).toEqual([
      'Before 1990-07',
      '1990-07 to 1991-06',
      '1991-07 to 1992-02',
    ]);
    expect(financialYears[1]?.conditions).toEqual([
      { column: 'date', operator: 'gte', value: '1990-07-01T00:00:00Z' },
      { column: 'date', operator: 'lt', value: '1991-07-01T00:00:00Z' },
    ]);
  });

  it('splits dates into ranges of months from a start month', () => {
    const everyFourMonths: DateIntervalGrouping = {
      kind: 'dateInterval',
      start: Date.UTC(1990, 10, 1),
      size: 4,
      unit: 'months',
    };
    expect(groupCountSql('n1', 'date', everyFourMonths)).toContain('- 23890) / 4)');
    const groups = toGroups('date', everyFourMonths, [
      { value: 0, n: 2 },
      { value: 1, n: 5 },
    ]);
    // A range may run over the end of a year.
    expect(groups.map((group) => group.label)).toEqual([
      '1990-11 to 1991-02',
      '1991-03 to 1991-06',
    ]);
    expect(groups[0]?.conditions).toEqual([
      { column: 'date', operator: 'gte', value: '1990-11-01T00:00:00Z' },
      { column: 'date', operator: 'lt', value: '1991-03-01T00:00:00Z' },
    ]);

    // Nothing is counted until the start and length are usable.
    for (const invalid of [{ size: 0 }, { size: 2.5 }, { start: Number.NaN }]) {
      expect(groupCountSql('n1', 'date', { ...everyFourMonths, ...invalid })).toBeNull();
    }
  });

  it('splits dates into ranges of weeks and days from a start day', () => {
    const weekly: DateIntervalGrouping = {
      kind: 'dateInterval',
      start: Date.UTC(2024, 0, 1),
      size: 1,
      unit: 'weeks',
      last: Date.UTC(2024, 0, 17, 22, 40),
    };
    // Whole minutes since 1970, whatever the column's own type: 1 January 2024
    // is minute 28,401,120 and a week is 10,080 minutes.
    expect(groupCountSql('n1', 'when', weekly)).toContain(
      'CASE WHEN FLOOR(CAST(CAST("when" AS TIMESTAMP) AS BIGINT) / 60000000) < 28401120 THEN -1 ELSE FLOOR((FLOOR(CAST(CAST("when" AS TIMESTAMP) AS BIGINT) / 60000000) - 28401120) / 10080) END AS value',
    );
    const weeks = toGroups('when', weekly, [
      { value: -1, n: 3 },
      { value: 0, n: 8 },
      { value: 2, n: 5 },
    ]);
    expect(weeks.map((group) => group.label)).toEqual([
      'Before 2024-01-01',
      '2024-01-01 to 2024-01-07',
      // Up to the last day in the data.
      '2024-01-15 to 2024-01-17',
    ]);
    expect(weeks[0]?.conditions).toEqual([
      { column: 'when', operator: 'lt', value: '2024-01-01T00:00:00Z' },
    ]);
    expect(weeks[1]?.conditions).toEqual([
      { column: 'when', operator: 'gte', value: '2024-01-01T00:00:00Z' },
      { column: 'when', operator: 'lt', value: '2024-01-08T00:00:00Z' },
    ]);

    // One day at a time is named by the day alone.
    const daily = toGroups('when', { ...weekly, unit: 'days' }, [{ value: 4, n: 1 }]);
    expect(daily[0]).toMatchObject({
      label: '2024-01-05',
      conditions: [
        { operator: 'gte', value: '2024-01-05T00:00:00Z' },
        { operator: 'lt', value: '2024-01-06T00:00:00Z' },
      ],
    });
    expect(
      toGroups('when', { ...weekly, unit: 'days', size: 10 }, [{ value: 0, n: 1 }])[0]?.label,
    ).toBe('2024-01-01 to 2024-01-10');
  });

  it('splits dates and times into ranges of hours and minutes', () => {
    const quarterHours: DateIntervalGrouping = {
      kind: 'dateInterval',
      start: Date.UTC(2024, 0, 5, 9, 0),
      size: 15,
      unit: 'minutes',
      last: Date.UTC(2024, 0, 5, 9, 36, 12),
    };
    expect(groupCountSql('n1', 'when', quarterHours)).toContain('- 28407420) / 15)');
    const groups = toGroups('when', quarterHours, [
      { value: -1, n: 1 },
      { value: 0, n: 4 },
      { value: 2, n: 2 },
    ]);
    expect(groups.map((group) => group.label)).toEqual([
      'Before 2024-01-05 09:00',
      '2024-01-05 09:00 to 09:14',
      // Up to the last minute in the data.
      '2024-01-05 09:30 to 09:36',
    ]);
    expect(groups[1]?.conditions).toEqual([
      { column: 'when', operator: 'gte', value: '2024-01-05T09:00:00Z' },
      { column: 'when', operator: 'lt', value: '2024-01-05T09:15:00Z' },
    ]);

    // One hour or one minute is named by its start.
    const hourly: DateIntervalGrouping = { ...quarterHours, size: 1, unit: 'hours' };
    expect(toGroups('when', hourly, [{ value: 0, n: 1 }])[0]).toMatchObject({
      label: '2024-01-05 09:00',
      conditions: [
        { operator: 'gte', value: '2024-01-05T09:00:00Z' },
        { operator: 'lt', value: '2024-01-05T10:00:00Z' },
      ],
    });
    expect(toGroups('when', { ...quarterHours, size: 1 }, [{ value: 20, n: 1 }])[0]?.label).toBe(
      '2024-01-05 09:20',
    );
    // A range that ends on another day says so.
    expect(
      toGroups('when', { ...hourly, size: 24, last: undefined }, [{ value: 0, n: 1 }])[0]?.label,
    ).toBe('2024-01-05 09:00 to 2024-01-06 08:59');
  });

  it('splits the full range of dates into equal time ranges', () => {
    // 1 to 10 January 2020 with no time of day is ten days: 3, 4 and 3 days.
    const thirds: DateBinsGrouping = {
      kind: 'dateBins',
      count: 3,
      low: Date.UTC(2020, 0, 1),
      high: Date.UTC(2020, 0, 10),
      withTime: false,
    };
    expect(dateBinCut(thirds)).toBe('days');
    const sql = groupCountSql('n1', 'date', thirds);
    const minute = 'FLOOR(CAST(CAST("date" AS TIMESTAMP) AS BIGINT) / 60000000)';
    // 4 and 8 January 2020 as minutes since 1970.
    expect(sql).toContain(
      `CASE WHEN "date" IS NULL THEN NULL WHEN ${minute} < 26301600 THEN 0 WHEN ${minute} < 26307360 THEN 1 ELSE 2 END AS value`,
    );
    const groups = toGroups('date', thirds, [
      { value: 0, n: 3 },
      { value: 1, n: 4 },
      { value: 2, n: 3 },
      { value: null, n: 1 },
    ]);
    expect(groups.map((group) => group.label)).toEqual([
      '2020-01-01 to 2020-01-03',
      '2020-01-04 to 2020-01-07',
      '2020-01-08 to 2020-01-10',
      '(empty)',
    ]);
    // The last range ends after the last day, so a date and time on it is kept.
    expect(groups[2]?.conditions).toEqual([
      { column: 'date', operator: 'gte', value: '2020-01-08T00:00:00Z' },
      { column: 'date', operator: 'lt', value: '2020-01-11T00:00:00Z' },
    ]);

    // Fewer days than ranges: one range per day, named by the day.
    const twoDays: DateBinsGrouping = {
      ...thirds,
      count: 5,
      low: Date.UTC(2019, 11, 31),
      high: Date.UTC(2020, 0, 1),
    };
    expect(
      toGroups('date', twoDays, [
        { value: 0, n: 1 },
        { value: 1, n: 1 },
      ]).map((group) => group.label),
    ).toEqual(['2019-12-31', '2020-01-01']);
    // One range is the whole column.
    expect(groupCountSql('n1', 'date', { ...thirds, count: 1 })).toContain(
      'CASE WHEN "date" IS NULL THEN NULL ELSE 0 END',
    );
    expect(groupCountSql('n1', 'date', { ...thirds, count: 0 })).toBeNull();
    expect(groupCountSql('n1', 'date', { ...thirds, low: Number.NaN })).toBeNull();
    expect(dateBinCut({ ...thirds, count: 0 })).toBeNull();
  });

  it('cuts short equal time ranges of a date and time column to the minute', () => {
    // 09:00 to 10:59 on one day is 120 minutes: four ranges of 30.
    const halfHours: DateBinsGrouping = {
      kind: 'dateBins',
      count: 4,
      low: Date.UTC(2024, 0, 5, 9, 0, 20),
      high: Date.UTC(2024, 0, 5, 10, 59, 59),
      withTime: true,
    };
    expect(dateBinCut(halfHours)).toBe('minutes');
    const groups = toGroups('when', halfHours, [
      { value: 0, n: 1 },
      { value: 3, n: 1 },
    ]);
    expect(groups.map((group) => group.label)).toEqual([
      '2024-01-05 09:00 to 09:29',
      '2024-01-05 10:30 to 10:59',
    ]);
    expect(groups[1]?.conditions).toEqual([
      { column: 'when', operator: 'gte', value: '2024-01-05T10:30:00Z' },
      { column: 'when', operator: 'lt', value: '2024-01-05T11:00:00Z' },
    ]);
    // Ranges of a month or more each are cut in whole days instead.
    expect(dateBinCut({ ...halfHours, high: Date.UTC(2024, 4, 5), count: 4 })).toBe('days');
    expect(dateBinCut({ ...halfHours, high: Date.UTC(2024, 4, 5), count: 5 })).toBe('minutes');
  });
});
