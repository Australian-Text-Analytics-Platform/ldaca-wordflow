/* eslint-disable testing-library/no-container, testing-library/no-node-access -- Radix exposes the imperative viewport only as an internal DOM slot. */
import { useState } from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {
  Dictionary,
  Field,
  FixedSizeList,
  Float64,
  Int64,
  LargeList,
  Struct,
  TimestampMicrosecond,
  Uint32,
  Utf8,
  Utf8View,
} from 'apache-arrow';
import { describe, expect, it, vi } from 'vitest';

import { TOPIC_COVERAGE_EXTENSION } from '@/lib/arrow/semanticTypes';
import { WorkspaceTable } from '../WorkspaceTable';

const topicCoverageField = (name: string) =>
  new Field(
    name,
    new FixedSizeList(
      2,
      new Field(
        'item',
        new Struct([new Field('topic_id', new Int64()), new Field('coverage', new Float64())]),
      ),
    ),
    true,
    new Map([['ARROW:extension:name', TOPIC_COVERAGE_EXTENSION]]),
  );

describe('WorkspaceTable', () => {
  it('names list columns in plain words, not a frontend alias', () => {
    render(
      <WorkspaceTable
        columns={['representative_words']}
        columnFields={{
          representative_words: new Field(
            'representative_words',
            new LargeList(new Field('item', new Utf8View())),
          ),
        }}
        data={[{ representative_words: ['alpha', 'beta'] }]}
      />,
    );

    expect(
      screen.getByRole('button', { name: 'Change data type for column representative_words' }),
    ).toHaveAttribute('aria-description', 'List of text');
    expect(screen.queryByText('string-list')).not.toBeInTheDocument();
  });

  it('shows canonical type labels once in the data type menu', async () => {
    const user = userEvent.setup();

    render(
      <WorkspaceTable
        columns={['text', 'category', 'count', 'score', 'created_at']}
        columnFields={{
          text: new Field('text', new Utf8View()),
          category: new Field('category', new Dictionary(new Utf8View(), new Uint32())),
          count: new Field('count', new Int64()),
          score: new Field('score', new Float64()),
          created_at: new Field('created_at', new TimestampMicrosecond('UTC')),
        }}
        data={[
          {
            text: 'alpha',
            category: 'group-a',
            count: 1,
            score: 0.5,
            created_at: '2026-08-26T00:00:00.000Z',
          },
        ]}
        onCast={vi.fn()}
      />,
    );

    expect(
      screen.getByRole('button', { name: 'Change data type for column text' }),
    ).toHaveAttribute('aria-description', 'Text');
    expect(
      screen.getByRole('button', { name: 'Change data type for column category' }),
    ).toHaveAttribute('aria-description', 'Category');
    expect(
      screen.getByRole('button', { name: 'Change data type for column count' }),
    ).toHaveAttribute('aria-description', 'Whole number');
    // Issue 206: the button shows a short symbol; the full name is in its tooltip and menu.
    expect(
      screen.getByRole('button', { name: 'Change data type for column count' }),
    ).toHaveTextContent(/^123$/);
    expect(
      screen.getByRole('button', { name: 'Change data type for column text' }),
    ).toHaveTextContent(/^Aa$/);
    expect(
      screen.getByRole('button', { name: 'Change data type for column score' }),
    ).toHaveAttribute('aria-description', 'Decimal');
    expect(
      screen.getByRole('button', { name: 'Change data type for column created_at' }),
    ).toHaveAttribute('aria-description', 'Date and time');

    await user.click(screen.getByRole('button', { name: 'Change data type for column category' }));

    expect(
      within(screen.getByRole('menu')).getAllByRole('menuitemradio', { name: 'Category' }),
    ).toHaveLength(1);
  });

  it('shows the document column in the detail panel and excludes it from metadata', async () => {
    const user = userEvent.setup();

    render(
      <WorkspaceTable
        columns={['document', 'speaker', 'year']}
        columnFields={{
          document: new Field('document', new Utf8()),
          speaker: new Field('speaker', new Utf8()),
          year: new Field('year', new Int64()),
        }}
        data={[
          {
            document: 'This is the full document body.',
            speaker: 'Ada',
            year: 2024,
          },
        ]}
        documentColumn="document"
      />,
    );

    await user.click(screen.getByText('This is the full document body.'));

    const dialog = await screen.findByRole('dialog');
    const detailPanel = within(dialog);

    expect(detailPanel.getByText('Row Details')).toBeInTheDocument();
    expect(detailPanel.getByText('Document: document')).toBeInTheDocument();
    expect(detailPanel.getByText('This is the full document body.')).toBeInTheDocument();

    const metadata = within(detailPanel.getByRole('table'));

    expect(metadata.getByText('speaker')).toBeInTheDocument();
    expect(metadata.getByText('Ada')).toBeInTheDocument();
    expect(metadata.queryByText(/^document$/)).not.toBeInTheDocument();
  });

  it('keeps row details open while moving across known-total pages', async () => {
    const user = userEvent.setup();

    function Harness() {
      const [page, setPage] = useState(1);
      return (
        <WorkspaceTable
          columns={['document']}
          columnFields={{ document: new Field('document', new Utf8()) }}
          data={[{ document: page === 1 ? 'Project row one.' : 'Project row two.' }]}
          documentColumn="document"
          pagination={{ page, page_size: 1 }}
          rowCount={2}
          onPageChange={setPage}
        />
      );
    }

    render(<Harness />);
    await user.click(screen.getByText('Project row one.'));
    await user.click(screen.getByRole('button', { name: 'Next row' }));

    const dialog = await screen.findByRole('dialog');
    await waitFor(() => {
      expect(within(dialog).getByText('Project row two.')).toBeInTheDocument();
    });
    expect(within(dialog).getByRole('button', { name: 'Previous row' })).toBeEnabled();
  });

  it('offers topic coverage only the column tools that can use it (issue 200)', async () => {
    const user = userEvent.setup();
    const onSortingChange = vi.fn();
    const onOpenTool = vi.fn();

    render(
      <WorkspaceTable
        columns={['text', 'TOPIC_coverage']}
        columnFields={{
          text: new Field('text', new Utf8()),
          TOPIC_coverage: topicCoverageField('TOPIC_coverage'),
        }}
        data={[{ text: 'row', TOPIC_coverage: null }]}
        onCast={vi.fn()}
        onSortingChange={onSortingChange}
        onOpenTool={onOpenTool}
      />,
    );

    expect(screen.getByRole('button', { name: 'Sort by TOPIC_coverage' })).toBeDisabled();
    expect(
      screen.getByRole('button', { name: 'Change data type for column TOPIC_coverage' }),
    ).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Sort by text' })).toBeEnabled();

    await user.click(screen.getByRole('button', { name: 'Column settings for TOPIC_coverage' }));
    const menu = await screen.findByRole('menu');
    expect(within(menu).getByRole('menuitem', { name: 'Copy column…' })).toBeInTheDocument();
    expect(within(menu).queryByRole('menuitem', { name: 'Find & replace…' })).toBeNull();
    expect(within(menu).queryByRole('menuitem', { name: 'Clean text…' })).toBeNull();
  });

  it('preserves both axes for sorting and resets only rows for pagination', () => {
    const onSortingChange = vi.fn();
    const onPageChange = vi.fn();
    const { container } = render(
      <WorkspaceTable
        workspaceId="workspace-1"
        nodeId="node-1"
        columns={['text']}
        columnFields={{ text: new Field('text', new Utf8()) }}
        data={[{ text: 'row' }]}
        pagination={{ page: 1, page_size: 20 }}
        rowCount={40}
        onSortingChange={onSortingChange}
        onPageChange={onPageChange}
      />,
    );
    const viewport = container.querySelector<HTMLDivElement>('[data-slot="scroll-area-viewport"]');
    expect(viewport).not.toBeNull();
    if (!viewport) return;

    viewport.scrollLeft = 180;
    viewport.scrollTop = 60;
    fireEvent.click(screen.getByRole('button', { name: 'Sort by text' }));

    expect(onSortingChange).toHaveBeenCalledWith([{ id: 'text', desc: false }]);
    expect(viewport.scrollLeft).toBe(180);
    expect(viewport.scrollTop).toBe(60);

    fireEvent.click(screen.getByRole('link', { name: 'Go to next page' }));

    expect(onPageChange).toHaveBeenLastCalledWith(2);
    expect(viewport.scrollLeft).toBe(180);
    expect(viewport.scrollTop).toBe(0);
  });

  it('resets both axes when the owning Data Block changes', async () => {
    const props = {
      workspaceId: 'workspace-1',
      columns: ['text'],
      columnFields: { text: new Field('text', new Utf8()) },
      data: [{ text: 'row' }],
    };
    const { container, rerender } = render(<WorkspaceTable {...props} nodeId="node-1" />);
    const viewport = container.querySelector<HTMLDivElement>('[data-slot="scroll-area-viewport"]');
    expect(viewport).not.toBeNull();
    if (!viewport) return;
    viewport.scrollLeft = 180;
    viewport.scrollTop = 60;

    rerender(<WorkspaceTable {...props} nodeId="node-2" />);

    await waitFor(() => {
      expect(viewport.scrollLeft).toBe(0);
      expect(viewport.scrollTop).toBe(0);
    });
  });

  it('scrolls the source column to the left edge while previewing (issue 154)', () => {
    const props = {
      workspaceId: 'workspace-1',
      nodeId: 'node-1',
      columns: ['a', 'b', 'c'],
      columnFields: {
        a: new Field('a', new Utf8()),
        b: new Field('b', new Utf8()),
        c: new Field('c', new Utf8()),
      },
      data: [{ a: '1', b: '2', c: '3' }],
    };
    // jsdom has no layout: the viewport starts at 0 and column c starts at 600
    // minus however far the viewport has scrolled.
    const rect = vi
      .spyOn(HTMLElement.prototype, 'getBoundingClientRect')
      .mockImplementation(function (this: HTMLElement) {
        const scroller = this.closest<HTMLElement>('[data-slot="scroll-area-viewport"]');
        const scroll = scroller?.scrollLeft ?? 0;
        if (this.dataset.slot === 'scroll-area-viewport') {
          return { left: 0, right: 300, width: 300 } as DOMRect;
        }
        const left = { a: 0, b: 300, c: 600 }[this.dataset.columnId ?? ''] ?? 0;
        return { left: left - scroll, right: left - scroll + 300, width: 300 } as DOMRect;
      });
    const { container, rerender } = render(
      <WorkspaceTable
        {...props}
        highlightColumns={['c']}
        previewScroll={{ key: 'trim', column: 'c' }}
      />,
    );
    const viewport = container.querySelector<HTMLDivElement>('[data-slot="scroll-area-viewport"]');
    expect(viewport?.scrollLeft).toBe(600);
    if (!viewport) return;

    // Scrolling or clicking in the table ends the alignment for this preview,
    // and paging through the same preview keeps the user's position.
    fireEvent.pointerDown(viewport);
    viewport.scrollLeft = 40;
    rerender(
      <WorkspaceTable
        {...props}
        highlightColumns={['c']}
        previewScroll={{ key: 'trim', column: 'c' }}
        data={[{ a: 'x', b: 'y', c: 'z' }]}
      />,
    );
    expect(viewport.scrollLeft).toBe(40);

    // A new preview (another setting) aligns again, here to column b.
    rerender(
      <WorkspaceTable
        {...props}
        highlightColumns={['c']}
        previewScroll={{ key: 'lowercase', column: 'b' }}
      />,
    );
    expect(viewport.scrollLeft).toBe(300);

    // Combine columns adds its column at the end, so the table scrolls there.
    Object.defineProperty(viewport, 'scrollWidth', { configurable: true, value: 900 });
    Object.defineProperty(viewport, 'clientWidth', { configurable: true, value: 300 });
    rerender(
      <WorkspaceTable
        {...props}
        highlightColumns={['c']}
        previewScroll={{ key: 'combine', column: null }}
      />,
    );
    expect(viewport.scrollLeft).toBe(600);
    rect.mockRestore();
  });

  it('puts pinned columns in their own pane, with rows as tall as their taller half (issue 560)', async () => {
    const user = userEvent.setup();
    // The pinned half of the first body row wraps to 48px; the other half is 24px.
    const rect = vi
      .spyOn(HTMLElement.prototype, 'getBoundingClientRect')
      .mockImplementation(function (this: HTMLElement) {
        if (this.dataset.slot === 'scroll-area-viewport') {
          return { left: 0, right: 300, width: 300, height: 400 } as DOMRect;
        }
        if (this.tagName === 'TR' && !this.style.height) {
          const pinned = this.closest('[data-table-part="start"]') !== null;
          const firstBodyRow = this.dataset.rowId === '0';
          return { height: pinned && firstBodyRow ? 48 : 24 } as DOMRect;
        }
        // A header moves with its pane's scroll.
        const scroll =
          this.closest<HTMLElement>('[data-slot="scroll-area-viewport"]')?.scrollLeft ?? 0;
        const id = this.dataset.columnId ?? '';
        const left = ({ c: 0, d: 120 }[id] ?? 0) - scroll;
        return { left, right: left + 100, width: 100, height: 24 } as DOMRect;
      });
    const props = {
      workspaceId: 'workspace-1',
      nodeId: 'node-1',
      columns: ['a', 'b', 'c', 'd'],
      columnFields: {
        a: new Field('a', new Utf8()),
        b: new Field('b', new Utf8()),
        c: new Field('c', new Utf8()),
        d: new Field('d', new Utf8()),
      },
      data: [
        { a: '1', b: '2', c: '3', d: '4' },
        { a: '5', b: '6', c: '7', d: '8' },
      ],
    };
    const { container, rerender } = render(<WorkspaceTable {...props} />);
    expect(screen.queryByTestId('pinned-columns-pane')).not.toBeInTheDocument();
    for (const column of ['a', 'b']) {
      await user.click(screen.getByRole('button', { name: `Pin column ${column} to the start` }));
    }

    const pane = screen.getByTestId('pinned-columns-pane');
    expect(pane).toHaveClass('max-w-[50%]');
    const headerIds = (part: string) =>
      Array.from(
        container.querySelectorAll<HTMLElement>(`[data-table-part="${part}"] th`),
        (header) => header.dataset.columnId,
      );
    expect(headerIds('start')).toEqual(['a', 'b']);
    expect(headerIds('center')).toEqual(['c', 'd']);

    // The first body row is 48px in both halves; the others keep 24px.
    const rowHeights = (part: string) =>
      Array.from(
        container.querySelectorAll<HTMLElement>(`[data-table-part="${part}"] tr`),
        (row) => row.style.height,
      );
    await waitFor(() => {
      expect(rowHeights('start')).toEqual(['24px', '48px', '24px']);
    });
    expect(rowHeights('center')).toEqual(['24px', '48px', '24px']);

    // Scrolling either pane up or down moves the other with it.
    const [pinnedViewport, mainViewport] = Array.from(
      container.querySelectorAll<HTMLDivElement>('[data-slot="scroll-area-viewport"]'),
    );
    if (!pinnedViewport || !mainViewport) throw new Error('two panes expected');
    mainViewport.scrollTop = 120;
    fireEvent.scroll(mainViewport);
    expect(pinnedViewport.scrollTop).toBe(120);
    pinnedViewport.scrollTop = 40;
    fireEvent.scroll(pinnedViewport);
    expect(mainViewport.scrollTop).toBe(40);

    // The scroll event that only reports a position a pane was given arrives
    // late; it must not pull the other pane back mid-scroll (issue 571).
    mainViewport.scrollTop = 200;
    fireEvent.scroll(mainViewport);
    expect(pinnedViewport.scrollTop).toBe(200);
    mainViewport.scrollTop = 260;
    fireEvent.scroll(pinnedViewport);
    expect(mainViewport.scrollTop).toBe(260);
    fireEvent.scroll(mainViewport);
    expect(pinnedViewport.scrollTop).toBe(260);

    // Hovering one half highlights the whole row.
    const firstRow = (part: string) =>
      container.querySelector<HTMLElement>(`[data-table-part="${part}"] tbody tr`);
    await user.hover(firstRow('start') ?? document.body);
    expect(firstRow('center')).toHaveClass('bg-panel/40');

    // A preview of an unpinned column scrolls the main pane to it.
    rerender(<WorkspaceTable {...props} previewScroll={{ key: 'trim', column: 'd' }} />);
    expect(mainViewport.scrollLeft).toBe(120);
    rect.mockRestore();
  });

  it('marks a column only the preview has, and keeps its actions until Apply (issue 566)', async () => {
    const user = userEvent.setup();
    const onCast = vi.fn();
    const onSortingChange = vi.fn();
    render(
      <WorkspaceTable
        columns={['party', 'party copy']}
        columnFields={{
          party: new Field('party', new Dictionary(new Utf8(), new Uint32())),
          'party copy': new Field('party copy', new Dictionary(new Utf8(), new Uint32())),
        }}
        data={[{ party: 'Labor', 'party copy': 'Labor' }]}
        highlightColumns={['party copy']}
        previewOnlyColumns={['party copy']}
        onCast={onCast}
        onRenameColumn={vi.fn()}
        onDeleteColumn={vi.fn()}
        onSortingChange={onSortingChange}
        onOpenTool={vi.fn()}
      />,
    );

    // The preview column says so, and nothing on it reaches the server.
    expect(screen.getByText('Preview')).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Change data type for column party copy' }),
    ).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Sort by party copy' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Column settings for party copy' })).toBeDisabled();
    expect(screen.queryByTitle('party copy (double-click to rename)')).toBeNull();
    await user.hover(
      screen.getByRole('button', { name: 'Change data type for column party copy' }).parentElement!,
    );
    expect(
      (await screen.findAllByText('This column is only a preview. Choose Apply to add it first.'))
        .length,
    ).toBeGreaterThan(0);

    // The column it was copied from still works as before.
    expect(screen.getByRole('button', { name: 'Change data type for column party' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Column settings for party' })).toBeEnabled();
    expect(onCast).not.toHaveBeenCalled();
  });

  it('renames a column when its name is double-clicked (issue 208)', async () => {
    const user = userEvent.setup();
    const onRenameColumn = vi.fn().mockResolvedValue(undefined);
    render(
      <WorkspaceTable
        columns={['speaker']}
        columnFields={{ speaker: new Field('speaker', new Utf8()) }}
        data={[{ speaker: 'Ada' }]}
        onRenameColumn={onRenameColumn}
      />,
    );

    await user.dblClick(screen.getByTitle('speaker (double-click to rename)'));
    const input = screen.getByRole('textbox', { name: 'Rename column speaker' });
    await user.clear(input);
    await user.type(input, 'member{Enter}');

    await waitFor(() => {
      expect(onRenameColumn).toHaveBeenCalledWith('speaker', 'member');
    });
  });

  it('keeps cells mounted when the table re-renders, so the scroll position holds (issue 208)', () => {
    const props = {
      columns: ['speaker'],
      columnFields: { speaker: new Field('speaker', new Utf8()) },
      data: [{ speaker: 'Ada' }],
    };
    const { rerender } = render(<WorkspaceTable {...props} />);
    const cell = screen.getByTitle('Ada');
    const header = screen.getByRole('button', { name: 'Change data type for column speaker' });

    rerender(<WorkspaceTable {...props} fetching />);

    expect(screen.getByTitle('Ada')).toBe(cell);
    expect(screen.getByRole('button', { name: 'Change data type for column speaker' })).toBe(
      header,
    );
  });

  it('shows a failed page with Retry instead of "No rows to display" (issue 205)', async () => {
    const user = userEvent.setup();
    const onRetryPage = vi.fn();
    render(
      <WorkspaceTable
        columns={['speaker']}
        columnFields={{ speaker: new Field('speaker', new Utf8()) }}
        data={[]}
        pageError={new Error('ComputeError: page failed')}
        onRetryPage={onRetryPage}
      />,
    );

    expect(screen.queryByText('No rows to display')).not.toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent('Something went wrong in Wordflow');
    await user.click(screen.getByRole('button', { name: 'Retry' }));
    expect(onRetryPage).toHaveBeenCalledOnce();
  });

  it('limits the width of any column with long values, metadata included, and lets it expand', async () => {
    const user = userEvent.setup();
    const address =
      'https://data.ldaca.edu.au/api/stream?id=arcp%3A%2F%2Fname%2Cdoi10.25949%252F24629712.v1&path=A01a-plain.txt';
    render(
      <WorkspaceTable
        columns={['file_id', 'name']}
        columnFields={{
          file_id: new Field('file_id', new Utf8()),
          name: new Field('name', new Utf8()),
        }}
        data={[{ file_id: address, name: 'A01a#Text' }]}
      />,
    );

    // The short column keeps its natural width and has no expand button.
    expect(screen.queryByRole('button', { name: 'Expand column name' })).not.toBeInTheDocument();
    const cell = screen.getByRole('cell', { name: address });
    expect(cell).toHaveStyle({ maxWidth: '320px' });
    // The whole value stays readable on hover.
    expect(within(cell).getByTitle(address)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Expand column file_id' }));
    expect(screen.getByRole('cell', { name: address })).toHaveStyle({ maxWidth: '960px' });
    expect(screen.getByRole('button', { name: 'Collapse column file_id' })).toBeInTheDocument();
  });
});
