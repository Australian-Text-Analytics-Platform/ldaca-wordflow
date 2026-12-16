import type { ColumnFields } from '@/features/workspace/common/columnTypeOptions';
import { ColumnTypeLabel } from '@/features/workspace/common/ColumnTypeLabel';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ChevronDown, Eye, EyeOff } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { DisabledReasonTooltip } from '@/components/ui/disabled-reason-tooltip';
import { HintTooltip } from '@/components/ui/hint-tooltip';
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';
import type { AnnotationRowFilterValue } from '@/features/views/annotation/annotationRowFilter';
import {
  type ColumnCodebookFit,
  codebookFitNotes,
  hasNoCodes,
  NO_CODES_HEADER_HINT,
} from '@/features/views/annotation/codebookFit';
import {
  type ConfusionCount,
  INTERCODER_RELIABILITY_METRICS,
  type IntercoderReliabilityMetric,
  calculateIntercoderReliability,
  formatIntercoderReliability,
  intercoderReliabilityLabel,
  intercoderReliabilitySymbol,
  isIntercoderReliabilityMetric,
  type OrderedScale,
} from '@/features/views/annotation/columnComparisonModel';
import { AgreementMatrix } from '@/features/views/annotation/components/AgreementMatrix';
import {
  AgreementMatrixDownloadButton,
  AgreementMatrixDownloadDialog,
} from '@/features/views/annotation/components/AgreementMatrixDownload';
import { AnnotationColumnFilterMenu } from '@/features/views/annotation/components/AnnotationColumnFilterMenu';
import {
  COLUMN_MENU_CLASS,
  COLUMN_MENU_ITEM_CLASS,
} from '@/features/views/common/components/columnMenuStyles';

export type { ConfusionCount } from '@/features/views/annotation/columnComparisonModel';

/** The method behind the score, in words, so a scale and categories can't be mistaken. */
const reliabilityMethod = (metric: IntercoderReliabilityMetric, ordered: boolean): string => {
  if (metric === 'percent_agreement') {
    return ordered
      ? 'Percent Agreement on an ordered scale: only exact matches agree.'
      : 'Percent Agreement on categories: only exact matches agree.';
  }
  if (!ordered) {
    return `${intercoderReliabilityLabel(metric)} on categories: only exact matches agree.`;
  }
  return metric === 'cohens_kappa'
    ? 'Weighted Cohen’s Kappa on an ordered scale: a near miss counts as partial agreement (quadratic weights).'
    : 'Ordinal Krippendorff’s Alpha on an ordered scale: a near miss counts as partial agreement.';
};

interface ColumnComparisonHeaderProps {
  label?: string;
  metric: IntercoderReliabilityMetric;
  referenceColumn: string;
  comparisonColumn: string;
  rows: ConfusionCount[] | undefined;
  isLoading: boolean;
  isError: boolean;
  revealed: boolean;
  onRevealedChange: (revealed: boolean) => void;
  /** Row filter carried by this column; omitted by tables without server-side filtering. */
  filter?: AnnotationRowFilterValue;
  onFilterChange?: (filter: AnnotationRowFilterValue) => void;
  /**
   * An ordered-scale codebook: Kappa is then weighted, Alpha ordinal, and
   * the matrix lists the levels in order, then the codes outside the scale.
   */
  scale?: OrderedScale | null;
  /**
   * How many values in each of the two columns are not codes in the codebook.
   * The tooltip then names the columns the score leaves out, or how many of
   * their values it leaves out; Preview counts the page on screen only.
   */
  codebookFit?: {
    reference?: ColumnCodebookFit;
    comparison?: ColumnCodebookFit;
    pageOnly?: boolean;
  };
  /** The Data Block's name, for the downloaded matrix's subtitle and file name. */
  nodeName?: string;
}

/**
 * Presents one comparison column without exposing its coding until the user reveals it.
 * Rendered by: Annotation Manual, Preview, and Review headers. Flow: stack the aggregate
 * reliability score (with its matrix tooltip) above the column name, the disclosure control, and
 * (when the table supports it) the row-filter menu, so the header stays narrow. Only per-row values and difference tint wait for reveal, so a
 * coder can track agreement and filter rows without seeing how any individual row was coded.
 */
export function ColumnComparisonHeader({
  label,
  metric,
  referenceColumn,
  comparisonColumn,
  rows,
  isLoading,
  isError,
  revealed,
  onRevealedChange,
  filter,
  onFilterChange,
  scale = null,
  codebookFit,
  nodeName,
}: ColumnComparisonHeaderProps) {
  const [downloadOpen, setDownloadOpen] = useState(false);
  const ordered = scale !== null;
  // The annotation column is compared by every score, so its note says so.
  const fitNotes = codebookFitNotes(
    [
      {
        column: referenceColumn,
        fit: codebookFit?.reference,
        everyScore: true,
      },
      { column: comparisonColumn, fit: codebookFit?.comparison },
    ],
    { pageOnly: codebookFit?.pageOnly },
  );
  const columnLeftOut = fitNotes.some((note) => note.leftOut);
  const comparisonHasNoCodes = hasNoCodes(codebookFit?.comparison);
  const metricDefinition = {
    label: intercoderReliabilityLabel(metric, ordered),
    symbol: intercoderReliabilitySymbol(metric, ordered),
  };
  const reliability = rows ? calculateIntercoderReliability(rows, metric, scale) : null;
  const accessibleScore =
    reliability == null
      ? null
      : metric === 'percent_agreement'
        ? `${(reliability * 100).toFixed(1)}%`
        : reliability.toFixed(3);
  const score = isLoading
    ? `${metricDefinition.symbol} …`
    : reliability == null
      ? `${metricDefinition.symbol} —`
      : formatIntercoderReliability(reliability, metric, ordered);
  const scoreDescription = isLoading
    ? `${metricDefinition.label} loading for ${referenceColumn} versus ${comparisonColumn}`
    : isError || !rows || reliability == null
      ? `${metricDefinition.label} unavailable for ${referenceColumn} versus ${comparisonColumn}`
      : `${metricDefinition.label} ${accessibleScore ?? ''} for ${referenceColumn} versus ${comparisonColumn}`;
  const method = reliabilityMethod(metric, ordered);
  // Preview scores only the page on screen, so its image says Preview.
  const preview = codebookFit?.pageOnly === true;
  const showMatrix = !isLoading && !isError && rows !== undefined && rows.length > 0;
  const downloadLabel = 'Download confusion matrix';

  return (
    <span className="inline-flex flex-col items-start gap-1">
      <TooltipProvider delayDuration={120} skipDelayDuration={0}>
        <Tooltip>
          <TooltipTrigger asChild>
            <Badge
              asChild
              variant="outline"
              className="h-7 px-2.5 text-body font-medium tabular-nums"
            >
              <button type="button" aria-label={scoreDescription}>
                {score}
              </button>
            </Badge>
          </TooltipTrigger>
          <TooltipContent side="top" className="max-w-none p-3">
            {/* Says which method the score uses, since the scale setting is a
                hidden codebook row (Chao, 16 Nov 2026). */}
            <div className="mb-2 flex items-start gap-3">
              <p className="max-w-sm whitespace-normal" data-testid="reliability-method">
                {method}
              </p>
              {showMatrix ? (
                <AgreementMatrixDownloadButton
                  label={downloadLabel}
                  onClick={() => {
                    setDownloadOpen(true);
                  }}
                />
              ) : null}
            </div>
            {fitNotes.map((note) => (
              <p
                key={note.column}
                className="mb-2 max-w-sm whitespace-normal"
                data-testid="codebook-fit-note"
              >
                {note.text}
              </p>
            ))}
            {isLoading ? (
              <p>Loading comparison…</p>
            ) : isError || !rows ? (
              <p>Couldn't load comparison.</p>
            ) : rows.length === 0 ? (
              // A column left out already explains the missing score.
              columnLeftOut ? null : (
                <p>No rows contain values in both columns.</p>
              )
            ) : (
              <AgreementMatrix
                rows={rows}
                scale={scale}
                rowAxis={referenceColumn}
                columnAxis={comparisonColumn}
                tableLabel={`${referenceColumn} versus ${comparisonColumn} confusion matrix`}
                agreementKey="Green: both columns agree."
              />
            )}
          </TooltipContent>
        </Tooltip>
        <span className="inline-flex items-center gap-1.5">
          <span>{label ?? comparisonColumn}</span>
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="size-7 p-0"
                aria-label={`${revealed ? 'Hide' : 'Show'} comparison values for ${comparisonColumn}`}
                aria-pressed={revealed}
                onClick={() => {
                  onRevealedChange(!revealed);
                }}
              >
                {revealed ? (
                  <EyeOff aria-hidden="true" className="size-3.5" />
                ) : (
                  <Eye aria-hidden="true" className="size-3.5" />
                )}
              </Button>
            </TooltipTrigger>
            <TooltipContent>{revealed ? 'Hide comparison' : 'Show comparison'}</TooltipContent>
          </Tooltip>
          {filter && onFilterChange ? (
            <AnnotationColumnFilterMenu
              column={comparisonColumn}
              value={filter}
              onChange={onFilterChange}
              differsLabel={`Differs from ${referenceColumn}`}
            />
          ) : null}
        </span>
        {comparisonHasNoCodes ? (
          <span
            className="text-label-secondary font-normal text-warning"
            title={fitNotes.find((note) => note.column === comparisonColumn)?.text}
          >
            {NO_CODES_HEADER_HINT}
          </span>
        ) : null}
      </TooltipProvider>
      <AgreementMatrixDownloadDialog
        open={downloadOpen}
        onOpenChange={setDownloadOpen}
        title={downloadLabel}
        image={() => ({
          title: `${metricDefinition.label}, ${referenceColumn} versus ${comparisonColumn}: ${score}${preview ? ' (Preview)' : ''}`,
          ...(nodeName ? { subtitle: `Data Block: ${nodeName}` } : {}),
          paragraphs: [method, ...fitNotes.map((note) => note.text)],
          rows: rows ?? [],
          scale,
          rowAxis: referenceColumn,
          columnAxis: comparisonColumn,
          agreementKey: 'Green: both columns agree.',
        })}
        fileStem={`${nodeName ? `${nodeName} ` : ''}${referenceColumn} vs ${comparisonColumn}`}
        fileSuffix={preview ? 'confusion_matrix_preview' : 'confusion_matrix'}
      />
    </span>
  );
}

interface ColumnComparisonSelectorProps {
  availableColumns: string[];
  selectedColumns: string[];
  onSelectedColumnsChange: (columns: string[]) => void;
  metric: IntercoderReliabilityMetric;
  onMetricChange: (metric: IntercoderReliabilityMetric) => void;
  disabledColumns?: string[];
  /**
   * The active correction column, when it could otherwise be compared. It is
   * listed greyed out instead of being left out, so people see it has not gone
   * missing (Chao, 16 Dec 2026).
   */
  correctionColumn?: string | null;
  disabled?: boolean;
  /** An ordered-scale codebook: the menu names weighted Kappa and ordinal Alpha. */
  ordered?: boolean;
  /** The columns' types, for the type symbol before each name. */
  columnFields?: ColumnFields;
}

/**
 * Shared immediate multi-column checklist for Annotation comparison surfaces.
 * Used by: Manual, Preview, and Review toolbars. Columns owned by Show metadata and the active
 * correction column remain visible but disabled, and Select all operates only on columns that
 * have no other role.
 */
/**
 * Scrolls the column list so the first ticked column shows, with two rows
 * above it for the columns nearby.
 */
const showFirstTickedColumn = (list: HTMLElement) => {
  const ticked = list.querySelector<HTMLElement>('[role="menuitemcheckbox"][aria-checked="true"]');
  if (!ticked) return;
  list.scrollTop = Math.max(0, ticked.offsetTop - 2 * ticked.offsetHeight);
};

export function ColumnComparisonSelector({
  availableColumns,
  selectedColumns,
  onSelectedColumnsChange,
  metric,
  onMetricChange,
  disabledColumns = [],
  correctionColumn = null,
  disabled = false,
  ordered = false,
  columnFields,
}: ColumnComparisonSelectorProps) {
  const normalizedAvailableColumns = Array.from(new Set(availableColumns));
  const normalizedSelectedColumns = selectedColumns.filter(
    (column) => normalizedAvailableColumns.includes(column) && column !== correctionColumn,
  );
  const disabledColumnSet = new Set(
    correctionColumn ? [...disabledColumns, correctionColumn] : disabledColumns,
  );
  const selectableColumns = normalizedAvailableColumns.filter(
    (column) => !disabledColumnSet.has(column),
  );
  const allSelected =
    selectableColumns.length > 0 &&
    selectableColumns.every((column) => normalizedSelectedColumns.includes(column));

  const toggleColumn = (column: string, checked: boolean) => {
    onSelectedColumnsChange(
      checked
        ? Array.from(new Set([...normalizedSelectedColumns, column]))
        : normalizedSelectedColumns.filter((selectedColumn) => selectedColumn !== column),
    );
  };

  // The menu opens on the first ticked column, as the Correction list opens on
  // its chosen one (issue 577). The menu's portal mounts after it opens, and
  // the menu gets its height a moment later still, so the list is scrolled
  // when it first has more rows than room. Ticking a column never scrolls.
  const [open, setOpen] = useState(false);
  const listRef = useRef<HTMLDivElement | null>(null);
  const sizeWatchRef = useRef<ResizeObserver | null>(null);
  const attachList = useCallback((node: HTMLDivElement | null) => {
    listRef.current = node;
    sizeWatchRef.current?.disconnect();
    sizeWatchRef.current = null;
    if (!node) return;
    showFirstTickedColumn(node);
    if (typeof ResizeObserver === 'undefined') return;
    const watch = new ResizeObserver(() => {
      if (node.scrollHeight <= node.clientHeight) return;
      showFirstTickedColumn(node);
      watch.disconnect();
    });
    watch.observe(node);
    sizeWatchRef.current = watch;
  }, []);
  // Reopened while still fading out, the list never unmounted.
  useEffect(() => {
    if (open && listRef.current) showFirstTickedColumn(listRef.current);
  }, [open]);

  return (
    <DropdownMenu onOpenChange={setOpen}>
      <DisabledReasonTooltip
        reason={
          !disabled && normalizedAvailableColumns.length === 0
            ? 'There are no other columns to compare with.'
            : undefined
        }
      >
        <HintTooltip text="Compare this column with other coders or models, and choose the reliability statistic. Each comparison stays hidden until you reveal it.">
          <DropdownMenuTrigger asChild>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={disabled || normalizedAvailableColumns.length === 0}
              aria-label="Compare to"
            >
              Compare to ({normalizedSelectedColumns.length})
              <ChevronDown className="ml-2 h-4 w-4" />
            </Button>
          </DropdownMenuTrigger>
        </HintTooltip>
      </DisabledReasonTooltip>
      {/* The statistic and Select all stay in place; only the columns scroll. */}
      <DropdownMenuContent
        align="end"
        className={`${COLUMN_MENU_CLASS} flex flex-col overflow-hidden`}
      >
        <DropdownMenuLabel>Intercoder reliability</DropdownMenuLabel>
        <DropdownMenuRadioGroup
          value={metric}
          onValueChange={(value) => {
            if (isIntercoderReliabilityMetric(value)) onMetricChange(value);
          }}
        >
          {INTERCODER_RELIABILITY_METRICS.map((option) => (
            <DropdownMenuRadioItem
              key={option.value}
              value={option.value}
              onSelect={(event) => {
                event.preventDefault();
              }}
            >
              {intercoderReliabilityLabel(option.value, ordered)}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
        <DropdownMenuSeparator />
        <DropdownMenuCheckboxItem
          className={COLUMN_MENU_ITEM_CLASS}
          checked={allSelected}
          disabled={selectableColumns.length === 0}
          onCheckedChange={(checked) => {
            onSelectedColumnsChange(checked ? selectableColumns : []);
          }}
          onSelect={(event) => {
            event.preventDefault();
          }}
        >
          Select all
        </DropdownMenuCheckboxItem>
        <DropdownMenuSeparator />
        <div
          ref={attachList}
          role="group"
          aria-label="Columns"
          // `relative` makes the rows' offsets count from the list, for attachList.
          className="relative min-h-0 flex-1 overflow-y-auto overflow-x-hidden"
        >
          {normalizedAvailableColumns.map((column) => (
            <DropdownMenuCheckboxItem
              key={column}
              // Type-ahead goes by the column's name, not by a symbol such as "Aa".
              textValue={column}
              className={COLUMN_MENU_ITEM_CLASS}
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
  );
}
