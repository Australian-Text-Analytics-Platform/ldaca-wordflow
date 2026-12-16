import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Dictionary, Field, Int32, Int64, Utf8 } from 'apache-arrow';
import { type ComponentProps, useState } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { IntercoderReliabilityMetric } from '@/features/views/annotation/columnComparisonModel';
import { RunAllReviewTable } from '@/features/views/annotation/components/RunAllReviewTable';

// The help icon needs the app's TooltipProvider; these tests do not cover it.
vi.mock('@/components/help/HelpIcon', () => ({ default: () => null }));

const queryWorkspaceSqlTable = vi.hoisted(() => vi.fn());
const setCell = vi.hoisted(() => vi.fn().mockResolvedValue(undefined));
vi.mock('@/api', async (importOriginal) => ({
  ...(await importOriginal()),
  queryWorkspaceSqlTable,
}));
vi.mock('@/features/workspace/common/hooks/useWorkspaceActions', () => ({
  useWorkspaceActions: () => ({ setCell }),
}));

const stringColumn = (name: string) => ({ name, field: new Field(name, new Utf8()) });
const integerColumn = (name: string) => ({ name, field: new Field(name, new Int64()) });
const categoricalColumn = (name: string) => ({
  name,
  field: new Field(name, new Dictionary(new Utf8(), new Int32())),
});

function ReviewTable({
  correctionColumn,
  ...props
}: Omit<
  ComponentProps<typeof RunAllReviewTable>,
  | 'comparisonColumns'
  | 'onComparisonColumnsChange'
  | 'metadataColumns'
  | 'onMetadataColumnsChange'
  | 'reliabilityMetric'
  | 'onReliabilityMetricChange'
  | 'tableHeight'
  | 'onTableHeightChange'
  | 'correction'
  | 'explanations'
> & { correctionColumn?: string }) {
  const [comparisonColumns, setComparisonColumns] = useState<string[]>([]);
  const [metadataColumns, setMetadataColumns] = useState<string[]>([]);
  const [selectedCorrectionColumn, setSelectedCorrectionColumn] = useState(
    correctionColumn ?? null,
  );
  const [reliabilityMetric, setReliabilityMetric] =
    useState<IntercoderReliabilityMetric>('cohens_kappa');
  const [explanationsShown, setExplanationsShown] = useState(false);
  return (
    <RunAllReviewTable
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
      correction={{
        column: selectedCorrectionColumn,
        classOptions: ['label', 'corrected', 'covid', 'job', 'other'],
        onColumnChange: setSelectedCorrectionColumn,
        onCreate: vi.fn(),
        onUseAsExample: vi.fn(),
      }}
    />
  );
}

describe('RunAllReviewTable', () => {
  beforeEach(() => {
    window.HTMLElement.prototype.hasPointerCapture = vi.fn();
    window.HTMLElement.prototype.setPointerCapture = vi.fn();
    window.HTMLElement.prototype.releasePointerCapture = vi.fn();
    window.HTMLElement.prototype.scrollIntoView = vi.fn();
    setCell.mockReset();
    setCell.mockResolvedValue(undefined);
  });
  it('opens a read-only viewer with the whole row (issue 92)', async () => {
    const user = userEvent.setup();
    const longText = `Example ${'long text '.repeat(60)}end`;
    queryWorkspaceSqlTable.mockResolvedValue({
      columns: ['text', 'annotation'],
      schema: [stringColumn('text'), stringColumn('annotation')],
      rows: [{ text: longText, annotation: 'label' }],
      hasNext: false,
    });

    render(
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        <ReviewTable
          workspaceId="workspace-1"
          nodeId="node-1"
          sourceColumns={['text', 'annotation']}
          sourceColor="#2563eb"
          sql={'SELECT * FROM "node-1"'}
          title="Annotation"
          requiredColumns={['text', 'annotation']}
          comparisonColumn="annotation"
          rowCount={1}
        />
      </QueryClientProvider>,
    );

    await user.click(await screen.findByRole('button', { name: /^View row/ }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText(/long text end$/)).toBeInTheDocument();
    expect(within(dialog).getByText('label')).toBeInTheDocument();
  });

  it('renders Review rows in the shared analysis table frame', async () => {
    queryWorkspaceSqlTable.mockResolvedValue({
      columns: ['text', 'annotation'],
      schema: [stringColumn('text'), stringColumn('annotation')],
      rows: [{ text: 'Example', annotation: 'label' }],
      hasNext: false,
    });

    render(
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        <ReviewTable
          workspaceId="workspace-1"
          nodeId="node-1"
          sourceColumns={['text', 'annotation']}
          sourceColor="#2563eb"
          sql={'SELECT * FROM "node-1"'}
          title="Annotation"
          requiredColumns={['text', 'annotation']}
          comparisonColumn="annotation"
          rowCount={32}
        />
      </QueryClientProvider>,
    );

    expect(await screen.findByText('Example')).toBeInTheDocument();
    expect(screen.getByTestId('analysis-table-scroll-area')).toBeInTheDocument();
    const table = screen.getByRole('table');
    expect(table).toHaveClass('table-auto');
    expect(screen.getByRole('columnheader', { name: 'text' })).not.toHaveClass('w-px');
    expect(screen.getByRole('columnheader', { name: /annotation/ })).toHaveClass('w-px');
    expect(within(table).getAllByRole('rowgroup')[0]).toHaveClass(
      'sticky',
      'top-0',
      'z-10',
      'bg-surface',
    );
    expect(screen.getByLabelText('Rows per page')).toHaveTextContent('10');
    expect(screen.getByRole('link', { name: '2' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: '4' })).toBeInTheDocument();
  });

  it('loads the selected Review page through the shared numbered pagination', async () => {
    const user = userEvent.setup();
    queryWorkspaceSqlTable.mockImplementation(({ body }) =>
      Promise.resolve({
        columns: ['text', 'annotation'],
        schema: [stringColumn('text'), stringColumn('annotation')],
        rows: [{ text: `Page ${String(body.page)}`, annotation: 'label' }],
        hasNext: body.page < 4,
      }),
    );

    render(
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        <ReviewTable
          workspaceId="workspace-1"
          nodeId="node-1"
          sourceColumns={['text', 'annotation']}
          sourceColor="#2563eb"
          sql={'SELECT * FROM "node-1"'}
          title="Annotation"
          requiredColumns={['text', 'annotation']}
          comparisonColumn="annotation"
          rowCount={32}
        />
      </QueryClientProvider>,
    );

    expect(await screen.findByText('Page 1')).toBeInTheDocument();
    await user.click(screen.getByRole('link', { name: '2' }));

    expect(await screen.findByText('Page 2')).toBeInTheDocument();
    expect(queryWorkspaceSqlTable).toHaveBeenCalledWith(
      expect.objectContaining({
        body: expect.objectContaining({ page: 2, page_size: 10 }),
      }),
    );
  });

  it('shows only required columns until metadata is selected', async () => {
    const user = userEvent.setup();
    queryWorkspaceSqlTable.mockResolvedValue({
      columns: ['text', 'annotation', 'username'],
      schema: [stringColumn('text'), stringColumn('annotation'), stringColumn('username')],
      rows: [{ text: 'Example', annotation: 'label', username: 'alice' }],
      hasNext: false,
    });

    render(
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        <ReviewTable
          workspaceId="workspace-1"
          nodeId="node-1"
          sourceColumns={['text', 'annotation', 'username']}
          sourceColor="#2563eb"
          sql={'SELECT * FROM "node-1"'}
          title="Annotation"
          requiredColumns={['text', 'annotation']}
          comparisonColumn="annotation"
          rowCount={32}
        />
      </QueryClientProvider>,
    );

    expect(await screen.findByRole('columnheader', { name: 'text' })).toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: /annotation/ })).toBeInTheDocument();
    expect(screen.queryByRole('columnheader', { name: 'username' })).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Show metadata' }));
    await user.click(screen.getByRole('menuitemcheckbox', { name: 'username' }));
    await user.keyboard('{Escape}');

    expect(screen.getByRole('columnheader', { name: 'username' })).toBeInTheDocument();
    expect(screen.getByText('alice')).toBeInTheDocument();
  });

  it('always shows the selected correction and removes it only by selecting None', async () => {
    const user = userEvent.setup();
    queryWorkspaceSqlTable.mockResolvedValue({
      columns: [
        '__wordflow_annotation_source_row_index',
        'text',
        'annotation',
        'correction',
        'username',
      ],
      schema: [
        integerColumn('__wordflow_annotation_source_row_index'),
        stringColumn('text'),
        stringColumn('annotation'),
        stringColumn('correction'),
        stringColumn('username'),
      ],
      rows: [
        {
          __wordflow_annotation_source_row_index: 0,
          text: 'Example',
          annotation: 'label',
          correction: 'corrected',
          username: 'alice',
        },
      ],
      hasNext: false,
    });

    render(
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        <ReviewTable
          workspaceId="workspace-1"
          nodeId="node-1"
          sourceColumns={['text', 'annotation', 'correction', 'username']}
          sourceColor="#2563eb"
          sql={'SELECT * FROM "node-1"'}
          title="Annotation"
          requiredColumns={['text', 'annotation', 'correction']}
          correctionColumn="correction"
          comparisonColumn="annotation"
          rowCount={32}
        />
      </QueryClientProvider>,
    );

    expect(
      await screen.findByRole('columnheader', { name: 'Correction: correction' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Use as example' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Compare to' }));
    // Listed and greyed out, not left out (Chao, 16 Dec 2026).
    expect(screen.getByRole('menuitemcheckbox', { name: 'correction' })).toHaveAttribute(
      'aria-disabled',
      'true',
    );
    await user.keyboard('{Escape}');
    await user.click(screen.getByRole('combobox', { name: 'Correction for row 1' }));
    await user.click(screen.getByRole('option', { name: 'label' }));
    await waitFor(() => {
      expect(setCell).toHaveBeenCalledWith('node-1', 'correction', 0, 'label', [
        'label',
        'corrected',
        'covid',
        'job',
        'other',
      ]);
    });
    await user.click(screen.getByRole('combobox', { name: 'Correction column' }));
    await user.click(screen.getByRole('option', { name: 'None' }));

    expect(
      screen.queryByRole('columnheader', { name: 'Correction: correction' }),
    ).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Show metadata' }));
    expect(screen.queryByRole('menuitemcheckbox', { name: 'correction' })).not.toBeInTheDocument();
    await user.keyboard('{Escape}');
  });

  it('keeps an invalid correction visible and replaceable during Review', async () => {
    const user = userEvent.setup();
    queryWorkspaceSqlTable.mockResolvedValue({
      columns: ['__wordflow_annotation_source_row_index', 'text', 'annotation', 'correction'],
      schema: [
        integerColumn('__wordflow_annotation_source_row_index'),
        stringColumn('text'),
        stringColumn('annotation'),
        stringColumn('correction'),
      ],
      rows: [
        {
          __wordflow_annotation_source_row_index: 0,
          text: 'Example',
          annotation: 'label',
          correction: 'legacy',
        },
      ],
      hasNext: false,
    });

    render(
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        <ReviewTable
          workspaceId="workspace-1"
          nodeId="node-1"
          sourceColumns={['text', 'annotation', 'correction']}
          sourceColor="#2563eb"
          sql={'SELECT * FROM "node-1"'}
          title="Annotation"
          requiredColumns={['text', 'annotation', 'correction']}
          correctionColumn="correction"
          comparisonColumn="annotation"
          rowCount={1}
        />
      </QueryClientProvider>,
    );

    const trigger = await screen.findByRole('combobox', { name: 'Correction for row 1' });
    expect(trigger).toHaveTextContent('legacy');
    expect(trigger).toHaveClass('italic', 'text-description');
    await user.click(trigger);
    expect(screen.getByRole('option', { name: 'legacy' })).toHaveClass(
      'italic',
      'text-description',
    );
    await user.click(screen.getByRole('option', { name: 'corrected' }));
    await waitFor(() => {
      expect(setCell).toHaveBeenCalledWith('node-1', 'correction', 0, 'corrected', [
        'label',
        'corrected',
        'covid',
        'job',
        'other',
      ]);
    });
  });

  it('compares the full annotation column with multiple selected columns', async () => {
    const user = userEvent.setup();
    queryWorkspaceSqlTable.mockImplementation(({ body }) => {
      if (body.sql.includes('__wordflow_annotation_filtered_row_count')) {
        return Promise.resolve({
          columns: ['__wordflow_annotation_filtered_row_count'],
          rows: [{ __wordflow_annotation_filtered_row_count: 1 }],
          hasNext: false,
        });
      }
      if (body.sql.includes('COUNT(*)')) {
        const targetColumn = body.sql.includes('"reviewer_two"') ? 'reviewer_two' : 'reviewer_one';
        return Promise.resolve({
          columns: ['__reference', '__comparison', '__count'],
          rows:
            targetColumn === 'reviewer_one'
              ? body.page === 1
                ? [{ __reference: 'covid', __comparison: 'covid', __count: 8 }]
                : [
                    { __reference: 'covid', __comparison: 'job', __count: 2 },
                    { __reference: 'job', __comparison: 'job', __count: 5 },
                  ]
              : [{ __reference: 'job', __comparison: 'other', __count: 4 }],
          hasNext: targetColumn === 'reviewer_one' && body.page === 1,
          etag: 'revision-1',
        });
      }
      return Promise.resolve({
        columns: ['text', 'annotation', 'correction', 'reviewer_one', 'reviewer_two', 'record_id'],
        schema: [
          stringColumn('text'),
          stringColumn('annotation'),
          stringColumn('correction'),
          stringColumn('reviewer_one'),
          categoricalColumn('reviewer_two'),
          integerColumn('record_id'),
        ],
        rows: [
          {
            text: 'Example',
            annotation: 'covid',
            correction: 'job',
            reviewer_one: 'job',
            reviewer_two: 'other',
            record_id: 10,
          },
        ],
        hasNext: false,
        etag: 'revision-1',
      });
    });

    render(
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        <ReviewTable
          workspaceId="workspace-1"
          nodeId="node-1"
          sourceColumns={[
            'text',
            'annotation',
            'correction',
            'reviewer_one',
            'reviewer_two',
            'record_id',
          ]}
          sourceColor="#2563eb"
          sql={'SELECT * FROM "node-1"'}
          title="Annotation"
          requiredColumns={['text', 'annotation', 'correction']}
          comparisonColumn="annotation"
          rowCount={32}
        />
      </QueryClientProvider>,
    );

    await user.click(await screen.findByRole('button', { name: 'Compare to' }));
    expect(screen.queryByRole('menuitemcheckbox', { name: 'record_id' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('menuitemcheckbox', { name: 'reviewer_one' }));
    await user.click(screen.getByRole('menuitemcheckbox', { name: 'reviewer_two' }));
    await user.keyboard('{Escape}');

    expect(screen.getAllByLabelText('Comparison value hidden')).toHaveLength(2);
    expect(
      await screen.findByRole('button', {
        name: 'Cohen’s Kappa 0.727 for annotation versus reviewer_one',
      }),
    ).toBeVisible();
    expect(
      await screen.findByRole('button', {
        name: 'Cohen’s Kappa 0.000 for annotation versus reviewer_two',
      }),
    ).toBeVisible();
    await user.click(
      screen.getByRole('button', { name: 'Show comparison values for reviewer_one' }),
    );

    expect(
      screen.getByRole('button', {
        name: 'Cohen’s Kappa 0.727 for annotation versus reviewer_one',
      }),
    ).toBeVisible();
    expect(
      screen.queryByRole('heading', { name: /annotation vs reviewer/ }),
    ).not.toBeInTheDocument();
    const reviewTable = screen.getAllByRole('table')[0];
    const headers = within(reviewTable).getAllByRole('columnheader');
    expect(headers[0]).toHaveTextContent('View row'); // row viewer column (issue 92)
    expect(headers[1]).toHaveTextContent('text');
    expect(headers[2]).toHaveTextContent('annotation');
    expect(headers[3]).toHaveTextContent('correction');
    expect(within(headers[4]).getByText('reviewer_one')).toBeInTheDocument();
    expect(within(headers[5]).getByText('reviewer_two')).toBeInTheDocument();
    expect(
      within(headers[2]).getByRole('button', { name: 'Filter rows by annotation' }),
    ).toBeEnabled();
    expect(
      within(headers[4]).getByRole('button', { name: 'Filter rows by reviewer_one' }),
    ).toHaveAttribute('aria-pressed', 'false');
    expect(
      within(headers[5]).getByRole('button', { name: 'Filter rows by reviewer_two' }),
    ).toBeEnabled();
    await user.click(screen.getByRole('button', { name: 'Filter rows by reviewer_one' }));
    await user.click(screen.getByRole('menuitemcheckbox', { name: 'Differs from annotation' }));
    await user.keyboard('{Escape}');
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Filter rows by reviewer_one' })).toHaveAttribute(
        'aria-pressed',
        'true',
      );
    });
    const filteredReviewTable = screen.getAllByRole('table')[0];
    expect(
      within(filteredReviewTable).getByRole('row', {
        name: 'Example covid job job Comparison value hidden',
      }),
    ).toBeInTheDocument();
    const resultCells = within(
      within(filteredReviewTable).getByRole('row', {
        name: 'Example covid job job Comparison value hidden',
      }),
    ).getAllByRole('cell');
    // resultCells[0] holds the row viewer button (issue 92).
    expect(resultCells[2]).toHaveAttribute('style', expect.stringContaining('background-color'));
    expect(resultCells[4]).toHaveAttribute('style', expect.stringContaining('background-color'));
    expect(resultCells[5]).not.toHaveAttribute('style');
    expect(queryWorkspaceSqlTable).toHaveBeenCalledWith(
      expect.objectContaining({
        body: expect.objectContaining({ page: 1, page_size: 500 }),
      }),
    );
  });

  describe('AI explanation (issues 430, 585)', () => {
    const renderReview = (requiredColumns: string[] = ['text', 'annotation']) => {
      queryWorkspaceSqlTable.mockResolvedValue({
        columns: ['text', 'annotation', 'annotation___explanation', 'reviewer'],
        schema: [
          stringColumn('text'),
          categoricalColumn('annotation'),
          stringColumn('annotation___explanation'),
          stringColumn('reviewer'),
        ],
        rows: [
          {
            text: 'Example',
            annotation: 'covid',
            annotation___explanation: 'Fits covid and job; the vaccine decided.',
            reviewer: 'job',
          },
        ],
        hasNext: false,
      });
      render(
        <QueryClientProvider
          client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
        >
          <ReviewTable
            workspaceId="workspace-1"
            nodeId="node-1"
            sourceColumns={['text', 'annotation', 'annotation___explanation', 'reviewer']}
            sourceColor="#2563eb"
            sql={'SELECT * FROM "node-1"'}
            title="Annotation"
            requiredColumns={requiredColumns}
            comparisonColumn="annotation"
            rowCount={1}
          />
        </QueryClientProvider>,
      );
    };

    it('marks a text that has an explanation with an info icon, not a column', async () => {
      renderReview();

      expect(
        await screen.findByRole('button', {
          name: 'AI explanation: Fits covid and job; the vaccine decided.',
        }),
      ).toBeInTheDocument();
      expect(
        screen.queryByRole('columnheader', { name: /___explanation/ }),
      ).not.toBeInTheDocument();
      expect(screen.queryByTestId('ai-explanation')).not.toBeInTheDocument();
    });

    it('shows every explanation under its text from the header button', async () => {
      const user = userEvent.setup();
      renderReview();

      await user.click(await screen.findByRole('button', { name: 'Show AI explanations' }));

      const shown = screen.getByTestId('ai-explanation');
      expect(shown).toHaveTextContent('Fits covid and job; the vaccine decided.');
      // Under its own text, in the same cell.
      expect(
        within(screen.getByRole('cell', { name: /Example/ })).getByTestId('ai-explanation'),
      ).toBe(shown);
      expect(screen.getByRole('button', { name: 'Hide AI explanations' })).toHaveAttribute(
        'aria-pressed',
        'true',
      );
    });

    it('offers the explanations column neither as a code column nor as metadata', async () => {
      const user = userEvent.setup();
      renderReview();

      await user.click(await screen.findByRole('button', { name: 'Compare to' }));
      expect(screen.getByRole('menuitemcheckbox', { name: 'reviewer' })).toBeInTheDocument();
      expect(
        screen.queryByRole('menuitemcheckbox', { name: 'annotation___explanation' }),
      ).not.toBeInTheDocument();
      await user.keyboard('{Escape}');
      // Each text already carries its own explanation.
      await user.click(screen.getByRole('button', { name: 'Show metadata' }));
      expect(screen.getByRole('menuitemcheckbox', { name: 'reviewer' })).toBeInTheDocument();
      expect(
        screen.queryByRole('menuitemcheckbox', { name: 'annotation___explanation' }),
      ).not.toBeInTheDocument();
    });
  });
});
