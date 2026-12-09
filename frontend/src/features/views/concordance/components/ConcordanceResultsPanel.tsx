import type { ColumnFields } from '@/features/workspace/common/columnTypeOptions';
import { Loader2 } from 'lucide-react';
import { type Dispatch, type RefObject, type SetStateAction } from 'react';
import type { ConcordanceAnalysisResponse, ConcordanceDensityResult } from '@/api';
import HelpIcon from '@/components/help/HelpIcon';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import type { WorkspaceNodeMetadata } from '@/features/workspace/common/workspaceNodeMetadata';
import { MetadataColumnSelector } from '../../common/components/MetadataColumnSelector';
import { CONCORDANCE_COLUMN_KEYS } from '../../common/generatedColumns';
import type { NodeColumnSelection } from '../../common/nodeSelectionTypes';
import type {
  ConcordanceDispersionChartMode,
  DispersionDisplayBinCount,
} from '../concordanceDispersionDomain';
import {
  getConcordanceSourceColor,
  resolveConcordanceResultBlock,
} from '../concordanceSourceDomain';
import { CONCORDANCE_COMBINED_NODE_KEY } from '../concordanceTableDomain';
import type { PaginationState } from '../hooks/useConcordanceTaskFlow';
import { ConcordanceDispersionNodeBlock } from './ConcordanceDispersionNodeBlock';
import { ConcordanceTableNodeBlock } from './ConcordanceTableNodeBlock';
import { useToolModeContext } from '../../common/toolMode/ToolModeContext';
import { concordanceTermColors } from '../concordanceDispersionDomain';

interface Section {
  columns: string[];
  color?: string;
  disabled?: boolean;
}
interface ConcordanceResultsShell {
  resultsRef: RefObject<HTMLDivElement | null>;
  resultsViewportRef: RefObject<HTMLDivElement | null>;
  resultsViewportWidth: number;
  viewMode: 'separated' | 'combined';
  handleViewModeChange: (mode: 'separated' | 'combined') => void;
  combinedLoading: boolean;
}

interface ConcordanceResultsDisplay {
  concordanceView: 'table' | 'dispersion';
  setConcordanceView: Dispatch<SetStateAction<'table' | 'dispersion'>>;
  highlightL1R1: boolean;
  setHighlightL1R1: Dispatch<SetStateAction<boolean>>;
  proportionalDispersionBars: boolean;
  setProportionalDispersionBars: Dispatch<SetStateAction<boolean>>;
  dispersionChartMode: ConcordanceDispersionChartMode;
  setDispersionChartMode: Dispatch<SetStateAction<ConcordanceDispersionChartMode>>;
  selectedBinIndices: Record<string, Set<number>>;
  excludedMatchedTexts: ReadonlySet<string>;
  uncasedMatchedTexts: boolean;
  onUncasedMatchedTextsChange: (value: boolean) => void;
  onToggleMatchedTexts: (matchedTexts: readonly string[]) => void;
  /** Colours chosen on the dispersion legend, by term (issue 557). */
  chosenTermColors?: Readonly<Record<string, string>>;
  /** Saves a colour chosen for a term on the dispersion legend. */
  onTermColorChange?: (term: string, color: string) => void;
  onBinSelect: (blockKey: string, index: number, shiftHeld: boolean) => void;
  onClearBinSelection: (blockKey: string) => void;
  binCount: DispersionDisplayBinCount;
  setBinCount: (value: DispersionDisplayBinCount) => void;
}

interface ConcordanceResultsMetadata {
  showMetadata: boolean;
  availableMetadataColumns: string[];
  /** The metadata columns' types, for the type symbol in Show metadata. */
  columnFields?: ColumnFields;
  sections: Section[];
  disabledReason: string | undefined;
  selectedColumns: string[];
  setSelectedColumns: Dispatch<SetStateAction<string[]>>;
  /** Column order from dragged headers, saved with the tab (issue 373). */
  columnOrder: readonly string[];
  setColumnOrder: (order: string[]) => void;
}

interface ConcordanceResultsSources {
  searchWord: string;
  caseSensitive: boolean;
  panelSelectedNodes: WorkspaceNodeMetadata[];
  effectiveNodeColumnSelections: NodeColumnSelection[];
  labelToNodeId: Record<string, string> | null;
  sourceColorMap: Record<string, string>;
  defaultPalette: string[];
}

interface ConcordanceResultsSession {
  results: ConcordanceAnalysisResponse;
  nodeSummaries: {
    nodeId: string;
    matchCount: number;
    documentCount: number;
    sourceDocumentCount: number;
  }[];
  nodePagination: PaginationState;
  globalPageSize: number;
  /** Changes the single shared page size used by every result table footer. */
  onPageSizeChange: (pageSize: number) => void;
  combinedPage: number;
  setCombinedPage: Dispatch<SetStateAction<number>>;
  nodeLoading: Record<string, boolean>;
  reviewDensityByNode: Record<string, ConcordanceDensityResult>;
}

interface ConcordanceSourceSummary {
  nodeId: string;
  matchCount: number;
  documentCount: number;
  sourceDocumentCount: number;
}

interface ConcordanceSourceSummariesProps {
  summaries: ConcordanceSourceSummary[];
  sources: WorkspaceNodeMetadata[];
  sourceColorMap: Record<string, string>;
  defaultPalette: string[];
  identifySources: boolean;
}

/** Displays one immutable Run All coverage line for each source Data Block. */
export function ConcordanceSourceSummaries({
  summaries,
  sources,
  sourceColorMap,
  defaultPalette,
  identifySources,
}: ConcordanceSourceSummariesProps) {
  return (
    <div className="divide-y divide-border">
      {summaries.map(({ nodeId, matchCount, documentCount, sourceDocumentCount }) => {
        const sourceName = sources.find((source) => source.id === nodeId)?.name ?? nodeId;
        const sourceColor = getConcordanceSourceColor(nodeId, sourceColorMap, defaultPalette);

        return (
          <p
            key={nodeId}
            aria-label={
              identifySources
                ? `Concordance result summary for ${sourceName}`
                : 'Concordance result summary'
            }
            className="px-4 py-2.5 text-body leading-5 text-description"
            style={
              identifySources ? { borderLeftWidth: '3px', borderLeftColor: sourceColor } : undefined
            }
          >
            {identifySources ? (
              <>
                <span className="font-semibold text-foreground">{sourceName}</span>
                <span>: </span>
              </>
            ) : null}
            <span>Found </span>
            <span className="font-semibold tabular-nums text-foreground">
              {matchCount.toLocaleString()} {matchCount === 1 ? 'match' : 'matches'}
            </span>
            <span> in </span>
            <span className="font-semibold tabular-nums text-foreground">
              {documentCount.toLocaleString()} {documentCount === 1 ? 'document' : 'documents'}
            </span>
            <span> out of </span>
            <span className="font-semibold tabular-nums text-foreground">
              {sourceDocumentCount.toLocaleString()}{' '}
              {sourceDocumentCount === 1 ? 'document' : 'documents'}.
            </span>
          </p>
        );
      })}
    </div>
  );
}

interface ConcordanceResultsCommands {
  handleSort: (columnKey: string, paginationKey: string, requestNodeId: string) => void;
  handleResetSort: (paginationKey: string) => void;
  handlePageChange: (newPage: number, paginationKey: string, requestNodeId: string) => void;
}

export interface ConcordanceResultsPanelProps {
  title?: string;
  guidanceTarget?: string;
  isReview: boolean;
  headerAction?: React.ReactNode;
  shell: ConcordanceResultsShell;
  display: ConcordanceResultsDisplay;
  metadata: ConcordanceResultsMetadata;
  sources: ConcordanceResultsSources;
  session: ConcordanceResultsSession;
  commands: ConcordanceResultsCommands;
}

/**
 * Rendered by: ConcordanceFeature to coordinate table and dispersion result blocks.
 * Flow: render phase/view controls, keep the local L1/R1 display toggle beside
 * table metadata controls, resolve each source's colour/context, and dispatch to
 * table or dispersion blocks without changing Analysis inputs.
 */
export function ConcordanceResultsPanel({
  title = 'Concordance Results',
  guidanceTarget,
  isReview,
  headerAction,
  shell: {
    resultsRef,
    resultsViewportRef,
    resultsViewportWidth,
    viewMode,
    handleViewModeChange,
    combinedLoading,
  },
  display: {
    concordanceView,
    setConcordanceView,
    highlightL1R1,
    setHighlightL1R1,
    proportionalDispersionBars,
    setProportionalDispersionBars,
    dispersionChartMode,
    setDispersionChartMode,
    selectedBinIndices,
    excludedMatchedTexts,
    uncasedMatchedTexts,
    onUncasedMatchedTextsChange,
    onToggleMatchedTexts,
    chosenTermColors = {},
    onTermColorChange,
    onBinSelect,
    onClearBinSelection,
    binCount,
    setBinCount,
  },
  metadata: {
    showMetadata,
    availableMetadataColumns,
    columnFields: metadataColumnFields,
    sections: metadataColumnSections,
    disabledReason: metadataDisabledReason,
    selectedColumns: selectedMetadataColumns,
    setSelectedColumns: setSelectedMetadataColumns,
    columnOrder,
    setColumnOrder,
  },
  sources: {
    searchWord,
    caseSensitive,
    panelSelectedNodes,
    effectiveNodeColumnSelections,
    labelToNodeId,
    sourceColorMap,
    defaultPalette,
  },
  session: {
    results,
    nodeSummaries,
    nodePagination,
    globalPageSize,
    onPageSizeChange,
    combinedPage,
    setCombinedPage,
    nodeLoading,
    reviewDensityByNode,
  },
  commands: { handleSort, handleResetSort, handlePageChange },
}: ConcordanceResultsPanelProps) {
  const showDispersion = concordanceView === 'dispersion';
  const previewTermLabels = Object.values(results.data).flatMap((node) =>
    node.data.flatMap((group) =>
      group.flatMap((row) => {
        const value = row[CONCORDANCE_COLUMN_KEYS.matchedText];
        return typeof value === 'string' && value ? [value] : [];
      }),
    ),
  );
  const termLabels = Array.from(
    new Set(
      isReview
        ? Object.values(reviewDensityByNode).flatMap((density) =>
            density.series.map((item) => item.label),
          )
        : previewTermLabels,
    ),
  ).sort((left, right) => left.localeCompare(right));
  const termColors = concordanceTermColors(
    termLabels,
    defaultPalette,
    uncasedMatchedTexts,
    chosenTermColors,
    '#0284c7',
  );

  // Combining two Data Blocks' results is an advanced setting (Chao).
  const toolMode = useToolModeContext();
  const combinedOffered = results.combinable && (toolMode?.advanced ?? true);
  return (
    <Card ref={resultsRef}>
      <CardHeader className="space-y-4">
        <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
          <CardTitle data-guidance={guidanceTarget} className="flex items-center gap-2">
            {title}
            <HelpIcon
              targetKey="analysis.concordance.results"
              label="Concordance results"
              tooltip="Browse keyword-in-context hits, switch between separated/combined views, and adjust pagination."
            />
          </CardTitle>
          <div className="flex flex-wrap items-center gap-2">
            {panelSelectedNodes.length > 1 && combinedOffered && (
              <Tabs
                value={viewMode}
                onValueChange={(mode) => {
                  handleViewModeChange(mode as 'separated' | 'combined');
                }}
                className="w-full md:w-auto"
              >
                <TabsList aria-label="Concordance view mode">
                  <TabsTrigger value="separated">Separated</TabsTrigger>
                  <TabsTrigger value="combined">
                    {combinedLoading ? (
                      <span className="flex items-center gap-1">
                        <Loader2 className="h-4 w-4 animate-spin" />
                        Combined
                      </span>
                    ) : (
                      'Combined'
                    )}
                  </TabsTrigger>
                </TabsList>
              </Tabs>
            )}
            {headerAction}
          </div>
        </div>
        <div className="flex flex-col gap-3">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <Tabs
              value={concordanceView}
              onValueChange={(value) => {
                const newView = value as 'table' | 'dispersion';
                setConcordanceView(newView);
                if (newView === 'table') {
                  setProportionalDispersionBars(false);
                }
              }}
            >
              <TabsList>
                <TabsTrigger value="table">Table view</TabsTrigger>
                <TabsTrigger value="dispersion">Dispersion view</TabsTrigger>
              </TabsList>
            </Tabs>
            <div className="flex flex-wrap items-center gap-4">
              {!showDispersion ? (
                <label className="flex items-center gap-2 text-body text-foreground">
                  <input
                    type="checkbox"
                    checked={highlightL1R1}
                    onChange={(event) => {
                      setHighlightL1R1(event.target.checked);
                    }}
                    className="h-4 w-4"
                  />
                  <span>Highlight L1/R1 for sorting</span>
                </label>
              ) : null}
              <MetadataColumnSelector
                availableColumns={availableMetadataColumns}
                columnFields={metadataColumnFields}
                selectedColumns={selectedMetadataColumns}
                onSelectedColumnsChange={setSelectedMetadataColumns}
                sections={metadataColumnSections}
                disabledReason={metadataDisabledReason}
              />
            </div>
          </div>
          {showDispersion ? (
            <div className="flex flex-wrap items-center gap-4">
              <label className="flex items-center gap-2 text-body text-foreground">
                <input
                  type="checkbox"
                  checked={proportionalDispersionBars}
                  onChange={(e) => {
                    setProportionalDispersionBars(e.target.checked);
                  }}
                  className="h-4 w-4"
                />
                <span>Bar length proportional to text length</span>
              </label>
            </div>
          ) : null}
        </div>
      </CardHeader>
      <CardContent>
        <div ref={resultsViewportRef} className="space-y-4">
          {Object.keys(results.data).length > 0 ? (
            <div className="grid grid-cols-1 gap-4">
              {Object.entries(results.data)
                .filter(([k]) =>
                  viewMode === 'combined'
                    ? k === CONCORDANCE_COMBINED_NODE_KEY
                    : k !== CONCORDANCE_COMBINED_NODE_KEY,
                )
                .map(([nodeName, nodeData]) => {
                  const keyedOrder = Object.keys(results.data);
                  const approxIndex = keyedOrder.indexOf(nodeName);
                  const {
                    node,
                    nodeId: resolvedNodeId,
                    column,
                  } = resolveConcordanceResultBlock(
                    nodeName,
                    panelSelectedNodes,
                    effectiveNodeColumnSelections,
                    labelToNodeId,
                  );
                  const paginationKey = resolvedNodeId || nodeName;
                  const requestNodeId = resolvedNodeId || nodeName;

                  // eslint-disable-next-line @typescript-eslint/prefer-nullish-coalescing -- an empty-string node name must fall back to the node key
                  const nodeDisplayName = node?.name || nodeName;
                  const nodeColor =
                    sourceColorMap[nodeName.toLowerCase()] ??
                    sourceColorMap[(node?.id ?? '').toLowerCase()] ??
                    sourceColorMap[(node?.name ?? '').toLowerCase()] ??
                    defaultPalette[approxIndex % defaultPalette.length];

                  const blockContext = {
                    nodeId: resolvedNodeId,
                    paginationKey,
                    requestNodeId,
                    column,
                    displayName: nodeDisplayName,
                    nodeColor,
                  };
                  const blockSummaries =
                    nodeName === CONCORDANCE_COMBINED_NODE_KEY
                      ? nodeSummaries
                      : nodeSummaries.filter((summary) => summary.nodeId === paginationKey);
                  const sharedProps = {
                    nodeKey: nodeName,
                    nodeData,
                    context: blockContext,
                    searchWord,
                    caseSensitive,
                    showMetadata,
                    selectedMetadataColumns,
                    columnOrder,
                    onReorderColumns: setColumnOrder,
                    panelSelectedNodes,
                    effectiveNodeColumnSelections,
                    sourceColorMap,
                    defaultPalette,
                    nodePagination,
                    globalPageSize,
                    onPageSizeChange,
                    combinedPage,
                    combinedLoading,
                    nodeLoading,
                    reviewRowUnit: isReview ? ('documents' as const) : null,
                    highlightL1R1,
                    interactiveFilters: isReview,
                    excludedMatchedTexts,
                    uncasedMatchedTexts,
                    onUncasedMatchedTextsChange,
                    onToggleMatchedTexts,
                    onTermColorChange,
                    termColors,
                    resultSummary:
                      blockSummaries.length > 0 ? (
                        <ConcordanceSourceSummaries
                          summaries={blockSummaries}
                          sources={panelSelectedNodes}
                          sourceColorMap={sourceColorMap}
                          defaultPalette={defaultPalette}
                          identifySources={nodeName === CONCORDANCE_COMBINED_NODE_KEY}
                        />
                      ) : undefined,
                    densitySeries: isReview
                      ? nodeName === CONCORDANCE_COMBINED_NODE_KEY
                        ? Object.entries(reviewDensityByNode).flatMap(([nodeId, density]) => {
                            const source = panelSelectedNodes.find((node) => node.id === nodeId);
                            return density.series.map((item) => ({
                              ...item,
                              source: source?.name ?? nodeId,
                            }));
                          })
                        : reviewDensityByNode[resolvedNodeId]?.series
                      : undefined,
                    handlePageChange,
                    setCombinedPage,
                  };
                  return concordanceView === 'dispersion' ? (
                    <ConcordanceDispersionNodeBlock
                      key={nodeName}
                      {...sharedProps}
                      resultsViewportWidth={resultsViewportWidth}
                      proportionalDispersionBars={proportionalDispersionBars}
                      binCount={binCount}
                      onBinCountChange={setBinCount}
                      dispersionChartMode={dispersionChartMode}
                      onDispersionChartModeChange={setDispersionChartMode}
                      selectedBinIndices={selectedBinIndices}
                      onBinSelect={onBinSelect}
                      onClearBinSelection={onClearBinSelection}
                    />
                  ) : (
                    <ConcordanceTableNodeBlock
                      key={nodeName}
                      {...sharedProps}
                      handleSort={handleSort}
                      handleResetSort={handleResetSort}
                    />
                  );
                })}
            </div>
          ) : (
            <div className="rounded-md border border-surface-border bg-panel/50 px-4 py-3 text-body text-description">
              No data available
            </div>
          )}
        </div>
      </CardContent>
    </Card>
  );
}
