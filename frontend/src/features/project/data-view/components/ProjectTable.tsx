import { OperationError } from '@/features/project/OperationError';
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
import { ScrollArea } from '@/components/ui/scroll-area';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { DatetimeFormatPanel } from '@/features/tools/common/components/DatetimeFormatPanel';
import { RowDetailPanel } from '@/features/tools/common/components/RowDetailPanel';
import { inspectAnalysisRow } from '@/features/tools/common/components/inspectAnalysisRow';
import { TablePaginationFooter } from '@/features/tools/common/components/TablePaginationFooter';
import { useRowDetailDialog } from '@/features/tools/common/components/useRowDetailDialog';
import { type ArrowField } from '@/lib/arrow/decodeArrowTable';
import { isTopicCoverageField } from '@/lib/arrow/semanticTypes';
import { cn } from '@/lib/utils';
import type {
  SortingState,
  PaginationState as TanstackPaginationState,
  Updater,
} from '@tanstack/react-table';
import { flexRender, useTable, type ColumnPinningState } from '@tanstack/react-table';
import { Loader2 } from 'lucide-react';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useColumnMutations } from '../hooks/useColumnMutations';
import {
  columnCastIdentity,
  DATA_TYPES,
  getTypeDisplayName,
  type ColumnCastType,
} from '../services/schemaMutations';
import type { DataRow, NodeTablePagination } from '../types';
import { ProjectColumnHeader } from './ProjectColumnHeader';
import {
  defaultTablePreferences,
  projectTableFeatures,
  type ProjectTableColumn,
  type ProjectTableColumnDef,
  type TablePreferences,
} from './projectTableFeatures';
import { SqlTypeDialog } from './SqlTypeDialog';
import { TopicCoverageBar } from './TopicCoverageBar';

// --- Constants ---
const COLLAPSED_COLUMN_MAX_WIDTH = 320;
const EXPANDED_COLUMN_MAX_WIDTH = 960;
const ROW_ACTIONS_WIDTH = 72;

const textCellClass =
  'whitespace-nowrap border-r border-surface-border/60 px-1 py-1 text-body text-foreground';

function cellText(value: unknown): string {
  if (value == null) return '';
  if (typeof value === 'string') return value;
  return (
    JSON.stringify(value, (_key, item: unknown) =>
      typeof item === 'bigint' ? item.toString() : item,
    ) ?? ''
  );
}

// --- Props ---
export interface ProjectTableProps {
  base?: string;
  data: DataRow[];
  preferences?: TablePreferences;
  onPreferencesChange?: (preferences: TablePreferences) => void;
  /** Optional host-owned cell editor. Returning undefined keeps the read-only renderer. */
  renderCell?: (rowIndex: number, column: string) => ReactNode;
  /** Host-projected draft and mask values for read-only inspection alongside editors. */
  rowDetailData?: DataRow[];
  columnHeaderExtra?: (column: string) => ReactNode;
  rowIds?: readonly string[];
  rowActions?: { header?: ReactNode; render: (rowIndex: number) => ReactNode };

  columns: string[];
  /** Reveal affected columns once per fresh edit preview. Never moves focus. */
  revealColumns?: readonly string[];
  revealRevision?: string;
  columnFields: Record<string, ArrowField>;
  loading?: boolean;
  /** Background fetch state that must not replace the current table shell. */
  fetching?: boolean;
  /** Page-query failure used by transparent Row Details navigation. */
  pageError?: unknown;
  onRetryPage?: () => void;
  projectKey?: string;
  nodeId?: string;
  nodeLabel?: string;
  documentColumn?: string;
  onCast?: (column: string, targetType: ColumnCastType, format?: string) => Promise<void>;
  onRenameColumn?: (column: string, nextName: string) => Promise<void>;
  onDeleteColumn?: (column: string) => Promise<void>;
  loadColumnExamples?: (column: string, signal: AbortSignal) => Promise<string[]>;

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
}

/**
 * Server-backed data table for the selected project node. It owns table UI
 * state while delegating column mutations and row detail display to helpers.
 * Rendered by `NativeDataView` as the selected node's server-backed row surface.
 * Flow: server rows enter TanStack Table, UI handlers update sorting/filtering/pagination, and column actions call project mutations.
 */
export function ProjectTable({
  base = '',
  data,
  preferences,
  onPreferencesChange,
  renderCell,
  rowDetailData,
  columnHeaderExtra,
  rowIds,
  rowActions,
  columns: responseColumns,
  revealColumns,
  revealRevision,
  columnFields,
  loading = false,
  fetching = false,
  pageError,
  onRetryPage,
  projectKey,
  nodeId,
  nodeLabel,
  documentColumn,
  onCast,
  onRenameColumn,
  onDeleteColumn,
  loadColumnExamples,
  pagination,
  rowCount,
  hasNext,
  sorting = [],
  onSortingChange,
  onPageChange,
  onPageSizeChange,
}: ProjectTableProps) {
  const viewportRef = useRef<HTMLDivElement>(null);
  const revealed = useRef('');
  const revealKey = JSON.stringify([projectKey, nodeId, revealRevision ?? revealColumns]);
  const availableColumns = JSON.stringify(responseColumns);
  useEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport || revealed.current === revealKey || !revealColumns?.length) return;
    const header = Array.from(viewport.querySelectorAll<HTMLElement>('[data-column]')).find(
      (element) => revealColumns.includes(element.dataset.column ?? ''),
    );
    if (!header) return;
    revealed.current = revealKey;
    const bounds = viewport.getBoundingClientRect();
    const cell = header.getBoundingClientRect();
    if (cell.left < bounds.left) viewport.scrollLeft += cell.left - bounds.left;
    else if (cell.right > bounds.right)
      viewport.scrollLeft += Math.min(cell.left - bounds.left, cell.right - bounds.right);
  }, [revealKey, availableColumns, revealColumns]);
  const [localPreferences, setLocalPreferences] = useState(defaultTablePreferences);
  const currentPreferences = preferences ?? localPreferences;
  const {
    expanded: expandedColumns,
    pinning: columnPinning,
    widths: columnSizing,
  } = currentPreferences;
  const changePreferences = (patch: Partial<TablePreferences>) => {
    const next = { ...currentPreferences, ...patch };
    if (onPreferencesChange) onPreferencesChange(next);
    else setLocalPreferences(next);
  };
  const setExpandedColumns = (updater: Updater<Record<string, boolean>>) => {
    changePreferences({
      expanded: typeof updater === 'function' ? updater(expandedColumns) : updater,
    });
  };
  const setColumnPinning = (updater: Updater<ColumnPinningState>) => {
    changePreferences({
      pinning: typeof updater === 'function' ? updater(columnPinning) : updater,
    });
  };
  const sanitizedData = useMemo(() => (Array.isArray(data) ? data : []), [data]);
  const backendColumns = useMemo(
    () => responseColumns.filter((column) => column.trim().length > 0),
    [responseColumns],
  );

  // A cached owner switch may not enter the loading branch, so reset the
  // viewport explicitly when the project or Data Block identity changes.
  useEffect(() => {
    if (!viewportRef.current) return;
    viewportRef.current.scrollLeft = 0;
    viewportRef.current.scrollTop = 0;
  }, [projectKey, nodeId]);

  const [columnError, setColumnError] = useState<unknown>();
  const mutations = useColumnMutations({
    nodeName: nodeLabel ?? nodeId,
    columnFields,
    onCast: onCast
      ? async (...args) => {
          setColumnError(undefined);
          await onCast(...args);
        }
      : undefined,
    onRenameColumn,
    onDeleteColumn: onDeleteColumn
      ? async (column) => {
          setColumnError(undefined);
          await onDeleteColumn(column);
        }
      : undefined,
    onError: setColumnError,
  });

  const {
    columnFields: mutationColumnFields,
    loadingCast,
    columnActionLoading,
    renamingColumn,
    datetimeModal,
    closeDatetimeModal,
    handleDatetimeFormatConfirm,
    sqlTypeModal,
    requestSqlType,
    closeSqlTypeModal,
    confirmSqlType,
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
  const examples = useQuery({
    queryKey: ['native', base, 'datetime-examples', nodeId, datetimeModal?.column],
    enabled: Boolean(datetimeModal && loadColumnExamples),
    meta: { reportError: false },
    queryFn: ({ signal }) => loadColumnExamples!(datetimeModal!.column, signal),
  });

  const columns = useMemo(() => {
    if (backendColumns.length > 0) return backendColumns;
    return Object.keys(mutationColumnFields);
  }, [backendColumns, mutationColumnFields]);

  const widthProbe = useRef<HTMLSpanElement>(null);
  const [wideColumns, setWideColumns] = useState<Set<string>>(() => new Set());
  useEffect(() => {
    const probe = widthProbe.current;
    if (!probe || !document.fonts) return;
    const context = document.createElement('canvas').getContext('2d');
    if (!context) return;
    const measure = () => {
      const style = getComputedStyle(probe);
      context.font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
      const inset = [
        style.paddingLeft,
        style.paddingRight,
        style.borderLeftWidth,
        style.borderRightWidth,
      ].reduce((sum, value) => sum + (Number.parseFloat(value) || 0), 0);
      const fits = (value: unknown) =>
        context.measureText(
          cellText(value)
            .replace(/[\t\n\r\f ]+/g, ' ')
            .trim(),
        ).width +
          inset <=
        COLLAPSED_COLUMN_MAX_WIDTH;
      const next = new Set(
        columns.filter(
          (column) =>
            !isTopicCoverageField(mutationColumnFields[column]) &&
            (!fits(column) || sanitizedData.some((row) => !fits(row?.[column]))),
        ),
      );
      setWideColumns((previous) =>
        previous.size === next.size && [...next].every((column) => previous.has(column))
          ? previous
          : next,
      );
    };
    measure();
    document.fonts.addEventListener('loadingdone', measure);
    return () => document.fonts.removeEventListener('loadingdone', measure);
  }, [columns, sanitizedData, mutationColumnFields, loading, pageError]);

  /**
   * Cycles one column through ascending, descending, and unsorted states.
   * Passed to `ProjectColumnHeader` as `onSort`.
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
  const columnDefs: ProjectTableColumnDef[] = columns.map((column) => {
    const currentField = mutationColumnFields[column];
    const currentType = currentField ? columnCastIdentity(currentField) : 'unknown';
    const isColumnLoading = Boolean(loadingCast[column]);
    const isColumnMutating = Boolean(columnActionLoading[column]);
    const isColumnBusy = isColumnLoading || isColumnMutating;
    const displayLabel =
      DATA_TYPES.find((type) => type.value === currentType)?.label ??
      getTypeDisplayName(currentField);
    const availableTypes = [
      { value: currentType, label: displayLabel },
      ...DATA_TYPES.filter((t) => t.value !== currentType && t.label !== displayLabel),
    ];
    const isWideColumn = wideColumns.has(column);
    const isExpandedColumn = expandedColumns[column] === true;
    const isCollapsedColumn = isWideColumn && !isExpandedColumn;

    const sortState = sorting.find((s) => s.id === column);

    /**
     * Toggles wide-column expansion without storing false entries.
     * Passed to this column's `ProjectColumnHeader` as `onToggleExpand`.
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
       * Reads row values by dynamic project column name for TanStack Table.
       * Invoked by TanStack Table for each row in this column.
       */
      accessorFn: (row) => row[column],
      /**
       * Renders the interactive project column header controls.
       * Invoked by TanStack Table for this column's header cell.
       * Flow: pass column state, filter state, and mutation handlers into the lifted header component.
       */
      header: ({ column: colInst }) => (
        <div className="space-y-1">
          <ProjectColumnHeader
            column={column}
            colInst={colInst}
            currentType={currentType}
            displayLabel={displayLabel}
            availableTypes={availableTypes}
            onMoreTypes={() => {
              requestSqlType(column);
            }}
            isColumnBusy={isColumnBusy}
            isRenaming={renamingColumn === column}
            canCast={Boolean(onCast)}
            canRename={Boolean(onRenameColumn)}
            canDelete={Boolean(onDeleteColumn)}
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
          />
          {columnHeaderExtra?.(column)}
        </div>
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
        const displayValue = cellText(cellValue);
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
        cellClassName: textCellClass,
        cellMaxWidth: isWideColumn
          ? isCollapsedColumn
            ? COLLAPSED_COLUMN_MAX_WIDTH
            : EXPANDED_COLUMN_MAX_WIDTH
          : undefined,
      },
    } satisfies ProjectTableColumnDef;
  });

  // TanStack Table instance (server-side)
  const pageIndex = pagination ? pagination.page - 1 : 0;
  const pageSize = pagination?.page_size ?? 20;
  const totalRows = rowCount;
  // Snapshot editors/local results supply totals; ordinary node pages use lookahead.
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
    features: projectTableFeatures,
    data: sanitizedData,
    getRowId: (_row, index) => rowIds?.[index] ?? String(index),
    columns: columnDefs,
    manualPagination: true,
    manualSorting: true,
    rowCount: usesLookaheadPagination ? undefined : totalRows,
    pageCount: usesLookaheadPagination ? pageIndex + 1 + (hasNext ? 1 : 0) : undefined,
    state: {
      pagination: { pageIndex, pageSize },
      sorting,
      columnPinning,
      columnSizing,
    },
    onPaginationChange: handlePaginationChange,
    onSortingChange: handleSortingChangeInternal,
    onColumnPinningChange: setColumnPinning,
    onColumnSizingChange: (updater) => {
      changePreferences({
        widths: typeof updater === 'function' ? updater(columnSizing) : updater,
      });
    },
  });

  /**
   * Computes sticky styles for pinned TanStack columns.
   * Called while rendering pinned header and body cells.
   * Flow: read the column pin state, set sticky offsets, then add edge shadows for pinned sides.
   */
  const getPinnedStyles = (
    col: ProjectTableColumn,
    variant: 'header' | 'cell',
  ): React.CSSProperties | undefined => {
    const pinState = col.getIsPinned();
    if (!pinState) return undefined;
    const style: React.CSSProperties = {
      position: 'sticky',
      zIndex: variant === 'header' ? 30 : 5,
    };
    if (variant === 'header') style.top = 0;
    if (pinState === 'start') {
      style.insetInlineStart = `${String(col.getStart('start') + (rowActions ? ROW_ACTIONS_WIDTH : 0))}px`;
      style.boxShadow = '2px 0 0 -1px var(--vscode-surface-border)';
    } else {
      style.insetInlineEnd = `${String(col.getStart('end'))}px`;
      style.boxShadow = '-2px 0 0 -1px var(--vscode-surface-border)';
    }
    return style;
  };

  const tableRows = tableInstance.getRowModel().rows;
  const visibleColumnCount =
    Math.max(tableInstance.getVisibleLeafColumns().length, 1) + (rowActions ? 1 : 0);
  const hasPreviousPage = pageIndex > 0;
  const hasNextPage = usesLookaheadPagination
    ? hasNext
    : totalRows !== undefined && (pageIndex + 1) * pageSize < totalRows;
  const { detailPayload, detailOpen, setDetailOpen, openDetailAt, navigation } = useRowDetailDialog(
    {
      sequenceKey: `${projectKey ?? ''}\0${nodeId ?? ''}\0${String(pageSize)}\0${JSON.stringify(sorting)}`,
      items: rowDetailData ?? sanitizedData,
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

  if (pageError != null && sanitizedData.length === 0)
    return (
      <OperationError title="Couldn't load Data Block" error={pageError} onRetry={onRetryPage} />
    );

  if (loading) {
    return (
      <div className="flex items-center justify-center py-12">
        <div className="flex items-center space-x-3">
          <Loader2 className="h-6 w-6 animate-spin text-link" />
          <span className="text-body font-medium text-description">Loading data...</span>
        </div>
      </div>
    );
  }

  return (
    <>
      <div className="flex h-full w-full flex-col min-h-0">
        <span
          ref={widthProbe}
          aria-hidden
          className={cn(textCellClass, 'pointer-events-none invisible absolute')}
        />
        {pageError != null && (
          <OperationError
            title="Couldn't load Data Block"
            error={pageError}
            onRetry={onRetryPage}
          />
        )}
        {columnError != null && !datetimeModal && !sqlTypeModal && (
          <OperationError title="Couldn't change column" error={columnError} />
        )}
        <ScrollArea viewportRef={viewportRef} scrollbars="both" className="flex-1 bg-surface">
          <Table disableContainer className="w-max table-auto">
            <TableHeader className="sticky top-0 z-20 bg-panel">
              {tableInstance.getHeaderGroups().map((hg) => (
                <TableRow key={hg.id}>
                  {rowActions && (
                    <TableHead
                      className="sticky start-0 z-40 border-r border-surface-border bg-panel px-1"
                      style={{
                        width: ROW_ACTIONS_WIDTH,
                        minWidth: ROW_ACTIONS_WIDTH,
                        maxWidth: ROW_ACTIONS_WIDTH,
                      }}
                    >
                      {rowActions.header ?? <span className="sr-only">Row actions</span>}
                    </TableHead>
                  )}
                  {hg.headers.map((header) => {
                    const meta = header.column.columnDef.meta;
                    return (
                      <TableHead
                        key={header.id}
                        data-column={header.column.id}
                        className={cn(
                          meta?.headerClassName,
                          'h-8 px-1 py-1 last:border-r-0',
                          header.column.getIsPinned() ? 'bg-panel' : 'bg-panel',
                          revealColumns?.includes(header.column.id) &&
                            'ring-1 ring-inset ring-link',
                        )}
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
                          ...getPinnedStyles(header.column, 'header'),
                        }}
                      >
                        {/* Local definitions are render callbacks. Keeping the rendered header's
                            identity preserves open menus and name drafts during a row refresh. */}
                        {header.isPlaceholder
                          ? null
                          : typeof header.column.columnDef.header === 'function'
                            ? header.column.columnDef.header(header.getContext())
                            : header.column.columnDef.header}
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
                  className="cursor-pointer transition-colors duration-150 hover:bg-panel/40 [&>td]:px-1 [&>td]:py-1"
                  onClick={(event) => {
                    if (!renderCell || rowDetailData)
                      inspectAnalysisRow(event, () => openDetailAt(row.index));
                  }}
                >
                  {rowActions && (
                    <TableCell
                      className="sticky start-0 z-10 border-r border-surface-border bg-surface"
                      style={{
                        width: ROW_ACTIONS_WIDTH,
                        minWidth: ROW_ACTIONS_WIDTH,
                        maxWidth: ROW_ACTIONS_WIDTH,
                      }}
                    >
                      {rowActions.render(row.index)}
                    </TableCell>
                  )}
                  {row.getVisibleCells().map((cell) => {
                    const meta = cell.column.columnDef.meta;
                    const editor = renderCell?.(row.index, cell.column.id);
                    return (
                      <TableCell
                        key={cell.id}
                        className={cn(
                          meta?.cellClassName,
                          'last:border-r-0',
                          cell.column.getIsPinned() ? 'bg-surface' : undefined,
                        )}
                        style={{
                          ...(meta?.cellMinWidth
                            ? { minWidth: `${String(meta.cellMinWidth)}px` }
                            : {}),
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
                          ...getPinnedStyles(cell.column, 'cell'),
                        }}
                      >
                        {editor !== undefined
                          ? editor
                          : flexRender(cell.column.columnDef.cell, cell.getContext())}
                      </TableCell>
                    );
                  })}
                </TableRow>
              ))}
              {tableRows.length === 0 && (
                <TableRow>
                  <TableCell
                    colSpan={visibleColumnCount}
                    className="px-4 py-6 text-center text-body text-description"
                  >
                    No rows to display. This Data Block is empty or no rows match the current
                    filters.
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
        </ScrollArea>
        <TablePaginationFooter
          onPageChange={(page) => tableInstance.setPageIndex(page)}
          onPageSizeChange={(size) => tableInstance.setPageSize(size)}
          pageIndex={pageIndex}
          pageSize={pageSize}
          rowCount={usesLookaheadPagination ? undefined : totalRows}
          hasNext={usesLookaheadPagination ? hasNext : undefined}
          loading={fetching}
          compact
        />
      </div>

      <DatetimeFormatPanel
        open={datetimeModal !== null}
        error={columnError}
        onClose={() => {
          setColumnError(undefined);
          closeDatetimeModal();
        }}
        onConfirm={(format) => {
          setColumnError(undefined);
          return handleDatetimeFormatConfirm(format);
        }}
        columnName={datetimeModal?.column ?? ''}
        examples={
          examples.data ??
          sanitizedData
            .flatMap((row) => {
              const value = datetimeModal ? row[datetimeModal.column] : null;
              return value == null
                ? []
                : [
                    typeof value === 'string'
                      ? value
                      : (JSON.stringify(value, (_key, item: unknown) =>
                          typeof item === 'bigint' ? item.toString() : item,
                        ) ?? ''),
                  ];
            })
            .slice(0, 3)
        }
        examplesError={examples.error}
      />
      {sqlTypeModal && (
        <SqlTypeDialog
          base={base}
          column={sqlTypeModal.column}
          nodeName={sqlTypeModal.nodeName}
          applying={loadingCast[sqlTypeModal.column] ?? false}
          error={columnError}
          onClose={() => {
            setColumnError(undefined);
            closeSqlTypeModal();
          }}
          onCast={(type) => {
            setColumnError(undefined);
            return confirmSqlType(type);
          }}
        />
      )}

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
        pdfContext={{ base, fields: columnFields }}
        navigation={navigation}
      />
    </>
  );
}
