import { saveGeneratedExport } from '@/lib/download';
import { buildChartExport, CHART_FORMATS, type ChartExportFormat } from '../common/chartExport';
import { DownloadButton, DownloadDialog } from '../common/components/DownloadControl';
import { reliabilityImage } from './reliabilityImage';
import HelpIcon from '@/components/help/HelpIcon';
import { AnnotationHint, metricOptions, type AnnotationMetric } from './AnnotationToolbar';
import { CodeDesigner, type CodeDesignerOptions } from './CodeDesigner';
import { orderedResultColumns, readColumnOrder } from '../common/resultColumns';
import { ResultColumnOrder } from '../common/components/ResultColumnOrder';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { SearchableSelect } from '@/components/ui/searchable-select';
import * as objectsApi from '@/features/project/objects';
import { objectDependencies } from '@/features/project/projectChanges';
import * as editingApi from '@/features/table-editing/api';
import { EditableTable } from '@/features/table-editing/EditableTable';
import { EditingLeaveDialog } from '@/features/table-editing/EditingLeaveDialog';
import { useTableEditing } from '@/features/table-editing/useTableEditing';
import * as annotationApi from '@/features/tools/annotation/api';
import { useMutation, useQuery } from '@tanstack/react-query';
import { ChevronDown } from 'lucide-react';
import { useRef, useState } from 'react';
import { AnnotationLabelCell } from './AnnotationLabelCell';
import { ReviewViewport } from './ReviewViewport';

export function ColumnChoices({
  label,
  columns,
  value,
  onChange,
}: {
  label: string;
  columns: string[];
  value: string[];
  onChange: (columns: string[]) => void;
}) {
  const [search, setSearch] = useState('');
  return (
    <Popover>
      <AnnotationHint
        text={
          label === 'Compare To'
            ? columns.length
              ? 'Compare labels with another column.'
              : 'There are no other columns to compare with.'
            : 'Choose which metadata columns to display.'
        }
      >
        <PopoverTrigger asChild>
          <Button variant="outline">
            {label} ({value.length}) <ChevronDown data-icon="inline-end" />
          </Button>
        </PopoverTrigger>
      </AnnotationHint>
      <PopoverContent
        align="start"
        aria-label={label}
        className="flex max-h-80 flex-col gap-2 overflow-y-auto"
      >
        <Input
          aria-label={`Find ${label} column`}
          value={search}
          placeholder="Find a column…"
          onChange={(event) => setSearch(event.target.value)}
        />
        <div className="flex gap-2">
          <Button
            variant="ghost"
            onClick={() => {
              onChange(columns);
            }}
          >
            Select all
          </Button>
          <Button
            variant="ghost"
            onClick={() => {
              onChange([]);
            }}
          >
            Select none
          </Button>
        </div>
        {columns
          .filter((column) => column.toLocaleLowerCase().includes(search.toLocaleLowerCase()))
          .map((column) => (
            <label key={column} className="flex items-center gap-2 break-all">
              <Checkbox
                checked={value.includes(column)}
                onCheckedChange={(checked) => {
                  onChange(
                    checked === true ? [...value, column] : value.filter((v) => v !== column),
                  );
                }}
              />
              {column}
            </label>
          ))}
      </PopoverContent>
    </Popover>
  );
}
const scoreMethods = {
  kappa: { symbol: 'κ', name: 'Cohen’s Kappa' },
  alpha: { symbol: 'α', name: 'Nominal Krippendorff’s Alpha' },
  weighted_kappa: { symbol: 'κw', name: 'Quadratic-weighted Kappa' },
  ordinal_alpha: { symbol: 'αo', name: 'Ordinal Krippendorff’s Alpha' },
  agreement: { symbol: 'Agreement', name: 'Percent Agreement' },
} satisfies Record<AnnotationMetric, { symbol: string; name: string }>;

export function Score({
  value,
  metric,
  revealed,
  onReveal,
  fits = [],
  sourceName,
  preview = false,
}: {
  fits?: annotationApi.AnnotationReviewSummary['label_fit'];
  value: annotationApi.AnnotationComparison;
  metric: AnnotationMetric;
  revealed: boolean;
  onReveal: () => void;
  sourceName?: string;
  preview?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [snapshot, setSnapshot] = useState<{ image: SVGSVGElement; filename: string } | null>(null);
  const scoreButton = useRef<HTMLButtonElement>(null);
  const method = scoreMethods[metric];
  const score = value[metric];
  const displayedScore =
    score == null
      ? '—'
      : metric === 'agreement'
        ? `${(score * 100).toFixed(1)}%`
        : score.toFixed(3);
  const counts = `${value.included} included · ${value.excluded} excluded`;
  const explanations = fits
    .filter((fit) => fit.incompatible > 0 || fit.missing > 0)
    .map((fit) => {
      const examples = fit.column !== value.column || revealed ? fit.examples : [];
      const excluded =
        fit.incompatible > 0
          ? `${fit.incompatible} values fall outside the allowed codes and were excluded${examples.length > 0 ? ` (for example ${examples.join(', ')})` : ''}. `
          : '';
      return `${fit.column}: ${excluded}${fit.missing > 0 ? `${fit.missing} cells are empty.` : ''}`;
    });
  const download = useMutation({
    mutationFn: async ({
      figure,
      format,
    }: {
      figure: NonNullable<typeof snapshot>;
      format: ChartExportFormat;
    }) =>
      saveGeneratedExport(
        await buildChartExport(figure.image, format),
        `${figure.filename}.${format}`,
      ),
  });
  const aliases = new Map(
    [...new Set(value.matrix.map((row) => row.comparison))].map((label, index) => [
      label,
      `Label ${index + 1}`,
    ]),
  );
  const openDownload = () => {
    const rows = value.matrix.map((row): [string, string, string] => [
      row.annotation,
      revealed ? row.comparison : aliases.get(row.comparison)!,
      String(row.count),
    ]);
    const image = reliabilityImage({
      title: `${method.name} ${displayedScore} · Confusion matrix${preview ? ' (Preview)' : ''}`,
      notes: [
        ...(sourceName ? [`Data Block: ${sourceName}`] : []),
        `Compare To: ${value.column}`,
        counts,
        ...(!revealed ? ['Comparison labels are masked.'] : []),
        ...explanations,
      ],
      rows,
    });
    const stem = [sourceName, value.column]
      .filter(Boolean)
      .join('_')
      .replace(/[^\p{L}\p{N}_-]+/gu, '_')
      .slice(0, 100);
    setSnapshot({ image, filename: `${stem}_confusion_matrix${preview ? '_preview' : ''}` });
    setOpen(false);
  };
  return (
    <div className="flex items-center gap-1">
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button ref={scoreButton} size="sm" variant="ghost">
            {method.symbol} {displayedScore}
          </Button>
        </PopoverTrigger>
        <PopoverContent
          onCloseAutoFocus={(event) => {
            if (snapshot) event.preventDefault();
          }}
          className="max-h-80 w-96 max-w-[calc(100vw-2rem)] overflow-auto"
        >
          <div className="flex items-center justify-between gap-2">
            <p>{counts}</p>
            <DownloadButton label="Download confusion matrix" onClick={openDownload} />
          </div>
          {explanations.map((note, index) => (
            <p key={index} className="text-description">
              {note}
            </p>
          ))}
          <table className="w-full">
            <caption>Confusion matrix: {value.column}</caption>
            <thead>
              <tr>
                <th>Annotation</th>
                <th>Compare To</th>
                <th>Count</th>
              </tr>
            </thead>
            <tbody>
              {value.matrix.map((row) => (
                <tr key={JSON.stringify([row.annotation, row.comparison])}>
                  <td>{row.annotation}</td>
                  <td>{revealed ? row.comparison : aliases.get(row.comparison)}</td>
                  <td>{row.count}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </PopoverContent>
      </Popover>
      <Button size="sm" variant="ghost" onClick={onReveal}>
        {revealed ? 'Mask' : 'Reveal'}
      </Button>
      <DownloadDialog
        open={snapshot !== null}
        onOpenChange={(open) => {
          if (!open) setSnapshot(null);
        }}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          scoreButton.current?.focus();
        }}
        title="Download confusion matrix"
        description="Save the displayed reliability score and matrix as an image."
        formats={CHART_FORMATS}
        defaultFormat="png"
        onExport={(format) =>
          snapshot ? download.mutateAsync({ figure: snapshot, format }) : Promise.resolve(null)
        }
      />
    </div>
  );
}
export function ReviewFilter({
  annotation,
  compare,
  filter,
  onChange,
}: {
  annotation: string;
  compare: string[];
  filter: annotationApi.AnnotationFilter | null;
  onChange: (value: annotationApi.AnnotationFilter | null) => void;
}) {
  return (
    <Popover>
      <AnnotationHint text="Show rows by label presence or disagreement.">
        <PopoverTrigger asChild>
          <Button variant="outline">
            Row filter <ChevronDown data-icon="inline-end" />
          </Button>
        </PopoverTrigger>
      </AnnotationHint>
      <PopoverContent className="flex flex-col gap-3">
        <SearchableSelect
          ariaLabel="Filter column"
          options={[annotation, ...compare].map((value) => ({ value }))}
          value={filter?.column ?? annotation}
          onChange={(column) => {
            onChange({ ...(filter ?? { differs: false, existence: 'off' }), column });
          }}
        />
        <label className="flex items-center gap-2">
          <Checkbox
            disabled={filter?.existence === 'empty'}
            checked={filter?.differs ?? false}
            onCheckedChange={(checked) => {
              onChange({
                ...(filter ?? { column: annotation, existence: 'off' }),
                differs: checked === true,
              });
            }}
          />
          Different valid labels
        </label>
        <SearchableSelect
          ariaLabel="Label existence"
          value={filter?.existence ?? 'off'}
          options={[
            { value: 'off', label: 'Any' },
            { value: 'present', label: 'Valid label present' },
            { value: 'empty', label: 'Blank or invalid label' },
          ]}
          onChange={(existence) => {
            if (existence === 'off' || existence === 'present' || existence === 'empty') {
              onChange({
                ...(filter ?? { column: annotation, differs: false }),
                existence,
                differs: existence === 'empty' ? false : (filter?.differs ?? false),
              });
            }
          }}
        />
        <Button
          variant="ghost"
          onClick={() => {
            onChange(null);
          }}
        >
          Clear filter
        </Button>
      </PopoverContent>
    </Popover>
  );
}
function codebookConflicts(
  rows: { values: Record<string, string | null> }[],
  codeColumn: string,
  descriptionColumn: string,
) {
  const byCode = new Map<string, { label: string; count: number; descriptions: Set<string> }>();
  const byDescription = new Map<string, Map<string, string>>();
  for (const { values } of rows) {
    const label = values[codeColumn]?.trim();
    if (!label || label.toLowerCase() === '__scale__') continue;
    const code = label.toLowerCase();
    const description = values[descriptionColumn]?.trim().replace(/\s+/g, ' ').toLowerCase() ?? '';
    const entry = byCode.get(code) ?? { label, count: 0, descriptions: new Set<string>() };
    entry.count += 1;
    entry.descriptions.add(description);
    byCode.set(code, entry);
    if (description) {
      const codes = byDescription.get(description) ?? new Map<string, string>();
      codes.set(code, label);
      byDescription.set(description, codes);
    }
  }
  return [
    ...Array.from(byCode.values()).flatMap(({ label, count, descriptions }) =>
      count < 2
        ? []
        : [
            descriptions.size > 1
              ? `Conflicting descriptions for ${label}.`
              : `Repeated code: ${label}.`,
          ],
    ),
    ...new Set(
      Array.from(byDescription.values()).flatMap((codes) =>
        codes.size < 2 ? [] : [`Shared description: ${Array.from(codes.values()).join(', ')}.`],
      ),
    ),
  ];
}
export function AnnotationEditor({
  base,
  session,
  setup,
  onFinished,
  title = 'Manual Annotation',
  onUseExamples,
  settings = {},
  onSettings,
  designer,
}: {
  base: string;
  session: editingApi.CellEditSession;
  setup?: annotationApi.AnnotationSetup;
  onFinished: () => void;
  title?: string;
  onUseExamples?: () => void;
  settings?: Record<string, unknown>;
  onSettings?: (patch: Record<string, unknown>) => void;
  designer?: CodeDesignerOptions & { code: string; description: string };
}) {
  const [compare, setCompare] = useState<string[]>([]);
  const [metadata, setMetadata] = useState<string[]>([]);
  const [revealed, setRevealed] = useState<string[]>([]);
  const [filter, setFilter] = useState<annotationApi.AnnotationFilter | null>(null);
  const [metric, setMetric] = useState<AnnotationMetric>('kappa');
  const roles = setup
    ? [setup.document, setup.annotation, ...(setup.correction ? [setup.correction] : [])]
    : [];
  const available = session.columns.filter((c) => !roles.includes(c.name)).map((c) => c.name);
  const comparable = session.columns
    .filter(
      (c) =>
        (c.data_type === 'VARCHAR' || c.data_type.startsWith('ENUM(')) &&
        !roles.includes(c.name) &&
        !metadata.includes(c.name),
    )
    .map((c) => c.name);
  const editor = useTableEditing({
    base,
    session,
    onFinished,
    allowRowChanges: !setup,
    initialPageSize: 10,
    inspectRows: Boolean(designer),
    liveDependencies: setup?.codebook ? [objectsApi.objectRef(setup.codebook.source)] : undefined,
    review: setup ? { compare, filter } : undefined,
  });
  const book = useQuery({
    queryKey: ['native', base, 'annotation-codebook', setup?.codebook],
    queryFn: ({ signal }) => {
      if (!setup?.codebook) throw new Error('Choose a Codebook');
      return annotationApi.annotationCodebook(base, setup.codebook, signal);
    },
    enabled: Boolean(setup?.codebook),
    meta: setup?.codebook ? objectDependencies(setup.codebook.source) : undefined,
  });
  const displayColumns = orderedResultColumns(
    (setup
      ? [...roles, ...compare, ...metadata.filter((c) => !compare.includes(c))]
      : session.columns.map((c) => c.name)
    )
      .filter((column): column is string => Boolean(column))
      .map((column) => ({ column, metadata: false })),
    readColumnOrder(settings.column_order),
  );
  const visible = displayColumns.map((column) => column.column);
  const summary = editor.rows.data?.review;
  const fits = summary?.label_fit ?? [];
  const targetFit = fits.find((fit) => fit.column === setup?.annotation);
  const allowed = setup?.codebook
    ? book.data
        ?.map(({ code }) => code)
        .filter((code) => !summary?.category_order?.length || summary.category_order.includes(code))
    : summary?.category_order?.length
      ? summary.category_order
      : undefined;
  const conflicts =
    designer && editor.effectiveRows
      ? codebookConflicts(editor.effectiveRows, designer.code, designer.description)
      : [];
  const metrics = metricOptions(summary?.category_order);
  const preferredMetric = settings.annotation_metric ?? metric;
  const activeMetric = (metrics.find(({ value }) => value === preferredMetric)?.value ??
    'kappa') as AnnotationMetric;
  return (
    <section
      aria-label={setup ? title : 'Codebook editor'}
      className="flex min-h-0 min-w-0 flex-1 flex-col gap-3 rounded-lg border border-surface-border p-3"
    >
      {setup && (
        <>
          <h2 className="font-semibold">{title}</h2>
          {targetFit && targetFit.incompatible > targetFit.valid && (
            <p className="text-description">
              {targetFit.incompatible} existing values in {targetFit.column} fall outside the
              allowed codes and are excluded from comparisons. Check the selected Codebook or
              category values.
            </p>
          )}
          {onUseExamples && (
            <Button
              variant="outline"
              disabled={editor.saving}
              onClick={() => {
                void editor
                  .saveAsync()
                  .then(onUseExamples)
                  .catch(() => {
                    /* Shared mutation observer reports failure; keep the draft. */
                  });
              }}
            >
              Save and use as examples
            </Button>
          )}
          <div className="flex flex-wrap items-center gap-2">
            <ColumnChoices
              label="Compare To"
              columns={comparable}
              value={compare}
              onChange={(next) => {
                setCompare(next);
                setFilter(null);
                setRevealed([]);
                editor.setPage(1);
              }}
            />
            <ColumnChoices
              label="Metadata"
              columns={available.filter((c) => !compare.includes(c))}
              value={metadata}
              onChange={setMetadata}
            />
            <AnnotationHint text="Reorder the displayed columns.">
              <ResultColumnOrder
                columns={displayColumns}
                onChange={(column_order) => onSettings?.({ column_order })}
              />
            </AnnotationHint>
            <AnnotationHint text="Choose how agreement is measured.">
              <SearchableSelect
                ariaLabel="Agreement measure"
                options={metrics}
                value={activeMetric}
                onChange={(value) => {
                  setMetric(value as AnnotationMetric);
                  onSettings?.({ annotation_metric: value });
                }}
              />
            </AnnotationHint>
            <ReviewFilter
              annotation={setup.annotation}
              compare={compare}
              filter={filter}
              onChange={(next) => {
                setFilter(next);
                editor.setPage(1);
              }}
            />
            <HelpIcon
              targetKey="analysis.annotation.table-toolbar"
              label="About the table toolbar"
            />
          </div>
          <p role="status" className="text-description text-label-secondary">
            {summary
              ? `${String(summary.filtered_rows)} of ${String(summary.total_rows)} documents`
              : 'Loading documents…'}
            {editor.modified ? ' · Includes unsaved changes' : ''}
            {editor.rows.isFetching ? ' · Updating…' : ''}
          </p>
        </>
      )}
      {designer && editor.inspectedRows.isError && (
        <div className="flex flex-wrap items-center gap-2 text-description" role="status">
          Could not check all Codebook rows.
          <Button variant="ghost" onClick={() => void editor.inspectedRows.refetch()}>
            Retry
          </Button>
        </div>
      )}
      {conflicts.length > 0 && (
        <div
          role="status"
          className="max-h-[min(7rem,12vh)] shrink-0 overflow-auto rounded border border-surface-border p-2 text-description"
        >
          <p className="font-medium">Check Codebook entries</p>
          <ul className="list-disc pl-5">
            {conflicts.map((conflict) => (
              <li key={conflict}>{conflict}</li>
            ))}
          </ul>
        </div>
      )}
      {designer && editor.replaceRows && (
        <CodeDesigner
          key={JSON.stringify([designer.setup.source, designer.setup.document])}
          base={base}
          options={designer}
          disabled={editor.busy}
          hasRows={session.row_count > editor.deletedRows || editor.addedRows > 0}
          onStage={async (codes) => {
            await editor.replaceRows?.({
              identityColumn: designer.code,
              values: codes.map(({ code, description }) => ({
                [designer.code]: code,
                [designer.description]: description,
              })),
            });
          }}
        />
      )}
      <ReviewViewport fit={!setup}>
        <EditableTable
          editor={editor}
          documentColumn={setup?.document}
          rowDetailData={
            setup
              ? editor.data.map((row, index) =>
                  Object.fromEntries(
                    Object.entries(row).map(([column, value]) => [
                      column,
                      compare.includes(column) && !revealed.includes(column)
                        ? 'Hidden'
                        : editor.cell(index, column)
                          ? editor.cell(index, column)?.value
                          : value,
                    ]),
                  ),
                )
              : undefined
          }
          columns={visible}
          columnHeaderExtra={(column) => {
            const value = summary?.comparisons.find((c) => c.column === column);
            return value ? (
              <Score
                value={value}
                sourceName={setup ? objectsApi.objectRef(setup.source).name : undefined}
                fits={fits.filter(
                  (fit) => fit.column === setup?.annotation || fit.column === column,
                )}
                metric={activeMetric}
                revealed={revealed.includes(column)}
                onReveal={() => {
                  setRevealed(
                    revealed.includes(column)
                      ? revealed.filter((v) => v !== column)
                      : [...revealed, column],
                  );
                }}
              />
            ) : undefined;
          }}
          renderValue={(row, column) => {
            const value = editor.data[row]?.[column];
            if (compare.includes(column) && !revealed.includes(column))
              return <span aria-label="Masked comparison">•••</span>;
            if (!compare.includes(column) || typeof value !== 'string' || !allowed)
              return undefined;
            const categorical = session.columns
              .find((item) => item.name === column)
              ?.data_type.startsWith('ENUM(');
            const label = categorical ? value : value.trim();
            if ((!categorical && !label) || allowed.includes(label)) return undefined;
            return (
              <AnnotationHint text="Outside the allowed codes, so this value is excluded from comparisons.">
                <span className="text-label-secondary italic">{value}</span>
              </AnnotationHint>
            );
          }}
          renderEditor={
            setup
              ? (cell) => {
                  return (
                    <AnnotationLabelCell
                      cell={cell}
                      codes={book.data}
                      hasCodebook={Boolean(setup.codebook)}
                      loading={book.isFetching}
                    />
                  );
                }
              : undefined
          }
        />
      </ReviewViewport>
      {editor.rows.isError && (
        <Button
          variant="outline"
          onClick={() => {
            void editor.rows.refetch();
          }}
        >
          Retry loading page
        </Button>
      )}
      <div className="flex shrink-0 flex-wrap items-center justify-end gap-2">
        <span className="mr-auto text-description text-label-secondary">
          {editor.changedCells} changed cells
          {editor.addedRows ? ` · ${String(editor.addedRows)} added rows` : ''}
          {editor.deletedRows ? ` · ${String(editor.deletedRows)} deleted rows` : ''}
        </span>
        <Button variant="outline" disabled={editor.busy} onClick={editor.cancel}>
          Cancel
        </Button>
        <Button disabled={editor.busy || editor.rows.isPending} onClick={editor.save}>
          {editor.saving ? 'Saving…' : 'Save'}
        </Button>
      </div>
      <EditingLeaveDialog id={session.session_id} editor={editor} />
    </section>
  );
}
