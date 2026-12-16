import { useState } from 'react';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Field, Utf8 } from 'apache-arrow';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  applyReferenceComparisonEdit,
  type ConfusionCount,
  calculateCohensKappa,
  calculateKrippendorffsAlpha,
  calculatePercentAgreement,
} from '@/features/views/annotation/columnComparisonModel';
import {
  ColumnComparisonHeader,
  ColumnComparisonSelector,
} from '@/features/views/annotation/components/ColumnComparison';

const rows: ConfusionCount[] = [
  { reference: 'covid', comparison: 'covid', count: 3 },
  { reference: 'covid', comparison: 'job', count: 1 },
  { reference: 'job', comparison: 'covid', count: 1 },
  { reference: 'job', comparison: 'job', count: 3 },
];

describe('ColumnComparison', () => {
  it('calculates chance-corrected intercoder agreement from matrix counts', () => {
    expect(calculatePercentAgreement(rows)).toBe(0.75);
    expect(calculateCohensKappa(rows)).toBe(0.5);
    expect(calculateKrippendorffsAlpha(rows)).toBe(0.53125);
    expect(
      calculateCohensKappa([
        { reference: 'covid', comparison: 'covid', count: 2 },
        { reference: 'job', comparison: 'job', count: 2 },
      ]),
    ).toBe(1);
    expect(
      calculateCohensKappa([{ reference: 'covid', comparison: 'covid', count: 4 }]),
    ).toBeNull();
  });

  it('updates aggregate pairs for one persisted reference edit', () => {
    expect(
      applyReferenceComparisonEdit(rows, {
        previousReference: 'covid',
        nextReference: 'job',
        comparison: 'covid',
      }),
    ).toEqual([
      { reference: 'covid', comparison: 'covid', count: 2 },
      { reference: 'covid', comparison: 'job', count: 1 },
      { reference: 'job', comparison: 'covid', count: 2 },
      { reference: 'job', comparison: 'job', count: 3 },
    ]);
    expect(
      applyReferenceComparisonEdit([{ reference: '', comparison: 'covid', count: 1 }], {
        previousReference: '',
        nextReference: null,
        comparison: 'covid',
      }),
    ).toEqual([]);
    expect(
      applyReferenceComparisonEdit(rows, {
        previousReference: 'covid',
        nextReference: 'job',
        comparison: null,
      }),
    ).toBe(rows);
  });

  it('names the method and shades the matrix by scale distance on an ordered scale', async () => {
    const user = userEvent.setup();
    const scaleRows = [
      { reference: 'Low', comparison: 'Low', count: 4 },
      { reference: 'Low', comparison: 'Medium', count: 1 },
      { reference: 'Low', comparison: 'High', count: 1 },
      { reference: 'High', comparison: 'Not applicable', count: 1 },
    ];
    render(
      <ColumnComparisonHeader
        metric="cohens_kappa"
        referenceColumn="annotation"
        comparisonColumn="review"
        rows={scaleRows}
        isLoading={false}
        isError={false}
        revealed
        onRevealedChange={vi.fn()}
        scale={{ levels: ['Low', 'Medium', 'High'], outside: ['Not applicable'] }}
      />,
    );

    const score = screen.getByRole('button', { name: /Cohen’s Kappa \(weighted\)/ });
    expect(score).toHaveTextContent(/^κw /);
    await user.hover(score);

    const [method] = await screen.findAllByTestId('reliability-method');
    expect(method).toHaveTextContent(
      'Weighted Cohen’s Kappa on an ordered scale: a near miss counts as partial agreement',
    );
    expect(screen.getAllByTestId('reliability-shading-key')[0]).toBeVisible();
    const [matrix] = screen.getAllByRole('table', {
      name: 'annotation versus review confusion matrix',
    });
    if (!matrix) throw new Error('Expected a confusion matrix.');
    // Levels in scale order, then the code outside the scale.
    expect(
      within(matrix)
        .getAllByRole('columnheader')
        .map((cell) => cell.textContent),
    ).toEqual(['Row label', 'Low', 'Medium', 'High', 'Not applicable']);
    const lowRow = within(matrix).getByRole('row', { name: /^Low/ });
    const [same, near, far, outside] = within(lowRow).getAllByRole('cell');
    const shade = (cell: HTMLElement | undefined) => cell?.getAttribute('style') ?? '';
    expect(shade(same)).toContain('--color-chart-3');
    expect(shade(near)).toContain('36%');
    expect(shade(far)).toContain('60%');
    expect(shade(outside)).toContain('60%');
  });

  it('says a categorical score counts only exact matches, with agreement in green', async () => {
    const user = userEvent.setup();
    render(
      <ColumnComparisonHeader
        metric="krippendorffs_alpha"
        referenceColumn="annotation"
        comparisonColumn="review"
        rows={rows}
        isLoading={false}
        isError={false}
        revealed
        onRevealedChange={vi.fn()}
      />,
    );
    await user.hover(screen.getByRole('button', { name: /Krippendorff’s Alpha/ }));
    const [method] = await screen.findAllByTestId('reliability-method');
    expect(method).toHaveTextContent(
      'Krippendorff’s Alpha on categories: only exact matches agree.',
    );
    // Agreement is green; disagreements stay plain, with no scale to measure them on.
    const [key] = screen.getAllByTestId('reliability-shading-key');
    expect(key).toHaveTextContent('Green: both columns agree.');
    expect(key).not.toHaveTextContent('Orange');
    const [matrix] = screen.getAllByRole('table', {
      name: 'annotation versus review confusion matrix',
    });
    if (!matrix) throw new Error('Expected a confusion matrix.');
    const shaded = (token: string) =>
      within(matrix)
        .getAllByRole('cell')
        .filter((cell) => cell.getAttribute('style')?.includes(token));
    expect(shaded('--color-chart-3')).toHaveLength(2);
    expect(shaded('--color-chart-4')).toHaveLength(0);
  });

  it('stacks Cohen’s Kappa above the column name and shows plain matrix counts on hover', async () => {
    const user = userEvent.setup();
    render(
      <ColumnComparisonHeader
        label="review"
        metric="cohens_kappa"
        referenceColumn="annotation"
        comparisonColumn="review"
        rows={rows}
        isLoading={false}
        isError={false}
        revealed
        onRevealedChange={vi.fn()}
      />,
    );

    const score = screen.getByRole('button', {
      name: 'Cohen’s Kappa 0.500 for annotation versus review',
    });
    expect(screen.getByText('review')).toBeVisible();
    expect(score).toBeVisible();
    expect(score).toHaveClass('h-7', 'px-2.5', 'text-body');
    expect(score.compareDocumentPosition(screen.getByText('review'))).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );
    expect(screen.queryByRole('table')).not.toBeInTheDocument();

    await user.hover(score);

    const [matrix] = await screen.findAllByRole('table', {
      name: 'annotation versus review confusion matrix',
    });
    expect(matrix).toBeDefined();
    if (!matrix) throw new Error('Expected a confusion matrix in the reliability tooltip.');
    const [columnAxis] = screen.getAllByLabelText('review column axis');
    const [rowAxis] = screen.getAllByLabelText('annotation row axis');
    expect(columnAxis).toBeVisible();
    expect(columnAxis).toHaveTextContent('review');
    expect(rowAxis).toBeVisible();
    if (!rowAxis) throw new Error('Expected an annotation row axis.');
    expect(rowAxis).toHaveTextContent('annotation');
    expect(within(rowAxis).getByText('annotation')).toHaveClass(
      'rotate-180',
      '[writing-mode:vertical-rl]',
    );
    expect(screen.queryByText('annotation ↓ / review →')).not.toBeInTheDocument();
    const matrixRows = within(matrix).getAllByRole('row');

    expect(within(matrix).getByRole('columnheader', { name: 'covid' })).toHaveClass(
      'text-widget-foreground/80',
    );
    expect(within(matrix).getByRole('rowheader', { name: 'job' })).toHaveClass(
      'text-widget-foreground/80',
    );
    expect(
      within(matrixRows[1])
        .getAllByRole('cell')
        .map((cell) => cell.textContent),
    ).toEqual(['3', '1']);
    expect(
      within(matrixRows[2])
        .getAllByRole('cell')
        .map((cell) => cell.textContent),
    ).toEqual(['1', '3']);
    expect(screen.queryByRole('img')).not.toBeInTheDocument();
  });

  it('formats the selected reliability metric with its conventional sign', () => {
    const { rerender } = render(
      <ColumnComparisonHeader
        metric="percent_agreement"
        referenceColumn="annotation"
        comparisonColumn="review"
        rows={rows}
        isLoading={false}
        isError={false}
        revealed
        onRevealedChange={vi.fn()}
      />,
    );

    expect(
      screen.getByRole('button', {
        name: 'Percent Agreement 75.0% for annotation versus review',
      }),
    ).toHaveTextContent('75.0%');

    rerender(
      <ColumnComparisonHeader
        metric="krippendorffs_alpha"
        referenceColumn="annotation"
        comparisonColumn="review"
        rows={rows}
        isLoading={false}
        isError={false}
        revealed
        onRevealedChange={vi.fn()}
      />,
    );

    expect(
      screen.getByRole('button', {
        name: 'Krippendorff’s Alpha 0.531 for annotation versus review',
      }),
    ).toHaveTextContent('α 0.531');
  });

  it('opens the row-filter menu from the header and reports its active state', async () => {
    const user = userEvent.setup();
    const onFilterChange = vi.fn();
    const { rerender } = render(
      <ColumnComparisonHeader
        metric="cohens_kappa"
        referenceColumn="annotation"
        comparisonColumn="review"
        rows={rows}
        isLoading={false}
        isError={false}
        revealed
        onRevealedChange={vi.fn()}
        filter={{ differs: false, existence: 'off' }}
        onFilterChange={onFilterChange}
      />,
    );

    const toggle = screen.getByRole('button', { name: 'Filter rows by review' });
    expect(toggle).toHaveAttribute('aria-pressed', 'false');
    expect(toggle.textContent).toBe('');
    await user.click(toggle);
    await user.click(screen.getByRole('menuitemcheckbox', { name: 'Differs from annotation' }));
    expect(onFilterChange).toHaveBeenLastCalledWith({ differs: true, existence: 'off' });
    await user.click(screen.getByRole('menuitemradio', { name: 'Has value' }));
    expect(onFilterChange).toHaveBeenLastCalledWith({ differs: false, existence: 'present' });
    await user.keyboard('{Escape}');

    rerender(
      <ColumnComparisonHeader
        metric="cohens_kappa"
        referenceColumn="annotation"
        comparisonColumn="review"
        rows={rows}
        isLoading={false}
        isError={false}
        revealed
        onRevealedChange={vi.fn()}
        filter={{ differs: true, existence: 'present' }}
        onFilterChange={onFilterChange}
      />,
    );
    expect(screen.getByRole('button', { name: 'Filter rows by review' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
  });

  it('keeps reliability and filtering available while the comparison is masked', async () => {
    const user = userEvent.setup();
    const onRevealedChange = vi.fn();
    render(
      <ColumnComparisonHeader
        metric="cohens_kappa"
        referenceColumn="annotation"
        comparisonColumn="review"
        rows={rows}
        isLoading={false}
        isError={false}
        revealed={false}
        onRevealedChange={onRevealedChange}
        filter={{ differs: false, existence: 'off' }}
        onFilterChange={vi.fn()}
      />,
    );

    expect(
      screen.getByRole('button', { name: 'Cohen’s Kappa 0.500 for annotation versus review' }),
    ).toBeVisible();
    expect(screen.getByRole('button', { name: 'Filter rows by review' })).toBeEnabled();
    await user.click(screen.getByRole('button', { name: 'Show comparison values for review' }));
    expect(onRevealedChange).toHaveBeenCalledWith(true);
  });

  it('offers all reliability metrics above the comparison checklist', async () => {
    const user = userEvent.setup();
    const onMetricChange = vi.fn();
    render(
      <ColumnComparisonSelector
        availableColumns={['review']}
        selectedColumns={[]}
        onSelectedColumnsChange={vi.fn()}
        metric="cohens_kappa"
        onMetricChange={onMetricChange}
      />,
    );

    await user.click(screen.getByRole('button', { name: 'Compare to' }));

    const reliabilityOptions = screen.getAllByRole('menuitemradio');
    expect(reliabilityOptions.map((option) => option.textContent)).toEqual([
      'Percent Agreement',
      'Cohen’s Kappa',
      'Krippendorff’s Alpha',
    ]);
    expect(screen.getByRole('menuitemcheckbox', { name: 'review' })).toBeInTheDocument();

    await user.click(screen.getByRole('menuitemradio', { name: 'Krippendorff’s Alpha' }));
    expect(onMetricChange).toHaveBeenCalledWith('krippendorffs_alpha');
  });

  it('disables opposite-role columns and skips them when selecting all', async () => {
    const user = userEvent.setup();
    const onSelectedColumnsChange = vi.fn();
    render(
      <ColumnComparisonSelector
        availableColumns={['review', 'username']}
        selectedColumns={[]}
        onSelectedColumnsChange={onSelectedColumnsChange}
        metric="cohens_kappa"
        onMetricChange={vi.fn()}
        disabledColumns={['username']}
      />,
    );

    await user.click(screen.getByRole('button', { name: 'Compare to' }));
    expect(screen.getByRole('menuitemcheckbox', { name: 'username' })).toHaveAttribute(
      'aria-disabled',
      'true',
    );
    await user.click(screen.getByRole('menuitemcheckbox', { name: 'Select all' }));
    expect(onSelectedColumnsChange).toHaveBeenCalledWith(['review']);
  });

  it('lists the correction column greyed out, and never selects it', async () => {
    const user = userEvent.setup();
    const onSelectedColumnsChange = vi.fn();
    render(
      <ColumnComparisonSelector
        availableColumns={['review', 'checked']}
        // A stale selection of the correction column is not counted.
        selectedColumns={['checked']}
        onSelectedColumnsChange={onSelectedColumnsChange}
        metric="cohens_kappa"
        onMetricChange={vi.fn()}
        correctionColumn="checked"
      />,
    );

    await user.click(screen.getByRole('button', { name: 'Compare to' }));
    expect(screen.getByRole('button', { name: 'Compare to', hidden: true })).toHaveTextContent(
      'Compare to (0)',
    );
    const row = screen.getByRole('menuitemcheckbox', { name: 'checked' });
    expect(row).toHaveAttribute('aria-disabled', 'true');
    expect(row).toHaveAttribute('aria-checked', 'false');
    await user.click(screen.getByRole('menuitemcheckbox', { name: 'Select all' }));
    expect(onSelectedColumnsChange).toHaveBeenCalledWith(['review']);
  });

  it('explains Compare to on hover, and says why it waits without columns', async () => {
    const user = userEvent.setup();
    const { rerender } = render(
      <ColumnComparisonSelector
        availableColumns={['review']}
        selectedColumns={[]}
        onSelectedColumnsChange={vi.fn()}
        metric="cohens_kappa"
        onMetricChange={vi.fn()}
      />,
    );
    await user.hover(screen.getByRole('button', { name: 'Compare to' }));
    expect(
      (await screen.findAllByText(/Compare this column with other coders or models/))[0],
    ).toBeInTheDocument();

    rerender(
      <ColumnComparisonSelector
        availableColumns={[]}
        selectedColumns={[]}
        onSelectedColumnsChange={vi.fn()}
        metric="cohens_kappa"
        onMetricChange={vi.fn()}
      />,
    );
    // The disabled button's wrapper takes focus and shows why it waits.
    await user.tab();
    expect(
      (await screen.findAllByText('There are no other columns to compare with.'))[0],
    ).toBeInTheDocument();
  });
  describe('says which columns do not match the codebook (issue 498)', () => {
    const renderHeader = (
      rows: ConfusionCount[],
      codebookFit: Parameters<typeof ColumnComparisonHeader>[0]['codebookFit'],
    ) =>
      render(
        <ColumnComparisonHeader
          metric="cohens_kappa"
          referenceColumn="job.gemini25"
          comparisonColumn="Job_AI"
          rows={rows}
          isLoading={false}
          isError={false}
          revealed={false}
          onRevealedChange={vi.fn()}
          codebookFit={codebookFit}
        />,
      );
    const openTooltip = async () => {
      const user = userEvent.setup();
      await user.hover(screen.getByRole('button', { name: /Cohen’s Kappa/ }));
      await screen.findAllByTestId('reliability-method');
    };

    it('names a comparison column with no codes instead of blaming empty rows', async () => {
      renderHeader([], {
        reference: { filled: 30, notCodes: 0, examples: [] },
        comparison: { filled: 30, notCodes: 30, examples: ['Other'] },
      });
      expect(screen.getByText('No codes from this codebook')).toBeInTheDocument();
      await openTooltip();

      expect(screen.getAllByTestId('codebook-fit-note')[0]).toHaveTextContent(
        'None of the values in Job_AI are codes in the selected codebook (for example “Other”), so Job_AI is left out of this score. Check the codebook.',
      );
      expect(screen.queryByText('No rows contain values in both columns.')).not.toBeInTheDocument();
    });

    it('says an annotation column with no codes affects every score', async () => {
      renderHeader([], {
        reference: { filled: 30, notCodes: 30, examples: ['Promise'] },
        comparison: { filled: 30, notCodes: 0, examples: [] },
      });
      await openTooltip();

      expect(screen.getAllByTestId('codebook-fit-note')[0]).toHaveTextContent(
        'so job.gemini25 is left out of every score, since all of them compare against it.',
      );
    });

    it('keeps the empty-rows wording when a column is just empty', async () => {
      renderHeader([], {
        reference: { filled: 30, notCodes: 0, examples: [] },
        comparison: { filled: 0, notCodes: 0, examples: [] },
      });
      await openTooltip();

      expect(screen.queryByTestId('codebook-fit-note')).not.toBeInTheDocument();
      expect(
        (await screen.findAllByText('No rows contain values in both columns.'))[0],
      ).toBeInTheDocument();
    });

    it('shows the score and how many values were left out when some are not codes', async () => {
      renderHeader(rows, {
        reference: { filled: 30, notCodes: 0, examples: [] },
        comparison: { filled: 30, notCodes: 12, examples: ['Other'] },
      });
      expect(screen.getByRole('button', { name: /Cohen’s Kappa/ })).toHaveTextContent('κ 0.500');
      await openTooltip();

      expect(screen.getAllByTestId('codebook-fit-note')[0]).toHaveTextContent(
        '12 values in Job_AI are not codes in the selected codebook and were left out.',
      );
      expect(screen.queryByText('No codes from this codebook')).not.toBeInTheDocument();
    });
  });

  it('shows each Compare to column behind its type symbol when the types are known', async () => {
    const user = userEvent.setup();
    render(
      <ColumnComparisonSelector
        availableColumns={['review', 'label']}
        columnFields={new Map([['review', new Field('review', new Utf8())]])}
        selectedColumns={[]}
        onSelectedColumnsChange={vi.fn()}
        metric="cohens_kappa"
        onMetricChange={vi.fn()}
      />,
    );

    await user.click(screen.getByRole('button', { name: 'Compare to' }));

    const review = screen.getByRole('menuitemcheckbox', { name: 'review' });
    expect(within(review).getByTitle('text')).toHaveTextContent('Aa');
    expect(screen.getByRole('menuitemcheckbox', { name: 'label' })).toHaveTextContent(/^label$/);
  });

  describe('opens on the first ticked column', () => {
    const columns = Array.from({ length: 40 }, (_, index) => `column_${String(index)}`);
    const renderMenu = (selectedColumns: string[], onSelectedColumnsChange = vi.fn()) =>
      render(
        <ColumnComparisonSelector
          availableColumns={columns}
          selectedColumns={selectedColumns}
          onSelectedColumnsChange={onSelectedColumnsChange}
          metric="cohens_kappa"
          onMetricChange={vi.fn()}
        />,
      );
    /** jsdom has no layout: every row is 20px tall, in the order of the columns. */
    const layOutRows = () => {
      vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(20);
      vi.spyOn(HTMLElement.prototype, 'offsetTop', 'get').mockImplementation(function offsetTop(
        this: HTMLElement,
      ) {
        return columns.indexOf(this.textContent) * 20;
      });
    };

    afterEach(() => {
      vi.restoreAllMocks();
    });

    it('scrolls the columns to the first of several ticked ones, two rows above it', async () => {
      layOutRows();
      const user = userEvent.setup();
      renderMenu(['column_35', 'column_22', 'column_30']);

      await user.click(screen.getByRole('button', { name: 'Compare to' }));

      // Row 22 starts at 440px; two rows of 20px show above it.
      expect(screen.getByRole('group', { name: 'Columns' }).scrollTop).toBe(400);
    });

    it('keeps the statistic and Select all outside the scrolling list', async () => {
      const user = userEvent.setup();
      renderMenu(['column_22']);

      await user.click(screen.getByRole('button', { name: 'Compare to' }));

      const list = screen.getByRole('group', { name: 'Columns' });
      expect(within(list).getAllByRole('menuitemcheckbox')).toHaveLength(40);
      expect(within(list).queryByRole('menuitemradio')).not.toBeInTheDocument();
      expect(list).not.toContainElement(
        screen.getByRole('menuitemcheckbox', { name: 'Select all' }),
      );
    });

    it('stays at the top when nothing is ticked, and does not move when a column is ticked', async () => {
      layOutRows();
      const user = userEvent.setup();
      const onSelectedColumnsChange = vi.fn();
      const { rerender } = renderMenu([], onSelectedColumnsChange);

      await user.click(screen.getByRole('button', { name: 'Compare to' }));
      const list = screen.getByRole('group', { name: 'Columns' });
      expect(list.scrollTop).toBe(0);

      list.scrollTop = 600;
      await user.click(screen.getByRole('menuitemcheckbox', { name: 'column_33' }));
      expect(onSelectedColumnsChange).toHaveBeenCalledWith(['column_33']);
      rerender(
        <ColumnComparisonSelector
          availableColumns={columns}
          selectedColumns={['column_33']}
          onSelectedColumnsChange={onSelectedColumnsChange}
          metric="cohens_kappa"
          onMetricChange={vi.fn()}
        />,
      );
      expect(screen.getByRole('group', { name: 'Columns' }).scrollTop).toBe(600);
    });
  });

  describe('name filter (issue 582)', () => {
    const columns = Array.from({ length: 40 }, (_, index) => `column_${String(index)}`);
    /** jsdom has no layout: the list has room for 560px and each row is 28px, so 20 rows fit. */
    const layOutList = () => {
      vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(560);
      vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockImplementation(
        function scrollHeight(this: HTMLElement) {
          // eslint-disable-next-line testing-library/no-node-access -- a stand-in for layout: the list is as tall as its rows
          return this.querySelectorAll('[role="menuitemcheckbox"]').length * 28;
        },
      );
    };
    const Menu = ({
      names,
      initial = [],
      correctionColumn = null,
    }: {
      names: string[];
      initial?: string[];
      correctionColumn?: string | null;
    }) => {
      const [selected, setSelected] = useState(initial);
      return (
        <>
          <ColumnComparisonSelector
            availableColumns={names}
            selectedColumns={selected}
            onSelectedColumnsChange={setSelected}
            metric="cohens_kappa"
            onMetricChange={vi.fn()}
            correctionColumn={correctionColumn}
          />
          <output>{selected.join(',')}</output>
        </>
      );
    };

    afterEach(() => {
      vi.restoreAllMocks();
    });

    it('has no filter box when every column fits', async () => {
      layOutList();
      const user = userEvent.setup();
      render(<Menu names={columns.slice(0, 20)} />);

      await user.click(screen.getByRole('button', { name: 'Compare to' }));

      expect(screen.getByRole('menuitemcheckbox', { name: 'column_0' })).toBeInTheDocument();
      expect(screen.queryByRole('searchbox', { name: 'Filter columns by name' })).toBeNull();
    });

    it('filters a list that scrolls, and Select all then covers what matches', async () => {
      layOutList();
      const user = userEvent.setup();
      render(<Menu names={columns} initial={['column_7']} correctionColumn="column_31" />);

      await user.click(screen.getByRole('button', { name: 'Compare to' }));
      const filter = screen.getByRole('searchbox', { name: 'Filter columns by name' });
      await user.type(filter, 'Column_3');

      const list = screen.getByRole('group', { name: 'Columns' });
      expect(
        within(list)
          .getAllByRole('menuitemcheckbox')
          .map((item) => item.textContent),
      ).toEqual([
        'column_3',
        ...Array.from({ length: 10 }, (_, index) => `column_3${String(index)}`),
      ]);
      // The statistic stays, and the box stays though the 11 rows left would fit.
      expect(screen.getAllByRole('menuitemradio')).toHaveLength(3);
      expect(filter).toBeInTheDocument();

      // The correction column is not ticked, and the hidden ticked column is kept.
      await user.click(screen.getByRole('menuitemcheckbox', { name: 'Select all matching' }));
      const ticked = screen.getByRole('status', { hidden: true }).textContent.split(',');
      expect(ticked).toHaveLength(11);
      expect(ticked).toContain('column_7');
      expect(ticked).not.toContain('column_31');

      await user.click(screen.getByRole('menuitemcheckbox', { name: 'Select all matching' }));
      expect(screen.getByRole('status', { hidden: true })).toHaveTextContent(/^column_7$/);
    });

    it('takes its place between the statistic and Select all for the arrow keys', async () => {
      layOutList();
      const user = userEvent.setup();
      render(<Menu names={columns} />);

      await user.click(screen.getByRole('button', { name: 'Compare to' }));
      const box = screen.getByRole('searchbox', { name: 'Filter columns by name' });
      const selectAll = screen.getByRole('menuitemcheckbox', { name: 'Select all' });
      const lastStatistic = screen.getAllByRole('menuitemradio')[2];

      await user.click(box);
      await user.keyboard('{ArrowDown}');
      expect(selectAll).toHaveFocus();
      await user.keyboard('{ArrowUp}');
      expect(box).toHaveFocus();
      await user.keyboard('{ArrowUp}');
      expect(lastStatistic).toHaveFocus();
      await user.keyboard('{ArrowDown}');
      expect(box).toHaveFocus();
      // Letters typed in the box filter the list; they do not jump to a row.
      await user.keyboard('column_39');
      expect(box).toHaveFocus();
      expect(box).toHaveValue('column_39');
    });

    it('starts with an empty filter each time the menu opens', async () => {
      layOutList();
      const user = userEvent.setup();
      render(<Menu names={columns} />);

      await user.click(screen.getByRole('button', { name: 'Compare to' }));
      await user.type(
        screen.getByRole('searchbox', { name: 'Filter columns by name' }),
        'column_39',
      );
      expect(
        within(screen.getByRole('group', { name: 'Columns' })).getAllByRole('menuitemcheckbox'),
      ).toHaveLength(1);
      await user.keyboard('{Escape}');
      await user.click(screen.getByRole('button', { name: 'Compare to' }));

      expect(screen.getByRole('searchbox', { name: 'Filter columns by name' })).toHaveValue('');
      expect(
        within(screen.getByRole('group', { name: 'Columns' })).getAllByRole('menuitemcheckbox'),
      ).toHaveLength(40);
    });
  });
});
