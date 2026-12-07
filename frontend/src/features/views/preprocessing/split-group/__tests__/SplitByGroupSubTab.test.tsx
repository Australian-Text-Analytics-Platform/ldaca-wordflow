import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { DateDay, Field, Int64, TimestampMicrosecond, Utf8 } from 'apache-arrow';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getDistinctValueColumns } from '@/api';
import { useNudgeStore } from '@/features/nudges/nudgeStore';
import { ADVANCED_HINT_TEXT } from '@/features/views/common/toolMode/AdvancedSwitch';
import type { BuilderInput } from '../../builder/builderTypes';
import { SplitByGroupSubTab } from '../SplitByGroupSubTab';
import { groupColumnOptions, groupsByValues, MAX_GROUPS } from '../splitGroups';

vi.mock('@/api', async (importOriginal) => ({
  ...(await importOriginal()),
  getDistinctValueColumns: vi.fn(),
}));
// The help icon needs the app's TooltipProvider; its text is checked below.
vi.mock('@/components/help/HelpIcon', () => ({
  default: ({ label, tooltip }: { label?: string; tooltip?: string }) => (
    <button type="button" aria-label={label} title={tooltip} />
  ),
}));
vi.mock('@/features/workspace/common/hooks/useWorkspaceActions', () => ({
  useWorkspaceActions: () => ({ createDerivedNode: vi.fn() }),
}));
// The card is reduced to its header action (the Advanced switch) and its form.
vi.mock('../../builder/BuilderToolCard', () => ({
  BuilderToolCard: ({
    children,
    headerAction,
  }: {
    children: ReactNode;
    headerAction?: ReactNode;
  }) => (
    <div>
      {headerAction}
      {children}
    </div>
  ),
}));
// Each test answers the tool's SQL (the range of dates, the group counts) by its text.
const sqlRows = vi.hoisted(() => ({
  answer: (_sql: string): Record<string, unknown>[] | undefined => undefined,
}));
vi.mock('../../builder/useBuilderSql', () => ({
  useBuilderSql: (_workspaceId: string | null, _nodeId: string | null, sql: string | null) => {
    const rows = sql ? sqlRows.answer(sql) : undefined;
    return { data: rows ? { rows } : undefined, error: null };
  },
}));

window.HTMLElement.prototype.scrollIntoView = vi.fn();
// Radix Select asks for these when its list opens.
window.HTMLElement.prototype.hasPointerCapture = vi.fn();
window.HTMLElement.prototype.releasePointerCapture = vi.fn();

const columns: BuilderInput['columns'] = [
  { name: 'text', kind: 'text' },
  { name: 'party', kind: 'text', typeLabel: 'text', field: new Field('party', new Utf8()) },
  { name: 'speaker', kind: 'text' },
  { name: 'sitting', kind: 'boolean' },
  {
    name: 'year',
    kind: 'number',
    typeLabel: 'whole number',
    field: new Field('year', new Int64()),
  },
  { name: 'date', kind: 'date', typeLabel: 'date', field: new Field('date', new DateDay()) },
  { name: 'start', kind: 'elapsed' },
  { name: 'tokens', kind: 'other' },
];

const renderTool = (inputColumns: BuilderInput['columns']) =>
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <SplitByGroupSubTab
        input={{ id: 'node-1', name: 'speeches', column: 'text', columns: inputColumns }}
        workspaceId="workspace-1"
        onAlert={vi.fn()}
      />
    </QueryClientProvider>,
  );

const listed = (found: Record<string, number>) => {
  vi.mocked(getDistinctValueColumns).mockResolvedValue({
    data: {
      max_distinct: MAX_GROUPS,
      columns: Object.entries(found).map(([name, distinct_values]) => ({
        name,
        distinct_values,
      })),
    },
  } as never);
};

// The Advanced hint is a note too; it is off except where it is checked.
beforeEach(() => {
  window.localStorage.clear();
  useNudgeStore.setState({ enabled: false });
});

describe('Group: columns offered under Split by', () => {
  beforeEach(() => {
    vi.mocked(getDistinctValueColumns).mockReset();
    sqlRows.answer = () => undefined;
  });

  it('groups text, category and true/false columns by their values', () => {
    expect(['text', 'boolean', 'number', 'date', 'elapsed', 'other'].map(groupsByValues)).toEqual([
      true,
      true,
      false,
      false,
      false,
      false,
    ]);
  });

  it('offers value columns only with few enough values, and ranges and periods always', () => {
    expect(groupColumnOptions(columns, { party: 4, sitting: 1, year: 30 })).toEqual([
      { value: 'party', label: 'party (4 values)' },
      { value: 'sitting', label: 'sitting (1 value)' },
      // Grouped into ranges or periods, whatever the number of values: the
      // picker's type symbol tells them apart, so they keep their plain names.
      { value: 'year' },
      { value: 'date' },
      { value: 'start' },
    ]);
    // Counted, and nothing fits: only the range and period columns are left.
    expect(groupColumnOptions(columns, {}).map((option) => option.value)).toEqual([
      'year',
      'date',
      'start',
    ]);
  });

  it('offers every supported column if the numbers of values could not be read', () => {
    expect(groupColumnOptions(columns, undefined).map((option) => option.value)).toEqual([
      'text',
      'party',
      'speaker',
      'sitting',
      'year',
      'date',
      'start',
    ]);
  });

  it('asks for columns with up to 50 values and lists them with that number', async () => {
    const user = userEvent.setup();
    listed({ party: 4 });
    renderTool(columns);

    const picker = screen.getByRole('combobox', { name: 'Split by column' });
    await screen.findByRole('combobox', { name: 'Split by column' });
    await vi.waitFor(() => {
      expect(getDistinctValueColumns).toHaveBeenCalledWith({
        path: { workspace_id: 'workspace-1', node_id: 'node-1' },
        query: { max_distinct: 50 },
        throwOnError: true,
      });
    });
    await user.click(picker);

    // Each column starts with the Data Editor's symbol for its type, whose
    // name shows on hover and is the option's description.
    const party = await screen.findByRole('option', { name: 'party (4 values)' });
    expect(within(party).getByTitle('text')).toHaveTextContent('Aa');
    const year = screen.getByRole('option', { name: 'year' });
    expect(within(year).getByTitle('whole number')).toHaveTextContent('123');
    expect(year).toHaveAccessibleDescription('whole number');
    expect(screen.getByRole('option', { name: 'date' })).toHaveAccessibleDescription('date');
    // No symbol is known for this column in the test, so it shows its name only.
    expect(screen.getByRole('option', { name: 'start' })).toBeInTheDocument();
    expect(screen.getAllByRole('option')).toHaveLength(4);

    // The chosen column keeps its symbol in the closed picker.
    await user.click(year);
    expect(within(picker).getByTitle('whole number')).toHaveTextContent('123');
    expect(picker).toHaveTextContent('year');
    expect(screen.queryByRole('option', { name: /^speaker/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('option', { name: /^text/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('note')).not.toBeInTheDocument();
  });

  it('holds text columns back until their values are counted', async () => {
    const user = userEvent.setup();
    vi.mocked(getDistinctValueColumns).mockReturnValue(new Promise(() => undefined) as never);
    renderTool(columns);

    await user.click(screen.getByRole('combobox', { name: 'Split by column' }));

    expect(screen.getAllByRole('option').map((option) => option.textContent)).toEqual([
      '123year',
      'date',
      'start',
    ]);
    expect(screen.queryByRole('note')).not.toBeInTheDocument();
  });

  it('explains the limit beside Split by, on the same row as the picker', () => {
    listed({ party: 4 });
    renderTool(columns);

    const row = within(screen.getByRole('group', { name: 'Split by' }));
    expect(row.getByText('Split by')).toBeInTheDocument();
    expect(
      row.getByRole('button', { name: 'About the columns listed under Split by' }),
    ).toHaveAttribute(
      'title',
      'Text and category columns are listed only when they have 50 or fewer different values, because each value becomes a Data Block. Number and time columns are always listed: they are grouped into ranges or periods.',
    );
    expect(row.getByRole('combobox', { name: 'Split by column' })).toBeInTheDocument();
  });

  it('says so when no column can be grouped', async () => {
    listed({});
    renderTool([
      { name: 'text', kind: 'text' },
      { name: 'speaker', kind: 'text' },
      { name: 'tokens', kind: 'other' },
    ]);

    expect(await screen.findByRole('note')).toHaveTextContent(
      'No column in this Data Block has 50 or fewer different values, so there is nothing to group by.',
    );
    expect(screen.getByRole('combobox', { name: 'Split by column' })).toBeDisabled();
  });

  it('keeps every column on offer if the numbers of values cannot be read', async () => {
    const user = userEvent.setup();
    vi.mocked(getDistinctValueColumns).mockRejectedValue(new Error('offline'));
    renderTool(columns);

    await vi.waitFor(() => {
      expect(getDistinctValueColumns).toHaveBeenCalled();
    });
    await user.click(screen.getByRole('combobox', { name: 'Split by column' }));

    expect(await screen.findByRole('option', { name: 'speaker' })).toBeInTheDocument();
    expect(screen.queryByRole('note')).not.toBeInTheDocument();
  });
});

describe('Group: ranges of dates and numbers, Basic and Advanced (issue 543)', () => {
  const micros = (moment: number) => moment * 1_000;
  const datedColumns: BuilderInput['columns'] = [
    ...columns,
    {
      name: 'posted',
      kind: 'date',
      typeLabel: 'date and time',
      field: new Field('posted', new TimestampMicrosecond('UTC')),
    },
  ];

  beforeEach(() => {
    vi.mocked(getDistinctValueColumns).mockReset();
    listed({});
    sqlRows.answer = (sql) => {
      // The dates run from Tuesday 12 March 1996 to 28 November 2025.
      if (sql.includes('MIN(') && sql.includes('"date"')) {
        return [{ low: micros(Date.UTC(1996, 2, 12)), high: micros(Date.UTC(2025, 10, 28)) }];
      }
      // The posts run from Friday 5 January 2024, 09:13, to the Sunday night.
      if (sql.includes('MIN(') && sql.includes('"posted"')) {
        return [
          {
            low: micros(Date.UTC(2024, 0, 5, 9, 13)),
            high: micros(Date.UTC(2024, 0, 7, 22, 40)),
          },
        ];
      }
      // The years run from 1901 to 2001.
      if (sql.includes('MIN("year")')) return [{ low: 1901, high: 2001 }];
      // Five years at a time from 1995, the round start: the suggestion.
      if (sql.includes('< 23940 THEN -1') && sql.includes('/ 60)')) {
        return [
          { value: 0, n: 30 },
          { value: 6, n: 4 },
        ];
      }
      // One year at a time from 1996.
      if (sql.includes('< 23952 THEN -1') && sql.includes('/ 12)')) {
        return [
          { value: 0, n: 30 },
          { value: 29, n: 4 },
        ];
      }
      // Every 5 years from 1990, a typed start.
      if (sql.includes('< 23880 THEN -1') && sql.includes('/ 60)')) {
        return [
          { value: -1, n: 2 },
          { value: 1, n: 16 },
          { value: 7, n: 3 },
        ];
      }
      // Every 6 hours from 06:00 on the posts' first day: the suggestion.
      if (sql.includes('"posted"') && sql.includes('- 28407240) / 360)')) {
        return [
          { value: 0, n: 7 },
          { value: 10, n: 2 },
        ];
      }
      // Three equal time ranges.
      if (sql.includes('ELSE 2 END')) {
        return [
          { value: 0, n: 5 },
          { value: 2, n: 9 },
        ];
      }
      // Decades of the year column from 1900: the suggestion.
      if (sql.includes('FLOOR(("year" - 1900) / 10)')) {
        return [
          { value: 0, n: 5 },
          { value: 10, n: 1 },
        ];
      }
      // Tens from a typed 1955: the earlier years fall in ranges below it.
      if (sql.includes('FLOOR(("year" - 1955) / 10)')) {
        return [
          { value: -6, n: 5 },
          { value: 4, n: 1 },
        ];
      }
      // One year at a time: 60 different years.
      if (sql.includes('FLOOR(("year" - 1901) / 1)')) {
        return Array.from({ length: 60 }, (_, index) => ({ value: index, n: 1 }));
      }
      return undefined;
    };
  });

  const chooseColumn = async (user: ReturnType<typeof userEvent.setup>, name: string) => {
    await user.click(screen.getByRole('combobox', { name: 'Split by column' }));
    await user.click(await screen.findByRole('option', { name }));
  };
  const openColumn = async (user: ReturnType<typeof userEvent.setup>, name: string) => {
    renderTool(datedColumns);
    await chooseColumn(user, name);
  };
  const advancedSwitch = () => screen.getByRole('switch', { name: 'Advanced settings' });
  // Each group as "label: rows".
  const groupLabels = () =>
    screen.getAllByRole('listitem').map((item) => {
      const label = within(item).getByTitle(/./).textContent;
      return `${label}: ${item.textContent.slice(label.length)}`;
    });
  const unitNames = async (user: ReturnType<typeof userEvent.setup>) => {
    await user.click(screen.getByRole('combobox', { name: 'Range length unit' }));
    const names = screen.getAllByRole('option').map((option) => option.textContent);
    await user.keyboard('{Escape}');
    return names;
  };
  const chooseUnit = async (user: ReturnType<typeof userEvent.setup>, name: string) => {
    await user.click(screen.getByRole('combobox', { name: 'Range length unit' }));
    await user.click(screen.getByRole('option', { name }));
  };

  it('opens a date column on a suggested length from a round start, in Basic', async () => {
    const user = userEvent.setup();
    await openColumn(user, 'date');

    expect(advancedSwitch()).not.toBeChecked();
    expect(screen.getByRole('radio', { name: 'One Data Block per' })).toBeChecked();
    expect(
      screen.getByRole('radio', { name: /Split the full range into .* equal time ranges/ }),
    ).not.toBeChecked();
    // Thirty years of dates: 5 years at a time, shown in the boxes.
    expect(screen.getByRole('spinbutton', { name: 'Range length' })).toHaveValue(5);
    expect(screen.getByRole('combobox', { name: 'Range length unit' })).toHaveTextContent('years');
    // Basic has no start to type; the note says where the ranges start.
    expect(screen.queryByRole('spinbutton', { name: 'Start year' })).not.toBeInTheDocument();
    expect(screen.queryByRole('combobox', { name: 'Start month' })).not.toBeInTheDocument();
    expect(screen.queryByRole('radio', { name: 'Ranges starting at' })).not.toBeInTheDocument();
    expect(screen.getByRole('note')).toHaveTextContent(
      'The dates run from 1996-03-12 to 2025-11-28. The ranges start at 1995.',
    );
    // The first and last ranges are named by the data and say they are short.
    expect(groupLabels()).toEqual(['1996 to 1999 (4 years): 30 rows', '2025 (1 year): 4 rows']);
  });

  it('keeps a typed length, and suggests again for another column', async () => {
    const user = userEvent.setup();
    await openColumn(user, 'date');
    const length = screen.getByRole('spinbutton', { name: 'Range length' });
    await user.clear(length);
    // The box can be emptied to type another length; nothing is listed meanwhile.
    expect(length).toHaveValue(null);
    expect(screen.queryByRole('listitem')).not.toBeInTheDocument();
    await user.type(length, '1');

    // The unit stays as it was shown, and one year starts in the first year.
    expect(screen.getByRole('combobox', { name: 'Range length unit' })).toHaveTextContent('year');
    expect(screen.getByRole('note')).toHaveTextContent('The ranges start at 1996.');
    expect(groupLabels()).toEqual(['1996: 30 rows', '2025: 4 rows']);
    expect(await unitNames(user)).toEqual(['year', 'month', 'week', 'day']);

    // Another column starts from its own suggestion: 6 hours for 2.5 days of posts.
    await chooseColumn(user, 'posted');
    expect(screen.getByRole('spinbutton', { name: 'Range length' })).toHaveValue(6);
    expect(screen.getByRole('combobox', { name: 'Range length unit' })).toHaveTextContent('hours');
    expect(screen.getByRole('note')).toHaveTextContent(
      'The dates run from 2024-01-05 09:13 to 2024-01-07 22:40. The ranges start at 2024-01-05 06:00.',
    );
    expect(groupLabels()).toEqual([
      '2024-01-05 09:13 to 11:59 (2 h 47 min): 7 rows',
      '2024-01-07 18:00 to 22:40 (4 h 41 min): 2 rows',
    ]);
    // Hours and minutes are offered for a column with a time of day.
    expect(await unitNames(user)).toEqual(['years', 'months', 'weeks', 'days', 'hours', 'minutes']);
    // And back: the first column suggests again.
    await chooseColumn(user, 'date');
    expect(screen.getByRole('spinbutton', { name: 'Range length' })).toHaveValue(5);
  });

  it('sets the start in Advanced only, and Basic never uses a hidden start', async () => {
    const user = userEvent.setup();
    await openColumn(user, 'date');
    await user.click(advancedSwitch());

    expect(advancedSwitch()).toBeChecked();
    // The choice is kept on this device, for Group.
    expect(window.localStorage.getItem('ldaca.toolMode.data-builder-group')).toBe('advanced');
    expect(screen.getByRole('radio', { name: 'Ranges starting at' })).toBeChecked();
    expect(screen.queryByRole('radio', { name: 'One Data Block per' })).not.toBeInTheDocument();
    // Until a start is typed the boxes show the round start.
    const startYear = screen.getByRole('spinbutton', { name: 'Start year' });
    expect(startYear).toHaveValue(1995);
    expect(screen.getByRole('combobox', { name: 'Start month' })).toHaveTextContent('January');
    expect(screen.getByRole('spinbutton', { name: 'Range length' })).toHaveValue(5);
    expect(screen.getByRole('note')).toHaveTextContent(
      'The dates run from 1996-03-12 to 2025-11-28. Dates before the start form one group.',
    );
    expect(groupLabels()).toEqual(['1996 to 1999 (4 years): 30 rows', '2025 (1 year): 4 rows']);

    await user.clear(startYear);
    expect(startYear).toHaveValue(null);
    expect(screen.queryByRole('listitem')).not.toBeInTheDocument();
    await user.type(startYear, '1990');
    // A typed start is used as typed; the length is still the suggestion.
    expect(screen.getByRole('spinbutton', { name: 'Range length' })).toHaveValue(5);
    expect(groupLabels()).toEqual([
      'Before 1990: 2 rows',
      '1996 to 1999 (4 years): 16 rows',
      '2025 (1 year): 3 rows',
    ]);

    // Basic hides the start and goes back to the round one.
    await user.click(advancedSwitch());
    expect(window.localStorage.getItem('ldaca.toolMode.data-builder-group')).toBe('basic');
    expect(screen.queryByRole('spinbutton', { name: 'Start year' })).not.toBeInTheDocument();
    expect(screen.getByRole('note')).toHaveTextContent('The ranges start at 1995.');
    expect(groupLabels()).toEqual(['1996 to 1999 (4 years): 30 rows', '2025 (1 year): 4 rows']);

    // The typed start comes back with Advanced.
    await user.click(advancedSwitch());
    expect(screen.getByRole('spinbutton', { name: 'Start year' })).toHaveValue(1990);
    expect(groupLabels()[0]).toBe('Before 1990: 2 rows');
  });

  it('opens in the mode last used on this device', () => {
    window.localStorage.setItem('ldaca.toolMode.data-builder-group', 'advanced');
    renderTool(datedColumns);
    expect(advancedSwitch()).toBeChecked();
  });

  it('shows the Advanced hint beside the switch in Basic, until Got it', async () => {
    const user = userEvent.setup();
    useNudgeStore.setState({ enabled: true });
    renderTool(datedColumns);

    expect(screen.getByTestId('advanced-hint')).toHaveTextContent(ADVANCED_HINT_TEXT);
    await user.click(screen.getByRole('button', { name: 'Got it' }));
    expect(screen.queryByTestId('advanced-hint')).not.toBeInTheDocument();
    // Remembered for Group, apart from the other tools.
    expect(
      window.localStorage.getItem('ldaca.toolMode.data-builder-group.advancedHintDismissed'),
    ).not.toBeNull();
  });

  it('starts shorter ranges on a day and, for hours and minutes, at a time', async () => {
    const user = userEvent.setup();
    await openColumn(user, 'posted');
    await user.click(advancedSwitch());

    // Six hours are counted from midnight: the round start is 06:00.
    expect(screen.queryByRole('spinbutton', { name: 'Start year' })).not.toBeInTheDocument();
    expect(screen.getByLabelText('Start date')).toHaveValue('2024-01-05');
    expect(screen.getByLabelText('Start time')).toHaveValue('06:00');

    // Weeks start on the Monday on or before the first day, days on that day.
    await chooseUnit(user, 'weeks');
    expect(screen.getByLabelText('Start date')).toHaveValue('2024-01-01');
    expect(screen.queryByLabelText('Start time')).not.toBeInTheDocument();
    await chooseUnit(user, 'days');
    expect(screen.getByLabelText('Start date')).toHaveValue('2024-01-05');
    // Years start in a year divisible by the length, in January.
    await chooseUnit(user, 'years');
    expect(screen.queryByLabelText('Start date')).not.toBeInTheDocument();
    expect(screen.getByRole('spinbutton', { name: 'Start year' })).toHaveValue(2022);
    expect(screen.getByRole('combobox', { name: 'Start month' })).toHaveTextContent('January');

    // A typed day keeps the time shown beside it.
    await chooseUnit(user, 'hours');
    const startDate = screen.getByLabelText('Start date');
    await user.clear(startDate);
    await user.type(startDate, '2024-01-04');
    expect(screen.getByLabelText('Start time')).toHaveValue('06:00');
  });

  it('splits the full range into equal time ranges, named by their first and last days', async () => {
    const user = userEvent.setup();
    await openColumn(user, 'date');
    const count = screen.getByRole('spinbutton', { name: 'Number of time ranges' });
    await user.clear(count);
    await user.type(count, '3');

    // Typing a number chooses the equal ranges, as the number boxes do.
    expect(
      screen.getByRole('radio', { name: /Split the full range into .* equal time ranges/ }),
    ).toBeChecked();
    expect(screen.getByRole('note')).toHaveTextContent(
      'The dates run from 1996-03-12 to 2025-11-28. The ranges are cut in whole days.',
    );
    // 10,854 days in three ranges of 3,618 days.
    expect(groupLabels()).toEqual([
      '1996-03-12 to 2006-02-05: 5 rows',
      '2016-01-03 to 2025-11-28: 9 rows',
    ]);
  });

  it('opens a number column on a suggested size from a round start', async () => {
    const user = userEvent.setup();
    await openColumn(user, 'year');

    expect(screen.getByRole('radio', { name: /^Ranges of size/ })).toBeChecked();
    expect(screen.getByRole('spinbutton', { name: 'Range size' })).toHaveValue(10);
    expect(screen.queryByRole('spinbutton', { name: 'Start value' })).not.toBeInTheDocument();
    expect(screen.getByRole('note')).toHaveTextContent(
      'The values run from 1901 to 2001. The ranges start at 1900.',
    );
    expect(groupLabels()).toEqual(['1901 to under 1910: 5 rows', '2000 to 2001: 1 row']);

    // Advanced shows the round start and takes another.
    await user.click(advancedSwitch());
    expect(screen.getByRole('radio', { name: /^Ranges starting at/ })).toBeChecked();
    const start = screen.getByRole('spinbutton', { name: 'Start value' });
    expect(start).toHaveValue(1900);
    expect(screen.getByRole('note')).toHaveTextContent(/^The values run from 1901 to 2001\.$/);
    await user.clear(start);
    await user.type(start, '1955');
    expect(groupLabels()).toEqual(['1901 to under 1905: 5 rows', '1995 to 2001: 1 row']);

    // Basic goes back to the round start.
    await user.click(advancedSwitch());
    expect(screen.getByRole('note')).toHaveTextContent('The ranges start at 1900.');
  });

  it('says how many groups there are, and the ways out, when there are more than 50', async () => {
    const user = userEvent.setup();
    await openColumn(user, 'year');
    const size = screen.getByRole('spinbutton', { name: 'Range size' });
    await user.clear(size);
    await user.type(size, '1');

    expect(screen.queryByRole('listitem')).not.toBeInTheDocument();
    expect(
      screen.getByText(
        '60 groups. Group adds at most 50 Data Blocks at a time. Use longer ranges, split the full range into equal ranges, or use Filter first to keep only the part you need. Advanced also sets where the ranges start.',
      ),
    ).toBeInTheDocument();
  });
});
