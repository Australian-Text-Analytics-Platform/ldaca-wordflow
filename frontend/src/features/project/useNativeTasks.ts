import * as tasksApi from '@/features/project/tasksApi';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { refreshProjectQueries, type ChangeScope } from './projectChanges';
import { reportProjectError } from './projectErrors';
import { reconcileProjectRenames } from './reconcileRenames';
import { useServer } from '@/features/server/context';
import { subscribeProjectEvents, type ProjectEventHandlers } from '@/features/server/events';

function latestTasks(previous: tasksApi.TaskSnapshot | undefined, next: tasksApi.TaskSnapshot) {
  return previous && previous.revision > next.revision ? previous : next;
}
export function useNativeTasks(base: string) {
  const cache = useQueryClient();
  const server = useServer();
  const serverBase = server?.base;
  const serverProjectId = server?.status.project_id;
  const [reconnecting, setReconnecting] = useState(false);
  const key = ['native', base, 'tasks'];
  const tasks = useQuery({
    queryKey: key,
    queryFn: async ({ signal, queryKey }) => {
      const snapshot = await tasksApi.getTasks(base, signal);
      return latestTasks(cache.getQueryData(queryKey), snapshot);
    },
    meta: { reportError: false },
    staleTime: Infinity,
  });
  useEffect(() => {
    const queryKey = ['native', base, 'tasks'];
    let revision = -1;
    const observed = new Set<string>();
    let disposed = false;
    let pending: ChangeScope | null = null;
    let refreshing = false;
    function refresh(change: ChangeScope) {
      if (change.renames?.length) reconcileProjectRenames(base, change.renames, change.id);
      pending = {
        all: pending?.all === true || change.all === true,
        objects: [...(pending?.objects ?? []), ...(change.objects ?? [])],
        resources: [...new Set([...(pending?.resources ?? []), ...(change.resources ?? [])])],
        analysis_ids: [
          ...new Set([...(pending?.analysis_ids ?? []), ...(change.analysis_ids ?? [])]),
        ],
      };
      if (refreshing) return;
      refreshing = true;
      queueMicrotask(() => {
        void (async () => {
          try {
            while (pending && !disposed) {
              const next = pending;
              pending = null;
              await refreshProjectQueries(cache, base, next);
            }
          } finally {
            refreshing = false;
          }
        })();
      });
    }
    function observe(next: tasksApi.TaskSnapshot) {
      if (next.revision <= revision) return;
      const retained = new Set(next.tasks.map((task) => task.id));
      for (const id of observed) if (!retained.has(id)) observed.delete(id);
      const initial = revision === -1;
      revision = next.revision;
      for (const task of next.tasks) {
        if (task.finished_at === null || observed.has(task.id)) continue;
        observed.add(task.id);
        if (initial) continue;
        if (task.state === 'succeeded' && task.notice) {
          const notify = task.import_report?.items.some((item) => item.outcome === 'failed')
            ? toast.warning
            : toast.info;
          notify(task.label, { description: task.notice, id: `task-${base}-${task.id}` });
        }
        const visibleOwner = Array.from(
          document.querySelectorAll<HTMLElement>(
            '[data-task-owner], [data-task-label], [data-task-id]',
          ),
        ).some(
          (element) =>
            (element.dataset.taskId === task.id ||
              (task.tab_id
                ? element.dataset.taskOwner === task.tab_id
                : element.dataset.taskLabel === task.label)) &&
            element.getClientRects().length > 0,
        );
        if (task.state === 'failed' && task.error && !visibleOwner)
          reportProjectError(task.error, task.label, `task-${base}-${task.id}`, task.id);
      }
    }
    const initial = cache.getQueryData<tasksApi.TaskSnapshot>(queryKey);
    if (initial) observe(initial);
    // HTTP, SSE and cancellation responses all update the same query authority.
    const unsubscribe = cache.getQueryCache().subscribe((event) => {
      const [host, connection, resource] = event.query.queryKey as readonly unknown[];
      if (host === 'native' && connection === base && resource === 'tasks') {
        const snapshot = event.query.state.data as tasksApi.TaskSnapshot | undefined;
        if (snapshot) observe(snapshot);
      }
    });
    const handlers: ProjectEventHandlers = {
      tasks: (data) => {
        const next = JSON.parse(data) as tasksApi.TaskSnapshot;
        cache.setQueryData<tasksApi.TaskSnapshot>(queryKey, (old) => latestTasks(old, next));
        setReconnecting(false);
      },
      change: (data) => refresh(JSON.parse(data) as ChangeScope),
      reset: () => refresh({ all: true }),
      error: () => setReconnecting(true),
    };
    const stop =
      serverBase !== undefined && serverProjectId
        ? subscribeProjectEvents(serverBase, serverProjectId, handlers)
        : (() => {
            const events = new EventSource(`${base}/api/project/events`);
            events.addEventListener('tasks', (event: MessageEvent<string>) =>
              handlers.tasks(event.data),
            );
            events.addEventListener('change', (event: MessageEvent<string>) =>
              handlers.change(event.data),
            );
            events.addEventListener('reset', handlers.reset);
            events.onerror = handlers.error;
            return () => events.close();
          })();
    return () => {
      disposed = true;
      unsubscribe();
      stop();
    };
  }, [base, cache, serverBase, serverProjectId]);
  const cancel = useMutation({
    mutationFn: (id: string) => tasksApi.cancelTask(base, id),
    onSuccess: (next) => {
      cache.setQueryData<tasksApi.TaskSnapshot>(key, (old) => latestTasks(old, next));
    },
  });
  const dismiss = useMutation({
    mutationFn: (id: string) => tasksApi.dismissTask(base, id),
    onSuccess: (next) => {
      cache.setQueryData<tasksApi.TaskSnapshot>(key, (old) => latestTasks(old, next));
    },
  });
  return {
    tasks: tasks.data?.tasks ?? [],
    reconnecting: reconnecting || tasks.isError,
    cancel: (id: string) => {
      cancel.mutate(id);
    },
    dismiss: (id: string) => {
      dismiss.mutate(id);
    },
    cancellingId: cancel.isPending ? cancel.variables : undefined,
    dismissingId: dismiss.isPending ? dismiss.variables : undefined,
  };
}
