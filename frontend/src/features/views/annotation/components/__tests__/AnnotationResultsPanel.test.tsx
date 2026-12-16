import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Field, Int64, Utf8 } from 'apache-arrow';
import { type ComponentProps, useState } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { IntercoderReliabilityMetric } from '@/features/views/annotation/columnComparisonModel';
import { toBgColor } from '@/features/views/common/vizPalette';
import { AnnotationResultsPanel } from '../AnnotationResultsPanel';

// The help icon needs the app's TooltipProvider; these tests do not cover it.
vi.mock('@/components/help/HelpIcon', () => ({ default: () => null }));

const queryWorkspaceSqlTable = vi.hoisted(() => vi.fn());
const setCell = vi.hoisted(() => vi.fn());
const setPagination = vi.hoisted(() => vi.fn());
// Text columns a test adds to the Data Block, such as the AI explanations.
const extraTextColumns = vi.hoisted(() => ({ value: [] as string[] }));
const nodePageRows = vi.hoisted(() => ({
  value: [
    {
      __wordflow_annotation_source_row_index: 0,
      text: 'Example',
      annotation: 'covid',
      correction: null,
      reviewer: 'covid',
      username: 'alice',
      record_id: 1,
    },
  ] as Record<string, unknown>[],
}));

vi.mock('@/api', async (importOriginal) => ({
  ...(await importOriginal()),
  queryWorkspaceSqlTable,
}));
vi.mock('@/features/workspace/common/hooks/useWorkspaceActions', () => ({
  useWorkspaceActions: () => ({ setCell }),
}));
vi.mock('../../hooks/useAnnotationNodePage', () => ({
  useAnnotationNodePage: () => ({
    pagination: { pageIndex: 0, pageSize: 10 },
    setPagination,
    query: {
      data: {
        columns: [
          '__wordflow_annotation_source_row_index',
          'text',
          'annotation',
          'correction',
          'reviewer',
          'username',
          'record_id',
          ...extraTextColumns.value,
        ],
        schema: [
          {
            name: '__wordflow_annotation_source_row_index',
            field: new Field('__wordflow_annotation_source_row_index', new Int64()),
          },
          { name: 'text', field: new Field('text', new Utf8()) },
          { name: 'annotation', field: new Field('annotation', new Utf8()) },
          { name: 'correction', field: new Field('correction', new Utf8()) },
          { name: 'reviewer', field: new Field('reviewer', new Utf8()) },
          { name: 'username', field: new Field('username', new Utf8()) },
          { name: 'record_id', field: new Field('record_id', new Int64()) },
          ...extraTextColumns.value.map((name) => ({ name, field: new Field(name, new Utf8()) })),
        ],
      },
      isLoading: false,
      isError: false,
      isFetching: false,
    },
    rows: nodePageRows.value,
    rowCount: nodePageRows.value.length === 0 ? 0 : 2380,
    countQuery: { isLoading: false, isError: false, isFetching: false },
    sourceRowIndexColumn: '__wordflow_annotation_source_row_index',
    refreshFilteredRows: vi.fn(),
  }),
}));
// Codes per codebook Data Block, so a test can switch the codebook under an open table.
const codebooks = vi.hoisted(() => ({
  codes: {} as Record<string, string[]>,
  loading: false,
}));
vi.mock('../../hooks/useAnnotationClassDescriptions', () => ({
  useAnnotationClassDescriptions: ({ nodeId }: { nodeId: string | null }) => ({
    rows: codebooks.loading
      ? []
      : (codebooks.codes[nodeId ?? ''] ?? []).map((name) => ({ class: name, description: '' })),
    scale: false,
    outsideScale: [],
    query: { isLoading: codebooks.loading },
  }),
}));
vi.mock('sonner', () => ({ toast: { error: vi.fn() } }));

/** SQL sent by queries of one kind: the score's comparison or the codebook counts. */
const sqlCalls = (marker: string) =>
  queryWorkspaceSqlTable.mock.calls.filter(([options]) =>
    String((options as { body: { sql: string } }).body.sql).includes(marker),
  );

function ManualResults(
  props: Omit<
    ComponentProps<typeof AnnotationResultsPanel>,
    | 'comparisonColumns'
    | 'onComparisonColumnsChange'
    | 'metadataColumns'
    | 'onMetadataColumnsChange'
    | 'reliabilityMetric'
    | 'onReliabilityMetricChange'
    | 'tableHeight'
    | 'onTableHeightChange'
    | 'explanations'
  >,
) {
  const [comparisonColumns, setComparisonColumns] = useState(['reviewer']);
  const [metadataColumns, setMetadataColumns] = useState<string[]>([]);
  const [reliabilityMetric, setReliabilityMetric] =
    useState<IntercoderReliabilityMetric>('cohens_kappa');
  const [explanationsShown, setExplanationsShown] = useState(false);
  return (
    <AnnotationResultsPanel
      {...props}
      explanations={{ shown: explanationsShown, onShownChange: setExplanationsShown }}
      comparisonColumns={comparisonColumns}
      onComparisonColumnsChange={setComparisonColumns}
      metadataColumns={metadataColumns}
      onMetadataColumnsChange={setMetadataColumns}
      reliabilityMetric={reliabilityMetric}
      onReliabilityMetricChange={setReliabilityMetric}
      tableHeight={null}
      onTableHeightChange={vi.fn()}
    />
  );
}

const renderPanel = (correctionColumn: string | null = null) => {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } },
  });
  render(
    <QueryClientProvider client={client}>
      <ManualResults
        workspaceId="workspace-1"
        nodeId="node-1"
        sourceColumns={['text', 'annotation', 'correction', 'reviewer', 'username', 'record_id']}
        sourceColor="#2563eb"
        rowCount={2380}
        textColumn="text"
        annotationColumn="annotation"
        classNodeId="classes"
        classColumn="class"
        descriptionColumn="description"
        correction={{
          column: correctionColumn,
          onColumnChange: vi.fn(),
          onCreate: vi.fn(),
        }}
      />
    </QueryClientProvider>,
  );
};

/** Renders the panel on one codebook and returns a way to choose another while it is open. */
const renderOnCodebook = (classNodeId: string) => {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } },
  });
  const panel = (codebook: string) => (
    <QueryClientProvider client={client}>
      <ManualResults
        workspaceId="workspace-1"
        nodeId="node-1"
        sourceColumns={['text', 'annotation', 'correction', 'reviewer', 'username', 'record_id']}
        sourceColor="#2563eb"
        rowCount={2380}
        textColumn="text"
        annotationColumn="annotation"
        classNodeId={codebook}
        classColumn="class"
        descriptionColumn="description"
        correction={{ column: null, onColumnChange: vi.fn(), onCreate: vi.fn() }}
      />
    </QueryClientProvider>
  );
  const view = render(panel(classNodeId));
  return {
    chooseCodebook: (codebook: string) => {
      view.rerender(panel(codebook));
    },
  };
};

/**
 * Answers the score and codebook-count queries like the server: the
 * comparison counts rows coded in both columns, and the codebook counts say
 * how many values are not codes. Every value here is covid or job.
 */
const answerLikeTheServer = () => {
  queryWorkspaceSqlTable.mockImplementation(({ body }: { body: { sql: string } }) => {
    const knowsCovid = body.sql.includes("'covid'");
    if (body.sql.includes('__fit_column')) {
      return Promise.resolve({
        rows: [
          {
            __fit_column: 0,
            __fit_value: null,
            __fit_filled: 2,
            __fit_not_codes: knowsCovid ? 0 : 2,
          },
          ...(knowsCovid ? [] : [{ __fit_column: 0, __fit_value: 'covid', __fit_filled: 1 }]),
          {
            __fit_column: 1,
            __fit_value: null,
            __fit_filled: 2,
            __fit_not_codes: knowsCovid ? 0 : 2,
          },
          ...(knowsCovid ? [] : [{ __fit_column: 1, __fit_value: 'covid', __fit_filled: 1 }]),
        ],
        hasNext: false,
        etag: 'revision-1',
      });
    }
    return Promise.resolve({
      columns: ['__reference', '__comparison', '__count'],
      rows: knowsCovid
        ? [
            { __reference: 'covid', __comparison: 'covid', __count: 1 },
            { __reference: 'job', __comparison: 'job', __count: 1 },
          ]
        : [],
      hasNext: false,
      etag: 'revision-1',
    });
  });
};

describe('AnnotationResultsPanel', () => {
  beforeEach(() => {
    window.HTMLElement.prototype.hasPointerCapture = vi.fn();
    window.HTMLElement.prototype.setPointerCapture = vi.fn();
    window.HTMLElement.prototype.releasePointerCapture = vi.fn();
    window.HTMLElement.prototype.scrollIntoView = vi.fn();
    queryWorkspaceSqlTable.mockReset();
    setCell.mockReset();
    extraTextColumns.value = [];
    setCell.mockResolvedValue(undefined);
    setPagination.mockReset();
    codebooks.codes = { classes: ['covid', 'job'] };
    codebooks.loading = false;
    nodePageRows.value = [
      {
        __wordflow_annotation_source_row_index: 0,
        text: 'Example',
        annotation: 'covid',
        correction: null,
        reviewer: 'covid',
        username: 'alice',
        record_id: 1,
      },
    ];
  });

  it('uses a flexible text column and content-width label columns', async () => {
    queryWorkspaceSqlTable.mockResolvedValue({
      columns: ['__reference', '__comparison', '__count'],
      rows: [],
      hasNext: false,
      etag: 'revision-1',
    });

    renderPanel();

    expect(screen.getByRole('table')).toHaveClass('table-auto');
    expect(screen.getByRole('columnheader', { name: 'text' })).not.toHaveClass('w-px');
    expect(screen.getByRole('columnheader', { name: /annotation/ })).toHaveClass('w-px');
    expect(await screen.findByRole('columnheader', { name: /reviewer/ })).toHaveClass('w-px');
  });

  it('alternates themed row surfaces to separate adjacent annotations', () => {
    nodePageRows.value = [
      nodePageRows.value[0]!,
      {
        ...nodePageRows.value[0],
        __wordflow_annotation_source_row_index: 1,
        text: 'Second example',
        annotation: 'job',
        reviewer: 'job',
        record_id: 2,
      },
    ];

    renderPanel();

    expect(screen.getByRole('row', { name: /^Example/ }).style.backgroundColor).toBe(
      'var(--vscode-surface-background)',
    );
    expect(screen.getByRole('row', { name: /^Second example/ }).style.backgroundColor).toBe(
      'var(--vscode-list-hoverBackground)',
    );
  });

  it('keeps an existing non-Codebook annotation visible in its dropdown', async () => {
    const user = userEvent.setup();
    queryWorkspaceSqlTable.mockResolvedValue({
      columns: ['__reference', '__comparison', '__count'],
      rows: [],
      hasNext: false,
      etag: 'revision-1',
    });
    nodePageRows.value = [{ ...nodePageRows.value[0], annotation: 'P', correction: '2026-08-28' }];

    renderPanel('correction');

    const classSelect = screen.getByRole('combobox', { name: 'Class for row 1' });
    expect(classSelect).toHaveTextContent('P');
    expect(screen.getByRole('combobox', { name: 'Correction for row 1' })).toHaveTextContent(
      '2026-08-28',
    );
    await user.click(classSelect);
    const invalidOption = screen.getByRole('option', { name: 'P' });
    expect(invalidOption).toHaveClass('italic', 'text-description');
    expect(screen.getByRole('option', { name: 'job' })).toBeInTheDocument();
  });

  it('preserves whitespace-padded raw values without marking valid trimmed labels invalid', async () => {
    const user = userEvent.setup();
    queryWorkspaceSqlTable.mockResolvedValue({
      columns: ['__reference', '__comparison', '__count'],
      rows: [],
      hasNext: false,
      etag: 'revision-1',
    });
    nodePageRows.value = [{ ...nodePageRows.value[0], annotation: ' covid ', correction: ' job ' }];

    renderPanel('correction');

    const annotation = screen.getByRole('combobox', { name: 'Class for row 1' });
    const correction = screen.getByRole('combobox', { name: 'Correction for row 1' });
    expect(annotation).toHaveTextContent('covid');
    expect(correction).toHaveTextContent('job');
    expect(annotation).not.toHaveClass('italic');
    expect(correction).not.toHaveClass('italic');
    await user.click(annotation);
    const options = screen.getAllByRole('option', { name: 'covid' });
    expect(options).toHaveLength(2);
    expect(options.some((option) => option.textContent === ' covid ')).toBe(true);
  });

  it('downgrades an annotation-column difference filter when its last comparator goes away', async () => {
    const user = userEvent.setup();
    queryWorkspaceSqlTable.mockResolvedValue({
      columns: ['__reference', '__comparison', '__count'],
      rows: [],
      hasNext: false,
      etag: 'revision-1',
    });

    renderPanel();

    const annotationFilter = screen.getByRole('button', { name: 'Filter rows by annotation' });
    await user.click(annotationFilter);
    await user.click(
      screen.getByRole('menuitemcheckbox', { name: 'Differs from any comparison column' }),
    );
    await user.keyboard('{Escape}');
    expect(annotationFilter).toHaveAttribute('aria-pressed', 'true');

    await user.click(screen.getByRole('button', { name: 'Compare to' }));
    await user.click(screen.getByRole('menuitemcheckbox', { name: 'reviewer' }));
    await user.keyboard('{Escape}');

    expect(screen.getByRole('button', { name: 'Filter rows by annotation' })).toHaveAttribute(
      'aria-pressed',
      'false',
    );
  });

  it('keeps the headers and filter controls mounted when a filter matches no rows', async () => {
    const user = userEvent.setup();
    queryWorkspaceSqlTable.mockResolvedValue({
      columns: ['__reference', '__comparison', '__count'],
      rows: [],
      hasNext: false,
      etag: 'revision-1',
    });
    nodePageRows.value = [];

    renderPanel();

    expect(screen.getByRole('columnheader', { name: 'text' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Filter rows by annotation' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Filter rows by reviewer' })).toBeEnabled();
    expect(screen.getByRole('cell', { name: 'No rows to annotate.' })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Filter rows by reviewer' }));
    await user.click(screen.getByRole('menuitemradio', { name: 'Empty' }));
    await user.keyboard('{Escape}');

    expect(screen.getByRole('cell', { name: 'No rows match the filter.' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Filter rows by reviewer' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
  });

  it('edits the selected correction column without exposing an example shortcut', async () => {
    const user = userEvent.setup();
    renderPanel('correction');

    expect(screen.getByRole('combobox', { name: 'Correction column' })).toHaveTextContent(
      'correction',
    );
    expect(screen.queryByRole('button', { name: 'Use as example' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Compare to' }));
    // Listed and greyed out, not left out (Chao, 16 Dec 2026).
    expect(screen.getByRole('menuitemcheckbox', { name: 'correction' })).toHaveAttribute(
      'aria-disabled',
      'true',
    );
    await user.keyboard('{Escape}');
    await user.click(screen.getByRole('button', { name: 'Show metadata' }));
    expect(screen.queryByRole('menuitemcheckbox', { name: 'correction' })).not.toBeInTheDocument();
    await user.keyboard('{Escape}');
    await user.click(screen.getByRole('combobox', { name: 'Correction for row 1' }));
    await user.click(screen.getByRole('option', { name: 'job' }));

    await waitFor(() => {
      expect(setCell).toHaveBeenCalledWith('node-1', 'correction', 0, 'job', ['covid', 'job']);
    });
  });

  it('renders the shared full pagination and jumps from its ellipsis popover', async () => {
    const user = userEvent.setup();
    queryWorkspaceSqlTable.mockResolvedValue({
      columns: ['__reference', '__comparison', '__count'],
      rows: [],
      hasNext: false,
      etag: 'revision-1',
    });

    renderPanel();

    expect(within(screen.getByRole('table')).getAllByRole('rowgroup')[0]).toHaveClass(
      'sticky',
      'top-0',
      'z-10',
      'bg-surface',
    );
    const headers = screen.getAllByRole('columnheader');
    // headers[0] is the row viewer button column (issue 92).
    expect(headers[0]).toHaveTextContent('View row');
    expect(headers[1]).toHaveTextContent('text');
    expect(headers[2]).toHaveTextContent('annotation');
    expect(within(headers[3]).getByText('reviewer')).toBeInTheDocument();
    expect(
      await within(headers[3]).findByRole('button', {
        name: 'Cohen’s Kappa unavailable for annotation versus reviewer',
      }),
    ).toBeVisible();
    expect(
      within(headers[3]).getByRole('button', { name: 'Show comparison values for reviewer' }),
    ).toBeInTheDocument();
    expect(
      within(headers[2]).getByRole('button', { name: 'Filter rows by annotation' }),
    ).toBeEnabled();
    const filterToggle = within(headers[3]).getByRole('button', {
      name: 'Filter rows by reviewer',
    });
    expect(filterToggle).toBeEnabled();
    expect(filterToggle).toHaveAttribute('aria-pressed', 'false');
    const resultRow = screen.getByRole('row', { name: 'Example Comparison value hidden' });
    expect(within(resultRow).getAllByRole('cell').at(-1)).toHaveTextContent('•••');
    expect(within(resultRow).getByLabelText('Comparison value hidden')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Show metadata' }));
    expect(screen.getByRole('menuitemcheckbox', { name: 'reviewer' })).toHaveAttribute(
      'aria-disabled',
      'true',
    );
    await user.keyboard('{Escape}');
    expect(screen.getAllByRole('combobox', { name: /Class for row/ })).toHaveLength(1);
    expect(screen.getByRole('link', { name: '238' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Jump to page' }));
    const pageInput = screen.getByRole('textbox');
    await waitFor(() => {
      expect(pageInput).toHaveFocus();
    });
    await user.type(pageInput, '100');
    await user.click(screen.getByRole('button', { name: 'Go' }));

    expect(setPagination).toHaveBeenCalledWith({ pageIndex: 99, pageSize: 10 });
  });

  it('keeps one row filter at a time and allows it while the comparison is masked', async () => {
    const user = userEvent.setup();
    queryWorkspaceSqlTable.mockResolvedValue({
      columns: ['__reference', '__comparison', '__count'],
      rows: [],
      hasNext: false,
      etag: 'revision-1',
    });

    renderPanel();

    const reviewerFilter = screen.getByRole('button', { name: 'Filter rows by reviewer' });
    const annotationFilter = screen.getByRole('button', { name: 'Filter rows by annotation' });
    expect(reviewerFilter).toBeEnabled();
    await user.click(reviewerFilter);
    await user.click(screen.getByRole('menuitemcheckbox', { name: 'Differs from annotation' }));
    await user.keyboard('{Escape}');
    expect(reviewerFilter).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getAllByLabelText('Comparison value hidden')).toHaveLength(1);

    await user.click(screen.getByRole('button', { name: 'Show comparison values for reviewer' }));
    await user.click(screen.getByRole('button', { name: 'Hide comparison values for reviewer' }));
    expect(reviewerFilter).toHaveAttribute('aria-pressed', 'true');

    await user.click(annotationFilter);
    await user.click(screen.getByRole('menuitemradio', { name: 'Empty' }));
    await user.keyboard('{Escape}');
    expect(annotationFilter).toHaveAttribute('aria-pressed', 'true');
    expect(reviewerFilter).toHaveAttribute('aria-pressed', 'false');

    await user.click(screen.getByRole('button', { name: 'Compare to' }));
    await user.click(screen.getByRole('menuitemcheckbox', { name: 'reviewer' }));
    await user.keyboard('{Escape}');
    expect(screen.getByRole('button', { name: 'Filter rows by annotation' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
  });

  it('shows selected metadata alongside manual annotations', async () => {
    const user = userEvent.setup();
    queryWorkspaceSqlTable.mockResolvedValue({
      columns: ['__reference', '__comparison', '__count'],
      rows: [],
      hasNext: false,
      etag: 'revision-1',
    });

    renderPanel();

    await user.click(screen.getByRole('button', { name: 'Show metadata' }));
    await user.click(screen.getByRole('menuitemcheckbox', { name: 'username' }));
    await user.keyboard('{Escape}');

    expect(screen.getByRole('columnheader', { name: 'username' })).toBeInTheDocument();
    expect(screen.getByText('alice')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Compare to' }));
    expect(screen.getByRole('menuitemcheckbox', { name: 'username' })).toHaveAttribute(
      'aria-disabled',
      'true',
    );
  });

  it('excludes non-label columns and applies a different reliability metric', async () => {
    const user = userEvent.setup();
    queryWorkspaceSqlTable.mockResolvedValue({
      columns: ['__reference', '__comparison', '__count'],
      rows: [{ __reference: 'covid', __comparison: 'covid', __count: 2 }],
      hasNext: false,
      etag: 'revision-1',
    });

    renderPanel();

    await user.click(screen.getByRole('button', { name: 'Compare to' }));
    expect(screen.queryByRole('menuitemcheckbox', { name: 'record_id' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('menuitemradio', { name: 'Percent Agreement' }));
    await user.keyboard('{Escape}');
    await user.click(screen.getByRole('button', { name: 'Show comparison values for reviewer' }));

    expect(
      screen.getByRole('button', {
        name: 'Percent Agreement 100.0% for annotation versus reviewer',
      }),
    ).toHaveTextContent('100.0%');
  });

  it('updates full-table comparison counts after a successful edit without re-querying', async () => {
    const user = userEvent.setup();
    queryWorkspaceSqlTable.mockResolvedValue({
      columns: ['__reference', '__comparison', '__count'],
      rows: [{ __reference: 'covid', __comparison: 'covid', __count: 2 }],
      hasNext: false,
      etag: 'revision-1',
    });
    setCell.mockResolvedValue(undefined);

    renderPanel();

    await user.click(screen.getByRole('button', { name: 'Show comparison values for reviewer' }));
    expect(
      await screen.findByRole('button', {
        name: 'Cohen’s Kappa unavailable for annotation versus reviewer',
      }),
    ).toBeInTheDocument();
    await user.click(screen.getByRole('combobox', { name: 'Class for row 1' }));
    await user.click(screen.getByRole('option', { name: 'job' }));

    await waitFor(() => {
      expect(setCell).toHaveBeenCalledWith('node-1', 'annotation', 0, 'job', ['covid', 'job']);
      expect(
        screen.getByRole('button', {
          name: 'Cohen’s Kappa 0.000 for annotation versus reviewer',
        }),
      ).toBeInTheDocument();
    });
    const resultRow = screen.getByRole('row', { name: 'Example covid' });
    const cells = within(resultRow).getAllByRole('cell');
    expect(cells[2]).toHaveStyle({ backgroundColor: toBgColor('#2563eb') });
    expect(cells[3]).toHaveStyle({ backgroundColor: toBgColor('#2563eb') });
    expect(sqlCalls('__reference')).toHaveLength(1);
    // The codebook counts include the edited column, so they load again.
    await waitFor(() => {
      expect(sqlCalls('__fit_column')).toHaveLength(2);
    });
  });

  it('leaves comparison counts unchanged when the cell save fails', async () => {
    const user = userEvent.setup();
    queryWorkspaceSqlTable.mockResolvedValue({
      columns: ['__reference', '__comparison', '__count'],
      rows: [{ __reference: 'covid', __comparison: 'covid', __count: 2 }],
      hasNext: false,
      etag: 'revision-1',
    });
    setCell.mockRejectedValue(new Error('Save failed'));

    renderPanel();

    await user.click(screen.getByRole('button', { name: 'Show comparison values for reviewer' }));
    await screen.findByRole('button', {
      name: 'Cohen’s Kappa unavailable for annotation versus reviewer',
    });
    await user.click(screen.getByRole('combobox', { name: 'Class for row 1' }));
    await user.click(screen.getByRole('option', { name: 'job' }));

    await waitFor(() => {
      expect(screen.getByRole('combobox', { name: 'Class for row 1' })).toHaveTextContent('covid');
    });
    expect(
      screen.getByRole('button', {
        name: 'Cohen’s Kappa unavailable for annotation versus reviewer',
      }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('button', {
        name: 'Cohen’s Kappa 0.000 for annotation versus reviewer',
      }),
    ).not.toBeInTheDocument();
    expect(sqlCalls('__reference')).toHaveLength(1);
  });
  describe('follows the codebook while open (issue 498)', () => {
    it('uses a codebook chosen after Start, keeping the page, comparisons and revealed columns', async () => {
      const user = userEvent.setup();
      codebooks.codes = { wrong: ['Promise', 'Cuts', 'Other'], classes: ['covid', 'job'] };
      answerLikeTheServer();

      const { chooseCodebook } = renderOnCodebook('wrong');
      await user.click(screen.getByRole('button', { name: 'Show comparison values for reviewer' }));

      const annotation = screen.getByRole('combobox', { name: 'Class for row 1' });
      expect(annotation).toHaveClass('italic');
      expect(
        await screen.findByRole('button', {
          name: 'Cohen’s Kappa unavailable for annotation versus reviewer',
        }),
      ).toBeInTheDocument();
      expect(
        await screen.findByText(
          'None of the values in annotation are codes in the selected codebook (Promise, Cuts, Other), so the scores leave them out. Is the right codebook selected?',
        ),
      ).toBeInTheDocument();
      expect(screen.getByText('No codes from this codebook')).toBeInTheDocument();

      chooseCodebook('classes');

      expect(
        await screen.findByRole('button', {
          name: 'Cohen’s Kappa 1.000 for annotation versus reviewer',
        }),
      ).toBeInTheDocument();
      expect(screen.getByRole('combobox', { name: 'Class for row 1' })).not.toHaveClass('italic');
      expect(screen.queryByText(/Is the right codebook selected\?/)).not.toBeInTheDocument();
      expect(screen.queryByText('No codes from this codebook')).not.toBeInTheDocument();
      // Still revealed, still compared, still on the same page.
      expect(
        screen.getByRole('button', { name: 'Hide comparison values for reviewer' }),
      ).toBeInTheDocument();
      expect(setPagination).not.toHaveBeenCalled();
    });

    it('keeps the previous codes while the new codebook loads', () => {
      codebooks.codes = { classes: ['covid', 'job'], other: ['Promise'] };
      answerLikeTheServer();

      const { chooseCodebook } = renderOnCodebook('classes');
      expect(screen.getByRole('combobox', { name: 'Class for row 1' })).not.toHaveClass('italic');

      codebooks.loading = true;
      chooseCodebook('other');

      expect(screen.getByRole('combobox', { name: 'Class for row 1' })).not.toHaveClass('italic');
    });

    it('waits for a save in progress, says so, then applies the new codes', async () => {
      const user = userEvent.setup();
      codebooks.codes = { classes: ['covid', 'job'], wider: ['covid', 'job', 'other'] };
      answerLikeTheServer();
      let finishSave: () => void = () => undefined;
      setCell.mockReturnValue(
        new Promise<void>((resolve) => {
          finishSave = resolve;
        }),
      );

      const { chooseCodebook } = renderOnCodebook('classes');
      await user.click(screen.getByRole('combobox', { name: 'Class for row 1' }));
      await user.click(screen.getByRole('option', { name: 'job' }));
      await waitFor(() => {
        expect(setCell).toHaveBeenCalledWith('node-1', 'annotation', 0, 'job', ['covid', 'job']);
      });

      chooseCodebook('wider');
      expect(
        screen.getByText('The codebook changed. The table will update when the save finishes.'),
      ).toBeInTheDocument();

      finishSave();
      await waitFor(() => {
        expect(
          screen.queryByText('The codebook changed. The table will update when the save finishes.'),
        ).not.toBeInTheDocument();
      });
      await user.click(screen.getByRole('combobox', { name: 'Class for row 1' }));
      expect(screen.getByRole('option', { name: 'other' })).toBeInTheDocument();
    });
  });

  it('explains a value that is not a code wherever it shows grey italic', async () => {
    const user = userEvent.setup();
    queryWorkspaceSqlTable.mockResolvedValue({
      columns: ['__reference', '__comparison', '__count'],
      rows: [],
      hasNext: false,
      etag: 'revision-1',
    });
    nodePageRows.value = [{ ...nodePageRows.value[0], annotation: 'P', reviewer: 'Other' }];
    const explanation = 'Not a code in the selected codebook, so it is left out of the scores.';

    renderPanel();

    const classSelect = screen.getByRole('combobox', { name: 'Class for row 1' });
    expect(classSelect).toHaveAttribute('title', explanation);
    await user.click(screen.getByRole('button', { name: 'Show comparison values for reviewer' }));
    expect(screen.getByText('Other')).toHaveAttribute('title', explanation);
    await user.click(classSelect);
    expect(screen.getByRole('option', { name: 'P' })).toHaveAttribute('title', explanation);
  });

  describe('AI explanation (issues 430, 585)', () => {
    beforeEach(() => {
      extraTextColumns.value = ['annotation___explanation'];
      queryWorkspaceSqlTable.mockResolvedValue({ columns: [], rows: [], hasNext: false });
      setCell.mockResolvedValue(undefined);
    });

    it("empties the row's note when a label is changed by hand", async () => {
      const user = userEvent.setup();
      renderPanel();

      await user.click(screen.getByRole('combobox', { name: 'Class for row 1' }));
      await user.click(screen.getByRole('option', { name: 'job' }));

      await waitFor(() => {
        expect(setCell).toHaveBeenCalledWith(
          'node-1',
          'annotation',
          0,
          'job',
          ['covid', 'job'],
          'annotation___explanation',
        );
      });
    });

    it('leaves the note alone when a correction is chosen', async () => {
      const user = userEvent.setup();
      renderPanel('correction');

      await user.click(screen.getByRole('combobox', { name: 'Correction for row 1' }));
      await user.click(screen.getByRole('option', { name: 'job' }));

      await waitFor(() => {
        expect(setCell).toHaveBeenCalledWith('node-1', 'correction', 0, 'job', ['covid', 'job']);
      });
    });

    it('empties the note of a correction column that a Run once annotated', async () => {
      const user = userEvent.setup();
      extraTextColumns.value = ['annotation___explanation', 'correction___explanation'];
      renderPanel('correction');

      await user.click(screen.getByRole('combobox', { name: 'Correction for row 1' }));
      await user.click(screen.getByRole('option', { name: 'job' }));

      await waitFor(() => {
        expect(setCell).toHaveBeenCalledWith(
          'node-1',
          'correction',
          0,
          'job',
          ['covid', 'job'],
          'correction___explanation',
        );
      });
    });

    it('offers the explanations column neither as a code column nor as metadata', async () => {
      const user = userEvent.setup();
      renderPanel();

      await user.click(screen.getByRole('button', { name: 'Compare to' }));
      expect(screen.getByRole('menuitemcheckbox', { name: 'username' })).toBeInTheDocument();
      expect(
        screen.queryByRole('menuitemcheckbox', { name: 'annotation___explanation' }),
      ).not.toBeInTheDocument();
      await user.keyboard('{Escape}');
      // Each text already carries its own explanation.
      await user.click(screen.getByRole('button', { name: 'Show metadata' }));
      expect(screen.getByRole('menuitemcheckbox', { name: 'username' })).toBeInTheDocument();
      expect(
        screen.queryByRole('menuitemcheckbox', { name: 'annotation___explanation' }),
      ).not.toBeInTheDocument();
    });

    const EXPLANATION = 'Fits covid and job; the vaccine decided.';
    const withExplanations = () => {
      nodePageRows.value = [
        { ...nodePageRows.value[0], annotation___explanation: EXPLANATION },
        {
          ...nodePageRows.value[0],
          __wordflow_annotation_source_row_index: 1,
          text: 'A plain one',
          annotation___explanation: null,
        },
      ];
    };

    it('marks a text that has an explanation with an info icon, not a column', () => {
      withExplanations();
      renderPanel();

      expect(
        screen.getAllByRole('button', { name: `AI explanation: ${EXPLANATION}` }),
      ).toHaveLength(1);
      expect(
        screen.queryByRole('columnheader', { name: /___explanation/ }),
      ).not.toBeInTheDocument();
      // Hidden until asked for.
      expect(screen.queryByTestId('ai-explanation')).not.toBeInTheDocument();
    });

    it('shows the explanation when the info icon has the keyboard focus', async () => {
      const user = userEvent.setup();
      withExplanations();
      renderPanel();

      await user.tab();
      while (
        document.activeElement?.getAttribute('aria-label')?.startsWith('AI explanation') !== true
      ) {
        await user.tab();
      }
      expect(await screen.findByRole('tooltip')).toHaveTextContent(EXPLANATION);
    });

    it('shows every explanation under its text from the header button, and hides them again', async () => {
      const user = userEvent.setup();
      withExplanations();
      renderPanel();

      await user.click(screen.getByRole('button', { name: 'Show AI explanations' }));

      const shown = screen.getAllByTestId('ai-explanation');
      expect(shown).toHaveLength(1);
      expect(shown[0]).toHaveTextContent(EXPLANATION);
      // Under its own text, in the same cell.
      expect(
        within(screen.getByRole('cell', { name: /Example/ })).getByTestId('ai-explanation'),
      ).toBe(shown[0]);
      expect(screen.queryByRole('button', { name: /^AI explanation:/ })).not.toBeInTheDocument();

      await user.click(screen.getByRole('button', { name: 'Hide AI explanations' }));
      expect(screen.queryByTestId('ai-explanation')).not.toBeInTheDocument();
    });

    it('has no header button when the Data Block has no explanations column', () => {
      extraTextColumns.value = [];
      renderPanel();

      expect(
        screen.queryByRole('button', { name: 'Show AI explanations' }),
      ).not.toBeInTheDocument();
    });

    it("stops showing a row's explanation once its label is changed by hand", async () => {
      const user = userEvent.setup();
      withExplanations();
      renderPanel();
      await user.click(screen.getByRole('button', { name: 'Show AI explanations' }));
      expect(screen.getByTestId('ai-explanation')).toBeInTheDocument();

      await user.click(screen.getByRole('combobox', { name: 'Class for row 1' }));
      await user.click(screen.getByRole('option', { name: 'job' }));

      await waitFor(() => {
        expect(screen.queryByTestId('ai-explanation')).not.toBeInTheDocument();
      });
    });

    it("lists a row's explanation in the row viewer", async () => {
      const user = userEvent.setup();
      withExplanations();
      renderPanel();

      await user.click(screen.getByRole('button', { name: 'View row 1' }));

      const viewer = await screen.findByRole('dialog');
      expect(within(viewer).getByText('AI explanation')).toBeInTheDocument();
      expect(within(viewer).getByText(EXPLANATION)).toBeInTheDocument();
    });
  });
});
