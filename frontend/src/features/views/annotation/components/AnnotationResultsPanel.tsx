import { ANNOTATION_TEXT_CELL_CLASS } from '@/features/views/annotation/annotationTableStyles';
import { columnFieldsOf } from '@/features/workspace/common/columnTypeOptions';
import { DataBlockDownloadButton } from '@/features/views/common/components/DataBlockDownloadButton';
import HelpIcon from '@/components/help/HelpIcon';
import { useQueryClient } from '@tanstack/react-query';
import { ArrowRight } from 'lucide-react';
import { Fragment, useRef, useState, type ReactNode } from 'react';
import { sqlTable } from '@/api';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import {
  applyReferenceComparisonEdit,
  type ConfusionCount,
  type IntercoderReliabilityMetric,
  orderedScale,
} from '@/features/views/annotation/columnComparisonModel';
import { AnnotationColumnFilterMenu } from '@/features/views/annotation/components/AnnotationColumnFilterMenu';
import {
  ColumnComparisonHeader,
  ColumnComparisonSelector,
} from '@/features/views/annotation/components/ColumnComparison';
import { MetadataColumnSelector } from '@/features/views/common/components/MetadataColumnSelector';
import {
  ColumnReorderProvider,
  DraggableTableHead,
} from '@/features/views/common/components/ColumnDragHandle';
import { orderColumns } from '@/features/views/common/columnOrder';
import { AnnotationRowViewButton } from '@/features/views/annotation/components/AnnotationRowViewer';
import { buildAnnotationRowDetailPayload } from '@/features/views/annotation/components/annotationRowDetail';
import { useAnnotationRowViewer } from '@/features/views/annotation/hooks/useAnnotationRowViewer';
import { ServerPaginationFooter } from '@/features/views/common/components/ServerPaginationFooter';
import {
  useCodebookFit,
  useCodeCombinations,
  useFullColumnComparisons,
} from '@/features/views/annotation/hooks/useFullColumnComparisons';
import { MultiCoderAlphaBadge } from '@/features/views/annotation/components/MultiCoderAlphaBadge';
import { type ServerColumnDef, useServerTable } from '@/features/views/common/hooks/useServerTable';
import { useWorkspaceActions } from '@/features/workspace/common/hooks/useWorkspaceActions';
import { queryKeys } from '@/lib/queryKeys';
import { isSupportedColumnField } from '@/lib/arrow/semanticTypes';
import { toBgColor } from '@/features/views/common/vizPalette';
import {
  annotationValuesDiffer,
  isInvalidAnnotationLabel,
  normalizeAnnotationClassOptions,
  normalizeAnnotationLabel,
  NOT_A_CODE_EXPLANATION,
} from '../annotationLabelModel';
import { annotationColumnCodebookHint } from '../codebookFit';
import { useAnnotationClassDescriptions } from '../hooks/useAnnotationClassDescriptions';
import { type AnnotationNodePageRow, useAnnotationNodePage } from '../hooks/useAnnotationNodePage';
import { useAnnotationRowFilter } from '../hooks/useAnnotationRowFilter';
import { AnnotationCorrectionColumnControl } from './AnnotationCorrectionColumnControl';
import { AnnotationComparisonCell } from './AnnotationComparisonCell';
import { AnnotationTableFrame } from './AnnotationTableFrame';
import { CurrentAnnotationValueItem } from './CurrentAnnotationValueItem';
import { toastError } from '@/lib/toastError';
import { annotationCellText } from '../annotationCellText';
import { isLabelColumnField } from '../labelColumns';
import {
  annotationNoteColumn,
  explanationText,
  noteColumnToClear,
  shownExplanationColumn,
} from '../aiExplanations';
import { ExplanationsToggle, TextWithExplanation } from './AiExplanation';

const ANNOTATION_RESULT_PAGE_SIZE = 10;
// Radix `Select` rejects an empty-string item value, so the "clear" option uses
// a sentinel that onValueChange maps back to an unset/null annotation.
const NO_CLASS_VALUE = '__no_class__';
type AnnotationResultRow = AnnotationNodePageRow;

interface AnnotationResultsPanelProps {
  workspaceId: string | null;
  nodeId: string;
  /** Shows a download icon for the annotated Data Block (issue 352). */
  nodeName?: string;
  sourceColumns: string[];
  sourceColor: string;
  rowCount: number;
  textColumn: string;
  annotationColumn: string;
  /**
   * Codebook Data Block supplying the dropdown options; null disables them.
   * The open table follows it: a different codebook or edited codes apply at
   * once, or as soon as a save in progress finishes.
   */
  classNodeId: string | null;
  classColumn: string | null;
  descriptionColumn: string | null;
  comparisonColumns: string[];
  onComparisonColumnsChange: (columns: string[]) => void;
  reliabilityMetric: IntercoderReliabilityMetric;
  onReliabilityMetricChange: (metric: IntercoderReliabilityMetric) => void;
  metadataColumns: string[];
  onMetadataColumnsChange: (columns: string[]) => void;
  /** Shared per-tab result-table height; null keeps the default. */
  correction: {
    column: string | null;
    onColumnChange: (column: string | null) => void;
    onCreate: () => void;
    disabled?: boolean;
  };
  /** Column order from dragged headers, and how to save a new one (issue 373). */
  columnOrder?: readonly string[];
  onReorderColumns?: (order: string[]) => void;
  /** Whether every AI explanation is shown under its text, and how to change that. */
  explanations: { shown: boolean; onShownChange: (shown: boolean) => void };
}

/**
 * Read-only text + editable-annotation result table shown below the Annotation
 * parameter panel once Start is pressed, mirroring how other analysis
 * tabs surface a result table under their controls.
 *
 * Used by: AnnotationFeature after a run is triggered because reviewers want to
 * see the source text paired with the selected annotation column and assign a
 * class per row.
 *
 * Flow: fetch the current source-node page plus the class list, then render the
 * document and editable annotation columns followed by the selected read-only
 * comparison and metadata columns. Comparisons start masked: their full-table
 * reliability and row filter are always available, while per-row values and
 * difference tint wait for reveal. One mount-local row filter (difference
 * and/or existence) may sit on the annotation column or one comparison column
 * at a time; empty, blank, and non-Codebook cells never count as differences
 * or as values. The text column is plain; each annotation
 * cell is a dropdown of class names plus a leading "None" option that clears
 * the cell back to an unset value. Each
 * dropdown is seeded from the existing value. Picking a class updates the
 * dropdown and persists the cell as a canonical set_cell Data Block edit,
 * reverting on failure. Full-table comparisons share the Tab's selected target
 * columns and update their aggregate counts only after that edit succeeds.
 */
export function AnnotationResultsPanel({
  workspaceId,
  nodeId,
  nodeName,
  sourceColumns,
  sourceColor,
  rowCount,
  textColumn,
  annotationColumn,
  classNodeId,
  classColumn,
  descriptionColumn,
  comparisonColumns,
  onComparisonColumnsChange,
  reliabilityMetric,
  onReliabilityMetricChange,
  metadataColumns,
  onMetadataColumnsChange,
  correction,
  columnOrder = [],
  onReorderColumns,
  explanations,
}: AnnotationResultsPanelProps) {
  const tableViewportRef = useRef<HTMLDivElement>(null);
  const correctionColumn = correction.column;
  const { setCell } = useWorkspaceActions();
  const queryClient = useQueryClient();
  // Per-row class overrides keyed by source row position; falls back to the source value.
  const [selections, setSelections] = useState<Record<number, string | null>>({});
  const [savingRows, setSavingRows] = useState<Set<number>>(new Set());
  const [correctionSelections, setCorrectionSelections] = useState<Record<string, string | null>>(
    {},
  );
  const [savingCorrectionRows, setSavingCorrectionRows] = useState<Set<string>>(new Set());
  const [revealedComparisonColumns, setRevealedComparisonColumns] = useState<Set<string>>(
    new Set(),
  );
  const classDescriptions = useAnnotationClassDescriptions({
    workspaceId,
    nodeId: classNodeId,
    classColumn,
    descriptionColumn,
  });
  const liveCodebook = {
    classOptions: normalizeAnnotationClassOptions(
      classDescriptions.rows.map((row) => annotationCellText(row.class)),
    ),
    scale: classDescriptions.scale,
    outsideScale: classDescriptions.outsideScale,
  };
  // The table follows the selected codebook (issue 498). A save in progress
  // keeps the codes it started with, so its optimistic score update and the
  // refreshed scores agree; the new codes apply as soon as it finishes. A
  // codebook still loading keeps the previous codes rather than showing none.
  const [appliedCodebook, setAppliedCodebook] = useState(liveCodebook);
  const isSaving = savingRows.size > 0 || savingCorrectionRows.size > 0;
  const codebookChanged =
    !classDescriptions.query.isLoading &&
    JSON.stringify(liveCodebook) !== JSON.stringify(appliedCodebook);
  if (codebookChanged && !isSaving) setAppliedCodebook(liveCodebook);
  const codebookWaitsForSave = codebookChanged && isSaving;
  const classOptions = appliedCodebook.classOptions;
  // An ordered-scale codebook: its levels and the codes outside it, for the reliability statistics.
  const codebookScale = appliedCodebook.scale
    ? orderedScale(classOptions, appliedCodebook.outsideScale)
    : null;
  // Columns the annotation-column difference filter compares against; excludes role conflicts.
  const queryComparisonColumns = comparisonColumns.filter(
    (column) =>
      sourceColumns.includes(column) &&
      column !== textColumn &&
      column !== annotationColumn &&
      column !== correctionColumn,
  );
  const {
    filter: activeFilter,
    valueFor: filterValueFor,
    setFor: setColumnFilter,
  } = useAnnotationRowFilter(annotationColumn, queryComparisonColumns);
  const nodePage = useAnnotationNodePage({
    workspaceId,
    nodeId,
    sourceSql: `SELECT * FROM ${sqlTable(nodeId)}`,
    sourceColumns,
    annotationColumn,
    comparisonColumns: queryComparisonColumns,
    classOptions,
    filter: activeFilter,
    rowCount,
    pageSize: ANNOTATION_RESULT_PAGE_SIZE,
  });
  const {
    pagination,
    setPagination,
    query: resultsQuery,
    countQuery,
    rows,
    rowCount: effectiveRowCount,
    sourceRowIndexColumn,
  } = nodePage;
  const sourceSql = `SELECT * FROM ${sqlTable(nodeId)}`;
  const dataColumns = resultsQuery.data?.columns.filter(
    (column) => column !== sourceRowIndexColumn,
  );
  // Text and category columns: a correction column or a Compare to column.
  const labelColumnSet = new Set(
    resultsQuery.data?.schema
      .filter((column) => column.name !== sourceRowIndexColumn && isLabelColumnField(column.field))
      .map((column) => column.name) ?? [],
  );
  // The result columns' types, for the type symbols in the column menus.
  const resultColumnFields = columnFieldsOf(resultsQuery.data?.schema ?? []);
  // The AI explanations are sentences, not codes: never a correction or a
  // Compare to column (issue 430).
  const noteColumn = annotationNoteColumn(annotationColumn);
  // They are shown with the texts (issue 585), so the column is not offered
  // as metadata either: each text already carries its own.
  const explanationColumn = shownExplanationColumn(annotationColumn, resultColumnFields, [
    textColumn,
    correctionColumn,
  ]);
  const availableCorrectionColumns = resultsQuery.data
    ? (dataColumns?.filter(
        (column) =>
          column !== textColumn &&
          column !== annotationColumn &&
          column !== noteColumn &&
          labelColumnSet.has(column),
      ) ?? [])
    : null;
  // The Compare to menu lists the correction column too, greyed out.
  const comparisonMenuColumns =
    dataColumns?.filter(
      (column) =>
        column !== textColumn &&
        column !== annotationColumn &&
        column !== noteColumn &&
        labelColumnSet.has(column),
    ) ?? [];
  const availableComparisonColumns = comparisonMenuColumns.filter(
    (column) => column !== correctionColumn,
  );
  // Topic coverage is not offered as metadata (issue 200).
  const unsupportedColumnSet = new Set(
    resultsQuery.data?.schema
      .filter((column) => !isSupportedColumnField(column.field))
      .map((column) => column.name) ?? [],
  );
  const availableMetadataColumns =
    dataColumns?.filter(
      (column) =>
        column !== textColumn &&
        column !== annotationColumn &&
        column !== correctionColumn &&
        column !== explanationColumn &&
        !unsupportedColumnSet.has(column),
    ) ?? [];
  const activeComparisonColumns = comparisonColumns.filter((column) =>
    availableComparisonColumns.includes(column),
  );
  const activeMetadataColumns = metadataColumns.filter((column) =>
    availableMetadataColumns.includes(column),
  );
  const revealedActiveComparisonColumns = activeComparisonColumns.filter((column) =>
    revealedComparisonColumns.has(column),
  );
  const supplementalColumns = [...activeComparisonColumns, ...activeMetadataColumns];
  // Columns go in the order dragged by their headers (issue 373); a correction
  // and its arrow stay with the annotation column, the row viewer first.
  const orderedColumnIds = orderColumns(
    [textColumn, annotationColumn, ...supplementalColumns],
    columnOrder,
  );
  const renderInOrder = (cells: Record<string, ReactNode>) =>
    orderedColumnIds.map((id) => <Fragment key={id}>{cells[id]}</Fragment>);
  const tableColumns: ServerColumnDef<AnnotationResultRow>[] = [
    { id: textColumn, accessorFn: (row) => row[textColumn] },
    { id: annotationColumn, accessorFn: (row) => row[annotationColumn] },
    ...(correctionColumn
      ? [
          { id: 'correction_arrow', accessorFn: () => null },
          { id: correctionColumn, accessorFn: (row: AnnotationResultRow) => row[correctionColumn] },
        ]
      : []),
    ...supplementalColumns.map((column) => ({
      id: column,
      accessorFn: (row: AnnotationResultRow) => row[column],
    })),
  ];
  const table = useServerTable({
    data: rows,
    columns: tableColumns,
    rowCount: effectiveRowCount,
    pageIndex: pagination.pageIndex,
    pageSize: pagination.pageSize,
    onPaginationChange: (next) => {
      if (next.pageIndex !== pagination.pageIndex || next.pageSize !== pagination.pageSize) {
        if (tableViewportRef.current) tableViewportRef.current.scrollTop = 0;
      }
      setPagination(next);
    },
  });
  // A row's explanation; none once its label was changed by hand here, since
  // the edit emptied it and the page may not have been read again yet.
  const explanationOf = (row: AnnotationResultRow): string | null =>
    explanationColumn && !Object.hasOwn(selections, Number(row[sourceRowIndexColumn]))
      ? explanationText(row[explanationColumn])
      : null;
  // Read-only viewer for a whole row, including long metadata (issue 92).
  const { openRowAt, rowViewer } = useAnnotationRowViewer({
    sequenceKey: `${nodeId}\0${annotationColumn}\0${String(pagination.pageSize)}\0${JSON.stringify(activeFilter ?? null)}`,
    rows,
    page: pagination.pageIndex + 1,
    hasPreviousPage: pagination.pageIndex > 0,
    hasNextPage: (pagination.pageIndex + 1) * pagination.pageSize < effectiveRowCount,
    loading: resultsQuery.isFetching,
    onPageChange: (page) => {
      setPagination({ pageIndex: page - 1, pageSize: pagination.pageSize });
    },
    toPayload: (row) => {
      const rowPosition = Number(row[sourceRowIndexColumn]);
      const annotationValue = Object.hasOwn(selections, rowPosition)
        ? selections[rowPosition]
        : row[annotationColumn];
      const correctionKey = correctionColumn ? `${correctionColumn}:${String(rowPosition)}` : '';
      const correctionValue =
        correctionColumn && Object.hasOwn(correctionSelections, correctionKey)
          ? correctionSelections[correctionKey]
          : correctionColumn
            ? row[correctionColumn]
            : null;
      return buildAnnotationRowDetailPayload(row, {
        textColumn,
        annotationColumn,
        annotationValue,
        correctionColumn,
        correctionValue,
        comparisonColumns: activeComparisonColumns,
        revealedComparisonColumns,
        metadataColumns: activeMetadataColumns,
        classOptions,
        explanation: explanationOf(row),
      });
    },
  });
  const comparisonQueries = useFullColumnComparisons({
    workspaceId,
    nodeIds: [nodeId],
    sql: sourceSql,
    referenceColumn: annotationColumn,
    comparisonColumns: activeComparisonColumns,
    classOptions,
  });
  // With Alpha chosen and two or more comparisons, the annotation column shows
  // Alpha across every coder (Chao, 16 Nov 2026).
  const coderColumns = [annotationColumn, ...activeComparisonColumns];
  const showMultiCoderAlpha =
    reliabilityMetric === 'krippendorffs_alpha' && activeComparisonColumns.length >= 2;
  const codeCombinations = useCodeCombinations({
    workspaceId,
    nodeIds: [nodeId],
    sql: sourceSql,
    columns: coderColumns,
    classOptions,
    enabled: showMultiCoderAlpha,
  });
  const comparisonQueryByColumn = new Map(
    activeComparisonColumns.map((column, index) => [column, comparisonQueries[index]]),
  );
  // How many values in each scored column are not codes, so the scores can
  // say which columns they leave out (issue 498).
  const codebookFit = useCodebookFit({
    workspaceId,
    nodeIds: [nodeId],
    sql: sourceSql,
    columns: coderColumns,
    classOptions,
  }).data;
  const annotationFit = codebookFit?.get(annotationColumn);
  const codebookHint = annotationColumnCodebookHint(annotationColumn, annotationFit, classOptions);

  return (
    <section aria-label="Annotation Results" className="mt-5 rounded-lg border bg-editor/60 p-4">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h3 data-guidance="annotation-manual-results" className="text-body font-semibold">
          Annotations
        </h3>
        {resultsQuery.data ? (
          <div className="flex flex-wrap items-center gap-2">
            <ColumnComparisonSelector
              availableColumns={comparisonMenuColumns}
              correctionColumn={correctionColumn}
              columnFields={resultColumnFields}
              selectedColumns={activeComparisonColumns}
              onSelectedColumnsChange={(columns) => {
                const selected = columns.filter((column) => column !== correctionColumn);
                setRevealedComparisonColumns(
                  (current) => new Set([...current].filter((column) => selected.includes(column))),
                );
                onComparisonColumnsChange(selected);
              }}
              metric={reliabilityMetric}
              onMetricChange={onReliabilityMetricChange}
              ordered={codebookScale !== null}
              disabledColumns={activeMetadataColumns}
            />
            <AnnotationCorrectionColumnControl
              value={correctionColumn}
              availableColumns={availableCorrectionColumns}
              columnFields={resultColumnFields}
              onValueChange={(column) => {
                if (column) {
                  onComparisonColumnsChange(
                    activeComparisonColumns.filter((selected) => selected !== column),
                  );
                  onMetadataColumnsChange(
                    activeMetadataColumns.filter((selected) => selected !== column),
                  );
                  setRevealedComparisonColumns((current) => {
                    const next = new Set(current);
                    next.delete(column);
                    return next;
                  });
                }
                correction.onColumnChange(column);
              }}
              onCreate={correction.onCreate}
              disabled={correction.disabled}
            />
            <MetadataColumnSelector
              availableColumns={availableMetadataColumns}
              columnFields={resultColumnFields}
              selectedColumns={activeMetadataColumns}
              onSelectedColumnsChange={onMetadataColumnsChange}
              disabledColumns={activeComparisonColumns}
            />
            {nodeName && workspaceId ? (
              <DataBlockDownloadButton
                workspaceId={workspaceId}
                nodeId={nodeId}
                nodeName={nodeName}
                label="Annotation table"
              />
            ) : null}
            {/* One help icon for the whole toolbar (Chao's one-per-row rule). */}
            <HelpIcon
              targetKey="analysis.annotation.table-toolbar"
              label="About the table toolbar"
              tooltip="What Compare to, Correction, Use as example, Show metadata and download do."
            />
          </div>
        ) : null}
      </div>
      {codebookWaitsForSave ? (
        <p role="status" className="mb-3 text-body text-description">
          The codebook changed. The table will update when the save finishes.
        </p>
      ) : null}
      {codebookHint ? (
        <p
          role="status"
          className="mb-3 rounded-md border border-warning bg-warning-background px-3 py-2 text-body"
        >
          {codebookHint}
        </p>
      ) : null}
      {resultsQuery.isLoading || countQuery.isLoading ? (
        <div className="rounded-md border border-surface-border px-4 py-3 text-body text-description">
          Loading annotations…
        </div>
      ) : resultsQuery.isError || countQuery.isError ? (
        <div className="rounded-md border border-error/30 bg-error/5 px-4 py-3 text-body text-error">
          Could not load annotations.
        </div>
      ) : (
        <AnnotationTableFrame
          viewportRef={tableViewportRef}
          belowTable={
            <ServerPaginationFooter
              table={table}
              pageIndex={pagination.pageIndex}
              pageSize={pagination.pageSize}
              rowCount={effectiveRowCount}
              loading={resultsQuery.isFetching}
            />
          }
        >
          <Table className="w-full table-auto" disableContainer>
            <TableHeader className="sticky top-0 z-10 bg-surface">
              <ColumnReorderProvider ids={orderedColumnIds} onReorder={onReorderColumns}>
                <TableRow className="[&>th]:align-bottom">
                  <TableHead className="w-8 px-1">
                    <span className="sr-only">View row</span>
                    <HelpIcon
                      targetKey="analysis.annotation.row-viewer"
                      label="About the row viewer"
                      tooltip="Use the button at the start of a row to read the whole row."
                      className="h-5 w-5 text-description"
                    />
                  </TableHead>
                  {renderInOrder({
                    [textColumn]: (
                      <DraggableTableHead id={textColumn} label={textColumn}>
                        {explanationColumn ? (
                          <span className="inline-flex items-center gap-1.5">
                            <span>{textColumn}</span>
                            <ExplanationsToggle {...explanations} />
                          </span>
                        ) : (
                          textColumn
                        )}
                      </DraggableTableHead>
                    ),
                    [annotationColumn]: (
                      <>
                        <DraggableTableHead
                          id={annotationColumn}
                          label={annotationColumn}
                          className="w-px whitespace-nowrap"
                        >
                          <span className="inline-flex flex-col items-start gap-1">
                            {showMultiCoderAlpha ? (
                              <MultiCoderAlphaBadge
                                {...(nodeName ? { nodeName } : {})}
                                columns={coderColumns}
                                combinations={codeCombinations.data}
                                scale={codebookScale}
                                isLoading={codeCombinations.isLoading}
                                isError={codeCombinations.isError}
                                {...(codebookFit ? { codebookFit } : {})}
                              />
                            ) : null}
                            <span className="inline-flex items-center gap-1.5">
                              <span>{annotationColumn}</span>
                              <AnnotationColumnFilterMenu
                                column={annotationColumn}
                                value={filterValueFor(annotationColumn)}
                                onChange={(value) => {
                                  setColumnFilter(annotationColumn, value);
                                }}
                                differsLabel="Differs from any comparison column"
                                differsDisabled={activeComparisonColumns.length === 0}
                                differsDisabledReason="Select a Compare to column first"
                              />
                            </span>
                          </span>
                        </DraggableTableHead>
                        {correctionColumn ? (
                          <>
                            <TableHead className="w-8 px-1 text-center" aria-label="changes to">
                              <ArrowRight aria-hidden="true" className="mx-auto size-4" />
                            </TableHead>
                            <TableHead className="w-px whitespace-nowrap">
                              <>Correction: {correctionColumn}</>
                            </TableHead>
                          </>
                        ) : null}
                      </>
                    ),
                    ...Object.fromEntries(
                      supplementalColumns.map((column) => [
                        column,
                        <DraggableTableHead
                          key={column}
                          id={column}
                          label={column}
                          className="w-px whitespace-nowrap"
                        >
                          {activeComparisonColumns.includes(column) ? (
                            <ColumnComparisonHeader
                              {...(nodeName ? { nodeName } : {})}
                              metric={reliabilityMetric}
                              scale={codebookScale}
                              referenceColumn={annotationColumn}
                              comparisonColumn={column}
                              rows={comparisonQueryByColumn.get(column)?.data}
                              isLoading={comparisonQueryByColumn.get(column)?.isLoading ?? true}
                              isError={comparisonQueryByColumn.get(column)?.isError ?? false}
                              revealed={revealedComparisonColumns.has(column)}
                              onRevealedChange={(revealed) => {
                                setRevealedComparisonColumns((current) => {
                                  const next = new Set(current);
                                  if (revealed) next.add(column);
                                  else next.delete(column);
                                  return next;
                                });
                              }}
                              filter={filterValueFor(column)}
                              onFilterChange={(value) => {
                                setColumnFilter(column, value);
                              }}
                              codebookFit={{
                                reference: annotationFit,
                                comparison: codebookFit?.get(column),
                              }}
                            />
                          ) : (
                            column
                          )}
                        </DraggableTableHead>,
                      ]),
                    ),
                  })}
                </TableRow>
              </ColumnReorderProvider>
            </TableHeader>
            <TableBody>
              {rows.length === 0 ? (
                <TableRow className="hover:bg-transparent">
                  <TableCell
                    className="h-24 text-center text-description"
                    colSpan={tableColumns.length + 1}
                  >
                    {activeFilter ? 'No rows match the filter.' : 'No rows to annotate.'}
                  </TableCell>
                </TableRow>
              ) : null}
              {rows.map((row, index) => {
                const rowPosition = Number(row[sourceRowIndexColumn]);
                const seeded =
                  row[annotationColumn] == null ? null : annotationCellText(row[annotationColumn]);
                const hasSelection = Object.hasOwn(selections, rowPosition);
                const committedValue: string | null =
                  (hasSelection ? selections[rowPosition] : seeded) ?? null;
                const value = committedValue ?? '';
                const correctionKey = correctionColumn
                  ? `${correctionColumn}:${String(rowPosition)}`
                  : '';
                const seededCorrection = correctionColumn
                  ? row[correctionColumn] == null
                    ? null
                    : annotationCellText(row[correctionColumn])
                  : null;
                const hasCorrectionSelection = Object.hasOwn(correctionSelections, correctionKey);
                const correctionValue = hasCorrectionSelection
                  ? (correctionSelections[correctionKey] ?? null)
                  : seededCorrection;
                const comparisonValue = (column: string): unknown =>
                  column === correctionColumn ? correctionValue : row[column];
                const annotationDiffers = revealedActiveComparisonColumns.some((column) =>
                  annotationValuesDiffer(committedValue, comparisonValue(column), classOptions),
                );
                const differenceColor = toBgColor(sourceColor);
                return (
                  <TableRow
                    key={rowPosition}
                    className="align-top"
                    style={{
                      backgroundColor:
                        index % 2 === 0
                          ? 'var(--vscode-surface-background)'
                          : 'var(--vscode-list-hoverBackground)',
                    }}
                  >
                    <TableCell className="w-8 px-1">
                      <AnnotationRowViewButton
                        rowNumber={rowPosition + 1}
                        onClick={() => {
                          openRowAt(index);
                        }}
                      />
                    </TableCell>
                    {renderInOrder({
                      [textColumn]: (
                        <TableCell className={ANNOTATION_TEXT_CELL_CLASS}>
                          <TextWithExplanation
                            explanation={explanationOf(row)}
                            shown={explanations.shown}
                            color={sourceColor}
                          >
                            {annotationCellText(row[textColumn])}
                          </TextWithExplanation>
                        </TableCell>
                      ),
                      [annotationColumn]: (
                        <>
                          <TableCell
                            style={
                              annotationDiffers ? { backgroundColor: differenceColor } : undefined
                            }
                          >
                            <Select
                              // `value` is always a string ('' when unset); passing it
                              // directly keeps the Select controlled for its lifetime.
                              // Radix shows the placeholder for '' as well as undefined.
                              value={value}
                              onValueChange={(next) => {
                                const resolved = next === NO_CLASS_VALUE ? null : next;
                                const previousOverride: string | null =
                                  selections[rowPosition] ?? null;
                                const comparisonKeys = activeComparisonColumns.map((column) =>
                                  queryKeys.annotationColumnComparison(
                                    workspaceId ?? '',
                                    [nodeId],
                                    sourceSql,
                                    annotationColumn,
                                    column,
                                    classOptions,
                                  ),
                                );
                                const comparisonValues = activeComparisonColumns.map((column) =>
                                  normalizeAnnotationLabel(row[column], classOptions),
                                );
                                setSelections((current) => ({
                                  ...current,
                                  [rowPosition]: resolved,
                                }));
                                setSavingRows((current) => new Set(current).add(rowPosition));
                                void Promise.all(
                                  comparisonKeys.map((queryKey) =>
                                    queryClient.cancelQueries({ queryKey, exact: true }),
                                  ),
                                )
                                  .then(() =>
                                    setCell(
                                      nodeId,
                                      annotationColumn,
                                      rowPosition,
                                      resolved,
                                      classOptions,
                                      // A label changed by hand loses its AI explanation.
                                      ...noteColumnToClear(annotationColumn, dataColumns, [
                                        textColumn,
                                        correctionColumn,
                                      ]),
                                    ),
                                  )
                                  .then(() => {
                                    comparisonKeys.forEach((queryKey, comparisonIndex) => {
                                      const current =
                                        queryClient.getQueryData<ConfusionCount[]>(queryKey);
                                      if (current) {
                                        queryClient.setQueryData<ConfusionCount[]>(
                                          queryKey,
                                          applyReferenceComparisonEdit(current, {
                                            previousReference: normalizeAnnotationLabel(
                                              committedValue,
                                              classOptions,
                                            ),
                                            nextReference: resolved,
                                            comparison: comparisonValues[comparisonIndex] ?? null,
                                          }),
                                        );
                                      } else {
                                        void queryClient.refetchQueries({
                                          queryKey,
                                          exact: true,
                                          type: 'active',
                                        });
                                      }
                                    });
                                    // The multi-coder Alpha and the codebook counts include this column too.
                                    void queryClient.invalidateQueries({
                                      queryKey: [
                                        'workspaces',
                                        workspaceId ?? '',
                                        'annotation-coder-agreement',
                                      ],
                                    });
                                    void queryClient.invalidateQueries({
                                      queryKey: [
                                        'workspaces',
                                        workspaceId ?? '',
                                        'annotation-codebook-fit',
                                      ],
                                    });
                                    return nodePage.refreshFilteredRows();
                                  })
                                  .catch((error: unknown) => {
                                    setSelections((current) => {
                                      const nextSelections = { ...current };
                                      if (hasSelection)
                                        nextSelections[rowPosition] = previousOverride;
                                      else Reflect.deleteProperty(nextSelections, rowPosition);
                                      return nextSelections;
                                    });
                                    comparisonKeys.forEach((queryKey) => {
                                      if (!queryClient.getQueryData(queryKey)) {
                                        void queryClient.refetchQueries({
                                          queryKey,
                                          exact: true,
                                          type: 'active',
                                        });
                                      }
                                    });
                                    toastError(error, "Couldn't save the annotation.");
                                  })
                                  .finally(() => {
                                    setSavingRows((current) => {
                                      const nextSaving = new Set(current);
                                      nextSaving.delete(rowPosition);
                                      return nextSaving;
                                    });
                                  });
                              }}
                              disabled={savingRows.has(rowPosition)}
                            >
                              <SelectTrigger
                                aria-label={`Class for row ${String(rowPosition + 1)}`}
                                className={`w-full text-body ${
                                  isInvalidAnnotationLabel(committedValue, classOptions)
                                    ? 'italic text-description'
                                    : ''
                                }`}
                                title={
                                  isInvalidAnnotationLabel(committedValue, classOptions)
                                    ? NOT_A_CODE_EXPLANATION
                                    : undefined
                                }
                              >
                                <SelectValue placeholder="Select code" />
                              </SelectTrigger>
                              <SelectContent>
                                <SelectItem value={NO_CLASS_VALUE} className="text-description">
                                  None
                                </SelectItem>
                                <CurrentAnnotationValueItem
                                  value={committedValue}
                                  classOptions={classOptions}
                                />
                                {classOptions.map((name) => (
                                  <SelectItem key={name} value={name}>
                                    {name}
                                  </SelectItem>
                                ))}
                              </SelectContent>
                            </Select>
                          </TableCell>
                          {correctionColumn ? (
                            <>
                              <TableCell className="w-8 px-1 text-center">
                                <ArrowRight
                                  role="img"
                                  aria-label="corrected to"
                                  className="mx-auto size-4 text-description"
                                />
                              </TableCell>
                              <TableCell className="w-px">
                                <Select
                                  value={correctionValue ?? NO_CLASS_VALUE}
                                  disabled={savingCorrectionRows.has(correctionKey)}
                                  onValueChange={(next) => {
                                    const resolved = next === NO_CLASS_VALUE ? null : next;
                                    const previous = correctionValue;
                                    setCorrectionSelections((current) => ({
                                      ...current,
                                      [correctionKey]: resolved,
                                    }));
                                    setSavingCorrectionRows((current) =>
                                      new Set(current).add(correctionKey),
                                    );
                                    void setCell(
                                      nodeId,
                                      correctionColumn,
                                      rowPosition,
                                      resolved,
                                      classOptions,
                                      // A correction column that a Run once annotated
                                      // has notes of its own.
                                      ...noteColumnToClear(correctionColumn, dataColumns, [
                                        textColumn,
                                        annotationColumn,
                                      ]),
                                    )
                                      .catch((error: unknown) => {
                                        setCorrectionSelections((current) => {
                                          const nextSelections = { ...current };
                                          if (hasCorrectionSelection) {
                                            nextSelections[correctionKey] = previous;
                                          } else {
                                            Reflect.deleteProperty(nextSelections, correctionKey);
                                          }
                                          return nextSelections;
                                        });
                                        toastError(
                                          error,
                                          "Couldn't save the annotation correction.",
                                        );
                                      })
                                      .finally(() => {
                                        setSavingCorrectionRows((current) => {
                                          const nextSaving = new Set(current);
                                          nextSaving.delete(correctionKey);
                                          return nextSaving;
                                        });
                                      });
                                  }}
                                >
                                  <SelectTrigger
                                    aria-label={`Correction for row ${String(rowPosition + 1)}`}
                                    className={`w-full text-body ${
                                      isInvalidAnnotationLabel(correctionValue, classOptions)
                                        ? 'italic text-description'
                                        : ''
                                    }`}
                                    title={
                                      isInvalidAnnotationLabel(correctionValue, classOptions)
                                        ? NOT_A_CODE_EXPLANATION
                                        : undefined
                                    }
                                  >
                                    <SelectValue placeholder="None" />
                                  </SelectTrigger>
                                  <SelectContent>
                                    <SelectItem value={NO_CLASS_VALUE} className="text-description">
                                      None
                                    </SelectItem>
                                    <CurrentAnnotationValueItem
                                      value={correctionValue}
                                      classOptions={classOptions}
                                    />
                                    {classOptions.map((name) => (
                                      <SelectItem key={name} value={name}>
                                        {name}
                                      </SelectItem>
                                    ))}
                                  </SelectContent>
                                </Select>
                              </TableCell>
                            </>
                          ) : null}
                        </>
                      ),
                      ...Object.fromEntries(
                        supplementalColumns.map((column) => [
                          column,
                          <AnnotationComparisonCell
                            key={column}
                            isComparison={activeComparisonColumns.includes(column)}
                            revealed={revealedComparisonColumns.has(column)}
                            referenceValue={committedValue}
                            value={comparisonValue(column)}
                            displayText={annotationCellText(comparisonValue(column)) || '—'}
                            classOptions={classOptions}
                            differenceColor={differenceColor}
                          />,
                        ]),
                      ),
                    })}
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
          {rowViewer}
        </AnnotationTableFrame>
      )}
    </section>
  );
}
