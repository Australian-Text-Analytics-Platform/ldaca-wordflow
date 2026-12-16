import { ANNOTATION_TEXT_CELL_CLASS } from '@/features/views/annotation/annotationTableStyles';
import { columnFieldsOf } from '@/features/workspace/common/columnTypeOptions';
import { DataBlockDownloadButton } from '@/features/views/common/components/DataBlockDownloadButton';
import HelpIcon from '@/components/help/HelpIcon';
import { ArrowRight } from 'lucide-react';
import { AnnotationRowViewButton } from '@/features/views/annotation/components/AnnotationRowViewer';
import { buildAnnotationRowDetailPayload } from '@/features/views/annotation/components/annotationRowDetail';
import { useAnnotationRowViewer } from '@/features/views/annotation/hooks/useAnnotationRowViewer';
import { Fragment, useState, type ReactNode } from 'react';
import {
  ColumnReorderProvider,
  DraggableTableHead,
} from '@/features/views/common/components/ColumnDragHandle';
import { orderColumns } from '@/features/views/common/columnOrder';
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
import { AnnotationColumnFilterMenu } from '@/features/views/annotation/components/AnnotationColumnFilterMenu';
import {
  ColumnComparisonHeader,
  ColumnComparisonSelector,
} from '@/features/views/annotation/components/ColumnComparison';
import {
  type IntercoderReliabilityMetric,
  type OrderedScale,
} from '@/features/views/annotation/columnComparisonModel';
import { MetadataColumnSelector } from '@/features/views/common/components/MetadataColumnSelector';
import { ServerPaginationFooter } from '@/features/views/common/components/ServerPaginationFooter';
import {
  useCodebookFit,
  useCodeCombinations,
  useFullColumnComparisons,
} from '@/features/views/annotation/hooks/useFullColumnComparisons';
import { annotationColumnCodebookHint } from '@/features/views/annotation/codebookFit';
import { MultiCoderAlphaBadge } from '@/features/views/annotation/components/MultiCoderAlphaBadge';
import { type ServerColumnDef, useServerTable } from '@/features/views/common/hooks/useServerTable';
import {
  annotationValuesDiffer,
  isInvalidAnnotationLabel,
  normalizeAnnotationClassOptions,
  NOT_A_CODE_EXPLANATION,
} from '@/features/views/annotation/annotationLabelModel';
import { useAnnotationNodePage } from '@/features/views/annotation/hooks/useAnnotationNodePage';
import { useAnnotationRowFilter } from '@/features/views/annotation/hooks/useAnnotationRowFilter';
import { toBgColor } from '@/features/views/common/vizPalette';
import { AnnotationCorrectionColumnControl } from '@/features/views/annotation/components/AnnotationCorrectionColumnControl';
import { AnnotationComparisonCell } from './AnnotationComparisonCell';
import { AnnotationTableFrame } from '@/features/views/annotation/components/AnnotationTableFrame';
import { CurrentAnnotationValueItem } from '@/features/views/annotation/components/CurrentAnnotationValueItem';
import { useWorkspaceActions } from '@/features/workspace/common/hooks/useWorkspaceActions';
import { isSupportedColumnField } from '@/lib/arrow/semanticTypes';
import { isLabelColumnField } from '../labelColumns';
import {
  annotationNoteColumn,
  explanationText,
  noteColumnToClear,
  shownExplanationColumn,
} from '../aiExplanations';
import { ExplanationsToggle, TextWithExplanation } from './AiExplanation';
import { toastError } from '@/lib/toastError';
import {
  annotationCellText,
  annotationValueText,
} from '@/features/views/annotation/annotationCellText';

const DEFAULT_PAGE_SIZE = 10;
const NO_CORRECTION_VALUE = '__no_correction__';

/** The correction and its arrow, kept beside the annotation column (issue 373). */
const CORRECTION_GROUP = '__correction__';

interface RunAllReviewTableProps {
  workspaceId: string;
  nodeId: string;
  /** Shows a download icon for the reviewed Data Block (issue 352). */
  nodeName?: string;
  sql: string;
  sourceColumns: string[];
  sourceColor: string;
  title: string;
  guidanceTarget?: string;
  requiredColumns: string[];
  comparisonColumn: string;
  comparisonColumns: string[];
  onComparisonColumnsChange: (columns: string[]) => void;
  reliabilityMetric: IntercoderReliabilityMetric;
  onReliabilityMetricChange: (metric: IntercoderReliabilityMetric) => void;
  metadataColumns: string[];
  onMetadataColumnsChange: (columns: string[]) => void;
  /** Shared per-tab result-table height; null keeps the default. */
  correction: {
    column: string | null;
    classOptions: string[];
    onColumnChange: (column: string | null) => void;
    onCreate: () => void;
    onUseAsExample: () => void;
    disabled?: boolean;
  };
  rowCount: number;
  /** The Run's codebook as an ordered scale; null for categories. */
  scale?: OrderedScale | null;
  /** Column order from dragged headers, and how to save a new one (issue 373). */
  columnOrder?: readonly string[];
  onReorderColumns?: (order: string[]) => void;
  /** Whether every AI explanation is shown under its text, and how to change that. */
  explanations: { shown: boolean; onShownChange: (shown: boolean) => void };
}

/**
 * Renders a current Data Block projection for the durable Review phase.
 * Used by: AnnotationFeature after Run All. Flow: query the server-paginated Data Block and keep
 * comparison values masked until revealed. Full-table reliability and the row filter work while
 * masked; only per-row values and difference tint wait for reveal. One mount-local row filter
 * (difference and/or existence) may sit on the annotation column or one comparison column at a
 * time; empty, blank, and non-Codebook cells never count as differences or as values.
 */
export function RunAllReviewTable({
  workspaceId,
  nodeId,
  nodeName,
  sql,
  sourceColumns,
  sourceColor,
  title,
  guidanceTarget,
  requiredColumns,
  comparisonColumn,
  comparisonColumns,
  onComparisonColumnsChange,
  reliabilityMetric,
  onReliabilityMetricChange,
  scale = null,
  metadataColumns,
  onMetadataColumnsChange,
  correction,
  rowCount,
  columnOrder = [],
  onReorderColumns,
  explanations,
}: RunAllReviewTableProps) {
  const correctionColumn = correction.column;
  const classOptions = normalizeAnnotationClassOptions(correction.classOptions);
  const textColumn = requiredColumns[0];
  const { setCell } = useWorkspaceActions();
  const [correctionSelections, setCorrectionSelections] = useState<Record<string, string | null>>(
    {},
  );
  const [savingCorrectionRows, setSavingCorrectionRows] = useState<Set<string>>(new Set());
  const [revealedComparisonColumns, setRevealedComparisonColumns] = useState<Set<string>>(
    new Set(),
  );
  // Columns the annotation-column difference filter compares against; excludes role conflicts.
  const queryComparisonColumns = comparisonColumns.filter(
    (column) =>
      sourceColumns.includes(column) &&
      column !== textColumn &&
      column !== comparisonColumn &&
      column !== correctionColumn,
  );
  const {
    filter: activeFilter,
    valueFor: filterValueFor,
    setFor: setColumnFilter,
  } = useAnnotationRowFilter(comparisonColumn, queryComparisonColumns);
  const page = useAnnotationNodePage({
    workspaceId,
    nodeId,
    sourceSql: sql,
    sourceColumns,
    annotationColumn: comparisonColumn,
    comparisonColumns: queryComparisonColumns,
    classOptions,
    filter: activeFilter,
    rowCount,
    pageSize: DEFAULT_PAGE_SIZE,
  });
  const { pagination, setPagination, query, countQuery, sourceRowIndexColumn } = page;
  const data = query.data;
  const dataColumns = data?.columns.filter((column) => column !== sourceRowIndexColumn);
  // The result columns' types, for the type symbols in the column menus.
  const resultColumnFields = columnFieldsOf(data?.schema ?? []);
  const requiredColumnSet = new Set(requiredColumns);
  // Topic coverage is not offered as metadata (issue 200).
  const unsupportedColumnSet = new Set(
    data?.schema
      .filter((column) => !isSupportedColumnField(column.field))
      .map((column) => column.name) ?? [],
  );
  // The annotation column's AI explanations are shown with the texts (issue
  // 585), so the column is not offered as metadata: each text carries its own.
  const explanationColumn = shownExplanationColumn(comparisonColumn, resultColumnFields, [
    textColumn,
    correctionColumn,
  ]);
  const explanationOf = (row: Record<string, unknown>): string | null =>
    explanationColumn ? explanationText(row[explanationColumn]) : null;
  const availableMetadataColumns =
    dataColumns?.filter(
      (column) =>
        !requiredColumnSet.has(column) &&
        column !== correctionColumn &&
        column !== explanationColumn &&
        !unsupportedColumnSet.has(column),
    ) ?? [];
  // Text and category columns: a correction column or a Compare to column.
  const labelColumnSet = new Set(
    data?.schema
      .filter((column) => column.name !== sourceRowIndexColumn && isLabelColumnField(column.field))
      .map((column) => column.name) ?? [],
  );
  // The AI explanations are sentences, not codes: never a correction or a
  // Compare to column (issue 430).
  const noteColumn = annotationNoteColumn(comparisonColumn);
  const availableCorrectionColumns = data
    ? (dataColumns?.filter(
        (column) =>
          column !== requiredColumns[0] &&
          column !== comparisonColumn &&
          column !== noteColumn &&
          labelColumnSet.has(column),
      ) ?? [])
    : null;
  // The Compare to menu lists the correction column too, greyed out.
  const comparisonMenuColumns =
    dataColumns?.filter(
      (column) =>
        column !== requiredColumns[0] &&
        column !== comparisonColumn &&
        column !== noteColumn &&
        labelColumnSet.has(column),
    ) ?? [];
  const availableComparisonColumns = comparisonMenuColumns.filter(
    (column) => column !== correctionColumn,
  );
  const activeComparisonColumns = comparisonColumns.filter((column) =>
    availableComparisonColumns.includes(column),
  );
  const activeMetadataColumns = metadataColumns.filter(
    (column) => availableMetadataColumns.includes(column) && column !== correctionColumn,
  );
  const revealedActiveComparisonColumns = activeComparisonColumns.filter((column) =>
    revealedComparisonColumns.has(column),
  );
  const comparisonQueries = useFullColumnComparisons({
    workspaceId,
    nodeIds: [nodeId],
    sql,
    referenceColumn: comparisonColumn,
    comparisonColumns: activeComparisonColumns,
    classOptions,
  });
  // With Alpha chosen and two or more comparisons, the annotation column shows
  // Alpha across every coder (Chao, 16 Nov 2026).
  const coderColumns = [comparisonColumn, ...activeComparisonColumns];
  const showMultiCoderAlpha =
    reliabilityMetric === 'krippendorffs_alpha' && activeComparisonColumns.length >= 2;
  const codeCombinations = useCodeCombinations({
    workspaceId,
    nodeIds: [nodeId],
    sql,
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
    sql,
    columns: coderColumns,
    classOptions,
  }).data;
  const annotationFit = codebookFit?.get(comparisonColumn);
  const codebookHint = annotationColumnCodebookHint(comparisonColumn, annotationFit, classOptions);
  const visibleRequiredColumns = requiredColumns.filter(
    (column) => dataColumns?.includes(column) && column !== correctionColumn,
  );
  const supplementalColumns = [...activeComparisonColumns, ...activeMetadataColumns];
  // Columns go in the order dragged by their headers (issue 373). The
  // correction and its arrow follow the annotation column; the row viewer is first.
  const correctionAnchor = visibleRequiredColumns.includes(comparisonColumn)
    ? comparisonColumn
    : visibleRequiredColumns.at(-1);
  const defaultColumnIds = visibleRequiredColumns.flatMap((column) =>
    correctionColumn && column === correctionAnchor ? [column, CORRECTION_GROUP] : [column],
  );
  const orderedColumnIds = orderColumns([...defaultColumnIds, ...supplementalColumns], columnOrder);
  const draggableColumnIds = orderedColumnIds.filter((id) => id !== CORRECTION_GROUP);
  const renderInOrder = (cells: Record<string, ReactNode>) =>
    orderedColumnIds.map((id) => <Fragment key={id}>{cells[id]}</Fragment>);
  const tableColumns: ServerColumnDef<Record<string, unknown>>[] = [
    ...visibleRequiredColumns.map((column) => ({
      id: column,
      accessorFn: (row: Record<string, unknown>) => row[column],
    })),
    ...(correctionColumn
      ? [
          { id: 'correction_arrow', accessorFn: () => null },
          {
            id: correctionColumn,
            accessorFn: (row: Record<string, unknown>) => row[correctionColumn],
          },
        ]
      : []),
    ...supplementalColumns.map((column) => ({
      id: column,
      accessorFn: (row: Record<string, unknown>) => row[column],
    })),
  ];
  const table = useServerTable({
    data: page.rows,
    columns: tableColumns,
    rowCount: page.rowCount,
    pageIndex: pagination.pageIndex,
    pageSize: pagination.pageSize,
    onPaginationChange: setPagination,
  });
  // Read-only viewer for a whole row, including long metadata (issue 92).
  const { openRowAt, rowViewer } = useAnnotationRowViewer({
    sequenceKey: `review\0${nodeId}\0${comparisonColumn}\0${String(pagination.pageSize)}\0${JSON.stringify(activeFilter ?? null)}`,
    rows: page.rows,
    page: pagination.pageIndex + 1,
    hasPreviousPage: pagination.pageIndex > 0,
    hasNextPage: (pagination.pageIndex + 1) * pagination.pageSize < page.rowCount,
    loading: query.isFetching,
    onPageChange: (next) => {
      setPagination({ pageIndex: next - 1, pageSize: pagination.pageSize });
    },
    toPayload: (row) => {
      const rowPosition = Number(row[sourceRowIndexColumn]);
      const correctionKey = correctionColumn ? `${correctionColumn}:${String(rowPosition)}` : '';
      return buildAnnotationRowDetailPayload(row, {
        textColumn: textColumn ?? '',
        annotationColumn: comparisonColumn,
        annotationValue: row[comparisonColumn],
        correctionColumn,
        correctionValue:
          correctionColumn && Object.hasOwn(correctionSelections, correctionKey)
            ? correctionSelections[correctionKey]
            : correctionColumn
              ? row[correctionColumn]
              : null,
        comparisonColumns: activeComparisonColumns,
        revealedComparisonColumns,
        metadataColumns: [
          ...visibleRequiredColumns.filter(
            (column) => column !== textColumn && column !== comparisonColumn,
          ),
          ...activeMetadataColumns,
        ],
        classOptions,
        explanation: explanationOf(row),
      });
    },
  });

  return (
    <section aria-label={`${title} Review`} className="rounded-lg border bg-editor/60 p-4">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h3 data-guidance={guidanceTarget} className="text-body font-semibold">
          {title} Review
        </h3>
        {data ? (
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
              ordered={scale !== null}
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
              onUseAsExample={correction.onUseAsExample}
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
      {codebookHint ? (
        <p
          role="status"
          className="mb-3 rounded-md border border-warning bg-warning-background px-3 py-2 text-body"
        >
          {codebookHint}
        </p>
      ) : null}
      {query.isError || countQuery.isError ? (
        <p className="text-body text-error">Couldn't load Review.</p>
      ) : query.isLoading || countQuery.isLoading || !data ? (
        <p className="text-body text-description">Loading Review…</p>
      ) : (
        <AnnotationTableFrame
          belowTable={
            <ServerPaginationFooter
              table={table}
              pageIndex={pagination.pageIndex}
              pageSize={pagination.pageSize}
              rowCount={page.rowCount}
              loading={query.isFetching || countQuery.isFetching}
            />
          }
        >
          <Table className="w-full table-auto" disableContainer>
            <TableHeader className="sticky top-0 z-10 bg-surface">
              <ColumnReorderProvider ids={draggableColumnIds} onReorder={onReorderColumns}>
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
                    ...Object.fromEntries(
                      visibleRequiredColumns.map((column) => [
                        column,
                        <DraggableTableHead
                          key={column}
                          id={column}
                          label={column}
                          className={column === textColumn ? undefined : 'w-px whitespace-nowrap'}
                        >
                          {column === textColumn && explanationColumn ? (
                            <span className="inline-flex items-center gap-1.5">
                              <span>{column}</span>
                              <ExplanationsToggle {...explanations} />
                            </span>
                          ) : column === comparisonColumn ? (
                            <span className="inline-flex flex-col items-start gap-1">
                              {showMultiCoderAlpha ? (
                                <MultiCoderAlphaBadge
                                  {...(nodeName ? { nodeName } : {})}
                                  columns={coderColumns}
                                  combinations={codeCombinations.data}
                                  scale={scale}
                                  isLoading={codeCombinations.isLoading}
                                  isError={codeCombinations.isError}
                                  {...(codebookFit ? { codebookFit } : {})}
                                />
                              ) : null}
                              <span className="inline-flex items-center gap-1.5">
                                <span>{column}</span>
                                <AnnotationColumnFilterMenu
                                  column={column}
                                  value={filterValueFor(column)}
                                  onChange={(value) => {
                                    setColumnFilter(column, value);
                                  }}
                                  differsLabel="Differs from any comparison column"
                                  differsDisabled={activeComparisonColumns.length === 0}
                                  differsDisabledReason="Select a Compare to column first"
                                />
                              </span>
                            </span>
                          ) : activeComparisonColumns.includes(column) ? (
                            <ColumnComparisonHeader
                              {...(nodeName ? { nodeName } : {})}
                              metric={reliabilityMetric}
                              scale={scale}
                              referenceColumn={comparisonColumn}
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
                    [CORRECTION_GROUP]: correctionColumn ? (
                      <>
                        <TableHead className="w-8 px-1 text-center" aria-label="changes to">
                          <ArrowRight aria-hidden="true" className="mx-auto size-4" />
                        </TableHead>
                        <TableHead className="w-px whitespace-nowrap">
                          <>Correction: {correctionColumn}</>
                        </TableHead>
                      </>
                    ) : null,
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
                              scale={scale}
                              referenceColumn={comparisonColumn}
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
              {page.rows.length === 0 ? (
                <TableRow className="hover:bg-transparent">
                  <TableCell
                    className="h-24 text-center text-description"
                    colSpan={tableColumns.length + 1}
                  >
                    {activeFilter ? 'No rows match the filter.' : 'No rows to review.'}
                  </TableCell>
                </TableRow>
              ) : null}
              {page.rows.map((row, index) => {
                const rowPosition = Number(row[sourceRowIndexColumn]);
                const referenceValue = row[comparisonColumn];
                const correctionKey = correctionColumn
                  ? `${correctionColumn}:${String(rowPosition)}`
                  : '';
                const seededCorrection = correctionColumn
                  ? row[correctionColumn] == null
                    ? null
                    : annotationValueText(row[correctionColumn])
                  : null;
                const hasCorrectionSelection = Object.hasOwn(correctionSelections, correctionKey);
                const correctionValue = hasCorrectionSelection
                  ? (correctionSelections[correctionKey] ?? null)
                  : seededCorrection;
                const comparisonValue = (column: string): unknown =>
                  column === correctionColumn ? correctionValue : row[column];
                const referenceDiffers = revealedActiveComparisonColumns.some((column) =>
                  annotationValuesDiffer(referenceValue, comparisonValue(column), classOptions),
                );
                const differenceColor = toBgColor(sourceColor);
                return (
                  <TableRow key={rowPosition} className="align-top">
                    <TableCell className="w-8 px-1">
                      <AnnotationRowViewButton
                        rowNumber={rowPosition + 1}
                        onClick={() => {
                          openRowAt(index);
                        }}
                      />
                    </TableCell>
                    {renderInOrder({
                      ...Object.fromEntries(
                        visibleRequiredColumns.map((column) => {
                          const comparisonDiffers =
                            revealedActiveComparisonColumns.includes(column) &&
                            annotationValuesDiffer(referenceValue, row[column], classOptions);
                          const highlighted =
                            (column === comparisonColumn && referenceDiffers) || comparisonDiffers;
                          const invalid =
                            column === comparisonColumn &&
                            isInvalidAnnotationLabel(row[column], classOptions);
                          return [
                            column,
                            <TableCell
                              key={column}
                              className={
                                column === textColumn
                                  ? ANNOTATION_TEXT_CELL_CLASS
                                  : 'w-px whitespace-nowrap'
                              }
                              style={highlighted ? { backgroundColor: differenceColor } : undefined}
                            >
                              {invalid ? (
                                <span
                                  className="italic text-description"
                                  title={NOT_A_CODE_EXPLANATION}
                                >
                                  {annotationCellText(row[column])}
                                </span>
                              ) : column === textColumn ? (
                                <TextWithExplanation
                                  explanation={explanationOf(row)}
                                  shown={explanations.shown}
                                  color={sourceColor}
                                >
                                  {annotationCellText(row[column])}
                                </TextWithExplanation>
                              ) : (
                                annotationCellText(row[column])
                              )}
                            </TableCell>,
                          ];
                        }),
                      ),
                      [CORRECTION_GROUP]: correctionColumn ? (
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
                              value={correctionValue ?? NO_CORRECTION_VALUE}
                              disabled={savingCorrectionRows.has(correctionKey)}
                              onValueChange={(next) => {
                                const resolved = next === NO_CORRECTION_VALUE ? null : next;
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
                                    requiredColumns[0],
                                    comparisonColumn,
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
                                    toastError(error, "Couldn't save the annotation correction.");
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
                                className={`h-8 min-w-28 text-body ${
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
                                <SelectItem value={NO_CORRECTION_VALUE}>None</SelectItem>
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
                      ) : null,
                      ...Object.fromEntries(
                        supplementalColumns.map((column) => [
                          column,
                          <AnnotationComparisonCell
                            key={column}
                            isComparison={activeComparisonColumns.includes(column)}
                            revealed={revealedComparisonColumns.has(column)}
                            referenceValue={referenceValue}
                            value={comparisonValue(column)}
                            displayText={annotationCellText(comparisonValue(column))}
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
