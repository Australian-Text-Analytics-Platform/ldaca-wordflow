import { columnFieldsOf } from '@/features/workspace/common/columnTypeOptions';
import type { SequentialColumnType } from './hooks/sequentialChartModel';
import { AnalysisSplitLayout } from '@/features/views/common/components/AnalysisSplitLayout';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { CONTEXTUAL_HINT_IDS } from '@/features/guidance/registry';
import { useProgressiveContextualHints } from '@/features/guidance/useProgressiveContextualHints';
import { useWorkspaceData } from '@/features/workspace/common/hooks/useWorkspaceData';
import { useWorkspaceStatus } from '@/features/workspace/common/hooks/useWorkspaceStatus';
import { useWorkspaceActions } from '@/features/workspace/common/hooks/useWorkspaceActions';
import { useSchemaManagement } from '@/features/workspace/common/hooks/useSchemaManagement';

import { arrowSchemaToFields } from '@/features/workspace/common/hooks/useSchemaManagement';
import {
  isArrowFloatField,
  isArrowIntegerField,
  isArrowDateField,
  isArrowDictionaryField,
  isArrowDurationField,
} from '@/lib/arrow/arrowTable';
import { isTrendsAxisField, trendsAxisRank } from './trendsAxisColumns';
import { isSupportedColumnField } from '@/lib/arrow/semanticTypes';
import { fetchNodeSchema } from '@/lib/nodeSchema';
import AnalysisTaskBanner from '@/features/views/common/components/AnalysisTaskBanner';
import { type AnalysisRequestOfKind, useAnalysisFeature } from '../common/hooks/useAnalysisFeature';
import { ANALYSIS_TASK_TYPES } from '../common/analysisIds';
import { nodeInputsFromSelections, useTabNodeInputs } from '../common/nodeInputs';
import { getRerunActionState } from '../common/rerunActionState';
import { hasClearRequiredAnalysis } from '../common/analysisActionLifecycle';
import { hasParameterDiff } from '../common/parameterComparison';
import { getAnalysisResultResource } from '../common/analysisApi';
import { AnalysisCardLayout } from '../common/components/AnalysisCardLayout';
import { useSequentialAnalysisTaskFlow } from './hooks/useSequentialAnalysisTaskFlow';
import { buildSequentialChartExportMetadata } from './hooks/sequentialChartExport';
import { useAuth } from '@/features/auth/hooks/useAuth';
import { normalizeNodeColor } from '@/lib/nodeColor';
import { useNodeColorControls } from '../common/hooks/useNodeColorControls';
import {
  projectSettingsKey,
  useAnalysisTabsPresentationStore,
} from '../common/tabs/analysisTabsPresentationStore';
import {
  buildSequentialChartModel,
  MINIMUM_GROUP_COUNT_SETTING,
  normaliseMinimumGroupCount,
  readMinimumGroupCount,
  type ChartTypeOption,
  type SequentialOrientation,
  type SequentialScale,
} from './hooks/sequentialChartModel';
import {
  basicSequentialParameters,
  deriveSequentialParameterValues,
  readSequentialServerParams,
  useSequentialAnalysisParameters,
  type SequentialHydratedParams,
} from './hooks/useSequentialAnalysisParameters';
import { useSequentialChartControls } from './hooks/useSequentialChartControls';
import { useReferenceCandidates } from './hooks/useReferenceCandidates';
import { AdvancedSwitch } from '../common/toolMode/AdvancedSwitch';
import { ToolModeContext } from '../common/toolMode/ToolModeContext';
import { useToolMode } from '../common/toolMode/useToolMode';
import { defaultReferenceNode } from './trendsReference';
import { SequentialAnalysisParameterPanel } from './components/panels/SequentialAnalysisParameterPanel';
import { SequentialAnalysisResultsPanel } from './components/panels/SequentialAnalysisResultsPanel';
import { SequentialAddToWorkspaceDialog } from './components/SequentialAddToWorkspaceDialog';
import type { AddToWorkspaceSelection } from '../common/components/AddToWorkspaceDialog';
import { buildSequentialDataBlockCreationRequest } from './sequentialDataBlockCreation';
import { ChartImageDownloadDialog } from '@/components/ui/ChartImageDownloadDialog';
import { downloadChartAs, findSvgInContainer, type ChartImageFormat } from '@/lib/chartExport';
import { DEFAULT_TAB_INPUT_SET_ID } from '@/features/views/common/tabs/tabStateOps';
import type { AnalysisTabFeatureProps } from '@/features/views/common/tabs/AnalysisTabsHost';
import type { SequentialAnalysisResponse } from '@/api';
import { toastError } from '@/lib/toastError';
import { ErrorNotice } from '@/components/errors/ErrorNotice';
import { downloadChartAsHtml } from '@/lib/chartHtml/chartHtmlExport';
import { useQueries, useQuery } from '@tanstack/react-query';
import {
  countResultGroups,
  groupColumnsQuery,
  MAX_TRENDS_GROUP_VALUES,
  MAX_TRENDS_GROUPS,
  uniqueValueCountQuery,
} from './trendsGroups';
import { withLegendColor } from '../common/legendColors';

/**
 * Renders the sequential-analysis workflow for live trends and result exploration.
 *
 * Rendered by: the viewComponents tabbed loader, which mounts one instance per analysis tab and feeds it tab props.
 * Flow: read workspace/tab state, derive inputs and analysis parameters, wire hydration/run/clear callbacks, then render controls and results.
 *
 * The required host supplies normalized task/input state and closure-bound
 * persistence commands for the active tab; this feature has no standalone or
 * optional-tab compatibility path.
 */
const SequentialAnalysisFeature = ({ host }: AnalysisTabFeatureProps) => {
  const {
    latestRunAll,
    activeAnalysis,
    analyses,
    refreshAnalyses,
    inputSets: tabInputSets,
    setInputSet: onTabInputSetChange,
  } = host;
  const tabTaskId = latestRunAll?.id ?? null;
  const queryClient = useQueryClient();
  const { currentWorkspaceId, nodes: workspaceNodes } = useWorkspaceData();
  const { createResultDataBlocks, setNodeColor: persistNodeColor } = useWorkspaceActions();
  const { isLoading } = useWorkspaceStatus();

  const nodeInputs = useTabNodeInputs({
    tabInputSets,
    onTabInputSetChange,
    constraints: {
      fieldPredicate: isTrendsAxisField,
      columnRank: trendsAxisRank,
      maxNodes: 1,
      docTypeOnly: false,
    },
  });
  const nodeColumnSelections = nodeInputs.nodeColumnSelections;
  const setNodeColumnSelection = nodeInputs.setColumn;
  const panelSelectedNodes = nodeInputs.selectedNodes;
  const activeNodeId = nodeInputs.resolvedNodes[0]?.id ?? '';
  const applyInputsFromSelections = (selections: { nodeId: string; column?: string | null }[]) => {
    onTabInputSetChange(DEFAULT_TAB_INPUT_SET_ID, nodeInputsFromSelections(selections));
  };
  const sequentialParameters = useSequentialAnalysisParameters();
  const {
    timeColumn,
    setTimeColumn,
    groupByColumns,
    frequency,
    setFrequency,
    numericOriginInput,
    setNumericOriginInput,
    numericIntervalInput,
    setNumericIntervalInput,
    customIntervalValueInput,
    setCustomIntervalValueInput,
    customIntervalUnit,
    setCustomIntervalUnit,
    referenceTextColumn,
    setReference,
    setReferenceTextColumn,
    referenceTokenizerModel,
    setReferenceTokenizerModel,
  } = sequentialParameters;
  const savedChartType = host.settings['sequential.chartType'];
  const [chartType, setChartTypeState] = useState<ChartTypeOption>(
    savedChartType === 'bar' || savedChartType === 'stacked-bar' || savedChartType === 'area'
      ? savedChartType
      : 'line',
  );
  const [addToWorkspaceDialogOpen, setAddToWorkspaceDialogOpen] = useState(false);
  const [isAddingToWorkspace, setIsAddingToWorkspace] = useState(false);
  const setChartType = (value: ChartTypeOption) => {
    setChartTypeState(value);
    host.setSetting('sequential.chartType', value);
  };
  // Show as, kept per tab like the chart type; counts by default. A tab saved
  // with the former Normalise to 100% toggle on reopens as Composition.
  const savedScale = host.settings['sequential.scale'];
  const [scale, setScaleState] = useState<SequentialScale>(
    savedScale === 'composition' ||
      savedScale === 'percent-of-group' ||
      savedScale === 'per-million-words' ||
      savedScale === 'percent-of-rows'
      ? savedScale
      : host.settings['sequential.normalise'] === 'true'
        ? 'composition'
        : 'count',
  );
  const setScale = (value: SequentialScale) => {
    setScaleState(value);
    host.setSetting('sequential.scale', value);
  };
  // Orientation and Show values, kept per tab like the chart type. The chosen
  // values stay while the chart cannot use them (a date column, Stacked bars)
  // and apply again when it can.
  const [orientation, setOrientationState] = useState<SequentialOrientation>(
    host.settings['sequential.orientation'] === 'horizontal' ? 'horizontal' : 'vertical',
  );
  const setOrientation = (value: SequentialOrientation) => {
    setOrientationState(value);
    host.setSetting('sequential.orientation', value);
  };
  const [showValues, setShowValuesState] = useState(
    host.settings['sequential.showValues'] === 'true',
  );
  const setShowValues = (value: boolean) => {
    setShowValuesState(value);
    host.setSetting('sequential.showValues', value ? 'true' : 'false');
  };
  // Minimum group count holds for the whole Project: once entered, every run
  // and every Trends tab in the Project uses it, new tabs included, until it
  // is changed again (issue 570). Clear results keeps it.
  const userId = useAuth().user?.id ?? null;
  const savedMinimumGroupCount = useAnalysisTabsPresentationStore(
    (state) =>
      state.projectSettings[projectSettingsKey(userId, currentWorkspaceId)]?.[
        MINIMUM_GROUP_COUNT_SETTING
      ],
  );
  const rememberProjectSetting = useAnalysisTabsPresentationStore(
    (state) => state.rememberProjectSetting,
  );
  const minimumGroupCount = readMinimumGroupCount(savedMinimumGroupCount);
  const setMinimumGroupCount = (value: number) => {
    rememberProjectSetting(
      userId,
      currentWorkspaceId,
      MINIMUM_GROUP_COUNT_SETTING,
      String(normaliseMinimumGroupCount(value)),
    );
  };
  const chartControls = useSequentialChartControls(tabTaskId);
  const {
    xAxisType,
    setXAxisType,
    uncasedGroups,
    excludedGroupIndices,
    downloadDialogOpen,
    setDownloadDialogOpen,
    selectedPeriodIndices,
  } = chartControls;
  const chartContainerRef = useRef<HTMLDivElement | null>(null);

  // Use schema management hook
  const { setLockedSchema, availableColumns, lockCurrentSchema } = useSchemaManagement({
    nodeId: activeNodeId,
    isLocked: false,
    workspaceId: currentWorkspaceId ?? undefined,
  });

  const [hydratingSelection, setHydratingSelection] = useState(false);
  const hydratedParamsRef = useRef<SequentialHydratedParams | null>(null);

  const {
    request: serverRequest,
    isRunning: isAnalyzing,
    isStopping,
    runAnalysis,
    banner: sequentialWaitingBanner,
    taskStatus,
    clearResults,
    stopTask,
    result: results,
    analysisFailure,
  } = useAnalysisFeature<SequentialAnalysisResponse, AnalysisRequestOfKind<'sequential'>>({
    taskType: ANALYSIS_TASK_TYPES.sequential,
    workspaceId: currentWorkspaceId,
    tabId: host.tabId,
    // The forest's newest Run All Analysis wins hydration over transient
    // submission state.
    hydrationTaskId: tabTaskId,
    controlAnalysisId: activeAnalysis?.id ?? null,
    tabAnalysisIds: analyses.map((analysis) => analysis.id),
    // Loads the latest sequential-analysis result for polling and task resumption.
    fetchResult: async (taskId) => {
      if (!currentWorkspaceId) throw new Error('No Project selected');
      return getAnalysisResultResource<SequentialAnalysisResponse>(currentWorkspaceId, taskId);
    },
    // Restores sequential request parameters, selection lock, and schema after reload.
    // Called by: useAnalysisFeature hydration because Trends restores must rebuild time-column selection, bucket settings, grouping columns, and case handling from the submitted request. Flow: unwrap request data, apply numeric or datetime controls, restore node/group selections, then release hydration state.
    onRequest: async (request) => {
      setHydratingSelection(true);
      try {
        const hydrated = sequentialParameters.applyHydratedRequest(request);
        const nodeIdStr = hydrated.nodeId;
        onTabInputSetChange(DEFAULT_TAB_INPUT_SET_ID, [
          { node_id: request.node_id, column: request.time_column },
        ]);
        hydratedParamsRef.current = hydrated.hydratedParams;
        if (nodeIdStr && currentWorkspaceId) {
          const schema = await fetchNodeSchema({
            queryClient,
            workspaceId: currentWorkspaceId,
            nodeId: nodeIdStr,
          });
          setLockedSchema(arrowSchemaToFields(schema));
        }
      } finally {
        setHydratingSelection(false);
      }
    },
    // Clears sequential-specific state after the shared lifecycle removes the task result.
    onCleared: () => {
      chartControls.resetAfterClear();
      // Refresh the canonical forest; curated inputs remain in the Tab draft.
      refreshAnalyses();
      setLockedSchema(null);
    },
  });

  const timeCompatibleColumns = availableColumns
    .filter((column) => isTrendsAxisField(column.field))
    // Dates first, then numbers, then categories, so the default axis stays a
    // date or number where the Data Block has one (issue 318).
    .sort((a, b) => trendsAxisRank(a.field) - trendsAxisRank(b.field));

  const timeColumnOptions = timeCompatibleColumns.map((column) => column.name);
  // Topic coverage cannot group Trends (issue 200).
  const groupableColumns = availableColumns.filter((column) =>
    isSupportedColumnField(column.field),
  );

  const activeTimeColumn = (() => {
    if (!activeNodeId) return '';
    const selection = nodeColumnSelections.find((s) => s.nodeId === activeNodeId);
    if (selection?.column) return selection.column;
    if (timeColumn) return timeColumn;
    return '';
  })();

  const activeColumnInfo = timeCompatibleColumns.find((column) => column.name === activeTimeColumn);
  const activeColumnField = activeColumnInfo?.field ?? timeCompatibleColumns[0]?.field;
  const derivedColumnType: SequentialColumnType = !activeColumnField
    ? 'datetime'
    : isArrowIntegerField(activeColumnField) || isArrowFloatField(activeColumnField)
      ? 'numeric'
      : isArrowDictionaryField(activeColumnField)
        ? 'category'
        : isArrowDurationField(activeColumnField)
          ? 'elapsed'
          : 'datetime';
  // A Date column has no time of day, so sub-day periods do not apply (issue 187).
  const timeColumnIsDate = Boolean(activeColumnField && isArrowDateField(activeColumnField));
  // Normalising against a reference Data Block is an advanced setting: in
  // Basic it is hidden and no reference is sent, so Trends counts rows.
  const toolMode = useToolMode({
    host,
    viewId: 'sequential-analysis',
    lastRunUsedAdvanced: Boolean(serverRequest?.reference_node_id),
  });
  // Only a Data Block with the same time column can supply denominators.
  // Basic reads no other Data Block's columns.
  const referenceCandidates = useReferenceCandidates({
    workspaceId: currentWorkspaceId,
    nodes: workspaceNodes,
    activeNodeId,
    timeColumn: toolMode.advanced ? activeTimeColumn : '',
    columnType: derivedColumnType,
  });
  // A freshly chosen Data Block starts with the Data Block it was made from
  // as its reference, with that one's document column and tokeniser (Chao):
  // the choice that is rarely wrong, still open to change, including to none.
  // A reopened run keeps what it ran with, so a draft with a result is left.
  const defaultedReferenceFor = useRef('');
  useEffect(() => {
    if (!toolMode.advanced) return;
    if (!activeNodeId || defaultedReferenceFor.current === activeNodeId) return;
    if (hydratingSelection || results) return;
    defaultedReferenceFor.current = activeNodeId;
    if (sequentialParameters.referenceNodeId !== '') return;
    const parent = defaultReferenceNode(workspaceNodes, activeNodeId);
    if (parent) setReference(parent.id, parent.document ?? '', parent.tokenizer_model ?? '');
  }, [
    activeNodeId,
    hydratingSelection,
    results,
    sequentialParameters.referenceNodeId,
    setReference,
    toolMode.advanced,
    workspaceNodes,
  ]);
  // Turning Advanced on offers the same default, also beside a result: the
  // person asked for the advanced settings, so the next run can use them.
  const setAdvanced = (advanced: boolean) => {
    toolMode.setAdvanced(advanced);
    if (!advanced || !activeNodeId || sequentialParameters.referenceNodeId !== '') return;
    defaultedReferenceFor.current = activeNodeId;
    const parent = defaultReferenceNode(workspaceNodes, activeNodeId);
    if (parent) setReference(parent.id, parent.document ?? '', parent.tokenizer_model ?? '');
  };
  // A Data Block cannot be its own reference, nor can one without the time
  // column: when the analysed Data Block or its time column changes so the
  // chosen reference no longer qualifies, the reference reads as none.
  const referenceNodeId =
    sequentialParameters.referenceNodeId === activeNodeId ||
    referenceCandidates.excluded.has(sequentialParameters.referenceNodeId)
      ? ''
      : sequentialParameters.referenceNodeId;
  const {
    numericOriginValue,
    numericIntervalValue,
    customIntervalValue,
    customIntervalUnitValue,
    currentSequentialParams,
  } = deriveSequentialParameterValues(
    toolMode.advanced
      ? { ...sequentialParameters, referenceNodeId }
      : basicSequentialParameters(sequentialParameters),
    derivedColumnType,
  );

  const lastRunRequest = serverRequest ?? null;
  const serverNodeId =
    lastRunRequest && typeof lastRunRequest.node_id === 'string' ? lastRunRequest.node_id : '';
  const serverColumn = lastRunRequest ? lastRunRequest.time_column : '';
  const resultNodeId = serverNodeId || activeNodeId;
  const resultNodeInfo = resultNodeId ? nodeInputs.nodeInfoById[resultNodeId] : null;
  // The analysed Data Block gets its colour on its first run, as in the other
  // tools, so the colour also marks it as used (issue 568). Ungrouped, the
  // chart draws in that colour.
  const {
    defaultPalette,
    nodeColors,
    setNodeColor: setActiveNodeColor,
    ensureNodeColors,
  } = useNodeColorControls({
    nodeIds: activeNodeId ? [activeNodeId] : [],
    nodes: nodeInputs.selectedNodes,
    persistNodeColor,
  });
  const resultBlockColor =
    resultNodeId && resultNodeId === activeNodeId
      ? nodeColors[activeNodeId]
      : normalizeNodeColor(workspaceNodes.find((node) => node.id === resultNodeId)?.color);
  const currentRequestSignature = {
    ...currentSequentialParams,
    node_id: activeNodeId,
    time_column: activeTimeColumn,
  };
  const hasParamsChanged = !lastRunRequest
    ? true
    : hasParameterDiff(currentRequestSignature, {
        ...readSequentialServerParams(lastRunRequest),
        node_id: serverNodeId,
        time_column: serverColumn,
      });

  const parametersLocked = isAnalyzing || Boolean(activeAnalysis);
  const requiresClear = hasClearRequiredAnalysis(analyses);
  const actionState = getRerunActionState({
    hasWorkspace: Boolean(currentWorkspaceId),
    isRunnable: Boolean(activeNodeId),
    hasAttachedAnalysis: Boolean(tabTaskId),
    hasAnyAnalysis: analyses.length > 0,
    analysisState: taskStatus.tasks[0]?.state ?? null,
    hasChanges: hasParamsChanged,
    requiresClear,
    isBusy: parametersLocked,
  });

  useEffect(() => {
    if (hydratingSelection) return;
    const selection = nodeColumnSelections.find((s) => s.nodeId === activeNodeId);
    // Empty selected/option column names must fall through to the next source, so
    // logical-OR (not nullish) is intentional here.
    // eslint-disable-next-line @typescript-eslint/prefer-nullish-coalescing
    const nextColumn = selection?.column || timeColumnOptions[0] || '';
    if (nextColumn && nextColumn !== timeColumn) {
      const id = requestAnimationFrame(() => {
        setTimeColumn(nextColumn);
      });
      return () => {
        cancelAnimationFrame(id);
      };
    }
  }, [
    hydratingSelection,
    activeNodeId,
    timeColumnOptions,
    nodeColumnSelections,
    timeColumn,
    setTimeColumn,
  ]);

  const { handleAnalyze, handleClearResults, handleChartTypeChange } =
    useSequentialAnalysisTaskFlow({
      state: {
        currentWorkspaceId,
        tabId: host.tabId,
        activeNodeId,
        nodeColumnSelections,
        timeColumn,
        // A group column from another Data Block, kept when the input was
        // swapped, is not sent: the run failed on the missing column.
        groupByColumns:
          groupableColumns.length > 0
            ? groupByColumns.filter((name) =>
                groupableColumns.some((column) => column.name === name),
              )
            : groupByColumns,
        frequency,
        derivedColumnType,
        numericOriginValue,
        numericIntervalValue,
        numericOriginInput,
        customIntervalValue,
        customIntervalUnit: customIntervalUnitValue,
        referenceNodeId: currentSequentialParams.reference_node_id,
        referenceTextColumn: currentSequentialParams.reference_text_column,
        referenceTokenizerModel: currentSequentialParams.reference_tokenizer_model,
      },
      actions: {
        runAnalysis,
        setChartType,
        setNodeColumnSelections: (selections) => {
          applyInputsFromSelections(selections);
        },
        setTimeColumn,
        lockCurrentSchema,
        clearResults,
        prepareBeforeRun: ensureNodeColors,
      },
    });

  const handleRunOrUpdate = async () => {
    await handleAnalyze();
  };

  useProgressiveContextualHints([
    CONTEXTUAL_HINT_IDS.trends.inputs,
    ...(!actionState.runDisabled && activeTimeColumn ? [CONTEXTUAL_HINT_IDS.trends.run] : []),
    ...(results ? [CONTEXTUAL_HINT_IDS.trends.results] : []),
  ]);

  // A result with far too many groups freezes the page when drawn, and it
  // reopens with the Project; say so and leave Clear working (issue 326).
  const resultGroupCount = useMemo(() => countResultGroups(results?.data ?? []), [results]);
  const resultTooManyGroups = resultGroupCount > MAX_TRENDS_GROUPS;
  const drawableResults = resultTooManyGroups ? undefined : results;
  // Group columns with more different values than Trends can draw block Run.
  const groupCounts = useQueries({
    queries: groupByColumns
      .filter((name) => name.trim() !== '')
      .map((name) => uniqueValueCountQuery(currentWorkspaceId ?? '', activeNodeId, name)),
  });
  const tooManyGroupsColumn = groupByColumns
    .filter((name) => name.trim() !== '')
    .find((_, index) => (groupCounts[index]?.data?.unique_count ?? 0) > MAX_TRENDS_GROUP_VALUES);
  const tooManyGroupsReason = tooManyGroupsColumn
    ? `'${tooManyGroupsColumn}' has more than ${MAX_TRENDS_GROUP_VALUES.toLocaleString()} different values, too many groups to tell apart. Choose another group column.`
    : undefined;
  // Add group offers the columns with few enough different values. Until the
  // list arrives, or if it fails, every column is offered and the check above
  // still stops a column with too many.
  const groupColumnValues = useQuery(groupColumnsQuery(currentWorkspaceId ?? '', activeNodeId));

  const chartModel = buildSequentialChartModel({
    results: drawableResults,
    parameters: serverRequest,
    fallbacks: {
      timeColumn,
      groupBy: groupByColumns,
      columnType: derivedColumnType,
      numericOrigin: numericOriginValue ?? null,
      numericInterval: numericIntervalValue ?? null,
      frequency,
      customIntervalValue,
      customIntervalUnit: customIntervalUnitValue,
    },
    chartType,
    xAxisType,
    minimumGroupCount,
    uncased: uncasedGroups,
    excludedGroupIndices,
    selectedPeriodIndices,
    ungroupedLabel: resultNodeInfo?.name,
    ungroupedColor: resultBlockColor,
    scale,
    legendColors: host.legendColors,
    orientation,
  });
  const { summary } = chartModel;
  // A colour chosen on the legend is saved with the tab (issue 557). With
  // nothing grouped the one series is the Data Block, so the choice becomes
  // the block's colour (issue 568).
  const changeGroupColor = (label: string, color: string) => {
    if (summary.groupBy.length === 0 && resultNodeId) {
      if (resultNodeId === activeNodeId) {
        setActiveNodeColor(resultNodeId, color);
      } else {
        persistNodeColor(resultNodeId, color).catch((error: unknown) => {
          toastError(error, 'Try again.', { title: "Couldn't save the Data Block colour." });
        });
      }
      return;
    }
    host
      .setPresentationSettings({
        legendColors: withLegendColor(host.legendColors, chartModel.legendScope, label, color),
      })
      .catch((error: unknown) => {
        toastError(error, 'Try again.', { title: "Couldn't save the colour." });
      });
  };

  const resultsSummary = summary.timeColumn
    ? summary.columnType === 'numeric'
      ? `Rows per step of ${summary.timeColumn}`
      : summary.columnType === 'category'
        ? `Rows per value of ${summary.timeColumn}`
        : `Rows per period of ${summary.timeColumn}`
    : 'Rows per period';

  const handleAddToWorkspace = async (selection: AddToWorkspaceSelection) => {
    if (!tabTaskId || !results?.source) return;
    setIsAddingToWorkspace(true);
    try {
      await createResultDataBlocks(
        host.tabId,
        tabTaskId,
        buildSequentialDataBlockCreationRequest(
          selection,
          chartModel.selection.selectedPeriodIds,
          chartModel.excludedGroupIndices,
        ),
      );
      setAddToWorkspaceDialogOpen(false);
      toast.success('Adding the Trends selection to the Project.');
    } catch (cause) {
      toastError(cause, 'Try again.', {
        title: "Couldn't add the Trends selection.",
      });
    } finally {
      setIsAddingToWorkspace(false);
    }
  };

  /**
   * Interactive HTML download (issue 278): the chart as shown, with tooltips,
   * legend toggles and zoom, in one offline file.
   */
  const handleDownloadChartHtml = async () => {
    if (!chartContainerRef.current) {
      toast.error('Chart not available for export.');
      return;
    }
    const nodeName =
      resultNodeInfo?.name ?? panelSelectedNodes[0]?.name ?? panelSelectedNodes[0]?.id ?? 'data';
    const { header } = buildSequentialChartExportMetadata({
      nodeName,
      model: chartModel,
    });
    try {
      await downloadChartAsHtml(chartContainerRef.current, {
        nodeName,
        toolSuffix: 'trends',
        title: `Trends: ${nodeName}`,
        header,
      });
    } catch (error) {
      toastError(error, 'Try again.', { title: "Couldn't export the chart." });
    }
  };

  // Exports the rendered chart SVG with contextual title and legend metadata.
  /**
   * Passed to the results panel as its chart-download handler.
   * Flow: validate the rendered chart, derive export metadata, then save the requested image format.
   */
  const handleDownloadChart = async (format: ChartImageFormat) => {
    if (!chartContainerRef.current) {
      toast.error('Chart not available for export.');
      return;
    }
    const svg = findSvgInContainer(chartContainerRef.current);
    if (!svg) {
      toast.error('Chart SVG not found.');
      return;
    }
    const nodeName =
      resultNodeInfo?.name ?? panelSelectedNodes[0]?.name ?? panelSelectedNodes[0]?.id ?? 'data';
    const { header, legend } = buildSequentialChartExportMetadata({
      nodeName,
      model: chartModel,
    });
    try {
      await downloadChartAs(svg, {
        nodeName,
        toolSuffix: 'trends',
        format,
        header,
        legend,
      });
    } catch (error) {
      toastError(error, 'Try again.', { title: "Couldn't export the chart." });
    }
  };

  return (
    <ToolModeContext value={{ advanced: toolMode.advanced, setAdvanced, viewId: toolMode.viewId }}>
      <AnalysisSplitLayout
        viewId="sequential-analysis"
        parameters={
          <AnalysisCardLayout
            title="Trends Analysis"
            headerAction={<AdvancedSwitch />}
            info={{
              targetKey: 'sequential-analysis.overview',
              label: 'About Trends Analysis',
              tooltip: 'Counts the rows in each period, for example documents per month.',
            }}
            help={{
              targetKey: 'analysis.sequential-analysis.parameters',
              label: 'Trends parameters',
              tooltip:
                'Choose a time, number or category column, set the period, and add Group By columns.',
            }}
            actions={{
              // Routes the Run button through live sequential analysis.
              onRunAll: () => {
                void handleRunOrUpdate();
              },
              // Stops the active sequential-analysis task from the shared layout action.
              onStop: activeAnalysis
                ? () => {
                    void stopTask();
                  }
                : undefined,
              // Clears live sequential-analysis results from the shared layout action.
              onClear: () => {
                void handleClearResults();
              },
              runAllDisabled:
                parametersLocked ||
                actionState.runDisabled ||
                isLoading.operations ||
                !activeTimeColumn ||
                tooManyGroupsReason !== undefined,
              runAllDisabledReason: (() => {
                if (isAnalyzing || isLoading.operations) return undefined;
                if (actionState.runDisabledReason) return actionState.runDisabledReason;
                if (!activeTimeColumn) return 'Select a time, number or category column to run';
                return tooManyGroupsReason;
              })(),
              clearDisabled: actionState.clearDisabled,
              clearDisabledReason: actionState.clearDisabledReason,
              isRunningAll: isAnalyzing,
              isStopping,
              runAllLabel: 'Run',
              help: { targetKey: 'analysis.sequential-analysis.run' },
            }}
            actionsGuidanceTarget="trends-actions"
            parametersLocked={parametersLocked}
          >
            <SequentialAnalysisParameterPanel
              nodeInputs={nodeInputs}
              defaultPalette={defaultPalette}
              nodeColors={nodeColors}
              onNodeColorChange={setActiveNodeColor}
              onColumnChange={(nodeId, column) => {
                setNodeColumnSelection(nodeId, column);
                setTimeColumn(column);
              }}
              derivedColumnType={derivedColumnType}
              dateOnly={timeColumnIsDate}
              inputsDisabled={isAnalyzing || isLoading.operations || !activeNodeId}
              activeNodeId={activeNodeId}
              selectedNodeId={activeNodeId}
              currentWorkspaceId={currentWorkspaceId}
              frequency={frequency}
              onFrequencyChange={setFrequency}
              customIntervalValueInput={customIntervalValueInput}
              onCustomIntervalValueChange={setCustomIntervalValueInput}
              customIntervalUnit={customIntervalUnit}
              onCustomIntervalUnitChange={setCustomIntervalUnit}
              numericOriginInput={numericOriginInput}
              onNumericOriginChange={setNumericOriginInput}
              numericIntervalInput={numericIntervalInput}
              onNumericIntervalChange={setNumericIntervalInput}
              availableColumns={groupableColumns}
              groupColumnValueCounts={groupColumnValues.data}
              groupByColumns={groupByColumns}
              onAddGroupByColumn={sequentialParameters.addGroupByColumn}
              onRemoveGroupByColumn={sequentialParameters.removeGroupByColumn}
              onGroupByColumnChange={sequentialParameters.changeGroupByColumn}
              reference={{
                nodes: referenceCandidates.nodes,
                timeColumn: activeTimeColumn,
                referenceNodeId,
                // A chosen Data Block starts with its document column and its
                // tokeniser preference, as Frequency would count its words.
                onReferenceChange: (node) => {
                  if (node) setReference(node.id, node.document ?? '', node.tokenizer_model ?? '');
                  else setReference('');
                },
                referenceTextColumn,
                onReferenceTextColumnChange: setReferenceTextColumn,
                referenceTokenizerModel,
                onReferenceTokenizerModelChange: setReferenceTokenizerModel,
              }}
            />
          </AnalysisCardLayout>
        }
      >
        {sequentialWaitingBanner && (
          <AnalysisTaskBanner
            analysisName="Trends"
            status={sequentialWaitingBanner.status}
            taskId={sequentialWaitingBanner.taskId}
            message={sequentialWaitingBanner.message}
            className="mt-4"
          />
        )}

        {/* A failed run says why (issue 205). */}
        {analysisFailure && !isAnalyzing ? (
          <ErrorNotice className="mt-4" error={analysisFailure} />
        ) : null}

        {resultTooManyGroups ? (
          <ErrorNotice
            className="mt-4"
            error={`This result has ${resultGroupCount.toLocaleString()} groups, more than Trends can draw (${MAX_TRENDS_GROUPS.toLocaleString()}). Choose Clear, then run again with a group column that has fewer different values.`}
          />
        ) : null}

        {drawableResults && (
          <SequentialAnalysisResultsPanel
            resultsSummary={resultsSummary}
            model={chartModel}
            minimumGroupCount={minimumGroupCount}
            onMinimumGroupCountChange={setMinimumGroupCount}
            onChartTypeChange={(value) => {
              handleChartTypeChange(value);
            }}
            onXAxisTypeChange={setXAxisType}
            onScaleChange={setScale}
            onOrientationChange={setOrientation}
            showValues={showValues}
            onShowValuesChange={setShowValues}
            onDownloadClick={() => {
              setDownloadDialogOpen(true);
            }}
            onAddToWorkspace={() => {
              setAddToWorkspaceDialogOpen(true);
            }}
            addToWorkspaceDisabled={chartModel.eligibleDocumentCount === 0}
            dataResetKey={tabTaskId ?? 'trends-result'}
            onToggleGroupIndices={chartControls.toggleGroupIndices}
            onGroupColorChange={changeGroupColor}
            onUncasedChange={chartControls.setUncasedGroups}
            onPeriodClick={(index, shiftHeld) => {
              chartControls.selectPeriod(index, shiftHeld, chartModel.chartData.length);
            }}
            onClearSelection={chartControls.clearPeriodSelection}
            containerRef={chartContainerRef}
          />
        )}
        <ChartImageDownloadDialog
          open={downloadDialogOpen}
          onOpenChange={setDownloadDialogOpen}
          title="Download Trends chart"
          onConfirm={(format) => {
            void handleDownloadChart(format);
          }}
          onConfirmHtml={() => {
            void handleDownloadChartHtml();
          }}
        />
        {drawableResults?.source ? (
          <SequentialAddToWorkspaceDialog
            open={addToWorkspaceDialogOpen}
            columnFields={columnFieldsOf(availableColumns)}
            onOpenChange={setAddToWorkspaceDialogOpen}
            source={drawableResults.source}
            axisColumn={summary.timeColumn}
            groupByColumns={summary.groupBy}
            filterSummary={
              chartModel.selection.selectedCount > 0
                ? `${String(chartModel.eligibleDocumentCount)} source rows in ${String(chartModel.selection.selectedCount)} selected period${chartModel.selection.selectedCount === 1 ? '' : 's'} and the visible groups`
                : `${String(chartModel.eligibleDocumentCount)} source rows across all periods and the visible groups`
            }
            isSubmitting={isAddingToWorkspace}
            onSubmit={(selection) => {
              void handleAddToWorkspace(selection);
            }}
          />
        ) : null}
      </AnalysisSplitLayout>
    </ToolModeContext>
  );
};

export default SequentialAnalysisFeature;
