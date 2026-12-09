import { ResultFrame } from '@/features/views/common/components/ResultFrame';
import React, { useLayoutEffect, useRef, useState } from 'react';
import type { TopicModelingTopic } from '@/api';
import JSZip from 'jszip';
import { PanelBottom, PanelRight } from 'lucide-react';
import { toast } from 'sonner';
import { ResizeHandle } from '@/components/layout/ResizeHandle';
import { ColorPickerPopover } from '@/features/views/common/components/NodeColorPicker';
import { VIZ_PALETTE } from '@/features/views/common/vizPalette';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { ChartImageDownloadDialog } from '@/components/ui/ChartImageDownloadDialog';
import {
  buildChartBlob,
  type ChartExportHeaderItem,
  type ChartImageFormat,
} from '@/lib/chartExport';
import { csvBlob, saveBlob } from '@/lib/download';
import { buildTopicsCSV } from './topicModelingCsv';
import { TopicModelingFlowChart } from './TopicModelingFlowChart';
import {
  buildTopicBubbleModels,
  DEFAULT_TOPIC_GRAPH_PLANE,
  topicGraphPlaneFor,
  topicCorpusColors,
  topicCorpusLegend,
  type TopicColorScheme,
} from './topicModelingGraph';
import { TopicSelectionPanel } from './TopicSelectionPanel';
import {
  CHART_MIN_WIDTH,
  CHART_SHARE_STEP,
  DEFAULT_TOPIC_CHART_LAYOUT,
  DIVIDER_WIDTH,
  SIDE_LAYOUT_MIN_WIDTH,
  SIDE_MIN_WIDTH,
  type TopicChartLayout,
  topicChartWidth,
} from './topicChartLayout';
import { toastError } from '@/lib/toastError';
import { downloadTopicBubbleHtml } from './topicBubbleHtmlExport';
import { useTopicNames } from './topicNamesContext';

interface Props {
  topics: TopicModelingTopic[];
  exportTopics?: TopicModelingTopic[];
  selectedTopicIds: Set<number>;
  onToggleTopicSelection: (id: number) => void;
  onClearSelection: () => void;
  /** The search box's text: matches are coloured at once. */
  topicSearchQuery: string;
  onTopicSearchQueryChange: (query: string) => void;
  /** The search last applied: what fades bubbles and narrows the list. Defaults to the box's text. */
  appliedTopicSearchQuery?: string;
  /** Each search term's colour slot, so a term keeps its colour. */
  topicSearchTermSlots?: ReadonlyMap<string, number>;
  /** Left-click on a word in a bubble's word cloud: add or remove it as a search term. */
  onSearchWordClick?: (word: string) => void;
  /** Right-click on a word in a bubble's word cloud: add it to the stop words. */
  onStopWordAdd?: (word: string) => void;
  corpusSizes: number[];
  panelNodeIds: string[];
  nodeColors: Record<string, string>;
  defaultPalette: string[];
  projectionKey: string;
  onViewReady: (projectionKey: string) => void;
  nodeNames?: string[];
  clusterCount?: number;
  exportDisabled?: boolean;
  randomSeed?: number;
  topNTopics?: number;
  /**
   * Result controls beside the graph on a wide card, otherwise between it and
   * the Topic lists. A function learns which, and receives the button that moves them (issue 433).
   */
  controlRowSlot?:
    | React.ReactNode
    | ((layout: { beside: boolean; placementToggle: React.ReactNode }) => React.ReactNode);
  /** Single-corpus metadata colouring chosen under "Colour by". */
  colorScheme?: TopicColorScheme | null;
  /** A legend dot gives its value another colour. */
  onColorGroupColorChange?: (key: string, color: string) => void;
  /** A legend label leaves its value out of the colouring, or brings it back. */
  onColorGroupToggle?: (key: string) => void;
  /** The run whose example segments the list can show (issue 353). */
  workspaceId?: string;
  analysisId?: string;
  /** Where the settings and legend sit, and the chart's width (issue 433). */
  chartLayout?: TopicChartLayout;
  onChartLayoutChange?: (layout: TopicChartLayout) => void;
}

/**
 * Maps each metadata colour to its value, beside or under the graph.
 * With handlers (Chao, 9 Dec 2026) the dot opens the colour picker the Data
 * Blocks use, and the label leaves the value out of the colouring or brings
 * it back; a value left out is faded and struck through with a hollow dot,
 * as hidden entries are in the chart downloads.
 */
function TopicColorLegend({
  scheme,
  onColorChange,
  onToggle,
}: {
  scheme: TopicColorScheme;
  onColorChange?: (key: string, color: string) => void;
  onToggle?: (key: string) => void;
}) {
  return (
    <div
      role="group"
      aria-label={`Bubble colours by ${scheme.column}`}
      className="flex flex-wrap items-center gap-x-3 gap-y-1 text-label-secondary text-description"
    >
      <span className="font-medium text-foreground">{scheme.column}:</span>
      {scheme.groups.map((group, index) => {
        const dot = (
          <span
            aria-hidden="true"
            className="inline-block size-3 rounded-full"
            style={
              group.excluded
                ? { boxShadow: `inset 0 0 0 1.5px ${group.color}` }
                : { background: group.color }
            }
          />
        );
        return (
          <span key={`${group.key}:${String(index)}`} className="inline-flex items-center gap-1">
            {onColorChange ? (
              <ColorPickerPopover
                name={group.label}
                color={group.color}
                presets={VIZ_PALETTE}
                onChange={(color) => {
                  onColorChange(group.key, color);
                }}
              >
                <button
                  type="button"
                  aria-label={`Change colour for ${group.label}`}
                  title="Change colour"
                  className="-m-1 inline-flex size-5 items-center justify-center rounded-full hover:bg-hover focus-visible:ring-1 focus-visible:ring-focus focus-visible:outline-hidden"
                >
                  {dot}
                </button>
              </ColorPickerPopover>
            ) : (
              dot
            )}
            {onToggle ? (
              <button
                type="button"
                aria-pressed={!group.excluded}
                title={
                  group.excluded
                    ? `Colour the bubbles by ${group.label} again`
                    : `Leave ${group.label} out of the colouring`
                }
                className={cn(
                  'rounded-sm px-0.5 hover:bg-hover focus-visible:ring-1 focus-visible:ring-focus focus-visible:outline-hidden',
                  group.excluded && 'line-through opacity-60',
                )}
                onClick={() => {
                  onToggle(group.key);
                }}
              >
                {group.label}
              </button>
            ) : (
              <span className={cn(group.excluded && 'line-through opacity-60')}>{group.label}</span>
            )}
          </span>
        );
      })}
    </div>
  );
}

/** Names each Data Block's colour and the blend between them (issue 281). */
function TopicCorpusLegend({ items }: { items: { label: string; color: string }[] }) {
  return (
    <div
      role="group"
      aria-label="Bubble colours by Data Block"
      className="flex flex-wrap items-center gap-x-3 gap-y-1 text-label-secondary text-description"
    >
      <span className="font-medium text-foreground">Bubble colour:</span>
      {items.map((item, index) => (
        <span key={`${item.label}:${String(index)}`} className="inline-flex items-center gap-1">
          <span
            aria-hidden="true"
            className="inline-block size-3 rounded-full"
            style={{ background: item.color }}
          />
          {item.label}
        </span>
      ))}
    </div>
  );
}

const TM_CSV_OPTION = {
  id: 'includeCSV',
  label: 'Include representative words (CSV)',
  defaultChecked: true,
} as const;
const EMPTY_TOPIC_IDS = new Set<number>();

/** Composes the React Flow topic graph, export dialog, result controls, Topic list and examples. */
export function TopicModelingBubbleChartSection({
  topics,
  exportTopics = topics,
  selectedTopicIds,
  onToggleTopicSelection,
  onClearSelection,
  topicSearchQuery,
  onTopicSearchQueryChange,
  appliedTopicSearchQuery = topicSearchQuery,
  topicSearchTermSlots,
  onSearchWordClick,
  onStopWordAdd,
  corpusSizes,
  panelNodeIds,
  nodeColors,
  defaultPalette,
  projectionKey,
  onViewReady,
  nodeNames,
  clusterCount,
  exportDisabled = false,
  randomSeed,
  topNTopics,
  controlRowSlot,
  colorScheme = null,
  onColorGroupColorChange,
  onColorGroupToggle,
  workspaceId,
  analysisId,
  chartLayout = DEFAULT_TOPIC_CHART_LAYOUT,
  onChartLayoutChange,
}: Props) {
  const corpusCount = corpusSizes.length;
  const chartRef = useRef<HTMLDivElement | null>(null);
  // On a wide card the options and legend sit in a compact column beside the
  // chart; the divider sets the chart's width, double-click returns to the
  // default, and an icon moves the options below (issue 433).
  const layoutRef = useRef<HTMLDivElement | null>(null);
  const [layoutBox, setLayoutBox] = useState<{
    width: number;
    height: number;
  } | null>(null);
  const [dragShare, setDragShare] = useState<number | null>(null);
  useLayoutEffect(() => {
    const element = layoutRef.current;
    if (!element) return undefined;
    const measure = () => {
      const rect = element.getBoundingClientRect();
      const next = {
        width: Math.round(rect.width),
        height: Math.round(rect.height),
      };
      setLayoutBox((current) =>
        current?.width === next.width && current.height === next.height ? current : next,
      );
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => {
      observer.disconnect();
    };
  }, []);
  const sideAvailable = layoutBox !== null && layoutBox.width >= SIDE_LAYOUT_MIN_WIDTH;
  const beside = sideAvailable && chartLayout.placement === 'side';
  const chartShare = dragShare ?? chartLayout.chartShare;
  const chartWidth = beside ? topicChartWidth(layoutBox, chartShare) : null;
  const shareAt = (clientX: number) => {
    const bounds = layoutRef.current?.getBoundingClientRect();
    if (!bounds || bounds.width <= 0) return chartShare;
    return topicChartWidth(bounds, (clientX - bounds.left) / bounds.width) / bounds.width;
  };
  const commitShare = (share: number | null) => {
    setDragShare(null);
    onChartLayoutChange?.({ ...chartLayout, chartShare: share });
  };
  const [downloadDialogOpen, setDownloadDialogOpen] = useState(false);
  const [lassoMode, setLassoMode] = useState(false);
  const [lassoFilter, setLassoFilter] = useState({
    projectionKey,
    topicIds: EMPTY_TOPIC_IDS,
  });
  const [listHover, setListHover] = useState({
    projectionKey,
    topicId: null as number | null,
  });
  const lassoTopicIds =
    lassoFilter.projectionKey === projectionKey ? lassoFilter.topicIds : EMPTY_TOPIC_IDS;
  const hoveredTopicId = listHover.projectionKey === projectionKey ? listHover.topicId : null;
  // The Topic whose examples are shown (issue 353). Topic ids change with the
  // Topics slider, so it belongs to one projection.
  const [shown, setShown] = useState({
    projectionKey,
    topicId: null as number | null,
  });
  const shownTopicId =
    shown.projectionKey === projectionKey && topics.some((topic) => topic.id === shown.topicId)
      ? shown.topicId
      : null;
  const toggleShownTopic = (topicId: number) => {
    setShown({
      projectionKey,
      topicId: shownTopicId === topicId ? null : topicId,
    });
  };
  // The map takes the canvas's shape, within limits (issue 308).
  const [canvasAspect, setCanvasAspect] = useState<number | null>(null);
  const plane =
    canvasAspect === null ? DEFAULT_TOPIC_GRAPH_PLANE : topicGraphPlaneFor(canvasAspect);
  const bubbles = buildTopicBubbleModels({
    topics,
    corpusSizes,
    panelNodeIds,
    nodeColors,
    defaultPalette,
    selectedTopicIds,
    lassoTopicIds,
    hoveredTopicId,
    shownTopicId,
    topicSearchQuery,
    appliedTopicSearchQuery,
    topicSearchTermSlots,
    colorScheme,
    plane,
  });
  const activeColorScheme = corpusCount === 1 ? colorScheme : null;

  const corpusPresentation = {
    corpusCount,
    panelNodeIds,
    nodeColors,
    defaultPalette,
    colorScheme: activeColorScheme,
    corpusSizes,
  };
  const examples =
    workspaceId && analysisId && clusterCount != null
      ? {
          workspaceId,
          analysisId,
          clusterCount,
          nodeNames: nodeNames ?? [],
          corpusColors: topicCorpusColors(corpusPresentation),
          colorScheme: activeColorScheme,
        }
      : undefined;
  const { names: topicNames } = useTopicNames();
  const corpusLegend = topicCorpusLegend(corpusPresentation, nodeNames ?? []);
  const exportLegend = activeColorScheme
    ? activeColorScheme.groups.map((group) => ({
        label: group.label,
        color: group.color,
        // A value left out of the colouring is faded and struck through.
        ...(group.excluded ? { hidden: true } : {}),
      }))
    : (corpusLegend ?? []);

  /** Chart details shown above an image or HTML download. */
  const exportHeader = (): ChartExportHeaderItem[] => [
    { label: 'Data Block', value: nodeNames?.join(', ') ?? 'data' },
    // One name for the topic count (issue 205).
    {
      label: 'Number of topics',
      value: clusterCount != null ? String(clusterCount) : '—',
    },
    {
      label: 'Top topics per document',
      value: topNTopics != null ? String(topNTopics) : '—',
    },
    {
      label: 'Random seed',
      value: randomSeed != null ? String(randomSeed) : '—',
    },
    { label: 'Topics in the chart', value: String(topics.length) },
    ...(activeColorScheme ? [{ label: 'Colour by', value: activeColorScheme.column }] : []),
  ];

  /**
   * Interactive HTML download (issue 279): the bubble picture as shown, with
   * a Find topics filter, hover cards and pan and zoom, in one offline file.
   */
  const handleDownloadChartHtml = async () => {
    const svg = chartRef.current?.querySelector<SVGSVGElement>(
      'svg[data-topic-modeling-export="true"]',
    );
    if (!svg) {
      toast.error('Chart not available for export.');
      return;
    }
    const nodeName = (nodeNames ?? []).filter(Boolean).join('_') || 'data';
    try {
      await downloadTopicBubbleHtml(svg, {
        nodeName,
        title: `Topic Modelling: ${nodeNames?.join(', ') ?? 'data'}`,
        header: exportHeader(),
        legend: exportLegend,
        topics,
        presentation: corpusPresentation,
        nodeNames: nodeNames ?? [],
        query: topicSearchQuery,
        names: topicNames,
      });
    } catch (error) {
      toastError(error, 'Try again.', { title: "Couldn't export chart." });
    }
  };

  const handleDownloadChart = async (format: ChartImageFormat, extras: Record<string, boolean>) => {
    const svg = chartRef.current?.querySelector<SVGSVGElement>(
      'svg[data-topic-modeling-export="true"]',
    );
    if (!svg) {
      toast.error('Chart not available for export.');
      return;
    }
    const nodeName = (nodeNames ?? []).filter(Boolean).join('_') || 'data';
    const header = exportHeader();
    try {
      if (extras.includeCSV ?? false) {
        const { blob: imageBlob, filename: imageFilename } = await buildChartBlob(svg, {
          nodeName,
          toolSuffix: 'tm',
          format,
          header,
          legend: exportLegend,
        });
        const safeBaseName = nodeName.replace(/[<>:"\\|?*/\s]+/g, '_').slice(0, 60) || 'data';
        const zip = new JSZip();
        zip.file(imageFilename, imageBlob);
        zip.file(
          `${safeBaseName}_tm_topics.csv`,
          csvBlob(buildTopicsCSV(exportTopics, selectedTopicIds, nodeNames ?? [])),
        );
        await saveBlob(await zip.generateAsync({ type: 'blob' }), `${safeBaseName}_tm.zip`);
      } else {
        const { blob, filename } = await buildChartBlob(svg, {
          nodeName,
          toolSuffix: 'tm',
          format,
          header,
          legend: exportLegend,
        });
        await saveBlob(blob, filename);
      }
    } catch (error) {
      toastError(error, 'Try again.', { title: "Couldn't export chart." });
    }
  };

  const placementToggle =
    sideAvailable && onChartLayoutChange ? (
      <Button
        variant="ghost"
        size="icon"
        className="size-7"
        aria-label={
          beside ? 'Move the options below the chart' : 'Move the options beside the chart'
        }
        title={beside ? 'Move the options below the chart' : 'Move the options beside the chart'}
        onClick={() => {
          onChartLayoutChange({ ...chartLayout, placement: beside ? 'below' : 'side' });
        }}
      >
        {beside ? (
          <PanelBottom className="size-4" aria-hidden="true" />
        ) : (
          <PanelRight className="size-4" aria-hidden="true" />
        )}
      </Button>
    ) : null;
  const controls =
    typeof controlRowSlot === 'function'
      ? controlRowSlot({ beside, placementToggle })
      : controlRowSlot;
  const legend = activeColorScheme ? (
    <TopicColorLegend
      scheme={activeColorScheme}
      onColorChange={onColorGroupColorChange}
      onToggle={onColorGroupToggle}
    />
  ) : corpusLegend ? (
    <TopicCorpusLegend items={corpusLegend} />
  ) : null;

  return (
    <>
      <div
        ref={layoutRef}
        data-testid="topic-chart-layout"
        data-settings-placement={beside ? 'side' : 'below'}
        className={beside ? 'flex items-stretch' : undefined}
        style={{ containerType: 'inline-size' }}
      >
        <div
          ref={chartRef}
          data-testid="topic-chart-column"
          className={beside ? 'relative shrink-0' : 'relative w-full'}
          style={chartWidth !== null ? { width: chartWidth } : undefined}
        >
          <ResultFrame
            storageKey="topic-modeling.bubbles"
            defaultHeight="clamp(320px, 55cqw, 520px)"
            minHeight={240}
            className="rounded-lg border border-surface-border-foreground/30 bg-editor"
            testId="topic-bubble-chart-shell"
          >
            <TopicModelingFlowChart
              bubbles={bubbles}
              plane={plane}
              onCanvasAspectChange={setCanvasAspect}
              corpusPresentation={corpusPresentation}
              projectionKey={projectionKey}
              lassoMode={lassoMode}
              lassoFilterActive={lassoTopicIds.size > 0}
              exportDisabled={exportDisabled}
              onToggleLassoMode={() => {
                setLassoMode((current) => !current);
                setListHover({ projectionKey, topicId: null });
              }}
              onAddLassoTopics={(topicIds) => {
                setLassoFilter((current) => ({
                  projectionKey,
                  topicIds: new Set([
                    ...(current.projectionKey === projectionKey
                      ? current.topicIds
                      : EMPTY_TOPIC_IDS),
                    ...topicIds,
                  ]),
                }));
              }}
              onClearLassoFilter={() => {
                setLassoFilter({ projectionKey, topicIds: EMPTY_TOPIC_IDS });
              }}
              onDownload={() => {
                setDownloadDialogOpen(true);
              }}
              onViewReady={onViewReady}
              onToggleTopicSelection={onToggleTopicSelection}
              onToggleShownTopic={examples ? toggleShownTopic : undefined}
              onWordClick={onSearchWordClick}
              onWordContextMenu={onStopWordAdd}
            />
          </ResultFrame>
        </div>
        {beside ? (
          <ResizeHandle
            orientation="vertical"
            variant="bar"
            isDragging={dragShare !== null}
            aria-label="Resize the chart and its settings"
            aria-valuenow={Math.round(((chartWidth ?? 0) / layoutBox.width) * 100)}
            aria-valuemin={Math.round((CHART_MIN_WIDTH / layoutBox.width) * 100)}
            aria-valuemax={Math.round(
              ((layoutBox.width - DIVIDER_WIDTH - SIDE_MIN_WIDTH) / layoutBox.width) * 100,
            )}
            tabIndex={0}
            title="Drag to resize. Double-click to reset."
            data-testid="topic-chart-divider"
            onPointerDown={(event) => {
              if (event.button !== 0) return;
              event.preventDefault();
              event.currentTarget.setPointerCapture(event.pointerId);
              setDragShare(shareAt(event.clientX));
            }}
            onPointerMove={(event) => {
              if (dragShare !== null) setDragShare(shareAt(event.clientX));
            }}
            onPointerUp={(event) => {
              if (dragShare === null) return;
              event.currentTarget.releasePointerCapture(event.pointerId);
              commitShare(shareAt(event.clientX));
            }}
            onPointerCancel={() => {
              setDragShare(null);
            }}
            onDoubleClick={() => {
              commitShare(null);
            }}
            onKeyDown={(event) => {
              if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
              event.preventDefault();
              const current = (chartWidth ?? 0) / layoutBox.width;
              const next =
                current + (event.key === 'ArrowLeft' ? -CHART_SHARE_STEP : CHART_SHARE_STEP);
              commitShare(topicChartWidth(layoutBox, next) / layoutBox.width);
            }}
          />
        ) : null}
        {beside ? (
          // The side column scrolls within the chart's height, so the chart
          // sets the row's height and the results pane can share it out.
          <div className="relative min-w-0 flex-1" data-testid="topic-chart-side">
            <div className="absolute inset-0 space-y-3 overflow-y-auto pl-2">
              {legend}
              {controls ?? null}
            </div>
          </div>
        ) : null}
      </div>

      {beside ? null : legend}
      {beside ? null : (controls ?? null)}

      <TopicSelectionPanel
        topics={topics}
        selectedTopicIds={selectedTopicIds}
        onToggleTopicSelection={onToggleTopicSelection}
        onClearSelection={onClearSelection}
        topicSearchQuery={topicSearchQuery}
        appliedTopicSearchQuery={appliedTopicSearchQuery}
        topicSearchTermSlots={topicSearchTermSlots}
        lassoTopicIds={lassoTopicIds}
        corpusPresentation={corpusPresentation}
        hoveredTopicId={hoveredTopicId}
        onHoveredTopicChange={(topicId) => {
          setListHover({ projectionKey, topicId });
        }}
        shownTopicId={shownTopicId}
        shownTopicColor={bubbles.find((bubble) => bubble.id === shownTopicId)?.fill}
        onToggleShownTopic={toggleShownTopic}
        onClearFilters={() => {
          onTopicSearchQueryChange('');
          setLassoFilter({ projectionKey, topicIds: EMPTY_TOPIC_IDS });
        }}
        examples={examples}
      />

      <ChartImageDownloadDialog
        open={downloadDialogOpen}
        onOpenChange={setDownloadDialogOpen}
        title="Download topic model chart"
        extraOptions={[TM_CSV_OPTION]}
        onConfirm={(format, extras) => {
          void handleDownloadChart(format, extras);
        }}
        onConfirmHtml={() => {
          void handleDownloadChartHtml();
        }}
      />
    </>
  );
}
