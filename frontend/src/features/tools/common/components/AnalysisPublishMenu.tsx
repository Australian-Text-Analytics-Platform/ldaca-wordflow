import { ChevronDown } from 'lucide-react';
import { DisabledReasonTooltip } from '@/components/ui/disabled-reason-tooltip';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
} from '@/components/ui/dropdown-menu';
export function AnalysisPublishMenu({
  disabled,
  matchesLabel,
  preview = false,
  onSelect,
}: {
  disabled: boolean;
  matchesLabel: string;
  preview?: boolean;
  onSelect: (mode: 'matches' | 'documents') => void;
}) {
  if (preview)
    return (
      <DisabledReasonTooltip
        reason="Run the full analysis to add results to the project."
        side="bottom"
      >
        <Button variant="outline" disabled>
          Add to Project <ChevronDown className="size-4" aria-hidden />
        </Button>
      </DisabledReasonTooltip>
    );
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button data-guidance-stage="followup" variant="outline" disabled={disabled}>
          Add to Project <ChevronDown className="size-4" aria-hidden />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent>
        <DropdownMenuItem
          onSelect={() => {
            onSelect('matches');
          }}
        >
          {matchesLabel}
        </DropdownMenuItem>
        <DropdownMenuItem
          onSelect={() => {
            onSelect('documents');
          }}
        >
          Documents
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
