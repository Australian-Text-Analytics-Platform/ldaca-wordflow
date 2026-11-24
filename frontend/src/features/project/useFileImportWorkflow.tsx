import { useMutation, useQueryClient, useIsMutating } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import * as local from './filesApi';
import * as remote from '@/features/server/api';
import { getPreferences, patchPreferences } from '@/features/preferences/preferences';
import { selectedPdfs, usePdfCloudConsent } from './PdfCloudConsent';
import { FileImportSelection } from './FileImportSelection';
import { ImportReport } from './ImportReport';
import { OperationError } from './OperationError';
import { Button } from '@/components/ui/button';
import type { NativeTask } from './tasksApi';

type FileImportHost = { base: string; server?: { base: string; projectId: string } };
type Selection = NonNullable<local.FileImportRequest['selected']>[number];
type Prepared = {
  id: string;
  host: FileImportHost;
  paths: string[];
  plan: local.FileImportPlan;
  sample?: { id: string; commit: string; paths: string[] };
  excludeTexts?: boolean;
  onlyTexts?: boolean;
  collection?: boolean;
};
const textFormats = new Set(['txt', 'text', 'md', 'rst', 'log']);
export const isTextInput = (name: string) =>
  textFormats.has(name.split('.').at(-1)?.toLowerCase() ?? '');
const isImportTask = (task: NativeTask) =>
  task.label === 'Import local data' ||
  task.label === 'Import sample data' ||
  task.label.startsWith('Import PDF') ||
  task.label.startsWith('Import data including PDFs');

/** The shared import lifecycle; each request carries its original project/host. */
export function useFileImportWorkflow({
  host,
  tasks,
  active,
  source,
}: {
  source?: 'samples';
  host: FileImportHost;
  tasks: NativeTask[];
  active: boolean;
}) {
  const consent = usePdfCloudConsent();
  const sampleHandles = useRef(new Map<string, string>());
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    const handles = sampleHandles.current;
    const release = () => {
      mounted.current = false;
      for (const [id, base] of handles) void local.discardSamples(base, id).catch(() => undefined);
      handles.clear();
    };
    const restore = () => {
      mounted.current = true;
    };
    window.addEventListener('pagehide', release);
    window.addEventListener('pageshow', restore);
    return () => {
      window.removeEventListener('pagehide', release);
      window.removeEventListener('pageshow', restore);
      release();
    };
  }, []);
  function discard(prepared: Prepared) {
    if (prepared.sample) {
      sampleHandles.current.delete(prepared.sample.id);
      void local.discardSamples(prepared.host.base, prepared.sample.id).catch(() => undefined);
    }
  }
  const cache = useQueryClient();
  const [plans, setPlans] = useState<Prepared[]>([]);
  const [taskId, setTaskId] = useState<string>();
  const [result, setResult] = useState<local.FileImportResult>();
  const [last, setLast] = useState<Prepared>();
  const pendingImports = useIsMutating({ mutationKey: [host.base, 'local-file-import'] });
  const imported = useMutation({
    meta: { reportError: false },
    mutationKey: [host.base, 'local-file-import'],
    mutationFn: async ({
      prepared,
      selected,
    }: {
      prepared: Prepared;
      selected?: local.FileImportRequest['selected'];
    }) => {
      const { host: target, paths, plan } = prepared;
      const acknowledged = selectedPdfs(plan, selected).length > 0;
      if (prepared.sample) {
        sampleHandles.current.delete(prepared.sample.id);
        return local.importSamples(
          target.base,
          {
            preparation: prepared.sample.id,
            selected,
            cloud_upload_acknowledged: acknowledged,
          },
          setTaskId,
        );
      }
      return target.server
        ? remote.importFiles(
            target.server.base,
            target.server.projectId,
            paths,
            selected ?? undefined,
            acknowledged,
            setTaskId,
          )
        : local.importFiles(
            target.base,
            { paths, selected, ...(acknowledged ? { cloud_upload_acknowledged: true } : {}) },
            setTaskId,
          );
    },
    onSuccess: (next, { prepared }) => {
      setResult(next);
      setLast(prepared);
      if (prepared.sample) return;
      const history = [...new Set([...prepared.paths, ...getPreferences().recentDataFiles])].slice(
        0,
        10,
      );
      void patchPreferences({ recentDataFiles: history }).catch(() => undefined);
      void cache.invalidateQueries({ queryKey: [prepared.host.base, 'local-file-metadata'] });
    },
  });
  async function publish(prepared: Prepared, selected?: local.FileImportRequest['selected']) {
    if (await consent.confirm(prepared.plan, selected)) {
      setLast(prepared);
      setResult(undefined);
      setTaskId(undefined);
      imported.mutate({ prepared, selected });
    } else discard(prepared);
  }
  const inspected = useMutation({
    meta: { reportError: false },
    mutationFn: async (input: {
      host: FileImportHost;
      paths: string[];
      excludeTexts?: boolean;
      onlyTexts?: boolean;
      collection?: boolean;
      sampleCommit?: string;
      retrySelected?: Selection[];
    }) => {
      const target = input.host;
      if (input.sampleCommit) {
        const result = await local.prepareSamples(target.base, {
          commit: input.sampleCommit,
          file_paths: input.paths,
        });
        if (!mounted.current) {
          void local.discardSamples(target.base, result.id).catch(() => undefined);
          return null;
        }
        sampleHandles.current.set(result.id, target.base);
        return {
          ...input,
          id: crypto.randomUUID(),
          plan: result.plan,
          sample: { id: result.id, commit: input.sampleCommit, paths: input.paths },
        };
      }
      const plan = target.server
        ? await remote.inspectImport(target.server.base, target.server.projectId, input.paths)
        : await local.inspectFileImport(target.base, { paths: input.paths });
      return {
        ...input,
        id: crypto.randomUUID(),
        plan: input.collection ? { ...plan, collection: true } : plan,
      };
    },
    onSuccess: (prepared) => {
      if (!prepared) return;
      const retrySelected = prepared.retrySelected;
      if (retrySelected) {
        const selected = prepared.plan.files.flatMap<Selection>((file) => {
          const issues = retrySelected.filter(
            (item) =>
              item.path === file.path ||
              (/\.zip$/i.test(item.path) &&
                file.path.startsWith(`${item.path.replace(/\.zip$/i, '')}/`)),
          );
          if (!issues.length) return [];
          return file.sheets.length
            ? file.sheets
                .filter((sheet) =>
                  issues.some((item) => item.sheet == null || item.sheet === sheet),
                )
                .map((sheet) => ({ path: file.path, sheet }))
            : [{ path: file.path, sheet: null }];
        });
        if (selected.length) void publish(prepared, selected);
        else discard(prepared);
        return;
      }
      // A missing member fails the complete text output, including texts inside ZIPs.
      if (prepared.excludeTexts) {
        prepared = {
          ...prepared,
          plan: {
            ...prepared.plan,
            files: prepared.plan.files.filter((file) => !textFormats.has(file.format)),
          },
        };
      }
      if (prepared.onlyTexts)
        prepared = {
          ...prepared,
          plan: {
            ...prepared.plan,
            files: prepared.plan.files.filter((file) => textFormats.has(file.format)),
          },
        };
      if ((prepared.excludeTexts || prepared.onlyTexts) && !prepared.plan.files.length) return;
      if (local.needsFileImportSelection(prepared.plan))
        setPlans((before) => [...before, prepared]);
      else
        void publish(
          prepared,
          prepared.excludeTexts || prepared.onlyTexts
            ? prepared.plan.files.flatMap<Selection>((file) =>
                file.sheets.length
                  ? file.sheets.map((sheet) => ({ path: file.path, sheet }))
                  : [{ path: file.path, sheet: null }],
              )
            : undefined,
        );
    },
  });
  function start(
    paths: string[],
    options?: { excludeTexts?: boolean; onlyTexts?: boolean; collection?: boolean },
  ) {
    const unique = [...new Set(paths.filter((path) => path.trim()))];
    if (unique.length) inspected.mutate({ host, paths: unique, ...options });
  }
  function startSamples(commit: string, paths: string[]) {
    if (paths.length) inspected.mutate({ host, paths, sampleCommit: commit });
  }
  const error = imported.error;
  const accepted =
    error && typeof error === 'object' && 'taskId' in error ? String(error.taskId) : taskId;
  const task = accepted
    ? tasks.find((item) => item.id === accepted)
    : tasks.filter(isImportTask).sort((a, b) => b.created_at - a.created_at)[0];
  const report = imported.isPending
    ? undefined
    : (result?.report ?? (task?.finished_at != null ? task.import_report : undefined));
  function retrySelection(): Selection[] {
    if (!last) return [];
    const failed = report?.items.filter(
      (item) =>
        (item.outcome === 'failed' || item.outcome === 'not_started') &&
        item.error?.code !== 'ocr_submission_unknown',
    );
    if (!failed?.length) return [];
    const selected = last.plan.files.flatMap<Selection>((file) => {
      const issues = failed.filter(
        (item) =>
          item.source === file.path ||
          (textFormats.has(file.format) &&
            (item.source === last.plan.text_name ||
              (!!last.sample && file.path.startsWith(`${item.source}/`)))),
      );
      return issues.length
        ? file.sheets.length
          ? file.sheets
              .filter((sheet) => issues.some((item) => item.sheet == null || item.sheet === sheet))
              .map((sheet) => ({ path: file.path, sheet }))
          : [{ path: file.path, sheet: null }]
        : [];
    });
    if (last.sample) {
      for (const item of failed) {
        if (
          last.sample.paths.includes(item.source) &&
          !selected.some((selection) => selection.path === item.source)
        )
          selected.push({ path: item.source, sheet: item.sheet });
      }
    }
    return selected;
  }
  const retryable = retrySelection();
  const current = plans[0];
  const busy = inspected.isPending || pendingImports > 0;
  const feedback = (
    <>
      {consent.dialog}
      {current && (
        <FileImportSelection
          key={current.id}
          plan={current.plan}
          sample={!!current.sample}
          onCancel={() => {
            discard(current);
            setPlans((before) => before.slice(1));
          }}
          onImport={(selected) => {
            void publish(current, selected);
            setPlans((before) => before.slice(1));
          }}
        />
      )}
      <div
        data-task-label={
          active
            ? source === 'samples'
              ? 'Download sample data'
              : 'Prepare data import'
            : undefined
        }
      >
        {inspected.error && (
          <OperationError
            title={source === 'samples' ? 'Could not download samples' : 'Could not inspect files'}
            error={
              tasks.find((task) => task.id === (inspected.error as { taskId?: string }).taskId)
                ?.error ?? inspected.error
            }
            onRetry={() => inspected.variables && inspected.mutate(inspected.variables)}
          />
        )}
      </div>
      <div
        data-task-id={active ? task?.id : undefined}
        data-task-label={active ? (task?.label ?? 'Import local data') : undefined}
      >
        {!imported.isPending && error && (
          <OperationError
            title={source === 'samples' ? 'Could not import samples' : 'Could not import files'}
            error={task?.state === 'failed' ? (task.error ?? error) : error}
          />
        )}
      </div>
      <ImportReport report={report} />
      {retryable.length > 0 && last && !busy && (
        <Button
          variant="outline"
          onClick={() => {
            if (last?.sample) {
              const paths = last.sample.paths.filter((path) =>
                retryable.some(
                  (item) =>
                    item.path === path || item.path.startsWith(`${path.replace(/\.zip$/i, '')}/`),
                ),
              );
              if (paths.length)
                inspected.mutate({
                  host: last.host,
                  paths,
                  sampleCommit: last.sample.commit,
                  retrySelected: retryable,
                });
            } else if (last) void publish(last, retryable);
          }}
        >
          Retry failed outputs
        </Button>
      )}
      {busy && (
        <p role="status" className="text-body-secondary text-description">
          Importing files… Follow progress or cancel in Tasks.
        </p>
      )}
    </>
  );
  return { start, startSamples, feedback, busy };
}
