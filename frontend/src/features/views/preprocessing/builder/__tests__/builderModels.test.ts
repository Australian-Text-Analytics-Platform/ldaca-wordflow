import { describe, expect, it } from 'vitest';
import { buildDedupeBodies } from '../../dedupe/dedupeModel';
import { buildSegmentBody } from '../../segment/segmentModel';
import {
  canCombineGroups,
  combineValueGroups,
  mergeGroups,
  mergeScope,
  madeUnder,
  nameGroups,
  pairNameScope,
  pairNamesKept,
  renameGroup,
  withMadeUnder,
  removeValueFromGroup,
  renameValueGroup,
  splitValueGroup,
  groupBlockName,
  toPairGroups,
  tooManyGroupsMessage,
} from '../../split-group/groupCombine';
import {
  type DateBinsGrouping,
  type DateIntervalGrouping,
  type GroupColumnSpec,
  dateBinCut,
  dateIntervalCount,
  formatDay,
  formatMinute,
  equalRangeCount,
  formatNumber,
  MAX_GROUPS,
  momentFromMicros,
  numberIntervalCount,
  parseMoment,
  roundDateStart,
  roundNumberStart,
  suggestDateLength,
  suggestElapsedMinutes,
  suggestNumberSize,
  toGroups,
  utcMoment,
} from '../../split-group/splitGroups';
import {
  dateRangeSql,
  elapsedRangeSql,
  groupCountSql,
  groupPairCountSql,
} from '../../split-group/groupSql';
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
    // Large numbers keep their names apart: dates written as whole numbers,
    // 20260101 to 20260424, in five ranges (Chao, 8 Dec 2026). To six
    // significant digits two ranges were both named 20260200.
    const dates = { kind: 'bins', count: 5, low: 20260101, high: 20260424 } as const;
    const counted = [
      { value: 0, n: 149 },
      { value: 1, n: 111 },
      { value: 3, n: 122 },
      { value: 4, n: 117 },
      { value: 5, n: 1 },
    ];
    expect(toGroups('date', dates, counted).map((group) => [group.label, group.rows])).toEqual([
      ['20260101 to under 20260165.6', 149],
      ['20260165.6 to under 20260230.2', 111],
      ['20260294.8 to under 20260359.4', 122],
      ['20260359.4 to 20260424', 118],
    ]);
    // A column of whole numbers is cut at whole numbers: 324 of them in
    // ranges of 65 or 64, one range per row of the count.
    const whole = toGroups('date', { ...dates, whole: true }, counted.slice(0, 4));
    expect(whole.map((group) => group.label)).toEqual([
      '20260101 to under 20260166',
      '20260166 to under 20260231',
      '20260295 to under 20260360',
      '20260360 to 20260424',
    ]);
    expect(whole[2]?.conditions).toEqual([
      { column: 'date', operator: 'gte', value: 20260295 },
      { column: 'date', operator: 'lt', value: 20260360 },
    ]);
    expect(whole[3]?.conditions[1]).toEqual({ column: 'date', operator: 'lte', value: 20260424 });
    expect(groupCountSql('n', 'date', { ...dates, whole: true }, false)).toContain(
      'CASE WHEN "date" IS NULL THEN NULL WHEN "date" < 20260166 THEN 0 WHEN "date" < 20260231 THEN 1 WHEN "date" < 20260295 THEN 2 WHEN "date" < 20260360 THEN 3 ELSE 4 END',
    );
    expect(equalRangeCount({ ...dates, whole: true })).toBe(5);
    // Fewer whole numbers than ranges asked for: one range per number, each
    // named by its number.
    const few = { kind: 'bins', count: 5, low: 1, high: 3, whole: true } as const;
    expect(equalRangeCount(few)).toBe(3);
    expect(
      toGroups('n', few, [
        { value: 0, n: 2 },
        { value: 1, n: 1 },
        { value: 2, n: 4 },
      ]).map((group) => group.label),
    ).toEqual(['1', '2', '3']);
    expect(equalRangeCount({ kind: 'values' })).toBeNull();
    // A number keeps its whole part and two decimals, or the decimals of its range's size.
    expect(formatNumber(20260165.6)).toBe('20260165.6');
    expect(formatNumber(1234.5678)).toBe('1234.57');
    expect(formatNumber(0.30000000000000004, 0.1)).toBe('0.3');
    expect(formatNumber(100.0004, 0.0001)).toBe('100.0004');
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
  });

  it('starts ranges on a round boundary until a start is typed (issue 543)', () => {
    const start = (first: number, size: number, unit: DateIntervalGrouping['unit']) =>
      formatMinute(roundDateStart(first, size, unit));
    // Years: a year divisible by the length, so 10 years are decades.
    const march1901 = Date.UTC(1901, 2, 14);
    expect(start(march1901, 10, 'years')).toBe('1900-01-01 00:00');
    expect(start(march1901, 1, 'years')).toBe('1901-01-01 00:00');
    expect(start(Date.UTC(1996, 2, 12), 5, 'years')).toBe('1995-01-01 00:00');
    expect(start(Date.UTC(1996, 2, 12), 100, 'years')).toBe('1900-01-01 00:00');
    // Year 0 is not a year: the column's own first year instead.
    expect(formatDay(roundDateStart(utcMoment(45, 3, 15) ?? 0, 100, 'years'))).toBe('0045-01-01');
    // Months: calendar quarters and half years; a length that does not divide
    // the year starts in the column's first month.
    const february2023 = Date.UTC(2023, 1, 20);
    expect(start(february2023, 3, 'months')).toBe('2023-01-01 00:00');
    expect(start(Date.UTC(2023, 7, 20), 3, 'months')).toBe('2023-07-01 00:00');
    expect(start(Date.UTC(2023, 7, 20), 6, 'months')).toBe('2023-07-01 00:00');
    expect(start(february2023, 1, 'months')).toBe('2023-02-01 00:00');
    expect(start(february2023, 5, 'months')).toBe('2023-02-01 00:00');
    // Weeks start on the Monday on or before the first day; days on that day.
    const friday = Date.UTC(2024, 0, 5, 9, 13);
    expect(start(friday, 1, 'weeks')).toBe('2024-01-01 00:00');
    expect(start(Date.UTC(2024, 0, 1), 1, 'weeks')).toBe('2024-01-01 00:00');
    expect(start(Date.UTC(2024, 0, 7, 23, 59), 2, 'weeks')).toBe('2024-01-01 00:00');
    expect(start(friday, 1, 'days')).toBe('2024-01-05 00:00');
    expect(start(friday, 10, 'days')).toBe('2024-01-05 00:00');
    // Hours are counted from midnight, minutes from the hour.
    expect(start(friday, 6, 'hours')).toBe('2024-01-05 06:00');
    expect(start(friday, 1, 'hours')).toBe('2024-01-05 09:00');
    expect(start(friday, 15, 'minutes')).toBe('2024-01-05 09:00');
    expect(start(Date.UTC(2024, 0, 5, 9, 47), 15, 'minutes')).toBe('2024-01-05 09:45');
    expect(start(friday, 1, 'minutes')).toBe('2024-01-05 09:13');
    // A length that is not usable yet rounds as a length of 1.
    expect(start(march1901, Number.NaN, 'years')).toBe('1901-01-01 00:00');

    // Numbers: the multiple of the size at or below the lowest value.
    expect(roundNumberStart(18, 10)).toBe(10);
    expect(roundNumberStart(1901, 10)).toBe(1900);
    expect(roundNumberStart(3, 500)).toBe(0);
    expect(roundNumberStart(0.02, 0.1)).toBe(0);
    expect(roundNumberStart(0.3, 0.1)).toBe(0.3);
    expect(roundNumberStart(-7, 5)).toBe(-10);
    expect(roundNumberStart(20, 10)).toBe(20);
    expect(roundNumberStart(Number.NaN, 10)).toBe(0);
  });

  it('suggests the finest length that gives at most 12 groups (issue 543)', () => {
    const length = (first: number, last: number, hasTime = false, limit?: number) => {
      const { size, unit } = suggestDateLength(first, last, hasTime, limit);
      return `${String(size)} ${unit}`;
    };
    // The examples agreed with Chao on 7 Dec 2026.
    // A hundred years of Hansard: decades.
    expect(length(Date.UTC(1901, 4, 9), Date.UTC(2000, 11, 7))).toBe('10 years');
    expect(length(Date.UTC(1996, 2, 12), Date.UTC(2025, 10, 28))).toBe('5 years');
    expect(length(Date.UTC(2010, 0, 4), Date.UTC(2019, 11, 20))).toBe('1 years');
    expect(length(Date.UTC(2021, 0, 4), Date.UTC(2023, 11, 20))).toBe('3 months');
    expect(length(Date.UTC(2023, 0, 9), Date.UTC(2024, 5, 28))).toBe('3 months');
    // 24 days of election posts, Thursday to Saturday: Monday weeks.
    expect(length(Date.UTC(2024, 9, 3), Date.UTC(2024, 9, 26))).toBe('1 weeks');
    expect(length(Date.UTC(2024, 9, 3, 8), Date.UTC(2024, 9, 26, 21), true)).toBe('1 weeks');
    expect(length(Date.UTC(2024, 9, 3), Date.UTC(2024, 9, 7))).toBe('1 days');
    expect(length(Date.UTC(2024, 9, 3, 8), Date.UTC(2024, 9, 7, 21), true)).toBe('1 days');
    expect(length(Date.UTC(2024, 0, 5, 9, 13), Date.UTC(2024, 0, 6, 22, 40), true)).toBe('6 hours');
    // Shorter still, down to the minute; never for a column with no time of day.
    expect(length(Date.UTC(2024, 0, 5, 9, 13), Date.UTC(2024, 0, 5, 11, 40), true)).toBe(
      '15 minutes',
    );
    expect(length(Date.UTC(2024, 0, 5, 9, 13), Date.UTC(2024, 0, 5, 9, 20), true)).toBe(
      '1 minutes',
    );
    expect(length(Date.UTC(2024, 0, 5), Date.UTC(2024, 0, 5))).toBe('1 days');
    // The groups are counted from the round start: three years that begin in
    // February touch 13 calendar quarters, one too many.
    expect(length(Date.UTC(2021, 1, 15), Date.UTC(2024, 1, 14))).toBe('1 years');
    // Longer than the ladder: its longest step.
    expect(length(Date.UTC(200, 0, 1), Date.UTC(2024, 0, 1))).toBe('100 years');
    // A smaller limit (a second column is in the split, issue 544) gives longer ranges.
    expect(length(Date.UTC(1901, 4, 9), Date.UTC(2000, 11, 7), false, 8)).toBe('20 years');
    expect(length(Date.UTC(1901, 4, 9), Date.UTC(2000, 11, 7), false, 0)).toBe('100 years');

    // How many ranges an interval spans, with the dates before a later start as one more.
    const decades: DateIntervalGrouping = {
      kind: 'dateInterval',
      start: Date.UTC(1900, 0, 1),
      size: 10,
      unit: 'years',
      first: Date.UTC(1901, 4, 9),
      last: Date.UTC(2000, 11, 7),
    };
    expect(dateIntervalCount(decades)).toBe(11);
    expect(dateIntervalCount({ ...decades, start: Date.UTC(1950, 0, 1) })).toBe(7);
    expect(dateIntervalCount({ ...decades, last: undefined })).toBeNull();
    expect(dateIntervalCount({ ...decades, size: 0 })).toBeNull();
    expect(
      dateIntervalCount({
        kind: 'dateInterval',
        start: Date.UTC(2024, 8, 30),
        size: 1,
        unit: 'weeks',
        last: Date.UTC(2024, 9, 26),
      }),
    ).toBe(4);
  });

  it('suggests a round size for number ranges and a step for elapsed time (issue 543)', () => {
    // The examples agreed with Chao on 7 Dec 2026, each with its round start.
    const suggestion = (low: number, high: number, whole: boolean, limit?: number) => {
      const size = suggestNumberSize(low, high, whole, limit);
      return `${String(size)} from ${String(roundNumberStart(low, size))}`;
    };
    expect(suggestion(18, 94, true)).toBe('10 from 10');
    expect(suggestion(1901, 2001, true)).toBe('10 from 1900');
    expect(suggestion(3, 4812, true)).toBe('500 from 0');
    expect(suggestion(0.02, 0.97, false)).toBe('0.1 from 0');
    // A whole number column never gets a size below 1.
    expect(suggestion(1, 5, true)).toBe('1 from 1');
    expect(suggestion(1, 5, false)).toBe('0.5 from 1');
    expect(suggestion(0, 23, true)).toBe('2 from 0');
    expect(suggestion(-40, 35, false)).toBe('10 from -40');
    expect(suggestion(0.001, 0.0041, false)).toBe('0.0005 from 0.001');
    // One value, or nothing to measure: 1.
    expect(suggestNumberSize(7, 7, true)).toBe(1);
    expect(suggestNumberSize(Number.NaN, 7, true)).toBe(1);
    // A smaller limit gives wider ranges.
    expect(suggestion(18, 94, true, 4)).toBe('50 from 0');
    expect(numberIntervalCount(10, 10, 94)).toBe(9);
    expect(numberIntervalCount(0, 0.1, 0.97)).toBe(10);
    expect(numberIntervalCount(0, 0, 5)).toBeNull();

    // Elapsed time, in minutes from 0:00: 1, 5, 10, 15, 30 or 60.
    expect(suggestElapsedMinutes(9)).toBe(1);
    expect(suggestElapsedMinutes(45)).toBe(5);
    expect(suggestElapsedMinutes(95)).toBe(10);
    expect(suggestElapsedMinutes(170)).toBe(15);
    expect(suggestElapsedMinutes(300)).toBe(30);
    expect(suggestElapsedMinutes(600)).toBe(60);
    expect(suggestElapsedMinutes(6000)).toBe(60);
    expect(suggestElapsedMinutes(Number.NaN)).toBe(5);
    expect(elapsedRangeSql('n1', 'start')).toBe(
      'SELECT MIN(CAST("start" AS BIGINT)) AS low, MAX(CAST("start" AS BIGINT)) AS high FROM "n1"',
    );
  });

  it('names the first and last ranges by the data and marks a short one (issue 543)', () => {
    // Decades of a column that runs from May 1901 to December 2000.
    const decades: DateIntervalGrouping = {
      kind: 'dateInterval',
      start: Date.UTC(1900, 0, 1),
      size: 10,
      unit: 'years',
      first: Date.UTC(1901, 4, 9),
      last: Date.UTC(2000, 11, 7),
    };
    const groups = toGroups('date', decades, [
      { value: 0, n: 3 },
      { value: 1, n: 5 },
      { value: 10, n: 2 },
    ]);
    expect(groups.map((group) => group.label)).toEqual([
      '1901 to 1909 (9 years)',
      '1910 to 1919',
      '2000 (1 year)',
    ]);
    // The Filter still selects the whole range.
    expect(groups[0]?.conditions).toEqual([
      { column: 'date', operator: 'gte', value: '1900-01-01T00:00:00Z' },
      { column: 'date', operator: 'lt', value: '1910-01-01T00:00:00Z' },
    ]);
    // A range of length 1 has one name and no mark, whatever part of it the data holds.
    expect(
      toGroups('date', { ...decades, start: Date.UTC(1901, 0, 1), size: 1 }, [
        { value: 0, n: 3 },
        { value: 99, n: 1 },
      ]).map((group) => group.label),
    ).toEqual(['1901', '2000']);
    // Calendar quarters of a column from 20 February to 9 August 2023.
    const quarters: DateIntervalGrouping = {
      kind: 'dateInterval',
      start: Date.UTC(2023, 0, 1),
      size: 3,
      unit: 'months',
      first: Date.UTC(2023, 1, 20),
      last: Date.UTC(2023, 7, 9),
    };
    expect(
      toGroups('date', quarters, [
        { value: 0, n: 1 },
        { value: 1, n: 1 },
        { value: 2, n: 1 },
      ]).map((group) => group.label),
    ).toEqual([
      '2023-02 to 2023-03 (2 months)',
      '2023-04 to 2023-06',
      '2023-07 to 2023-08 (2 months)',
    ]);
    // Monday weeks of 21 days from a Thursday: four groups, the ends short (Chao, 7 Dec 2026).
    const weeks: DateIntervalGrouping = {
      kind: 'dateInterval',
      start: Date.UTC(2026, 10, 2),
      size: 1,
      unit: 'weeks',
      first: Date.UTC(2026, 10, 5, 8, 30),
      last: Date.UTC(2026, 10, 25, 19, 5),
    };
    expect(
      toGroups('when', weeks, [
        { value: 0, n: 1 },
        { value: 1, n: 1 },
        { value: 2, n: 1 },
        { value: 3, n: 1 },
      ]).map((group) => group.label),
    ).toEqual([
      '2026-11-05 to 2026-11-08 (4 days)',
      '2026-11-09 to 2026-11-15',
      '2026-11-16 to 2026-11-22',
      '2026-11-23 to 2026-11-25 (3 days)',
    ]);
    // Everything in one range: named from the first date to the last.
    expect(
      toGroups('when', { ...weeks, size: 4 }, [{ value: 0, n: 4 }]).map((group) => group.label),
    ).toEqual(['2026-11-05 to 2026-11-25 (21 days)']);
    // Six hours at a time: the ends say how long they are.
    const sixHours: DateIntervalGrouping = {
      kind: 'dateInterval',
      start: Date.UTC(2024, 0, 5, 6),
      size: 6,
      unit: 'hours',
      first: Date.UTC(2024, 0, 5, 9, 13),
      last: Date.UTC(2024, 0, 6, 20, 59),
    };
    expect(
      toGroups('when', sixHours, [
        { value: 0, n: 1 },
        { value: 1, n: 1 },
        { value: 6, n: 1 },
      ]).map((group) => group.label),
    ).toEqual([
      '2024-01-05 09:13 to 11:59 (2 h 47 min)',
      '2024-01-05 12:00 to 17:59',
      '2024-01-06 18:00 to 20:59 (3 hours)',
    ]);
    // A start typed after the first date: the earlier dates are one group, and
    // the first range has its full name.
    expect(
      toGroups('date', { ...decades, start: Date.UTC(1950, 0, 1) }, [
        { value: -1, n: 9 },
        { value: 0, n: 1 },
      ]).map((group) => group.label),
    ).toEqual(['Before 1950', '1950 to 1959']);

    // Numbers: the first range is named from the lowest value.
    const ages = toGroups('id', { kind: 'interval', start: 10, size: 10, min: 18, max: 94 }, [
      { value: 0, n: 2 },
      { value: 1, n: 5 },
      { value: 8, n: 1 },
    ]);
    expect(ages.map((group) => group.label)).toEqual([
      '18 to under 20',
      '20 to under 30',
      '90 to 94',
    ]);
    expect(ages[0]?.conditions).toEqual([
      { column: 'id', operator: 'gte', value: 10 },
      { column: 'id', operator: 'lt', value: 20 },
    ]);
    // Lowest and highest in one range.
    expect(
      toGroups('id', { kind: 'interval', start: 0, size: 100, min: 18, max: 94 }, [
        { value: 0, n: 8 },
      ])[0]?.label,
    ).toBe('18 to 94');
    // A lowest value on the start of its range changes nothing.
    expect(
      toGroups('id', { kind: 'interval', start: 10, size: 10, min: 10, max: 94 }, [
        { value: 0, n: 2 },
      ])[0]?.label,
    ).toBe('10 to under 20');
  });

  it('cuts ranges of a decimal size at tidy numbers (issue 543)', () => {
    const tenths = { kind: 'interval', start: 0, size: 0.1, min: 0.02, max: 0.97 } as const;
    // 0.3 / 0.1 is just under 3: the slack puts 0.3 in the range that starts at 0.3.
    expect(groupCountSql('n1', 'score', tenths)).toContain(
      'FLOOR(("score" - 0) / 0.1 + 0.000000001) AS value',
    );
    const groups = toGroups('score', tenths, [
      { value: 0, n: 1 },
      { value: 3, n: 4 },
      { value: 9, n: 2 },
    ]);
    expect(groups.map((group) => group.label)).toEqual([
      '0.02 to under 0.1',
      '0.3 to under 0.4',
      '0.9 to 0.97',
    ]);
    expect(groups[1]?.conditions).toEqual([
      { column: 'score', operator: 'gte', value: 0.3 },
      { column: 'score', operator: 'lt', value: 0.4 },
    ]);
    // Whole numbers are divided exactly, as before.
    expect(groupCountSql('n1', 'id', { kind: 'interval', start: 10, size: 10 })).toContain(
      'FLOOR(("id" - 10) / 10) AS value',
    );
    // Groups are counted up to 500, so that more than 50 can be reported by number.
    expect(groupCountSql('n1', 'id', { kind: 'interval', start: 10, size: 10 })).toContain(
      'LIMIT 500',
    );
    expect(groupCountSql('n1', 'party', { kind: 'values' })).toContain('LIMIT 500');
  });

  it('says how many groups there are when there are too many (issues 543 and 544)', () => {
    const date = { column: 'date', count: 80, byValues: false };
    expect(tooManyGroupsMessage(80, [date], false)).toBe(
      '80 groups. Group adds at most 50 Data Blocks at a time. Use longer ranges, split the full range into equal ranges, or use Filter first to keep only the part you need. Advanced also sets where the ranges start.',
    );
    expect(tooManyGroupsMessage(80, [date], true)).toBe(
      '80 groups. Group adds at most 50 Data Blocks at a time. Use longer ranges, split the full range into equal ranges, or use Filter first to keep only the part you need.',
    );
    expect(
      tooManyGroupsMessage(64, [{ column: 'speaker', count: 64, byValues: true }], false),
    ).toBe(
      '64 groups. Group adds at most 50 Data Blocks at a time. Use Filter first to keep only the values you need.',
    );
    expect(tooManyGroupsMessage(500, [date], true)).toContain('500 or more groups.');
    // Two columns: what was counted, and no equal ranges or start to suggest.
    expect(
      tooManyGroupsMessage(
        61,
        [
          { column: 'party', count: 6, byValues: true },
          { column: 'date', count: 11, byValues: false },
        ],
        true,
      ),
    ).toBe(
      '61 groups (6 values of party × 11 ranges of date). Group adds at most 50 Data Blocks at a time. Use longer ranges, or use Filter first to keep only the values or dates you need.',
    );
    expect(
      tooManyGroupsMessage(
        72,
        [
          { column: 'party', count: 8, byValues: true },
          { column: 'state', count: 9, byValues: true },
        ],
        true,
      ),
    ).toBe(
      '72 groups (8 values of party × 9 values of state). Group adds at most 50 Data Blocks at a time. Use Filter first to keep only the values you need.',
    );
    expect(
      tooManyGroupsMessage(
        51,
        [
          { column: 'sitting', count: 1, byValues: true },
          { column: 'year', count: 1, byValues: false },
        ],
        true,
      ),
    ).toContain('(1 value of sitting × 1 range of year)');
  });

  it('counts the combinations of two columns in one query (issue 544)', () => {
    const party = { column: 'party', grouping: { kind: 'values' } } as const;
    const decades = {
      column: 'date',
      grouping: {
        kind: 'dateInterval',
        start: Date.UTC(1900, 0, 1),
        size: 10,
        unit: 'years',
        first: Date.UTC(1901, 4, 9),
        last: Date.UTC(2000, 11, 7),
      },
    } as const;
    // Each column's own group expression, grouped together; January 1900 is
    // month 22,800 and a decade is 120 months.
    expect(groupPairCountSql('n1', party, decades)).toBe(
      `SELECT CASE WHEN TRIM(CAST("party" AS VARCHAR)) = '' THEN NULL ELSE CAST("party" AS VARCHAR) END AS wf_group_1, CASE WHEN (EXTRACT(YEAR FROM "date") * 12 + EXTRACT(MONTH FROM "date") - 1) < 22800 THEN -1 ELSE FLOOR(((EXTRACT(YEAR FROM "date") * 12 + EXTRACT(MONTH FROM "date") - 1) - 22800) / 120) END AS wf_group_2, COUNT(*) AS n FROM "n1" GROUP BY wf_group_1, wf_group_2 ORDER BY wf_group_1 ASC NULLS LAST, wf_group_2 ASC NULLS LAST LIMIT 500`,
    );
    expect(
      groupPairCountSql(
        'n1',
        { ...party, isCategory: true },
        { column: 'id', grouping: { kind: 'interval', start: 0, size: 10 } },
      ),
    ).toContain(
      'SELECT "party" AS wf_group_1, FLOOR(("id" - 0) / 10) AS wf_group_2, COUNT(*) AS n',
    );
    // Nothing is counted until both groupings are usable.
    expect(
      groupPairCountSql('n1', party, {
        column: 'id',
        grouping: { kind: 'interval', start: 0, size: 0 },
      }),
    ).toBeNull();
    // One column's count is unchanged by the shared expressions.
    expect(groupCountSql('n1', 'party', { kind: 'values' })).toBe(
      `SELECT CASE WHEN TRIM(CAST("party" AS VARCHAR)) = '' THEN NULL ELSE CAST("party" AS VARCHAR) END AS value, COUNT(*) AS n FROM "n1" GROUP BY value ORDER BY n DESC, value ASC NULLS LAST LIMIT 500`,
    );

    const rows = [
      { wf_group_1: 'Labor', wf_group_2: 0, n: 2 },
      { wf_group_1: 'Labor', wf_group_2: 1, n: 4 },
      { wf_group_1: 'Labor', wf_group_2: 10, n: 3 },
      { wf_group_1: 'Liberal', wf_group_2: 1, n: 4 },
      { wf_group_1: 'Liberal', wf_group_2: 10, n: 3 },
      { wf_group_1: null, wf_group_2: 0, n: 1 },
    ];
    const groups = toPairGroups(party, decades, rows);
    // Named "first, second"; only the combinations that have rows.
    expect(groups.map((group) => [group.label, group.rows])).toEqual([
      ['Labor, 1901 to 1909 (9 years)', 2],
      ['Labor, 1910 to 1919', 4],
      ['Labor, 2000 (1 year)', 3],
      ['Liberal, 1910 to 1919', 4],
      ['Liberal, 2000 (1 year)', 3],
      ['(empty), 1901 to 1909 (9 years)', 1],
    ]);
    // Both columns' Filter conditions, to be joined by "and".
    expect(groups[0]?.conditions).toEqual([
      { column: 'party', operator: 'eq', value: 'Labor' },
      { column: 'date', operator: 'gte', value: '1900-01-01T00:00:00Z' },
      { column: 'date', operator: 'lt', value: '1910-01-01T00:00:00Z' },
    ]);
    expect(groups[5]?.conditions[0]).toEqual({ column: 'party', operator: 'is_null' });
    expect(new Set(groups.map((group) => group.key)).size).toBe(6);

    // The combinations follow each column's own order: Liberal has more rows
    // than Labor in the party column's own count, so it comes first.
    const partyGroups = toGroups('party', party.grouping, [
      { value: 'Liberal', n: 9 },
      { value: 'Labor', n: 7 },
      { value: null, n: 1 },
    ]);
    const decadeGroups = toGroups('date', decades.grouping, [
      { value: 0, n: 3 },
      { value: 1, n: 8 },
      { value: 10, n: 6 },
    ]);
    expect(
      toPairGroups(party, decades, rows, partyGroups, decadeGroups).map((group) => group.label),
    ).toEqual([
      'Liberal, 1910 to 1919',
      'Liberal, 2000 (1 year)',
      'Labor, 1901 to 1909 (9 years)',
      'Labor, 1910 to 1919',
      'Labor, 2000 (1 year)',
      '(empty), 1901 to 1909 (9 years)',
    ]);

    // The highest value closes the last equal range, so two counted rows are one group.
    const halves = {
      column: 'id',
      grouping: { kind: 'bins', count: 2, low: 0, high: 10 },
    } as const;
    const merged = toPairGroups(halves, party, [
      { wf_group_1: 1, wf_group_2: 'Labor', n: 3 },
      { wf_group_1: 2, wf_group_2: 'Labor', n: 1 },
    ]);
    expect(merged.map((group) => [group.label, group.rows])).toEqual([['5 to 10, Labor', 4]]);
  });

  it('combines values of a column into one group (issue 545)', () => {
    const groups = toGroups('party', { kind: 'values' }, [
      { value: 'Labor', n: 9 },
      { value: 'Liberal', n: 7 },
      { value: 'Nationals', n: 3 },
      { value: 'Greens', n: 2 },
      { value: null, n: 1 },
    ]);
    // Nationals dragged onto Liberal: one group where Liberal was, named by
    // both, with their rows, selected by Filter's "is one of".
    let merges = combineValueGroups([], 'v:Nationals', 'v:Liberal');
    expect(merges).toEqual([{ id: '1', name: '', keys: ['v:Liberal', 'v:Nationals'] }]);
    expect(mergeGroups('party', groups, merges)).toEqual([
      groups[0],
      {
        key: 'm:1',
        label: 'Liberal + Nationals',
        rows: 10,
        conditions: [{ column: 'party', operator: 'in', value: ['Liberal', 'Nationals'] }],
        members: [
          { key: 'v:Liberal', label: 'Liberal' },
          { key: 'v:Nationals', label: 'Nationals' },
        ],
        joined: 'values',
      },
      groups[3],
      groups[4],
    ]);
    // No combinations: every value is its own group.
    expect(mergeGroups('party', groups, [])).toEqual(groups);

    // A value joins a combination. The name follows the column's own order,
    // and the group is listed where its first value was.
    merges = combineValueGroups(merges, 'v:Labor', 'm:1');
    expect(mergeGroups('party', groups, merges).map((group) => [group.label, group.rows])).toEqual([
      ['Labor + Liberal + Nationals', 19],
      ['Greens', 2],
      ['(empty)', 1],
    ]);

    // A typed name replaces the values' names; the Filter is the same.
    merges = renameValueGroup(merges, 'm:1', ' Major parties ');
    expect(mergeGroups('party', groups, merges)[0]).toMatchObject({
      key: 'm:1',
      label: 'Major parties',
      conditions: [{ column: 'party', operator: 'in', value: ['Labor', 'Liberal', 'Nationals'] }],
    });
    expect(mergeGroups('party', groups, renameValueGroup(merges, 'm:1', ' '))[0]?.label).toBe(
      'Labor + Liberal + Nationals',
    );

    // The group of empty cells is not combined, nor is a group with itself.
    expect(combineValueGroups(merges, '__null__', 'v:Greens')).toEqual(merges);
    expect(combineValueGroups(merges, 'v:Greens', '__null__')).toEqual(merges);
    expect(combineValueGroups(merges, 'm:1', 'm:1')).toEqual(merges);
    // A combination dragged onto a value takes the value in and keeps its name.
    expect(combineValueGroups(merges, 'm:1', 'v:Greens')).toEqual([
      { id: '1', name: 'Major parties', keys: ['v:Greens', 'v:Liberal', 'v:Nationals', 'v:Labor'] },
    ]);

    // Two combinations become one.
    const two = combineValueGroups(
      [{ id: '1', name: '', keys: ['v:Liberal', 'v:Nationals'] }],
      'v:Greens',
      'v:Labor',
    );
    expect(two).toEqual([
      { id: '1', name: '', keys: ['v:Liberal', 'v:Nationals'] },
      { id: '2', name: '', keys: ['v:Labor', 'v:Greens'] },
    ]);
    expect(mergeGroups('party', groups, two).map((group) => group.label)).toEqual([
      'Labor + Greens',
      'Liberal + Nationals',
      '(empty)',
    ]);
    expect(combineValueGroups(two, 'm:2', 'm:1')).toEqual([
      { id: '1', name: '', keys: ['v:Liberal', 'v:Nationals', 'v:Labor', 'v:Greens'] },
    ]);
    // Split back: the values are their own groups again.
    expect(splitValueGroup(two, 'm:2')).toEqual([
      { id: '1', name: '', keys: ['v:Liberal', 'v:Nationals'] },
    ]);
    expect(mergeGroups('party', groups, splitValueGroup(merges, 'm:1'))).toEqual(groups);

    // One value taken out: it is its own group again and the rest keep their name.
    expect(removeValueFromGroup(merges, 'm:1', 'v:Liberal')).toEqual([
      { id: '1', name: 'Major parties', keys: ['v:Nationals', 'v:Labor'] },
    ]);
    expect(
      mergeGroups('party', groups, removeValueFromGroup(merges, 'm:1', 'v:Liberal')).map(
        (group) => group.label,
      ),
    ).toEqual(['Major parties', 'Liberal', 'Greens', '(empty)']);
    // Taken out of a group of two, nothing is combined; another group is left alone.
    expect(removeValueFromGroup(two, 'm:2', 'v:Greens')).toEqual([
      { id: '1', name: '', keys: ['v:Liberal', 'v:Nationals'] },
    ]);
    expect(removeValueFromGroup(two, 'm:2', 'v:Liberal')).toEqual(two);

    // A combination with only one of its values in the data changes nothing.
    expect(
      mergeGroups('party', groups, [{ id: '1', name: 'Old', keys: ['v:Labor', 'v:Democrats'] }]),
    ).toEqual(groups);
  });

  it('combines neighbouring ranges into one longer range (issue 545)', () => {
    const everyFiveYears: DateIntervalGrouping = {
      kind: 'dateInterval',
      start: Date.UTC(1990, 0, 1),
      size: 5,
      unit: 'years',
    };
    const scope = mergeScope(everyFiveYears);
    const groups = toGroups('date', everyFiveYears, [
      { value: -1, n: 7 },
      { value: 0, n: 4 },
      { value: 2, n: 1 },
      { value: null, n: 2 },
    ]);
    expect(groups.map((group) => group.key)).toEqual(['r:before', 'r:0', 'r:2', '__null__']);

    // A range combines with the range next to it in the list, whichever is
    // dragged; not with one further away, itself, or the group of empty cells.
    expect(canCombineGroups(groups, 'r:0', 'r:2')).toBe(true);
    expect(canCombineGroups(groups, 'r:2', 'r:0')).toBe(true);
    expect(canCombineGroups(groups, 'r:before', 'r:0')).toBe(true);
    expect(canCombineGroups(groups, 'r:before', 'r:2')).toBe(false);
    expect(canCombineGroups(groups, 'r:0', 'r:0')).toBe(false);
    expect(canCombineGroups(groups, 'r:2', '__null__')).toBe(false);
    expect(canCombineGroups(groups, 'r:2', 'r:9')).toBe(false);

    // The combination is kept for these ranges: it holds what they are cut by.
    let merges = combineValueGroups([], 'r:2', 'r:0', scope);
    expect(merges).toEqual([{ id: '1', name: '', keys: ['r:0', 'r:2'], scope }]);
    // One longer range where the first was: named from the start of the first
    // to the end of the last, selected from the one to the other. The five
    // years between them, which have no rows, are part of it.
    expect(mergeGroups('date', groups, merges)).toEqual([
      groups[0],
      {
        key: 'm:1',
        label: '1990 to 2004',
        rows: 5,
        conditions: [
          { column: 'date', operator: 'gte', value: '1990-01-01T00:00:00Z' },
          { column: 'date', operator: 'lt', value: '2005-01-01T00:00:00Z' },
        ],
        members: [
          { key: 'r:0', label: '1990 to 1994' },
          { key: 'r:2', label: '2000 to 2004' },
        ],
        joined: 'ranges',
      },
      groups[3],
    ]);
    // A longer range combines with its own neighbours.
    const longer = mergeGroups('date', groups, merges);
    expect(canCombineGroups(longer, 'r:before', 'm:1')).toBe(true);
    expect(canCombineGroups(longer, 'm:1', '__null__')).toBe(false);

    // With the dates before the start it has no first date to be named from.
    merges = combineValueGroups(merges, 'r:before', 'm:1', scope);
    expect(mergeGroups('date', groups, merges)[0]).toMatchObject({
      label: 'Up to 2004',
      rows: 12,
      conditions: [{ column: 'date', operator: 'lt', value: '2005-01-01T00:00:00Z' }],
    });
    // A typed name takes the place of the range's name.
    expect(mergeGroups('date', groups, renameValueGroup(merges, 'm:1', 'Early'))[0]).toMatchObject({
      label: 'Early',
      named: true,
      joined: 'ranges',
    });
    // The range at one end taken out: the rest is a shorter range.
    expect(
      mergeGroups('date', groups, removeValueFromGroup(merges, 'm:1', 'r:2')).map(
        (group) => group.label,
      ),
    ).toEqual(['Up to 1994', '2000 to 2004', '(empty)']);

    // Ranges that are not neighbours are not one Filter: they stay as they are.
    expect(
      mergeGroups('date', groups, [{ id: '1', name: '', keys: ['r:before', 'r:2'], scope }]),
    ).toEqual(groups);

    // Hours of one day are named without the day again; across midnight, with it.
    const sixHours: DateIntervalGrouping = {
      kind: 'dateInterval',
      start: Date.UTC(2024, 0, 5, 6),
      size: 6,
      unit: 'hours',
    };
    const hours = toGroups('posted', sixHours, [
      { value: 0, n: 4 },
      { value: 1, n: 1 },
      { value: 3, n: 2 },
    ]);
    const joinedHours = (keys: string[]) =>
      mergeGroups('posted', hours, [{ id: '1', name: '', keys, scope: mergeScope(sixHours) }]).find(
        (group) => group.members,
      );
    expect(joinedHours(['r:0', 'r:1'])).toMatchObject({
      label: '2024-01-05 06:00 to 17:59',
      conditions: [
        { column: 'posted', operator: 'gte', value: '2024-01-05T06:00:00Z' },
        { column: 'posted', operator: 'lt', value: '2024-01-05T18:00:00Z' },
      ],
    });
    expect(joinedHours(['r:1', 'r:3'])?.label).toBe('2024-01-05 12:00 to 2024-01-06 05:59');

    // Number ranges: the last equal range keeps the highest value.
    const fifths = { kind: 'bins', count: 5, low: 1901, high: 2001, whole: true } as const;
    const years = toGroups('year', fifths, [
      { value: 0, n: 5 },
      { value: 2, n: 2 },
      { value: 4, n: 1 },
    ]);
    expect(mergeGroups('year', years, [{ id: '1', name: '', keys: ['n:2', 'n:4'] }])).toMatchObject(
      [
        { label: '1901 to under 1921' },
        {
          label: '1941 to 2001',
          rows: 3,
          conditions: [
            { column: 'year', operator: 'gte', value: 1941 },
            { column: 'year', operator: 'lte', value: 2001 },
          ],
        },
      ],
    );

    // Values are not combined with ranges, and values need not be neighbours.
    const parties = toGroups('party', { kind: 'values' }, [
      { value: 'Labor', n: 9 },
      { value: 'Liberal', n: 7 },
      { value: 'Greens', n: 2 },
    ]);
    expect(canCombineGroups(parties, 'v:Labor', 'v:Greens')).toBe(true);
    expect(canCombineGroups([...parties, ...years], 'v:Labor', 'n:0')).toBe(false);
  });

  it('keeps a combination for the groups it was made of (issue 545)', () => {
    const fiveYears: DateIntervalGrouping = {
      kind: 'dateInterval',
      start: Date.UTC(1990, 0, 1),
      size: 5,
      unit: 'years',
    };
    const decades: DateIntervalGrouping = { ...fiveYears, size: 10 };
    // Combined values hold whatever else is set; combined ranges hold for the
    // ranges they were made of, since "r:0" is another range under another length.
    expect(mergeScope({ kind: 'values' })).toBe('values');
    expect(mergeScope(fiveYears)).not.toBe(mergeScope(decades));
    expect(mergeScope(fiveYears)).toBe(mergeScope({ ...fiveYears }));

    const merges = [
      { id: '1', name: '', keys: ['v:Liberal', 'v:Nationals'] },
      { id: '2', name: '', keys: ['r:0', 'r:1'], scope: mergeScope(fiveYears) },
    ];
    expect(madeUnder(merges, { kind: 'values' })).toEqual([merges[0]]);
    expect(madeUnder(merges, fiveYears)).toEqual([merges[1]]);
    expect(madeUnder(merges, decades)).toEqual([]);
    // Nothing is grouped yet.
    expect(madeUnder(merges, null)).toEqual([]);
    // A change under one grouping leaves what was made under another.
    const tenYears = { id: '1', name: '', keys: ['r:1', 'r:2'], scope: mergeScope(decades) };
    expect(withMadeUnder(merges, decades, [tenYears])).toEqual([...merges, tenYears]);
    expect(withMadeUnder(merges, fiveYears, [])).toEqual([merges[0]]);
  });

  it('names a group that is not combined (issue 545)', () => {
    const groups = toGroups('party', { kind: 'values' }, [
      { value: 'Labor', n: 9 },
      { value: 'Liberal', n: 7 },
      { value: 'Nationals', n: 3 },
      { value: null, n: 1 },
    ]);
    // The typed name is what the group is listed and its Data Block named by;
    // its key and Filter stay, and `own` says which value it is.
    let names = renameGroup([], 'v:Liberal', ' Libs ');
    expect(names).toEqual([{ key: 'v:Liberal', name: 'Libs' }]);
    expect(nameGroups(groups, names)).toEqual([
      groups[0],
      { ...groups[1], label: 'Libs', named: true, own: 'Liberal' },
      groups[2],
      groups[3],
    ]);
    expect(nameGroups(groups, [])).toEqual(groups);
    // The group of empty cells can be named too. Another name replaces the first.
    names = renameGroup(renameGroup(names, '__null__', 'No party'), 'v:Liberal', 'LIB');
    expect(nameGroups(groups, names).map((group) => group.label)).toEqual([
      'Labor',
      'LIB',
      'Nationals',
      'No party',
    ]);
    // An empty name is the group's own name again.
    expect(renameGroup(names, 'v:Liberal', ' ')).toEqual([{ key: '__null__', name: 'No party' }]);

    // Inside a combined group a value is the value it is, and the combined
    // group has the name in its own `ValueMerge`.
    const merges = [{ id: '1', name: '', keys: ['v:Liberal', 'v:Nationals'] }];
    expect(
      nameGroups(mergeGroups('party', groups, merges), names).map((group) => group.label),
    ).toEqual(['Labor', 'Liberal + Nationals', 'No party']);

    // A range's name holds for the ranges it was typed under.
    const fiveYears: DateIntervalGrouping = {
      kind: 'dateInterval',
      start: Date.UTC(1990, 0, 1),
      size: 5,
      unit: 'years',
    };
    const scope = mergeScope(fiveYears);
    expect(renameGroup([], 'r:0', 'Early', scope)).toEqual([{ key: 'r:0', name: 'Early', scope }]);
    // A named longer range still says which range it is.
    const ranges = toGroups('date', fiveYears, [
      { value: 0, n: 4 },
      { value: 1, n: 1 },
    ]);
    expect(
      mergeGroups('date', ranges, [{ id: '1', name: 'Nineties', keys: ['r:0', 'r:1'], scope }])[0],
    ).toMatchObject({ label: 'Nineties', named: true, own: '1990 to 1999' });
    // Combined values need none: their values are listed.
    expect(
      mergeGroups('party', groups, [
        { id: '1', name: 'Coalition', keys: ['v:Liberal', 'v:Nationals'] },
      ])[1],
    ).not.toHaveProperty('own');

    // Beside a second column the combinations are named after it.
    const party: GroupColumnSpec = { column: 'party', grouping: { kind: 'values' }, names };
    const year: GroupColumnSpec = {
      column: 'year',
      grouping: { kind: 'interval', start: 2000, size: 10, min: 2000, max: 2019 },
    };
    const pairs = toPairGroups(
      party,
      year,
      [
        { wf_group_1: 'Liberal', wf_group_2: 0, n: 4 },
        { wf_group_1: null, wf_group_2: 0, n: 1 },
      ],
      nameGroups(groups, names),
      toGroups('year', year.grouping, [{ value: 0, n: 5 }]),
    );
    expect(pairs.map((group) => [group.label, group.rows])).toEqual([
      ['LIB, 2000 to under 2010', 4],
      ['No party, 2000 to under 2010', 1],
    ]);
    expect(pairs[0]?.conditions[0]).toEqual({ column: 'party', operator: 'eq', value: 'Liberal' });

    // A combination takes a name of its own, for the columns and the split
    // it was typed under.
    const pairScope = pairNameScope(party, year);
    expect(pairNameScope(party, { ...year, grouping: { kind: 'values' } })).not.toBe(pairScope);
    expect(pairNameScope(year, party)).not.toBe(pairScope);
    const pairKey = pairs[0]?.key ?? '';
    const named = nameGroups(pairs, renameGroup([], pairKey, 'Libs of the 2000s', pairScope));
    expect(named[0]).toMatchObject({
      key: pairKey,
      label: 'Libs of the 2000s',
      named: true,
      own: 'LIB, 2000 to under 2010',
      conditions: pairs[0]?.conditions,
    });
    expect(named[1]).toEqual(pairs[1]);
  });

  it('drops the names of combinations whose combined group is gone (issue 545)', () => {
    const merges = [{ id: '1', name: '', keys: ['v:Liberal', 'v:Nationals'] }];
    const party: GroupColumnSpec = { column: 'party', grouping: { kind: 'values' }, merges };
    const sitting: GroupColumnSpec = { column: 'sitting', grouping: { kind: 'values' } };
    const partyGroups = mergeGroups(
      'party',
      toGroups('party', party.grouping, [
        { value: 'Labor', n: 5 },
        { value: 'Liberal', n: 5 },
        { value: 'Nationals', n: 2 },
      ]),
      merges,
    );
    const rows = [
      { wf_group_1: 'Labor', wf_group_2: true, n: 5 },
      { wf_group_1: 'Liberal', wf_group_2: true, n: 5 },
      { wf_group_1: 'Nationals', wf_group_2: true, n: 2 },
    ];
    // Party first, then party second.
    const first = toPairGroups(party, sitting, rows, partyGroups);
    const swapped = rows.map((row) => ({
      wf_group_1: row.wf_group_2,
      wf_group_2: row.wf_group_1,
      n: row.n,
    }));
    const second = toPairGroups(sitting, party, swapped, [], partyGroups);
    expect(first.map((group) => group.label)).toEqual(['Labor, true', 'Liberal + Nationals, true']);
    for (const [side, pairs] of [
      ['first', first],
      ['second', second],
    ] as const) {
      const names = pairs.map((group, index) => ({
        key: group.key,
        name: `Name ${String(index)}`,
      }));
      // While the combined group is there, every name is kept.
      expect(pairNamesKept(names, side, merges)).toEqual(names);
      // Split back, its combinations lose their names; a value's keep theirs.
      expect(pairNamesKept(names, side, []).map((item) => item.name)).toEqual(['Name 0']);
      // The other column's combinations decide nothing here.
      expect(pairNamesKept(names, side === 'first' ? 'second' : 'first', [])).toEqual(names);
    }
  });

  it('combines values beside a second column (issues 544 and 545)', () => {
    const party: GroupColumnSpec = {
      column: 'party',
      grouping: { kind: 'values' },
      merges: [{ id: '1', name: 'Coalition', keys: ['v:Liberal', 'v:Nationals'] }],
    };
    const year: GroupColumnSpec = {
      column: 'year',
      grouping: { kind: 'interval', start: 2000, size: 10, min: 2000, max: 2019 },
    };
    const partyGroups = mergeGroups(
      'party',
      toGroups('party', party.grouping, [
        { value: 'Labor', n: 5 },
        { value: 'Liberal', n: 5 },
        { value: 'Nationals', n: 2 },
      ]),
      party.merges ?? [],
    );
    const yearGroups = toGroups('year', year.grouping, [
      { value: 0, n: 11 },
      { value: 1, n: 1 },
    ]);
    // The values are counted one by one; the combined ones are added up.
    const groups = toPairGroups(
      party,
      year,
      [
        { wf_group_1: 'Labor', wf_group_2: 0, n: 5 },
        { wf_group_1: 'Liberal', wf_group_2: 0, n: 4 },
        { wf_group_1: 'Liberal', wf_group_2: 1, n: 1 },
        { wf_group_1: 'Nationals', wf_group_2: 0, n: 2 },
      ],
      partyGroups,
      yearGroups,
    );
    expect(groups.map((group) => [group.label, group.rows])).toEqual([
      ['Labor, 2000 to under 2010', 5],
      ['Coalition, 2000 to under 2010', 6],
      ['Coalition, 2010 to 2019', 1],
    ]);
    expect(groups[1]?.conditions).toEqual([
      { column: 'party', operator: 'in', value: ['Liberal', 'Nationals'] },
      { column: 'year', operator: 'gte', value: 2000 },
      { column: 'year', operator: 'lt', value: 2010 },
    ]);
    expect(new Set(groups.map((group) => group.key)).size).toBe(3);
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
    expect(toTheData.map((group) => group.label)).toEqual([
      '2020 to 2024',
      '2025 to 2026 (2 years)',
    ]);
    expect(toTheData[1]?.conditions).toEqual([
      { column: 'date', operator: 'gte', value: '2025-01-01T00:00:00Z' },
      { column: 'date', operator: 'lt', value: '2030-01-01T00:00:00Z' },
    ]);
    expect(
      toGroups('date', { ...everyFiveYears, last: Date.UTC(2025, 5, 1) }, [{ value: 7, n: 9 }])[0]
        ?.label,
    ).toBe('2025 (1 year)');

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
      // Eight months of that financial year.
      '1991-07 to 1992-02 (8 months)',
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
      // Up to the last day in the data, and marked as a short week.
      '2024-01-15 to 2024-01-17 (3 days)',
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
      // Up to the last minute in the data, and marked as short.
      '2024-01-05 09:30 to 09:36 (7 minutes)',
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
