import {
  ANNOTATION_NOTE_CELL_CLASS,
  ANNOTATION_NOTE_HEAD_CLASS,
  ANNOTATION_TEXT_CELL_CLASS,
} from '@/features/views/annotation/annotationTableStyles';
import HelpIcon from '@/components/help/HelpIcon';
import { ArrowRight, Loader2, RefreshCw } from 'lucide-react';
import { AnnotationRowViewButton } from '@/features/views/annotation/components/AnnotationRowViewer';
import { buildAnnotationRowDetailPayload } from '@/features/views/annotation/components/annotationRowDetail';
import { useAnnotationRowViewer } from '@/features/views/annotation/hooks/useAnnotationRowViewer';
import { Fragment, useState, type ReactNode } from 'react';
import {
  ColumnReorderProvider,
  DraggableTableHead,
} from '@/features/views/common/components/ColumnDragHandle';
import { orderColumns } from '@/features/views/common/columnOrder';
import { Button } from '@/components/ui/button';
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
  ColumnComparisonHeader,
  ColumnComparisonSelector,
  type ConfusionCount,
} from '@/features/views/annotation/components/ColumnComparison';
import type {
  CodeCombination,
  IntercoderReliabilityMetric,
  OrderedScale,
} from '@/features/views/annotation/columnComparisonModel';
import { MultiCoderAlphaBadge } from '@/features/views/annotation/components/MultiCoderAlphaBadge';
import { MetadataColumnSelector } from '@/features/views/common/components/MetadataColumnSelector';
import { PaginatedTableProcessingRow } from '@/features/views/common/components/PaginatedTableProcessingRow';
import { ServerPaginationFooter } from '@/features/views/common/components/ServerPaginationFooter';
import { type ServerColumnDef, useServerTable } from '@/features/views/common/hooks/useServerTable';
import { useWorkspaceActions } from '@/features/workspace/common/hooks/useWorkspaceActions';
import { toBgColor } from '@/features/views/common/vizPalette';
import {
  annotationValuesDiffer,
  isInvalidAnnotationLabel,
  normalizeAnnotationClassOptions,
  normalizeAnnotationLabel,
  NOT_A_CODE_EXPLANATION,
} from '../annotationLabelModel';
import type { AnnotationAiPreview, AnnotationPreviewRow } from '../hooks/useAnnotationAiPreview';
import { AnnotationCorrectionColumnControl } from './AnnotationCorrectionColumnControl';
import { AnnotationComparisonCell } from './AnnotationComparisonCell';
import { AnnotationTableFrame } from './AnnotationTableFrame';
import { annotationCellText, annotationValueText } from '../annotationCellText';
import { codebookFitFromValues } from '../codebookFit';
import { CurrentAnnotationValueItem } from './CurrentAnnotationValueItem';
import { toastError } from '@/lib/toastError';
import { annotationNoteColumn, noteColumnToClear } from '../modelNotes';

const NO_CORRECTION_VALUE = '__no_correction__';

interface AnnotationAiPreviewPanelProps {
  preview: AnnotationAiPreview;
  sourceColor: string;
  comparison: {
    columns: string[];
    onColumnsChange: (columns: string[]) => void;
    metric: IntercoderReliabilityMetric;
    onMetricChange: (metric: IntercoderReliabilityMetric) => void;
    /** The Preview's codebook as an ordered scale; null for categories. */
    scale?: OrderedScale | null;
  };
  metadata: {
    columns: string[];
    onColumnsChange: (columns: string[]) => void;
  };
  /** Shared per-tab result-table height; null keeps the default. */
  correction: {
    nodeId: string;
    column: string | null;
    classOptions: string[];
    onColumnChange: (column: string | null) => void;
    onCreate: () => void;
    onUseAsExample: () => void;
    disabled?: boolean;
  };
  /** Column order from dragged headers, and how to save a new one (issue 373). */
  columnOrder?: readonly string[];
  onReorderColumns?: (order: string[]) => void;
}

/**
 * Renders the current Annotation AI preview page without owning its request
 * lifecycle.
 *
 * Rendered by: `AnnotationFeature` while preview is open.
 * `useAnnotationAiPreview` supplies page data, fresh labels, and query state;
 * this component never writes preview labels into the selected annotation
 * column. Comparisons start masked: their page-local reliability is always
 * shown, but per-row values and difference tint appear only after reveal.
 * Empty, blank, and non-Codebook cells never count as differences. A
 * reviewer's explicit correction is a separate set_cell edit in the
 * configured correction column.
 */
export function AnnotationAiPreviewPanel({
  preview,
  sourceColor,
  comparison,
  metadata,
  correction,
  columnOrder = [],
  onReorderColumns,
}: AnnotationAiPreviewPanelProps) {
  const { page, predictions, columns } = preview;
  const classOptions = normalizeAnnotationClassOptions(correction.classOptions);
  const { setCell } = useWorkspaceActions();
  const [selections, setSelections] = useState<Record<string, string>>({});
  const [savingRows, setSavingRows] = useState<Set<string>>(new Set());
  const [revealedComparisonColumns, setRevealedComparisonColumns] = useState<Set<string>>(
    new Set(),
  );
  // The Model's notes are sentences, not codes: never a correction or a
  // Compare to column. While this Preview shows its own notes, the saved
  // notes of an earlier Run are not offered as metadata either (issue 430).
  const savedNoteColumn = annotationNoteColumn(columns.annotation);
  const noteColumn = columns.note;
  const secondaryColumnOptions = preview.sourceColumns.filter(
    (column) => column !== columns.text && column !== columns.annotation && column !== noteColumn,
  );
  const correctionColumn = correction.column;
  // The Compare to menu lists the correction column too, greyed out.
  const comparisonMenuColumns = (preview.sourceLabelColumns ?? []).filter(
    (column) =>
      column !== columns.text && column !== columns.annotation && column !== savedNoteColumn,
  );
  const comparisonColumnOptions = comparisonMenuColumns.filter(
    (column) => column !== correctionColumn,
  );
  const activeComparisonColumns = comparison.columns.filter((column) =>
    comparisonColumnOptions.includes(column),
  );
  const showCorrectionColumn = Boolean(correctionColumn);
  const availableCorrectionColumns =
    preview.sourceLabelColumns?.filter(
      (column) =>
        column !== columns.text && column !== columns.annotation && column !== savedNoteColumn,
    ) ?? null;
  const availableMetadataColumns = secondaryColumnOptions.filter(
    (column) => column !== correctionColumn,
  );
  const activeMetadataColumns = metadata.columns.filter((column) =>
    availableMetadataColumns.includes(column),
  );
  const revealedActiveComparisonColumns = activeComparisonColumns.filter((column) =>
    revealedComparisonColumns.has(column),
  );
  const supplementalColumns = [...activeComparisonColumns, ...activeMetadataColumns];
  // Columns go in the order dragged by their headers (issue 373); a correction
  // and its arrow stay with the annotation column, the row viewer first.
  const orderedColumnIds = orderColumns(
    [columns.text, columns.annotation, ...(noteColumn ? [noteColumn] : []), ...supplementalColumns],
    columnOrder,
  );
  const renderInOrder = (cells: Record<string, ReactNode>) =>
    orderedColumnIds.map((id) => <Fragment key={id}>{cells[id]}</Fragment>);
  const previewColumn = `${columns.annotation} (preview)`;
  const previewNoteColumn = noteColumn ? `${noteColumn} (preview)` : null;
  const comparisonRows = new Map<string, ConfusionCount[]>();
  activeComparisonColumns.forEach((targetColumn) => {
    const counts = new Map<string, ConfusionCount>();
    page.rows.forEach((row, index) => {
      const reference = normalizeAnnotationLabel(predictions.labels[index], classOptions);
      const rowPosition = page.pagination.pageIndex * page.pagination.pageSize + index;
      const selectionKey = `${targetColumn}:${String(rowPosition)}`;
      const targetValue = Object.hasOwn(selections, selectionKey)
        ? selections[selectionKey]
        : row[targetColumn];
      const comparison = normalizeAnnotationLabel(targetValue, classOptions);
      if (reference === null || comparison === null) return;
      const key = JSON.stringify([reference, comparison]);
      const existing = counts.get(key);
      counts.set(key, {
        reference,
        comparison,
        count: (existing?.count ?? 0) + 1,
      });
    });
    comparisonRows.set(targetColumn, Array.from(counts.values()));
  });
  // Page-local, like these scores: how many values on this page are not
  // codes, so the scores can say which columns they leave out (issue 498).
  const previewFit = codebookFitFromValues(
    page.rows.map((_, index) => predictions.labels[index]),
    classOptions,
  );
  const comparisonFit = new Map(
    activeComparisonColumns.map((targetColumn) => [
      targetColumn,
      codebookFitFromValues(
        page.rows.map((row, index) => {
          const rowPosition = page.pagination.pageIndex * page.pagination.pageSize + index;
          const selectionKey = `${targetColumn}:${String(rowPosition)}`;
          return Object.hasOwn(selections, selectionKey)
            ? selections[selectionKey]
            : row[targetColumn];
        }),
        classOptions,
      ),
    ]),
  );
  const codebookFit = new Map([[previewColumn, previewFit], ...comparisonFit]);
  // With Alpha chosen and two or more comparisons, the preview column shows
  // Alpha across every coder on this page (Chao, 16 Nov 2026).
  const showMultiCoderAlpha =
    comparison.metric === 'krippendorffs_alpha' && activeComparisonColumns.length >= 2;
  const pageCombinations = new Map<string, CodeCombination>();
  if (showMultiCoderAlpha) {
    page.rows.forEach((row, index) => {
      const rowPosition = page.pagination.pageIndex * page.pagination.pageSize + index;
      const values = [
        normalizeAnnotationLabel(predictions.labels[index], classOptions),
        ...activeComparisonColumns.map((targetColumn) => {
          const selectionKey = `${targetColumn}:${String(rowPosition)}`;
          return normalizeAnnotationLabel(
            Object.hasOwn(selections, selectionKey) ? selections[selectionKey] : row[targetColumn],
            classOptions,
          );
        }),
      ];
      const key = JSON.stringify(values);
      pageCombinations.set(key, { values, count: (pageCombinations.get(key)?.count ?? 0) + 1 });
    });
  }
  const tableColumns: ServerColumnDef<AnnotationPreviewRow>[] = [
    { id: columns.text, accessorFn: (row) => row[columns.text] },
    { id: 'annotation_preview', accessorFn: (row) => row[columns.annotation] },
    ...(showCorrectionColumn && correctionColumn
      ? [
          { id: 'correction_arrow', accessorFn: () => null },
          {
            id: correctionColumn,
            accessorFn: (row: AnnotationPreviewRow) => row[correctionColumn],
          },
        ]
      : []),
    ...(noteColumn ? [{ id: noteColumn, accessorFn: () => null }] : []),
    ...supplementalColumns.map((column) => ({
      id: column,
      accessorFn: (row: AnnotationPreviewRow) => row[column],
    })),
  ];
  const table = useServerTable({
    data: page.rows,
    columns: tableColumns,
    rowCount: page.rowCount,
    pageIndex: page.pagination.pageIndex,
    pageSize: page.pagination.pageSize,
    onPaginationChange: page.setPagination,
  });
  // Read-only viewer for a whole row, including long metadata (issue 92).
  const { openRowAt, rowViewer } = useAnnotationRowViewer({
    sequenceKey: `preview\0${columns.annotation}\0${String(page.pagination.pageSize)}`,
    rows: page.rows,
    page: page.pagination.pageIndex + 1,
    hasPreviousPage: page.pagination.pageIndex > 0,
    hasNextPage: (page.pagination.pageIndex + 1) * page.pagination.pageSize < page.rowCount,
    loading: page.query.isFetching,
    onPageChange: (next) => {
      page.setPagination({ pageIndex: next - 1, pageSize: page.pagination.pageSize });
    },
    toPayload: (row) => {
      const index = page.rows.indexOf(row);
      const rowPosition = page.pagination.pageIndex * page.pagination.pageSize + index;
      const selectionKey = correction.column ? `${correction.column}:${String(rowPosition)}` : '';
      // The row viewer shows the Preview's note with the row's own columns.
      const shownRow = previewNoteColumn
        ? { ...row, [previewNoteColumn]: predictions.notes[index] ?? null }
        : row;
      return buildAnnotationRowDetailPayload(shownRow, {
        textColumn: columns.text,
        annotationColumn: previewColumn,
        annotationValue: predictions.labels[index] ?? null,
        correctionColumn: showCorrectionColumn ? correction.column : null,
        correctionValue: correction.column
          ? (selections[selectionKey] ?? row[correction.column])
          : null,
        comparisonColumns: activeComparisonColumns,
        revealedComparisonColumns,
        // The Preview's note, then the existing annotation from before the
        // preview's label.
        metadataColumns: [
          ...(previewNoteColumn ? [previewNoteColumn] : []),
          columns.annotation,
          ...activeMetadataColumns,
        ],
        classOptions,
      });
    },
  });

  const saveCorrection = ({
    rowPosition,
    previous,
    next,
  }: {
    rowPosition: number;
    previous: string;
    next: string;
  }) => {
    if (!correction.column) return;
    const resolved = next === NO_CORRECTION_VALUE ? '' : next;
    const selectionKey = `${correction.column}:${String(rowPosition)}`;
    setSelections((current) => ({ ...current, [selectionKey]: resolved }));
    setSavingRows((current) => new Set(current).add(selectionKey));
    void setCell(
      correction.nodeId,
      correction.column,
      rowPosition,
      resolved || null,
      classOptions,
      // A correction column that a Run once annotated has notes of its own.
      ...noteColumnToClear(correction.column, preview.sourceColumns, [
        columns.text,
        columns.annotation,
      ]),
    )
      .catch((error: unknown) => {
        setSelections((current) => {
          const nextSelections = { ...current };
          if (previous) nextSelections[selectionKey] = previous;
          else Reflect.deleteProperty(nextSelections, selectionKey);
          return nextSelections;
        });
        toastError(error, "Couldn't save the annotation correction.");
      })
      .finally(() => {
        setSavingRows((current) => {
          const nextSaving = new Set(current);
          nextSaving.delete(selectionKey);
          return nextSaving;
        });
      });
  };

  const comparisonLoading = predictions.query.isFetching || preview.comparison.query.isFetching;
  const comparisonError = predictions.query.isError || preview.comparison.query.isError;

  return (
    <section aria-label="AI Annotation Preview" className="mt-5 rounded-lg border bg-editor/60 p-4">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h3 data-guidance="annotation-ai-preview-results" className="text-body font-semibold">
          AI Preview
        </h3>
        <div className="flex flex-wrap items-center gap-2">
          <ColumnComparisonSelector
            availableColumns={comparisonMenuColumns}
            correctionColumn={correctionColumn}
            columnFields={preview.sourceColumnFields}
            selectedColumns={activeComparisonColumns}
            onSelectedColumnsChange={(selected) => {
              const next = selected.filter((column) => column !== correctionColumn);
              setRevealedComparisonColumns(
                (current) => new Set([...current].filter((column) => next.includes(column))),
              );
              comparison.onColumnsChange(next);
            }}
            metric={comparison.metric}
            onMetricChange={comparison.onMetricChange}
            ordered={Boolean(comparison.scale)}
            disabled={predictions.query.isFetching || preview.comparison.query.isFetching}
            disabledColumns={activeMetadataColumns}
          />
          <AnnotationCorrectionColumnControl
            value={correctionColumn}
            availableColumns={availableCorrectionColumns}
            columnFields={preview.sourceColumnFields}
            onValueChange={(column) => {
              if (column) {
                comparison.onColumnsChange(
                  activeComparisonColumns.filter((selected) => selected !== column),
                );
                metadata.onColumnsChange(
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
            columnFields={preview.sourceColumnFields}
            selectedColumns={activeMetadataColumns}
            onSelectedColumnsChange={metadata.onColumnsChange}
            disabledColumns={activeComparisonColumns}
          />
          {/* One help icon for the whole toolbar (Chao's one-per-row rule). */}
          <HelpIcon
            targetKey="analysis.annotation.table-toolbar"
            label="About the table toolbar"
            tooltip="What Compare to, Correction, Use as example, Show metadata and download do."
          />
        </div>
      </div>
      <AnnotationTableFrame
        contentClassName="min-w-full"
        belowTable={
          <>
            {predictions.query.isError ? (
              <div className="flex items-center justify-between gap-3 border-t border-error/30 bg-error/5 px-4 py-2 text-body text-error">
                <span>
                  {predictions.query.error instanceof Error
                    ? predictions.query.error.message
                    : 'AI annotation failed.'}
                </span>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    void predictions.query.refetch();
                  }}
                >
                  Retry
                </Button>
              </div>
            ) : null}
            <ServerPaginationFooter
              table={table}
              pageIndex={page.pagination.pageIndex}
              pageSize={page.pagination.pageSize}
              rowCount={page.rowCount}
              loading={page.query.isFetching}
            >
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={predictions.query.isFetching}
                onClick={() => {
                  void predictions.query.refetch();
                }}
              >
                <RefreshCw
                  aria-hidden="true"
                  className={predictions.query.isFetching ? 'animate-spin' : undefined}
                />
                Refresh page
              </Button>
            </ServerPaginationFooter>
          </>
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
                  [columns.text]: (
                    <DraggableTableHead id={columns.text} label={columns.text}>
                      {columns.text}
                    </DraggableTableHead>
                  ),
                  [columns.annotation]: (
                    <>
                      <DraggableTableHead
                        id={columns.annotation}
                        label={columns.annotation}
                        className="w-px whitespace-nowrap"
                      >
                        <span className="inline-flex flex-col items-start gap-1">
                          {showMultiCoderAlpha ? (
                            <MultiCoderAlphaBadge
                              columns={[previewColumn, ...activeComparisonColumns]}
                              combinations={Array.from(pageCombinations.values())}
                              scale={comparison.scale ?? null}
                              isLoading={comparisonLoading}
                              isError={comparisonError}
                              pageOnly
                              codebookFit={codebookFit}
                            />
                          ) : null}
                          <span>{columns.annotation} (preview)</span>
                        </span>
                      </DraggableTableHead>
                      {showCorrectionColumn ? (
                        <>
                          <TableHead className="w-8 px-1 text-center" aria-label="changes to">
                            <ArrowRight aria-hidden="true" className="mx-auto size-4" />
                          </TableHead>
                          <TableHead className="w-px whitespace-nowrap">
                            <>Correction: {correction.column}</>
                          </TableHead>
                        </>
                      ) : null}
                    </>
                  ),
                  ...(noteColumn && previewNoteColumn
                    ? {
                        [noteColumn]: (
                          <DraggableTableHead
                            id={noteColumn}
                            label={previewNoteColumn}
                            className={ANNOTATION_NOTE_HEAD_CLASS}
                          >
                            {previewNoteColumn}
                          </DraggableTableHead>
                        ),
                      }
                    : {}),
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
                            metric={comparison.metric}
                            scale={comparison.scale ?? null}
                            referenceColumn={previewColumn}
                            comparisonColumn={column}
                            rows={comparisonRows.get(column)}
                            isLoading={comparisonLoading}
                            isError={comparisonError}
                            revealed={revealedComparisonColumns.has(column)}
                            onRevealedChange={(revealed) => {
                              setRevealedComparisonColumns((current) => {
                                const next = new Set(current);
                                if (revealed) next.add(column);
                                else next.delete(column);
                                return next;
                              });
                            }}
                            codebookFit={{
                              reference: previewFit,
                              comparison: comparisonFit.get(column),
                              pageOnly: true,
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
            {page.query.isLoading ? (
              <PaginatedTableProcessingRow columnCount={tableColumns.length + 1} />
            ) : page.query.isError ? (
              <TableRow>
                <TableCell
                  className="h-24 text-center text-error"
                  colSpan={tableColumns.length + 1}
                >
                  Could not load annotations.
                </TableCell>
              </TableRow>
            ) : page.rows.length === 0 ? (
              <TableRow>
                <TableCell
                  className="h-24 text-center text-description"
                  colSpan={tableColumns.length + 1}
                >
                  No rows to annotate.
                </TableCell>
              </TableRow>
            ) : (
              page.rows.map((row, index) => {
                const rowPosition = page.pagination.pageIndex * page.pagination.pageSize + index;
                const value = predictions.labels[index] ?? '';
                const existing = annotationValueText(row[columns.annotation]).trim();
                const seededCorrection = correction.column
                  ? annotationValueText(row[correction.column])
                  : '';
                const selectionKey = correction.column
                  ? `${correction.column}:${String(rowPosition)}`
                  : '';
                const correctionValue = selections[selectionKey] ?? seededCorrection;
                const comparisonValue = (column: string): unknown => {
                  if (column !== correction.column) return row[column];
                  return correctionValue || null;
                };
                const predictionDiffers = revealedActiveComparisonColumns.some((column) =>
                  annotationValuesDiffer(value, comparisonValue(column), classOptions),
                );
                const differenceColor = toBgColor(sourceColor);
                return (
                  <TableRow key={rowPosition} className="align-top hover:bg-transparent">
                    <TableCell className="w-8 px-1">
                      <AnnotationRowViewButton
                        rowNumber={rowPosition + 1}
                        onClick={() => {
                          openRowAt(index);
                        }}
                      />
                    </TableCell>
                    {renderInOrder({
                      [columns.text]: (
                        <TableCell className={ANNOTATION_TEXT_CELL_CLASS}>
                          {annotationCellText(row[columns.text])}
                        </TableCell>
                      ),
                      [columns.annotation]: (
                        <>
                          <TableCell
                            className="w-px whitespace-nowrap"
                            style={
                              predictionDiffers ? { backgroundColor: differenceColor } : undefined
                            }
                          >
                            {predictions.query.isFetching ? (
                              <span role="status" aria-label="Predicting annotation">
                                <Loader2
                                  aria-hidden="true"
                                  className="size-4 animate-spin text-description"
                                />
                              </span>
                            ) : (
                              <div className="flex items-center gap-2">
                                {existing ? (
                                  <>
                                    <span className="shrink-0 text-body text-description">
                                      {existing}
                                    </span>
                                    <ArrowRight
                                      role="img"
                                      aria-label="changes to"
                                      className="size-4 shrink-0 text-description"
                                    />
                                  </>
                                ) : null}
                                <span className="text-body">{value || '—'}</span>
                              </div>
                            )}
                          </TableCell>
                          {showCorrectionColumn ? (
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
                                  value={correctionValue || NO_CORRECTION_VALUE}
                                  disabled={savingRows.has(selectionKey)}
                                  onValueChange={(next) => {
                                    saveCorrection({
                                      rowPosition,
                                      previous: correctionValue,
                                      next,
                                    });
                                  }}
                                >
                                  <SelectTrigger
                                    aria-label={`Correct prediction for row ${String(rowPosition + 1)}`}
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
                                    <SelectItem
                                      value={NO_CORRECTION_VALUE}
                                      className="text-description"
                                    >
                                      None
                                    </SelectItem>
                                    <CurrentAnnotationValueItem
                                      value={correctionValue || null}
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
                      ...(noteColumn
                        ? {
                            [noteColumn]: (
                              <TableCell className={ANNOTATION_NOTE_CELL_CLASS}>
                                {predictions.query.isFetching
                                  ? ''
                                  : (predictions.notes[index] ?? '')}
                              </TableCell>
                            ),
                          }
                        : {}),
                      ...Object.fromEntries(
                        supplementalColumns.map((column) => [
                          column,
                          <AnnotationComparisonCell
                            key={column}
                            isComparison={activeComparisonColumns.includes(column)}
                            revealed={revealedComparisonColumns.has(column)}
                            referenceValue={value}
                            value={row[column]}
                            displayText={annotationCellText(row[column]) || '—'}
                            classOptions={classOptions}
                            differenceColor={differenceColor}
                          />,
                        ]),
                      ),
                    })}
                  </TableRow>
                );
              })
            )}
          </TableBody>
        </Table>
        {rowViewer}
      </AnnotationTableFrame>
    </section>
  );
}
