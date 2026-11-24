import type { components } from '@/api/generated/native';
import type { NativeTask } from './tasksApi';

export function ImportReport({
  report: responseReport,
  task,
}: {
  report?: components['schemas']['ImportReport'] | null;
  task?: NativeTask;
}) {
  const report = responseReport ?? (task?.finished_at != null ? task.import_report : undefined);
  if (!report) return null;
  const issues = report.items.filter((item) => item.outcome !== 'imported');
  if (!issues.length) return null;
  const completed = report.items.filter((item) => item.outcome === 'imported').length;
  const incomplete = issues.some(
    (item) => item.outcome === 'failed' || item.outcome === 'not_started',
  );
  return (
    <section className="rounded-md border p-3 text-body-secondary" aria-label="Import results">
      {completed > 0 && incomplete && (
        <p role="alert" className="mb-2 font-semibold text-foreground">
          Import partially completed
        </p>
      )}
      <details open>
        <summary className="cursor-pointer font-medium">
          {completed} outputs imported; {issues.length} failed, skipped or not started
        </summary>
        <ul className="mt-2 space-y-2">
          {issues.map((item, index) => (
            <li key={`${item.source}:${item.sheet ?? ''}:${index}`} className="break-words">
              <strong>
                {item.source}
                {item.sheet ? ` [${item.sheet}]` : ''}
              </strong>
              : {item.outcome.replaceAll('_', ' ')}
              {item.error && <p className="text-description">{item.error.message}</p>}
            </li>
          ))}
        </ul>
      </details>
    </section>
  );
}
