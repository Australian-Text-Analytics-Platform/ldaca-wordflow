import { X } from 'lucide-react';
import { useEffect, useRef } from 'react';
import { Button } from '@/components/ui/button';
import { DisabledReasonTooltip } from '@/components/ui/disabled-reason-tooltip';
import { HintTooltip } from '@/components/ui/hint-tooltip';
import { SearchableSelect } from '@/components/ui/searchable-select';
import { columnOptions, type ColumnFields } from '@/features/workspace/common/columnTypeOptions';

const CREATE_CORRECTION_COLUMN = '__create_correction_column__';
const NO_CORRECTION_COLUMN = '__no_correction_column__';

interface AnnotationCorrectionColumnControlProps {
  value: string | null;
  /** Null while the source schema is still loading. */
  availableColumns: string[] | null;
  /** The columns' types, for the type symbol before each name. */
  columnFields?: ColumnFields;
  onValueChange: (column: string | null) => void;
  onCreate: () => void;
  onUseAsExample?: () => void;
  disabled?: boolean;
}

/**
 * Selects the live Tab-owned correction column for an Annotation result table.
 * A chosen column is given up by None, by choosing it again in the list, or by
 * the x beside its name (Chao, 16 Dec 2026: None sits at the top of a list
 * whose chosen column is often at the bottom, and people clicked the column
 * again expecting it to untick). The column and its values are always kept.
 */
export function AnnotationCorrectionColumnControl({
  value,
  availableColumns,
  columnFields,
  onValueChange,
  onCreate,
  onUseAsExample,
  disabled = false,
}: AnnotationCorrectionColumnControlProps) {
  const columns = Array.from(new Set(availableColumns ?? []));
  const invalidValue = value !== null && availableColumns !== null && !columns.includes(value);
  const invalidValueRef = useRef<string | null>(null);
  const selectRef = useRef<HTMLSpanElement | null>(null);
  const hasColumn = value !== null && !invalidValue;

  useEffect(() => {
    if (!invalidValue) {
      if (value !== null) invalidValueRef.current = null;
      return;
    }
    if (invalidValueRef.current === value) return;
    invalidValueRef.current = value;
    onValueChange(null);
  }, [invalidValue, onValueChange, value]);

  return (
    <div className="flex flex-wrap items-center gap-2">
      <span ref={selectRef} className="relative inline-flex">
        <HintTooltip text="A column for your corrections, kept apart from the annotation column. Choose one, or Create new. Choose the column again, or the x, to stop using it.">
          {/* A span carries the tooltip: the select's trigger lives inside it. */}
          <span className="inline-flex">
            <SearchableSelect
              value={invalidValue ? NO_CORRECTION_COLUMN : (value ?? NO_CORRECTION_COLUMN)}
              options={columnOptions(columns, columnFields)}
              pinnedOptions={[
                { value: NO_CORRECTION_COLUMN, label: 'None' },
                { value: CREATE_CORRECTION_COLUMN, label: 'Create new…' },
              ]}
              disabled={disabled || availableColumns === null}
              ariaLabel="Correction column"
              triggerPrefix={<span className="mr-1 shrink-0 text-description">Correction:</span>}
              // Room for the x, which lies over the trigger: a button can't hold a button.
              triggerSuffix={
                hasColumn ? <span aria-hidden="true" className="w-5 shrink-0" /> : undefined
              }
              searchPlaceholder="Filter columns… (* and ? wildcards)"
              emptyMessage="No matching columns"
              triggerClassName="h-8 w-auto min-w-36 text-body"
              onChange={(next) => {
                if (next === CREATE_CORRECTION_COLUMN) {
                  onCreate();
                  return;
                }
                // Choosing the chosen column again gives it up, as None does.
                onValueChange(next === NO_CORRECTION_COLUMN || next === value ? null : next);
              }}
            />
          </span>
        </HintTooltip>
        {hasColumn ? (
          <HintTooltip text="Stop using this correction column. The column and its values are kept.">
            <button
              type="button"
              aria-label="Remove correction column"
              disabled={disabled}
              // Sits between the column's name and the chevron (px-1.5, w-4 and gap-1.5).
              className="absolute top-1/2 right-7 inline-flex size-5 -translate-y-1/2 items-center justify-center rounded-sm text-description hover:bg-list-hover hover:text-foreground focus-visible:outline focus-visible:outline-1 focus-visible:outline-focus disabled:pointer-events-none disabled:text-disabled"
              onClick={() => {
                onValueChange(null);
                // The x goes away with the column; keep the focus on the control.
                selectRef.current?.querySelector<HTMLElement>('[role="combobox"]')?.focus();
              }}
            >
              <X aria-hidden="true" className="size-3.5" />
            </button>
          </HintTooltip>
        ) : null}
      </span>
      {onUseAsExample ? (
        <DisabledReasonTooltip
          reason={
            !disabled && (invalidValue || value === null)
              ? 'Choose a correction column first.'
              : undefined
          }
        >
          <HintTooltip text="Use the corrected rows as examples for AI annotation: this Data Block becomes the Example Data Block, with the correction column as its codes. Turns on Advanced.">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={disabled || invalidValue || value === null}
              onClick={onUseAsExample}
            >
              Use as example
            </Button>
          </HintTooltip>
        </DisabledReasonTooltip>
      ) : null}
    </div>
  );
}
