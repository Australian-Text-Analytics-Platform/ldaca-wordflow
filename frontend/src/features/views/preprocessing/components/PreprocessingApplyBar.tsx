import type { ReactNode } from 'react';
import { CardFooter } from '@/components/ui/card';

/**
 * Keeps a Data Builder tool's inputs and its apply action together. Every tool
 * creates a new Data Block, already named by its "New Data Block name" field
 * (issue 201); column edits in place live in the Data Editor (issue 143).
 */
export function PreprocessingApplyBar({ children }: { children: ReactNode }) {
  return (
    <CardFooter
      role="group"
      aria-label="Apply result"
      className="gap-x-3 gap-y-2 border-t border-surface-border bg-panel/20 py-4"
    >
      <div className="flex min-w-0 flex-[1_1_28rem] flex-wrap items-center gap-3">{children}</div>
    </CardFooter>
  );
}
