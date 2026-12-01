import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';
import type { ReactNode } from 'react';

export type AnnotationMetric = 'kappa' | 'alpha' | 'agreement' | 'weighted_kappa' | 'ordinal_alpha';

export function metricOptions(order?: string[]) {
  const nominal = [
    { value: 'kappa', label: 'Cohen’s κ' },
    { value: 'alpha', label: 'Krippendorff’s α' },
    { value: 'agreement', label: 'Percent Agreement' },
  ];
  if ((order?.length ?? 0) < 2) return nominal;
  return [
    ...nominal,
    { value: 'weighted_kappa', label: 'Quadratic-weighted Kappa' },
    { value: 'ordinal_alpha', label: 'Ordinal Alpha' },
  ];
}

export function AnnotationHint({
  text,
  disabled = false,
  children,
}: {
  text: string;
  disabled?: boolean;
  children: ReactNode;
}) {
  return (
    <TooltipProvider>
      <Tooltip>
        <TooltipTrigger asChild>
          <span
            className="inline-flex min-w-0"
            tabIndex={disabled ? 0 : undefined}
            aria-label={disabled ? text : undefined}
          >
            {children}
          </span>
        </TooltipTrigger>
        <TooltipContent>{text}</TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}
