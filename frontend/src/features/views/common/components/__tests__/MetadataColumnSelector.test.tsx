import { useState } from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { Field, Int64, Utf8 } from 'apache-arrow';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { MetadataColumnSelector } from '../MetadataColumnSelector';

const TestHarness = ({
  disabledReason,
  disabledColumns,
}: {
  disabledReason?: string;
  disabledColumns?: string[];
}) => {
  const [selectedColumns, setSelectedColumns] = useState<string[]>([]);

  return (
    <MetadataColumnSelector
      availableColumns={['document', 'speaker']}
      selectedColumns={selectedColumns}
      onSelectedColumnsChange={setSelectedColumns}
      disabledReason={disabledReason}
      disabledColumns={disabledColumns}
    />
  );
};

describe('MetadataColumnSelector', () => {
  it('keeps the dropdown enabled by default and starts with no columns selected', () => {
    const { container } = render(<TestHarness />);
    const view = within(container);

    const trigger = view.getByRole('button', { name: /show metadata/i });
    expect(trigger).toBeEnabled();
    expect(trigger).toHaveTextContent(/show metadata \(0\)/i);
  });

  it('disables the dropdown when a disabledReason is supplied', () => {
    const { container } = render(<TestHarness disabledReason="No shared columns" />);
    const view = within(container);

    expect(view.getByRole('button', { name: /show metadata/i })).toBeDisabled();
  });

  it('lets users select all columns or individual metadata columns', () => {
    const { container } = render(<TestHarness />);
    const view = within(container);

    fireEvent.pointerDown(view.getByRole('button', { name: /show metadata/i }), { button: 0 });

    fireEvent.click(screen.getByRole('menuitemcheckbox', { name: /select all/i }));

    expect(screen.getByRole('menuitemcheckbox', { name: /document/i })).toHaveAttribute(
      'data-state',
      'checked',
    );
    expect(screen.getByRole('menuitemcheckbox', { name: /speaker/i })).toHaveAttribute(
      'data-state',
      'checked',
    );

    fireEvent.click(screen.getByRole('menuitemcheckbox', { name: /speaker/i }));

    expect(screen.getByRole('menuitemcheckbox', { name: /document/i })).toHaveAttribute(
      'data-state',
      'checked',
    );
    expect(screen.getByRole('menuitemcheckbox', { name: /speaker/i })).toHaveAttribute(
      'data-state',
      'unchecked',
    );
  });

  it('disables opposite-role columns and skips them when selecting all', () => {
    const { container } = render(<TestHarness disabledColumns={['speaker']} />);
    const view = within(container);

    fireEvent.pointerDown(view.getByRole('button', { name: /show metadata/i }), { button: 0 });
    expect(screen.getByRole('menuitemcheckbox', { name: /speaker/i })).toHaveAttribute(
      'aria-disabled',
      'true',
    );
    fireEvent.click(screen.getByRole('menuitemcheckbox', { name: /select all/i }));
    expect(screen.getByRole('menuitemcheckbox', { name: /document/i })).toHaveAttribute(
      'data-state',
      'checked',
    );
    expect(screen.getByRole('menuitemcheckbox', { name: /speaker/i })).toHaveAttribute(
      'data-state',
      'unchecked',
    );
  });

  it('offers a name filter whenever the list is long enough to scroll (issues 373, 582)', async () => {
    const Many = ({ count }: { count: number }) => {
      const [selected, setSelected] = useState<string[]>([]);
      return (
        <MetadataColumnSelector
          availableColumns={Array.from({ length: count }, (_v, i) => `col_${String(i)}`)}
          selectedColumns={selected}
          onSelectedColumnsChange={setSelected}
        />
      );
    };
    const open = () => {
      const trigger = screen.getByRole('button', { name: /show metadata/i });
      fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false });
    };
    // jsdom has no layout: the list has room for 560px and each row is 28px,
    // so 20 rows fit and 21 or more scroll.
    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(560);
    vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockImplementation(function scrollHeight(
      this: HTMLElement,
    ) {
      // eslint-disable-next-line testing-library/no-node-access -- a stand-in for layout: the list is as tall as its rows
      return this.querySelectorAll('[role="menuitemcheckbox"]').length * 28;
    });
    const { unmount } = render(<Many count={20} />);
    open();
    expect(await screen.findByRole('menuitemcheckbox', { name: 'col_0' })).toBeInTheDocument();
    expect(screen.queryByRole('searchbox', { name: 'Filter columns by name' })).toBeNull();
    unmount();

    render(<Many count={60} />);
    open();
    const filter = await screen.findByRole('searchbox', { name: 'Filter columns by name' });
    fireEvent.change(filter, { target: { value: 'col_5' } });
    expect(screen.getAllByRole('menuitemcheckbox').map((item) => item.textContent)).toEqual([
      'Select all matching',
      'col_5',
      'col_50',
      'col_51',
      'col_52',
      'col_53',
      'col_54',
      'col_55',
      'col_56',
      'col_57',
      'col_58',
      'col_59',
    ]);
    // The 11 rows left would fit, and the filter box stays while the menu is open.
    expect(screen.getByRole('searchbox', { name: 'Filter columns by name' })).toBeInTheDocument();
    // Arrow keys reach the box from Select all and go back to it.
    const selectAllMatching = screen.getByRole('menuitemcheckbox', { name: 'Select all matching' });
    selectAllMatching.focus();
    fireEvent.keyDown(selectAllMatching, { key: 'ArrowUp' });
    expect(filter).toHaveFocus();
    // While an input method composes a word, its arrow keys stay in the box.
    fireEvent.keyDown(filter, { key: 'ArrowDown', isComposing: true });
    expect(filter).toHaveFocus();
    fireEvent.keyDown(filter, { key: 'ArrowDown' });
    expect(selectAllMatching).toHaveFocus();
    fireEvent.click(screen.getByRole('menuitemcheckbox', { name: 'Select all matching' }));
    expect(screen.getByRole('button', { name: /show metadata/i, hidden: true })).toHaveTextContent(
      '(11)',
    );
    vi.restoreAllMocks();
  });

  it('shows each column behind its type symbol when the types are known', () => {
    const { container } = render(
      <MetadataColumnSelector
        availableColumns={['speaker', 'year', 'untyped']}
        columnFields={
          new Map([
            ['speaker', new Field('speaker', new Utf8())],
            ['year', new Field('year', new Int64())],
          ])
        }
        selectedColumns={[]}
        onSelectedColumnsChange={() => undefined}
      />,
    );
    fireEvent.pointerDown(within(container).getByRole('button', { name: /show metadata/i }), {
      button: 0,
    });

    // The item is still named after its column; the symbol's hover text is the type.
    const year = screen.getByRole('menuitemcheckbox', { name: 'year' });
    expect(within(year).getByTitle('whole number')).toHaveTextContent('123');
    expect(
      within(screen.getByRole('menuitemcheckbox', { name: 'speaker' })).getByTitle('text'),
    ).toHaveTextContent('Aa');
    expect(screen.getByRole('menuitemcheckbox', { name: 'untyped' })).toHaveTextContent(
      /^untyped$/,
    );
  });

  describe('opens on the first ticked column (issue 580)', () => {
    const columns = Array.from({ length: 40 }, (_, index) => `column_${String(index)}`);
    /** jsdom has no layout: every row is 20px tall, in the order of the columns. */
    const layOutRows = () => {
      vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(20);
      vi.spyOn(HTMLElement.prototype, 'offsetTop', 'get').mockImplementation(function offsetTop(
        this: HTMLElement,
      ) {
        return columns.indexOf(this.textContent) * 20;
      });
    };
    const open = () => {
      fireEvent.pointerDown(screen.getByRole('button', { name: /show metadata/i }), { button: 0 });
    };

    afterEach(() => {
      vi.restoreAllMocks();
    });

    it('scrolls the columns to the first of several ticked ones, two rows above it', () => {
      layOutRows();
      render(
        <MetadataColumnSelector
          availableColumns={columns}
          selectedColumns={['column_35', 'column_22', 'column_30']}
          onSelectedColumnsChange={vi.fn()}
        />,
      );

      open();

      // Row 22 starts at 440px; two rows of 20px show above it.
      expect(screen.getByRole('group', { name: 'Columns' }).scrollTop).toBe(400);
    });

    it('keeps Select all outside the scrolling list, and stays at the top with nothing ticked', () => {
      layOutRows();
      render(
        <MetadataColumnSelector
          availableColumns={columns}
          selectedColumns={[]}
          onSelectedColumnsChange={vi.fn()}
        />,
      );

      open();

      const list = screen.getByRole('group', { name: 'Columns' });
      expect(list.scrollTop).toBe(0);
      expect(within(list).getAllByRole('menuitemcheckbox')).toHaveLength(40);
      expect(list).not.toContainElement(
        screen.getByRole('menuitemcheckbox', { name: 'Select all' }),
      );
    });

    it('does not move the list when a column is ticked', () => {
      layOutRows();
      const Harness = () => {
        const [selected, setSelected] = useState<string[]>([]);
        return (
          <MetadataColumnSelector
            availableColumns={columns}
            selectedColumns={selected}
            onSelectedColumnsChange={setSelected}
          />
        );
      };
      render(<Harness />);

      open();
      const list = screen.getByRole('group', { name: 'Columns' });
      list.scrollTop = 600;
      fireEvent.click(screen.getByRole('menuitemcheckbox', { name: 'column_33' }));

      expect(screen.getByRole('menuitemcheckbox', { name: 'column_33' })).toHaveAttribute(
        'data-state',
        'checked',
      );
      expect(screen.getByRole('group', { name: 'Columns' }).scrollTop).toBe(600);
    });
  });
});
