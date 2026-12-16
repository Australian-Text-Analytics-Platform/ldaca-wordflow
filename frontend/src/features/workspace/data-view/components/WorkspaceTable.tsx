import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type {
  SortingState,
  PaginationState as TanstackPaginationState,
} from '@tanstack/react-table';
import { type ColumnPinningState, useTable } from '@tanstack/react-table';
import { Loader2 } from 'lucide-react';
import { renderColumnPart } from '@/lib/table/renderColumnPart';
import { useStableTableHeight } from '@/lib/table/useStableTableHeight';
import { cn } from '@/lib/utils';
import { ScrollArea } from '@/components/ui/scroll-area';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { ConversionPanel } from '@/features/workspace/data-view/components/ConversionPanel';
import { RowDetailPanel } from '@/features/views/common/components/RowDetailPanel';
import { useRowDetailDialog } from '@/features/views/common/components/useRowDetailDialog';
import { ServerPaginationFooter } from '@/features/views/common/components/ServerPaginationFooter';
import { WorkspaceColumnHeader } from './WorkspaceColumnHeader';
import type { DataEditorTool } from '../dataEditorToolStore';
import { TopicCoverageBar } from './TopicCoverageBar';
import type { DataRow, NodeTablePagination } from '../types';
import {
  arrowTypeName,
  arrowTypeTooltip,
  isArrowDictionaryField,
  isArrowDurationField,
  isArrowTimestampField,
  type ArrowField,
} from '@/lib/arrow/arrowTable';
import { CategoryOrderPanel } from '@/features/workspace/data-view/components/CategoryOrderPanel';
import { isTopicCoverageField } from '@/lib/arrow/semanticTypes';
import {
  castTypeLabel,
  DATA_TYPES,
  getTypeDisplayName,
  type ColumnCastType,
} from '../services/schemaMutations';
import { useColumnMutations, type CastRequestExtras } from '../hooks/useColumnMutations';
import { workspaceTableFeatures, type WorkspaceTableColumnDef } from './workspaceTableFeatures';
import { ErrorNotice } from '@/components/errors/ErrorNotice';
import { Button } from '@/components/ui/button';
import { formatCellValue } from '../services/formatCellValue';
import {
  COLLAPSED_COLUMN_MAX_WIDTH,
  EXPANDED_COLUMN_MAX_WIDTH,
  isWideText,
  WIDE_COLUMN_SAMPLE_LIMIT,
} from '../services/columnWidth';

// --- Props ---
export interface WorkspaceTableProps {
  data: DataRow[];
  columns: string[];
  columnFields: Record<string, ArrowField>;
  loading?: boolean;
  /** Background fetch state that must not replace the current table shell. */
  fetching?: boolean;
  /** Page-query failure, shown in place of the rows and used by Row Details navigation. */
  pageError?: unknown;
  /** Loads the current page again after a failure. */
  onRetryPage?: () => void;
  workspaceId?: string;
  nodeId?: string;
  documentColumn?: string;
  onCast?: (
    column: string,
    targetType: ColumnCastType,
    extras?: CastRequestExtras,
  ) => Promise<void>;
  /**
   * Puts the rows whose `column` holds one of `values` in a new Data Block
   * and resolves with its name; the conversion window uses it for the rows
   * that don't convert.
   */
  onAddRowsWithValues?: (column: string, values: string[]) => Promise<string>;
  onRenameColumn?: (column: string, nextName: string) => Promise<void>;
  onDeleteColumn?: (column: string) => Promise<void>;
  onRefreshSchema?: () => Promise<unknown>;

  /** Server-side pagination info (1-indexed page from backend). */
  pagination?: NodeTablePagination;
  /** Trustworthy total row count used by TanStack for exact page bounds. */
  rowCount?: number;
  /** Arrow page lookahead used only when the Data Block row count is unknown. */
  hasNext?: boolean;

  // Server-side state callbacks
  sorting?: SortingState;
  onSortingChange?: (sorting: SortingState) => void;
  onPageChange?: (page: number) => void;
  onPageSizeChange?: (pageSize: number) => void;
  /** Columns a Data Editor tool preview adds or changes (issue 143). */
  highlightColumns?: string[];
  /**
   * Columns only the preview has, not yet on the Data Block (issue 566): their
   * headers say Preview, and their type, sort and menu wait for Apply.
   */
  previewOnlyColumns?: string[];
  /**
   * Data Editor preview scrolling (issue 154): `column` goes to the left edge
   * (after pinned columns), or `null` scrolls to the end. Each new `key` (a
   * settings change) scrolls again; paging through the preview does not.
   */
  previewScroll?: { key: string; column: string | null };
  /** Opens a Data Editor tool with a column pre-filled (issue 143). */
  onOpenTool?: (tool: DataEditorTool, options?: { column?: string | null }) => void;
}

/**
 * Server-backed data table for the selected workspace node. It owns table UI
 * state while delegating column mutations and row detail display to helpers.
 * Rendered by `WorkspaceDataTableFeature` as the selected node's server-backed row surface.
 * Flow: server rows enter TanStack Table, UI handlers update sorting/filtering/pagination, and column actions call workspace mutations.
 */
export function WorkspaceTable({
  data,
  columns: responseColumns,
  columnFields,
  loading = false,
  fetching = false,
  pageError,
  onRetryPage,
  workspaceId,
  nodeId,
  documentColumn,
  onCast,
  onAddRowsWithValues,
  onRenameColumn,
  onDeleteColumn,
  onRefreshSchema,
  pagination,
  rowCount,
  hasNext,
  sorting = [],
  onSortingChange,
  onPageChange,
  onPageSizeChange,
  highlightColumns,
  previewOnlyColumns,
  previewScroll,
  onOpenTool,
}: WorkspaceTableProps) {
  const previewOnly = new Set(previewOnlyColumns ?? []);
  const highlighted = useMemo(() => new Set(highlightColumns ?? []), [highlightColumns]);
  const viewportRef = useRef<HTMLDivElement>(null);
  // Rows replaced by a sort or page change must not shrink the scrolling pane (issue 209).
  const stableTableRef = useStableTableHeight<HTMLDivElement>();
  const [expandedColumns, setExpandedColumns] = useState<Record<string, boolean>>({});
  const [columnPinning, setColumnPinning] = useState<ColumnPinningState>({ start: [], end: [] });
  // Pinned columns sit in their own pane, at most half the width, that
  // scrolls sideways on its own; rows scroll up and down together (issue 560).
  const pinnedViewportRef = useRef<HTMLDivElement>(null);
  const [hoveredRow, setHoveredRow] = useState<string | null>(null);
  const sanitizedData = useMemo(() => (Array.isArray(data) ? data : []), [data]);
  const backendColumns = useMemo(
    () => responseColumns.filter((column) => column.trim().length > 0),
    [responseColumns],
  );

  // A cached owner switch may not enter the loading branch, so reset the
  // viewport explicitly when the workspace or Data Block identity changes.
  useEffect(() => {
    for (const viewport of [viewportRef.current, pinnedViewportRef.current]) {
      if (!viewport) continue;
      viewport.scrollLeft = 0;
      viewport.scrollTop = 0;
    }
  }, [workspaceId, nodeId]);

  // Data Editor previews (issue 154): the source column goes to the left
  // edge so the changed or new column beside it shows; Combine scrolls to the
  // end, where its column is added. Safari moves the scroll position again
  // while it re-renders the preview rows (and can settle widths late), so for
  // a short window the alignment is reapplied when the table resizes or the
  // position drifts, until the user scrolls, clicks, or presses a key there.
  // Declared after the owner reset above so a first preview is not undone.
  const scrollKey = previewScroll ? `${previewScroll.key}\u0001${previewScroll.column ?? ''}` : '';
  const scrollColumn = previewScroll?.column ?? null;
  const scrolledKeyRef = useRef('');
  const stopSettlingRef = useRef<(() => void) | null>(null);
  useEffect(
    () => () => {
      stopSettlingRef.current?.();
    },
    [],
  );
  useEffect(() => {
    if (!scrollKey) {
      scrolledKeyRef.current = '';
      return;
    }
    const viewport = viewportRef.current;
    if (!viewport || scrolledKeyRef.current === scrollKey) return;
    // Pinned columns are in their own pane (issue 560).
    const headers = () => [
      ...Array.from(viewport.querySelectorAll<HTMLElement>('th[data-column-id]')),
      ...Array.from(
        pinnedViewportRef.current?.querySelectorAll<HTMLElement>('th[data-column-id]') ?? [],
      ),
    ];
    // A new column appears once its preview arrives; try again then.
    if (scrollColumn !== null && !headers().some((h) => h.dataset.columnId === scrollColumn)) {
      return;
    }
    scrolledKeyRef.current = scrollKey;
    stopSettlingRef.current?.();
    const align = () => {
      if (scrollColumn === null) {
        viewport.scrollLeft = viewport.scrollWidth - viewport.clientWidth;
        return;
      }
      const cell = headers().find((header) => header.dataset.columnId === scrollColumn);
      if (!cell) return;
      // A pinned column scrolls the pinned pane instead.
      const pane = cell.dataset.pinned ? (pinnedViewportRef.current ?? viewport) : viewport;
      const delta = cell.getBoundingClientRect().left - pane.getBoundingClientRect().left;
      pane.scrollLeft = Math.max(0, pane.scrollLeft + delta);
    };
    let aligned = 0;
    const alignAndRemember = () => {
      align();
      aligned = viewport.scrollLeft;
    };
    alignAndRemember();
    const onScroll = () => {
      if (Math.abs(viewport.scrollLeft - aligned) > 1) alignAndRemember();
    };
    const table = viewport.querySelector('table');
    const observer =
      typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(alignAndRemember);
    if (table) observer?.observe(table);
    observer?.observe(viewport);
    // The scrollbars sit beside the viewport, inside the scroll area root.
    const area = viewport.closest('[data-slot="scroll-area"]') ?? viewport;
    const stop = () => {
      stopSettlingRef.current = null;
      observer?.disconnect();
      window.clearTimeout(timeout);
      viewport.removeEventListener('scroll', onScroll);
      area.removeEventListener('wheel', stop);
      area.removeEventListener('pointerdown', stop);
      area.removeEventListener('keydown', stop);
    };
    const timeout = window.setTimeout(stop, 1500);
    viewport.addEventListener('scroll', onScroll, { passive: true });
    area.addEventListener('wheel', stop, { passive: true });
    area.addEventListener('pointerdown', stop);
    area.addEventListener('keydown', stop);
    stopSettlingRef.current = stop;
  }, [scrollKey, scrollColumn, backendColumns, loading]);

  const mutations = useColumnMutations({
    workspaceId,
    nodeId,
    columns: backendColumns,
    columnFields,
    onCast,
    onRenameColumn,
    onDeleteColumn,
    onRefreshSchema,
  });

  const {
    columnFields: mutationColumnFields,
    loadingCast,
    columnActionLoading,
    renamingColumn,
    categoryColumn,
    closeCategoryModal,
    handleCategoryConfirm,
    datetimeModal,
    closeDatetimeModal,
    handleDatetimeFormatConfirm,
    deleteColumnDialogOpen,
    setDeleteColumnDialogOpen,
    columnToDelete,
    requestDeleteColumn,
    confirmDeleteColumn,
    handleTypeChange,
    startRename,
    cancelRename,
    submitRename,
  } = mutations;

  const columns = useMemo(() => {
    if (backendColumns.length > 0) return backendColumns;
    return Object.keys(mutationColumnFields);
  }, [backendColumns, mutationColumnFields]);

  const wideColumns = useMemo(() => {
    const sampleRows = sanitizedData.slice(0, WIDE_COLUMN_SAMPLE_LIMIT);
    const result = new Set<string>();
    columns.forEach((col) => {
      // The header cuts a long name short itself, so only the values count:
      // any column, text or metadata, whose values overflow the limited width.
      for (const row of sampleRows) {
        // DataRow is typed non-null, but rows arrive from API/JSON so guard malformed (null) rows.
        // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition
        if (!row || typeof row !== 'object') continue;
        const raw = row[col];
        if (raw == null) continue;
        // Cell values may be objects; default stringification matches the existing width heuristic.
        // eslint-disable-next-line @typescript-eslint/no-base-to-string
        const display = typeof raw === 'string' ? raw : String(raw);
        if (isWideText(display)) {
          result.add(col);
          break;
        }
      }
    });
    return result;
  }, [columns, sanitizedData]);

  /**
   * Cycles one column through ascending, descending, and unsorted states.
   * Passed to `WorkspaceColumnHeader` as `onSort`.
   * Flow: inspect the current column sort state, choose the next asc/desc/none state, emit sorting changes, and reset to page one.
   */
  const handleSort = (columnId: string) => {
    const current = sorting.find((s) => s.id === columnId);
    let next: SortingState;
    if (!current) {
      next = [{ id: columnId, desc: false }];
    } else if (!current.desc) {
      next = [{ id: columnId, desc: true }];
    } else {
      next = [];
    }
    onSortingChange?.(next);
    onPageChange?.(1);
  };

  // Build column definitions
  const columnDefs: WorkspaceTableColumnDef[] = columns.map((column) => {
    const currentField = mutationColumnFields[column];
    // A category column's own item reopens the order window (issue 318).
    const currentType = currentField
      ? isArrowDictionaryField(currentField)
        ? 'categorical'
        : arrowTypeName(currentField)
      : 'unknown';
    const isColumnLoading = Boolean(loadingCast[column]);
    const isColumnMutating = Boolean(columnActionLoading[column]);
    const isColumnBusy = isColumnLoading || isColumnMutating;
    const displayLabel = getTypeDisplayName(currentField);
    // Elapsed time becomes text or a number only (issue 324).
    const targets =
      currentField && isArrowDurationField(currentField)
        ? DATA_TYPES.filter((t) => ['string', 'integer', 'float', 'duration'].includes(t.value))
        : DATA_TYPES;
    const availableTypes = [
      { value: currentType, label: displayLabel },
      ...targets.filter((t) => t.value !== currentType && t.label !== displayLabel),
    ];
    const isWideColumn = wideColumns.has(column);
    const isExpandedColumn = expandedColumns[column] === true;
    const isCollapsedColumn = isWideColumn && !isExpandedColumn;

    const sortState = sorting.find((s) => s.id === column);

    /**
     * Toggles wide-column expansion without storing false entries.
     * Passed to this column's `WorkspaceColumnHeader` as `onToggleExpand`.
     */
    const onToggleExpand = () => {
      setExpandedColumns((prev) => {
        if (prev[column]) {
          const { [column]: _, ...rest } = prev;
          return rest;
        }
        return { ...prev, [column]: true };
      });
    };

    return {
      id: column,
      /**
       * Reads row values by dynamic workspace column name for TanStack Table.
       * Invoked by TanStack Table for each row in this column.
       */
      accessorFn: (row) => row[column],
      /**
       * Renders the interactive workspace column header controls.
       * Invoked by TanStack Table for this column's header cell.
       * Flow: pass column state, filter state, and mutation handlers into the lifted header component.
       */
      header: ({ column: colInst }) => (
        <WorkspaceColumnHeader
          column={column}
          colInst={colInst}
          currentType={currentType}
          field={currentField}
          displayLabel={displayLabel}
          typeTooltip={currentField ? arrowTypeTooltip(currentField) : undefined}
          availableTypes={availableTypes}
          isColumnBusy={isColumnBusy}
          isRenaming={renamingColumn === column}
          previewOnly={previewOnly.has(column)}
          canCast={Boolean(onCast)}
          canRename={Boolean(onRenameColumn)}
          canDelete={Boolean(onDeleteColumn)}
          isTopicCoverage={isTopicCoverageField(currentField)}
          isWideColumn={isWideColumn}
          isCollapsedColumn={isCollapsedColumn}
          onToggleExpand={onToggleExpand}
          sortState={sortState ? { id: sortState.id, desc: sortState.desc } : undefined}
          onSort={() => {
            handleSort(column);
          }}
          onStartRename={() => {
            startRename(column);
          }}
          onSubmitRename={submitRename}
          onCancelRename={cancelRename}
          onTypeChange={(newType) => {
            handleTypeChange(column, newType);
          }}
          onRequestDelete={() => {
            requestDeleteColumn(column);
          }}
          onOpenTool={
            onOpenTool
              ? (tool) => {
                  onOpenTool(tool, { column });
                }
              : undefined
          }
        />
      ),
      /**
       * Renders a compact display value while preserving full text in the title.
       * Called by TanStack Table for each visible body cell in this column.
       */
      cell: ({ getValue }) => {
        const cellValue = getValue();
        // This renderer is selected by the exact extension identity published
        // in IPC metadata, not by a second frontend dtype alias.
        if (isTopicCoverageField(currentField)) {
          return <TopicCoverageBar value={cellValue} />;
        }
        const displayValue = formatCellValue(cellValue);
        return (
          <span className="block truncate" title={displayValue}>
            {displayValue}
          </span>
        );
      },
      meta: {
        headerClassName: 'whitespace-nowrap border-r border-surface-border/70 px-2 py-2 text-left',
        headerMaxWidth: isWideColumn
          ? isCollapsedColumn
            ? COLLAPSED_COLUMN_MAX_WIDTH
            : EXPANDED_COLUMN_MAX_WIDTH
          : undefined,
        cellClassName:
          'whitespace-nowrap border-r border-surface-border/60 px-2 py-1.5 text-body text-foreground',
        cellMaxWidth: isWideColumn
          ? isCollapsedColumn
            ? COLLAPSED_COLUMN_MAX_WIDTH
            : EXPANDED_COLUMN_MAX_WIDTH
          : undefined,
      },
    } satisfies WorkspaceTableColumnDef;
  });

  // TanStack Table instance (server-side)
  const pageIndex = pagination ? pagination.page - 1 : 0;
  const pageSize = pagination?.page_size ?? 20;
  const totalRows = rowCount;
  // Known graph metadata wins when both signals exist. Otherwise TanStack gets
  // one page of lookahead without being given an invented total row count.
  const usesLookaheadPagination = rowCount === undefined && hasNext !== undefined;

  /**
   * Bridges TanStack pagination updates to server pagination callbacks.
   * Passed to `useTable` as `onPaginationChange`.
   */
  const handlePaginationChange = (
    updater: TanstackPaginationState | ((prev: TanstackPaginationState) => TanstackPaginationState),
  ) => {
    const current = { pageIndex, pageSize };
    const next = typeof updater === 'function' ? updater(current) : updater;
    if (next.pageSize !== pageSize || next.pageIndex !== pageIndex) {
      if (viewportRef.current) viewportRef.current.scrollTop = 0;
    }
    if (next.pageSize !== pageSize) onPageSizeChange?.(next.pageSize);
    if (next.pageIndex !== pageIndex) onPageChange?.(next.pageIndex + 1);
  };

  /**
   * Bridges TanStack sorting updates to server sorting callbacks.
   * Passed to `useTable` as `onSortingChange`.
   */
  const handleSortingChangeInternal = (
    updater: SortingState | ((prev: SortingState) => SortingState),
  ) => {
    const next = typeof updater === 'function' ? updater(sorting) : updater;
    onSortingChange?.(next);
    onPageChange?.(1);
  };

  const tableInstance = useTable({
    features: workspaceTableFeatures,
    data: sanitizedData,
    columns: columnDefs,
    manualPagination: true,
    manualSorting: true,
    rowCount: usesLookaheadPagination ? undefined : totalRows,
    pageCount: usesLookaheadPagination ? pageIndex + 1 + (hasNext ? 1 : 0) : undefined,
    state: {
      pagination: { pageIndex, pageSize },
      sorting,
      columnPinning,
    },
    onPaginationChange: handlePaginationChange,
    onSortingChange: handleSortingChangeInternal,
    onColumnPinningChange: setColumnPinning,
  });

  const tableRows = tableInstance.getRowModel().rows;
  const hasPinnedColumns = tableInstance.getStartLeafColumns().length > 0;
  const centerColumnCount = tableInstance.getCenterLeafColumns().length;

  // The two panes (issue 560): each row is as tall as the taller of its two
  // halves, and the panes scroll up and down together.
  const panesRef = useRef<HTMLDivElement>(null);
  const syncRowHeights = useCallback(() => {
    const panes = panesRef.current;
    if (!panes) return;
    const rowsOf = (part: string) =>
      Array.from(panes.querySelectorAll<HTMLTableRowElement>(`[data-table-part="${part}"] tr`));
    const pinnedRows = rowsOf('start');
    const mainRows = rowsOf('center');
    for (const row of [...pinnedRows, ...mainRows]) row.style.height = '';
    if (pinnedRows.length === 0) return;
    const count = Math.min(pinnedRows.length, mainRows.length);
    const heights = Array.from({ length: count }, (_, index) =>
      Math.max(
        pinnedRows[index]?.getBoundingClientRect().height ?? 0,
        mainRows[index]?.getBoundingClientRect().height ?? 0,
      ),
    );
    heights.forEach((height, index) => {
      const pinnedRow = pinnedRows[index];
      const mainRow = mainRows[index];
      if (!pinnedRow || !mainRow || height <= 0) return;
      pinnedRow.style.height = `${String(height)}px`;
      mainRow.style.height = `${String(height)}px`;
    });
  }, []);
  // Rows change with every page, sort, edit or expanded column.
  useLayoutEffect(() => {
    syncRowHeights();
  });
  useLayoutEffect(() => {
    const panes = panesRef.current;
    const pinned = pinnedViewportRef.current;
    const main = viewportRef.current;
    if (!hasPinnedColumns || !panes || !pinned || !main) return;
    // Each pane follows the other up and down (issue 571). A scroll event
    // arrives a frame after the position is set, so the pane that was moved
    // must not send its old position back: during a fast scroll or a
    // trackpad flick that dragged the other pane back and the table seemed
    // frozen. Each pane remembers the position it was given and ignores the
    // scroll event that only reports it.
    const given = new Map<HTMLElement, number>();
    const follow = (from: HTMLElement, to: HTMLElement) => () => {
      const expected = given.get(from);
      if (expected !== undefined && Math.abs(from.scrollTop - expected) < 1) {
        given.delete(from);
        return;
      }
      given.delete(from);
      if (Math.abs(to.scrollTop - from.scrollTop) < 1) return;
      to.scrollTop = from.scrollTop;
      given.set(to, to.scrollTop);
    };
    const fromMain = follow(main, pinned);
    const fromPinned = follow(pinned, main);
    main.addEventListener('scroll', fromMain, { passive: true });
    pinned.addEventListener('scroll', fromPinned, { passive: true });
    pinned.scrollTop = main.scrollTop;
    const observer =
      typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(syncRowHeights);
    panes.querySelectorAll('[data-table-part] table').forEach((table) => {
      observer?.observe(table);
    });
    return () => {
      main.removeEventListener('scroll', fromMain);
      pinned.removeEventListener('scroll', fromPinned);
      observer?.disconnect();
    };
  }, [hasPinnedColumns, loading, syncRowHeights]);
  const hasPreviousPage = pageIndex > 0;
  const hasNextPage = usesLookaheadPagination
    ? hasNext
    : totalRows !== undefined && (pageIndex + 1) * pageSize < totalRows;
  const { detailPayload, detailOpen, setDetailOpen, openDetailAt, navigation } = useRowDetailDialog(
    {
      sequenceKey: `${workspaceId ?? ''}\0${nodeId ?? ''}\0${String(pageSize)}\0${JSON.stringify(sorting)}`,
      items: sanitizedData,
      page: pageIndex + 1,
      hasPreviousPage,
      hasNextPage,
      loading: fetching,
      error: pageError,
      onPageChange: (nextPage) => {
        onPageChange?.(nextPage);
      },
      toPayload: (row) => ({
        record: { ...row },
        textColumn:
          documentColumn && Object.prototype.hasOwnProperty.call(row, documentColumn)
            ? documentColumn
            : undefined,
      }),
    },
  );

  /**
   * One half of the table (issue 560): the pinned columns, or the rest. The
   * halves are two tables in two panes; their rows are kept the same height.
   */
  const renderTablePart = (part: 'start' | 'center') => {
    const headerGroups =
      part === 'start'
        ? tableInstance.getStartHeaderGroups()
        : tableInstance.getCenterHeaderGroups();
    const cellsOf = (row: (typeof tableRows)[number]) =>
      part === 'start' ? row.getStartVisibleCells() : row.getCenterVisibleCells();
    return (
      <Table disableContainer className="w-max table-auto">
        <TableHeader className="sticky top-0 z-20 bg-panel">
          {headerGroups.map((hg) => (
            <TableRow key={hg.id}>
              {hg.headers.map((header) => {
                const meta = header.column.columnDef.meta;
                return (
                  <TableHead
                    key={header.id}
                    className={cn(
                      meta?.headerClassName,
                      'h-8 px-1 py-1 last:border-r-0',
                      'bg-panel',
                      highlighted.has(header.column.id) && 'bg-button/20',
                    )}
                    data-preview-column={highlighted.has(header.column.id) || undefined}
                    data-column-id={header.column.id}
                    data-pinned={header.column.getIsPinned() || undefined}
                    style={{
                      ...(meta?.headerMinWidth
                        ? { minWidth: `${String(meta.headerMinWidth)}px` }
                        : {}),
                      ...(meta?.headerMaxWidth !== undefined
                        ? {
                            maxWidth: `${String(meta.headerMaxWidth)}px`,
                            width: `${String(meta.headerMaxWidth)}px`,
                            overflow: 'hidden',
                          }
                        : {}),
                      ...(meta?.headerMinWidth || meta?.headerMaxWidth !== undefined
                        ? {
                            transition:
                              'max-width 200ms ease, width 200ms ease, min-width 200ms ease',
                          }
                        : {}),
                    }}
                  >
                    {header.isPlaceholder
                      ? null
                      : renderColumnPart(header.column.columnDef.header, header.getContext())}
                  </TableHead>
                );
              })}
            </TableRow>
          ))}
        </TableHeader>
        <TableBody className="divide-y divide-border/60 bg-surface">
          {tableRows.map((row) => (
            <TableRow
              key={row.id}
              data-row-id={row.id}
              className={cn(
                'cursor-pointer transition-colors duration-150 [&>td]:px-1 [&>td]:py-1',
                hoveredRow === row.id && 'bg-panel/40',
              )}
              onMouseEnter={() => {
                setHoveredRow(row.id);
              }}
              onMouseLeave={() => {
                setHoveredRow((current) => (current === row.id ? null : current));
              }}
              onClick={() => {
                openDetailAt(row.index);
              }}
            >
              {cellsOf(row).map((cell) => {
                const meta = cell.column.columnDef.meta;
                return (
                  <TableCell
                    key={cell.id}
                    className={cn(
                      meta?.cellClassName,
                      'last:border-r-0',
                      highlighted.has(cell.column.id) && 'bg-button/10',
                    )}
                    style={{
                      ...(meta?.cellMinWidth ? { minWidth: `${String(meta.cellMinWidth)}px` } : {}),
                      ...(meta?.cellMaxWidth !== undefined
                        ? {
                            maxWidth: `${String(meta.cellMaxWidth)}px`,
                            width: `${String(meta.cellMaxWidth)}px`,
                            overflow: 'hidden',
                          }
                        : {}),
                      ...(meta?.cellMinWidth || meta?.cellMaxWidth !== undefined
                        ? {
                            transition:
                              'max-width 200ms ease, width 200ms ease, min-width 200ms ease',
                          }
                        : {}),
                    }}
                  >
                    {renderColumnPart(cell.column.columnDef.cell, cell.getContext())}
                  </TableCell>
                );
              })}
            </TableRow>
          ))}
          {part === 'center' && tableRows.length === 0 && (
            <TableRow>
              <TableCell
                colSpan={Math.max(centerColumnCount, 1)}
                className="px-4 py-6 text-center text-body text-description"
              >
                {/* A failed page says so, with Retry (issue 205). */}
                {pageError ? (
                  <div className="mx-auto flex max-w-xl flex-col items-center gap-2 text-left">
                    <ErrorNotice error={pageError} fallback="Couldn't load this page." />
                    {onRetryPage ? (
                      <Button type="button" variant="outline" size="sm" onClick={onRetryPage}>
                        Retry
                      </Button>
                    ) : null}
                  </div>
                ) : (
                  'No rows to display'
                )}
              </TableCell>
            </TableRow>
          )}
        </TableBody>
      </Table>
    );
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center py-12">
        <div className="flex items-center space-x-3">
          <Loader2 className="h-6 w-6 animate-spin text-link" />
          <span className="text-body font-medium text-description">Loading data…</span>
        </div>
      </div>
    );
  }

  return (
    <>
      <div className="flex h-full w-full flex-col min-h-0">
        <div ref={panesRef} className="flex min-h-0 flex-1 bg-surface">
          {hasPinnedColumns ? (
            <ScrollArea
              viewportRef={pinnedViewportRef}
              scrollbars="horizontal"
              data-testid="pinned-columns-pane"
              // Scrolls up and down under the wheel or trackpad too (issue
              // 571); Radix hides the native scrollbar, and the other pane's
              // vertical scrollbar stays the one shown.
              className="max-w-[50%] shrink-0 border-r-2 border-surface-border [&>[data-slot=scroll-area-viewport]]:overflow-y-scroll!"
            >
              <div data-table-part="start">{renderTablePart('start')}</div>
            </ScrollArea>
          ) : null}
          <ScrollArea viewportRef={viewportRef} scrollbars="both" className="min-w-0 flex-1">
            <div ref={stableTableRef} data-table-part="center">
              {renderTablePart('center')}
            </div>
          </ScrollArea>
        </div>
        <ServerPaginationFooter
          table={tableInstance}
          pageIndex={pageIndex}
          pageSize={pageSize}
          rowCount={usesLookaheadPagination ? undefined : totalRows}
          hasNext={usesLookaheadPagination ? hasNext : undefined}
          loading={fetching}
          compact
        />
      </div>

      <CategoryOrderPanel
        open={categoryColumn !== null}
        workspaceId={workspaceId}
        nodeId={nodeId}
        columnName={categoryColumn ?? ''}
        isCategory={Boolean(
          categoryColumn &&
            mutationColumnFields[categoryColumn] &&
            isArrowDictionaryField(mutationColumnFields[categoryColumn]),
        )}
        onClose={closeCategoryModal}
        onConfirm={handleCategoryConfirm}
      />

      <ConversionPanel
        open={datetimeModal.isOpen && datetimeModal.mode !== ''}
        workspaceId={workspaceId}
        nodeId={nodeId}
        columnName={datetimeModal.column}
        mode={datetimeModal.mode || 'date'}
        target={
          (datetimeModal.targetType || 'datetime') as
            | 'datetime'
            | 'date'
            | 'integer'
            | 'float'
            | 'string'
            | 'duration'
        }
        targetLabel={
          datetimeModal.targetType ? castTypeLabel(datetimeModal.targetType) : 'date and time'
        }
        sourceHasTime={(() => {
          const field = mutationColumnFields[datetimeModal.column];
          return field !== undefined && isArrowTimestampField(field);
        })()}
        existingColumns={responseColumns}
        onAddRowsAsDataBlock={
          onAddRowsWithValues
            ? (values) => onAddRowsWithValues(datetimeModal.column, values)
            : undefined
        }
        onClose={closeDatetimeModal}
        onConfirm={handleDatetimeFormatConfirm}
      />

      <AlertDialog open={deleteColumnDialogOpen} onOpenChange={setDeleteColumnDialogOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete column</AlertDialogTitle>
            <AlertDialogDescription>
              Delete column &quot;{columnToDelete}&quot; from this Data Block? You can undo this
              while the Project remains open.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              className="bg-error text-button-foreground hover:bg-error/90"
              onClick={() => {
                void confirmDeleteColumn();
              }}
            >
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <RowDetailPanel
        open={detailOpen}
        onOpenChange={setDetailOpen}
        payload={detailPayload}
        navigation={navigation}
      />
    </>
  );
}
