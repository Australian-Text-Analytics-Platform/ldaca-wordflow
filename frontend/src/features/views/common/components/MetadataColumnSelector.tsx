import type { ColumnFields } from '@/features/workspace/common/columnTypeOptions';
import { ColumnTypeLabel } from '@/features/workspace/common/ColumnTypeLabel';
import React, { useState } from 'react';
import { ChevronDown } from 'lucide-react';

import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { DisabledReasonTooltip } from '@/components/ui/disabled-reason-tooltip';
import { HintTooltip } from '@/components/ui/hint-tooltip';
import { ColumnMenuFilter } from './ColumnMenuFilter';
import { columnMatchesFilter } from './columnNameFilter';
import { normalizeMetadataColumns } from './metadataColumnSelection';
import {
  COLUMN_MENU_CLASS as MENU_CLASS,
  COLUMN_MENU_ITEM_CLASS as ITEM_CLASS,
} from './columnMenuStyles';
import { useOpenOnFirstTickedColumn } from './useOpenOnFirstTickedColumn';

interface MetadataColumnSection {
  columns: string[];
  /**
   * Optional foreground colour applied to the items in this section. When
   * provided, the dropdown skips section headers and relies on colour alone
   * to differentiate which Data Block each column came from — the same
   * colour is used for that block in the input panel above.
   */
  color?: string;
  /**
   * When true, items in this section render disabled — visible (with their
   * colour tint) but not toggleable. Used by Combined view to indicate
   * that columns exclusive to one source can't be displayed in the
   * combined table.
   */
  disabled?: boolean;
}

interface MetadataColumnSelectorProps {
  availableColumns: string[];
  selectedColumns: string[];
  onSelectedColumnsChange: (columns: string[]) => void;
  /** Columns owned by another control remain visible but cannot be selected here. */
  disabledColumns?: string[];
  /** The columns' types, for the type symbol before each name. */
  columnFields?: ColumnFields;
  /**
   * Optional grouping of `availableColumns`. When provided and there is more
   * than one section, the dropdown renders each group with a divider so
   * users can tell which block a column came from. When omitted the dropdown
   * falls back to a flat list.
   */
  sections?: MetadataColumnSection[];
  /**
   * When provided, disables the dropdown trigger and surfaces the reason via
   * a tooltip. Used to express "the selected Data Blocks have no shared
   * metadata, so showing metadata isn't meaningful here" — currently only
   * triggered by Combined view in Concordance when two blocks have no
   * intersecting metadata columns.
   */
  disabledReason?: string;
}

/**
 * Renders the shared metadata-column dropdown used by analysis result tables to
 * choose which row metadata survives in visible and combined views.
 * Used by: Annotation Manual, Preview, and Review tables plus
 * Concordance/Quotation result tables.
 */

export function MetadataColumnSelector({
  availableColumns,
  selectedColumns,
  onSelectedColumnsChange,
  disabledColumns = [],
  sections,
  disabledReason,
  columnFields,
}: MetadataColumnSelectorProps) {
  const normalizedAvailableColumns = normalizeMetadataColumns(availableColumns);
  const normalizedSelectedColumns = normalizeMetadataColumns(selectedColumns).filter((column) =>
    normalizedAvailableColumns.includes(column),
  );
  const useSections = Array.isArray(sections) && sections.length > 1;
  const disabledColumnSet = new Set(disabledColumns);

  // Columns that the user is allowed to toggle from this dropdown. Items in
  // sections marked `disabled` are excluded — they're shown but inert.
  // A name filter for wide tables (issue 373); Select all covers what matches.
  const [filter, setFilter] = useState('');
  // The menu opens on the first ticked column, as Compare to does (issue 580).
  // The filter shows whenever the list is long enough to scroll (Chao,
  // 2026-12-16, issue 582; before, only for lists twice that long).
  const { onOpenChange, attachList, listScrolls: showFilter } = useOpenOnFirstTickedColumn();
  const query = showFilter ? filter.trim() : '';
  const matches = (column: string) => columnMatchesFilter(column, query);
  const selectableColumns = useSections
    ? Array.from(
        new Set(
          sections
            .filter((s) => !s.disabled)
            .flatMap((s) => normalizeMetadataColumns(s.columns))
            .filter((c) => normalizedAvailableColumns.includes(c) && !disabledColumnSet.has(c)),
        ),
      )
    : normalizedAvailableColumns.filter((column) => !disabledColumnSet.has(column));
  const matchingSelectable = selectableColumns.filter(matches);

  const allSelectableSelected =
    matchingSelectable.length > 0 &&
    matchingSelectable.every((c) => normalizedSelectedColumns.includes(c));

  /** Called by: MetadataColumnSelector checkbox items. */
  const toggleColumn = (column: string, checked: boolean) => {
    if (checked) {
      onSelectedColumnsChange(normalizeMetadataColumns([...normalizedSelectedColumns, column]));
      return;
    }

    onSelectedColumnsChange(
      normalizedSelectedColumns.filter((selectedColumn) => selectedColumn !== column),
    );
  };

  const triggerDisabled = Boolean(disabledReason);

  return (
    <div className="flex flex-wrap items-center gap-2">
      <DropdownMenu
        onOpenChange={(open) => {
          onOpenChange(open);
          if (!open) setFilter('');
        }}
      >
        <DisabledReasonTooltip reason={triggerDisabled ? disabledReason : undefined}>
          <HintTooltip text="Show more of the Data Block's columns beside the results, for context.">
            <DropdownMenuTrigger asChild>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={triggerDisabled}
                aria-label="Show metadata"
              >
                Show metadata ({normalizedSelectedColumns.length})
                <ChevronDown className="ml-2 h-4 w-4" />
              </Button>
            </DropdownMenuTrigger>
          </HintTooltip>
        </DisabledReasonTooltip>
        {/* The filter box and Select all stay in place; only the columns scroll. */}
        <DropdownMenuContent
          align="start"
          className={`${MENU_CLASS} flex flex-col overflow-hidden`}
        >
          {showFilter ? <ColumnMenuFilter value={filter} onChange={setFilter} /> : null}
          <DropdownMenuCheckboxItem
            className={ITEM_CLASS}
            checked={allSelectableSelected}
            // "Select all" only operates on selectable columns; selections
            // already in disabled sections are preserved untouched.
            onCheckedChange={(checked) => {
              if (checked) {
                onSelectedColumnsChange(
                  normalizeMetadataColumns([...normalizedSelectedColumns, ...matchingSelectable]),
                );
              } else {
                onSelectedColumnsChange(
                  normalizedSelectedColumns.filter((c) => !matchingSelectable.includes(c)),
                );
              }
            }}
            onSelect={(event) => {
              event.preventDefault();
            }}
            disabled={matchingSelectable.length === 0}
          >
            {query ? 'Select all matching' : 'Select all'}
          </DropdownMenuCheckboxItem>
          <DropdownMenuSeparator />
          <div
            ref={attachList}
            role="group"
            aria-label="Columns"
            // `relative` makes the rows' offsets count from the list, for attachList.
            className="relative min-h-0 flex-1 overflow-y-auto overflow-x-hidden"
          >
            {useSections
              ? sections.flatMap((section, sectionIdx) => {
                  const items = normalizeMetadataColumns(section.columns).filter(
                    (column) => normalizedAvailableColumns.includes(column) && matches(column),
                  );
                  if (items.length === 0) return [];
                  const out: React.ReactNode[] = [];
                  if (sectionIdx > 0) {
                    out.push(<DropdownMenuSeparator key={`sep-${String(sectionIdx)}`} />);
                  }
                  items.forEach((column) => {
                    out.push(
                      <DropdownMenuCheckboxItem
                        key={`${String(sectionIdx)}-${column}`}
                        // Type-ahead goes by the column's name, not by a symbol such as "Aa".
                        textValue={column}
                        checked={normalizedSelectedColumns.includes(column)}
                        onCheckedChange={(checked) => {
                          toggleColumn(column, checked);
                        }}
                        onSelect={(event) => {
                          event.preventDefault();
                        }}
                        disabled={(section.disabled ?? false) || disabledColumnSet.has(column)}
                        style={section.color ? { color: section.color } : undefined}
                        className={ITEM_CLASS}
                      >
                        <ColumnTypeLabel field={columnFields?.get(column)}>
                          {column}
                        </ColumnTypeLabel>
                      </DropdownMenuCheckboxItem>,
                    );
                  });
                  return out;
                })
              : normalizedAvailableColumns.filter(matches).map((column) => (
                  <DropdownMenuCheckboxItem
                    key={column}
                    textValue={column}
                    className={ITEM_CLASS}
                    checked={normalizedSelectedColumns.includes(column)}
                    disabled={disabledColumnSet.has(column)}
                    onCheckedChange={(checked) => {
                      toggleColumn(column, checked);
                    }}
                    onSelect={(event) => {
                      event.preventDefault();
                    }}
                  >
                    <ColumnTypeLabel field={columnFields?.get(column)}>{column}</ColumnTypeLabel>
                  </DropdownMenuCheckboxItem>
                ))}
          </div>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}
