import { Info } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { patchPreferences, usePreferences } from '@/features/preferences/preferences';

export type AdvancedReminderTool = 'concordance' | 'topic-modeling' | 'trends' | 'annotation';

export function AdvancedReminder({ tool }: { tool: AdvancedReminderTool }) {
  const { guidance } = usePreferences();
  const id = `${tool}.advanced`;
  const version = 1;
  if (!guidance.enabled || (guidance.acknowledgments[id] ?? 0) >= version) return null;
  return (
    <div
      role="note"
      className="flex min-w-0 flex-wrap items-center gap-x-2 text-description text-link"
    >
      <Info className="size-3.5 shrink-0" aria-hidden />
      <span>Turn on Advanced to see and change more settings.</span>
      <Button
        type="button"
        size="sm"
        variant="ghost"
        onClick={() => {
          void patchPreferences({ guidance: { acknowledge: { id, version } } }).catch(() => {
            // The preferences owner reports save failures.
          });
        }}
      >
        Got it
      </Button>
    </div>
  );
}
