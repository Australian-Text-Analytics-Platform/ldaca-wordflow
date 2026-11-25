import { RunError } from '../common/components/RunError';
import HelpIcon from '@/components/help/HelpIcon';
import { Button } from '@/components/ui/button';
import * as projectApi from '@/features/project/api';
import { mapArrowColumnsToInfo } from '@/features/project/data-view/utils/columnTypes';
import { schemaQuery } from '@/features/project/projectQueries';
import { clearSavedAnalysis, savedAnalysisQuery } from '@/features/project/savedAnalysis';
import * as tasksApi from '@/features/project/tasksApi';
import * as analysesApi from '@/features/tools/common/analysisApi';
import * as quotationApi from '@/features/tools/quotation/api';
import { isArrowStringField } from '@/lib/arrow/decodeArrowTable';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Tabs } from '../common/Tabs';
import { analysisDraftKey } from '../common/analysisDraftStore';
import { matchesAnalysisRequest, useRequestRestoration } from '../common/analysisRequest';
import { AnalysisAction } from '../common/components/AnalysisAction';
import { AnalysisProgress } from '../common/components/AnalysisProgress';
import { AnalysisResultBoundary } from '../common/components/AnalysisResultBoundary';
import { NodeInputsPanel } from '../common/components/NodeInputsPanel';
import { RequestCompatibilityWarning } from '../common/components/RequestCompatibilityWarning';
import { useNodeInputs } from '../common/nodeInputs/useNodeInputs';
import { useAnalysisPreview } from '../common/useAnalysisPreview';
import { useAnalysisRecovery } from '../common/useAnalysisRecovery';
import { useNodePreferences } from '../common/useNodePreferences';
import { useTabSettings } from '../common/useTabSettings';
import { GREY, VIZ_PALETTE } from '../common/vizPalette';
import { QuotationResults } from './QuotationResults';
import { emptyQuotation, useQuotationState } from './quotationState';
interface Props {
  base: string;
  nodes: projectApi.ProjectNode[];
  tasks: tasksApi.NativeTask[];
  active: boolean;
  editing?: boolean;
  onCancel: (id: string) => void;
}
export default function QuotationFeature(props: Props) {
  const chosen = useQuotationState((s) => s.active[props.base]);
  return (
    <Tabs
      {...props}
      kind="quotation"
      label="Quotation"
      description="Extract quotations, speakers and reporting verbs from English documents."
      chosen={chosen}
      onActivate={(id) => {
        useQuotationState.getState().activate(props.base, id);
      }}
      onRemove={(id) => {
        useQuotationState.getState().remove(props.base, id);
      }}
    >
      {(tab) => <QuotationTab key={tab.id} {...props} tab={tab} />}
    </Tabs>
  );
}
function QuotationTab({
  base,
  nodes,
  tasks,
  active,
  editing = false,
  onCancel,
  tab,
}: Props & { tab: analysesApi.Tab }) {
  const cache = useQueryClient();
  const savePreference = useNodePreferences(base);
  const key = analysisDraftKey(base, tab.id);
  const analysisId =
    tab.analysis?.has_result || tab.analysis?.quotation_partial ? tab.analysis.id : null;
  const result = useQuery({
    ...savedAnalysisQuery(cache, base, tab, (id, signal) =>
      quotationApi.getQuotationResult(base, id, signal),
    ),
    enabled: active && Boolean(analysisId),
  });
  const recovery = useAnalysisRecovery(base, analysisId);
  const stored = useQuotationState((s) => s.drafts[key]);
  const localPreview = useQuotationState((s) => s.previews[key]);
  const discardPreview = useQuotationState((state) => state.discardPreview);
  const preview = useAnalysisPreview(base, tab.id, active, localPreview, discardPreview);
  const clearPreview = preview.clear;
  const restored = useRequestRestoration('quotation', tab.analysis, [base, tab.id]);
  const draft = stored ?? restored.request;
  const submitted = preview.submitted;
  const update = (value: quotationApi.QuotationRequest) => {
    useQuotationState.getState().setDraft(base, tab.id, value);
  };
  const view = submitted ? 'preview' : 'saved';
  const schema = useQuery({
    ...schemaQuery(base, draft.input.source),
    enabled: active && Boolean(draft.input.source.name),
  });
  const picker = useNodeInputs({
    value: draft.input.source.name
      ? [{ node_id: draft.input.source.name, column: draft.input.column }]
      : [],
    onChange: (next) => {
      update(
        next[0]
          ? {
              input: {
                source: { schema: 'data', name: next[0].node_id },
                column: next[0].column ?? '',
              },
            }
          : emptyQuotation,
      );
    },
    allNodes: nodes.map((node) => ({
      id: node.table_name,
      name: node.table_name,
      color: node.color,
      document: node.document_column,
      tokenizerModel: null,
    })),
    getColumnInfos: () => mapArrowColumnsToInfo(schema.data ?? []),
    constraints: { maxNodes: 1, fieldPredicate: isArrowStringField, preserveColumnSelection: true },
  });
  const { settings, change } = useTabSettings(base, tab);
  const color =
    nodes.find((node) => node.table_name === draft.input.source.name)?.color ??
    (typeof settings.color === 'string' ? settings.color : (VIZ_PALETTE[0] ?? GREY));
  const captured = {
    input: { ...draft.input, column: picker.nodeColumnSelections[0]?.column ?? draft.input.column },
  };
  const ready =
    !restored.blocked &&
    Boolean(
      captured.input.source.schema &&
      captured.input.column &&
      nodes.some((node) => node.table_name === captured.input.source.name),
    );
  const running = tasks.find((task) => task.tab_id === tab.id && task.finished_at === null);
  const run = useMutation({
    meta: { reportError: false },
    mutationFn: (request: quotationApi.QuotationRequest) =>
      quotationApi.runQuotation(base, tab.id, request),
    onSettled: () => cache.invalidateQueries({ queryKey: ['native', base, 'tabs', 'quotation'] }),
  });
  const resume = useMutation({
    meta: { reportError: false },
    mutationFn: (request: quotationApi.QuotationRequest) =>
      quotationApi.resumeQuotation(base, tab.id, request),
    onSettled: () => cache.invalidateQueries({ queryKey: ['native', base, 'tabs', 'quotation'] }),
  });
  const busy = run.isPending || resume.isPending || Boolean(running);
  const executionTask =
    running ??
    (run.isPending
      ? tasks.find((task) => task.tab_id === tab.id && task.created_at >= run.submittedAt)
      : undefined);
  const clear = useMutation({
    mutationFn: () => clearSavedAnalysis(cache, base, tab),
  });
  return (
    <>
      <section
        aria-label="Quotation request"
        className="space-y-3 rounded-lg border border-surface-border p-3"
      >
        <h1 className="flex items-center gap-2 font-semibold">
          Quotation Analysis{' '}
          <HelpIcon targetKey="analysis.quotation.parameters" label="Quotation parameters help" />
        </h1>
        {analysisId && !result.data && !stored && !tab.analysis?.request && !result.isError ? (
          <p role="status">Loading saved settings…</p>
        ) : (
          <>
            <NodeInputsPanel
              {...picker}

              title="Quotation input"
              maxNodes={1}
              inputOrder={draft.input.source.name ? [draft.input.source.name] : []}
              onAddNodes={picker.addNodes}
              onRemoveNode={picker.removeNode}
              onClear={picker.clear}
              onColumnChange={(name, column) => {
                picker.setColumn(name, column);
                savePreference(name, { preference: 'document_column', value: column || null });
              }}
              nodeColors={{ [draft.input.source.name]: color }}
              onNodeColorChange={(name, color) => {
                savePreference(name, { preference: 'color', value: color });
              }}
              unavailableNodes={
                draft.input.source.name &&
                !nodes.some((node) => node.table_name === draft.input.source.name)
                  ? [
                      {
                        id: draft.input.source.name,
                        name: draft.input.source.name,
                        column: draft.input.column,
                      },
                    ]
                  : []
              }
            />
            <p className="text-label-secondary text-description">
              Built-in English extractor · The pinned language model is downloaded on first use and
              reused offline.
            </p>
            {result.data?.partial && (
              <p role="status" className="text-description">
                {result.data.partial.checked_texts} of {result.data.partial.total_texts} distinct
                texts checked. Completed batches are saved. Resume skips checked texts; Run starts
                fresh.
              </p>
            )}
            <RequestCompatibilityWarning
              issues={restored.issues}
              onReset={() => restored.reset(update)}
              resetDone={!restored.blocked}
            />
            <div className="flex flex-wrap items-center gap-2">
              <AnalysisAction
                data-guidance-stage={undefined}
                reason={
                  editing
                    ? 'Finish Table editing before running an analysis.'
                    : busy
                      ? 'This analysis is already running.'
                      : !ready
                        ? 'Choose the required inputs and search settings first.'
                        : tab.analysis?.has_result &&
                            !recovery.failed &&
                            restored.issues.length === 0 &&
                            matchesAnalysisRequest(
                              'quotation',
                              captured,
                              result.data?.analysis.request_status ?? tab.analysis.request_status,
                            )
                          ? 'These settings already have saved results. Change the parameters or clear results to run again.'
                          : undefined
                }
                onClick={() => {
                  update(captured);
                  clearPreview();
                  run.mutate(captured);
                }}
              >
                {recovery.failed || (analysisId && restored.issues.length > 0) ? 'Rerun' : 'Run'}
              </AnalysisAction>
              {tab.analysis?.quotation_partial && (
                <AnalysisAction
                  reason={
                    busy
                      ? 'This analysis is already running.'
                      : editing
                        ? 'Finish Table editing first.'
                        : !matchesAnalysisRequest(
                              'quotation',
                              captured,
                              tab.analysis.request_status,
                            )
                          ? 'Settings changed. Start a fresh Run.'
                          : undefined
                  }
                  onClick={() => {
                    clearPreview();
                    resume.mutate(captured);
                  }}
                >
                  Resume
                </AnalysisAction>
              )}
              <Button
                variant="ghost"
                disabled={
                  editing ||
                  busy ||
                  Boolean(running) ||
                  clear.isPending ||
                  (!analysisId && !submitted)
                }
                onClick={() => {
                  update(captured);
                  clearPreview();
                  if (analysisId) clear.mutate();
                }}
              >
                Clear results
              </Button>
              <AnalysisAction
                variant="outline"
                reason={
                  editing
                    ? 'Finish Table editing before previewing.'
                    : busy
                      ? 'Wait for Run to finish, or cancel it first.'
                      : !ready
                        ? 'Choose the required inputs and search settings first.'
                        : matchesAnalysisRequest(
                              'quotation',
                              captured,
                              result.data?.analysis.request_status,
                            )
                          ? 'These settings already have saved results. Change the request or clear results to preview again.'
                          : undefined
                }
                onClick={() => {
                  preview.submit(captured);
                }}
              >
                Preview
              </AnalysisAction>
              <HelpIcon
                targetKey="analysis.quotation.workflow"
                label="About Preview, Run and Clear results"
              />
            </div>
          </>
        )}
      </section>
      <RunError
        tabId={tab.id}
        name="Quotation"
        tasks={tasks}
        error={run.error ?? resume.error}
        active={active}
        busy={busy}
      />
      {busy && (
        <AnalysisProgress
          name={tab.name}
          task={executionTask}
          message={executionTask?.state === 'succeeded' ? 'Loading results…' : undefined}
          onCancel={
            running
              ? () => {
                  onCancel(running.id);
                }
              : undefined
          }
        />
      )}
      {view === 'saved' && analysisId && (!result.data || result.isError) ? (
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
      ) : submitted || result.data ? (
        <AnalysisResultBoundary
          base={base}
          analysisId={view === 'saved' ? analysisId : null}
          name={tab.name}
          onError={recovery.onRenderError}
          onReset={recovery.reset}
        >
          <QuotationResults
            base={base}
            tab={tab}
            active={active}
            submitted={submitted}
            draft={captured}
            result={result.data ?? undefined}
            view={view}
            stopped={false}
            settings={settings}
            onSettings={change}
            color={color}
            onCancelPreview={clearPreview}
            editing={editing}
          />
        </AnalysisResultBoundary>
      ) : null}
    </>
  );
}
