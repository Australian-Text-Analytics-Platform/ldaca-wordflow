import { ResultFrame } from '@/features/views/common/components/ResultFrame';
import { Download } from 'lucide-react';
import { memo, useMemo, useState } from 'react';
import HelpIcon from '@/components/help/HelpIcon';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';
import { ResponsiveWordCloud } from '@/features/views/common/components/ResponsiveWordCloud';
import {
  createTokenFilterMatcher,
  type NodeResultView,
  type NormalizedNodeResult,
  type TokenFrequencyStatisticsEntry,
} from '../../tokenFrequencyAdapters';
import { TokenFrequencyStatisticsTable } from './TokenFrequencyStatisticsTable';
import type { WordCloudChartContext } from '../../hooks/useTokenFrequencyDownloads';
import {
  describeJuxtorpusAllShown,
  describeJuxtorpusEnd,
  describeJuxtorpusMinimumSource,
  JUXTORPUS_ENDS,
  type JuxtorpusEnd,
  type JuxtorpusTypedMinUses,
  juxtorpusSuggestion,
  parseJuxtorpusMinUses,
  selectJuxtorpusWords,
} from '../../juxtorpusSelection';
import { NudgeCard } from '@/features/nudges/NudgeCard';
import { NUDGE_TARGETS } from '@/features/nudges/nudges';

const AUTOMATIC_MIN_USES: JuxtorpusTypedMinUses = { reference: null, study: null };
const NO_MIN_USES_INPUT: Record<JuxtorpusEnd, string> = { reference: '', study: '' };
const MIN_USES_TARGETS: Record<JuxtorpusEnd, string> = {
  reference: NUDGE_TARGETS.juxtorpusMinUsesReference,
  study: NUDGE_TARGETS.juxtorpusMinUsesStudy,
};
/**
 * The start of the sentence the minimum boxes complete, "Show words used at
 * least [5] times in A, [53] times in B"; also their download header line
 * (issue 565).
 */
const MIN_USES_LABEL = 'Show words used at least';

// Aspect ratio for the cloud SVG when sized from the container width. Keeps
// the cloud "landscape-ish" without dominating tall corpora layouts.
const UNIFIED_CLOUD_ASPECT_RATIO = 0.55;

// Floors keep the comparative cloud legible before the card's measured width is available.
const UNIFIED_CLOUD_MIN_WIDTH = 320;
const UNIFIED_CLOUD_MIN_HEIGHT = 340;

interface TokenFrequencyUnifiedTokenSectionProps {
  normalizedNodeResults: NormalizedNodeResult[];
  nodeDisplayResults: NodeResultView[];
  lastCompareNodeIds: string[];
  statistics: TokenFrequencyStatisticsEntry[] | null | undefined;
  appliedStopSet: Set<string>;
  effectiveTokenLimit: number;
  defaultTokenLimit: number;
  computeDisplayName: (nodeId: string, fallbackKey?: string) => string;
  getColorForNode: (nodeId: string, index?: number) => string;
  onDownloadWordCloud: (
    nodeKey: string,
    displayName: string,
    chartContext?: WordCloudChartContext,
  ) => void;
  onTokenClick: (token: string) => void;
  onTokenRightClick: (token: string) => void;
  registerWordCloudRef: (nodeKey: string, element: SVGSVGElement | null) => void;
  onDownloadFrequencyCsv: (label: string, rows: unknown[]) => void;
  /** Active sub-view from the parent results panel. */
  view: 'cloud' | 'list';
  /**
   * Optional wildcard filter lifted to the parent result panel and applied to
   * the Juxtorpus cloud, statistics table, and their exports.
   */
  tokenFilter?: string;
}

/**
 * Rendered by: TokenFrequencyResultsPanel to show comparative token-frequency output.
 */
const TokenFrequencyUnifiedTokenSectionInner = ({
  normalizedNodeResults,
  nodeDisplayResults,
  lastCompareNodeIds,
  statistics,
  appliedStopSet,
  effectiveTokenLimit,
  defaultTokenLimit,
  computeDisplayName,
  getColorForNode,
  onDownloadWordCloud,
  onTokenClick,
  onTokenRightClick,
  registerWordCloudRef,
  onDownloadFrequencyCsv,
  view,
  tokenFilter = '',
}: TokenFrequencyUnifiedTokenSectionProps) => {
  const [typedMinUses, setTypedMinUses] = useState<JuxtorpusTypedMinUses>(AUTOMATIC_MIN_USES);
  const [minUsesInput, setMinUsesInput] = useState(NO_MIN_USES_INPUT);
  const [minUsesError, setMinUsesError] = useState<string | null>(null);
  const filteredStatistics = useMemo(
    () => (statistics ?? []).filter((entry) => !appliedStopSet.has(entry.token.toLowerCase())),
    [appliedStopSet, statistics],
  );
  const tokenFilteredStatistics = useMemo(() => {
    const matchesTokenFilter = createTokenFilterMatcher(tokenFilter);
    return filteredStatistics.filter((entry) => matchesTokenFilter(entry.token));
  }, [filteredStatistics, tokenFilter]);

  const hasMultipleNodes =
    normalizedNodeResults.length >= 2 ||
    nodeDisplayResults.length >= 2 ||
    lastCompareNodeIds.length >= 2;

  if (!hasMultipleNodes) {
    return null;
  }

  const isComparative = normalizedNodeResults.length === 2 && lastCompareNodeIds.length === 2;
  // The gradient encodes backend comparison roles, not card position: node A
  // remains Reference and node B remains Study even when cards follow a
  // different tab-input display order.
  const resultById = new Map(nodeDisplayResults.map((result) => [result.nodeId, result]));
  const nodeAId = lastCompareNodeIds[0] ?? nodeDisplayResults[0]?.nodeId ?? '';
  const nodeBId = lastCompareNodeIds[1] ?? nodeDisplayResults[1]?.nodeId ?? '';
  const nodeAName = resultById.get(nodeAId)?.displayName ?? computeDisplayName(nodeAId, nodeAId);
  const nodeBName = resultById.get(nodeBId)?.displayName ?? computeDisplayName(nodeBId, nodeBId);
  const nodeAColor = getColorForNode(nodeAId || nodeAName, 0);
  const nodeBColor = getColorForNode(nodeBId || nodeBName, 1);

  // Each end's minimum is chosen afresh for the words on show unless a number
  // is typed. The parent remounts this section for each new result, so a typed
  // number lasts until the next run and every run starts automatic (issue 565).
  const limitForCloudBase =
    typeof effectiveTokenLimit === 'number' ? effectiveTokenLimit : defaultTokenLimit;
  const cloudLimit = Math.max(0, limitForCloudBase * 2);
  const juxtorpusSelection = selectJuxtorpusWords(tokenFilteredStatistics, {
    typedMinUses,
    cloudLimit,
  });
  const selectedCloudStats = juxtorpusSelection.words;
  const endNames = { reference: nodeAName, study: nodeBName };
  const endColors: Record<JuxtorpusEnd, string> = { reference: nodeAColor, study: nodeBColor };
  const suggestion = isComparative ? juxtorpusSuggestion(juxtorpusSelection, endNames) : null;
  // The boxes follow the order of the Data Block cards above, which may differ
  // from the Reference and Study roles.
  const displayIndex = (nodeId: string) => {
    const index = nodeDisplayResults.findIndex((result) => result.nodeId === nodeId);
    return index < 0 ? Number.POSITIVE_INFINITY : index;
  };
  const boxEnds: readonly JuxtorpusEnd[] =
    displayIndex(nodeBId) < displayIndex(nodeAId) ? ['study', 'reference'] : JUXTORPUS_ENDS;
  const allTypedAutomatic = JUXTORPUS_ENDS.every((end) => typedMinUses[end] === null);

  /** Applies one end's typed minimum on Enter or blur; an empty box returns it to automatic. */
  const applyMinUsesInput = (end: JuxtorpusEnd) => {
    const input = minUsesInput[end];
    const parsed = input.trim() ? parseJuxtorpusMinUses(input) : null;
    if (input.trim() && parsed === null) {
      setMinUsesError('Enter a whole number of 1 or more, or leave the box empty for automatic.');
      return;
    }
    setTypedMinUses((current) => ({ ...current, [end]: parsed }));
    setMinUsesInput((current) => ({ ...current, [end]: parsed === null ? '' : String(parsed) }));
    setMinUsesError(null);
  };

  /** Used by: TokenFrequencyUnifiedTokenSectionInner color blending to convert hex swatches into RGB channels. */
  const hexToRgb = (hex: string) => {
    const h = hex.replace('#', '');
    return {
      r: parseInt(h.substring(0, 2), 16),
      g: parseInt(h.substring(2, 4), 16),
      b: parseInt(h.substring(4, 6), 16),
    };
  };
  /** Used by: blend to convert RGB channels back into a hex swatch for SVG text fill. */
  const rgbToHex = (r: number, g: number, b: number) =>
    `#${[r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('')}`;
  const colorA = hexToRgb(nodeAColor);
  const colorB = hexToRgb(nodeBColor);
  /**
   * Used by: unified word-cloud data to blend between study and reference colors.
   * Flow: interpolate each RGB channel, round it, and convert the blended color
   * back to a hex swatch.
   */
  const blend = (t: number) => {
    /** Used by: blend to interpolate one RGB channel for the unified cloud gradient. */
    const lerp = (a: number, b: number, k: number) => a + (b - a) * k;
    const r = Math.round(lerp(colorB.r, colorA.r, t));
    const g = Math.round(lerp(colorB.g, colorA.g, t));
    const b = Math.round(lerp(colorB.b, colorA.b, t));
    return rgbToHex(r, g, b);
  };

  const words = selectedCloudStats.map((s) => {
    const denom = s.p1 + s.p2;
    const proportion = denom > 0 ? s.p1 / denom : 0.5;
    return {
      text: s.token,
      value: s.total,
      color: blend(Math.max(0, Math.min(1, proportion))),
    };
  });

  if (view === 'list') {
    return (
      <div className="space-y-3">
        {Array.isArray(statistics) && statistics.length > 0
          ? (() => {
              // lastCompareNodeIds is ordered [reference, study]; the
              // task-flow request builder puts the study Data Block last
              // (the user picks it via the radio in the parameter panel)
              // and the non-selected block becomes the reference at [0].
              const referenceId = lastCompareNodeIds[0] ?? null;
              const studyId = lastCompareNodeIds[1] ?? null;
              return (
                <TokenFrequencyStatisticsTable
                  statistics={filteredStatistics}
                  onDownloadFrequencyCsv={onDownloadFrequencyCsv}
                  onTokenClick={onTokenClick}
                  tokenFilter={tokenFilter}
                  referenceNodeName={referenceId ? computeDisplayName(referenceId) : null}
                  referenceColor={referenceId ? getColorForNode(referenceId, 0) : null}
                  studyNodeName={studyId ? computeDisplayName(studyId) : null}
                  studyColor={studyId ? getColorForNode(studyId, 1) : null}
                />
              );
            })()
          : null}
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <Card>
        <CardHeader className="pb-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-baseline gap-2">
              <CardTitle className="text-body font-semibold">Juxtorpus</CardTitle>
              <span className="text-label-secondary text-description">
                - based on keyword analysis.
              </span>
              <HelpIcon
                targetKey="analysis.token-frequency.unified-word-cloud"
                label="Unified word cloud"
                tooltip="Shows a combined comparative word cloud for the selected Data Block pair."
              />
            </div>
            <Button
              variant="outline"
              size="sm"
              aria-label="Download word cloud"
              title="Download word cloud"
              onClick={() => {
                // The download names both Data Blocks and their colours
                // (issue 281), so the cloud keeps its meaning outside Wordflow.
                onDownloadWordCloud('unified', 'Unified word cloud', {
                  header: [
                    { label: 'Title', value: 'Juxtorpus' },
                    { label: 'Reference', value: nodeAName },
                    { label: 'Study', value: nodeBName },
                    {
                      label: MIN_USES_LABEL,
                      value: describeJuxtorpusMinimumSource(juxtorpusSelection, endNames, boxEnds),
                    },
                  ],
                  legend: [
                    { label: `Reference: ${nodeAName}`, color: nodeAColor },
                    { label: 'Used about equally, for the corpus sizes', color: blend(0.5) },
                    { label: `Study: ${nodeBName}`, color: nodeBColor },
                  ],
                });
              }}
            >
              <Download className="h-4 w-4" />
            </Button>
          </div>
        </CardHeader>

        <CardContent>
          {isComparative ? (
            <div className="mb-3 space-y-1" data-testid="juxtorpus-minimum">
              <TooltipProvider delayDuration={300}>
                <div
                  role="group"
                  aria-label={MIN_USES_LABEL}
                  className="flex flex-wrap items-center gap-x-2 gap-y-1"
                >
                  <span className="text-body font-medium">{MIN_USES_LABEL}</span>
                  {boxEnds.map((end, index) => {
                    const inputId = `juxtorpus-min-uses-${end}`;
                    const description = describeJuxtorpusEnd(juxtorpusSelection, end, endNames);
                    return (
                      <div key={end} className="flex min-w-0 items-center gap-1.5">
                        <Tooltip>
                          <TooltipTrigger asChild>
                            <Input
                              id={inputId}
                              type="number"
                              min={1}
                              step={1}
                              inputMode="numeric"
                              className="h-8 w-20"
                              data-nudge-target={MIN_USES_TARGETS[end]}
                              value={minUsesInput[end]}
                              placeholder={String(juxtorpusSelection.ends[end].automaticMinUses)}
                              aria-describedby={`${inputId}-description`}
                              aria-invalid={minUsesError ? true : undefined}
                              onChange={(event) => {
                                const { value } = event.target;
                                setMinUsesInput((current) => ({ ...current, [end]: value }));
                              }}
                              onBlur={() => {
                                applyMinUsesInput(end);
                              }}
                              onKeyDown={(event) => {
                                if (event.key === 'Enter') {
                                  event.preventDefault();
                                  applyMinUsesInput(end);
                                }
                              }}
                            />
                          </TooltipTrigger>
                          <TooltipContent className="max-w-xs">{description}</TooltipContent>
                        </Tooltip>
                        <Label
                          htmlFor={inputId}
                          className="flex min-w-0 items-baseline leading-normal font-normal"
                        >
                          <span className="shrink-0 whitespace-pre">times in </span>
                          <span
                            className="max-w-64 truncate font-medium"
                            style={{ color: endColors[end] }}
                            title={endNames[end]}
                          >
                            {endNames[end]}
                          </span>
                        </Label>
                        {index < boxEnds.length - 1 ? (
                          <span aria-hidden="true" className="-ml-1.5">
                            ,
                          </span>
                        ) : null}
                        {/* The tooltip's text for screen readers, always present. */}
                        <span id={`${inputId}-description`} className="sr-only">
                          {description}
                        </span>
                      </div>
                    );
                  })}
                  <HelpIcon
                    targetKey="analysis.token-frequency.unified-word-cloud"
                    label="How many uses a word needs to show"
                    tooltip="Each Data Block has its own number: a word used relatively more in a Data Block shows only if used at least that many times in it. Leave a box empty to choose it automatically for the sizes of the two Data Blocks. Hover over a box to see what it lets through."
                  />
                  {allTypedAutomatic ? null : (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      title="Choose both automatically for the sizes of the two Data Blocks"
                      onClick={() => {
                        setTypedMinUses(AUTOMATIC_MIN_USES);
                        setMinUsesInput(NO_MIN_USES_INPUT);
                        setMinUsesError(null);
                      }}
                    >
                      Automatic
                    </Button>
                  )}
                </div>
              </TooltipProvider>
              {describeJuxtorpusAllShown(juxtorpusSelection, cloudLimit) ? (
                <p className="text-label-secondary text-description">
                  {describeJuxtorpusAllShown(juxtorpusSelection, cloudLimit)}
                </p>
              ) : null}
              {minUsesError ? (
                <p className="text-label-secondary text-error">{minUsesError}</p>
              ) : null}
              {suggestion ? (
                <NudgeCard
                  id={suggestion.id}
                  occurrence={suggestion.id}
                  detail={suggestion.detail}
                  targets={suggestion.ends.map((end) => MIN_USES_TARGETS[end])}
                />
              ) : null}
            </div>
          ) : null}
          <div className="rounded-lg border p-3">
            {isComparative && selectedCloudStats.length > 0 ? (
              <div className="space-y-3">
                <TooltipProvider delayDuration={0} skipDelayDuration={0}>
                  <div
                    className="flex items-center gap-1.5 text-body"
                    aria-label="Reference to Study colour scale"
                  >
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <span
                          tabIndex={0}
                          aria-label={`Reference: ${nodeAName}`}
                          className="inline-flex cursor-help items-center gap-1"
                        >
                          <span>Reference: {nodeAName}</span>
                          <span
                            aria-hidden="true"
                            className="inline-block h-4 w-4 rounded-sm"
                            style={{ backgroundColor: nodeAColor }}
                          />
                        </span>
                      </TooltipTrigger>
                      <TooltipContent>{nodeAName}</TooltipContent>
                    </Tooltip>
                    <div
                      className="h-2.5 w-28 rounded-sm"
                      aria-hidden="true"
                      style={{
                        background: `linear-gradient(to right, ${nodeAColor}, ${nodeBColor})`,
                      }}
                    />
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <span
                          tabIndex={0}
                          aria-label={`Study: ${nodeBName}`}
                          className="inline-flex cursor-help items-center gap-1"
                        >
                          <span
                            aria-hidden="true"
                            className="inline-block h-4 w-4 rounded-sm"
                            style={{ backgroundColor: nodeBColor }}
                          />
                          <span>Study: {nodeBName}</span>
                        </span>
                      </TooltipTrigger>
                      <TooltipContent>{nodeBName}</TooltipContent>
                    </Tooltip>
                  </div>
                </TooltipProvider>

                <div className="flex w-full justify-center">
                  <ResultFrame
                    storageKey="token-frequency.unified-cloud"
                    fill={false}
                    minHeight={UNIFIED_CLOUD_MIN_HEIGHT}
                  >
                    {(height) => (
                      <ResponsiveWordCloud
                        words={words}
                        minWidth={UNIFIED_CLOUD_MIN_WIDTH}
                        minHeight={UNIFIED_CLOUD_MIN_HEIGHT}
                        aspectRatio={UNIFIED_CLOUD_ASPECT_RATIO}
                        height={height ?? undefined}
                        svgRef={(element) => {
                          registerWordCloudRef('unified', element);
                        }}
                        onWordClick={onTokenClick}
                        onWordContextMenu={onTokenRightClick}
                      />
                    )}
                  </ResultFrame>
                </div>
              </div>
            ) : (
              <p className="text-body text-description">
                {tokenFilter.trim() && tokenFilteredStatistics.length === 0
                  ? 'No tokens match the active filter.'
                  : isComparative && tokenFilteredStatistics.length > 0
                    ? 'No word is used often enough at either end. Lower the numbers above to see the cloud.'
                    : 'Unified cloud appears when two Data Block results and comparative statistics are available.'}
              </p>
            )}
          </div>
        </CardContent>
      </Card>
    </div>
  );
};

/**
 * ``React.memo`` wrap. The unified-cloud section owns an external ECharts
 * layout that should not be updated on unrelated stop-word keystrokes.
 * With every prop now referentially stable across keystrokes
 * (``useCallback`` on the handlers in token-frequency feature hooks,
 * ``useMemo`` on the derived collections), the default shallow compare
 * is enough to skip the re-render entirely when only ``stopWords``
 * (which this component doesn't take) changed.
 */
export const TokenFrequencyUnifiedTokenSection = memo(TokenFrequencyUnifiedTokenSectionInner);
