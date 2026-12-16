import type { ReactNode, RefObject } from 'react';
import type { EChartsCoreOption } from 'echarts/core';
import type { XAxisComponentOption, YAxisComponentOption } from 'echarts/types/dist/option';

import { buildEChartsSeriesStates } from '../echartsSeriesStates';
import { OVERVIEW_Y_AXIS, sliderOverviewData, sliderOverviewSeries } from '../sliderOverview';
import { EChartsView } from './EChartsView';

type MultiSeriesChartType = 'line' | 'bar' | 'stacked-bar' | 'area';
/** Which way bars run; lines and areas are always vertical. */
type MultiSeriesChartOrientation = 'vertical' | 'horizontal';

export interface MultiSeriesChartSeries {
  /** Data key in each row of `data`. */
  key: string;
  /** Stroke (line/area) or fill (bar/area) color. */
  color: string;
  /** Human-readable label; defaults to `key`. */
  label?: string;
}

interface MultiSeriesChartTooltipConfig {
  labelFormatter?: (label: string | number) => unknown;
  /** One series' text for the hovered row; defaults to the raw value. */
  valueFormatter?: (seriesKey: string, row: Record<string, unknown>) => string;
}

interface MultiSeriesChartSelectionConfig {
  selectedIndices: ReadonlySet<number>;
  onSelect: (index: number, shiftHeld: boolean) => void;
  /** Reminder under the chart about clicking and Shift-clicking (issue 224). */
  hint?: string;
}

export interface MultiSeriesChartProps {
  data: readonly Record<string, unknown>[];
  /** Field in each row whose value forms the X axis. */
  xKey: string;
  series: readonly MultiSeriesChartSeries[];
  /** Default 'line'. */
  chartType?: MultiSeriesChartType;
  xAxis?: XAxisComponentOption;
  yAxis?: YAxisComponentOption;
  tooltip?: MultiSeriesChartTooltipConfig;
  selection?: MultiSeriesChartSelectionConfig;
  /** Container height in pixels. */
  height?: number;
  /** Forwarded to the outer container so callers can locate the exported SVG. */
  containerRef?: RefObject<HTMLDivElement | null>;
  className?: string;
  ariaLabel?: string;
  dataResetKey?: string;
  toolbarStart?: ReactNode;
  /** Fit bars to the width, naming the points in messages (issue 225). */
  fitBarsLabel?: string;
  /**
   * One series' amount in one row for the range slider's overview (issue 269);
   * defaults to the plotted value. Trends passes counts when normalised.
   */
  overviewValue?: (row: Record<string, unknown>, seriesKey: string) => number;
  /**
   * Horizontal bars: the categories run down the side, first at the top, and
   * the values along the bottom. Ignored for lines and areas.
   */
  orientation?: MultiSeriesChartOrientation;
  /** Text at the tip of each side-by-side bar ("Show values"); none when absent. */
  valueLabel?: (seriesKey: string, row: Record<string, unknown>) => string;
}

const SELECTION_DIMENSION = '__wordflow_selected__';

interface TooltipParam {
  value?: Record<string, unknown> | unknown[];
  seriesId?: string;
  /** In richText mode, a style token such as `{marker0|}` that ECharts draws as the colour dot. */
  marker?: string;
}

const tooltipValue = (value: Record<string, unknown> | unknown[] | undefined, key: string) => {
  if (Array.isArray(value)) return undefined;
  return value?.[key];
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const displayChartValue = (value: unknown, fallback = '—'): string => {
  if (value == null) return fallback;
  if (
    typeof value === 'string' ||
    typeof value === 'number' ||
    typeof value === 'bigint' ||
    typeof value === 'boolean'
  ) {
    return String(value);
  }
  return fallback;
};

/** Builds a serializable ECharts option from the canonical multi-series model. */
// eslint-disable-next-line react-refresh/only-export-components -- pure option builder is exported for focused chart-contract tests.
export const buildMultiSeriesChartOption = ({
  data,
  xKey,
  series,
  chartType = 'line',
  xAxis,
  yAxis,
  tooltip,
  selection,
  overviewValue,
  orientation = 'vertical',
  valueLabel,
}: Pick<
  MultiSeriesChartProps,
  | 'data'
  | 'xKey'
  | 'series'
  | 'chartType'
  | 'xAxis'
  | 'yAxis'
  | 'tooltip'
  | 'selection'
  | 'overviewValue'
  | 'orientation'
  | 'valueLabel'
>): EChartsCoreOption => {
  const hasSelection = !!selection && selection.selectedIndices.size > 0;
  const areaOpacity = hasSelection ? 0.2 : 0.35;
  const isBar = chartType === 'bar' || chartType === 'stacked-bar';
  // Horizontal bars need a category axis down the side.
  const horizontal =
    isBar && orientation === 'horizontal' && (xAxis?.type ?? 'category') !== 'value';
  // Values at the bar tips: side-by-side bars only, where each bar stands alone.
  const labelled = chartType === 'bar' && valueLabel !== undefined;
  const usesSelectionVisual = hasSelection && isBar;
  const xAxisType = xAxis?.type ?? 'category';
  const shadeSelection = hasSelection && !isBar;
  const bandOnCategories = shadeSelection && xAxisType !== 'value';
  const source =
    usesSelectionVisual || bandOnCategories
      ? data.map((row, index) => ({
          ...row,
          ...(usesSelectionVisual
            ? { [SELECTION_DIMENSION]: selection.selectedIndices.has(index) ? 1 : 0 }
            : {}),
          ...(bandOnCategories
            ? { [SELECTION_BAND_DIMENSION]: selection.selectedIndices.has(index) ? 1 : null }
            : {}),
        }))
      : data;
  // Stacks draw their first series at the bottom. Build stacked charts in
  // reverse so the first legend group sits on top, and the stack, the legend
  // and the tooltip all read top to bottom in the same order (issue 243).
  // Horizontal stacks read from the left, so the first group sits next to
  // the axis there, in the legend's order without reversing.
  const stacked = chartType === 'stacked-bar' || chartType === 'area';
  const drawOrder = stacked && !horizontal ? [...series].reverse() : series;
  const chartSeries = drawOrder.map((item) => {
    const common = {
      id: item.key,
      name: item.label ?? item.key,
      encode: horizontal
        ? { y: xKey, x: item.key, tooltip: [item.key] }
        : { x: xKey, y: item.key, tooltip: [item.key] },
    };
    if (chartType === 'bar' || chartType === 'stacked-bar') {
      return {
        ...common,
        ...buildEChartsSeriesStates({ chartType: 'bar' }),
        type: 'bar' as const,
        // Narrow gaps so bars use the space they have (issue 226); ECharts'
        // defaults (30% between a period's bars, 20% between periods) left
        // them thin, most of all when a period holds only one group.
        barGap: '8%',
        barCategoryGap: '12%',
        // Stacked bars are their own chart type (issue 226).
        ...(chartType === 'stacked-bar' ? { stack: 'wordflow-total' } : {}),
        itemStyle: {
          color: item.color,
          // Rounded at the tip: the top, or the right-hand end when horizontal.
          borderRadius: chartType === 'stacked-bar' ? 0 : horizontal ? [0, 6, 6, 0] : [6, 6, 0, 0],
        },
        ...(labelled
          ? {
              label: {
                show: true,
                position: horizontal ? 'right' : 'top',
                distance: 4,
                color: 'var(--vscode-charts-foreground)',
                fontSize: 11,
                formatter: (params: { value?: unknown }) =>
                  isRecord(params.value) ? valueLabel(item.key, params.value) : '',
              },
              // A label that would overlap a neighbour is left out.
              labelLayout: { hideOverlap: true },
            }
          : {}),
      };
    }
    return {
      ...common,
      ...buildEChartsSeriesStates(
        chartType === 'area'
          ? {
              chartType,
              areaOpacity,
              selectedIndices: selection?.selectedIndices,
              emphasizeSelection: true,
            }
          : { chartType, selectedIndices: selection?.selectedIndices, emphasizeSelection: true },
      ),
      type: 'line' as const,
      smooth: true,
      itemStyle: hasSelection
        ? { color: item.color, borderColor: '#ffffff', borderWidth: 2 }
        : { color: item.color },
      lineStyle: { color: item.color, width: 2 },
      ...(chartType === 'area'
        ? {
            areaStyle: { color: item.color, opacity: areaOpacity },
            stack: 'wordflow-total',
          }
        : {}),
    };
  });

  const valueAxis = {
    ...yAxis,
    type: yAxis?.type ?? 'value',
    axisLine: {
      lineStyle: { color: 'var(--vscode-charts-foreground)' },
      ...yAxis?.axisLine,
    },
    axisLabel: { color: 'var(--vscode-charts-foreground)', ...yAxis?.axisLabel },
    splitLine: {
      lineStyle: { color: 'var(--vscode-charts-lines)', type: 'dashed' },
      ...yAxis?.splitLine,
    },
    // Room beyond the longest bar for its value label.
    ...(labelled ? { boundaryGap: [0, '8%'] } : {}),
    // Across the bottom, the title sits under the numbers.
    ...(horizontal && yAxis?.name
      ? {
          nameLocation: 'middle',
          nameGap: 28,
          nameTextStyle: { ...yAxis.nameTextStyle, align: 'center' },
        }
      : {}),
  };
  const categoryAxis = {
    ...xAxis,
    type: xAxisType,
    axisLine: {
      lineStyle: { color: 'var(--vscode-charts-foreground)' },
      ...xAxis?.axisLine,
    },
    axisLabel: {
      color: 'var(--vscode-charts-foreground)',
      hideOverlap: true,
      margin: 8,
      ...xAxis?.axisLabel,
    },
    axisTick: { alignWithLabel: xAxisType === 'category', ...xAxis?.axisTick },
    // Side-by-side bars: every other period shaded (issue 226). On a
    // category axis the axis's own split areas fill each period's slot.
    ...(chartType === 'bar' && xAxisType !== 'value'
      ? {
          splitArea: {
            show: true,
            interval: 0,
            areaStyle: { color: ['transparent', PERIOD_STRIPE_COLOR] },
          },
        }
      : {}),
  };
  // The slider's overview runs along the axis; a horizontal chart's slider
  // stands at the side, without one.
  const overview = !horizontal;

  return {
    dataset: {
      dimensions: [
        xKey,
        ...series.map((item) => item.key),
        ...(usesSelectionVisual ? [SELECTION_DIMENSION] : []),
        ...(bandOnCategories ? [SELECTION_BAND_DIMENSION] : []),
      ],
      source,
    },
    grid: horizontal
      ? {
          containLabel: true,
          top: 20,
          // Room for the slider standing at the right.
          right: 40,
          left: 20,
          // Room under the numbers for the value axis title.
          bottom: yAxis?.name ? 36 : 12,
        }
      : {
          containLabel: true,
          // Room above the plot for a y-axis title such as "Rows" (issue 346).
          top: yAxis?.name ? 32 : 20,
          right: 30,
          left: 20,
          // containLabel already reserves the axis-label height. This footer only
          // needs to leave room for the ECharts dataZoom slider.
          bottom: 32,
        },
    tooltip: tooltip
      ? {
          trigger: 'axis',
          renderMode: 'richText',
          confine: true,
          axisPointer: { type: isBar ? 'shadow' : 'line' },
          formatter: (rawParams: unknown) => {
            const params = Array.isArray(rawParams) ? (rawParams as TooltipParam[]) : [];
            const firstValue = Array.isArray(params[0]?.value) ? undefined : params[0]?.value;
            const rawLabel = firstValue?.[xKey];
            const label = tooltip.labelFormatter
              ? tooltip.labelFormatter(rawLabel as string | number)
              : rawLabel;
            const lines = [displayChartValue(label, '')];
            // Each line starts with its group's colour dot (issue 243).
            const markers = new Map(params.map((param) => [param.seriesId, param.marker ?? '']));
            for (const item of series) {
              const value = tooltipValue(firstValue, item.key);
              const text =
                tooltip.valueFormatter && firstValue
                  ? tooltip.valueFormatter(item.key, firstValue)
                  : displayChartValue(value);
              lines.push(`${markers.get(item.key) ?? ''}${item.label ?? item.key}: ${text}`);
            }
            return lines.join('\n');
          },
        }
      : undefined,
    // Hidden axes: the selection band (issue 190) and the slider overview
    // (issue 269), so neither stretches the visible scale. Horizontal bars
    // swap the two axes and need neither.
    ...(horizontal
      ? { xAxis: valueAxis, yAxis: categoryAxis }
      : {
          xAxis: categoryAxis,
          yAxis: [
            valueAxis,
            ...(bandOnCategories ? [SELECTION_BAND_Y_AXIS] : []),
            ...(overview ? [OVERVIEW_Y_AXIS] : []),
          ],
        }),
    // ECharts maps per-item bar opacity from the internal selection dimension.
    // Line and area modes show selection through their point symbols instead.
    ...(usesSelectionVisual
      ? {
          visualMap: {
            type: 'piecewise',
            show: false,
            dimension: SELECTION_DIMENSION,
            // The slider overview, when drawn, is series 0, so the groups start at 1.
            seriesIndex: chartSeries.map((_, index) => (overview ? index + 1 : index)),
            pieces: [
              { value: 1, opacity: 1 },
              { value: 0, opacity: 0.25 },
            ],
          },
        }
      : {}),
    series: [
      // First, because ECharts draws the slider's overview from the first
      // series on the axis (issue 269).
      ...(overview
        ? [
            sliderOverviewSeries(
              sliderOverviewData({
                data,
                xKey,
                xAxisType,
                totals: data.map((row) =>
                  series.reduce((sum, item) => {
                    const value = overviewValue
                      ? overviewValue(row, item.key)
                      : Number(row[item.key]);
                    return sum + (Number.isFinite(value) ? value : 0);
                  }, 0),
                ),
              }),
              bandOnCategories ? 2 : 1,
            ),
          ]
        : []),
      ...(bandOnCategories
        ? [...chartSeries, categorySelectionBand(xKey)]
        : shadeSelection
          ? chartSeries.map((item, index) =>
              index === 0
                ? {
                    ...item,
                    markArea: numericSelectionAreas(data, xKey, selection.selectedIndices),
                  }
                : item,
            )
          : chartSeries),
      // Side-by-side bars: a light band behind every other period (issue 226).
      ...(chartType === 'bar' && xAxisType === 'value' && data.length > 1
        ? [numericPeriodStripes(data, xKey)]
        : []),
    ],
  };
};

const PERIOD_STRIPE_COLOR = 'color-mix(in srgb, var(--vscode-charts-lines) 14%, transparent)';

/**
 * Numeric axis ("To scale"): a data-free helper series whose mark areas shade
 * every other period, reaching halfway to the neighbouring points.
 */
const numericPeriodStripes = (data: readonly Record<string, unknown>[], xKey: string) => {
  const xs = data.map((row) => Number(row[xKey]));
  const areas: [{ xAxis: number }, { xAxis: number }][] = [];
  xs.forEach((x, index) => {
    if (index % 2 === 0 || !Number.isFinite(x)) return;
    const before = xs[index - 1];
    const after = xs[index + 1];
    const start = before !== undefined && Number.isFinite(before) ? (before + x) / 2 : x;
    const end = after !== undefined && Number.isFinite(after) ? (x + after) / 2 : x;
    areas.push([{ xAxis: start }, { xAxis: end }]);
  });
  return {
    id: PERIOD_STRIPES_ID,
    type: 'line' as const,
    data: [],
    silent: true,
    tooltip: { show: false },
    z: -1,
    markArea: {
      silent: true,
      // No accessibility hatch pattern: the stripes are a background, not data.
      itemStyle: { color: PERIOD_STRIPE_COLOR, decal: { symbol: 'none' } },
      data: areas,
    },
  };
};

const PERIOD_STRIPES_ID = '__wordflow_period_stripes__';

/** Soft background behind selected periods (issue 190). */
const SELECTION_BAND_COLOR = 'rgba(245, 158, 11, 0.16)';
const SELECTION_BAND_DIMENSION = '__wordflow_selection_band__';
const SELECTION_BAND_Y_AXIS = { type: 'value' as const, show: false, min: 0, max: 1 };

/**
 * Category axis: a translucent full-height bar behind each selected period,
 * read from the shared dataset so it lines up with the categories; adjacent
 * selections merge into one band.
 */
const categorySelectionBand = (xKey: string) => ({
  id: SELECTION_BAND_DIMENSION,
  type: 'bar' as const,
  encode: { x: xKey, y: SELECTION_BAND_DIMENSION },
  yAxisIndex: 1,
  barWidth: '100%',
  silent: true,
  tooltip: { show: false },
  emphasis: { disabled: true },
  z: 0,
  animation: false,
  // No accessibility hatch pattern: the band is a background, not data.
  itemStyle: { color: SELECTION_BAND_COLOR, decal: { symbol: 'none' } },
});

/** Numeric axis: shaded areas reaching halfway to the neighbouring points. */
const numericSelectionAreas = (
  data: readonly Record<string, unknown>[],
  xKey: string,
  selectedIndices: ReadonlySet<number>,
) => {
  const xs = data.map((row) => Number(row[xKey]));
  const areas: [{ xAxis: number }, { xAxis: number }][] = [];
  xs.forEach((x, index) => {
    if (!selectedIndices.has(index) || !Number.isFinite(x)) return;
    const before = xs[index - 1];
    const after = xs[index + 1];
    const start = before !== undefined && Number.isFinite(before) ? (before + x) / 2 : x;
    const end = after !== undefined && Number.isFinite(after) ? (x + after) / 2 : x;
    const last = areas.at(-1);
    if (last && selectedIndices.has(index - 1)) last[1] = { xAxis: end };
    else areas.push([{ xAxis: start }, { xAxis: end }]);
  });
  return { silent: true, itemStyle: { color: SELECTION_BAND_COLOR }, data: areas };
};

/** Shared ECharts renderer for Trends-style multi-series analysis charts. */
export function MultiSeriesChart(props: MultiSeriesChartProps) {
  const {
    data,
    xKey,
    series,
    selection,
    height = 240,
    containerRef,
    className,
    ariaLabel = 'Interactive analysis chart',
    dataResetKey = JSON.stringify(data),
    toolbarStart,
    fitBarsLabel,
  } = props;
  const option = buildMultiSeriesChartOption(props);
  const isBarChart = props.chartType === 'bar' || props.chartType === 'stacked-bar';
  const getPointSummary = (index: number) => {
    const row = data[index];
    if (!row) return `Point ${String(index + 1)}`;
    const values = series.map(
      (item) => `${item.label ?? item.key}: ${displayChartValue(row[item.key])}`,
    );
    const rawLabel = row[xKey];
    const label = props.tooltip?.labelFormatter
      ? props.tooltip.labelFormatter(rawLabel as string | number)
      : rawLabel;
    return `${displayChartValue(label, `Point ${String(index + 1)}`)}. ${values.join(', ')}`;
  };

  return (
    <div ref={containerRef}>
      <div className="w-full">
        <EChartsView
          option={option}
          height={height}
          pointCount={data.length}
          dataResetKey={dataResetKey}
          ariaLabel={ariaLabel}
          selectedIndices={selection?.selectedIndices}
          onSelect={selection?.onSelect}
          selectionHint={selection?.hint}
          fitBarsLabel={fitBarsLabel}
          getPointSummary={getPointSummary}
          className={className}
          testId="multi-series-chart"
          toolbarStart={toolbarStart}
          orientation={
            props.orientation === 'horizontal' && isBarChart && props.xAxis?.type !== 'value'
              ? 'horizontal'
              : 'vertical'
          }
        />
      </div>
    </div>
  );
}
