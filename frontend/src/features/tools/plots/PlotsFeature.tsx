import { RunError } from '../common/components/RunError';
import HelpIcon from '@/components/help/HelpIcon';
import { Button } from '@/components/ui/button';
import { Tabs as ModeTabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import * as projectApi from '@/features/project/api';
import { mapArrowColumnsToInfo } from '@/features/project/data-view/utils/columnTypes';
import { schemaQuery } from '@/features/project/projectQueries';
import { clearSavedAnalysis, savedAnalysisQuery } from '@/features/project/savedAnalysis';
import * as tasksApi from '@/features/project/tasksApi';
import * as analysesApi from '@/features/tools/common/analysisApi';
import * as plotsApi from '@/features/tools/plots/api';
import { useMutation, useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import { SearchableSelect } from '@/components/ui/searchable-select';
import { getTokenizers } from '../token-frequency/api';
import { isArrowStringField } from '@/lib/arrow/decodeArrowTable';
import { Tabs } from '../common/Tabs';
import { analysisDraftKey } from '../common/analysisDraftStore';
import { matchesAnalysisRequest, useRequestRestoration } from '../common/analysisRequest';
import { AnalysisAction } from '../common/components/AnalysisAction';
import { AnalysisProgress } from '../common/components/AnalysisProgress';
import { AnalysisResultBoundary } from '../common/components/AnalysisResultBoundary';
import { NodeInputsPanel } from '../common/components/NodeInputsPanel';
import { RequestCompatibilityWarning } from '../common/components/RequestCompatibilityWarning';
import { useNodeInputs } from '../common/nodeInputs/useNodeInputs';
import { useAnalysisRecovery } from '../common/useAnalysisRecovery';
import { useTabSettings } from '../common/useTabSettings';
import { PlotParameters, usePlotAdvanced } from './PlotParameters';
import { PlotResults } from './PlotResults';
import {
  plotLabels,
  plotModes,
  plotReady,
  plotScope,
  usePlotMode,
  usePlotState,
} from './plotState';
interface Props {
  base: string;
  nodes: projectApi.ProjectNode[];
  tasks: tasksApi.NativeTask[];
  active: boolean;
  editing?: boolean;
  onCancel: (id: string) => void;
}
export default function PlotsFeature(props: Props) {
  const mode = usePlotMode((s) => s.modes[props.base] ?? 'trends');
  return (
    <div className="flex h-full min-h-0 flex-col gap-2">
      <ModeTabs
        value={mode}
        onValueChange={(value) => {
          if (plotModes.includes(value as plotsApi.PlotMode))
            usePlotMode.getState().setMode(props.base, value as plotsApi.PlotMode);
        }}
      >
        <TabsList data-guidance-stage="setup" aria-label="Plot modes" className="h-auto flex-wrap">
          {plotModes.map((value) => (
            <TabsTrigger key={value} value={value}>
              {plotLabels[value]}
            </TabsTrigger>
          ))}
        </TabsList>
      </ModeTabs>
      <PlotTabs key={mode} {...props} mode={mode} />
    </div>
  );
}
function PlotTabs(props: Props & { mode: plotsApi.PlotMode }) {
  const scope = plotScope(props.base, props.mode);
  const chosen = usePlotState((s) => s.active[scope]);
  return (
    <Tabs
      {...props}
      kind={props.mode}
      label={plotLabels[props.mode]}
      description="Explore a saved snapshot of a Data Block."
      chosen={chosen}
      onActivate={(id) => {
        usePlotState.getState().activate(scope, id);
      }}
      onRemove={(id) => {
        usePlotState.getState().remove(props.base, id);
        usePlotState.getState().activate(scope, '');
      }}
    >
      {(tab) => <PlotTab key={tab.id} {...props} tab={tab} />}
    </Tabs>
  );
}
function PlotTab({
  base,
  nodes,
  tasks,
  active,
  editing = false,
  onCancel,
  mode,
  tab,
}: Props & { mode: plotsApi.PlotMode; tab: analysesApi.Tab }) {
  const cache = useQueryClient();
  const stored = usePlotState((s) => s.drafts[analysisDraftKey(base, tab.id)]);
  const restored = useRequestRestoration(mode, tab.analysis, [base, tab.id]);
  const draft = stored ?? restored.request;
  const update = (next: plotsApi.PlotRequest) => {
    usePlotState.getState().setDraft(base, tab.id, next);
  };
  const id = tab.analysis?.has_result ? tab.analysis.id : null;
  const result = useQuery({
    ...savedAnalysisQuery(cache, base, tab, (id, signal) =>
      plotsApi.getPlotResult(base, id, mode, signal),
    ),
    enabled: active && Boolean(id),
  });
  const recovery = useAnalysisRecovery(base, id);
  const { settings, change } = useTabSettings(base, tab);
  const schema = useQuery({
    ...schemaQuery(base, draft.source),
    enabled: active && Boolean(draft.source.name),
  });
  useEffect(() => {
    if (!schema.data || schema.isFetching || !('groups' in draft)) return;
    const fields = new Set(schema.data.map((column) => column.name));
    const groups = draft.groups.filter((name) => !name || fields.has(name));
    if (groups.length !== draft.groups.length)
      usePlotState.getState().setDraft(base, tab.id, { ...draft, groups });
  }, [schema.data, schema.isFetching, draft, base, tab.id]);
  const picker = useNodeInputs({
    value: draft.source.name ? [{ node_id: draft.source.name }] : [],
    onChange: (next) => {
      update({
        ...draft,
        ...('axis' in draft ? { reference: undefined } : {}),
        source: { schema: 'data', name: next[0]?.node_id ?? '' },
      });
    },
    allNodes: nodes.map((node) => ({
      id: node.table_name,
      name: node.table_name,
      color: node.color,
      document: node.document_column,
      tokenizerModel: null,
    })),
    getColumnInfos: () => mapArrowColumnsToInfo(schema.data ?? []),
    constraints: { maxNodes: 1, preserveColumnSelection: true },
  });
  const advanced = usePlotAdvanced(draft);
  const trend = 'axis' in draft ? draft : null;
  const referenceActive = active && advanced.open && trend?.measure === 'count' && !!trend.axis;
  const graph = useQuery({
    queryKey: ['native', base, 'graph', 'logical'],
    queryFn: ({ signal }) => projectApi.graph(base, signal),
    enabled: referenceActive,
  });
  const candidateNodes = nodes.filter((node) => node.table_name !== draft.source.name);
  const candidateSchemas = useQueries({
    queries: (referenceActive ? candidateNodes : []).map((node) => ({
      ...schemaQuery(base, { schema: 'data', name: node.table_name }),
    })),
  });
  const axisType = schema.data
    ?.find((column) => column.name === trend?.axis)
    ?.field.type.toString();
  const compatible = candidateNodes.filter(
    (_, index) =>
      !!axisType &&
      candidateSchemas[index]?.data?.some(
        (column) => column.name === trend?.axis && column.field.type.toString() === axisType,
      ),
  );
  const parents = new Set(
    graph.data?.edges
      .filter((edge) => edge.target_name === draft.source.name)
      .map((edge) => edge.source_name),
  );
  const parent = compatible.find((node) => parents.has(node.table_name));
  const selectedReference =
    trend?.reference === undefined &&
    (!tab.analysis || restored.request.source.name !== draft.source.name) &&
    parent
      ? { source: { schema: 'data', name: parent.table_name }, words: null }
      : trend?.reference;
  const referenceFields =
    candidateSchemas[
      candidateNodes.findIndex((node) => node.table_name === selectedReference?.source.name)
    ]?.data ?? [];
  const referenceNode = candidateNodes.find(
    (node) => node.table_name === selectedReference?.source.name,
  );
  const tokenizers = useQuery({
    queryKey: ['native', base, 'tokenizers'],
    queryFn: ({ signal }) => getTokenizers(base, signal),
    enabled: referenceActive && Boolean(selectedReference),
    staleTime: Infinity,
  });
  const effective = !trend
    ? draft
    : !advanced.open
      ? {
          ...trend,
          timezone: 'UTC',
          reference: null,
          interval:
            trend.interval.type === 'time'
              ? { ...trend.interval, step: 1 }
              : trend.interval.type === 'numeric'
                ? { ...trend.interval, origin: null }
                : trend.interval,
        }
      : { ...trend, reference: trend.measure === 'count' ? (selectedReference ?? null) : null };
  const referenceControls =
    trend?.measure === 'count' ? (
      <div className="flex flex-wrap items-end gap-3">
        <label>
          Reference Data Block
          <SearchableSelect
            ariaLabel="Reference Data Block"
            value={selectedReference?.source.name ?? ''}
            options={[
              { value: '', label: 'None' },
              ...compatible
                .toSorted(
                  (a, b) => Number(parents.has(b.table_name)) - Number(parents.has(a.table_name)),
                )
                .map((node) => ({ value: node.table_name })),
            ]}
            onChange={(name) =>
              update({
                ...trend,
                reference: name ? { source: { schema: 'data', name }, words: null } : null,
              })
            }
          />
        </label>
        {selectedReference && (
          <>
            <label>
              Count words in
              <SearchableSelect
                ariaLabel="Reference text column"
                value={selectedReference.words?.column ?? ''}
                options={[
                  { value: '', label: 'Use reference row counts only' },
                  ...referenceFields
                    .filter((column) => isArrowStringField(column.field))
                    .map((column) => ({ value: column.name })),
                ]}
                onChange={(column) =>
                  update({
                    ...trend,
                    reference: {
                      ...selectedReference,
                      words: column
                        ? {
                            column,
                            tokenizer:
                              referenceNode?.tokenizer_models?.[column] ?? 'native:plain_words_en',
                          }
                        : null,
                    },
                  })
                }
              />
            </label>
            {selectedReference.words && (
              <label>
                Reference tokeniser
                <SearchableSelect
                  ariaLabel="Reference tokeniser"
                  value={selectedReference.words.tokenizer}
                  options={(tokenizers.data ?? []).map((model) => ({
                    value: model.model_id,
                    label: model.label,
                  }))}
                  onChange={(tokenizer) => {
                    if (selectedReference.words)
                      update({
                        ...trend,
                        reference: {
                          ...selectedReference,
                          words: { ...selectedReference.words, tokenizer },
                        },
                      });
                  }}
                />
              </label>
            )}
            {!parents.has(selectedReference.source.name) && (
              <p className="text-description">
                Check that this reference represents the corpus behind the analysed rows.
              </p>
            )}
          </>
        )}
      </div>
    ) : undefined;
  const running = tasks.find((t) => t.tab_id === tab.id && t.finished_at === null);
  const run = useMutation({
    meta: { reportError: false },
    mutationFn: (request: plotsApi.PlotRequest) => plotsApi.runPlot(base, tab.id, mode, request),
    onSettled: () => cache.invalidateQueries({ queryKey: ['native', base, 'tabs', mode] }),
  });
  const clear = useMutation({
    mutationFn: () => clearSavedAnalysis(cache, base, tab),
  });
  const busy = run.isPending || Boolean(running);
  const matching =
    id &&
    !recovery.failed &&
    !restored.issues.length &&
    matchesAnalysisRequest(
      mode,
      effective,
      result.data?.request_status ?? tab.analysis?.request_status,
    );
  const ready =
    !restored.blocked &&
    nodes.some((n) => n.table_name === draft.source.name) &&
    plotReady(effective) &&
    (!advanced.open || !advanced.error) &&
    (!referenceActive ||
      !selectedReference ||
      compatible.some((node) => node.table_name === selectedReference.source.name));
  return (
    <>
      <section
        aria-label={`${plotLabels[mode]} request`}
        className="space-y-3 rounded-lg border border-surface-border p-3"
      >
        <h1 className="flex items-center gap-2 font-semibold">
          {plotLabels[mode]} Analysis{' '}
          <HelpIcon targetKey="analysis.plots.parameters" label="Plots help" />
        </h1>
        <NodeInputsPanel
          {...picker}

          title="Plot input"
          maxNodes={1}
          inputOrder={draft.source.name ? [draft.source.name] : []}
          onAddNodes={picker.addNodes}
          onRemoveNode={picker.removeNode}
          onClear={picker.clear}
          onColumnChange={picker.setColumn}
          showColumnPicker={false}
          unavailableNodes={
            draft.source.name && !nodes.some((n) => n.table_name === draft.source.name)
              ? [{ id: draft.source.name, name: draft.source.name }]
              : []
          }
        />
        <PlotParameters
          active={active}
          base={base}
          draft={draft}
          fields={(schema.data ?? []).map((c) => c.field)}
          onChange={update}
          advancedMode={advanced}
          referenceControls={referenceControls}
        />
        <RequestCompatibilityWarning
          issues={restored.issues}
          onReset={() => restored.reset(update)}
          resetDone={!restored.blocked}
        />
        <div className="flex flex-wrap gap-2">
          <AnalysisAction
            reason={
              editing
                ? 'Finish Table editing before running an analysis.'
                : busy
                  ? 'This analysis is already running.'
                  : !ready
                    ? 'Choose the required input and columns first.'
                    : matching
                      ? 'These settings already have saved results. Change the parameters or clear results to run again.'
                      : undefined
            }
            onClick={() => {
              update(draft);
              run.mutate(effective);
            }}
          >
            {recovery.failed || (id && restored.issues.length > 0) ? 'Rerun' : 'Run'}
          </AnalysisAction>
          <Button
            variant="ghost"
            disabled={editing || busy || clear.isPending || !id}
            onClick={() => {
              clear.mutate();
            }}
          >
            Clear results
          </Button>
          <HelpIcon targetKey="analysis.plots.parameters" label="About Run and Clear results" />
        </div>
      </section>
      <RunError
        tabId={tab.id}
        name="Plots"
        tasks={tasks}
        error={run.error}
        active={active}
        busy={busy}
      />
      {busy ? (
        <AnalysisProgress
          name={tab.name}
          task={running}
          onCancel={
            running
              ? () => {
                  onCancel(running.id);
                }
              : undefined
          }
        />
      ) : id && (!result.data || result.isError) ? (
        <AnalysisProgress
          name={tab.name}
          message={result.isError ? 'Could not load results.' : 'Loading results…'}
          error={result.isError}
          onRetry={
            result.isError
              ? () => {
                  void result.refetch();
                }
              : undefined
          }
        />
      ) : id && result.data ? (
        <AnalysisResultBoundary
          base={base}
          analysisId={id}
          name={tab.name}
          onError={recovery.onRenderError}
          onReset={recovery.reset}
        >
          <PlotResults
            key={id}
            base={base}
            mode={mode}
            result={result.data}
            active={active}
            editing={editing}
            settings={settings}
            onSettings={change}
          />
        </AnalysisResultBoundary>
      ) : null}
    </>
  );
}
