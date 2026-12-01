import { AdvancedReminder, type AdvancedReminderTool } from '@/features/guidance/AdvancedReminder';
import { useEffect, useEffectEvent, useRef, useState, type ReactNode } from 'react';
import { ChevronRight } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { cn } from '@/lib/utils';

/** Disclosure state belongs to the mounted form, never to its saved request. */
export function useAdvancedParameters({
  configured,
  ready = true,
  error,
  identity = '',
  modeSwitch = false,
}: {
  configured: boolean;
  ready?: boolean;
  error?: string;
  identity?: string;
  modeSwitch?: boolean;
}) {
  const [choice, setChoice] = useState<{ identity: string; open: boolean } | null>(null);
  const selected = choice?.identity === identity ? choice.open : ready && configured;
  const open = modeSwitch && choice?.identity === identity ? selected : Boolean(error) || selected;
  return {
    open,
    onOpenChange: (open: boolean) => setChoice({ identity, open }),
    error: open ? error : undefined,
  };
}

export function AdvancedParameters({
  open,
  onOpenChange,
  error,
  children,
  className,
  reminderTool,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  error?: string;
  children: ReactNode;
  className?: string;
  reminderTool?: AdvancedReminderTool;
}) {
  const body = useRef<HTMLDivElement>(null);
  const revealError = useEffectEvent(() => {
    onOpenChange(true);
    body.current
      ?.querySelector<HTMLElement>('[aria-invalid="true"], input:invalid, select:invalid')
      ?.focus();
  });
  useEffect(() => {
    if (error) revealError();
  }, [error]);
  return (
    <Collapsible
      open={open}
      onOpenChange={onOpenChange}
      className={cn('flex min-w-0 flex-col gap-3', className)}
    >
      <div className="flex flex-wrap items-center gap-x-2">
        <CollapsibleTrigger asChild>
          <Button type="button" variant="ghost" className="self-start">
            <ChevronRight
              data-icon="inline-start"
              className={open ? 'rotate-90' : undefined}
              aria-hidden="true"
            />
            Advanced
          </Button>
        </CollapsibleTrigger>
        {!open && reminderTool && <AdvancedReminder tool={reminderTool} />}
      </div>
      {error && (
        <p role="alert" className="text-body text-error">
          {error}
        </p>
      )}
      <CollapsibleContent forceMount hidden={!open} inert={!open} ref={body}>
        {children}
      </CollapsibleContent>
    </Collapsible>
  );
}
