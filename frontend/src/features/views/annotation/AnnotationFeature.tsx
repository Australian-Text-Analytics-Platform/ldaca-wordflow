import { AnalysisSplitLayout } from '@/features/views/common/components/AnalysisSplitLayout';
import { tabColumnLayout } from '@/features/views/common/columnOrder';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useLayoutFocusStore } from '@/stores/layoutFocusStore';
import { toast } from 'sonner';
import type { Analysis, AnnotationResult, AnnotationRunAllResult } from '@/api';
import { sqlIdentifier, sqlTable } from '@/api';
import { Button } from '@/components/ui/button';
import { DisabledReasonTooltip } from '@/components/ui/disabled-reason-tooltip';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { useGuidance } from '@/features/guidance/GuidanceContext';
import { CONTEXTUAL_HINT_IDS } from '@/features/guidance/registry';
import { useProgressiveContextualHints } from '@/features/guidance/useProgressiveContextualHints';
import {
  submitAnnotationRunAllWithProviderCredential,
  submitTabAnalysisWithProviderCredential,
} from '@/features/provider-credentials/providerCredentialRequests';
import { useProviderCredentials } from '@/features/provider-credentials/useProviderCredentials';
import {
  comparisonScale,
  DEFAULT_INTERCODER_RELIABILITY_METRIC,
} from '@/features/views/annotation/columnComparisonModel';
import HelpIcon from '@/components/help/HelpIcon';
import { AnalysisCardLayout } from '@/features/views/common/components/AnalysisCardLayout';
import type { NodeInputColumnAddonArgs } from '@/features/views/common/components/NodeInputsPanel';
import { ColumnTypeLabel } from '@/features/workspace/common/ColumnTypeLabel';
import type { ArrowField } from '@/lib/arrow/arrowTable';
import { NodeInputsPanel } from '@/features/views/common/components/NodeInputsPanel';
import { RunAllReviewTable } from '@/features/views/annotation/components/RunAllReviewTable';
import type { NodeInputConstraints } from '@/features/views/common/nodeInputs';
import { nodeInputsFromSelections, useTabNodeInputs } from '@/features/views/common/nodeInputs';
import type { AnalysisTabFeatureProps } from '@/features/views/common/tabs/AnalysisTabsHost';
import { DEFAULT_TAB_INPUT_SET_ID } from '@/features/views/common/tabs/tabStateOps';
import { useNodeColumnInfos } from '@/features/workspace/common/hooks/useNodeColumnInfos';
import { useWorkspaceActions } from '@/features/workspace/common/hooks/useWorkspaceActions';
import { useWorkspaceData } from '@/features/workspace/common/hooks/useWorkspaceData';
import { isArrowStringField } from '@/lib/arrow/arrowTable';
import { queryKeys } from '@/lib/queryKeys';
import { cn } from '@/lib/utils';
import { getAnalysisActionLifecycle } from '../common/analysisActionLifecycle';
import { getAnalysisOutputResource } from '../common/analysisApi';
import { ANALYSIS_TASK_TYPES } from '../common/analysisIds';
import AnalysisTaskBanner from '../common/components/AnalysisTaskBanner';
import { AnnotationSavedLabelsNotice } from './components/AnnotationSavedLabelsNotice';
import { AnnotationRunConfirmDialog } from './components/AnnotationRunConfirmDialog';
import { useCodebookFit } from '@/features/views/annotation/hooks/useFullColumnComparisons';
import {
  checkRunTarget,
  runProcessingMode,
  type RunTargetWording,
  runTargetWording,
} from './runTargetCheck';
import type { AnnotationProcessingMode } from './annotationTabSettings';
import { type AnalysisRequestOfKind, useAnalysisFeature } from '../common/hooks/useAnalysisFeature';
import { useNodeColorControls } from '../common/hooks/useNodeColorControls';
import { usePersistNodeDocumentColumn } from '../common/hooks/usePersistNodeDocumentColumn';
import { hasParameterDiff } from '../common/parameterComparison';
import { getRerunActionState } from '../common/rerunActionState';
import { GREY } from '../common/vizPalette';
import { canAnnotate, canListModels, resolveAnnotationProviderConfiguration } from './aiProviders';
import { AiExplanationSetting } from './components/AiExplanation';
import { AnnotationAiPreviewPanel } from './components/AnnotationAiPreviewPanel';
import { AdvancedSwitch } from '../common/toolMode/AdvancedSwitch';
import { ToolModeContext } from '../common/toolMode/ToolModeContext';
import { useToolMode } from '../common/toolMode/useToolMode';
import {
  annotationRunUsedAdvanced,
  basicAnnotationSettings,
  type AnnotationAdvancedSettings,
} from './annotationAdvanced';
import { AnnotationAiSettings } from './components/AnnotationAiSettings';
import { AnnotationClassDescriptionsEditor } from './components/AnnotationClassDescriptionsEditor';
import {
  CODE_DESIGNER_SETTINGS_KEY,
  type CodeDesignerSettings,
  parseCodeDesignerSettings,
} from './codebookDesigner';
import { checkCodebook, codeKey } from './codebookChecks';
import { AnnotationExampleSamplingControls } from './components/AnnotationExampleSamplingControls';
import { AnnotationInferenceSettings } from './components/AnnotationInferenceSettings';
import {
  AnnotationPromptInput,
  DEFAULT_ANNOTATION_PROMPT,
} from './components/AnnotationPromptInput';
import { AnnotationResultsPanel } from './components/AnnotationResultsPanel';
import { CreateColumnDialog } from './components/CreateColumnDialog';
import { useAnnotationAiPreview } from './hooks/useAnnotationAiPreview';
import { useAnnotationClassDescriptions } from './hooks/useAnnotationClassDescriptions';
import { useAnnotationTabSettings } from './hooks/useAnnotationTabSettings';
import { defaultAnnotationConcurrency } from './annotationTabSettings';
import {
  annotationNoteColumn,
  clearedNotesMessage,
  parseAiExplanationChoice,
} from './aiExplanations';
import {
  capServerAiConcurrency,
  serverAiConcurrencyLimit,
  serverAiDefaultModels,
  useServerAiProviders,
} from '@/features/server-ai-providers/serverAiProviders';
import { useAuth } from '@/features/auth/hooks/useAuth';
import { useAiDefaultModels } from '@/features/preferences/useAiDefaultModels';
import {
  lastAiProviderKey,
  projectAiModelsKey,
  useAnalysisTabsPresentationStore,
} from '@/features/views/common/tabs/analysisTabsPresentationStore';
import { isLabelColumnField } from './labelColumns';
import { layerProviderModels } from './providerModels';
import { tooLongRowsNote } from './tooLongRowsNote';
import { toastError } from '@/lib/toastError';
import { ErrorNotice } from '@/components/errors/ErrorNotice';

const SOURCE_NODE_CONSTRAINTS: NodeInputConstraints = {
  fieldPredicate: isArrowStringField,
  maxNodes: 1,
};
const CLASS_DESCRIPTION_NODE_CONSTRAINTS: NodeInputConstraints = {
  fieldPredicate: isArrowStringField,
  maxNodes: 1,
};
const CLASS_DESCRIPTION_SELECTOR_ID = 'classDescriptions';
// Optional example selector used only in AI mode: one string node whose text +
// annotation columns can later seed few-shot examples for AI annotation.
const EXAMPLE_NODE_SELECTOR_ID = 'exampleNodes';
const EXAMPLE_NODE_CONSTRAINTS: NodeInputConstraints = {
  fieldPredicate: isArrowStringField,
  maxNodes: 1,
};
const CREATE_ANNOTATION_COLUMN_ACTION = '__create_annotation_column__';
const DEFAULT_ANNOTATION_COLUMN_NAME = 'annotation';

/**
 * Runs this browser session has seen queued or running. Kept outside the
 * component so the notice about a finished Run still shows after the person
 * looked at another Tab meanwhile, and does not show again for an old Run.
 */
const runsSeenUnfinished = new Set<string>();

/**
 * What the open Manual table shows. Start opens it with the current setup;
 * while it is open it follows every complete setup (issue 498), and keeps the
 * last complete one while a choice is half made, so the table never closes or
 * empties under the person.
 */
interface ManualReview {
  setup: {
    nodeId: string;
    sourceColumns: string[];
    sourceColor: string;
    rowCount: number;
    textColumn: string;
    annotationColumn: string;
    correctionColumn: string | null;
  };
  codebook: {
    classNodeId: string | null;
    classColumn: string | null;
    descriptionColumn: string | null;
  };
}

type CreateColumnDialogState =
  | { kind: 'annotation'; nodeId: string; columns: string[] }
  | {
      kind: 'correction';
      nodeId: string;
      annotationColumn: string;
      columns: string[];
    };

/**
 * Preview and Review keep the codes the AI was given, since its labels were
 * chosen from them; this says so when the codebook has changed since (issue 498).
 */
function CodebookChangedNotice({ codes, since }: { codes: readonly string[]; since: string }) {
  return (
    <p role="status" className="mt-5 text-body text-description">
      {`The codebook has changed since this ${since}. The table still uses the codes the AI was given (${codes.join(', ')}). Preview or Run again to use the new codes.`}
    </p>
  );
}

interface ColumnPickerProps {
  label: string;
  value: string;
  /** `field` gives a column its type symbol; actions such as "Start new annotation" have none. */
  options: { value: string; label: string; field?: ArrowField }[];
  placeholder: string;
  onValueChange: (value: string) => void;
  /** Locks the picker while an annotation run is active. */
  disabled?: boolean;
}

const resolveDescriptionColumn = (columns: string[], classColumn: string): string =>
  columns.find((column) => column === 'description') ??
  columns.find((column) => column !== classColumn) ??
  columns[0] ??
  '';

const derivedDataBlockName = (sourceName: string, suffix: string): string =>
  `${sourceName.trim() || 'data_block'}_${suffix}`.slice(0, 500);

/**
 * Small select used for Annotation-specific companion columns next to the
 * shared NodeInputsPanel column picker.
 *
 * Used by: AnnotationFeature's source and Codebook selectors because
 * each selected node needs one extra column choice while the primary column
 * remains owned by NodeInputsPanel.
 */
function AnnotationColumnPicker({
  label,
  value,
  options,
  placeholder,
  onValueChange,
  disabled = false,
}: ColumnPickerProps) {
  return (
    <div className="space-y-1">
      <Label className="block text-label-secondary font-medium text-description">{label}</Label>
      <Select value={value} onValueChange={onValueChange} disabled={disabled}>
        <SelectTrigger aria-label={label} className="w-full text-body">
          <SelectValue placeholder={placeholder} />
        </SelectTrigger>
        <SelectContent>
          <SelectGroup>
            {options.map((option) => (
              <SelectItem key={option.value} value={option.value} textValue={option.label}>
                <ColumnTypeLabel field={option.field}>{option.label}</ColumnTypeLabel>
              </SelectItem>
            ))}
          </SelectGroup>
        </SelectContent>
      </Select>
    </div>
  );
}

/**
 * Annotation setup panel. This redesign slice exposes source node/column
 * selection plus a Codebook setup card with an inline editable table.
 *
 * Rendered by: the viewComponents tabbed loader through AnalysisTabsHost so
 * Annotation shares the same workflow shell as other analysis-style views.
 *
 * Flow: bind both selectors to named input sets on the active tab, render
 * Annotation-specific companion column pickers, create/select a backend
 * Codebook Data Block when requested, and load/save editable code rows.
 */
function AnnotationFeature({ host }: AnalysisTabFeatureProps) {
  const { reachContextualHint } = useGuidance();
  const {
    latestPreview,
    latestRunAll,
    activeAnalysis,
    analyses,
    refreshAnalyses,
    inputSets: tabInputSets,
    setInputSet: onTabInputSetChange,
    settings: tabSettings,
    setSetting: onTabSettingChange,
  } = host;
  const tabTaskId = latestPreview?.id ?? null;
  const [descriptionColumns, setDescriptionColumns] = useState<Record<string, string>>({});
  const [createColumnDialog, setCreateColumnDialog] = useState<CreateColumnDialogState | null>(
    null,
  );
  const [newColumnName, setNewColumnName] = useState('');
  const [createColumnError, setCreateColumnError] = useState<string | null>(null);
  const [manualReview, setManualReview] = useState<ManualReview | null>(null);
  // The confirmation before a Run writes into a column that holds values (issue 499).
  const [runConfirm, setRunConfirm] = useState<{
    dialog: NonNullable<RunTargetWording['dialog']>;
    processingMode: AnnotationProcessingMode;
  } | null>(null);
  const [isCreatingColumn, setIsCreatingColumn] = useState(false);
  const [isStartingManualReview, setIsStartingManualReview] = useState(false);
  const [isCreatingClassTable, setIsCreatingClassTable] = useState(false);
  // Tab-persisted AI settings live in their own hook so this feature body can
  // focus on selector, run, and results orchestration. API keys stay behind the
  // credential facade, never in tab settings.
  const {
    annotationMode,
    setAnnotationMode,
    aiProviderModels,
    persistAiProviderModels,
    aiProviderConfigurationId,
    aiProviderType,
    aiModel,
    setAiModel,
    selectAiProvider,
    clearAiProvider,
    aiPrompt,
    setAiPrompt,
    commitAiPrompt,
    aiTemperature,
    commitAiTemperature,
    aiMaxRetriesPerBatch,
    commitAiMaxRetriesPerBatch,
    aiMaxExamplesPerClass,
    commitAiMaxExamplesPerClass,
    aiExampleSamplingMethod,
    setAiExampleSamplingMethod,
    aiExampleRandomSeed,
    commitAiExampleRandomSeed,
    aiBatchSize,
    commitAiBatchSize,
    aiProcessingMode,
    setAiProcessingMode,
    aiMaxConcurrency: aiMaxConcurrencySetting,
    commitAiMaxConcurrency,
    aiReasoningEnabled,
    setAiReasoningEnabled,
    aiReasoningEffort,
    setAiReasoningEffort,
    aiNotes,
    setAiNotes,
    annotationExplanationsShown,
    setExplanationsShown,
    annotationTargets,
    setAnnotationTarget,
    annotationComparisonColumns,
    setAnnotationComparisonColumns,
    annotationReliabilityMetrics,
    setAnnotationReliabilityMetric,
    annotationMetadataColumns,
    setAnnotationMetadataColumns,
  } = useAnnotationTabSettings({
    tabSettings,
    onTabSettingChange,
    excludedRoleColumns: host.correctionColumns,
  });
  // The example, prompt, inference and Run settings are advanced: in Basic
  // they are hidden and Preview and Run send their defaults.
  const toolMode = useToolMode({
    host,
    viewId: 'annotation',
    lastRunUsedAdvanced: annotationRunUsedAdvanced(
      latestPreview?.request.kind === 'annotation' ? latestPreview.request : null,
      latestRunAll?.request.kind === 'annotation_run_all' ? latestRunAll.request : null,
    ),
  });
  const setAdvanced = (advanced: boolean) => {
    toolMode.setAdvanced(advanced);
    if (advanced && annotationMode === 'ai') {
      reachContextualHint(CONTEXTUAL_HINT_IDS.annotation.aiAdvanced);
    }
  };
  const providerCredentials = useProviderCredentials();
  const selectedAiProvider =
    providerCredentials.annotationProviders.find(
      (configuration) => configuration.id === aiProviderConfigurationId,
    ) ?? null;

  // The model each provider starts with: the server's default, the person's
  // default (Settings, Servers), the last one used in this Project, then this
  // tab's own choice. The server's providers also limit requests per person.
  const { currentWorkspaceId, nodes } = useWorkspaceData();
  const serverAiProviders = useServerAiProviders();
  const personAiDefaultModels = useAiDefaultModels();
  const userId = useAuth().user?.id ?? null;
  const projectAiModels = useAnalysisTabsPresentationStore(
    (state) => state.projectAiModels[projectAiModelsKey(userId, currentWorkspaceId)],
  );
  const rememberProjectAiModel = useAnalysisTabsPresentationStore(
    (state) => state.rememberProjectAiModel,
  );
  // The provider a new tab starts with: the one last chosen or run in this
  // Project, or else in any Project on this device.
  const projectAiProvider = useAnalysisTabsPresentationStore(
    (state) => state.projectAiProviders[projectAiModelsKey(userId, currentWorkspaceId)],
  );
  const lastAiProvider = useAnalysisTabsPresentationStore(
    (state) => state.lastAiProviders[lastAiProviderKey(userId)],
  );
  const rememberAiProvider = useAnalysisTabsPresentationStore((state) => state.rememberAiProvider);
  const providerModels = useMemo(
    () =>
      layerProviderModels(
        serverAiDefaultModels(serverAiProviders),
        personAiDefaultModels,
        projectAiModels,
        aiProviderModels,
      ),
    [aiProviderModels, personAiDefaultModels, projectAiModels, serverAiProviders],
  );

  useEffect(() => {
    if (selectedAiProvider) return;
    // Wait for the whole provider list, so a saved selection is kept and a
    // new tab can start with the provider last used, and for the person's
    // default models.
    if (
      serverAiProviders === undefined ||
      personAiDefaultModels === undefined ||
      providerCredentials.isLoading
    ) {
      return;
    }
    const fallback = resolveAnnotationProviderConfiguration(
      providerCredentials.annotationProviders,
      aiProviderConfigurationId,
      aiProviderType,
      [projectAiProvider, lastAiProvider],
    );
    if (fallback) {
      selectAiProvider(fallback.id, fallback.provider, providerModels[fallback.id] ?? '');
    } else if (aiProviderConfigurationId) {
      clearAiProvider();
    }
  }, [
    aiProviderConfigurationId,
    aiProviderType,
    clearAiProvider,
    lastAiProvider,
    projectAiProvider,
    providerCredentials.annotationProviders,
    providerCredentials.isLoading,
    personAiDefaultModels,
    providerModels,
    selectAiProvider,
    selectedAiProvider,
    serverAiProviders,
  ]);
  // Annotation-column choice per example node (plain columns only — no "Start
  // new annotation" option, since examples reference existing labels).
  const [exampleAnnotationColumns, setExampleAnnotationColumns] = useState<Record<string, string>>(
    {},
  );
  // Column order dragged by table headers, shared by the tab's tables (issue 373).
  const annotationColumnLayout = tabColumnLayout(
    host.settings,
    host.setSetting,
    'annotation.columns',
  );
  const {
    addCategoryColumn,
    createSqlDataBlock,
    setNodeColor: persistNodeColor,
  } = useWorkspaceActions();
  const persistDocumentColumn = usePersistNodeDocumentColumn({
    workspaceId: currentWorkspaceId,
  });

  const sourceNodeInputs = useTabNodeInputs({
    selectorId: DEFAULT_TAB_INPUT_SET_ID,
    tabInputSets,
    onTabInputSetChange,
    constraints: SOURCE_NODE_CONSTRAINTS,
    deferNodeInputPlacement: true,
  });
  const handleSourceTextColumnChange = (nodeId: string, column: string) => {
    sourceNodeInputs.setColumn(nodeId, column);
    void persistDocumentColumn(nodeId, column);
  };
  const annotationRunAll =
    latestRunAll?.request.kind === 'annotation_run_all' ? latestRunAll : null;
  const annotationRunAllSource =
    annotationRunAll?.request.kind === 'annotation_run_all'
      ? annotationRunAll.request.source
      : null;
  const classNodeInputs = useTabNodeInputs({
    selectorId: CLASS_DESCRIPTION_SELECTOR_ID,
    tabInputSets,
    onTabInputSetChange,
    constraints: CLASS_DESCRIPTION_NODE_CONSTRAINTS,
    deferNodeInputPlacement: true,
  });
  // Optional few-shot example node, surfaced only in AI mode. Persists in its own
  // input set so it round-trips with the rest of the tab state.
  const exampleNodeInputs = useTabNodeInputs({
    selectorId: EXAMPLE_NODE_SELECTOR_ID,
    tabInputSets,
    onTabInputSetChange,
    constraints: EXAMPLE_NODE_CONSTRAINTS,
    deferNodeInputPlacement: true,
  });
  const exampleDraftNode = exampleNodeInputs.resolvedNodes[0] ?? null;
  const exampleDraftComplete = Boolean(
    exampleDraftNode && exampleAnnotationColumns[exampleDraftNode.id],
  );
  const draftAdvancedSettings: AnnotationAdvancedSettings = {
    useExamples: exampleDraftComplete,
    aiPrompt,
    aiTemperature,
    aiMaxRetriesPerBatch,
    aiMaxExamplesPerClass,
    aiExampleSamplingMethod,
    aiExampleRandomSeed,
    aiBatchSize,
    aiProcessingMode,
    aiMaxConcurrency: aiMaxConcurrencySetting,
    aiReasoningEnabled,
    aiReasoningEffort,
  };
  // What Preview and Run send. The controls keep showing the draft, which is
  // the same while Advanced is on and hidden while it is off.
  const sent = toolMode.advanced ? draftAdvancedSettings : basicAnnotationSettings(aiProviderType);
  const aiMaxConcurrency = capServerAiConcurrency(
    serverAiProviders,
    aiProviderConfigurationId,
    sent.aiMaxConcurrency,
  );
  const draftAiMaxConcurrency = capServerAiConcurrency(
    serverAiProviders,
    aiProviderConfigurationId,
    aiMaxConcurrencySetting,
  );
  const handleExampleTextColumnChange = (nodeId: string, column: string) => {
    exampleNodeInputs.setColumn(nodeId, column);
    void persistDocumentColumn(nodeId, column);
  };

  const renderAnnotationColumnPicker = ({ nodeId, node }: NodeInputColumnAddonArgs) => {
    const value = annotationTargets[nodeId] ?? '';
    const nodeColumns = sourceNodeInputs.getColumnInfos(node);
    // Codes go to a text or category column (issue 574).
    const labelColumns = nodeColumns.filter((column) => isLabelColumnField(column.field));
    const selectedColumnOption =
      value && !labelColumns.some((column) => column.name === value)
        ? [{ value, label: value }]
        : [];
    return (
      <AnnotationColumnPicker
        label="Annotation column"
        value={value}
        placeholder="Select annotation column"
        disabled={controlsLocked}
        options={[
          {
            value: CREATE_ANNOTATION_COLUMN_ACTION,
            label: 'Start new annotation',
          },
          ...selectedColumnOption,
          ...labelColumns.map((column) => ({
            value: column.name,
            label: column.name,
            field: column.field,
          })),
        ]}
        onValueChange={(next) => {
          if (next === CREATE_ANNOTATION_COLUMN_ACTION) {
            setNewColumnName('');
            setCreateColumnError(null);
            setCreateColumnDialog({
              kind: 'annotation',
              nodeId,
              columns: nodeColumns.map((column) => column.name),
            });
            return;
          }
          setAnnotationTarget(nodeId, next);
        }}
      />
    );
  };

  const renderDescriptionColumnPicker = ({
    nodeId,
    columns,
    column,
    columnFields,
  }: NodeInputColumnAddonArgs) => {
    const fallback = resolveDescriptionColumn(columns, column);
    const value = descriptionColumns[nodeId] ?? fallback;
    return (
      <AnnotationColumnPicker
        label="Description column"
        value={value}
        placeholder="Select description column"
        disabled={controlsLocked}
        options={columns.map((column) => ({
          value: column,
          label: column,
          field: columnFields.get(column),
        }))}
        onValueChange={(next) => {
          setDescriptionColumns((current) => ({ ...current, [nodeId]: next }));
        }}
      />
    );
  };

  // Annotation-column picker for the AI example selector. Mirrors the source
  // selector's addon but offers only existing columns (no "Start new
  // annotation"), since examples point at columns that already hold labels.
  const renderExampleAnnotationColumnPicker = ({ nodeId, node }: NodeInputColumnAddonArgs) => {
    const value = exampleAnnotationColumns[nodeId] ?? '';
    const labelColumns = exampleNodeInputs
      .getColumnInfos(node)
      .filter((column) => isLabelColumnField(column.field));
    return (
      <AnnotationColumnPicker
        label="Annotation column"
        value={value}
        placeholder="Select annotation column"
        disabled={controlsLocked}
        options={labelColumns.map((column) => ({
          value: column.name,
          label: column.name,
          field: column.field,
        }))}
        onValueChange={(next) => {
          setExampleAnnotationColumns((current) => ({
            ...current,
            [nodeId]: next,
          }));
        }}
      />
    );
  };

  const classDescriptionNode = classNodeInputs.resolvedNodes[0] ?? null;
  const classDescriptionClassColumn =
    classDescriptionNode?.column ?? classNodeInputs.inputs[0]?.column ?? null;
  const classDescriptionColumns =
    classDescriptionNode?.columnOptions.map((option) => option.name) ?? [];
  const classDescriptionDescriptionColumn =
    classDescriptionNode && classDescriptionClassColumn
      ? (descriptionColumns[classDescriptionNode.id] ??
        resolveDescriptionColumn(classDescriptionColumns, classDescriptionClassColumn))
      : null;
  // Reuse the editor's Codebook query for AI Preview gating. The hook
  // owns the disabled key/fetcher/normalization, so this parent only decides
  // whether there is at least one non-empty class name to predict into.
  const classDescriptions = useAnnotationClassDescriptions({
    workspaceId: currentWorkspaceId ?? null,
    nodeId: classDescriptionNode?.id ?? null,
    classColumn: classDescriptionClassColumn,
    descriptionColumn: classDescriptionDescriptionColumn,
  });
  // Count only non-empty class names: an empty class node (or one whose rows are all
  // blank) offers nothing to classify into, so Preview must stay disabled until at
  // least one real class exists.
  const aiClassCount = classDescriptions.rows.filter((row) => row.class.trim().length > 0).length;
  // Source node drives manual and AI annotation through one selected, existing
  // annotation column. Creating a column is a separate immediate Data Block edit.
  const sourceNode = sourceNodeInputs.resolvedNodes[0] ?? null;
  // The AI Code Designer's brief and settings, kept with the tab on this
  // device and never sent with annotation (Chao, 15 Nov 2026).
  const codeDesignerSettings = parseCodeDesignerSettings(host.settings[CODE_DESIGNER_SETTINGS_KEY]);
  const updateCodeDesignerSettings = (patch: Partial<CodeDesignerSettings>) => {
    host.setSetting(
      CODE_DESIGNER_SETTINGS_KEY,
      JSON.stringify({
        ...parseCodeDesignerSettings(host.settings[CODE_DESIGNER_SETTINGS_KEY]),
        ...patch,
      }),
    );
  };
  // Every column of the source Data Block; codes go to its text and category columns.
  const sourceColumnInfos = sourceNode ? sourceNodeInputs.getColumnInfos(sourceNode.node) : [];
  const sourceColumns = sourceColumnInfos.map((column) => column.name);
  const sourceLabelColumns = sourceColumnInfos
    .filter((column) => isLabelColumnField(column.field))
    .map((column) => column.name);
  const { defaultPalette, nodeColors, setNodeColor, ensureNodeColors } = useNodeColorControls({
    nodeIds: sourceNode ? [sourceNode.id] : [],
    nodes: sourceNode ? [sourceNode.node] : [],
    persistNodeColor,
  });
  const sourceColor = sourceNode ? nodeColors[sourceNode.id] : undefined;
  const resolvedAnnotationColumn = sourceNode ? (annotationTargets[sourceNode.id] ?? '') : '';
  const selectedAnnotationColumnExists =
    resolvedAnnotationColumn.length > 0 && sourceLabelColumns.includes(resolvedAnnotationColumn);
  const storedAiCorrectionColumn = sourceNode ? (host.correctionColumns[sourceNode.id] ?? '') : '';
  const aiCorrectionColumn =
    storedAiCorrectionColumn &&
    sourceLabelColumns.includes(storedAiCorrectionColumn) &&
    storedAiCorrectionColumn !== sourceNode?.column &&
    storedAiCorrectionColumn !== resolvedAnnotationColumn &&
    // Never the column the AI explanations of this annotation column go in.
    storedAiCorrectionColumn !== annotationNoteColumn(resolvedAnnotationColumn)
      ? storedAiCorrectionColumn
      : null;
  // The open Manual table follows the setup and the codebook (issue 498). A
  // half-made choice (no annotation column yet, a codebook still loading or
  // without its columns) keeps what the table showed until it is complete.
  const liveManualSetup: ManualReview['setup'] | null =
    sourceNode && selectedAnnotationColumnExists
      ? {
          nodeId: sourceNode.id,
          sourceColumns,
          sourceColor: sourceColor ?? GREY,
          rowCount: sourceNode.node.shape?.[0] ?? 0,
          textColumn: sourceNode.column,
          annotationColumn: resolvedAnnotationColumn,
          correctionColumn: aiCorrectionColumn,
        }
      : null;
  const liveManualCodebook: ManualReview['codebook'] | null =
    classDescriptionNode && classDescriptionClassColumn && classDescriptionDescriptionColumn
      ? {
          classNodeId: classDescriptionNode.id,
          classColumn: classDescriptionClassColumn,
          descriptionColumn: classDescriptionDescriptionColumn,
        }
      : classNodeInputs.inputs.length === 0
        ? { classNodeId: null, classColumn: null, descriptionColumn: null }
        : null;
  const shownManualReview: ManualReview | null = manualReview
    ? {
        setup: liveManualSetup ?? manualReview.setup,
        codebook: liveManualCodebook ?? manualReview.codebook,
      }
    : null;
  if (
    manualReview &&
    shownManualReview &&
    JSON.stringify(shownManualReview) !== JSON.stringify(manualReview)
  ) {
    setManualReview(shownManualReview);
  }
  const defaultColumnName =
    createColumnDialog?.kind === 'correction'
      ? `${createColumnDialog.annotationColumn}.correction`
      : DEFAULT_ANNOTATION_COLUMN_NAME;

  // AI-mode preview wiring. Resolve the selected named provider configuration
  // and prompt (user text or the grayed default). The
  // Preview button is gated on having a runnable provider/model/key plus a class
  // node with both columns chosen AND at least one class row — the backend needs a
  // non-empty class list to classify into, so previewing an empty class node would
  // only ever return blanks.
  const resolvedSystemPrompt = sent.aiPrompt.trim() || DEFAULT_ANNOTATION_PROMPT;
  const hasClassNodeForAi = Boolean(
    classDescriptionNode && classDescriptionClassColumn && classDescriptionDescriptionColumn,
  );
  const canPreviewAi =
    Boolean(sourceNode) &&
    selectedAnnotationColumnExists &&
    hasClassNodeForAi &&
    aiClassCount > 0 &&
    canAnnotate(selectedAiProvider, aiModel);

  // Creating an annotation or correction column is the same identity-preserving
  // Data Block edit, an empty category column (issue 574); only the selected
  // role differs after creation.
  const handleCreateColumn = async () => {
    if (!createColumnDialog || !currentWorkspaceId) return;
    const columnName = newColumnName.trim() || defaultColumnName;
    const dialogNode = sourceNodeInputs.resolvedNodes.find(
      (node) => node.id === createColumnDialog.nodeId,
    );
    const currentColumns = dialogNode
      ? sourceNodeInputs.getColumnInfos(dialogNode.node).map((column) => column.name)
      : createColumnDialog.columns;
    if (currentColumns.includes(columnName)) {
      setCreateColumnError(`A column named "${columnName}" already exists.`);
      return;
    }
    setCreateColumnError(null);
    setIsCreatingColumn(true);
    try {
      await addCategoryColumn(createColumnDialog.nodeId, columnName);
      if (createColumnDialog.kind === 'annotation') {
        setAnnotationTarget(createColumnDialog.nodeId, columnName);
      } else {
        await host.setCorrectionColumn(createColumnDialog.nodeId, columnName);
      }
      setCreateColumnDialog(null);
      setNewColumnName('');
    } catch (error) {
      const role = createColumnDialog.kind;
      console.warn(`[annotation] Couldn't create ${role} column:`, error);
      toastError(error, `Couldn't create the ${role} column.`);
    } finally {
      setIsCreatingColumn(false);
    }
  };

  const setLiveCorrectionColumn = (nodeId: string, column: string | null) => {
    void host.setCorrectionColumn(nodeId, column).catch((error: unknown) => {
      toastError(error, "Couldn't save the correction column.");
    });
  };

  const openCorrectionColumnDialog = (
    nodeId: string,
    annotationColumn: string,
    columns: string[],
  ) => {
    setNewColumnName('');
    setCreateColumnError(null);
    setCreateColumnDialog({
      kind: 'correction',
      nodeId,
      annotationColumn,
      columns,
    });
  };

  const [exampleFresh, setExampleFresh] = useState(false);
  const [exampleScrollRequest, setExampleScrollRequest] = useState(0);
  const exampleSectionRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (exampleScrollRequest === 0) return;
    // Two frames: Advanced and the restored parameters render first.
    let second = 0;
    const first = requestAnimationFrame(() => {
      second = requestAnimationFrame(() => {
        const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
        exampleSectionRef.current?.scrollIntoView({
          block: 'center',
          behavior: reduceMotion ? 'auto' : 'smooth',
        });
      });
    });
    return () => {
      cancelAnimationFrame(first);
      cancelAnimationFrame(second);
    };
  }, [exampleScrollRequest]);

  const handleUseCorrectionColumnAsExample = (
    nodeId: string,
    textColumn: string,
    correctionColumn: string | null,
  ) => {
    if (!correctionColumn) return;
    setAdvanced(true);
    // Show what changed (Chao, 17 Nov 2026), as for a new upload: the
    // parameters come back if results are maximised, the Example Data Block
    // scrolls into view and pulses until it is clicked.
    if (useLayoutFocusStore.getState().maximised === 'analysis') {
      useLayoutFocusStore.getState().restore();
    }
    setExampleFresh(true);
    setExampleScrollRequest((current) => current + 1);
    onTabInputSetChange(
      EXAMPLE_NODE_SELECTOR_ID,
      nodeInputsFromSelections([{ nodeId, column: textColumn }]),
    );
    setExampleAnnotationColumns((current) => ({
      ...current,
      [nodeId]: correctionColumn,
    }));
  };

  const handleCreateClassTable = async () => {
    if (!sourceNode || !currentWorkspaceId) return;
    setIsCreatingClassTable(true);
    try {
      const sourceColumn = sqlIdentifier(sourceNode.column);
      const created = await createSqlDataBlock(
        [sourceNode.id],
        `SELECT CAST(${sourceColumn} AS VARCHAR) AS ${sqlIdentifier('class')}, CAST(${sourceColumn} AS VARCHAR) AS ${sqlIdentifier('description')} FROM ${sqlTable(sourceNode.id)} LIMIT 0`,
        derivedDataBlockName(sourceNode.name, 'codebook'),
      );
      onTabInputSetChange(
        CLASS_DESCRIPTION_SELECTOR_ID,
        nodeInputsFromSelections([{ nodeId: created.id, column: 'class' }]),
      );
      setDescriptionColumns((current) => ({
        ...current,
        [created.id]: 'description',
      }));
      toast.success('Created an empty Codebook Data Block.');
    } catch (error) {
      toastError(error, "Couldn't create the Codebook Data Block.");
    } finally {
      setIsCreatingClassTable(false);
    }
  };

  // Rows repeating a code with the same description add nothing; a code with
  // different descriptions holds AI runs until the person picks one (issue 389).
  const codebookCheck = checkCodebook(classDescriptions.rows);
  const conflictingCode = codebookCheck.codesWithSeveralDescriptions[0];
  const codebookBlockReason = conflictingCode
    ? `“${conflictingCode.name}” has different descriptions in the Codebook. Choose one with Edit.`
    : null;
  const aiClasses = classDescriptions.rows.reduce<{ name: string; description: string }[]>(
    (rows, row) => {
      const name = row.class.trim();
      if (!name || rows.some((item) => codeKey(item.name) === codeKey(name))) return rows;
      rows.push({ name, description: row.description });
      return rows;
    },
    [],
  );
  // The codebook as it is now, for a Preview or Run made with it: Compare to
  // follows its Ordered scale setting (Chao, 16 Nov 2026).
  const codebookFor = (classNodeId: string) =>
    classDescriptionNode?.id === classNodeId && classDescriptions.query.isSuccess
      ? {
          classes: aiClasses.map((item) => item.name),
          scale: classDescriptions.scale,
          outsideScale: classDescriptions.outsideScale,
        }
      : null;
  // The live codes, to tell when a Preview or Run used other codes.
  const liveCodes = classDescriptions.query.isSuccess ? aiClasses.map((item) => item.name) : null;
  const codesChangedFrom = (classes: readonly { name: string }[]) =>
    liveCodes !== null &&
    JSON.stringify(liveCodes) !== JSON.stringify(classes.map((item) => item.name));
  const normalizedReasoningEffort: 'low' | 'medium' | 'high' =
    sent.aiReasoningEffort === 'low' || sent.aiReasoningEffort === 'high'
      ? sent.aiReasoningEffort
      : 'medium';
  const exampleNode = exampleNodeInputs.resolvedNodes[0] ?? null;
  const exampleAnnotationColumn = exampleNode
    ? (exampleAnnotationColumns[exampleNode.id] ?? '')
    : '';
  // Examples are advanced: Basic sends none, whatever is chosen.
  const hasCompleteExample = sent.useExamples && Boolean(exampleNode && exampleAnnotationColumn);
  // Preview creation captures every selector and setting in one immutable root
  // Analysis. Run All later executes only from that snapshot.
  const currentAiRequest: AnalysisRequestOfKind<'annotation'> | null =
    sourceNode &&
    currentWorkspaceId &&
    selectedAiProvider &&
    selectedAnnotationColumnExists &&
    classDescriptionNode &&
    classDescriptionClassColumn &&
    classDescriptionDescriptionColumn &&
    canPreviewAi
      ? {
          kind: 'annotation',
          node_id: sourceNode.id,
          text_column: sourceNode.column,
          annotation_column: resolvedAnnotationColumn,
          correction_column: aiCorrectionColumn,
          class_node_id: classDescriptionNode.id,
          class_column: classDescriptionClassColumn,
          description_column: classDescriptionDescriptionColumn,
          ...(hasCompleteExample && exampleNode
            ? {
                example_node_id: exampleNode.id,
                example_text_column: exampleNode.column,
                example_annotation_column: exampleAnnotationColumn,
              }
            : {}),
          classes: aiClasses,
          provider_configuration_id: selectedAiProvider.id,
          provider: selectedAiProvider.provider,
          provider_base_url: selectedAiProvider.base_url,
          model: aiModel,
          instruction: resolvedSystemPrompt,
          // Sent only when set, as the stored request leaves it out when empty.
          ...(classDescriptions.taskContext.trim()
            ? { task_context: classDescriptions.taskContext.trim() }
            : {}),
          ...(classDescriptions.scale ? { scale: true } : {}),
          // Codes below the scale row, such as Not applicable, are not levels.
          ...(classDescriptions.scale && classDescriptions.outsideScale.length > 0
            ? { outside_scale: classDescriptions.outsideScale }
            : {}),
          temperature: sent.aiTemperature,
          max_retries_per_batch: sent.aiMaxRetriesPerBatch,
          max_examples_per_class: sent.aiMaxExamplesPerClass,
          example_sampling_method: sent.aiExampleSamplingMethod,
          example_random_seed: sent.aiExampleRandomSeed,
          reasoning_enabled: sent.aiReasoningEnabled,
          reasoning_effort: normalizedReasoningEffort,
          // The AI explanation choice is never an advanced setting. Sent only
          // when asked for, as the stored request leaves it out otherwise.
          ...(aiNotes !== 'none' ? { notes: aiNotes } : {}),
        }
      : null;

  const {
    request: serverAiRequest,
    result: aiResult,
    isRunning: isAiRunning,
    isSubmittingRunAll,
    isStopping: isAiStopping,
    runAnalysis,
    taskStatus: aiTaskStatus,
    banner: aiBanner,
    clearResults: clearAiResults,
    stopTask: stopAiTask,
  } = useAnalysisFeature<AnnotationResult, AnalysisRequestOfKind<'annotation'>>({
    taskType: ANALYSIS_TASK_TYPES.annotation,
    workspaceId: currentWorkspaceId,
    tabId: host.tabId,
    hydrationTaskId: tabTaskId,
    requestHydration:
      !latestPreview && annotationRunAll && annotationRunAllSource
        ? {
            analysisId: annotationRunAll.id,
            request: { ...annotationRunAllSource, kind: 'annotation' },
          }
        : null,
    controlAnalysisId: activeAnalysis?.id ?? null,
    tabAnalysisIds: analyses.map((analysis) => analysis.id),
    fetchResult: async (analysisId) => {
      if (!currentWorkspaceId) throw new Error('No Project selected');
      const result = await getAnalysisOutputResource(currentWorkspaceId, analysisId);
      if (result.kind !== 'annotation') {
        throw new Error('Annotation Analysis returned the wrong Result kind');
      }
      return result;
    },
    onRequest: (request) => {
      setAnnotationMode('ai');
      onTabInputSetChange(
        DEFAULT_TAB_INPUT_SET_ID,
        nodeInputsFromSelections([{ nodeId: request.node_id, column: request.text_column }]),
      );
      setAnnotationTarget(request.node_id, request.annotation_column);
      onTabInputSetChange(
        CLASS_DESCRIPTION_SELECTOR_ID,
        nodeInputsFromSelections([{ nodeId: request.class_node_id, column: request.class_column }]),
      );
      setDescriptionColumns((current) => ({
        ...current,
        [request.class_node_id]: request.description_column,
      }));
      if (
        request.example_node_id &&
        request.example_text_column &&
        request.example_annotation_column
      ) {
        const exampleNodeId = request.example_node_id;
        const exampleTextColumn = request.example_text_column;
        const exampleAnnotationColumn = request.example_annotation_column;
        onTabInputSetChange(
          EXAMPLE_NODE_SELECTOR_ID,
          nodeInputsFromSelections([{ nodeId: exampleNodeId, column: exampleTextColumn }]),
        );
        setExampleAnnotationColumns((current) => ({
          ...current,
          [exampleNodeId]: exampleAnnotationColumn,
        }));
      } else {
        onTabInputSetChange(EXAMPLE_NODE_SELECTOR_ID, []);
      }
      persistAiProviderModels({
        ...aiProviderModels,
        [request.provider_configuration_id]: request.model,
      });
      selectAiProvider(request.provider_configuration_id, request.provider, request.model);
      setAiPrompt(request.instruction);
      commitAiPrompt(request.instruction);
      commitAiTemperature(request.temperature ?? 0);
      commitAiMaxRetriesPerBatch(request.max_retries_per_batch ?? 2);
      commitAiMaxExamplesPerClass(request.max_examples_per_class ?? 10);
      setAiExampleSamplingMethod(request.example_sampling_method ?? 'random');
      commitAiExampleRandomSeed(request.example_random_seed ?? 0);
      if (!latestPreview && annotationRunAll?.request.kind === 'annotation_run_all') {
        commitAiBatchSize(annotationRunAll.request.batch_size ?? 20);
        if (annotationRunAll.request.max_concurrency) {
          commitAiMaxConcurrency(
            annotationRunAll.request.max_concurrency,
            annotationRunAll.request.source.provider_configuration_id,
          );
        }
        // After a run that didn't finish, the Tab's own choice of rows wins, so
        // "Only rows without an annotation" chosen to finish it survives a reload.
        if (annotationRunAll.state === 'succeeded') {
          setAiProcessingMode(annotationRunAll.request.processing_mode ?? 'reprocess_all');
        }
      }
      setAiReasoningEnabled(request.reasoning_enabled ?? false);
      setAiReasoningEffort(request.reasoning_effort ?? 'medium');
      setAiNotes(parseAiExplanationChoice(request.notes));
    },
    onCleared: refreshAnalyses,
  });
  const previewCorrectionColumn = serverAiRequest
    ? (host.correctionColumns[serverAiRequest.node_id] ?? null)
    : null;
  const reviewCorrectionColumn = annotationRunAllSource
    ? (host.correctionColumns[annotationRunAllSource.node_id] ?? null)
    : null;
  const resultSourceIds = Array.from(
    new Set(
      [serverAiRequest?.node_id, annotationRunAllSource?.node_id].filter(
        (nodeId): nodeId is string => Boolean(nodeId),
      ),
    ),
  );
  const resultSourceNodes = nodes.filter((node) => resultSourceIds.includes(node.id));
  const { columnInfoCache: resultColumnInfoCache } = useNodeColumnInfos({
    workspaceId: currentWorkspaceId,
    nodes: resultSourceNodes,
  });
  const reviewSourceNode = annotationRunAllSource
    ? (nodes.find((node) => node.id === annotationRunAllSource.node_id) ?? null)
    : null;
  const reviewSourceColumns = annotationRunAllSource
    ? (resultColumnInfoCache[annotationRunAllSource.node_id]?.map((column) => column.name) ?? [])
    : [];
  // A new Annotation submission replaces the Tab's earlier Analyses, so a
  // stopped or failed run doesn't need Clear before Preview or Run.
  const analysisActionLifecycle = getAnalysisActionLifecycle({
    isPreviewing: isAiRunning,
    isSubmittingRunAll,
    runAllState: annotationRunAll?.state ?? null,
    hasActiveAnalysis: Boolean(activeAnalysis),
  });
  const aiActionState = getRerunActionState({
    hasWorkspace: Boolean(currentWorkspaceId),
    isRunnable: Boolean(currentAiRequest),
    hasAttachedAnalysis: Boolean(tabTaskId),
    hasAnyAnalysis: analyses.length > 0,
    analysisState: aiTaskStatus.tasks[0]?.state ?? null,
    hasChanges: !serverAiRequest || hasParameterDiff(currentAiRequest, serverAiRequest),
    rerunWithoutClear: true,
    isBusy: analysisActionLifecycle.parametersLocked,
  });
  // What the annotation column already holds, against the live codes (issue
  // 499): values that are not codes mean Run overwrites the whole column.
  const runTargetFitQuery = useCodebookFit({
    workspaceId: currentWorkspaceId ?? null,
    nodeIds: sourceNode ? [sourceNode.id] : [],
    sql: sourceNode ? `SELECT * FROM ${sqlTable(sourceNode.id)}` : '',
    columns:
      annotationMode === 'ai' && sourceNode && selectedAnnotationColumnExists
        ? [resolvedAnnotationColumn]
        : [],
    classOptions: aiClasses.map((item) => item.name),
  });
  const runTargetRows = sourceNode?.node.shape?.[0] ?? 0;
  const runTarget = checkRunTarget(
    resolvedAnnotationColumn,
    runTargetFitQuery.data?.get(resolvedAnnotationColumn),
    runTargetRows,
  );
  const runTargetLine = runTargetWording(runTarget, sent.aiProcessingMode, {
    advanced: toolMode.advanced,
  });
  const currentRunAllSignature = currentAiRequest
    ? {
        source: currentAiRequest,
        batch_size: sent.aiBatchSize,
        processing_mode: runProcessingMode(runTarget, sent.aiProcessingMode),
        max_concurrency: aiMaxConcurrency,
      }
    : null;
  const serverRunAllSignature =
    annotationRunAll?.request.kind === 'annotation_run_all'
      ? {
          source: annotationRunAll.request.source,
          batch_size: annotationRunAll.request.batch_size,
          processing_mode: annotationRunAll.request.processing_mode,
          max_concurrency:
            annotationRunAll.request.max_concurrency ??
            defaultAnnotationConcurrency(annotationRunAll.request.source.provider),
        }
      : null;
  const runAllActionState = getRerunActionState({
    hasWorkspace: Boolean(currentWorkspaceId),
    isRunnable: Boolean(currentRunAllSignature),
    hasAttachedAnalysis: Boolean(annotationRunAll),
    hasAnyAnalysis: analyses.length > 0,
    analysisState: annotationRunAll?.state ?? null,
    hasChanges:
      !serverRunAllSignature || hasParameterDiff(currentRunAllSignature, serverRunAllSignature),
    rerunWithoutClear: true,
    isBusy: analysisActionLifecycle.parametersLocked,
  });
  const selectedProviderNeedsKey = Boolean(
    selectedAiProvider && !canListModels(selectedAiProvider),
  );
  const providerDisabledReason = selectedProviderNeedsKey
    ? 'Add an API key in Settings → Servers before running Annotation'
    : aiActionState.runDisabledReason;
  const controlsLocked =
    analysisActionLifecycle.parametersLocked || isCreatingColumn || isStartingManualReview;

  const runFreshAiAnalysis = async () => {
    if (!currentAiRequest || !currentWorkspaceId) return;
    // The first run with a provider sets this Project's model for it.
    rememberProjectAiModel(
      userId,
      currentWorkspaceId,
      currentAiRequest.provider_configuration_id,
      currentAiRequest.model,
    );
    rememberAiProvider(userId, currentWorkspaceId, currentAiRequest.provider_configuration_id);
    await runAnalysis<Analysis>({
      action: 'preview',
      prepare: ensureNodeColors,
      submit: async () => {
        const { data } = await submitTabAnalysisWithProviderCredential({
          workspaceId: currentWorkspaceId,
          tabId: host.tabId,
          request: currentAiRequest,
          executionScope: 'preview',
        });
        return data;
      },
      onError: (error) => {
        toastError(error, "Couldn't run Annotation Analysis.");
      },
    });
  };

  // Run checks the annotation column again first, so the confirmation
  // describes what the column holds now (issue 499).
  const requestRunAll = async () => {
    if (!sourceNode || !selectedAnnotationColumnExists) return;
    const fresh = await runTargetFitQuery.refetch();
    const check = checkRunTarget(
      resolvedAnnotationColumn,
      fresh.isSuccess ? fresh.data.get(resolvedAnnotationColumn) : undefined,
      runTargetRows,
    );
    const { dialog } = runTargetWording(check, sent.aiProcessingMode, {
      advanced: toolMode.advanced,
    });
    const processingMode = runProcessingMode(check, sent.aiProcessingMode);
    if (dialog) setRunConfirm({ dialog, processingMode });
    else await handleRunAll(processingMode);
  };

  const handleRunAll = async (processingMode: AnnotationProcessingMode) => {
    if (
      !currentWorkspaceId ||
      !sourceNode ||
      !selectedAiProvider ||
      !currentAiRequest ||
      Boolean(activeAnalysis) ||
      analysisActionLifecycle.isRunningAll
    ) {
      return;
    }
    rememberAiProvider(userId, currentWorkspaceId, selectedAiProvider.id);
    await runAnalysis<Analysis>({
      action: 'run_all',
      prepare: ensureNodeColors,
      submit: async () => {
        const { data } = await submitAnnotationRunAllWithProviderCredential({
          workspaceId: currentWorkspaceId,
          tabId: host.tabId,
          providerConfigurationId: selectedAiProvider.id,
          source: currentAiRequest,
          batchSize: sent.aiBatchSize,
          processingMode,
          maxConcurrency: aiMaxConcurrency,
        });
        return data;
      },
      onSuccess: () => {
        toast.success('Annotation Run started.');
      },
      onError: (error) => {
        toastError(error, "Couldn't start the Annotation Run.");
      },
    });
  };

  const handleManualReviewToggle = async () => {
    if (manualReview) {
      setManualReview(null);
      return;
    }
    if (!liveManualSetup) return;
    setIsStartingManualReview(true);
    try {
      await ensureNodeColors();
      setManualReview({
        setup: liveManualSetup,
        codebook: liveManualCodebook ?? {
          classNodeId: null,
          classColumn: null,
          descriptionColumn: null,
        },
      });
    } catch (error) {
      toastError(error, "Couldn't save the Data Block colour.");
    } finally {
      setIsStartingManualReview(false);
    }
  };

  // Prediction pages are always recomputed from the durable Preview snapshot.
  const aiPreview = useAnnotationAiPreview({
    workspaceId: currentWorkspaceId ?? null,
    analysisId: aiResult ? tabTaskId : null,
    providerConfigurationId: serverAiRequest?.provider_configuration_id ?? null,
    nodeId: serverAiRequest?.node_id ?? '',
    textColumn: serverAiRequest?.text_column ?? '',
    annotationColumn: serverAiRequest?.annotation_column ?? '',
    notes: parseAiExplanationChoice(serverAiRequest?.notes) !== 'none',
    enabled: Boolean(aiResult),
  });
  const annotationRunAllResult = useQuery<AnnotationRunAllResult | null>({
    queryKey:
      currentWorkspaceId && annotationRunAll
        ? queryKeys.analysisResult(currentWorkspaceId, annotationRunAll.id)
        : ['inactive', 'annotation-run-all-result'],
    enabled: Boolean(currentWorkspaceId && annotationRunAll?.state === 'succeeded'),
    queryFn: async () => {
      if (!currentWorkspaceId || !annotationRunAll) return null;
      const result = await getAnalysisOutputResource(currentWorkspaceId, annotationRunAll.id);
      if (result.kind !== 'annotation_run_all') {
        throw new Error('Annotation Run returned the wrong Result kind');
      }
      return result;
    },
  });

  // A Run that asked for no explanations empties those of the rows it
  // annotates again. Say so once, when a Run seen unfinished here finishes
  // (issue 430).
  const runAllId = annotationRunAll?.id ?? null;
  const runAllUnfinished =
    annotationRunAll?.state === 'queued' || annotationRunAll?.state === 'running';
  const clearedNoteCount = annotationRunAllResult.data?.cleared_note_count ?? 0;
  const clearedNoteColumn = annotationRunAllResult.data?.note_column ?? null;
  useEffect(() => {
    if (!runAllId) return;
    if (runAllUnfinished) {
      runsSeenUnfinished.add(runAllId);
      return;
    }
    if (clearedNoteCount <= 0 || !clearedNoteColumn || !runsSeenUnfinished.has(runAllId)) return;
    runsSeenUnfinished.delete(runAllId);
    const { title, description } = clearedNotesMessage(clearedNoteColumn, clearedNoteCount);
    toast.warning(title, { description, duration: 20_000 });
  }, [runAllId, runAllUnfinished, clearedNoteCount, clearedNoteColumn]);

  // Whether the tables show every AI explanation under its text; one choice
  // for the tab's Manual, Preview and Review tables.
  const explanationsDisplay = {
    shown: annotationExplanationsShown,
    onShownChange: setExplanationsShown,
  };

  const sourceReady = Boolean(sourceNode && selectedAnnotationColumnExists);
  const codebookReady = Boolean(
    classDescriptionNode && classDescriptionClassColumn && classDescriptionDescriptionColumn,
  );
  const aiRunAllReady = Boolean(
    annotationRunAll?.state === 'succeeded' && annotationRunAllSource && reviewSourceNode,
  );
  useProgressiveContextualHints([
    CONTEXTUAL_HINT_IDS.annotation.source,
    ...(sourceReady ? [CONTEXTUAL_HINT_IDS.annotation.codebook] : []),
    ...(sourceReady && codebookReady ? [CONTEXTUAL_HINT_IDS.annotation.mode] : []),
    ...(annotationMode === 'manual' && sourceReady && codebookReady
      ? [CONTEXTUAL_HINT_IDS.annotation.manualStart]
      : []),
    ...(annotationMode === 'manual' && manualReview
      ? [CONTEXTUAL_HINT_IDS.annotation.manualResults]
      : []),
    ...(annotationMode === 'ai' && sourceReady && codebookReady
      ? [CONTEXTUAL_HINT_IDS.annotation.aiSetup]
      : []),
    ...(annotationMode === 'ai' && aiResult && serverAiRequest && !aiRunAllReady
      ? [CONTEXTUAL_HINT_IDS.annotation.aiPreviewResults]
      : []),
    ...(annotationMode === 'ai' && aiRunAllReady
      ? [CONTEXTUAL_HINT_IDS.annotation.aiRunAllResults]
      : []),
  ]);

  return (
    <ToolModeContext
      value={{
        advanced: toolMode.advanced,
        setAdvanced,
        viewId: toolMode.viewId,
      }}
    >
      <section aria-label="Annotation Setup" className="flex min-h-0 flex-1 flex-col">
        <AnalysisSplitLayout
          viewId="annotation"
          parameters={
            <div className="relative">
              <section aria-label="Annotation Parameter Panel">
                <AnalysisCardLayout
                  title="Annotation"
                  info={{
                    targetKey: 'annotation.overview',
                    label: 'About Annotation',
                    tooltip: 'Learn what manual and AI annotation are for.',
                  }}
                  help={{
                    targetKey: 'analysis.annotation.parameters',
                    label: 'Annotation setup',
                    tooltip: 'Set up the source, Codebook, mode, and review workflow.',
                  }}
                  // Manual annotation has no advanced settings.
                  headerAction={
                    annotationMode === 'ai' ? (
                      <AdvancedSwitch guidanceTarget="annotation-ai-settings-trigger" />
                    ) : null
                  }
                  parametersLocked={analysisActionLifecycle.parametersLocked}
                  actions={
                    annotationMode === 'ai'
                      ? {
                          onPreview: runFreshAiAnalysis,
                          onRunAll: requestRunAll,
                          onStop: activeAnalysis ? stopAiTask : undefined,
                          help: { targetKey: 'analysis.annotation.run' },
                          onClear: async () => {
                            await clearAiResults();
                            await host.clearCorrectionColumns();
                          },
                          previewDisabled:
                            Boolean(codebookBlockReason) ||
                            analysisActionLifecycle.previewDisabled ||
                            aiActionState.runDisabled ||
                            isCreatingColumn ||
                            analysisActionLifecycle.isPreviewing,
                          previewDisabledReason: isCreatingColumn
                            ? 'Wait for the column to finish creating'
                            : (codebookBlockReason ?? providerDisabledReason),
                          runAllDisabled:
                            Boolean(codebookBlockReason) ||
                            !currentAiRequest ||
                            analysisActionLifecycle.runAllDisabled ||
                            runAllActionState.runDisabled,
                          runAllDisabledReason:
                            codebookBlockReason ??
                            (selectedProviderNeedsKey
                              ? 'Add an API key in Settings → Servers before running Annotation'
                              : runAllActionState.runDisabledReason),
                          clearDisabled: aiActionState.clearDisabled,
                          clearDisabledReason: aiActionState.clearDisabledReason,
                          isPreviewing: analysisActionLifecycle.isPreviewing,
                          isRunningAll: analysisActionLifecycle.isRunningAll,
                          isStopping: isAiStopping,
                        }
                      : undefined
                  }
                  footer={
                    annotationMode === 'manual' ? (
                      <div className="flex items-center gap-2">
                        <DisabledReasonTooltip
                          reason={
                            !manualReview && (!sourceNode || !selectedAnnotationColumnExists)
                              ? 'Select an Annotation Data Block and annotation column first'
                              : undefined
                          }
                        >
                          <Button
                            type="button"
                            disabled={
                              !manualReview &&
                              (!sourceNode ||
                                !selectedAnnotationColumnExists ||
                                isStartingManualReview)
                            }
                            onClick={() => {
                              void handleManualReviewToggle();
                            }}
                          >
                            {manualReview ? 'Close' : 'Start'}
                          </Button>
                        </DisabledReasonTooltip>
                        <HelpIcon
                          targetKey="analysis.annotation.manual"
                          label="About Start and Close"
                        />
                      </div>
                    ) : undefined
                  }
                  footerGuidanceTarget={
                    annotationMode === 'manual' ? 'annotation-manual-start' : undefined
                  }
                >
                  <div className="@container/annotation-selectors">
                    <div
                      data-testid="annotation-node-selector-grid"
                      className="grid gap-5 @min-[640px]/annotation-selectors:grid-cols-2"
                    >
                      <section
                        aria-label="Main Data Block Setup"
                        className="rounded-lg border bg-editor/60 p-4"
                      >
                        <h3
                          data-guidance="annotation-source"
                          className="mb-3 text-body font-semibold"
                        >
                          Annotation Data Block
                        </h3>
                        <NodeInputsPanel
                          resolvedNodes={sourceNodeInputs.resolvedNodes}
                          availableNodes={sourceNodeInputs.availableNodes}
                          canAddMore={sourceNodeInputs.canAddMore}
                          maxNodes={1}
                          onAddNodes={sourceNodeInputs.addNodes}
                          onRemoveNode={sourceNodeInputs.removeNode}
                          onClear={sourceNodeInputs.clear}
                          onColumnChange={handleSourceTextColumnChange}
                          columnLabel="Text column"
                          defaultPalette={defaultPalette}
                          nodeColors={nodeColors}
                          onNodeColorChange={setNodeColor}
                          renderColumnAddon={renderAnnotationColumnPicker}
                          disabled={controlsLocked}
                        />
                      </section>

                      <section
                        aria-label="Codebook Setup"
                        className="rounded-lg border bg-editor/60 p-4"
                      >
                        <div
                          data-guidance="annotation-codebook"
                          className="mb-3 flex items-center justify-between gap-2"
                        >
                          <h3 className="text-body font-semibold">Codebook</h3>
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            disabled={!sourceNode || controlsLocked || isCreatingClassTable}
                            onClick={() => {
                              void handleCreateClassTable();
                            }}
                          >
                            {isCreatingClassTable ? 'Creating…' : 'Create new'}
                          </Button>
                        </div>
                        <div>
                          <NodeInputsPanel
                            title="Codebook Data Block"
                            resolvedNodes={classNodeInputs.resolvedNodes}
                            availableNodes={classNodeInputs.availableNodes}
                            canAddMore={classNodeInputs.canAddMore}
                            maxNodes={1}
                            onAddNodes={classNodeInputs.addNodes}
                            onRemoveNode={classNodeInputs.removeNode}
                            onClear={classNodeInputs.clear}
                            onColumnChange={classNodeInputs.setColumn}
                            columnLabel="Code column"
                            disabled={controlsLocked}
                            renderColumnAddon={renderDescriptionColumnPicker}
                          />
                        </div>
                        <AnnotationClassDescriptionsEditor
                          key={[
                            classDescriptionNode?.id ?? 'none',
                            classDescriptionClassColumn ?? 'none',
                            classDescriptionDescriptionColumn ?? 'none',
                          ].join(':')}
                          workspaceId={currentWorkspaceId ?? null}
                          nodeId={classDescriptionNode?.id ?? null}
                          classColumn={classDescriptionClassColumn}
                          descriptionColumn={classDescriptionDescriptionColumn}
                          designer={{
                            tabId: host.tabId,
                            settings: codeDesignerSettings,
                            onSettingsChange: updateCodeDesignerSettings,
                            source: sourceNode?.column
                              ? {
                                  nodeId: sourceNode.id,
                                  name: sourceNode.name,
                                  textColumn: sourceNode.column,
                                }
                              : null,
                            configurations: providerCredentials.annotationProviders,
                            providerModels,
                            fallbackProviderId: aiProviderConfigurationId,
                            fallbackModel: aiModel,
                          }}
                        />
                      </section>
                    </div>
                  </div>

                  <section
                    data-guidance="annotation-mode"
                    aria-label="Annotation Mode"
                    className="mt-5 rounded-lg border bg-editor/60 p-4"
                  >
                    {/* In a narrow panel the AI explanation choice wraps under the switch. */}
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                      <span
                        className={cn(
                          'text-body font-medium',
                          annotationMode === 'manual' ? 'text-foreground' : 'text-description',
                        )}
                      >
                        Manual
                      </span>
                      <Switch
                        checked={annotationMode === 'ai'}
                        disabled={controlsLocked}
                        aria-label="Toggle AI annotation mode"
                        onCheckedChange={(checked) => {
                          setAnnotationMode(checked ? 'ai' : 'manual');
                        }}
                      />
                      <span
                        className={cn(
                          'text-body font-medium',
                          annotationMode === 'ai' ? 'text-foreground' : 'text-description',
                        )}
                      >
                        AI
                      </span>
                      {annotationMode === 'ai' ? (
                        <AiExplanationSetting
                          choice={aiNotes}
                          onChoiceChange={setAiNotes}
                          disabled={controlsLocked}
                        />
                      ) : null}
                    </div>
                    {annotationMode === 'ai' ? (
                      <div className="mt-4">
                        <AnnotationAiSettings
                          configurations={providerCredentials.annotationProviders}
                          selectedConfigurationId={aiProviderConfigurationId}
                          onProviderChange={(configuration, model) => {
                            selectAiProvider(configuration.id, configuration.provider, model);
                            // The next new tab starts with this provider.
                            rememberAiProvider(userId, currentWorkspaceId, configuration.id);
                          }}
                          onModelChange={setAiModel}
                          onModelCommit={(configurationId, model) => {
                            persistAiProviderModels({
                              ...aiProviderModels,
                              [configurationId]: model,
                            });
                            rememberProjectAiModel(
                              userId,
                              currentWorkspaceId,
                              configurationId,
                              model,
                            );
                          }}
                          providerModels={providerModels}
                          model={aiModel}
                          disabled={controlsLocked}
                          advanced={
                            <>
                              <div className="space-y-2">
                                <Label
                                  htmlFor="annotation-ai-prompt"
                                  className="block text-label-secondary font-medium text-description"
                                >
                                  Prompt
                                  <span className="ml-1 font-normal">(optional)</span>
                                </Label>
                                <AnnotationPromptInput
                                  id="annotation-ai-prompt"
                                  value={aiPrompt}
                                  onChange={setAiPrompt}
                                  onCommit={commitAiPrompt}
                                  defaultPrompt={DEFAULT_ANNOTATION_PROMPT}
                                  disabled={controlsLocked}
                                />
                              </div>
                              <AnnotationInferenceSettings
                                provider={selectedAiProvider?.provider ?? null}
                                temperature={aiTemperature}
                                onTemperatureCommit={commitAiTemperature}
                                maxRetriesPerBatch={aiMaxRetriesPerBatch}
                                onMaxRetriesPerBatchCommit={commitAiMaxRetriesPerBatch}
                                batchSize={aiBatchSize}
                                onBatchSizeCommit={commitAiBatchSize}
                                processingMode={aiProcessingMode}
                                onProcessingModeChange={setAiProcessingMode}
                                maxConcurrency={draftAiMaxConcurrency}
                                defaultMaxConcurrency={
                                  serverAiConcurrencyLimit(
                                    serverAiProviders,
                                    selectedAiProvider?.id,
                                  )?.value ??
                                  defaultAnnotationConcurrency(selectedAiProvider?.provider ?? null)
                                }
                                maxConcurrencyLimit={serverAiConcurrencyLimit(
                                  serverAiProviders,
                                  selectedAiProvider?.id,
                                )}
                                onMaxConcurrencyCommit={commitAiMaxConcurrency}
                                reasoningEnabled={aiReasoningEnabled}
                                onReasoningEnabledChange={setAiReasoningEnabled}
                                reasoningEffort={aiReasoningEffort}
                                onReasoningEffortChange={setAiReasoningEffort}
                                disabled={controlsLocked}
                              />
                            </>
                          }
                        >
                          <div
                            ref={exampleSectionRef}
                            // Pulses after Use as example until clicked, like a new upload.
                            data-fresh-item={exampleFresh || undefined}
                            data-testid="annotation-example-section"
                            className="-m-2 space-y-2 rounded-md p-2"
                            onPointerDown={() => {
                              setExampleFresh(false);
                            }}
                          >
                            <Label className="block text-label-secondary font-medium text-description">
                              Example Data Block
                              <span className="ml-1 font-normal">(optional)</span>
                            </Label>
                            <NodeInputsPanel
                              title="Example Data Block"
                              resolvedNodes={exampleNodeInputs.resolvedNodes}
                              availableNodes={exampleNodeInputs.availableNodes}
                              canAddMore={exampleNodeInputs.canAddMore}
                              maxNodes={1}
                              onAddNodes={exampleNodeInputs.addNodes}
                              onRemoveNode={exampleNodeInputs.removeNode}
                              onClear={exampleNodeInputs.clear}
                              onColumnChange={handleExampleTextColumnChange}
                              columnLabel="Text column"
                              renderColumnAddon={renderExampleAnnotationColumnPicker}
                              disabled={controlsLocked}
                            />
                            <AnnotationExampleSamplingControls
                              maxExamplesPerClass={aiMaxExamplesPerClass}
                              onMaxExamplesPerClassCommit={commitAiMaxExamplesPerClass}
                              samplingMethod={aiExampleSamplingMethod}
                              onSamplingMethodChange={setAiExampleSamplingMethod}
                              randomSeed={aiExampleRandomSeed}
                              onRandomSeedCommit={commitAiExampleRandomSeed}
                              disabled={controlsLocked || !hasCompleteExample}
                            />
                          </div>
                        </AnnotationAiSettings>
                      </div>
                    ) : null}
                  </section>
                </AnalysisCardLayout>
              </section>
            </div>
          }
        >
          <CreateColumnDialog
            open={Boolean(createColumnDialog)}
            title={
              createColumnDialog?.kind === 'correction'
                ? 'Create correction column'
                : 'Create annotation column'
            }
            description={
              createColumnDialog?.kind === 'correction'
                ? 'Add an empty category column to this Data Block and select it for user corrections.'
                : 'Add an empty category column to this Data Block and select it for annotation.'
            }
            inputId={
              createColumnDialog?.kind === 'correction'
                ? 'annotation-correction-column-name'
                : 'annotation-column-name'
            }
            inputLabel={
              createColumnDialog?.kind === 'correction' ? 'Correction column name' : 'Column name'
            }
            value={newColumnName}
            placeholder={defaultColumnName}
            error={createColumnError}
            pending={isCreatingColumn}
            onValueChange={(value) => {
              setNewColumnName(value);
              setCreateColumnError(null);
            }}
            onClose={() => {
              setCreateColumnDialog(null);
              setNewColumnName('');
              setCreateColumnError(null);
            }}
            onSubmit={() => {
              void handleCreateColumn();
            }}
          />
          {annotationMode === 'ai' && aiBanner ? (
            <AnalysisTaskBanner
              analysisName="Annotation"
              status={aiBanner.status}
              taskId={aiBanner.taskId}
              message={aiBanner.message}
            />
          ) : null}
          {annotationMode === 'ai' &&
          annotationRunAll &&
          (annotationRunAll.state === 'queued' || annotationRunAll.state === 'running') ? (
            <AnalysisTaskBanner
              analysisName="Annotation Run"
              status={annotationRunAll.state}
              taskId={annotationRunAll.id}
              message={annotationRunAll.progress.message ?? undefined}
              // The step line, with live counts and time left in Tasks (issue 370).
              detail={annotationRunAll.progress.detail}
            />
          ) : null}
          {annotationMode === 'ai' && sourceNode ? (
            // Labels kept from a run that didn't finish (issue 371).
            <AnnotationSavedLabelsNotice
              workspaceId={currentWorkspaceId}
              nodes={nodes}
              sourceNodeId={sourceNode.id}
              running={
                annotationRunAll?.state === 'queued' || annotationRunAll?.state === 'running'
              }
              processingMode={sent.aiProcessingMode}
              onProcessingModeChange={setAiProcessingMode}
              advanced={toolMode.advanced}
            />
          ) : null}
          {annotationMode === 'ai' &&
          runTargetLine.line &&
          annotationRunAll?.state !== 'queued' &&
          annotationRunAll?.state !== 'running' ? (
            // What Run would find in the annotation column (issue 499).
            <p
              role="status"
              data-testid="annotation-run-target"
              className={cn(
                'mt-2 text-body',
                runTargetLine.warning
                  ? 'rounded-md border border-warning bg-warning-background px-3 py-2'
                  : 'text-description',
              )}
            >
              {runTargetLine.line}
            </p>
          ) : null}
          <AnnotationRunConfirmDialog
            dialog={runConfirm?.dialog ?? null}
            onClose={() => {
              setRunConfirm(null);
            }}
            onConfirm={() => {
              const processingMode = runConfirm?.processingMode;
              setRunConfirm(null);
              if (processingMode) void handleRunAll(processingMode);
            }}
          />
          {annotationMode === 'ai' && annotationRunAll?.state === 'failed' ? (
            <ErrorNotice
              className="mt-4"
              error={annotationRunAll.error}
              fallback="The Annotation Run failed. Try again."
            />
          ) : null}
          {annotationMode === 'manual' && shownManualReview ? (
            <AnnotationResultsPanel
              key={`${shownManualReview.setup.nodeId}:${shownManualReview.setup.annotationColumn}`}
              workspaceId={currentWorkspaceId ?? null}
              nodeId={shownManualReview.setup.nodeId}
              nodeName={
                sourceNode?.id === shownManualReview.setup.nodeId ? sourceNode.name : undefined
              }
              sourceColumns={shownManualReview.setup.sourceColumns}
              sourceColor={shownManualReview.setup.sourceColor}
              rowCount={shownManualReview.setup.rowCount}
              textColumn={shownManualReview.setup.textColumn}
              annotationColumn={shownManualReview.setup.annotationColumn}
              explanations={explanationsDisplay}
              classNodeId={shownManualReview.codebook.classNodeId}
              classColumn={shownManualReview.codebook.classColumn}
              descriptionColumn={shownManualReview.codebook.descriptionColumn}
              comparisonColumns={annotationComparisonColumns[shownManualReview.setup.nodeId] ?? []}
              onComparisonColumnsChange={(columns) => {
                setAnnotationComparisonColumns(shownManualReview.setup.nodeId, columns);
              }}
              reliabilityMetric={
                annotationReliabilityMetrics[shownManualReview.setup.nodeId] ??
                DEFAULT_INTERCODER_RELIABILITY_METRIC
              }
              onReliabilityMetricChange={(metric) => {
                setAnnotationReliabilityMetric(shownManualReview.setup.nodeId, metric);
              }}
              metadataColumns={annotationMetadataColumns[shownManualReview.setup.nodeId] ?? []}
              onMetadataColumnsChange={(columns) => {
                setAnnotationMetadataColumns(shownManualReview.setup.nodeId, columns);
              }}
              columnOrder={annotationColumnLayout.order}
              onReorderColumns={annotationColumnLayout.setOrder}
              correction={{
                column: shownManualReview.setup.correctionColumn,
                onColumnChange: (column) => {
                  setLiveCorrectionColumn(shownManualReview.setup.nodeId, column);
                },
                onCreate: () => {
                  openCorrectionColumnDialog(
                    shownManualReview.setup.nodeId,
                    shownManualReview.setup.annotationColumn,
                    shownManualReview.setup.sourceColumns,
                  );
                },
                disabled: isCreatingColumn,
              }}
            />
          ) : null}
          {annotationMode === 'ai' &&
          annotationRunAll?.state === 'succeeded' &&
          annotationRunAllSource &&
          currentWorkspaceId &&
          reviewSourceNode ? (
            <>
              {(annotationRunAllResult.data?.failed_row_count ?? 0) > 0 ? (
                <div
                  role="status"
                  className="mt-5 flex items-start gap-2 rounded-md border border-warning bg-warning-background px-4 py-3 text-body"
                >
                  <p className="min-w-0 flex-1">
                    Annotation completed with {annotationRunAllResult.data?.failed_row_count} failed
                    row
                    {annotationRunAllResult.data?.failed_row_count === 1 ? '' : 's'} across{' '}
                    {annotationRunAllResult.data?.failed_batch_count} failed batch
                    {annotationRunAllResult.data?.failed_batch_count === 1 ? '' : 'es'}. Failed rows
                    kept their existing values when reprocessing and remain blank when filling
                    missing values.
                    {tooLongRowsNote(
                      annotationRunAllResult.data?.too_long_row_count,
                      annotationRunAllSource.model,
                      annotationRunAllResult.data?.context_window_tokens,
                    )}{' '}
                    Not every model has been checked with Wordflow: if rows keep failing, see
                    &quot;Models we have checked&quot; in the help.
                  </p>
                  <HelpIcon
                    targetKey="analysis.annotation.checked-models"
                    label="Models we have checked"
                    tooltip="Which models have been checked with Wordflow, and what to try when rows fail."
                  />
                </div>
              ) : null}
              {codesChangedFrom(annotationRunAllSource.classes) ? (
                <CodebookChangedNotice
                  codes={annotationRunAllSource.classes.map((item) => item.name)}
                  since="Run"
                />
              ) : null}
              <RunAllReviewTable
                columnOrder={annotationColumnLayout.order}
                onReorderColumns={annotationColumnLayout.setOrder}
                workspaceId={currentWorkspaceId}
                nodeId={annotationRunAllSource.node_id}
                nodeName={reviewSourceNode.name}
                sql={`SELECT * FROM ${sqlTable(annotationRunAllSource.node_id)}`}
                sourceColumns={reviewSourceColumns}
                sourceColor={reviewSourceNode.color ?? GREY}
                rowCount={reviewSourceNode.shape?.[0] ?? 0}
                scale={comparisonScale(
                  {
                    ...annotationRunAllSource,
                    classes: annotationRunAllSource.classes.map((item) => item.name),
                  },
                  codebookFor(annotationRunAllSource.class_node_id),
                )}
                title="Annotation"
                guidanceTarget="annotation-ai-run-all-results"
                requiredColumns={[
                  annotationRunAllSource.text_column,
                  annotationRunAllSource.annotation_column,
                ]}
                explanations={explanationsDisplay}
                comparisonColumn={annotationRunAllSource.annotation_column}
                comparisonColumns={
                  annotationComparisonColumns[annotationRunAllSource.node_id] ?? []
                }
                onComparisonColumnsChange={(columns) => {
                  setAnnotationComparisonColumns(annotationRunAllSource.node_id, columns);
                }}
                reliabilityMetric={
                  annotationReliabilityMetrics[annotationRunAllSource.node_id] ??
                  DEFAULT_INTERCODER_RELIABILITY_METRIC
                }
                onReliabilityMetricChange={(metric) => {
                  setAnnotationReliabilityMetric(annotationRunAllSource.node_id, metric);
                }}
                metadataColumns={annotationMetadataColumns[annotationRunAllSource.node_id] ?? []}
                onMetadataColumnsChange={(columns) => {
                  setAnnotationMetadataColumns(annotationRunAllSource.node_id, columns);
                }}
                correction={{
                  column: reviewCorrectionColumn,
                  classOptions: annotationRunAllSource.classes.map((item) => item.name),
                  onColumnChange: (column) => {
                    setLiveCorrectionColumn(annotationRunAllSource.node_id, column);
                  },
                  onCreate: () => {
                    openCorrectionColumnDialog(
                      annotationRunAllSource.node_id,
                      annotationRunAllSource.annotation_column,
                      reviewSourceColumns,
                    );
                  },
                  onUseAsExample: () => {
                    handleUseCorrectionColumnAsExample(
                      annotationRunAllSource.node_id,
                      annotationRunAllSource.text_column,
                      reviewCorrectionColumn,
                    );
                  },
                  disabled: isCreatingColumn,
                }}
              />
            </>
          ) : annotationMode === 'ai' && aiResult && serverAiRequest ? (
            <>
              {codesChangedFrom(serverAiRequest.classes) ? (
                <CodebookChangedNotice
                  codes={serverAiRequest.classes.map((item) => item.name)}
                  since="Preview"
                />
              ) : null}
              <AnnotationAiPreviewPanel
                preview={aiPreview}
                explanations={explanationsDisplay}
                sourceColor={nodeColors[serverAiRequest.node_id] ?? sourceColor ?? GREY}
                comparison={{
                  columns: annotationComparisonColumns[serverAiRequest.node_id] ?? [],
                  onColumnsChange: (columns) => {
                    setAnnotationComparisonColumns(serverAiRequest.node_id, columns);
                  },
                  metric:
                    annotationReliabilityMetrics[serverAiRequest.node_id] ??
                    DEFAULT_INTERCODER_RELIABILITY_METRIC,
                  onMetricChange: (metric) => {
                    setAnnotationReliabilityMetric(serverAiRequest.node_id, metric);
                  },
                  scale: comparisonScale(
                    {
                      ...serverAiRequest,
                      classes: serverAiRequest.classes.map((item) => item.name),
                    },
                    codebookFor(serverAiRequest.class_node_id),
                  ),
                }}
                metadata={{
                  columns: annotationMetadataColumns[serverAiRequest.node_id] ?? [],
                  onColumnsChange: (columns) => {
                    setAnnotationMetadataColumns(serverAiRequest.node_id, columns);
                  },
                }}
                columnOrder={annotationColumnLayout.order}
                onReorderColumns={annotationColumnLayout.setOrder}
                correction={{
                  nodeId: serverAiRequest.node_id,
                  column: previewCorrectionColumn,
                  classOptions: serverAiRequest.classes.map((item) => item.name),
                  onColumnChange: (column) => {
                    setLiveCorrectionColumn(serverAiRequest.node_id, column);
                  },
                  onCreate: () => {
                    openCorrectionColumnDialog(
                      serverAiRequest.node_id,
                      serverAiRequest.annotation_column,
                      aiPreview.sourceColumns,
                    );
                  },
                  onUseAsExample: () => {
                    handleUseCorrectionColumnAsExample(
                      serverAiRequest.node_id,
                      serverAiRequest.text_column,
                      previewCorrectionColumn,
                    );
                  },
                  disabled: isCreatingColumn,
                }}
              />
            </>
          ) : null}
        </AnalysisSplitLayout>
      </section>
    </ToolModeContext>
  );
}

export default AnnotationFeature;
