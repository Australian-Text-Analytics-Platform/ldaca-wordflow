import { describe, expect, it } from 'vitest';

import { withLegendColor } from '../../../common/legendColors';

import {
  buildSequentialChartModel,
  type BuildSequentialChartModelInput,
  type SequentialResultSummaryFallbacks,
  normaliseMinimumGroupCount,
  readMinimumGroupCount,
  referenceNote,
  wrapCategoryLabel,
} from '../sequentialChartModel';

const fallbacks: SequentialResultSummaryFallbacks = {
  timeColumn: 'time',
  groupBy: [],
  columnType: 'datetime',
  numericOrigin: null,
  numericInterval: null,
  frequency: 'daily',
  customIntervalValue: null,
  customIntervalUnit: null,
};

const build = (
  results:
    | ({ data: Record<string, unknown>[] } & {
        analysis_params?: BuildSequentialChartModelInput['parameters'];
      })
    | null,
  overrides: Partial<Omit<BuildSequentialChartModelInput, 'results' | 'fallbacks'>> & {
    fallbacks?: SequentialResultSummaryFallbacks;
  } = {},
) => {
  const { analysis_params: parameters = null, ...output } = results ?? {
    data: [],
  };
  const groupBy = parameters?.group_by_columns ?? overrides.fallbacks?.groupBy ?? fallbacks.groupBy;
  const periodValues = Array.from(
    new Map(output.data.map((row) => [JSON.stringify(row.time_period), row.time_period])).entries(),
  ).sort(([, left], [, right]) => Number(left) - Number(right));
  const groupValues = Array.from(
    new Map(
      output.data.map((row) => {
        const tuple = groupBy.map((column) => row[column]);
        return [JSON.stringify(tuple), tuple] as const;
      }),
    ).entries(),
  ).sort(([, left], [, right]) => {
    for (let index = 0; index < Math.max(left.length, right.length); index += 1) {
      const leftValue = left[index];
      const rightValue = right[index];
      if (leftValue === rightValue) continue;
      if (leftValue == null) return -1;
      if (rightValue == null) return 1;
      const compared = String(leftValue).localeCompare(String(rightValue));
      if (compared !== 0) return compared;
    }
    return 0;
  });
  const periodIndices = new Map(periodValues.map(([key], index) => [key, index]));
  const groupIndices = new Map(groupValues.map(([key], index) => [key, index]));
  const data = output.data.map((row) => {
    const periodKey = JSON.stringify(row.time_period);
    const groupKey = JSON.stringify(groupBy.map((column) => row[column]));
    return {
      period_index: periodIndices.get(periodKey),
      group_index: groupIndices.get(groupKey),
      ...row,
    };
  });
  return buildSequentialChartModel({
    results: results ? { ...output, data } : null,
    parameters,
    fallbacks: overrides.fallbacks ?? fallbacks,
    chartType: overrides.chartType ?? 'line',
    xAxisType: overrides.xAxisType ?? 'category',
    minimumGroupCount: overrides.minimumGroupCount ?? 0,
    uncased: overrides.uncased ?? false,
    excludedGroupIndices: overrides.excludedGroupIndices ?? new Set(),
    selectedPeriodIndices: overrides.selectedPeriodIndices ?? new Set(),
    ungroupedLabel: overrides.ungroupedLabel,
    ungroupedColor: overrides.ungroupedColor,
    legendColors: overrides.legendColors,
    scale: overrides.scale,
    orientation: overrides.orientation,
  });
};

describe('buildSequentialChartModel', () => {
  it('returns an explicit empty model when no rows exist', () => {
    const model = build({ data: [], analysis_params: {} });

    expect(model.status).toBe('empty');
    expect(model.chartData).toEqual([]);
    expect(model.series).toEqual([]);
  });

  it('places category values in their order with (empty) last, as bars (issue 318)', () => {
    const category = (index: number, value: string | null, count: number) => ({
      period_index: index,
      group_index: 0,
      time_period: value,
      time_period_formatted: value ?? '(empty)',
      period_start: value,
      period_end: value,
      sequential_count: count,
    });
    const model = build(
      {
        data: [
          category(3, null, 1),
          category(0, 'Low', 2),
          category(2, 'High', 4),
          category(1, 'Mid', 3),
        ],
        analysis_params: { column_type: 'category' },
      },
      { chartType: 'line', xAxisType: 'number' },
    );

    expect(model.status).toBe('ready');
    expect(model.axisData.map((row) => row.time_period)).toEqual(['Low', 'Mid', 'High', '(empty)']);
    // Lines and To scale spacing do not apply to categories.
    expect(model.chartType).toBe('bar');
    expect(model.xAxisType).toBe('category');
  });

  it('builds one ungrouped series and preserves numeric zero as the linear x value', () => {
    const model = build(
      {
        data: [
          {
            time_period: 0,
            time_period_formatted: 'Zero bucket',
            period_start: -5,
            period_end: 5,
            sequential_count: 4,
          },
        ],
        analysis_params: { column_type: 'numeric', numeric_interval: 10 },
      },
      { xAxisType: 'number' },
    );

    expect(model.status).toBe('ready');
    expect(model.groups.map((group) => group.id)).toEqual(['group:0']);
    expect(model.axisData[0]).toEqual(
      expect.objectContaining({ time_period: 'Zero bucket', __x_numeric__: 0 }),
    );
    expect(model.tooltip.labelFormatter(0)).toBe('0');
    expect(model.series[0]).toEqual(expect.objectContaining({ key: 'group:0', label: 'Count' }));
  });

  it('names the ungrouped series after the Data Block when given one', () => {
    const model = build(
      {
        data: [
          {
            time_period: 0,
            time_period_formatted: 'Zero bucket',
            period_start: -5,
            period_end: 5,
            sequential_count: 4,
          },
        ],
        analysis_params: { column_type: 'numeric', numeric_interval: 10 },
      },
      { ungroupedLabel: 'Speeches' },
    );

    expect(model.groups.map((group) => group.label)).toEqual(['Speeches']);
    expect(model.groups[0]?.legendText).toBe('Speeches (4 · 100.0%)');
  });

  it('sorts numeric buckets by raw time_period and backfills sparse group cells', () => {
    const model = build(
      {
        data: [
          {
            time_period: 10,
            time_period_formatted: 'First label alphabetically',
            period_start: 1,
            period_end: 2,
            group: 'A',
            sequential_count: 3,
          },
          {
            time_period: 2,
            time_period_formatted: 'Last label alphabetically',
            period_start: 100,
            period_end: 101,
            group: 'B',
            sequential_count: 5,
          },
        ],
        analysis_params: {
          column_type: 'numeric',
          group_by_columns: ['group'],
        },
      },
      { xAxisType: 'number' },
    );

    expect(model.axisData.map((row) => row.__x_numeric__)).toEqual([2, 10]);
    const groupA = model.groups.find((group) => group.label === 'A')!;
    const groupB = model.groups.find((group) => group.label === 'B')!;
    expect(model.chartData[0]?.[groupA.id]).toBe(0);
    expect(model.chartData[0]?.[groupB.id]).toBe(5);
    expect(model.chartData[1]?.[groupA.id]).toBe(3);
    expect(model.chartData[1]?.[groupB.id]).toBe(0);
  });

  it('keeps duplicate display labels as distinct buckets and aggregates duplicate group rows', () => {
    const model = build({
      data: [
        {
          time_period: '2024-01',
          time_period_formatted: 'Same label',
          period_start: '2024-01-01',
          period_end: '2024-02-01',
          group: 'A',
          sequential_count: 2,
        },
        {
          time_period: '2024-01',
          time_period_formatted: 'Same label',
          period_start: '2024-01-01',
          period_end: '2024-02-01',
          group: 'A',
          sequential_count: 3,
        },
        {
          time_period: '2024-02',
          time_period_formatted: 'Same label',
          period_start: '2024-02-01',
          period_end: '2024-03-01',
          group: 'A',
          sequential_count: 4,
        },
      ],
      analysis_params: { column_type: 'datetime', group_by_columns: ['group'] },
    });

    expect(model.chartData).toHaveLength(2);
    expect(model.chartData.map((row) => row.time_period)).toEqual(['Same label', 'Same label']);
    const categoryValues = model.axisData.map((row) => row[model.xKey]);
    expect(new Set(categoryValues).size).toBe(2);
    const formatter = model.xAxis.axisLabel?.formatter;
    expect(typeof formatter).toBe('function');
    // The first and last periods always keep their labels (issue 185).
    expect(model.xAxis.axisLabel).toMatchObject({
      showMinLabel: true,
      showMaxLabel: true,
    });
    expect(
      categoryValues.map((value) =>
        typeof formatter === 'function' ? formatter(value as never, 0) : value,
      ),
    ).toEqual(['Same label', 'Same label']);
    const group = model.groups[0];
    expect(group).toBeDefined();
    expect(model.chartData[0]?.[group?.id ?? 'missing']).toBe(5);
    expect(model.chartData[1]?.[group?.id ?? 'missing']).toBe(4);
  });

  it('pivots grouped rows by the raw period when their observation bounds differ', () => {
    const model = build({
      data: [
        {
          time_period: '2024-01-01',
          time_period_formatted: '2024-01-01',
          period_start: '2024-01-01T01:00:00Z',
          period_end: '2024-01-01T03:00:00Z',
          group: 'A',
          sequential_count: 2,
        },
        {
          time_period: '2024-01-01',
          time_period_formatted: '2024-01-01',
          period_start: '2024-01-01T05:00:00Z',
          period_end: '2024-01-01T08:00:00Z',
          group: 'B',
          sequential_count: 3,
        },
      ],
      analysis_params: { column_type: 'datetime', group_by_columns: ['group'] },
    });

    expect(model.chartData).toHaveLength(1);
    expect(model.chartData[0]).toEqual(
      expect.objectContaining({
        time_period: '2024-01-01',
        period_start: '2024-01-01T01:00:00Z',
        period_end: '2024-01-01T08:00:00Z',
      }),
    );
    const groupA = model.groups.find((group) => group.label === 'A')!;
    const groupB = model.groups.find((group) => group.label === 'B')!;
    expect(model.chartData[0]?.[groupA.id]).toBe(2);
    expect(model.chartData[0]?.[groupB.id]).toBe(3);
  });

  it('uses collision-safe ids for equal-looking group tuple labels and reserved column names', () => {
    const reservedRow = Object.fromEntries([
      ['time_period', '2024-01'],
      ['period_start', '2024-01-01'],
      ['period_end', '2024-02-01'],
      ['__proto__', 'safe'],
      ['sequential_count', 1],
    ]);
    const tupleModel = build({
      data: [
        {
          time_period: '2024-01',
          period_start: '2024-01-01',
          period_end: '2024-02-01',
          left: 'a - b',
          right: 'c',
          sequential_count: 1,
        },
        {
          time_period: '2024-01',
          period_start: '2024-01-01',
          period_end: '2024-02-01',
          left: 'a',
          right: 'b - c',
          sequential_count: 2,
        },
      ],
      analysis_params: {
        column_type: 'datetime',
        group_by_columns: ['left', 'right'],
      },
    });
    const reservedModel = build({
      data: [reservedRow],
      analysis_params: {
        column_type: 'datetime',
        group_by_columns: ['__proto__'],
      },
    });

    expect(tupleModel.groups.map((group) => group.label)).toEqual(['a - b - c', 'a - b - c']);
    expect(new Set(tupleModel.groups.map((group) => group.id)).size).toBe(2);
    expect(reservedModel.groups[0]?.values).toHaveProperty('__proto__', 'safe');
    expect(Object.getPrototypeOf(reservedModel.groups[0]?.values)).toBeNull();
  });

  it('keeps null and blank groups distinct and assigns stable colors independent of row order', () => {
    const rows = [
      {
        time_period: '2024-01',
        period_start: '2024-01-01',
        period_end: '2024-02-01',
        group: null,
        sequential_count: 1,
      },
      {
        time_period: '2024-01',
        period_start: '2024-01-01',
        period_end: '2024-02-01',
        group: '',
        sequential_count: 2,
      },
      {
        time_period: '2024-01',
        period_start: '2024-01-01',
        period_end: '2024-02-01',
        group: 'B',
        sequential_count: 3,
      },
    ];
    const input = {
      analysis_params: { column_type: 'datetime', group_by_columns: ['group'] },
    };
    const first = build({ ...input, data: rows });
    const reordered = build({ ...input, data: [...rows].reverse() });

    expect(new Set(first.groups.map((group) => group.id)).size).toBe(3);
    expect(first.groups.map((group) => group.values.group)).toEqual([null, '', 'B']);
    expect(reordered.groups).toEqual(first.groups);
  });

  it('assigns stable series order and colors independent of backend row order', () => {
    const rows = [
      {
        time_period: '2024-01',
        period_start: '2024-01-01',
        period_end: '2024-02-01',
        group: 'B',
        sequential_count: 2,
      },
      {
        time_period: '2024-01',
        period_start: '2024-01-01',
        period_end: '2024-02-01',
        group: 'A',
        sequential_count: 1,
      },
    ];
    const params = { column_type: 'datetime', group_by_columns: ['group'] };
    const forward = build({ data: rows, analysis_params: params });
    const reversed = build({
      data: [...rows].reverse(),
      analysis_params: params,
    });

    expect(forward.groups).toEqual(reversed.groups);
    expect(forward.series).toEqual(reversed.series);
  });

  it('filters grouped series by full-result count without changing period rows or colors', () => {
    const result = {
      data: [
        {
          time_period: '2024-01',
          period_start: '2024-01-01',
          period_end: '2024-02-01',
          group: 'A',
          sequential_count: 4,
        },
        {
          time_period: '2024-02',
          period_start: '2024-02-01',
          period_end: '2024-03-01',
          group: 'A',
          sequential_count: 5,
        },
        {
          time_period: '2024-01',
          period_start: '2024-01-01',
          period_end: '2024-02-01',
          group: 'B',
          sequential_count: 5,
        },
        {
          time_period: '2024-02',
          period_start: '2024-02-01',
          period_end: '2024-03-01',
          group: 'B',
          sequential_count: 5,
        },
        {
          time_period: '2024-01',
          period_start: '2024-01-01',
          period_end: '2024-02-01',
          group: 'C',
          sequential_count: 6,
        },
        {
          time_period: '2024-02',
          period_start: '2024-02-01',
          period_end: '2024-03-01',
          group: 'C',
          sequential_count: 6,
        },
      ],
      analysis_params: {
        column_type: 'datetime' as const,
        group_by_columns: ['group'],
      },
    };
    const unfiltered = build(result);
    const cIndex = unfiltered.groups.find((group) => group.label === 'C')?.memberGroupIndices[0];
    const filtered = build(result, {
      minimumGroupCount: 10,
      excludedGroupIndices: new Set(cIndex === undefined ? [] : [cIndex]),
      selectedPeriodIndices: new Set([0]),
    });

    expect(filtered.chartData).toHaveLength(2);
    expect(filtered.groups.map((group) => group.label)).toEqual(['B', 'C']);
    expect(filtered.series.map((series) => series.label)).toEqual(['B']);
    expect(filtered.groups.find((group) => group.label === 'B')?.color).toBe(
      unfiltered.groups.find((group) => group.label === 'B')?.color,
    );
    expect(filtered.groupFilter).toEqual({
      minimumCount: 10,
      filteredGroupCount: 1,
      totalGroupCount: 3,
    });
    expect(filtered.counts).toEqual({
      totalPointCount: 6,
      totalDocumentCount: 31,
      shownPointCount: 2,
      shownDocumentCount: 10,
      chosenPointCount: 1,
      chosenDocumentCount: 5,
    });
    expect(filtered.excludedGroupIndices).toEqual([0, 2]);

    const restored = build(result, {
      minimumGroupCount: 0,
      excludedGroupIndices: new Set(cIndex === undefined ? [] : [cIndex]),
    });
    expect(restored.groups.map((group) => [group.label, group.hidden])).toEqual([
      ['A', false],
      ['B', false],
      ['C', true],
    ]);
  });

  it('uses merged Uncased totals and bypasses the filter for ungrouped results', () => {
    const grouped = {
      data: [
        {
          time_period: '2024-01',
          period_start: '2024-01-01',
          period_end: '2024-02-01',
          group: 'Jobs',
          sequential_count: 6,
        },
        {
          time_period: '2024-01',
          period_start: '2024-01-01',
          period_end: '2024-02-01',
          group: 'jobs',
          sequential_count: 6,
        },
      ],
      analysis_params: {
        column_type: 'datetime' as const,
        group_by_columns: ['group'],
      },
    };
    const exact = build(grouped, { minimumGroupCount: 10 });
    const uncased = build(grouped, { minimumGroupCount: 10, uncased: true });
    const ungrouped = build(
      {
        data: [
          {
            time_period: '2024-01',
            period_start: '2024-01-01',
            period_end: '2024-02-01',
            sequential_count: 4,
          },
        ],
        analysis_params: { column_type: 'datetime' },
      },
      { minimumGroupCount: 10 },
    );

    expect(exact.groups).toEqual([]);
    expect(uncased.groups.map((group) => group.label)).toEqual(['jobs/Jobs']);
    expect(ungrouped.groups.map((group) => group.label)).toEqual(['Count']);
    expect(ungrouped.excludedGroupIndices).toEqual([]);
  });

  describe('Composition, formerly Normalise to 100% (issue 219)', () => {
    const row = (period: string, group: string, count: number) => ({
      time_period: period,
      period_start: `${period}-01`,
      period_end: `${period}-28`,
      group,
      sequential_count: count,
    });
    // A 3+2, B 1+2, C 1 (below a minimum group count of 2); 2024-03 has only C.
    const results = {
      data: [
        row('2024-01', 'A', 3),
        row('2024-01', 'B', 1),
        row('2024-02', 'A', 2),
        row('2024-02', 'B', 2),
        row('2024-03', 'C', 1),
      ],
      analysis_params: {
        column_type: 'datetime' as const,
        group_by_columns: ['group'],
      },
    };
    const groupId = (model: ReturnType<typeof build>, label: string) =>
      model.groups.find((group) => group.label === label)?.id ?? '';

    it('shows each group as a share of the groups that meet the minimum group count', () => {
      const model = build(results, {
        minimumGroupCount: 2,
        scale: 'composition',
      });
      const a = groupId(model, 'A');
      const b = groupId(model, 'B');

      expect(model.availableScales).toEqual(['count', 'composition']);
      expect(model.scale).toBe('composition');
      expect(model.chartData.map((period) => [period[a], period[b]])).toEqual([
        [75, 25],
        [50, 50],
        // Only C (filtered out) has rows here: no percentage.
        [null, null],
      ]);
      expect(model.tooltip.valueFormatter(a, model.chartData[0] ?? {})).toBe('3 (75.0%)');
      expect(model.tooltip.valueFormatter(a, model.chartData[2] ?? {})).toBe(
        '0 (no rows in this period)',
      );
    });

    it('keeps every percentage when a group is hidden, in the chart and the legend', () => {
      const shown = build(results, {
        minimumGroupCount: 2,
        scale: 'composition',
      });
      const bIndex = shown.groups.find((group) => group.label === 'B')?.memberGroupIndices[0];
      const hidden = build(results, {
        minimumGroupCount: 2,
        scale: 'composition',
        excludedGroupIndices: new Set([bIndex ?? -1]),
      });
      const a = groupId(hidden, 'A');

      expect(hidden.chartData[0]?.[a]).toBe(75);
      expect(hidden.series.map((series) => series.label)).toEqual(['A']);
      expect(shown.groups.map((group) => group.legendText)).toEqual([
        'A (5 · 62.5%)',
        'B (3 · 37.5%)',
      ]);
      expect(hidden.groups.map((group) => group.legendText)).toEqual([
        'A (5 · 62.5%)',
        'B (3 · 37.5% · Hidden)',
      ]);
    });

    it('shows counts when off, and offers the toggle only with two groups that meet the minimum', () => {
      const off = build(results, { minimumGroupCount: 2 });
      expect(off.scale).toBe('count');
      expect(off.chartData[0]?.[groupId(off, 'A')]).toBe(3);
      expect(off.tooltip.valueFormatter(groupId(off, 'A'), off.chartData[0] ?? {})).toBe('3');

      const oneGroup = build(results, {
        minimumGroupCount: 5,
        scale: 'composition',
      });
      expect(oneGroup.availableScales).toEqual(['count']);
      expect(oneGroup.scale).toBe('count');
      expect(oneGroup.chartData[0]?.[groupId(oneGroup, 'A')]).toBe(3);

      const ungrouped = build(
        {
          data: [row('2024-01', 'A', 3)],
          analysis_params: { column_type: 'datetime' },
        },
        { scale: 'composition' },
      );
      // Every period would read 100%; % of all rows is offered instead.
      expect(ungrouped.availableScales).toEqual(['count', 'percent-of-group']);
      expect(ungrouped.scale).toBe('count');
    });
  });

  describe('rates against a reference Data Block', () => {
    // Hits per year and gender for two terms; the corpus has the gender
    // column but not the term, so both terms share a gender's totals.
    const cell = (
      period: number,
      gender: string,
      term: string,
      count: number,
      reference: { rows: number | null; words: number | null },
    ) => ({
      time_period: period,
      period_start: period,
      period_end: period + 1,
      gender,
      term,
      sequential_count: count,
      reference_rows: reference.rows,
      reference_words: reference.words,
    });
    const results = {
      data: [
        cell(2020, 'f', 'jobs', 2, { rows: 1, words: 10 }),
        cell(2020, 'f', 'work', 0, { rows: 1, words: 10 }),
        cell(2020, 'm', 'jobs', 1, { rows: 1, words: 20 }),
        cell(2020, 'm', 'work', 0, { rows: 1, words: 20 }),
        cell(2021, 'f', 'jobs', 0, { rows: 2, words: 70 }),
        cell(2021, 'f', 'work', 7, { rows: 2, words: 70 }),
        cell(2021, 'm', 'jobs', 0, { rows: null, words: null }),
        cell(2021, 'm', 'work', 0, { rows: null, words: null }),
      ],
      source: {
        node_id: 'matches',
        node_name: 'Matches',
        columns: ['year', 'gender', 'term'],
        period_count: 2,
        group_count: 4,
        reference: {
          node_id: 'corpus',
          node_name: 'Corpus',
          text_column: 'text',
          tokenizer_model: 'native:plain_words_en',
          group_by_columns: ['gender'],
          ignored_group_by_columns: ['term'],
        },
      },
      analysis_params: {
        column_type: 'numeric' as const,
        numeric_interval: 1,
        group_by_columns: ['gender', 'term'],
      },
    };
    const groupId = (model: ReturnType<typeof build>, label: string) =>
      model.groups.find((group) => group.label === label)?.id ?? '';

    it('notes what the rates divide by, and the Group By columns the reference lacks', () => {
      const model = build(results, { scale: 'per-million-words' });
      expect(model.summary.reference && referenceNote(model.summary.reference, false)).toEqual({
        divides:
          "Rates divide each group's rows by the words in 'text' (Plain words) of 'Corpus' in the same period and 'gender'.",
        missing: {
          columns: "'term' is not in the reference",
          effect: ", so every group of it shares the period's total.",
        },
      });
      const grouped = build(
        {
          ...results,
          source: {
            ...results.source,
            reference: { ...results.source.reference, ignored_group_by_columns: [] },
          },
        },
        { scale: 'percent-of-rows' },
      );
      expect(grouped.summary.reference && referenceNote(grouped.summary.reference, true)).toEqual({
        divides:
          "Rates divide each group's rows by the rows of 'Corpus' in the same period and 'gender'.",
        missing: null,
      });
    });

    it('reads reference totals the Arrow decoder hands over as Int64 digit strings', () => {
      const decoded = {
        ...results,
        data: results.data.map((row) => ({
          ...row,
          reference_rows: row.reference_rows === null ? null : String(row.reference_rows),
          reference_words: row.reference_words === null ? null : String(row.reference_words),
        })),
      };
      const model = build(decoded, { scale: 'per-million-words' });
      const fJobs = groupId(model, 'f - jobs');
      expect(model.chartData[0]?.[fJobs]).toBe(200_000);
      expect(model.tooltip.valueFormatter(fJobs, model.chartData[0] ?? {})).toBe(
        '2 (200000.0 per million of 10 words)',
      );
    });

    it('offers every scale and divides by the reference words of the same period and group', () => {
      const model = build(results, { scale: 'per-million-words' });
      expect(model.availableScales).toEqual([
        'count',
        'composition',
        'per-million-words',
        'percent-of-rows',
      ]);
      expect(model.scale).toBe('per-million-words');
      expect(model.summary.reference).toEqual({
        nodeName: 'Corpus',
        textColumn: 'text',
        tokenizerModel: 'native:plain_words_en',
        groupBy: ['gender'],
        ignoredGroupBy: ['term'],
      });
      const fJobs = groupId(model, 'f - jobs');
      const mJobs = groupId(model, 'm - jobs');
      const fWork = groupId(model, 'f - work');
      expect(model.chartData.map((row) => [row[fJobs], row[mJobs], row[fWork]])).toEqual([
        [200_000, 50_000, 0],
        // No men in 2021: no rate rather than zero.
        [0, null, 100_000],
      ]);
      expect(model.tooltip.valueFormatter(fJobs, model.chartData[0] ?? {})).toBe(
        '2 (200000.0 per million of 10 words)',
      );
      expect(model.tooltip.valueFormatter(mJobs, model.chartData[1] ?? {})).toBe(
        '0 (no reference words in this period)',
      );
      // The overview slider keeps counts.
      expect(model.overviewValue(model.chartData[0] ?? {}, fJobs)).toBe(2);
    });

    it('scales as a share of the reference rows', () => {
      const share = build(results, { scale: 'percent-of-rows' });
      const fWork = groupId(share, 'f - work');
      expect(share.chartData[1]?.[fWork]).toBe(350);
      expect(share.tooltip.valueFormatter(fWork, share.chartData[1] ?? {})).toBe(
        '7 (350.0% of 2 rows)',
      );
    });

    it('counts a shared reference total once when Ignore capitals merges groups', () => {
      const merged = build(
        {
          ...results,
          data: [
            cell(2020, 'f', 'jobs', 2, { rows: 1, words: 10 }),
            cell(2020, 'f', 'Jobs', 1, { rows: 1, words: 10 }),
          ],
        },
        { scale: 'per-million-words', uncased: true },
      );
      const jobs = groupId(merged, 'f - jobs/f - Jobs');
      expect(merged.groups.map((group) => group.label)).toEqual(['f - jobs/f - Jobs']);
      expect(merged.chartData[0]?.[jobs]).toBe(300_000);
    });

    it('falls back to counts when the result has no reference', () => {
      const model = build(
        {
          data: [cell(2020, 'f', 'jobs', 2, { rows: null, words: null })],
          analysis_params: results.analysis_params,
        },
        { scale: 'per-million-words' },
      );
      expect(model.availableScales).toEqual(['count']);
      expect(model.scale).toBe('count');
      expect(model.chartData[0]?.[groupId(model, 'f - jobs')]).toBe(2);
    });
  });

  it('derives visibility, selection, and counts from canonical rows', () => {
    const initial = build({
      data: [
        {
          time_period: '2024-01',
          period_start: '2024-01-01',
          period_end: '2024-02-01',
          group: 'A',
          sequential_count: 2,
        },
        {
          time_period: '2024-01',
          period_start: '2024-01-01',
          period_end: '2024-02-01',
          group: 'B',
          sequential_count: 3,
        },
        {
          time_period: '2024-02',
          period_start: '2024-02-01',
          period_end: '2024-03-01',
          group: 'A',
          sequential_count: 4,
        },
      ],
      analysis_params: { column_type: 'datetime', group_by_columns: ['group'] },
    });
    const hiddenIndex = initial.groups.find((group) => group.label === 'B')?.memberGroupIndices[0];
    const model = build(
      {
        data: [
          {
            time_period: '2024-01',
            period_start: '2024-01-01',
            period_end: '2024-02-01',
            group: 'A',
            sequential_count: 2,
          },
          {
            time_period: '2024-01',
            period_start: '2024-01-01',
            period_end: '2024-02-01',
            group: 'B',
            sequential_count: 3,
          },
          {
            time_period: '2024-02',
            period_start: '2024-02-01',
            period_end: '2024-03-01',
            group: 'A',
            sequential_count: 4,
          },
        ],
        analysis_params: {
          column_type: 'datetime',
          group_by_columns: ['group'],
        },
      },
      {
        excludedGroupIndices: new Set(hiddenIndex === undefined ? [] : [hiddenIndex]),
        selectedPeriodIndices: new Set([1]),
      },
    );

    expect(model.counts).toEqual({
      totalPointCount: 3,
      totalDocumentCount: 9,
      shownPointCount: 2,
      shownDocumentCount: 6,
      chosenPointCount: 1,
      chosenDocumentCount: 4,
    });
    expect(model.selection.selectedIndices).toEqual(new Set([1]));
    expect(model.selection.selectedCount).toBe(1);
    expect(model.selection.selectedPeriodIds).toEqual([1]);
    expect(model.excludedGroupIndices).toEqual([1]);
    expect(model.eligibleDocumentCount).toBe(4);
    expect(model.groups.map((group) => group.legendText)).toEqual([
      // Shares include hidden groups, so hiding B leaves A at 66.7% (issue 219).
      'A (4/6 · 66.7%)',
      'B (0/3 · 33.3% · Hidden)',
    ]);
  });

  it('folds string tuple variants into one frontend series with exact member indices', () => {
    const result = {
      data: [
        {
          time_period: '2024-01',
          period_start: '2024-01-01',
          period_end: '2024-02-01',
          region: 'au',
          party: 'jobs',
          sequential_count: 3,
        },
        {
          time_period: '2024-01',
          period_start: '2024-01-01',
          period_end: '2024-02-01',
          region: 'AU',
          party: 'Jobs',
          sequential_count: 2,
        },
        {
          time_period: '2024-02',
          period_start: '2024-02-01',
          period_end: '2024-03-01',
          region: 'au',
          party: 'jobs',
          sequential_count: 4,
        },
      ],
      analysis_params: {
        column_type: 'datetime' as const,
        group_by_columns: ['region', 'party'],
      },
    };
    const exact = build(result);
    const uncased = build(result, {
      uncased: true,
      selectedPeriodIndices: new Set([0]),
    });

    expect(exact.groups).toHaveLength(2);
    expect(uncased.supportsUncased).toBe(true);
    expect(uncased.groups).toHaveLength(1);
    expect(uncased.groups[0]).toEqual(
      expect.objectContaining({
        label: 'au - jobs/AU - Jobs',
        totalCount: 9,
        selectedCount: 5,
        legendText: 'au - jobs/AU - Jobs (5/9 · 100.0%)',
      }),
    );
    expect(new Set(uncased.groups[0]?.memberGroupIndices)).toEqual(new Set([0, 1]));
    expect(uncased.chartData[0]?.[uncased.groups[0]!.id]).toBe(5);

    const hidden = build(result, {
      uncased: true,
      excludedGroupIndices: new Set(uncased.groups[0]?.memberGroupIndices),
    });
    expect(hidden.series).toEqual([]);
    expect(hidden.eligibleDocumentCount).toBe(0);
    expect(hidden.excludedGroupIndices).toEqual([0, 1]);
  });

  it('does not case-fold non-string group values', () => {
    const model = build(
      {
        data: [
          {
            time_period: 1,
            period_start: 0,
            period_end: 2,
            group: 1,
            sequential_count: 2,
          },
          {
            time_period: 1,
            period_start: 0,
            period_end: 2,
            group: true,
            sequential_count: 3,
          },
          {
            time_period: 1,
            period_start: 0,
            period_end: 2,
            group: null,
            sequential_count: 4,
          },
        ],
        analysis_params: {
          column_type: 'numeric',
          group_by_columns: ['group'],
        },
      },
      { uncased: true },
    );

    expect(model.supportsUncased).toBe(false);
    expect(model.groups).toHaveLength(3);
  });

  it('rejects stale selection indices', () => {
    const result = {
      data: [
        {
          time_period: 1,
          period_start: 0,
          period_end: 2,
          sequential_count: 1,
        },
        {
          time_period: 3,
          period_start: 2,
          period_end: 4,
          sequential_count: 1,
        },
      ],
      analysis_params: { column_type: 'numeric' },
    };

    const stale = build(result, {
      selectedPeriodIndices: new Set([9]),
    }).selection;
    expect(stale.selectedIndices).toEqual(new Set());
    expect(stale.hasInvalidSelection).toBe(true);
  });

  it('rejects negative counts and inverted period bounds', () => {
    const model = build({
      data: [
        {
          time_period: 1,
          period_start: 0,
          period_end: 2,
          sequential_count: -1,
        },
        {
          time_period: 3,
          period_start: 4,
          period_end: 2,
          sequential_count: 1,
        },
      ],
      analysis_params: { column_type: 'numeric' },
    });

    expect(model.status).toBe('malformed');
    expect(model.chartData).toEqual([]);
    expect(model.diagnostics.map((item) => item.code)).toEqual(['invalid-count', 'invalid-period']);
  });

  it('reports malformed payloads and retains only rows safe for chart and export', () => {
    const model = build({
      data: [
        {
          time_period: '2024-01',
          period_start: '2024-01-01',
          period_end: '2024-02-01',
          group: 'A',
          sequential_count: 2,
        },
        { time_period: 'missing-boundaries', group: 'B', sequential_count: 3 },
        {
          time_period: '2024-03',
          period_start: '2024-03-01',
          period_end: '2024-04-01',
          group: 'C',
          sequential_count: '4',
        },
        {
          time_period: '2024-04',
          period_start: '2024-04-01',
          period_end: '2024-05-01',
          group: { nested: true },
          sequential_count: 5,
        },
      ],
      analysis_params: {
        column_type: 'datetime',
        group_by_columns: ['group', ''],
      },
    });

    expect(model.status).toBe('malformed');
    expect(model.chartData).toHaveLength(1);
    expect(model.diagnostics.map((item) => item.code)).toEqual(
      expect.arrayContaining([
        'invalid-group-columns',
        'invalid-period',
        'invalid-count',
        'invalid-group-value',
      ]),
    );
  });

  it('supports saved custom intervals in seconds', () => {
    const model = build({
      data: [],
      analysis_params: {
        column_type: 'datetime',
        frequency: 'custom',
        custom_interval_value: 15,
        custom_interval_unit: 'seconds',
      },
    });

    expect(model.summary.customIntervalUnit).toBe('seconds');
    expect(model.summary.frequencyDisplay).toBe('Every 15 seconds');
  });

  it('uses the declared domain for category tooltips and each chart legend type', () => {
    const numeric = build(
      {
        data: [
          {
            time_period: 0,
            period_start: -1,
            period_end: 1,
            sequential_count: 1,
          },
        ],
        analysis_params: { column_type: 'numeric' },
      },
      { xAxisType: 'category' },
    );

    expect(numeric.tooltip.labelFormatter(numeric.axisData[0]?.[numeric.xKey] as string)).toBe('0');
    expect(
      build(
        {
          data: [
            {
              time_period: '1970-01-01',
              period_start: 0,
              period_end: 1,
              sequential_count: 1,
            },
          ],
          analysis_params: { column_type: 'datetime' },
        },
        { xAxisType: 'number' },
      ).tooltip.labelFormatter(0),
    ).toContain('1970');
    for (const chartType of ['line', 'bar', 'area'] as const) {
      const model = build(
        {
          data: [
            {
              time_period: '2024-01',
              period_start: '2024-01-01',
              period_end: '2024-02-01',
              sequential_count: 1,
            },
          ],
          analysis_params: { column_type: 'datetime' },
        },
        { chartType },
      );
      expect(model.legend[0]?.type).toBe(chartType);
    }
  });

  it.each(['line', 'bar', 'area'] as const)(
    'keeps colors and single-point metadata stable while emitting %s export legends',
    (chartType) => {
      const result = {
        data: [
          {
            time_period: '2024-01',
            period_start: '2024-01-01',
            period_end: '2024-02-01',
            group: 'A',
            sequential_count: 1,
          },
          {
            time_period: '2024-01',
            period_start: '2024-01-01',
            period_end: '2024-02-01',
            group: 'B',
            sequential_count: 2,
          },
        ],
        analysis_params: {
          column_type: 'datetime',
          group_by_columns: ['group'],
        },
      };
      const base = build(result, { chartType });
      const hiddenIndex = base.groups[0]?.memberGroupIndices[0];
      const hidden = build(result, {
        chartType,
        excludedGroupIndices: new Set(hiddenIndex === undefined ? [] : [hiddenIndex]),
      });

      expect(hidden.groups[0]).toEqual(expect.objectContaining({ color: '#2563eb', hidden: true }));
      expect(hidden.groups[1]).toEqual(
        expect.objectContaining({ color: '#16a34a', hidden: false }),
      );
      expect(hidden.series).toEqual([expect.objectContaining({ color: '#16a34a' })]);
      expect(hidden.legend.map((item) => item.type)).toEqual([chartType, chartType]);
    },
  );

  it('formats early datetime epochs as dates while numeric category zero stays numeric', () => {
    const datetime = build(
      {
        data: [
          {
            time_period: 0,
            period_start: 0,
            period_end: 1000,
            sequential_count: 1,
          },
        ],
        analysis_params: { column_type: 'datetime' },
      },
      { xAxisType: 'number' },
    );
    const numeric = build({
      data: [
        {
          time_period: 0,
          period_start: -1,
          period_end: 1,
          sequential_count: 1,
        },
      ],
      analysis_params: { column_type: 'numeric' },
    });

    expect(datetime.tooltip.labelFormatter(0)).toContain('1970');
    expect(numeric.tooltip.labelFormatter(0)).toBe('0');
  });

  it('reports invalid custom intervals', () => {
    const model = build({
      data: [],
      analysis_params: {
        column_type: 'datetime',
        frequency: 'custom',
        custom_interval_value: -2,
        custom_interval_unit: 'seconds',
      },
    });

    expect(model.status).toBe('malformed');
    expect(model.summary.customIntervalValue).toBeNull();
    expect(model.diagnostics.map((item) => item.code)).toEqual(['invalid-parameters']);
  });

  it('deduplicates repeated saved group columns instead of creating redundant tuple identity', () => {
    const model = build({
      data: [
        {
          time_period: '2024-01',
          period_start: '2024-01-01',
          period_end: '2024-02-01',
          group: 'A',
          sequential_count: 1,
        },
      ],
      analysis_params: {
        column_type: 'datetime',
        group_by_columns: ['group', 'group'],
      },
    });

    expect(model.summary.groupBy).toEqual(['group']);
    expect(model.diagnostics).toContainEqual(
      expect.objectContaining({ code: 'invalid-group-columns' }),
    );
  });

  it('uses canonical result rows for document counts', () => {
    const model = build({
      data: [
        {
          time_period: '2024-01',
          period_start: '2024-01-01',
          period_end: '2024-02-01',
          sequential_count: 3,
        },
      ],
      analysis_params: { column_type: 'datetime' },
    });

    expect(model.counts.totalPointCount).toBe(1);
    expect(model.counts.totalDocumentCount).toBe(3);
    expect(model.diagnostics.filter((item) => item.code === 'invalid-count')).toHaveLength(0);
  });

  it("labels dates the same way in both spacings, in the time column's zone (issue 213)", () => {
    // Brisbane is UTC+10: the 18 October bucket starts at 14:00 UTC on the 17th.
    const rows = [
      {
        time_period: '2020-10-17T14:00:00.000Z',
        time_period_formatted: '2020-10-18',
        period_start: '2020-10-17T15:00:00.000Z',
        period_end: '2020-10-18T12:00:00.000Z',
        sequential_count: 3,
      },
      {
        time_period: '2020-10-18T14:00:00.000Z',
        time_period_formatted: '2020-10-19',
        period_start: '2020-10-18T15:00:00.000Z',
        period_end: '2020-10-19T12:00:00.000Z',
        sequential_count: 5,
      },
    ];
    const params = {
      column_type: 'datetime' as const,
      frequency: 'daily' as const,
    };
    const even = build({ data: rows, analysis_params: params });
    const evenFormatter = even.xAxis.axisLabel?.formatter;
    const evenLabels = even.axisData.map((row) =>
      typeof evenFormatter === 'function' ? evenFormatter(row[even.xKey] as never, 0) : '',
    );
    expect(evenLabels).toEqual(['18 Oct 2020', '19 Oct 2020']);
    expect(even.tooltip.labelFormatter(even.axisData[0]?.[even.xKey] as string)).toBe(
      '18 Oct 2020',
    );

    const toScale = build({ data: rows, analysis_params: params }, { xAxisType: 'number' });
    const tick = toScale.xAxis.axisLabel?.formatter;
    const firstX = toScale.axisData[0]?.[toScale.xKey] as number;
    expect(typeof tick === 'function' ? tick(firstX as never, 0) : '').toBe('18 Oct 2020');
    expect(toScale.tooltip.labelFormatter(firstX)).toBe('18 Oct 2020');
  });
  describe('% of group', () => {
    // A survey answer on the axis, two groups of very different sizes:
    // men 949 rows, women 323; "Occupation named only" has 96 and 74.
    const answer = (index: number, label: string, gender: string, count: number) => ({
      time_period: label,
      time_period_formatted: label,
      period_index: index,
      group_index: gender === 'Man' ? 0 : 1,
      gender,
      sequential_count: count,
    });
    const results = {
      data: [
        answer(0, 'Occupation named only', 'Man', 96),
        answer(0, 'Occupation named only', 'Woman', 74),
        answer(1, 'Other', 'Man', 853),
        answer(1, 'Other', 'Woman', 249),
      ],
      analysis_params: { column_type: 'category' as const, group_by_columns: ['gender'] },
    };
    const idOf = (model: ReturnType<typeof build>, label: string) =>
      model.groups.find((group) => group.label === label)?.id ?? '';

    it("divides each group's rows in a period by that group's rows in every period", () => {
      const model = build(results, { chartType: 'bar', scale: 'percent-of-group' });
      const man = idOf(model, 'Man');
      const woman = idOf(model, 'Woman');

      expect(model.scale).toBe('percent-of-group');
      expect(Number(model.chartData[0]?.[man])).toBeCloseTo((96 / 949) * 100, 6);
      expect(Number(model.chartData[0]?.[woman])).toBeCloseTo((74 / 323) * 100, 6);
      expect(model.tooltip.valueFormatter(man, model.chartData[0] ?? {})).toBe(
        '96 of 949 rows (10.1%)',
      );
      expect(model.tooltip.valueFormatter(woman, model.chartData[0] ?? {})).toBe(
        '74 of 323 rows (22.9%)',
      );
      // Each group adds up to 100% across the periods.
      for (const id of [man, woman]) {
        const sum = model.chartData.reduce((total, row) => total + Number(row[id]), 0);
        expect(sum).toBeCloseTo(100, 6);
      }
      // The slider overview still shows counts.
      expect(model.overviewValue(model.chartData[0] ?? {}, man)).toBe(96);
    });

    it('is offered with side-by-side Bars only, and listed but disabled otherwise', () => {
      const datetime = (gender: string, period: string, count: number) => ({
        time_period: period,
        period_start: `${period}-01`,
        period_end: `${period}-28`,
        gender,
        sequential_count: count,
      });
      const timeResults = {
        data: [datetime('A', '2024-01', 2), datetime('B', '2024-01', 1)],
        analysis_params: { column_type: 'datetime' as const, group_by_columns: ['gender'] },
      };
      const bars = build(timeResults, { chartType: 'bar', scale: 'percent-of-group' });
      expect(bars.availableScales).toContain('percent-of-group');
      expect(bars.disabledScales).toEqual({});

      for (const chartType of ['stacked-bar', 'line', 'area'] as const) {
        const other = build(timeResults, { chartType, scale: 'percent-of-group' });
        expect(other.availableScales).not.toContain('percent-of-group');
        expect(other.disabledScales['percent-of-group']).toBe('with Bars only');
        // The chart falls back to counts; the tab keeps its choice.
        expect(other.scale).toBe('count');
      }

      // A category column turns Line into Bars, so it is offered there.
      expect(build(results, { chartType: 'line' }).availableScales).toContain('percent-of-group');
      // Nothing grouped: offered as % of all rows with every chart.
      for (const chartType of ['line', 'bar', 'stacked-bar', 'area'] as const) {
        const ungrouped = build(
          { data: [datetime('A', '2024-01', 2)], analysis_params: { column_type: 'datetime' } },
          { chartType },
        );
        expect(ungrouped.availableScales).toContain('percent-of-group');
        expect(ungrouped.disabledScales).toEqual({});
      }
    });

    it('reads % of all rows when nothing is grouped: each period of all the rows', () => {
      const period = (time: number, count: number) => ({
        time_period: time,
        time_period_formatted: String(time),
        period_start: time,
        period_end: time + 1,
        sequential_count: count,
      });
      const model = build(
        {
          data: [period(0, 1), period(1, 3), period(2, 996)],
          analysis_params: { column_type: 'numeric', numeric_interval: 1 },
        },
        { chartType: 'line', scale: 'percent-of-group', ungroupedLabel: 'Speeches' },
      );
      expect(model.scale).toBe('percent-of-group');
      expect(model.scaleLabels['percent-of-group']).toBe('% of all rows');
      expect(model.axisName).toBe('% of all rows');
      const key = model.groups[0]?.id ?? '';
      expect(model.chartData.map((row) => row[key])).toEqual([0.1, 0.3, 99.6]);
      expect(model.tooltip.valueFormatter(key, model.chartData[1] ?? {})).toBe(
        '3 of 1,000 rows (0.3%)',
      );
      // A share under 1% keeps one decimal on the bar, so it does not read 0%.
      expect(model.valueLabel(key, model.chartData[0] ?? {})).toBe('0.1%');
      expect(model.valueLabel(key, model.chartData[2] ?? {})).toBe('100%');
    });

    it('keeps the name % of group when grouped', () => {
      const model = build(results, { chartType: 'bar', scale: 'percent-of-group' });
      expect(model.scaleLabels['percent-of-group']).toBe('% of group');
      expect(model.axisName).toBe('% of group');
    });

    it('keeps every value when a group is hidden', () => {
      const shown = build(results, { chartType: 'bar', scale: 'percent-of-group' });
      const womanIndex = shown.groups.find((group) => group.label === 'Woman')
        ?.memberGroupIndices[0];
      const hidden = build(results, {
        chartType: 'bar',
        scale: 'percent-of-group',
        excludedGroupIndices: new Set([womanIndex ?? -1]),
      });
      const man = idOf(hidden, 'Man');

      expect(hidden.series.map((series) => series.label)).toEqual(['Man']);
      expect(hidden.chartData.map((row) => row[man])).toEqual(
        shown.chartData.map((row) => row[idOf(shown, 'Man')]),
      );
    });

    it('leaves out groups below the minimum group count and merges Ignore capitals totals', () => {
      const mixed = {
        data: [
          answer(0, 'Occupation named only', 'Man', 96),
          answer(0, 'Occupation named only', 'Woman', 74),
          { ...answer(0, 'Occupation named only', 'man', 4), group_index: 2 },
          answer(1, 'Other', 'Man', 849),
          answer(1, 'Other', 'Woman', 249),
        ],
        analysis_params: { column_type: 'category' as const, group_by_columns: ['gender'] },
      };
      const filtered = build(mixed, {
        chartType: 'bar',
        scale: 'percent-of-group',
        minimumGroupCount: 10,
      });
      expect(filtered.groups.map((group) => group.label)).toEqual(['Man', 'Woman']);
      expect(Number(filtered.chartData[0]?.[idOf(filtered, 'Man')])).toBeCloseTo(
        (96 / 945) * 100,
        6,
      );

      const merged = build(mixed, {
        chartType: 'bar',
        scale: 'percent-of-group',
        minimumGroupCount: 10,
        uncased: true,
      });
      const man = merged.groups.find((group) => group.label.toLowerCase().startsWith('man'));
      // 96 + 4 of 949 rows across both spellings.
      expect(Number(merged.chartData[0]?.[man?.id ?? ''])).toBeCloseTo((100 / 949) * 100, 6);
      expect(merged.tooltip.valueFormatter(man?.id ?? '', merged.chartData[0] ?? {})).toBe(
        '100 of 949 rows (10.5%)',
      );
    });
  });

  describe('Show values', () => {
    const cell = (gender: string, count: number, words: number) => ({
      time_period: 2024,
      period_start: 2024,
      period_end: 2025,
      gender,
      sequential_count: count,
      reference_rows: count * 8,
      reference_words: words,
    });
    const results = {
      data: [cell('A', 1143, 100_000), cell('B', 57, 3_000)],
      analysis_params: {
        column_type: 'numeric' as const,
        numeric_interval: 1,
        group_by_columns: ['gender'],
      },
      source: {
        node_id: 'n',
        node_name: 'Corpus',
        reference: {
          node_id: 'r',
          node_name: 'Reference',
          text_column: 'text',
          tokenizer_model: 'native:plain_words_en',
          group_by_columns: ['gender'],
        },
      },
    } as unknown as Parameters<typeof build>[0];
    const label = (scale: Parameters<typeof build>[1]['scale']) => {
      const model = build(results, { chartType: 'bar', scale });
      const a = model.groups.find((group) => group.label === 'A')?.id ?? '';
      return model.valueLabel(a, model.chartData[0] ?? {});
    };

    it('writes counts in full, shares as whole percentages and rates with one decimal', () => {
      expect(label('count')).toBe('1,143');
      expect(label('composition')).toBe('95%');
      expect(label('percent-of-group')).toBe('100%');
      expect(label('percent-of-rows')).toBe('12.5%');
      expect(label('per-million-words')).toBe('11,430.0');
    });

    it('writes nothing for a period without a value', () => {
      const model = build(results, { chartType: 'bar' });
      expect(model.valueLabel('missing', model.chartData[0] ?? {})).toBe('');
    });
  });

  describe('Orientation', () => {
    const category = (index: number, label: string, count: number) => ({
      time_period: label,
      time_period_formatted: label,
      period_index: index,
      sequential_count: count,
    });
    const results = {
      data: [category(0, 'A very long answer category that needs two lines', 3)],
      analysis_params: { column_type: 'category' as const },
    };

    it('runs bars across for a category column, first category at the top', () => {
      const model = build(results, { chartType: 'stacked-bar', orientation: 'horizontal' });
      expect(model.supportsOrientation).toBe(true);
      expect(model.orientation).toBe('horizontal');
      expect(model.xAxis).toMatchObject({ type: 'category', inverse: true });
      const formatter = (model.xAxis.axisLabel as { formatter: (value: unknown) => string })
        .formatter;
      expect(formatter(model.chartData[0]?.__period_key__)).toBe(
        'A very long answer category\nthat needs two lines',
      );
    });

    it('keeps date and number axes vertical', () => {
      const model = build(
        {
          data: [
            {
              time_period: '2024-01',
              period_start: '2024-01-01',
              period_end: '2024-01-31',
              sequential_count: 2,
            },
          ],
          analysis_params: { column_type: 'datetime' },
        },
        { chartType: 'bar', orientation: 'horizontal' },
      );
      expect(model.supportsOrientation).toBe(false);
      expect(model.orientation).toBe('vertical');
    });

    it('wraps a long label onto two lines, with an ellipsis when still longer', () => {
      expect(wrapCategoryLabel('Short')).toBe('Short');
      expect(wrapCategoryLabel('one two three four five six seven', 12)).toBe(
        'one two\nthree four…',
      );
      expect(wrapCategoryLabel('Supercalifragilistic', 8)).toBe('Supercal\nifragil…');
    });
  });

  describe('Minimum group count setting (issue 570)', () => {
    it('reads a saved number, or 10 when none is saved', () => {
      expect(readMinimumGroupCount(undefined)).toBe(10);
      expect(readMinimumGroupCount('')).toBe(10);
      expect(readMinimumGroupCount('not a number')).toBe(10);
      expect(readMinimumGroupCount('1')).toBe(1);
      expect(readMinimumGroupCount('0')).toBe(0);
      expect(readMinimumGroupCount('25')).toBe(25);
    });

    it('keeps whole numbers of 0 or more', () => {
      expect(normaliseMinimumGroupCount(3.7)).toBe(3);
      expect(normaliseMinimumGroupCount(-2)).toBe(0);
      expect(normaliseMinimumGroupCount(Number.NaN)).toBe(0);
    });
  });

  describe('Data Block colour (issue 568)', () => {
    const ungrouped = {
      data: [
        {
          time_period: 0,
          time_period_formatted: '0',
          period_start: 0,
          period_end: 1,
          sequential_count: 4,
        },
        {
          time_period: 1,
          time_period_formatted: '1',
          period_start: 1,
          period_end: 2,
          sequential_count: 2,
        },
      ],
      analysis_params: { column_type: 'numeric' as const, numeric_interval: 1 },
    };
    const grouped = {
      data: [
        {
          time_period: 0,
          time_period_formatted: '0',
          period_start: 0,
          period_end: 1,
          group: 'A',
          sequential_count: 4,
        },
        {
          time_period: 0,
          time_period_formatted: '0',
          period_start: 0,
          period_end: 1,
          group: 'B',
          sequential_count: 2,
        },
      ],
      analysis_params: {
        column_type: 'numeric' as const,
        numeric_interval: 1,
        group_by_columns: ['group'],
      },
    };

    it("draws an ungrouped result in the Data Block's colour", () => {
      const model = build(ungrouped, { ungroupedLabel: 'Speeches', ungroupedColor: '#123456' });
      expect(model.groups.map((group) => group.color)).toEqual(['#123456']);
    });

    it('prefers the Data Block colour to a legend colour saved for the ungrouped series', () => {
      const model = build(ungrouped, {
        ungroupedLabel: 'Speeches',
        ungroupedColor: '#123456',
        legendColors: withLegendColor(null, '(ungrouped)', 'Speeches', '#abcdef'),
      });
      expect(model.groups[0]?.color).toBe('#123456');
    });

    it("keeps Trends' own colour for an ungrouped result when the block has none", () => {
      const withColor = build(ungrouped, { ungroupedLabel: 'Speeches', ungroupedColor: null });
      const without = build(ungrouped, { ungroupedLabel: 'Speeches' });
      expect(without.groups).toHaveLength(1);
      expect(withColor.groups[0]?.color).toBe(without.groups[0]?.color);
    });

    it('leaves group colours alone when the result is grouped', () => {
      const plain = build(grouped);
      const withBlock = build(grouped, { ungroupedColor: '#123456' });
      expect(plain.groups).toHaveLength(2);
      expect(withBlock.groups.map((group) => group.color)).toEqual(
        plain.groups.map((group) => group.color),
      );
      expect(withBlock.groups.map((group) => group.color)).not.toContain('#123456');
    });
  });
});
