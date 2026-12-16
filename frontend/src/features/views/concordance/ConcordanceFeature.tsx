import { AnalysisSplitLayout } from '@/features/views/common/components/AnalysisSplitLayout';
import { orderColumns, tabColumnLayout } from '@/features/views/common/columnOrder';
import {
  CONCORDANCE_CORE_COLUMNS,
  sourceTextColumnName,
} from '@/features/views/common/generatedColumns';
import { useState, useEffect, useRef } from 'react';
import { useQueries } from '@tanstack/react-query';
import { toast } from 'sonner';
import {
  type Analysis,
  type ConcordanceAnalysisRequest,
  type ConcordanceAnalysisResponse,
  type ConcordanceRunAllResult,
  type ConcordanceDocumentDataBlockCreationSource,
  type DataBlockExportFormat,
  type SortedDataBlockCreationSource,
} from '@/api';
import { useWorkspaceStatus } from '@/features/workspace/common/hooks/useWorkspaceStatus';
import { CONTEXTUAL_HINT_IDS } from '@/features/guidance/registry';
import { useProgressiveContextualHints } from '@/features/guidance/useProgressiveContextualHints';
import { useWorkspaceData } from '@/features/workspace/common/hooks/useWorkspaceData';
import { useWorkspaceActions } from '@/features/workspace/common/hooks/useWorkspaceActions';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import AnalysisTaskBanner from '@/features/views/common/components/AnalysisTaskBanner';
import { type AnalysisRequestOfKind, useAnalysisFeature } from '../common/hooks/useAnalysisFeature';
import { useNodeColorControls } from '../common/hooks/useNodeColorControls';
import { ANALYSIS_TASK_TYPES } from '../common/analysisIds';
import { nodeInputsFromSelections, useTabNodeInputs } from '../common/nodeInputs';
import { getAnalysisOutputResource, getAnalysisResultResource } from '../common/analysisApi';
import { getRerunActionState } from '../common/rerunActionState';
import {
  getAnalysisActionLifecycle,
  hasClearRequiredAnalysis,
} from '../common/analysisActionLifecycle';
import { hasParameterDiff } from '../common/parameterComparison';
import { DEFAULT_TAB_INPUT_SET_ID } from '@/features/views/common/tabs/tabStateOps';
import type { AnalysisTabFeatureProps } from '@/features/views/common/tabs/AnalysisTabsHost';
import { useConcordanceTaskFlow } from './hooks/useConcordanceTaskFlow';
import { useConcordanceMetadataColumns } from './hooks/useConcordanceMetadataColumns';
import { useConcordanceViewModeSwap } from './hooks/useConcordanceViewModeSwap';
import { useConcordanceDispersionControls } from './hooks/useConcordanceDispersionControls';
import { useConcordanceTokenizerMode } from './hooks/useConcordanceTokenizerMode';
import { useConcordanceResultSession } from './hooks/useConcordanceResultSession';
import {
  readConcordanceServerParams,
  useConcordanceParameters,
} from './hooks/useConcordanceParameters';
import { ConcordanceParameterPanel } from './components/ConcordanceParameterPanel';
import {
  BASIC_CONCORDANCE_IGNORE_PUNCTUATION,
  BASIC_CONCORDANCE_SEARCH_MODE,
  concordanceRunUsedAdvanced,
} from './concordanceAdvanced';
import { concordanceNameSuffix } from './concordanceBlockName';
import { ToolModeContext } from '../common/toolMode/ToolModeContext';
import { useToolMode } from '../common/toolMode/useToolMode';
import TokenizerModelSelector from '../common/components/TokenizerModelSelector';
import { ConcordanceResultsPanel } from './components/ConcordanceResultsPanel';
import { usePersistNodeDocumentColumn } from '../common/hooks/usePersistNodeDocumentColumn';
import { usePersistNodeTokenizerModel } from '../common/hooks/usePersistNodeTokenizerModel';
import type { ConcordanceRunAllReviewSource } from './concordanceRunAllReview';
import { queryKeys } from '@/lib/queryKeys';
import { ResultAddToWorkspaceDialog } from '../common/components/ResultAddToWorkspaceDialog';
import { PreviewResultActions } from '../common/components/PreviewResultActions';
import { downloadResultSelection } from '../common/resultDownload';
import { useExcelCellLimitNotice } from '../common/useExcelCellLimitNotice';
import { Download } from 'lucide-react';
import {
  projectWorkspaceNodeMetadata,
  type WorkspaceNodeMetadata,
} from '@/features/workspace/common/workspaceNodeMetadata';
import { isArrowStringField } from '@/lib/arrow/arrowTable';
import { CONCORDANCE_COMBINED_NODE_KEY } from './concordanceTableDomain';
import { concordanceDetachSort } from './concordanceTablePresentation';
import { toastError } from '@/lib/toastError';
import { ErrorNotice } from '@/components/errors/ErrorNotice';
import { legendColorsFor, withLegendColor } from '../common/legendColors';

/** What the dispersion legend's chosen colours are kept under (issue 557). */
const CONCORDANCE_LEGEND_SCOPE = 'terms';

/** Orchestrates the full Concordance Preview and Run All lifecycle. */
/**
 * Rendered by: the analysis feature registry when this panel is selected.
 * Flow: read workspace/tab state, derive inputs and analysis parameters, wire hydration/run/clear callbacks, then render controls and results.
 *
 * The required host supplies normalized task/input state and closure-bound
 * persistence commands for the active tab; this feature has no standalone or
 * optional-tab compatibility path.
 */
function ConcordanceFeature({ host }: AnalysisTabFeatureProps) {
  const {
    latestPreview,
    latestRunAll,
    activeAnalysis,
    analyses,
    refreshAnalyses,
    inputSets: tabInputSets,
    setInputSet: onTabInputSetChange,
  } = host;
  const tabTaskId = latestPreview?.id ?? null;
  // Anchor ref for results container to stabilize scroll on view mode toggle
  const resultsRef = useRef<HTMLDivElement | null>(null);
  const { isLoading } = useWorkspaceStatus();
  const { currentWorkspaceId } = useWorkspaceData();
  const {
    runConcordanceAll,
    createResultDataBlocks,
    setNodeColor: persistNodeColor,
  } = useWorkspaceActions();
  const persistDocumentColumn = usePersistNodeDocumentColumn({
    workspaceId: currentWorkspaceId,
  });
  const persistTokenizerModel = usePersistNodeTokenizerModel({
    workspaceId: currentWorkspaceId,
  });
  const {
    nodeColumnSelections,
    setColumn: setNodeColumnSelection,
    selectedNodes: panelSelectedNodes,
    resolvedNodes: inputResolvedNodes,
    addNodes,
    removeNode,
    clear: clearInputs,
    availableNodes,
    canAddMore,
    getColumnInfos,
    nodeInfoById,
  } = useTabNodeInputs({
    tabInputSets,
    onTabInputSetChange,
    constraints: {
      fieldPredicate: isArrowStringField,
      maxNodes: 2,
      docTypeOnly: true,
    },
  });
  // Shared node-inputs result re-bundled for the parameter panel.
  const nodeInputs = {
    nodeColumnSelections,
    setColumn: setNodeColumnSelection,
    selectedNodes: panelSelectedNodes,
    resolvedNodes: inputResolvedNodes,
    addNodes,
    removeNode,
    clear: clearInputs,
    availableNodes,
    canAddMore,
  } as ReturnType<typeof useTabNodeInputs>;
  // Add-node-as-needed model has no lock; ids derive from the inputs.
  const activeNodeIds = inputResolvedNodes.map((r) => r.id);
  const concordanceRunAll =
    latestRunAll?.request.kind === 'concordance_run_all' ? latestRunAll : null;
  const concordanceRunAllChildren = concordanceRunAll
    ? analyses.filter(
        (analysis) =>
          analysis.execution_scope === 'supporting' &&
          analysis.parent_analysis_id === concordanceRunAll.id &&
          analysis.request.kind === 'concordance_run_all',
      )
    : [];
  const runAllSourceIds =
    concordanceRunAll?.request.kind === 'concordance_run_all'
      ? concordanceRunAll.request.source.node_ids
      : activeNodeIds;
  const runAllForSource = (nodeId: string | undefined) =>
    nodeId
      ? (concordanceRunAllChildren.find(
          (analysis) =>
            analysis.request.kind === 'concordance_run_all' &&
            analysis.request.source.node_ids[0] === nodeId,
        ) ?? null)
      : null;
  const firstConcordanceRunAll = runAllForSource(runAllSourceIds[0]);
  const secondConcordanceRunAll = runAllForSource(runAllSourceIds[1]);
  const concordanceRunAllEntries = [
    { sourceId: runAllSourceIds[0] ?? '', analysis: firstConcordanceRunAll },
    {
      sourceId: runAllSourceIds[1] ?? '',
      analysis: runAllSourceIds[1] ? secondConcordanceRunAll : null,
    },
  ];
  const runAllSourceAnalyses = concordanceRunAllEntries.flatMap(({ analysis }) =>
    analysis?.state === 'succeeded' ? [analysis] : [],
  );
  const runAllResultQueries = useQueries({
    queries: runAllSourceAnalyses.map((analysis) => ({
      queryKey: currentWorkspaceId
        ? queryKeys.analysisResult(currentWorkspaceId, analysis.id)
        : queryKeys.inactiveAnalysisResult({ analysisId: analysis.id }),
      enabled: Boolean(currentWorkspaceId) && concordanceRunAll?.state === 'succeeded',
      queryFn: async (): Promise<ConcordanceRunAllResult> => {
        if (!currentWorkspaceId) throw new Error('The Run Result is unavailable');
        const result = await getAnalysisOutputResource(currentWorkspaceId, analysis.id);
        if (result.kind !== 'concordance_run_all' || result.result.variant !== 'source') {
          throw new Error('A Concordance Run Result is invalid');
        }
        return result;
      },
    })),
  });
  const concordanceReviewSources: ConcordanceRunAllReviewSource[] =
    concordanceRunAll?.state === 'succeeded'
      ? runAllSourceAnalyses.flatMap((analysis, index) => {
          const result = runAllResultQueries[index]?.data;
          return result?.result.variant === 'source'
            ? [{ analysisId: analysis.id, source: result.result.source }]
            : [];
        })
      : [];
  const runAllReviewError =
    concordanceRunAll?.state === 'succeeded'
      ? (runAllResultQueries.find((query) => query.error)?.error ??
        (concordanceRunAllChildren.length < runAllSourceIds.length
          ? new Error('The Run source Analyses are incomplete')
          : null))
      : null;
  const addToWorkspaceSources = concordanceReviewSources.map((review) => review.source);
  const reviewNodes: WorkspaceNodeMetadata[] = concordanceReviewSources.map(({ source }) => ({
    id: source.node_id,
    name: source.node_name,
    color: source.color,
    document: source.document_column,
    shape: [source.document_count, null],
    tokenizerModel: null,
  }));
  const {
    nodeColors: nodeColorOverrides,
    setNodeColor,
    ensureNodeColors,
  } = useNodeColorControls({
    nodeIds: activeNodeIds,
    nodes: panelSelectedNodes,
    persistNodeColor,
  });
  /** Replaces this tab's inputs from a node/column selection list (hydration + handoff). */
  const applyInputsFromSelections = (sels: { nodeId: string; column?: string | null }[]) => {
    onTabInputSetChange(DEFAULT_TAB_INPUT_SET_ID, nodeInputsFromSelections(sels));
  };
  const concordanceParameters = useConcordanceParameters();
  const {
    searchWord,
    setSearchWord,
    numLeftTokens,
    setNumLeftTokens,
    numRightTokens,
    setNumRightTokens,
    regex,
    setRegex,
    wholeWord,
    setWholeWord,
    caseSensitive,
    setCaseSensitive,
    ignorePunctuation,
    setIgnorePunctuation,
    currentParams: currentConcordanceParams,
  } = concordanceParameters;
  // Shown metadata and column order are saved with the tab (issue 373).
  const columnLayout = tabColumnLayout(host.settings, host.setSetting, CONCORDANCE_COLUMNS_SETTING);
  const selectedMetadataColumns = columnLayout.shown;
  // The match table's order on screen, which exports keep (issue 373).
  const tableColumnOrder = orderColumns(
    [...CONCORDANCE_CORE_COLUMNS, ...columnLayout.shown],
    columnLayout.order,
  );
  const setSelectedMetadataColumns = columnLayout.setShown;
  // Table-only presentation state: remounting the Concordance feature restores
  // the default L1/R1 tint without changing the immutable Analysis request.
  const [highlightL1R1, setHighlightL1R1] = useState(true);
  const [addToWorkspaceDialogOpen, setAddToWorkspaceDialogOpen] = useState(false);
  const [downloadDialogOpen, setDownloadDialogOpen] = useState(false);
  // Excel's cell limit, as a suggestion in the download window (issue 397).
  const excelLimit = useExcelCellLimitNotice({ canUntick: true });
  const [isDownloading, setIsDownloading] = useState(false);
  const [isAddingToWorkspace, setIsAddingToWorkspace] = useState(false);
  // Metadata visibility derives from the selected columns: any selection
  // shows the corresponding metadata columns in the results table.
  const showMetadata = selectedMetadataColumns.length > 0;
  const {
    concordanceView,
    setConcordanceView,
    showDispersion,
    proportionalDispersionBars,
    setProportionalDispersionBars,
    binCount,
    setBinCount,
    dispersionChartMode,
    setDispersionChartMode,
    selectedBinIndices,
    excludedMatchedTexts,
    uncasedMatchedTexts,
    setUncasedMatchedTexts,
    toggleMatchedTexts,
    handleBinSelect,
    handleClearBinSelection,
    resetDispersionFilters,
  } = useConcordanceDispersionControls();
  const [resultsViewportWidth, setResultsViewportWidth] = useState(0);
  const resultsViewportRef = useRef<HTMLDivElement | null>(null);
  const [viewMode, setViewMode] = useState<'separated' | 'combined'>('separated');
  const [combinedPage, setCombinedPage] = useState(1);

  // Concordance has two engines. ``regex`` walks raw text and remains the fresh
  // default, preserving ``equ\w*``-style affordances. ``tokens`` is an explicit
  // choice that walks the tokenization column prepared by the selected model.
  const {
    searchMode,
    tokensModeAvailable,
    effectiveTokenizerModelsByNode,
    setSearchModeFromUser,
    recordTokenizerModel,
    hydrateTokenizerState,
  } = useConcordanceTokenizerMode({
    effectiveNodeColumnSelections: nodeColumnSelections,
    nodeInfoById,
  });
  // Search mode, Ignore punctuation and the Combined view are advanced: in
  // Basic, Preview and Run search the text with punctuation ignored, and the
  // results of two Data Blocks stay separated, whatever the hidden draft holds.
  const toolMode = useToolMode({
    host,
    viewId: 'concordance',
    lastRunUsedAdvanced:
      concordanceRunUsedAdvanced(host.latestPreview?.request) ||
      (host.latestRunAll?.request.kind === 'concordance_run_all' &&
        concordanceRunUsedAdvanced(host.latestRunAll.request.source)),
  });
  const sentSearchMode = toolMode.advanced ? searchMode : BASIC_CONCORDANCE_SEARCH_MODE;
  const sentIgnorePunctuation = toolMode.advanced
    ? ignorePunctuation
    : BASIC_CONCORDANCE_IGNORE_PUNCTUATION;
  // Tokens are lowercased at tokenisation (except case-free scripts), so a
  // Tokens search is always case-insensitive and its panel hides the Case
  // sensitive checkbox (issue 272). The Text-mode checkbox value is kept for
  // when the user switches back.
  const requestCaseSensitive = sentSearchMode === 'tokens' ? false : caseSensitive;

  const {
    request: serverRequest,
    isRunning: isSearching,
    isSubmittingRunAll,
    runAnalysis,
    taskStatus: concordanceTaskStatus,
    banner: concordanceWaitingBanner,
    clearResults,
    stopTask,
    isStopping,
    analysisError,
    analysisFailure,
    result: baseResult,
  } = useAnalysisFeature<ConcordanceAnalysisResponse, AnalysisRequestOfKind<'concordance'>>({
    taskType: ANALYSIS_TASK_TYPES.concordance,
    workspaceId: currentWorkspaceId,
    tabId: host.tabId,
    // The forest's newest Preview Analysis wins hydration over transient
    // submission state.
    hydrationTaskId: tabTaskId,
    requestHydration:
      !latestPreview && concordanceRunAll?.request.kind === 'concordance_run_all'
        ? {
            analysisId: concordanceRunAll.id,
            request: { ...concordanceRunAll.request.source, kind: 'concordance' },
          }
        : null,
    controlAnalysisId: activeAnalysis?.id ?? null,
    tabAnalysisIds: analyses.map((analysis) => analysis.id),
    retiredAnalysisIds: analyses.flatMap((analysis) =>
      analysis.state === 'succeeded' ? analysis.supersedes_analysis_ids : [],
    ),
    /** Fetches a completed concordance task result for polling and hydration. */
    fetchResult: async (taskId) => {
      if (!currentWorkspaceId) throw new Error('No Project selected');
      return getAnalysisResultResource<ConcordanceAnalysisResponse>(currentWorkspaceId, taskId);
    },
    /** Restores concordance form controls from a saved request. */
    onRequest: (request) => {
      const hydratedSelections = concordanceParameters.applyHydratedRequest(request);
      applyInputsFromSelections(hydratedSelections);
      hydrateTokenizerState(
        hydratedSelections.map((selection) => selection.nodeId),
        request.node_tokenizer_models ?? {},
        request.search_mode === 'tokens' ? 'tokens' : 'regex',
      );
      // Combined view is a client-only synthesis and is never persisted, so
      // hydrated tasks always restore to separated; the user can re-enter
      // combined via the toggle (which re-pages both nodes on demand).
      setViewMode('separated');
    },
    onCleared: () => {
      setCombinedPage(1);
      // Refresh the cleared forest. Inputs remain intact so the user keeps the
      // curated selection after clearing.
      refreshAnalyses();
    },
  });
  const requiresClear = hasClearRequiredAnalysis(analyses);
  const analysisActionLifecycle = getAnalysisActionLifecycle({
    isPreviewing: isSearching,
    isSubmittingRunAll,
    runAllState: concordanceRunAll?.state ?? null,
    hasActiveAnalysis: Boolean(activeAnalysis),
    requiresClear,
  });
  const previewResultNodeIds = serverRequest?.node_ids ?? [];
  const previewResultNodes = previewResultNodeIds.flatMap((nodeId) => {
    const nodeInfo = nodeInfoById[nodeId];
    const node = nodeInfo
      ? projectWorkspaceNodeMetadata(nodeInfo)
      : panelSelectedNodes.find((item) => item.id === nodeId);
    return node ? [node] : [];
  });
  const resultPanelNodes =
    concordanceRunAll?.state === 'succeeded'
      ? reviewNodes
      : previewResultNodes.length > 0
        ? previewResultNodes
        : panelSelectedNodes;
  const resultPanelColumnSelections =
    concordanceRunAll?.state === 'succeeded'
      ? concordanceReviewSources.map(({ source }) => ({
          nodeId: source.node_id,
          column: source.document_column,
        }))
      : previewResultNodeIds.length > 0
        ? previewResultNodeIds.map((nodeId) => {
            // A text column named like a Concordance column is CONC_source in
            // the Result, as the backend names it (issue 244).
            const nodeInfo = nodeInfoById[nodeId];
            const node = nodeInfo
              ? projectWorkspaceNodeMetadata(nodeInfo)
              : panelSelectedNodes.find((item) => item.id === nodeId);
            return {
              nodeId,
              column: sourceTextColumnName(
                getColumnInfos(node).map((column) => column.name),
                serverRequest?.node_columns[nodeId] ?? '',
                'CONC',
              ),
            };
          })
        : nodeColumnSelections;
  const submittedResultRequest =
    concordanceRunAll?.state === 'succeeded' &&
    concordanceRunAll.request.kind === 'concordance_run_all'
      ? concordanceRunAll.request.source
      : serverRequest;
  const resultSearchWord = submittedResultRequest?.search_word ?? searchWord;
  // New Data Blocks and files are named after the search they hold (issue 457).
  const resultNameSuffix = concordanceNameSuffix(
    concordanceView === 'dispersion',
    resultSearchWord,
  );
  const resultCaseSensitive = submittedResultRequest?.case_sensitive ?? caseSensitive;

  const {
    results,
    nodePagination,
    setNodePagination,
    nodeLoading,
    globalPageSize,
    applyGlobalPageSize,
    combinedLoading,
    labelToNodeId,
    defaultPalette,
    nodeColors,
    sourceColorMap,
    reviewDensityByNode,
    resolveNodeIdForKey,
    isReview,
    reviewError,
    handleReviewSort,
    handleReviewResetSort,
    handleReviewPageChange,
  } = useConcordanceResultSession({
    workspaceId: currentWorkspaceId,
    analysisId: tabTaskId,
    baseResult,
    viewMode,
    combinedPage,
    selectedNodes: resultPanelNodes,
    showDispersion,
    nodeColorOverrides,
    reviewSources: concordanceReviewSources,
    selectedBinIndices,
    excludedMatchedTexts,
    binCount,
  });
  const nodeSummaries = isReview
    ? concordanceReviewSources.map(({ source }) => ({
        nodeId: source.node_id,
        matchCount: source.match_count,
        documentCount: source.document_count,
        sourceDocumentCount: source.source_document_count,
      }))
    : [];

  useEffect(() => {
    setConcordanceView('table');
    resetDispersionFilters();
  }, [concordanceRunAll?.id, resetDispersionFilters, setConcordanceView]);

  useEffect(() => {
    const element = resultsViewportRef.current;
    if (!element) return;
    const updateWidth = () => {
      setResultsViewportWidth(element.clientWidth);
    };
    updateWidth();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(updateWidth);
    observer.observe(element);
    return () => {
      observer.disconnect();
    };
  }, [results]);

  const {
    availableMetadataColumns,
    metadataColumnFields,
    metadataColumnSections,
    metadataDisabledReason,
  } = useConcordanceMetadataColumns({
    results,
    panelSelectedNodes: resultPanelNodes,
    effectiveNodeColumnSelections: resultPanelColumnSelections,
    getColumnInfos,
    viewMode,
    nodeColors,
    resolveNodeIdForKey,
  });
  const availableMetadataColumnsKey = availableMetadataColumns.join('|');

  // No auto-selection on activation: Show metadata starts empty and the user
  // explicitly ticks the columns they want. We just clean up any selections
  // that are no longer in the available set (e.g. after a re-run that drops
  // a column from the source data).
  useEffect(() => {
    // Saved choices wait for the columns to load: an empty list would wipe them (issue 373).
    if (availableMetadataColumns.length === 0) return;
    void Promise.resolve().then(() => {
      setSelectedMetadataColumns((prev) => {
        const filtered = prev.filter((column) => availableMetadataColumns.includes(column));
        if (filtered.length === prev.length) return prev;
        return filtered;
      });
    });
    // The setter is rebuilt each render from the tab setting; the columns decide when to prune.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [availableMetadataColumns, availableMetadataColumnsKey]);

  const { handleSearch, handleSort, handleResetSort, handlePageChange, persistResultPreferences } =
    useConcordanceTaskFlow({
      state: {
        currentWorkspaceId,
        tabId: host.tabId,
        searchWord,
        activeNodeIds,
        effectiveNodeColumnSelections: nodeColumnSelections,
        globalPageSize,
        nodePagination,
        viewMode,
        combinedPage,
        numLeftTokens,
        numRightTokens,
        regex,
        wholeWord,
        caseSensitive: requestCaseSensitive,
        ignorePunctuation: sentIgnorePunctuation,
        searchMode: sentSearchMode,
        tokenizerModelsByNode: effectiveTokenizerModelsByNode,
        supersedesAnalysisIds: tabTaskId ? [tabTaskId] : [],
      },
      actions: {
        setNodePagination,
        runAnalysis,
        prepareBeforeRun: ensureNodeColors,
      },
    });

  // Single source of truth for page size across every concordance result table.
  // Used by: each per-node / combined ServerPaginationFooter because changing
  // the size on any table must keep all tables in sync and persist once.
  // Flow: update globalPageSize, mirror it onto every node's internal pagination
  // (resetting to page 1), then persist unless the panel is read-only.
  const handleGlobalPageSizeChange = (newSize: number) => {
    applyGlobalPageSize(newSize);
    if (!isReview) persistResultPreferences({ pageSize: newSize });
  };

  // Each action is gated by the exact execution request represented by the draft.
  const lastRunRequest = serverRequest ?? null;
  const currentRequestParams = {
    ...currentConcordanceParams,
    ignore_punctuation: sentIgnorePunctuation,
    case_sensitive: requestCaseSensitive,
    node_ids: activeNodeIds.slice(0, 2),
    node_columns: Object.fromEntries(
      nodeColumnSelections
        .filter((selection) => activeNodeIds.includes(selection.nodeId) && selection.column)
        .map((selection) => [selection.nodeId, selection.column]),
    ),
    search_mode: sentSearchMode,
    node_tokenizer_models:
      sentSearchMode === 'tokens'
        ? Object.fromEntries(
            activeNodeIds.flatMap((nodeId) => {
              const model = (effectiveTokenizerModelsByNode[nodeId] ?? '').trim();
              return model ? [[nodeId, model]] : [];
            }),
          )
        : {},
  };
  const serverRequestParams = (request: Record<string, unknown>) => ({
    ...readConcordanceServerParams(request),
    node_ids: Array.isArray(request.node_ids) ? request.node_ids : [],
    node_columns:
      request.node_columns && typeof request.node_columns === 'object' ? request.node_columns : {},
    search_mode: request.search_mode === 'tokens' ? 'tokens' : 'regex',
    // Runs saved before issue 372 carried a tokeniser in Text mode too.
    node_tokenizer_models:
      request.search_mode === 'tokens' &&
      request.node_tokenizer_models &&
      typeof request.node_tokenizer_models === 'object'
        ? request.node_tokenizer_models
        : {},
  });
  const hasChanges = !lastRunRequest
    ? true
    : hasParameterDiff(currentRequestParams, serverRequestParams(lastRunRequest));
  const runAllSourceRequest =
    concordanceRunAll?.request.kind === 'concordance_run_all'
      ? concordanceRunAll.request.source
      : null;
  const runAllHasChanges = !runAllSourceRequest
    ? true
    : hasParameterDiff(currentRequestParams, serverRequestParams(runAllSourceRequest));
  const isRunnable =
    panelSelectedNodes.length > 0 &&
    Boolean(searchWord.trim()) &&
    nodeColumnSelections.length > 0 &&
    nodeColumnSelections.every((selection) => Boolean(selection.column));

  const actionState = getRerunActionState({
    hasWorkspace: Boolean(currentWorkspaceId),
    isRunnable,
    hasAttachedAnalysis: Boolean(tabTaskId),
    hasAnyAnalysis: analyses.length > 0,
    analysisState: concordanceTaskStatus.tasks[0]?.state ?? null,
    hasChanges,
    requiresClear,
    isBusy: analysisActionLifecycle.parametersLocked,
  });
  const runAllActionState = getRerunActionState({
    hasWorkspace: Boolean(currentWorkspaceId),
    isRunnable,
    hasAttachedAnalysis: Boolean(concordanceRunAll),
    hasAnyAnalysis: analyses.length > 0,
    analysisState: concordanceRunAll?.state ?? null,
    hasChanges: runAllHasChanges,
    requiresClear,
    isBusy: analysisActionLifecycle.parametersLocked,
  });

  // Preserve results across transient graph refetches. Under the add-node-as-
  // needed model, editing a tab's inputs does NOT wipe the displayed results;
  // it enables the static Preview action. There is no selection-driven
  // auto-clear effect.

  // No auto-column recompute: a node's default column is chosen at add-time by
  // the node-inputs model, so there is no unlocked recompute effect here.

  // Color assignment now handled by stack allocator - no auto-fill effect needed

  /**
   * Passed to the concordance node-input panel as its column-change handler.
   */
  const handleColumnChange = (nodeId: string, column: string) => {
    setNodeColumnSelection(nodeId, column);
    void persistDocumentColumn(nodeId, column);
  };

  /** Persists the tokenizer model chosen for a node/column when tokens mode is available. */
  /**
   * Passed to the tokenizer selector in the node-input panel.
   */
  const handleTokenizerModelChange = (
    nodeId: string,
    _column: string,
    model: string,
    _language: string | null,
  ) => {
    recordTokenizerModel(nodeId, model);
    void persistTokenizerModel(nodeId, model);
  };

  /** Delegates clearing to the shared analysis lifecycle only when a workspace is active. */
  /**
   * Passed to the analysis action controls as the clear handler.
   */
  const handleClearResults = async (): Promise<boolean> => {
    if (!currentWorkspaceId) return false;
    return clearResults();
  };

  /** Runs Concordance Preview after the shared action checks pass. */
  /**
   * Passed to the analysis action controls as the Preview handler.
   */
  const handleRunOrUpdate = async () => {
    await handleSearch();
  };

  const handleRunAll = async () => {
    const requestNodeIds = activeNodeIds.slice(0, 2);
    const nodeColumns = Object.fromEntries(
      nodeColumnSelections
        .filter((selection) => requestNodeIds.includes(selection.nodeId) && selection.column)
        .map((selection) => [selection.nodeId, selection.column]),
    );
    // Text mode searches the text itself: no tokeniser goes with it (issue 372).
    const nodeTokenizerModels =
      sentSearchMode === 'tokens'
        ? Object.fromEntries(
            requestNodeIds.flatMap((nodeId) => {
              const model = (effectiveTokenizerModelsByNode[nodeId] ?? '').trim();
              return model ? [[nodeId, model]] : [];
            }),
          )
        : {};
    if (
      !currentWorkspaceId ||
      requestNodeIds.length === 0 ||
      Object.keys(nodeColumns).length !== requestNodeIds.length ||
      !searchWord.trim() ||
      (sentSearchMode === 'tokens' &&
        Object.keys(nodeTokenizerModels).length !== requestNodeIds.length) ||
      analysisActionLifecycle.isRunningAll
    ) {
      return;
    }
    const source: ConcordanceAnalysisRequest = {
      node_ids: requestNodeIds,
      node_columns: nodeColumns,
      node_tokenizer_models: nodeTokenizerModels,
      search_word: searchWord.trim(),
      num_left_tokens: numLeftTokens,
      num_right_tokens: numRightTokens,
      regex,
      whole_word: wholeWord,
      case_sensitive: requestCaseSensitive,
      ignore_punctuation: sentIgnorePunctuation,
      search_mode: sentSearchMode,
    };
    await runAnalysis<Analysis>({
      action: 'run_all',
      submit: () => runConcordanceAll(host.tabId, { source }, tabTaskId ? [tabTaskId] : []),
      onError: (error) => {
        toastError(error, "Couldn't start the Concordance Run.");
      },
    });
  };

  // One request for Add to Project and Download, so both hold the same table
  // (issue 352).
  const buildCreationRequest = (sources: SortedDataBlockCreationSource[]) => {
    if (concordanceView === 'dispersion') {
      const documentSources: ConcordanceDocumentDataBlockCreationSource[] = sources.map(
        (source) => {
          const descriptor = addToWorkspaceSources.find(
            (candidate) => candidate.node_id === source.source_node_id,
          );
          const filterKey =
            viewMode === 'combined' ? CONCORDANCE_COMBINED_NODE_KEY : source.source_node_id;
          const selectedBins = Array.from(selectedBinIndices[filterKey] ?? []).sort(
            (left, right) => left - right,
          );
          return {
            source_node_id: source.source_node_id,
            new_node_name: source.new_node_name,
            selected_metadata_columns: source.selected_columns.filter((column) =>
              descriptor?.metadata_columns.includes(column),
            ),
            excluded_matched_texts: Array.from(excludedMatchedTexts).sort(),
            bin_count: selectedBins.length > 0 ? binCount : null,
            selected_bins: selectedBins.length > 0 ? selectedBins : null,
          };
        },
      );
      return {
        kind: 'concordance_document_data_block_creation' as const,
        sources: documentSources,
      };
    }
    // Rows go in the order each table shows (issue 275).
    return {
      kind: 'concordance_match_data_block_creation' as const,
      sources: sources.map((source) => ({
        ...source,
        ...concordanceDetachSort(nodePagination[source.source_node_id], viewMode),
      })),
    };
  };

  const handleDownload = async (
    sources: SortedDataBlockCreationSource[],
    format: DataBlockExportFormat,
  ) => {
    if (!concordanceRunAll || !currentWorkspaceId) return;
    excelLimit.clear();
    setIsDownloading(true);
    try {
      const saved = await downloadResultSelection({
        workspaceId: currentWorkspaceId,
        analysisId: concordanceRunAll.id,
        request: buildCreationRequest(sources),
        format,
        fallbackName: sources[0]?.new_node_name ?? 'concordance',
      });
      if (saved) setDownloadDialogOpen(false);
    } catch (cause) {
      if (!excelLimit.report(cause, "Couldn't download the Concordance Results.")) {
        toastError(cause, 'Try again.', { title: "Couldn't download the Concordance Results." });
      }
    } finally {
      setIsDownloading(false);
    }
  };

  const handleAddToWorkspace = async (sources: SortedDataBlockCreationSource[]) => {
    if (!concordanceRunAll) return;
    setIsAddingToWorkspace(true);
    try {
      await createResultDataBlocks(host.tabId, concordanceRunAll.id, buildCreationRequest(sources));
      setAddToWorkspaceDialogOpen(false);
      toast.success('Adding Concordance Results to the Project.');
    } catch (cause) {
      toastError(cause, 'Try again.', { title: "Couldn't add Concordance Results." });
    } finally {
      setIsAddingToWorkspace(false);
    }
  };

  const { handleViewModeChange } = useConcordanceViewModeSwap({
    combinedAllowed: toolMode.advanced,
    viewMode,
    setViewMode,
    results,
    combinedLoading,
    resultsRef,
  });

  useProgressiveContextualHints([
    CONTEXTUAL_HINT_IDS.concordance.inputs,
    ...(panelSelectedNodes.length > 0 && nodeColumnSelections.every((selection) => selection.column)
      ? [CONTEXTUAL_HINT_IDS.concordance.search]
      : []),
    ...(results && !isReview ? [CONTEXTUAL_HINT_IDS.concordance.previewResults] : []),
    ...(results && isReview ? [CONTEXTUAL_HINT_IDS.concordance.runAllResults] : []),
    ...(isReview && addToWorkspaceSources.length > 0
      ? [CONTEXTUAL_HINT_IDS.concordance.addToWorkspace]
      : []),
  ]);

  return (
    <ToolModeContext value={toolMode}>
      <AnalysisSplitLayout
        viewId="concordance"
        parameters={
          <ConcordanceParameterPanel
            nodeInputs={nodeInputs}
            handleColumnChange={handleColumnChange}
            nodeColors={nodeColors}
            onNodeColorChange={(nodeId, color) => {
              setNodeColor(nodeId, color);
            }}
            defaultPalette={defaultPalette}
            searchWord={searchWord}
            setSearchWord={setSearchWord}
            numLeftTokens={numLeftTokens}
            setNumLeftTokens={setNumLeftTokens}
            numRightTokens={numRightTokens}
            setNumRightTokens={setNumRightTokens}
            regex={regex}
            setRegex={setRegex}
            wholeWord={wholeWord}
            setWholeWord={setWholeWord}
            caseSensitive={caseSensitive}
            setCaseSensitive={setCaseSensitive}
            ignorePunctuation={ignorePunctuation}
            setIgnorePunctuation={setIgnorePunctuation}
            searchMode={sentSearchMode}
            setSearchMode={setSearchModeFromUser}
            tokensModeAvailable={tokensModeAvailable}
            // The tokeniser belongs to Tokens mode, an advanced setting.
            renderTokenizerModelSelector={
              toolMode.advanced
                ? ({ nodeId, column }) => (
                    <TokenizerModelSelector
                      workspaceId={currentWorkspaceId}
                      nodeId={nodeId}
                      column={column}
                      // Text mode uses no tokeniser, so it shows None (issue 372).
                      value={
                        searchMode === 'tokens'
                          ? (effectiveTokenizerModelsByNode[nodeId] ?? '')
                          : ''
                      }
                      disabled={searchMode !== 'tokens'}
                      disabledReason="Tokeniser models apply only in Tokens mode."
                      onChange={(model, detectedLanguage) => {
                        handleTokenizerModelChange(nodeId, column, model, detectedLanguage);
                      }}
                    />
                  )
                : undefined
            }
            isSearching={analysisActionLifecycle.isPreviewing}
            actionState={{
              ...actionState,
              clearDisabled:
                analyses.length === 0 ||
                analysisActionLifecycle.isPreviewing ||
                analysisActionLifecycle.isRunningAll ||
                Boolean(activeAnalysis),
            }}
            handleRunOrUpdate={handleRunOrUpdate}
            handleRunAll={handleRunAll}
            runAllDisabled={
              analysisActionLifecycle.runAllDisabled ||
              runAllActionState.runDisabled ||
              panelSelectedNodes.length === 0 ||
              !searchWord.trim() ||
              nodeColumnSelections.some((selection) => !selection.column)
            }
            runAllStateDisabledReason={runAllActionState.runDisabledReason}
            isRunningAll={analysisActionLifecycle.isRunningAll}
            parametersLocked={analysisActionLifecycle.parametersLocked}
            handleStopTask={activeAnalysis ? stopTask : undefined}
            isStopping={isStopping}
            handleClearResults={handleClearResults}
          />
        }
      >
        {concordanceWaitingBanner && (
          <AnalysisTaskBanner
            analysisName="Concordance"
            status={concordanceWaitingBanner.status}
            taskId={concordanceWaitingBanner.taskId}
            message={concordanceWaitingBanner.message}
            className="mt-4"
          />
        )}
        {concordanceRunAllEntries.map(({ sourceId, analysis }) =>
          analysis && (analysis.state === 'queued' || analysis.state === 'running') ? (
            <AnalysisTaskBanner
              key={analysis.id}
              analysisName={`Concordance Run${sourceId ? ` — ${sourceId}` : ''}`}
              status={analysis.state}
              taskId={analysis.id}
              message={analysis.progress.message ?? undefined}
              detail={analysis.progress.detail}
              className="mt-4"
            />
          ) : null,
        )}
        {runAllReviewError ? (
          <p className="mt-4 text-body text-error">
            Could not load Review: {runAllReviewError.message}
          </p>
        ) : null}
        {reviewError ? (
          <p className="mt-4 text-body text-error">
            Could not load the Concordance Results: {reviewError.message}
          </p>
        ) : null}

        {/* Results */}
        {results ? (
          <ConcordanceResultsPanel
            title="Concordance Results"
            guidanceTarget={
              isReview ? 'concordance-run-all-results' : 'concordance-preview-results'
            }
            isReview={isReview}
            headerAction={
              isReview && addToWorkspaceSources.length > 0 ? (
                <div className="flex items-center gap-2">
                  <Button
                    variant="outline"
                    size="sm"
                    aria-label="Download Concordance Results"
                    title="Download Concordance Results"
                    onClick={() => {
                      setDownloadDialogOpen(true);
                    }}
                  >
                    <Download className="h-4 w-4" />
                  </Button>
                  <Button
                    data-guidance="concordance-add-to-workspace"
                    type="button"
                    onClick={() => {
                      setAddToWorkspaceDialogOpen(true);
                    }}
                  >
                    Add to Project
                  </Button>
                </div>
              ) : !isReview ? (
                <PreviewResultActions
                  resultsLabel="Concordance Results"
                  running={analysisActionLifecycle.isRunningAll}
                />
              ) : null
            }
            shell={{
              resultsRef,
              resultsViewportRef,
              resultsViewportWidth,
              viewMode,
              handleViewModeChange,
              combinedLoading,
            }}
            display={{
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
              onUncasedMatchedTextsChange: (value) => {
                setCombinedPage(1);
                setUncasedMatchedTexts(value);
              },
              onToggleMatchedTexts: (matchedTexts) => {
                setCombinedPage(1);
                toggleMatchedTexts(matchedTexts);
              },
              // Colours chosen on the dispersion legend, saved with the tab
              // (issue 557); with case ignored, under the lower-case term.
              chosenTermColors: legendColorsFor(host.legendColors, CONCORDANCE_LEGEND_SCOPE),
              onTermColorChange: (term, color) => {
                host
                  .setPresentationSettings({
                    legendColors: withLegendColor(
                      host.legendColors,
                      CONCORDANCE_LEGEND_SCOPE,
                      uncasedMatchedTexts ? term.toLowerCase() : term,
                      color,
                    ),
                  })
                  .catch((error: unknown) => {
                    toastError(error, 'Try again.', { title: "Couldn't save the colour." });
                  });
              },
              onBinSelect: (blockKey, index, shiftHeld) => {
                if (blockKey === CONCORDANCE_COMBINED_NODE_KEY) setCombinedPage(1);
                handleBinSelect(blockKey, index, shiftHeld);
              },
              onClearBinSelection: (blockKey) => {
                if (blockKey === CONCORDANCE_COMBINED_NODE_KEY) setCombinedPage(1);
                handleClearBinSelection(blockKey);
              },
              binCount,
              setBinCount: (value) => {
                setCombinedPage(1);
                setBinCount(value);
              },
            }}
            metadata={{
              showMetadata,
              availableMetadataColumns,
              columnFields: metadataColumnFields,
              sections: metadataColumnSections,
              disabledReason: metadataDisabledReason,
              selectedColumns: selectedMetadataColumns,
              setSelectedColumns: setSelectedMetadataColumns,
              columnOrder: columnLayout.order,
              setColumnOrder: columnLayout.setOrder,
            }}
            sources={{
              searchWord: resultSearchWord,
              caseSensitive: resultCaseSensitive,
              panelSelectedNodes: resultPanelNodes,
              effectiveNodeColumnSelections: resultPanelColumnSelections,
              labelToNodeId,
              sourceColorMap,
              defaultPalette,
            }}
            session={{
              results,
              nodeSummaries,
              nodePagination,
              globalPageSize,
              onPageSizeChange: handleGlobalPageSizeChange,
              combinedPage,
              setCombinedPage,
              nodeLoading,
              reviewDensityByNode,
            }}
            commands={{
              handleSort: isReview
                ? (columnKey, paginationKey) => {
                    handleReviewSort(columnKey, paginationKey);
                  }
                : handleSort,
              handleResetSort: isReview ? handleReviewResetSort : handleResetSort,
              handlePageChange: isReview
                ? (newPage, paginationKey) => {
                    handleReviewPageChange(newPage, paginationKey);
                  }
                : handlePageChange,
            }}
          />
        ) : null}

        {analysisError && (
          <Card>
            <CardContent>
              <ErrorNotice error={analysisFailure ?? analysisError} />
            </CardContent>
          </Card>
        )}

        {downloadDialogOpen ? (
          <ResultAddToWorkspaceDialog
            open
            columnFields={metadataColumnFields}
            onOpenChange={(nextOpen) => {
              excelLimit.clear();
              setDownloadDialogOpen(nextOpen);
            }}
            notice={excelLimit.card}
            title={`Download Concordance ${concordanceView === 'dispersion' ? 'Documents' : 'Matches'}`}
            nameSuffix={resultNameSuffix}
            sources={addToWorkspaceSources}
            isSubmitting={isDownloading}
            mode={concordanceView === 'dispersion' ? 'document' : 'match'}
            allowSourceSelection
            columnOrder={tableColumnOrder}
            purpose="download"
            onSubmit={(sources, format = 'csv') => {
              void handleDownload(sources, format);
            }}
          />
        ) : null}

        {addToWorkspaceDialogOpen ? (
          <ResultAddToWorkspaceDialog
            open
            columnFields={metadataColumnFields}
            onOpenChange={setAddToWorkspaceDialogOpen}
            title={`Add Concordance ${concordanceView === 'dispersion' ? 'Documents' : 'Matches'} to Project`}
            nameSuffix={resultNameSuffix}
            sources={addToWorkspaceSources}
            isSubmitting={isAddingToWorkspace}
            mode={concordanceView === 'dispersion' ? 'document' : 'match'}
            allowSourceSelection
            columnOrder={tableColumnOrder}
            onSubmit={(sources) => {
              void handleAddToWorkspace(sources);
            }}
          />
        ) : null}

        {/* Loading State */}
        {isLoading.graph && (
          <div className="text-center py-12">
            <div className="inline-block size-8 animate-spin rounded-full border-2 border-surface-border border-t-primary" />
            <p className="text-description mt-2">Loading Project…</p>
          </div>
        )}
      </AnalysisSplitLayout>
    </ToolModeContext>
  );
}

/** The tab setting holding shown metadata and column order (issue 373). */
const CONCORDANCE_COLUMNS_SETTING = 'concordance.columns';

export { ConcordanceFeature };
export default ConcordanceFeature;
