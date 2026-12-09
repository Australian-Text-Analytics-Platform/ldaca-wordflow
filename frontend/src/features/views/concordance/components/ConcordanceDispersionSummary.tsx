import { ResultChartFit, ResultFrame } from '@/features/views/common/components/ResultFrame';
import { useId, useMemo, useRef, useState } from 'react';
import { Check, ChevronDown, Download } from 'lucide-react';
import { toast } from 'sonner';
import type { EChartsCoreOption } from 'echarts/core';

import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { ChartImageDownloadDialog } from '@/components/ui/ChartImageDownloadDialog';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  downloadChartAs,
  findSvgInContainer,
  type ChartExportHeaderItem,
  type ChartExportLegendItem,
  type ChartImageFormat,
} from '@/lib/chartExport';
import { buildEChartsSeriesStates } from '../../common/echartsSeriesStates';
import { EChartsView } from '../../common/components/EChartsView';
import { FilterableSeriesControls } from '../../common/components/FilterableSeriesControls';
import { VIZ_PALETTE } from '../../common/vizPalette';
import {
  CONCORDANCE_DISPERSION_CHART_MODES,
  buildDispersionBins,
  buildDispersionBinsFromDensitySeries,
  DISPERSION_DISPLAY_BIN_COUNTS,
  type ConcordanceDispersionChartMode,
  type ConcordanceDispersionRow,
  type DispersionDisplayBinCount,
  type ConcordanceDensitySeriesInput,
} from '../concordanceDispersionDomain';
import { toastError } from '@/lib/toastError';
import { portableFormatter } from '@/lib/chartHtml/portableFormatter';
import { downloadChartAsHtml } from '@/lib/chartHtml/chartHtmlExport';
import {
  OVERVIEW_Y_AXIS,
  sliderOverviewData,
  sliderOverviewSeries,
} from '../../common/sliderOverview';

/** Soft background behind selected bins, shared with Trends (issue 191). */
const SELECTION_BAND_COLOR = 'rgba(245, 158, 11, 0.16)';

/** Contiguous selected bins as [start, end] positions on the 0-100% axis. */
const selectedBinRanges = (bins: ReadonlySet<number>, binCount: number): [number, number][] => {
  const sorted = [...bins].filter((bin) => bin >= 0 && bin < binCount).sort((a, b) => a - b);
  const runs: [number, number][] = [];
  for (const bin of sorted) {
    const last = runs.at(-1);
    if (last?.[1] === bin) last[1] = bin + 1;
    else runs.push([bin, bin + 1]);
  }
  return runs.map(([first, end]) => [(first * 100) / binCount, (end * 100) / binCount]);
};

interface Props {
  rows: ConcordanceDispersionRow[];
  textColumn: string;
  binCount: DispersionDisplayBinCount;
  splitBySource: boolean;
  /** Human-readable label for the Data Block (used in title and download filename). */
  dataBlockLabel: string;
  searchWord: string;
  /** Dispersion figure mode. Density shares per-bin counts across three renderers; cumulative is the running total. */
  chartMode?: ConcordanceDispersionChartMode;
  /** Change handler for the chart-mode selector in the header. */
  onChartModeChange?: (value: ConcordanceDispersionChartMode) => void;
  /** Change handler for the bin-count selector in the header. */
  onBinCountChange?: (value: DispersionDisplayBinCount) => void;
  /** Click-to-select bins. Omitted = selection disabled. */
  selection?: {
    selectedIndices: ReadonlySet<number>;
    onSelect: (index: number, shiftHeld: boolean) => void;
    onClear: () => void;
  };
  densitySeries?: ConcordanceDensitySeriesInput[];
  termColors?: Record<string, string>;
  excludedMatchedTexts?: ReadonlySet<string>;
  uncasedMatchedTexts?: boolean;
  onUncasedMatchedTextsChange?: (value: boolean) => void;
  onToggleMatchedTexts?: (matchedTexts: readonly string[]) => void;
  /** Saves a colour chosen for a term on the legend (issue 557). */
  onTermColorChange?: (term: string, color: string) => void;
  /** Keeps the shared match controls mounted when the optional density chart is hidden. */
  showChart?: boolean;
  /**
   * Preview Results: the chart title, the downloaded title and the file name
   * say so, so a Preview chart is not read later as the full Result (Chao).
   */
  preview?: boolean;
}

interface DispersionChartSeries {
  key: string;
  color: string;
  matchedTexts: string[];
  hidden: boolean;
  countLabel: string;
  /** Human-readable label for tooltip/export display. */
  label?: string;
}

const AGGREGATE_DEFAULT_COLOR = '#0284c7';
const CHART_HEIGHT = 240;
const GROUPED_BAR_MAX_BIN_COUNT = 10;
const SELECTION_DIMENSION = '__wordflow_selected__';
const CHART_MODE_LABELS: Record<ConcordanceDispersionChartMode, string> = {
  // Plain chart names (issue 205).
  'density-line': 'Line',
  'density-bar': 'Bars',
  'density-area': 'Area',
  cumulative: 'Running total',
};

/**
 * Used by: ConcordanceDispersionSummary axis and tooltip labels to format a bin range as a human-friendly string. For sufficiently wide bins.
 * (≥ 2 % each, i.e. binCount ≤ 50) we use non-overlapping integer ranges with
 * a +1 increment ("0-5%", "6-10%"). For narrower bins we fall back to
 * one-decimal fractional ranges so the labels stay accurate.
 * Flow: clamp bin count, derive the bin index and width from the center value, then return integer or one-decimal percentage ranges based on bin width.
 */
const formatBinRange = (binCenter: number, binCount: number): string => {
  const safeBinCount = Math.max(1, Math.floor(binCount));
  const width = 100 / safeBinCount;
  const idx = Math.min(safeBinCount - 1, Math.max(0, Math.floor((binCenter * safeBinCount) / 100)));
  if (width >= 2) {
    const lower = idx === 0 ? 0 : Math.round(idx * width) + 1;
    const upper = Math.round((idx + 1) * width);
    return `${String(lower)}-${String(upper)}%`;
  }
  const lower = idx * width;
  const upper = (idx + 1) * width;
  return `${lower.toFixed(1)}-${upper.toFixed(1)}%`;
};

/** Used by: ConcordanceDispersionSummary chart axis to format ticks as relative-position percentages. */
/** Builds cumulative running totals from the density-bin rows for the stepped cumulative figure. */
const buildCumulativeChartData = (
  bins: readonly Record<string, unknown>[],
  series: readonly DispersionChartSeries[],
): Record<string, unknown>[] => {
  const runningTotals = new Map<string, number>();
  for (const item of series) runningTotals.set(item.key, 0);
  return bins.map((bin) => {
    const next: Record<string, unknown> = { binCenter: bin.binCenter };
    for (const item of series) {
      const raw = bin[item.key];
      const value = typeof raw === 'number' && Number.isFinite(raw) ? raw : 0;
      const total = (runningTotals.get(item.key) ?? 0) + value;
      runningTotals.set(item.key, total);
      next[item.key] = total;
    }
    return next;
  });
};

const displayChartValue = (value: unknown): string => {
  if (
    typeof value === 'string' ||
    typeof value === 'number' ||
    typeof value === 'bigint' ||
    typeof value === 'boolean'
  ) {
    return String(value);
  }
  return '0';
};

/**
 * Rendered by: ConcordanceDispersionNodeBlock to build the dispersion chart and export payload.
 */
export function ConcordanceDispersionSummary({
  rows,
  textColumn,
  binCount,
  splitBySource,
  dataBlockLabel,
  searchWord,
  chartMode = 'density-line',
  onChartModeChange,
  onBinCountChange,
  selection,
  densitySeries,
  termColors = {},
  excludedMatchedTexts = new Set<string>(),
  uncasedMatchedTexts = false,
  onUncasedMatchedTextsChange,
  onToggleMatchedTexts,
  onTermColorChange,
  showChart = true,
  preview = false,
}: Props) {
  const controlId = useId();
  const chartContainerRef = useRef<HTMLDivElement | null>(null);
  const [downloadDialogOpen, setDownloadDialogOpen] = useState(false);
  const [chartMenuOpen, setChartMenuOpen] = useState(false);

  const { bins, totalsByKey, labelsByKey, matchedTextsByKey, sources } = useMemo(() => {
    if (densitySeries) {
      return buildDispersionBinsFromDensitySeries(densitySeries, binCount, {
        splitBySource,
        uncased: uncasedMatchedTexts,
      });
    }
    return buildDispersionBins(rows, textColumn, binCount, {
      splitBySource,
      uncased: uncasedMatchedTexts,
    });
  }, [rows, textColumn, binCount, splitBySource, densitySeries, uncasedMatchedTexts]);

  const scopeText = densitySeries
    ? 'all matches in the Result'
    : 'matches in the documents on this page';
  const previewSuffix = preview ? ' (Preview)' : '';
  const titleText = `${dataBlockLabel}${previewSuffix}: ${scopeText}`;
  const chartTitle = `Where matches occur in the documents${previewSuffix}`;
  const exportSuffix = preview ? 'concordance_dispersion_preview' : 'concordance_dispersion';
  // Combined view pools the Data Blocks on purpose (one line per term keeps
  // the chart readable and works for area and bar charts); say so, so the
  // chart is not read as one Data Block (issue 282).
  const combinedNote =
    splitBySource && sources.length > 1
      ? `Combines ${sources.join(' and ')}: each line counts the term in both. Choose Separated view for one chart per Data Block.`
      : null;

  const allSeries: DispersionChartSeries[] = useMemo(() => {
    const selected = selection?.selectedIndices ?? new Set<number>();
    return Object.entries(labelsByKey)
      .sort((left, right) => left[1].localeCompare(right[1]))
      .map(([key, matchedText], index) => {
        const matchedTexts = matchedTextsByKey[key] ?? [matchedText];
        const total = totalsByKey[key] ?? 0;
        const selectedTotal =
          selected.size === 0
            ? total
            : bins.reduce(
                (sum, bin, binIndex) => (selected.has(binIndex) ? sum + (bin[key] ?? 0) : sum),
                0,
              );
        return {
          key,
          matchedTexts,
          color:
            termColors[matchedTexts[0] ?? matchedText] ??
            VIZ_PALETTE[index % VIZ_PALETTE.length] ??
            AGGREGATE_DEFAULT_COLOR,
          label: matchedText,
          hidden: matchedTexts.every((value) => excludedMatchedTexts.has(value)),
          countLabel:
            selected.size === 0
              ? `${matchedText} (${String(total)})`
              : `${matchedText} (${String(selectedTotal)}/${String(total)})`,
        };
      });
  }, [
    bins,
    excludedMatchedTexts,
    labelsByKey,
    matchedTextsByKey,
    selection?.selectedIndices,
    termColors,
    totalsByKey,
  ]);
  const series = allSeries.filter((item) => !item.hidden);

  const chartData = useMemo(
    () => (chartMode === 'cumulative' ? buildCumulativeChartData(bins, series) : bins),
    [bins, chartMode, series],
  );

  const hasSelection = !!selection && selection.selectedIndices.size > 0;
  const areaOpacity = hasSelection ? 0.2 : 0.35;
  const usesGroupedBars = chartMode === 'density-bar' && binCount <= GROUPED_BAR_MAX_BIN_COUNT;
  const usesStackedBars = chartMode === 'density-bar' && !usesGroupedBars;
  const usesSelectionVisual = hasSelection && chartMode === 'density-bar';
  const source = usesSelectionVisual
    ? chartData.map((row, index) => ({
        ...row,
        [SELECTION_DIMENSION]: selection.selectedIndices.has(index) ? 1 : 0,
      }))
    : chartData;
  // Stacks draw their first series at the bottom: build stacked modes in
  // reverse so the first source sits on top, and the stack and the tooltip read
  // top to bottom in the same order (issue 243).
  const stacked = usesStackedBars || chartMode === 'density-area';
  const drawOrder = stacked ? [...series].reverse() : series;
  const seriesOptions = drawOrder.map((item) => {
    const common = {
      id: item.key,
      name: item.label ?? item.key,
      encode: { x: 'binCenter', y: item.key, tooltip: [item.key] },
      itemStyle: { color: item.color },
    };
    if (chartMode === 'density-bar') {
      return {
        ...common,
        ...buildEChartsSeriesStates({ chartType: 'bar' }),
        type: 'bar' as const,
        stack: usesStackedBars ? 'density' : undefined,
        barGap: usesGroupedBars ? '10%' : '0%',
        barCategoryGap: usesGroupedBars ? '8%' : '4%',
        itemStyle: {
          color: item.color,
          borderRadius: usesStackedBars ? 0 : [4, 4, 0, 0],
        },
      };
    }
    return {
      ...common,
      ...buildEChartsSeriesStates(
        chartMode === 'density-area'
          ? {
              chartType: 'area',
              areaOpacity,
              selectedIndices: selection?.selectedIndices,
              emphasizeSelection: true,
            }
          : {
              chartType: 'line',
              selectedIndices: selection?.selectedIndices,
              emphasizeSelection: true,
            },
      ),
      type: 'line' as const,
      // Same selection style as Trends (issue 191): white-ringed selected dots.
      ...(hasSelection
        ? { itemStyle: { color: item.color, borderColor: '#ffffff', borderWidth: 2 } }
        : {}),
      ...(chartMode === 'cumulative' ? { step: 'middle' as const } : { smooth: true }),
      ...(chartMode === 'density-area' ? { stack: 'density' } : {}),
      showSymbol: chartMode === 'density-line' || hasSelection,
      lineStyle: { color: item.color, width: 2 },
      areaStyle:
        chartMode === 'density-area' ? { color: item.color, opacity: areaOpacity } : undefined,
    };
  });
  // A soft band over the selected bins, as in Trends (issue 191). Bars keep
  // their dimming instead.
  const selectionBand =
    hasSelection && chartMode !== 'density-bar'
      ? selectedBinRanges(selection.selectedIndices, binCount)
      : [];
  const chartSeries =
    selectionBand.length > 0
      ? seriesOptions.map((item, index) =>
          index === 0
            ? {
                ...item,
                markArea: {
                  silent: true,
                  itemStyle: { color: SELECTION_BAND_COLOR },
                  data: selectionBand.map(([start, end]) => [{ xAxis: start }, { xAxis: end }]),
                },
              }
            : item,
        )
      : seriesOptions;
  const chartOption: EChartsCoreOption = {
    dataset: {
      dimensions: [
        'binCenter',
        ...series.map((item) => item.key),
        ...(usesSelectionVisual ? [SELECTION_DIMENSION] : []),
      ],
      source,
    },
    // containLabel covers tick labels, not axis names: leave room for the
    // rotated y name on the left and the x name above the zoom slider.
    grid: { containLabel: true, top: 10, right: 12, bottom: 52, left: 30 },
    tooltip: {
      trigger: 'axis',
      renderMode: 'richText',
      confine: true,
      axisPointer: { type: 'line' },
      formatter: (rawParams: unknown) => {
        const params = Array.isArray(rawParams)
          ? (rawParams as { value?: Record<string, unknown>; seriesId?: string; marker?: string }[])
          : [];
        const row = params[0]?.value;
        const lines = [formatBinRange(Number(row?.binCenter), binCount)];
        // Each line starts with its source's colour dot (issue 243).
        const markers = new Map(params.map((param) => [param.seriesId, param.marker ?? '']));
        for (const item of series) {
          lines.push(
            `${markers.get(item.key) ?? ''}${item.label ?? item.key}: ${displayChartValue(row?.[item.key])}`,
          );
        }
        return lines.join('\n');
      },
    },
    xAxis: {
      type: 'value',
      min: 0,
      max: 100,
      interval: 20,
      axisLine: { show: false },
      axisTick: { show: false },
      axisLabel: { formatter: portableFormatter({ kind: 'percent', round: true }), margin: 8 },
      splitLine: { show: false },
      name: 'Position in document (%)',
      nameLocation: 'middle',
      nameGap: 26,
      nameTextStyle: { color: 'var(--vscode-descriptionForeground)' },
    },
    // The second, hidden axis carries the slider overview (issue 269).
    yAxis: [
      {
        type: 'value',
        minInterval: 1,
        axisLine: { show: false },
        axisTick: { show: false },
        axisLabel: { margin: 8 },
        splitLine: { lineStyle: { color: 'var(--vscode-charts-lines)' } },
        name: chartMode === 'cumulative' ? 'Matches so far' : 'Matches',
        nameLocation: 'middle',
        nameGap: 34,
        nameTextStyle: { color: 'var(--vscode-descriptionForeground)' },
      },
      OVERVIEW_Y_AXIS,
    ],
    // Per-item opacity is encoded for bars. Line and area modes show selection
    // through their point symbols instead.
    ...(usesSelectionVisual
      ? {
          visualMap: {
            type: 'piecewise',
            show: false,
            dimension: SELECTION_DIMENSION,
            // The slider overview is series 0, so the sources start at 1.
            seriesIndex: seriesOptions.map((_, index) => index + 1),
            pieces: [
              { value: 1, opacity: 1 },
              { value: 0, opacity: 0.25 },
            ],
          },
        }
      : {}),
    // First, because ECharts draws the slider's overview from the first
    // series: the total of all sources per bin (issue 269).
    series: [
      sliderOverviewSeries(
        sliderOverviewData({
          data: chartData,
          xKey: 'binCenter',
          xAxisType: 'value',
          extent: [0, 100],
          totals: chartData.map((row) =>
            series.reduce((sum, item) => {
              const value = row[item.key];
              return sum + (typeof value === 'number' && Number.isFinite(value) ? value : 0);
            }, 0),
          ),
        }),
        1,
      ),
      ...chartSeries,
    ],
  };
  const getPointSummary = (index: number) => {
    const row = chartData[index];
    if (!row) return `Bin ${String(index + 1)}`;
    const values = series.map(
      (item) => `${item.label ?? item.key}: ${displayChartValue(row[item.key])}`,
    );
    return `${formatBinRange(Number(row.binCenter), binCount)}. ${values.join(', ')}`;
  };
  const dataResetKey = `${String(binCount)}:${JSON.stringify(bins)}`;

  /** Chart details shown above an image or HTML download. */
  const exportHeader = (): ChartExportHeaderItem[] => [
    { label: 'Title', value: titleText },
    { label: 'Mode', value: CHART_MODE_LABELS[chartMode] },
    { label: 'Search', value: searchWord || '—' },
    { label: 'Bins', value: String(binCount) },
    ...(splitBySource && sources.length > 0
      ? [
          sources.length > 1
            ? { label: 'Data Blocks', value: `${sources.join(' + ')} (combined)` }
            : { label: 'Data Block', value: sources.join('') },
        ]
      : []),
  ];

  /**
   * Interactive HTML download (issue 278): the chart as shown, with tooltips,
   * legend toggles and zoom, in one offline file.
   */
  const handleDownloadHtml = async () => {
    if (!chartContainerRef.current) {
      toast.error('Chart not available for export.');
      return;
    }
    try {
      await downloadChartAsHtml(chartContainerRef.current, {
        nodeName: dataBlockLabel,
        toolSuffix: exportSuffix,
        title: titleText,
        header: exportHeader(),
      });
    } catch (error) {
      toastError(error, 'Try again.', { title: "Couldn't export the chart." });
    }
  };

  /**
   * Called by: ConcordanceDispersionSummary download dialog to export the rendered chart.
   * Flow: verify the chart SVG exists, assemble export header and legend metadata, then download the dispersion chart or show a toast error.
   */
  const handleDownload = async (format: ChartImageFormat) => {
    if (!chartContainerRef.current) {
      toast.error('Chart not available for export.');
      return;
    }
    const svg = findSvgInContainer(chartContainerRef.current);
    if (!svg) {
      toast.error('Chart SVG not found.');
      return;
    }
    const header = exportHeader();
    const legendType: ChartExportLegendItem['type'] =
      chartMode === 'density-bar' ? 'bar' : chartMode === 'density-area' ? 'area' : 'line';
    const legend: ChartExportLegendItem[] = allSeries.map((item) => ({
      label: item.countLabel,
      color: item.color,
      type: legendType,
      hidden: item.hidden,
    }));
    try {
      await downloadChartAs(svg, {
        nodeName: dataBlockLabel,
        toolSuffix: exportSuffix,
        format,
        header,
        legend,
      });
    } catch (error) {
      toastError(error, 'Try again.', { title: "Couldn't export the chart." });
    }
  };

  return (
    <>
      <FilterableSeriesControls
        items={allSeries.map((item) => ({
          key: item.key,
          color: item.color,
          text: item.countLabel,
          label: item.countLabel,
          hidden: item.hidden,
        }))}
        ariaLabel="Matched terms"
        pressedWhenHidden
        uncased={uncasedMatchedTexts}
        onUncasedChange={onUncasedMatchedTextsChange}
        onClearSelection={selection?.onClear}
        clearSelectionDisabled={!selection || selection.selectedIndices.size === 0}
        onToggle={
          onToggleMatchedTexts
            ? (key) => {
                const item = allSeries.find((candidate) => candidate.key === key);
                if (item) onToggleMatchedTexts(item.matchedTexts);
              }
            : undefined
        }
        onColorChange={
          onTermColorChange
            ? (key, color) => {
                const item = allSeries.find((candidate) => candidate.key === key);
                const term = item?.label ?? item?.matchedTexts[0];
                if (term) onTermColorChange(term, color);
              }
            : undefined
        }
      />
      {showChart ? (
        <Card data-testid="concordance-dispersion-chart">
          <CardHeader className="gap-3 pb-2 md:flex-row md:items-start md:justify-between">
            <div className="space-y-1">
              <CardTitle className="text-body">{chartTitle}</CardTitle>
              {combinedNote ? (
                <p className="text-label-secondary text-description">{combinedNote}</p>
              ) : null}
            </div>
            <div className="flex flex-wrap items-center justify-end gap-3">
              {onBinCountChange && (
                <div className="flex items-center gap-2 text-body text-foreground">
                  <span id={`${controlId}-bin-count`}>Sections</span>
                  <Select
                    value={String(binCount)}
                    onValueChange={(value) => {
                      const parsed = Number.parseInt(value, 10) as DispersionDisplayBinCount;
                      if ((DISPERSION_DISPLAY_BIN_COUNTS as readonly number[]).includes(parsed)) {
                        onBinCountChange(parsed);
                      }
                    }}
                  >
                    <SelectTrigger
                      aria-labelledby={`${controlId}-bin-count`}
                      className="h-8 w-24 px-2 py-1"
                    >
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectGroup>
                        {DISPERSION_DISPLAY_BIN_COUNTS.map((value) => (
                          <SelectItem key={value} value={String(value)}>
                            {value}
                          </SelectItem>
                        ))}
                      </SelectGroup>
                    </SelectContent>
                  </Select>
                </div>
              )}
              {onChartModeChange && (
                <div className="flex items-center gap-2 text-body text-foreground">
                  <span id={`${controlId}-chart-mode`}>Chart</span>
                  <Popover open={chartMenuOpen} onOpenChange={setChartMenuOpen}>
                    <PopoverTrigger asChild>
                      <Button
                        type="button"
                        variant="outline"
                        role="combobox"
                        aria-labelledby={`${controlId}-chart-mode`}
                        aria-expanded={chartMenuOpen}
                        className="h-8 w-36 justify-between px-2 py-1 font-normal"
                      >
                        <span className="truncate">{CHART_MODE_LABELS[chartMode]}</span>
                        <ChevronDown className="size-4 shrink-0 opacity-50" />
                      </Button>
                    </PopoverTrigger>
                    <PopoverContent align="end" className="w-44 p-1">
                      <div className="space-y-0.5">
                        {/* Every chart type in one list (issue 205). */}
                        {CONCORDANCE_DISPERSION_CHART_MODES.map((value) => (
                          <button
                            key={value}
                            type="button"
                            className="flex w-full items-center justify-between rounded-sm px-2 py-1.5 text-left text-body hover:bg-list-hover hover:text-foreground focus-visible:bg-list-hover focus-visible:text-foreground focus-visible:outline-hidden"
                            onClick={() => {
                              onChartModeChange(value);
                              setChartMenuOpen(false);
                            }}
                          >
                            {CHART_MODE_LABELS[value]}
                            {chartMode === value && <Check className="size-4" />}
                          </button>
                        ))}
                      </div>
                    </PopoverContent>
                  </Popover>
                </div>
              )}
              <Button
                variant="outline"
                size="icon"
                aria-label="Download dispersion summary"
                onClick={() => {
                  setDownloadDialogOpen(true);
                }}
                disabled={series.length === 0}
              >
                <Download className="h-4 w-4" />
              </Button>
            </div>
          </CardHeader>
          <CardContent ref={chartContainerRef} className="pb-2">
            <ResultFrame storageKey="concordance.dispersion-chart" minHeight={180}>
              {(frameHeight) => (
                <ResultChartFit frameHeight={frameHeight} fallbackHeight={CHART_HEIGHT}>
                  {(chartHeight) => (
                    <EChartsView
                      option={chartOption}
                      height={chartHeight}
                      pointCount={chartData.length}
                      dataResetKey={dataResetKey}
                      ariaLabel={`${chartTitle}. ${titleText}`}
                      selectedIndices={selection?.selectedIndices}
                      onSelect={selection?.onSelect}
                      selectionHint="Click a section to select it, click it again to deselect it, and Shift-click another section to select every section in between."
                      getPointSummary={getPointSummary}
                      testId="concordance-echarts"
                    />
                  )}
                </ResultChartFit>
              )}
            </ResultFrame>
          </CardContent>
          <ChartImageDownloadDialog
            open={downloadDialogOpen}
            onOpenChange={setDownloadDialogOpen}
            title="Download dispersion summary"
            onConfirm={(format) => {
              void handleDownload(format);
            }}
            onConfirmHtml={() => {
              void handleDownloadHtml();
            }}
          />
        </Card>
      ) : null}
    </>
  );
}
