import type { ReactNode } from 'react';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { toast } from 'sonner';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { Analysis } from '@/api';
import { useLayoutFocusStore } from '@/stores/layoutFocusStore';
import type { RunAnalysisOptions } from '../../common/hooks/useAnalysisFeature';
import { DEFAULT_ANNOTATION_PROMPT } from '../components/AnnotationPromptInput';
import {
  ANNOTATION_TAB_SETTINGS_KEY,
  DEFAULT_ANNOTATION_TAB_SETTINGS,
} from '../annotationTabSettings';

// The help icon needs the app's TooltipProvider; these tests do not cover it.
vi.mock('@/components/help/HelpIcon', () => ({ default: () => null }));

const annotationSettings = (
  values: Partial<typeof DEFAULT_ANNOTATION_TAB_SETTINGS>,
): Record<string, string> => ({
  [ANNOTATION_TAB_SETTINGS_KEY]: JSON.stringify({
    ...DEFAULT_ANNOTATION_TAB_SETTINGS,
    ...values,
  }),
});
/** The same, with the tab's Advanced switch on. */
const advancedSettings = (
  values: Partial<typeof DEFAULT_ANNOTATION_TAB_SETTINGS>,
): Record<string, string> => ({
  ...annotationSettings(values),
  'tool.advanced': 'true',
});

async function executeAnalysis<TAnalysis extends Analysis>(options: RunAnalysisOptions<TAnalysis>) {
  try {
    options.resetBeforeRun?.();
    await options.prepare?.();
    const response = await options.submit();
    options.onSuccess?.(response);
    return response;
  } catch (error) {
    options.onError(error);
    return null;
  }
}

vi.mock('@/features/guidance/GuidanceContext', () => ({
  useGuidance: () => ({
    reachContextualHint: vi.fn(),
    startGuidedTour: vi.fn(),
  }),
}));
vi.mock('@/features/guidance/useProgressiveContextualHints', () => ({
  useProgressiveContextualHints: vi.fn(),
}));

const mocks = vi.hoisted(() => ({
  createSqlDataBlock: vi.fn(),
  addCategoryColumn: vi.fn(),
  setInputSet: vi.fn(),
  setSetting: vi.fn(),
  invalidateQueries: vi.fn(),
  clearResults: vi.fn(),
  persistDocumentColumn: vi.fn(),
  setSourceColumn: vi.fn(),
  setExampleColumn: vi.fn(),
  setNodeColor: vi.fn(),
  ensureNodeColors: vi.fn(),
  submitPreview: vi.fn(),
  submitRunAll: vi.fn(),
  exampleSelected: false,
  classSelected: false,
  classRows: [] as { class: string; description: string }[],
  taskContext: '',
  scale: false,
  outsideScale: [] as string[],
  providerConfigurations: [] as {
    id: string;
    name: string;
    provider: 'openai';
    base_url: null;
    has_api_key: boolean;
  }[],
  sourceColumnNames: ['text'] as string[],
  // Source columns that are not text; the rest are.
  sourceColumnTypes: {} as Record<string, 'category' | 'number'>,
  workspaceNodes: [] as {
    id: string;
    color: string;
    shape: [number, number];
  }[],
  runAllResult: null as {
    failed_row_count: number;
    failed_batch_count: number;
    note_column?: string;
    cleared_note_count?: number;
  } | null,
  // What the annotation column holds against the codebook (issue 499); empty by default.
  columnFit: { filled: 0, notCodes: 0, examples: [] } as {
    filled: number;
    notCodes: number;
    examples: string[];
  },
}));

vi.mock('@/features/provider-credentials/providerCredentialRequests', () => ({
  submitTabAnalysisWithProviderCredential: mocks.submitPreview,
  submitAnnotationRunAllWithProviderCredential: mocks.submitRunAll,
}));

vi.mock('@tanstack/react-query', async (importOriginal) => ({
  ...(await importOriginal()),
  useQueryClient: () => ({ invalidateQueries: mocks.invalidateQueries }),
  useQuery: ({ queryKey }: { queryKey: readonly unknown[] }) => {
    if (queryKey[2] !== 'annotation-codebook-fit') return { data: mocks.runAllResult };
    const data = { get: () => mocks.columnFit };
    return { data, refetch: () => Promise.resolve({ isSuccess: true, data }) };
  },
}));

vi.mock('@/features/workspace/common/hooks/useWorkspaceData', () => ({
  useWorkspaceData: () => ({
    currentWorkspaceId: 'workspace-1',
    nodes: mocks.workspaceNodes,
  }),
}));
vi.mock('@/features/workspace/common/hooks/useNodeColumnInfos', () => ({
  useNodeColumnInfos: () => ({ columnInfoCache: {} }),
}));

vi.mock('@/features/workspace/common/hooks/useWorkspaceActions', () => ({
  useWorkspaceActions: () => ({
    createSqlDataBlock: mocks.createSqlDataBlock,
    addCategoryColumn: mocks.addCategoryColumn,
  }),
}));

vi.mock('@/features/views/common/hooks/usePersistNodeDocumentColumn', () => ({
  usePersistNodeDocumentColumn: () => mocks.persistDocumentColumn,
}));

vi.mock('@/features/views/common/hooks/useNodeColorControls', () => ({
  useNodeColorControls: () => ({
    defaultPalette: ['#2563eb'],
    nodeColors: { 'source-1': '#2563eb' },
    setNodeColor: mocks.setNodeColor,
    ensureNodeColors: mocks.ensureNodeColors,
  }),
}));

vi.mock('@/features/views/common/nodeInputs', async (importOriginal) => {
  const { Dictionary, Field, Int32, Int64, Utf8 } = await import('apache-arrow');
  const fieldOf = (name: string, type: 'category' | 'number' | undefined) =>
    new Field(
      name,
      type === 'category'
        ? new Dictionary(new Utf8(), new Int32())
        : type === 'number'
          ? new Int64()
          : new Utf8(),
    );
  return {
    ...(await importOriginal()),
    useTabNodeInputs: ({ selectorId }: { selectorId: string }) => {
      const sourceSelected = selectorId === 'source';
      const classSelected = selectorId === 'classDescriptions' && mocks.classSelected;
      const exampleSelected = selectorId === 'exampleNodes' && mocks.exampleSelected;
      const selected = sourceSelected || classSelected || exampleSelected;
      const nodeId = sourceSelected ? 'source-1' : classSelected ? 'class-1' : 'example-1';
      const column = classSelected ? 'class' : 'text';
      const columnNames = classSelected
        ? ['class', 'description']
        : exampleSelected
          ? ['text', 'class']
          : mocks.sourceColumnNames;
      const columnTypes = sourceSelected ? mocks.sourceColumnTypes : {};
      const columnInfos = columnNames.map((name) => ({
        name,
        field: fieldOf(name, columnTypes[name]),
      }));
      return {
        inputs: selected ? [{ node_id: nodeId, column }] : [],
        resolvedNodes: selected
          ? [
              {
                id: nodeId,
                name: sourceSelected ? 'Source' : classSelected ? 'Codebook' : 'Example',
                column,
                node: { shape: [2380, 21] },
                // The selectors take text columns only.
                columnOptions: columnInfos.filter((column) => !columnTypes[column.name]),
              },
            ]
          : [],
        availableNodes: [],
        canAddMore: !sourceSelected,
        addNodes: vi.fn(),
        removeNode: vi.fn(),
        clear: vi.fn(),
        setColumn: sourceSelected
          ? mocks.setSourceColumn
          : exampleSelected
            ? mocks.setExampleColumn
            : vi.fn(),
        // Every column of the selected Data Block, whatever its type.
        getColumnInfos: () => (selected ? columnInfos : []),
      };
    },
  };
});

vi.mock('@/features/views/common/components/NodeInputsPanel', () => ({
  NodeInputsPanel: ({
    title = 'Data Blocks',
    resolvedNodes,
    renderColumnAddon,
    onColumnChange,
    onNodeColorChange,
  }: {
    title?: string;
    resolvedNodes: {
      id: string;
      name: string;
      column: string;
      columnOptions: { name: string }[];
    }[];
    renderColumnAddon?: (args: {
      node: { id: string; name: string };
      nodeId: string;
      index: number;
      color: string;
      column: string;
      columns: string[];
      columnFields: ReadonlyMap<string, never>;
    }) => ReactNode;
    onColumnChange: (nodeId: string, column: string) => void;
    onNodeColorChange?: (nodeId: string, color: string) => void;
  }) => (
    <div>
      {title}
      {resolvedNodes.map((resolved, index) => (
        <div key={resolved.id}>
          <button type="button" onClick={() => onColumnChange(resolved.id, 'body')}>
            Change {title} text column
          </button>
          {onNodeColorChange ? (
            <button type="button" onClick={() => onNodeColorChange(resolved.id, '#dc2626')}>
              Change {title} color
            </button>
          ) : null}
          {renderColumnAddon?.({
            node: { id: resolved.id, name: resolved.name },
            nodeId: resolved.id,
            index,
            color: '#000000',
            column: resolved.column,
            columns: resolved.columnOptions.map((option) => option.name),
            // No column types in these tests: the pickers show names alone.
            columnFields: new Map(),
          })}
        </div>
      ))}
    </div>
  ),
}));

vi.mock('@/features/views/common/components/AnalysisCardLayout', () => ({
  AnalysisCardLayout: ({
    children,
    footer,
    actions,
    headerAction,
  }: {
    children: ReactNode;
    footer?: ReactNode;
    headerAction?: ReactNode;
    actions?: {
      onPreview: () => void | Promise<void>;
      onRunAll: () => void | Promise<void>;
      onClear: () => void | Promise<void>;
      previewDisabledReason?: string | null;
      runAllDisabledReason?: string | null;
    };
  }) => (
    <div>
      {headerAction}
      {children}
      {footer}
      {actions ? (
        <>
          <button type="button" onClick={() => void actions.onPreview()}>
            Preview
          </button>
          <button type="button" onClick={() => void actions.onRunAll()}>
            Run
          </button>
          <button type="button" onClick={() => void actions.onClear()}>
            Clear
          </button>
          <p data-testid="preview-disabled-reason">{actions.previewDisabledReason}</p>
          <p data-testid="run-disabled-reason">{actions.runAllDisabledReason}</p>
        </>
      ) : null}
    </div>
  ),
}));

vi.mock('../components/AnnotationClassDescriptionsEditor', () => ({
  AnnotationClassDescriptionsEditor: () => null,
}));

vi.mock('../components/AnnotationAiSettings', () => ({
  AnnotationAiSettings: ({
    children,
    configurations,
    selectedConfigurationId,
    onProviderChange,
  }: {
    children: ReactNode;
    configurations: { id: string }[];
    selectedConfigurationId: string | null;
    onProviderChange: (configuration: { id: string }, model: string) => void;
  }) => (
    <div>
      <span data-testid="selected-provider">{selectedConfigurationId}</span>
      {configurations.map((configuration) => (
        <button
          key={configuration.id}
          type="button"
          data-testid={`choose-${configuration.id}`}
          onClick={() => {
            onProviderChange(configuration, '');
          }}
        />
      ))}
      {children}
    </div>
  ),
}));

vi.mock('../components/AnnotationResultsPanel', () => ({
  AnnotationResultsPanel: ({
    nodeId,
    textColumn,
    annotationColumn,
    classNodeId,
    correction,
  }: {
    nodeId: string;
    textColumn: string;
    annotationColumn: string;
    classNodeId: string | null;
    correction: { column: string | null; onCreate: () => void };
  }) => (
    <div>
      <span data-testid="manual-review-snapshot">
        {nodeId}:{textColumn}:{annotationColumn}:{classNodeId ?? 'none'}
      </span>
      <span>Correction: {correction.column ?? 'None'}</span>
      <button type="button" onClick={correction.onCreate}>
        Create correction column
      </button>
    </div>
  ),
}));

vi.mock('@/features/views/annotation/components/RunAllReviewTable', () => ({
  RunAllReviewTable: ({
    correction,
    requiredColumns,
  }: {
    correction: { onUseAsExample: () => void };
    requiredColumns: string[];
  }) => (
    <div>
      Run All review table
      <span data-testid="review-columns">{requiredColumns.join(',')}</span>
      <button type="button" onClick={correction.onUseAsExample}>
        Use as example
      </button>
    </div>
  ),
}));

vi.mock('../hooks/useAnnotationClassDescriptions', () => ({
  useAnnotationClassDescriptions: () => ({
    rows: mocks.classRows,
    taskContext: mocks.taskContext,
    scale: mocks.scale,
    outsideScale: mocks.outsideScale,
    query: {},
  }),
}));

vi.mock('@/features/provider-credentials/useProviderCredentials', () => ({
  useProviderCredentials: () => ({
    annotationProviders: mocks.providerConfigurations,
    revision: 0,
  }),
}));

vi.mock('../../common/hooks/useAnalysisFeature', () => ({
  useAnalysisFeature: () => ({
    request: null,
    result: null,
    isRunning: false,
    isSubmittingRunAll: false,
    isStopping: false,
    runAnalysis: executeAnalysis,
    taskStatus: { tasks: [] },
    banner: null,
    clearResults: mocks.clearResults,
    stopTask: vi.fn(),
  }),
}));

vi.mock('../hooks/useAnnotationAiPreview', () => ({
  useAnnotationAiPreview: () => ({}),
}));

import AnnotationFeature from '../AnnotationFeature';
import {
  lastAiProviderKey,
  projectAiModelsKey,
  useAnalysisTabsPresentationStore,
} from '@/features/views/common/tabs/analysisTabsPresentationStore';

const runAllAnalysis = (state: 'succeeded' | 'failed', message?: string): Analysis =>
  ({
    id: `run-all-${state}`,
    state,
    error: message ? { code: 'annotation_provider_authentication_failed', message } : null,
    progress: { completed: 0, total: 0, message: null },
    request: {
      kind: 'annotation_run_all',
      source: {
        kind: 'annotation',
        node_id: 'source-1',
        text_column: 'text',
        annotation_column: 'annotation',
        class_node_id: 'class-1',
        class_column: 'class',
        description_column: 'description',
        classes: [{ name: 'support', description: 'Supports the claim' }],
        instruction: '',
        model: 'gpt-test',
        provider: 'openai',
        provider_configuration_id: 'provider-1',
      },
      batch_size: 20,
      processing_mode: 'reprocess_all',
    },
  }) as Analysis;

describe('AnnotationFeature', () => {
  beforeEach(() => {
    window.HTMLElement.prototype.hasPointerCapture = vi.fn();
    window.HTMLElement.prototype.setPointerCapture = vi.fn();
    window.HTMLElement.prototype.releasePointerCapture = vi.fn();
    window.HTMLElement.prototype.scrollIntoView = vi.fn();
    mocks.createSqlDataBlock.mockReset();
    mocks.addCategoryColumn.mockReset();
    mocks.setInputSet.mockReset();
    mocks.setSetting.mockReset();
    mocks.invalidateQueries.mockReset();
    mocks.clearResults.mockReset();
    mocks.persistDocumentColumn.mockReset();
    mocks.setSourceColumn.mockReset();
    mocks.setExampleColumn.mockReset();
    mocks.setNodeColor.mockReset();
    mocks.ensureNodeColors.mockReset();
    mocks.submitPreview.mockReset();
    mocks.submitRunAll.mockReset();
    mocks.exampleSelected = false;
    mocks.classSelected = false;
    mocks.columnFit = { filled: 0, notCodes: 0, examples: [] };
    mocks.classRows = [];
    mocks.taskContext = '';
    mocks.scale = false;
    mocks.outsideScale = [];
    mocks.providerConfigurations = [];
    mocks.sourceColumnNames = ['text'];
    mocks.sourceColumnTypes = {};
    mocks.workspaceNodes = [];
    mocks.runAllResult = null;
    mocks.createSqlDataBlock.mockResolvedValue({ id: 'class-node-1' });
    mocks.addCategoryColumn.mockResolvedValue(undefined);
    mocks.clearResults.mockResolvedValue(undefined);
    mocks.ensureNodeColors.mockResolvedValue(undefined);
    mocks.submitPreview.mockResolvedValue({ data: { id: 'analysis-1' } });
    mocks.submitRunAll.mockResolvedValue({ data: { id: 'run-all-1' } });
  });

  it('holds AI Preview and Run while a code has different descriptions (issue 389)', () => {
    mocks.classSelected = true;
    mocks.classRows = [
      { class: 'support', description: 'Supports the claim' },
      { class: 'Support', description: 'Agrees' },
    ];
    mocks.providerConfigurations = [
      {
        id: 'provider-1',
        name: 'OpenAI',
        provider: 'openai',
        base_url: null,
        has_api_key: true,
      },
    ];
    mocks.sourceColumnNames = ['text', 'annotation'];

    render(
      <AnnotationFeature
        host={{
          tabId: 'tab-1',
          analyses: [],
          latestPreview: null,
          latestRunAll: null,
          activeAnalysis: null,
          inputSets: {},
          settings: annotationSettings({
            annotationMode: 'ai',
            annotationTargets: { 'source-1': 'annotation' },
            aiProviderConfigurationId: 'provider-1',
            aiProviderType: 'openai',
            aiProviderModels: { 'provider-1': 'gpt-test' },
          }),
          correctionColumns: {},
          setInputSet: mocks.setInputSet,
          setSetting: mocks.setSetting,
          setCorrectionColumn: vi.fn(),
          clearCorrectionColumns: vi.fn(),
          refreshAnalyses: vi.fn(),
        }}
      />,
    );

    const reason = '“support” has different descriptions in the Codebook. Choose one with Edit.';
    expect(screen.getByTestId('preview-disabled-reason')).toHaveTextContent(reason);
    expect(screen.getByTestId('run-disabled-reason')).toHaveTextContent(reason);
  });

  it('propagates persisted example sampling settings to Preview and Run All', async () => {
    const user = userEvent.setup();
    mocks.exampleSelected = true;
    mocks.classSelected = true;
    mocks.classRows = [
      { class: 'support', description: 'Supports the claim' },
      { class: 'Not applicable', description: 'Not about the claim' },
    ];
    mocks.taskContext = '  Posts from a workers forum.  ';
    mocks.scale = true;
    mocks.outsideScale = ['Not applicable'];
    mocks.providerConfigurations = [
      {
        id: 'provider-1',
        name: 'OpenAI',
        provider: 'openai',
        base_url: null,
        has_api_key: true,
      },
    ];
    mocks.sourceColumnNames = ['text', 'annotation'];

    render(
      <AnnotationFeature
        host={{
          tabId: 'tab-1',
          analyses: [],
          latestPreview: null,
          latestRunAll: null,
          activeAnalysis: null,
          inputSets: {},
          // Examples are advanced settings, sent only in Advanced.
          settings: advancedSettings({
            annotationMode: 'ai',
            annotationTargets: { 'source-1': 'annotation' },
            aiProviderConfigurationId: 'provider-1',
            aiProviderType: 'openai',
            aiProviderModels: { 'provider-1': 'gpt-test' },
            aiMaxExamplesPerClass: 3,
            aiExampleSamplingMethod: 'random',
            aiExampleRandomSeed: 42,
          }),
          correctionColumns: {},
          setInputSet: mocks.setInputSet,
          setSetting: mocks.setSetting,
          setCorrectionColumn: vi.fn(),
          clearCorrectionColumns: vi.fn(),
          refreshAnalyses: vi.fn(),
        }}
      />,
    );

    await user.click(screen.getAllByLabelText('Annotation column')[1]);
    await user.click(screen.getByRole('option', { name: 'class' }));
    await user.click(screen.getByRole('button', { name: 'Preview' }));

    await waitFor(() => expect(mocks.submitPreview).toHaveBeenCalledOnce());
    const previewRequest = mocks.submitPreview.mock.calls[0]?.[0].request;
    expect(previewRequest).toMatchObject({
      example_node_id: 'example-1',
      example_text_column: 'text',
      example_annotation_column: 'class',
      max_examples_per_class: 3,
      example_sampling_method: 'random',
      example_random_seed: 42,
      // The codebook's Task context goes with the request (issue 408).
      task_context: 'Posts from a workers forum.',
      // An ordered-scale codebook rates the texts on its levels.
      scale: true,
      outside_scale: ['Not applicable'],
    });
    expect(previewRequest.classes).toEqual([
      { name: 'support', description: 'Supports the claim' },
      { name: 'Not applicable', description: 'Not about the claim' },
    ]);

    await user.click(screen.getByRole('button', { name: 'Run' }));
    await waitFor(() => expect(mocks.submitRunAll).toHaveBeenCalledOnce());
    expect(mocks.submitRunAll.mock.calls[0]?.[0].source).toEqual(previewRequest);
  });

  describe('checks the annotation column before Run (issue 499)', () => {
    const renderAiTab = (settings: Record<string, string>) => {
      mocks.classSelected = true;
      mocks.classRows = [{ class: 'support', description: 'Supports the claim' }];
      mocks.providerConfigurations = [
        {
          id: 'provider-1',
          name: 'OpenAI',
          provider: 'openai',
          base_url: null,
          has_api_key: true,
        },
      ];
      mocks.sourceColumnNames = ['text', 'annotation'];
      render(
        <AnnotationFeature
          host={{
            tabId: 'tab-1',
            analyses: [],
            latestPreview: null,
            latestRunAll: null,
            activeAnalysis: null,
            inputSets: {},
            settings,
            correctionColumns: {},
            setInputSet: mocks.setInputSet,
            setSetting: mocks.setSetting,
            setCorrectionColumn: vi.fn(),
            clearCorrectionColumns: vi.fn(),
            refreshAnalyses: vi.fn(),
          }}
        />,
      );
    };
    const aiSettings = {
      annotationMode: 'ai' as const,
      annotationTargets: { 'source-1': 'annotation' },
      aiProviderConfigurationId: 'provider-1',
      aiProviderType: 'openai' as const,
      aiProviderModels: { 'provider-1': 'gpt-test' },
    };

    it('runs at once into an empty column, with no reminder', async () => {
      const user = userEvent.setup();
      renderAiTab(annotationSettings(aiSettings));

      expect(screen.queryByTestId('annotation-run-target')).not.toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: 'Run' }));
      await waitFor(() => expect(mocks.submitRunAll).toHaveBeenCalledOnce());
      expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    });

    it('asks before filling the empty rows of a column that holds codes, and Cancel stops', async () => {
      const user = userEvent.setup();
      mocks.columnFit = { filled: 1240, notCodes: 0, examples: [] };
      renderAiTab(annotationSettings(aiSettings));

      expect(screen.getByTestId('annotation-run-target')).toHaveTextContent(
        'annotation already holds codes in 1,240 of 2,380 rows. Run will fill only the 1,140 empty rows.',
      );
      await user.click(screen.getByRole('button', { name: 'Run' }));
      const dialog = await screen.findByRole('alertdialog', {
        name: 'Fill the empty rows?',
      });
      expect(dialog).toHaveTextContent('turn on Advanced and change “Which rows to annotate”');
      await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
      expect(mocks.submitRunAll).not.toHaveBeenCalled();

      await user.click(screen.getByRole('button', { name: 'Run' }));
      await user.click(await screen.findByRole('button', { name: 'Fill the empty rows' }));
      await waitFor(() => expect(mocks.submitRunAll).toHaveBeenCalledOnce());
      expect(mocks.submitRunAll.mock.calls[0]?.[0]).toMatchObject({
        processingMode: 'fill_missing',
      });
    });

    it('asks before replacing existing codes when Advanced says every row', async () => {
      const user = userEvent.setup();
      mocks.columnFit = { filled: 1240, notCodes: 0, examples: [] };
      renderAiTab(advancedSettings({ ...aiSettings, aiProcessingMode: 'reprocess_all' }));

      expect(screen.getByTestId('annotation-run-target')).toHaveTextContent(
        'Run will replace them all.',
      );
      await user.click(screen.getByRole('button', { name: 'Run' }));
      await user.click(await screen.findByRole('button', { name: 'Replace the codes' }));
      await waitFor(() => expect(mocks.submitRunAll).toHaveBeenCalledOnce());
      expect(mocks.submitRunAll.mock.calls[0]?.[0]).toMatchObject({
        processingMode: 'reprocess_all',
      });
    });

    it('warns about values that are not codes and only offers to overwrite the whole column', async () => {
      const user = userEvent.setup();
      mocks.columnFit = {
        filled: 30,
        notCodes: 30,
        examples: ['Promise', 'Cuts'],
      };
      renderAiTab(annotationSettings(aiSettings));

      expect(screen.getByTestId('annotation-run-target')).toHaveTextContent(
        'None of the 30 values in annotation are codes in the selected codebook (for example “Promise”, “Cuts”). Check that the right column and codebook are selected: Run would overwrite the whole column.',
      );
      await user.click(screen.getByRole('button', { name: 'Run' }));
      const dialog = await screen.findByRole('alertdialog', {
        name: 'Overwrite the whole column?',
      });
      expect(within(dialog).queryByRole('button', { name: 'Fill the empty rows' })).toBeNull();
      await user.click(
        within(dialog).getByRole('button', {
          name: 'Overwrite the whole column',
        }),
      );
      await waitFor(() => expect(mocks.submitRunAll).toHaveBeenCalledOnce());
      // "Which rows to annotate" says empty rows only, but the whole column is overwritten.
      expect(mocks.submitRunAll.mock.calls[0]?.[0]).toMatchObject({
        processingMode: 'reprocess_all',
      });
    });

    it('says there is nothing to fill when every row holds a code', async () => {
      const user = userEvent.setup();
      mocks.columnFit = { filled: 2380, notCodes: 0, examples: [] };
      renderAiTab(annotationSettings(aiSettings));

      await user.click(screen.getByRole('button', { name: 'Run' }));
      const dialog = await screen.findByRole('alertdialog', {
        name: 'Nothing to fill',
      });
      await user.click(within(dialog).getByRole('button', { name: 'OK' }));
      expect(mocks.submitRunAll).not.toHaveBeenCalled();
    });
  });

  it('sends the defaults of the hidden advanced settings in Basic, and keeps the draft', async () => {
    const user = userEvent.setup();
    mocks.classSelected = true;
    mocks.classRows = [{ class: 'support', description: 'Supports the claim' }];
    mocks.providerConfigurations = [
      {
        id: 'provider-1',
        name: 'OpenAI',
        provider: 'openai',
        base_url: null,
        has_api_key: true,
      },
    ];
    mocks.sourceColumnNames = ['text', 'annotation'];

    render(
      <AnnotationFeature
        host={{
          tabId: 'tab-1',
          analyses: [],
          latestPreview: null,
          latestRunAll: null,
          activeAnalysis: null,
          inputSets: {},
          settings: annotationSettings({
            annotationMode: 'ai',
            annotationTargets: { 'source-1': 'annotation' },
            aiProviderConfigurationId: 'provider-1',
            aiProviderType: 'openai',
            aiProviderModels: { 'provider-1': 'gpt-test' },
            aiPrompt: 'Label stance carefully.',
            aiTemperature: 0.7,
            aiMaxExamplesPerClass: 3,
            aiBatchSize: 50,
            aiProcessingMode: 'reprocess_all',
            aiNotes: 'all',
          }),
          correctionColumns: {},
          setInputSet: mocks.setInputSet,
          setSetting: mocks.setSetting,
          setCorrectionColumn: vi.fn(),
          clearCorrectionColumns: vi.fn(),
          refreshAnalyses: vi.fn(),
        }}
      />,
    );

    expect(screen.getByRole('switch', { name: 'Advanced settings' })).not.toBeChecked();
    await user.click(screen.getByRole('button', { name: 'Preview' }));
    await waitFor(() => expect(mocks.submitPreview).toHaveBeenCalledOnce());
    const previewRequest = mocks.submitPreview.mock.calls[0]?.[0].request;
    expect(previewRequest).toMatchObject({
      instruction: DEFAULT_ANNOTATION_PROMPT,
      temperature: 0,
      max_examples_per_class: 10,
    });
    expect(previewRequest.example_node_id).toBeUndefined();
    // The AI explanation is not an advanced setting: Basic sends it (issue 585).
    expect(previewRequest.notes).toBe('all');

    await user.click(screen.getByRole('button', { name: 'Run' }));
    await waitFor(() => expect(mocks.submitRunAll).toHaveBeenCalledOnce());
    expect(mocks.submitRunAll.mock.calls[0]?.[0]).toMatchObject({
      batchSize: 20,
      processingMode: 'fill_missing',
    });
    // Turning Advanced off sent the defaults without changing the draft.
    expect(mocks.setSetting).not.toHaveBeenCalledWith(
      ANNOTATION_TAB_SETTINGS_KEY,
      expect.stringContaining('"aiPrompt":""'),
    );
  });

  it("starts a new tab with the Project's last model for the provider, and a run records it", async () => {
    const user = userEvent.setup();
    mocks.classSelected = true;
    mocks.classRows = [{ class: 'support', description: 'Supports the claim' }];
    mocks.providerConfigurations = [
      {
        id: 'provider-1',
        name: 'OpenAI',
        provider: 'openai',
        base_url: null,
        has_api_key: true,
      },
    ];
    mocks.sourceColumnNames = ['text', 'annotation'];
    const projectKey = projectAiModelsKey(null, 'workspace-1');
    useAnalysisTabsPresentationStore.setState({
      projectAiModels: { [projectKey]: { 'provider-1': 'model-used-before' } },
    });

    render(
      <AnnotationFeature
        host={{
          tabId: 'tab-2',
          analyses: [],
          latestPreview: null,
          latestRunAll: null,
          activeAnalysis: null,
          inputSets: {},
          // A new tab: no provider or model chosen yet.
          settings: annotationSettings({
            annotationMode: 'ai',
            annotationTargets: { 'source-1': 'annotation' },
          }),
          correctionColumns: {},
          setInputSet: mocks.setInputSet,
          setSetting: mocks.setSetting,
          setCorrectionColumn: vi.fn(),
          clearCorrectionColumns: vi.fn(),
          refreshAnalyses: vi.fn(),
        }}
      />,
    );

    await user.click(screen.getByRole('button', { name: 'Preview' }));
    await waitFor(() => expect(mocks.submitPreview).toHaveBeenCalledOnce());
    expect(mocks.submitPreview.mock.calls[0]?.[0].request).toMatchObject({
      provider_configuration_id: 'provider-1',
      model: 'model-used-before',
    });
    expect(useAnalysisTabsPresentationStore.getState().projectAiModels[projectKey]).toEqual({
      'provider-1': 'model-used-before',
    });
    useAnalysisTabsPresentationStore.setState({ projectAiModels: {} });
  });

  it('starts a new tab with the provider last used, and choosing another records it', async () => {
    const user = userEvent.setup();
    mocks.classSelected = true;
    mocks.classRows = [{ class: 'support', description: 'Supports the claim' }];
    mocks.providerConfigurations = [
      {
        id: 'provider-1',
        name: 'OpenAI',
        provider: 'openai',
        base_url: null,
        has_api_key: true,
      },
      {
        id: 'provider-2',
        name: 'Local',
        provider: 'custom',
        base_url: 'http://x',
        has_api_key: false,
      },
      {
        id: 'provider-3',
        name: 'Claude',
        provider: 'anthropic',
        base_url: null,
        has_api_key: true,
      },
    ];
    mocks.sourceColumnNames = ['text', 'annotation'];
    const projectKey = projectAiModelsKey(null, 'workspace-1');
    useAnalysisTabsPresentationStore.setState({
      // Another Project used provider-2 last; this Project has used none.
      lastAiProviders: { [lastAiProviderKey(null)]: 'provider-2' },
      projectAiProviders: {},
      projectAiModels: { [projectKey]: { 'provider-2': 'local-model' } },
    });

    render(
      <AnnotationFeature
        host={{
          tabId: 'tab-3',
          analyses: [],
          latestPreview: null,
          latestRunAll: null,
          activeAnalysis: null,
          inputSets: {},
          // A new tab: no provider or model chosen yet.
          settings: annotationSettings({
            annotationMode: 'ai',
            annotationTargets: { 'source-1': 'annotation' },
          }),
          correctionColumns: {},
          setInputSet: mocks.setInputSet,
          setSetting: mocks.setSetting,
          setCorrectionColumn: vi.fn(),
          clearCorrectionColumns: vi.fn(),
          refreshAnalyses: vi.fn(),
        }}
      />,
    );

    // Not the first in the list.
    await waitFor(() =>
      expect(screen.getByTestId('selected-provider')).toHaveTextContent('provider-2'),
    );
    // Selecting a provider for a new tab is not a use of it.
    expect(useAnalysisTabsPresentationStore.getState().projectAiProviders).toEqual({});

    // A run is: this Project now has its own last provider.
    await user.click(screen.getByRole('button', { name: 'Preview' }));
    await waitFor(() => expect(mocks.submitPreview).toHaveBeenCalledOnce());
    expect(mocks.submitPreview.mock.calls[0]?.[0].request).toMatchObject({
      provider_configuration_id: 'provider-2',
      model: 'local-model',
    });
    expect(useAnalysisTabsPresentationStore.getState().projectAiProviders).toEqual({
      [projectKey]: 'provider-2',
    });

    await user.click(screen.getByTestId('choose-provider-3'));
    expect(screen.getByTestId('selected-provider')).toHaveTextContent('provider-3');
    expect(useAnalysisTabsPresentationStore.getState().projectAiProviders).toEqual({
      [projectKey]: 'provider-3',
    });
    expect(useAnalysisTabsPresentationStore.getState().lastAiProviders).toEqual({
      [lastAiProviderKey(null)]: 'provider-3',
    });
    useAnalysisTabsPresentationStore.setState({
      projectAiModels: {},
      projectAiProviders: {},
      lastAiProviders: {},
    });
  });

  it('persists manual text-column choices for source and example Data Blocks', async () => {
    const user = userEvent.setup();
    mocks.exampleSelected = true;

    render(
      <AnnotationFeature
        host={{
          tabId: 'tab-1',
          analyses: [],
          latestPreview: null,
          latestRunAll: null,
          activeAnalysis: null,
          inputSets: {},
          settings: advancedSettings({ annotationMode: 'ai' }),
          correctionColumns: {},
          setInputSet: mocks.setInputSet,
          setSetting: mocks.setSetting,
          setCorrectionColumn: vi.fn(),
          clearCorrectionColumns: vi.fn(),
          refreshAnalyses: vi.fn(),
        }}
      />,
    );

    await user.click(screen.getByRole('button', { name: 'Change Data Blocks text column' }));
    expect(screen.getAllByText('Example Data Block')[0]).toBeVisible();
    await user.click(
      screen.getByRole('button', {
        name: 'Change Example Data Block text column',
      }),
    );

    expect(mocks.setSourceColumn).toHaveBeenCalledWith('source-1', 'body');
    expect(mocks.setExampleColumn).toHaveBeenCalledWith('example-1', 'body');
    expect(mocks.persistDocumentColumn.mock.calls).toEqual([
      ['source-1', 'body'],
      ['example-1', 'body'],
    ]);
  });

  it('creates and selects an empty class Data Block from the explicit action', async () => {
    const user = userEvent.setup();

    render(
      <AnnotationFeature
        host={{
          tabId: 'tab-1',
          analyses: [],
          latestPreview: null,
          latestRunAll: null,
          activeAnalysis: null,
          inputSets: {},
          settings: {},
          correctionColumns: {},
          setInputSet: mocks.setInputSet,
          setSetting: vi.fn(),
          setCorrectionColumn: vi.fn(),
          clearCorrectionColumns: vi.fn(),
          refreshAnalyses: vi.fn(),
        }}
      />,
    );

    expect(screen.getByTestId('annotation-node-selector-grid')).toHaveClass(
      '@min-[640px]/annotation-selectors:grid-cols-2',
    );
    expect(screen.getByRole('heading', { name: 'Annotation Data Block', level: 3 })).toHaveClass(
      'mb-3',
    );
    expect(screen.getByRole('heading', { name: 'Codebook', level: 3 })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Create new' }));

    expect(mocks.createSqlDataBlock).toHaveBeenCalledWith(
      ['source-1'],
      'SELECT CAST("text" AS VARCHAR) AS "class", CAST("text" AS VARCHAR) AS "description" FROM "source-1" LIMIT 0',
      'Source_codebook',
    );
    expect(mocks.setInputSet).toHaveBeenCalledWith('classDescriptions', [
      { node_id: 'class-node-1', column: 'class' },
    ]);
  });

  it('offers text and category columns as the annotation column (issue 574)', async () => {
    const user = userEvent.setup();
    mocks.sourceColumnNames = ['text', 'stance', 'year'];
    mocks.sourceColumnTypes = { stance: 'category', year: 'number' };

    render(
      <AnnotationFeature
        host={{
          tabId: 'tab-1',
          analyses: [],
          latestPreview: null,
          latestRunAll: null,
          activeAnalysis: null,
          inputSets: {},
          settings: annotationSettings({ annotationMode: 'manual' }),
          correctionColumns: {},
          setInputSet: mocks.setInputSet,
          setSetting: mocks.setSetting,
          setCorrectionColumn: vi.fn(),
          clearCorrectionColumns: vi.fn(),
          refreshAnalyses: vi.fn(),
        }}
      />,
    );

    await user.click(screen.getByRole('combobox', { name: 'Annotation column' }));
    expect(screen.getByRole('option', { name: /text/ })).toBeInTheDocument();
    expect(screen.queryByRole('option', { name: /year/ })).toBeNull();
    await user.click(screen.getByRole('option', { name: /stance/ }));

    expect(JSON.parse(mocks.setSetting.mock.lastCall?.[1] ?? '{}').annotationTargets).toEqual({
      'source-1': 'stance',
    });
  });

  it('opens the Manual table on a category annotation column (issue 574)', async () => {
    const user = userEvent.setup();
    mocks.sourceColumnNames = ['text', 'stance'];
    mocks.sourceColumnTypes = { stance: 'category' };

    render(
      <AnnotationFeature
        host={{
          tabId: 'tab-1',
          analyses: [],
          latestPreview: null,
          latestRunAll: null,
          activeAnalysis: null,
          inputSets: {},
          settings: annotationSettings({
            annotationMode: 'manual',
            annotationTargets: { 'source-1': 'stance' },
          }),
          correctionColumns: {},
          setInputSet: mocks.setInputSet,
          setSetting: mocks.setSetting,
          setCorrectionColumn: vi.fn(),
          clearCorrectionColumns: vi.fn(),
          refreshAnalyses: vi.fn(),
        }}
      />,
    );

    const start = screen.getByRole('button', { name: 'Start' });
    expect(start).toBeEnabled();
    await user.click(start);
    expect(screen.getByRole('button', { name: 'Close' })).toBeInTheDocument();
  });

  it('creates and selects a new annotation column from the picker dialog', async () => {
    const user = userEvent.setup();

    render(
      <AnnotationFeature
        host={{
          tabId: 'tab-1',
          analyses: [],
          latestPreview: null,
          latestRunAll: null,
          activeAnalysis: null,
          inputSets: {},
          settings: annotationSettings({
            annotationTargets: { 'source-1': 'text' },
          }),
          correctionColumns: {},
          setInputSet: mocks.setInputSet,
          setSetting: mocks.setSetting,
          setCorrectionColumn: vi.fn(),
          clearCorrectionColumns: vi.fn(),
          refreshAnalyses: vi.fn(),
        }}
      />,
    );

    await user.click(screen.getByRole('combobox', { name: 'Annotation column' }));
    await user.click(screen.getByRole('option', { name: 'Start new annotation' }));

    expect(screen.getByRole('heading', { name: 'Create annotation column' })).toBeInTheDocument();
    const columnName = screen.getByRole('textbox', { name: 'Column name' });
    expect(columnName).toHaveValue('');
    expect(columnName).toHaveAttribute('placeholder', 'annotation');
    await user.click(columnName);
    await user.tab();
    expect(columnName).toHaveValue('annotation');
    expect(columnName).toHaveFocus();
    await user.click(screen.getByRole('button', { name: 'Create' }));

    // A new annotation column is a category column (issue 574).
    expect(mocks.addCategoryColumn).toHaveBeenCalledWith('source-1', 'annotation');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: 'Annotation column' })).toHaveTextContent(
      'annotation',
    );
    expect(screen.queryByLabelText('New Column Name')).not.toBeInTheDocument();
    expect(mocks.setSetting.mock.lastCall?.[0]).toBe(ANNOTATION_TAB_SETTINGS_KEY);
    expect(JSON.parse(mocks.setSetting.mock.lastCall?.[1] ?? '{}').annotationTargets).toEqual({
      'source-1': 'annotation',
    });
  });

  it('labels the manual review action Start before opening and Close while open', async () => {
    const user = userEvent.setup();
    mocks.sourceColumnNames = ['text', 'annotation'];

    render(
      <AnnotationFeature
        host={{
          tabId: 'tab-1',
          analyses: [],
          latestPreview: null,
          latestRunAll: null,
          activeAnalysis: null,
          inputSets: {},
          settings: annotationSettings({
            annotationTargets: { 'source-1': 'annotation' },
          }),
          correctionColumns: {},
          setInputSet: mocks.setInputSet,
          setSetting: mocks.setSetting,
          setCorrectionColumn: vi.fn(),
          clearCorrectionColumns: vi.fn(),
          refreshAnalyses: vi.fn(),
        }}
      />,
    );

    await user.click(screen.getByRole('button', { name: 'Start' }));
    expect(mocks.ensureNodeColors).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: 'Close' })).toBeInTheDocument();
  });

  it('lets the open Manual table follow the codebook and annotation column (issue 498)', async () => {
    const user = userEvent.setup();
    mocks.sourceColumnNames = ['text', 'annotation'];
    const host = {
      tabId: 'tab-1',
      analyses: [],
      latestPreview: null,
      latestRunAll: null,
      activeAnalysis: null,
      inputSets: {},
      settings: annotationSettings({
        annotationTargets: { 'source-1': 'annotation' },
      }),
      correctionColumns: {},
      setInputSet: mocks.setInputSet,
      setSetting: mocks.setSetting,
      setCorrectionColumn: vi.fn(),
      clearCorrectionColumns: vi.fn(),
      refreshAnalyses: vi.fn(),
    };

    const { rerender } = render(<AnnotationFeature host={host} />);

    await user.click(screen.getByRole('button', { name: 'Start' }));
    expect(screen.getByTestId('manual-review-snapshot')).toHaveTextContent(
      'source-1:text:annotation:none',
    );

    // A codebook chosen (or created) after Start: no Close and Start needed.
    mocks.classSelected = true;
    rerender(<AnnotationFeature host={{ ...host }} />);
    expect(screen.getByTestId('manual-review-snapshot')).toHaveTextContent(
      'source-1:text:annotation:class-1',
    );
    expect(screen.getByRole('button', { name: 'Close' })).toBeInTheDocument();

    await user.click(screen.getByRole('combobox', { name: 'Annotation column' }));
    await user.click(screen.getByRole('option', { name: 'text' }));
    expect(screen.getByTestId('manual-review-snapshot')).toHaveTextContent(
      'source-1:text:text:class-1',
    );
  });

  it('previews the main Data Block color and aborts Manual Start when persistence fails', async () => {
    const user = userEvent.setup();
    mocks.sourceColumnNames = ['text', 'annotation'];
    mocks.ensureNodeColors.mockRejectedValue(new Error('color write failed'));

    render(
      <AnnotationFeature
        host={{
          tabId: 'tab-1',
          analyses: [],
          latestPreview: null,
          latestRunAll: null,
          activeAnalysis: null,
          inputSets: {},
          settings: annotationSettings({
            annotationTargets: { 'source-1': 'annotation' },
          }),
          correctionColumns: {},
          setInputSet: mocks.setInputSet,
          setSetting: mocks.setSetting,
          setCorrectionColumn: vi.fn(),
          clearCorrectionColumns: vi.fn(),
          refreshAnalyses: vi.fn(),
        }}
      />,
    );

    await user.click(screen.getByRole('button', { name: 'Change Data Blocks color' }));
    expect(mocks.setNodeColor).toHaveBeenCalledWith('source-1', '#dc2626');
    await user.click(screen.getByRole('button', { name: 'Start' }));
    await waitFor(() => expect(mocks.ensureNodeColors).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole('button', { name: 'Close' })).not.toBeInTheDocument();
  });

  it('keeps the dialog open rather than overwriting an existing column', async () => {
    const user = userEvent.setup();

    render(
      <AnnotationFeature
        host={{
          tabId: 'tab-1',
          analyses: [],
          latestPreview: null,
          latestRunAll: null,
          activeAnalysis: null,
          inputSets: {},
          settings: annotationSettings({
            annotationTargets: { 'source-1': 'text' },
          }),
          correctionColumns: {},
          setInputSet: mocks.setInputSet,
          setSetting: mocks.setSetting,
          setCorrectionColumn: vi.fn(),
          clearCorrectionColumns: vi.fn(),
          refreshAnalyses: vi.fn(),
        }}
      />,
    );

    await user.click(screen.getByRole('combobox', { name: 'Annotation column' }));
    await user.click(screen.getByRole('option', { name: 'Start new annotation' }));
    await user.type(screen.getByRole('textbox', { name: 'Column name' }), 'text');
    await user.click(screen.getByRole('button', { name: 'Create' }));

    expect(screen.getByRole('alert')).toHaveTextContent('A column named "text" already exists.');
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(mocks.addCategoryColumn).not.toHaveBeenCalled();
    expect(mocks.setSetting).not.toHaveBeenCalled();
  });

  it('creates correction columns from the Manual toolbar without an example shortcut', async () => {
    const user = userEvent.setup();
    const setCorrectionColumn = vi.fn();
    mocks.sourceColumnNames = ['text', 'annotation', 'review'];

    render(
      <AnnotationFeature
        host={{
          tabId: 'tab-1',
          analyses: [],
          latestPreview: null,
          latestRunAll: null,
          activeAnalysis: null,
          inputSets: {},
          settings: annotationSettings({
            annotationMode: 'manual',
            annotationTargets: { 'source-1': 'annotation' },
          }),
          correctionColumns: { 'source-1': 'review' },
          setInputSet: mocks.setInputSet,
          setSetting: mocks.setSetting,
          setCorrectionColumn,
          clearCorrectionColumns: vi.fn(),
          refreshAnalyses: vi.fn(),
        }}
      />,
    );

    await user.click(screen.getByRole('button', { name: 'Start' }));
    expect(screen.getByText('Correction: review')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Use as example' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Create correction column' }));
    const columnName = screen.getByRole('textbox', {
      name: 'Correction column name',
    });
    expect(columnName).toHaveAttribute('placeholder', 'annotation.correction');
    await user.click(columnName);
    await user.tab();
    expect(columnName).toHaveValue('annotation.correction');
    expect(columnName).toHaveFocus();
    await user.click(screen.getByRole('button', { name: 'Create' }));

    await waitFor(() => {
      expect(setCorrectionColumn).toHaveBeenCalledWith('source-1', 'annotation.correction');
    });
    expect(mocks.addCategoryColumn).toHaveBeenCalledWith('source-1', 'annotation.correction');
  });

  it('clears the persisted correction-column draft with the task results', async () => {
    const user = userEvent.setup();
    const clearCorrectionColumns = vi.fn();
    mocks.sourceColumnNames = ['text', 'annotation', 'review'];

    render(
      <AnnotationFeature
        host={{
          tabId: 'tab-1',
          analyses: [],
          latestPreview: null,
          latestRunAll: null,
          activeAnalysis: null,
          inputSets: {},
          settings: annotationSettings({
            annotationMode: 'ai',
            annotationTargets: { 'source-1': 'annotation' },
          }),
          correctionColumns: { 'source-1': 'review' },
          setInputSet: mocks.setInputSet,
          setSetting: mocks.setSetting,
          setCorrectionColumn: vi.fn(),
          clearCorrectionColumns,
          refreshAnalyses: vi.fn(),
        }}
      />,
    );

    await user.click(screen.getByRole('button', { name: 'Clear' }));

    await waitFor(() => {
      expect(mocks.clearResults).toHaveBeenCalledTimes(1);
      expect(clearCorrectionColumns).toHaveBeenCalledTimes(1);
    });
  });

  it('shows a fatal classified Run All error inline', () => {
    const message = 'The provider rejected the saved credential. Update the API key in Settings.';
    render(
      <AnnotationFeature
        host={{
          tabId: 'tab-1',
          analyses: [],
          latestPreview: null,
          latestRunAll: runAllAnalysis('failed', message),
          activeAnalysis: null,
          inputSets: {},
          settings: annotationSettings({ annotationMode: 'ai' }),
          correctionColumns: {},
          setInputSet: mocks.setInputSet,
          setSetting: mocks.setSetting,
          setCorrectionColumn: vi.fn(),
          clearCorrectionColumns: vi.fn(),
          refreshAnalyses: vi.fn(),
        }}
      />,
    );

    expect(screen.getByRole('alert')).toHaveTextContent(message);
  });

  it('shows durable partial-success counts beside the Annotation result', () => {
    mocks.workspaceNodes = [{ id: 'source-1', color: '#2563eb', shape: [3, 2] }];
    mocks.runAllResult = { failed_row_count: 2, failed_batch_count: 1 };
    render(
      <AnnotationFeature
        host={{
          tabId: 'tab-1',
          analyses: [],
          latestPreview: null,
          latestRunAll: runAllAnalysis('succeeded'),
          activeAnalysis: null,
          inputSets: {},
          settings: annotationSettings({ annotationMode: 'ai' }),
          correctionColumns: {},
          setInputSet: mocks.setInputSet,
          setSetting: mocks.setSetting,
          setCorrectionColumn: vi.fn(),
          clearCorrectionColumns: vi.fn(),
          refreshAnalyses: vi.fn(),
        }}
      />,
    );

    expect(screen.getByRole('status')).toHaveTextContent(
      'Annotation completed with 2 failed rows across 1 failed batch',
    );
    // Failed rows can be the model's doing: the notice points to the checked models.
    expect(screen.getByRole('status')).toHaveTextContent(
      'Not every model has been checked with Wordflow',
    );
    expect(screen.getByText('Run All review table')).toBeInTheDocument();
  });

  it('shows the Example Data Block after Use as example: back from maximised, scrolled and pulsing', async () => {
    const user = userEvent.setup();
    mocks.workspaceNodes = [{ id: 'source-1', color: '#2563eb', shape: [3, 2] }];
    mocks.runAllResult = { failed_row_count: 0, failed_batch_count: 0 };
    useLayoutFocusStore.setState({ maximised: 'analysis' });
    const scrollIntoView = vi.spyOn(window.HTMLElement.prototype, 'scrollIntoView');
    // jsdom has no matchMedia; the scroll asks it about reduced motion.
    vi.stubGlobal(
      'matchMedia',
      vi.fn(() => ({ matches: false })),
    );
    render(
      <AnnotationFeature
        host={{
          tabId: 'tab-1',
          analyses: [],
          latestPreview: null,
          latestRunAll: runAllAnalysis('succeeded'),
          activeAnalysis: null,
          inputSets: {},
          settings: advancedSettings({ annotationMode: 'ai' }),
          correctionColumns: { 'source-1': 'review' },
          setInputSet: mocks.setInputSet,
          setSetting: mocks.setSetting,
          setCorrectionColumn: vi.fn(),
          clearCorrectionColumns: vi.fn(),
          refreshAnalyses: vi.fn(),
        }}
      />,
    );
    const section = screen.getByTestId('annotation-example-section');
    expect(section).not.toHaveAttribute('data-fresh-item');

    await user.click(screen.getByRole('button', { name: 'Use as example' }));

    expect(useLayoutFocusStore.getState().maximised).toBeNull();
    expect(section).toHaveAttribute('data-fresh-item', 'true');
    await waitFor(() => {
      expect(scrollIntoView).toHaveBeenCalled();
    });
    // Like a new upload, it pulses until clicked.
    await user.click(section);
    expect(section).not.toHaveAttribute('data-fresh-item');
    expect(scrollIntoView).toHaveBeenCalledWith({
      block: 'center',
      behavior: 'smooth',
    });
    scrollIntoView.mockRestore();
    vi.unstubAllGlobals();
  });

  describe('AI explanation (issues 430, 585)', () => {
    const host = (overrides: Record<string, unknown>) => ({
      tabId: 'tab-1',
      analyses: [],
      latestPreview: null,
      latestRunAll: null,
      activeAnalysis: null,
      inputSets: {},
      settings: annotationSettings({ annotationMode: 'ai' }),
      correctionColumns: {},
      setInputSet: mocks.setInputSet,
      setSetting: mocks.setSetting,
      setCorrectionColumn: vi.fn(),
      clearCorrectionColumns: vi.fn(),
      refreshAnalyses: vi.fn(),
      ...overrides,
    });
    const runAll = (id: string, state: string, notes: boolean): Analysis => {
      const analysis = runAllAnalysis('succeeded');
      return {
        ...analysis,
        id,
        state,
        request: {
          ...analysis.request,
          source: {
            ...(analysis.request as { source: object }).source,
            ...(notes ? { notes } : {}),
          },
        },
      } as Analysis;
    };

    it.each(['unclear', 'all'] as const)(
      'asks for "%s" explanations in Preview and Run, with Advanced off',
      async (choice) => {
        const user = userEvent.setup();
        mocks.classSelected = true;
        mocks.classRows = [{ class: 'support', description: 'Supports the claim' }];
        mocks.providerConfigurations = [
          {
            id: 'provider-1',
            name: 'OpenAI',
            provider: 'openai',
            base_url: null,
            has_api_key: true,
          },
        ];
        mocks.sourceColumnNames = ['text', 'annotation'];

        render(
          <AnnotationFeature
            host={host({
              settings: annotationSettings({
                annotationMode: 'ai',
                annotationTargets: { 'source-1': 'annotation' },
                aiProviderConfigurationId: 'provider-1',
                aiProviderType: 'openai',
                aiProviderModels: { 'provider-1': 'gpt-test' },
                aiNotes: choice,
              }),
            })}
          />,
        );

        await user.click(screen.getByRole('button', { name: 'Preview' }));
        await waitFor(() => expect(mocks.submitPreview).toHaveBeenCalledOnce());
        const previewRequest = mocks.submitPreview.mock.calls[0]?.[0].request;
        expect(previewRequest.notes).toBe(choice);

        await user.click(screen.getByRole('button', { name: 'Run' }));
        await waitFor(() => expect(mocks.submitRunAll).toHaveBeenCalledOnce());
        expect(mocks.submitRunAll.mock.calls[0]?.[0].source.notes).toBe(choice);
      },
    );

    it('offers the choice beside the Manual / AI switch, in AI mode only', async () => {
      const user = userEvent.setup();
      const view = render(
        <AnnotationFeature
          host={host({ settings: annotationSettings({ annotationMode: 'manual' }) })}
        />,
      );
      expect(screen.queryByRole('combobox', { name: 'AI explanation' })).not.toBeInTheDocument();
      view.unmount();

      render(<AnnotationFeature host={host({})} />);
      // Shown with Advanced off (the host here has it off), and "None" until chosen.
      const choice = screen.getByRole('combobox', { name: 'AI explanation' });
      expect(choice).toHaveTextContent('None');
      expect(screen.getByRole('region', { name: 'Annotation Mode' })).toContainElement(choice);

      await user.click(choice);
      expect(screen.getAllByRole('option').map((option) => option.textContent)).toEqual([
        'None',
        'Unclear cases',
        'All',
      ]);
      await user.click(screen.getByRole('option', { name: 'All' }));

      // Kept with the tab, so the next Preview or Run in it asks the same.
      const saved = mocks.setSetting.mock.calls.findLast(
        ([key]) => key === ANNOTATION_TAB_SETTINGS_KEY,
      );
      expect(JSON.parse(String(saved?.[1]))).toMatchObject({ aiNotes: 'all' });
    });

    it('never shows the explanations as a Review column', () => {
      mocks.workspaceNodes = [{ id: 'source-1', color: '#2563eb', shape: [3, 2] }];
      mocks.runAllResult = { failed_row_count: 0, failed_batch_count: 0 };
      const { rerender } = render(
        <AnnotationFeature host={host({ latestRunAll: runAll('run-notes', 'succeeded', true) })} />,
      );
      // They are shown with the texts (issue 585).
      expect(screen.getByTestId('review-columns').textContent).toBe('text,annotation');

      rerender(
        <AnnotationFeature
          host={host({ latestRunAll: runAll('run-plain', 'succeeded', false) })}
        />,
      );
      expect(screen.getByTestId('review-columns').textContent).toBe('text,annotation');
    });

    it('says once, in an orange message, that a Run without notes removed earlier notes', () => {
      const warning = vi.spyOn(toast, 'warning').mockImplementation(() => 'toast-1');
      mocks.workspaceNodes = [{ id: 'source-1', color: '#2563eb', shape: [3, 2] }];
      const { rerender } = render(
        <AnnotationFeature
          host={host({ latestRunAll: runAll('run-cleared', 'running', false) })}
        />,
      );
      expect(warning).not.toHaveBeenCalled();

      mocks.runAllResult = {
        failed_row_count: 0,
        failed_batch_count: 0,
        note_column: 'annotation___explanation',
        cleared_note_count: 3,
      };
      rerender(
        <AnnotationFeature
          host={host({ latestRunAll: runAll('run-cleared', 'succeeded', false) })}
        />,
      );
      expect(warning).toHaveBeenCalledOnce();
      expect(warning).toHaveBeenCalledWith(
        '3 AI explanations were removed from "annotation___explanation"',
        expect.objectContaining({
          description: expect.stringContaining('delete it in the Data Editor'),
        }),
      );

      // Coming back to the Tab later does not repeat it.
      rerender(
        <AnnotationFeature
          host={host({ latestRunAll: runAll('run-cleared', 'succeeded', false) })}
        />,
      );
      expect(warning).toHaveBeenCalledOnce();
      warning.mockRestore();
    });

    it('stays quiet about a Run that had finished before the Tab was opened', () => {
      const warning = vi.spyOn(toast, 'warning').mockImplementation(() => 'toast-1');
      mocks.workspaceNodes = [{ id: 'source-1', color: '#2563eb', shape: [3, 2] }];
      mocks.runAllResult = {
        failed_row_count: 0,
        failed_batch_count: 0,
        note_column: 'annotation___explanation',
        cleared_note_count: 3,
      };
      render(
        <AnnotationFeature host={host({ latestRunAll: runAll('run-old', 'succeeded', false) })} />,
      );

      expect(screen.getByText('Run All review table')).toBeInTheDocument();
      expect(warning).not.toHaveBeenCalled();
      warning.mockRestore();
    });
  });
});
