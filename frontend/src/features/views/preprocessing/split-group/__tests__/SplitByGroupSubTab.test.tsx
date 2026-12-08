import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, within } from '@testing-library/react';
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
const createDerivedNode = vi.hoisted(() => vi.fn());
vi.mock('@/features/workspace/common/hooks/useWorkspaceActions', () => ({
  useWorkspaceActions: () => ({ createDerivedNode }),
}));
// The card is reduced to its header action (the Advanced switch), its form
// and its create button.
vi.mock('../../builder/BuilderToolCard', () => ({
  BuilderToolCard: ({
    children,
    headerAction,
    createLabel,
    canCreate,
    onCreate,
  }: {
    children: ReactNode;
    headerAction?: ReactNode;
    createLabel: string;
    canCreate: boolean;
    onCreate: () => Promise<string>;
  }) => (
    <div>
      {headerAction}
      {children}
      <button type="button" disabled={!canCreate} onClick={() => void onCreate()}>
        {createLabel}
      </button>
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
      // Five equal ranges of the years, cut at whole years.
      if (
        sql.includes(
          'WHEN "year" < 1921 THEN 0 WHEN "year" < 1941 THEN 1 WHEN "year" < 1962 THEN 2 WHEN "year" < 1982 THEN 3 ELSE 4 END',
        )
      ) {
        return [
          { value: 0, n: 5 },
          { value: 2, n: 2 },
          { value: 4, n: 1 },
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
    screen
      .getAllByRole('listitem')
      .map(
        (item) =>
          `${item.dataset.group ?? ''}: ${within(item).getByTestId('group-rows').textContent}`,
      );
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
    expect(screen.getAllByRole('note')[0]).toHaveTextContent(
      'The dates run from 1996-03-12 to 2025-11-28. The ranges are cut in whole days.',
    );
    // 10,854 days in three ranges of 3,618 days.
    expect(groupLabels()).toEqual([
      '1996-03-12 to 2006-02-05: 5 rows',
      '2016-01-03 to 2025-11-28: 9 rows',
    ]);
    // Three were asked for and two are listed: the note says why.
    expect(screen.getAllByRole('note')[1]).toHaveTextContent(
      '1 of the 3 ranges of date has no rows, so it is not listed.',
    );
  });

  it('cuts equal ranges of whole numbers at whole numbers, and says which have no rows', async () => {
    const user = userEvent.setup();
    await openColumn(user, 'year');
    const count = screen.getByRole('spinbutton', { name: 'Number of ranges' });
    await user.clear(count);
    await user.type(count, '5');

    // 101 years in five ranges of 20 or 21: none is named by a fraction of a
    // year, and no two ranges have the same name.
    expect(groupLabels()).toEqual([
      '1901 to under 1921: 5 rows',
      '1941 to under 1962: 2 rows',
      '1982 to 2001: 1 row',
    ]);
    expect(screen.getAllByRole('note')[1]).toHaveTextContent(
      '2 of the 5 ranges of year have no rows, so they are not listed.',
    );
    // The last range's Filter includes the highest year.
    await user.click(screen.getByRole('button', { name: 'Add 3 to Project' }));
    await vi.waitFor(() => {
      expect(createDerivedNode).toHaveBeenCalledTimes(3);
    });
    expect(createDerivedNode).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        conditions: [
          { column: 'year', operator: 'gte', value: 1941 },
          { column: 'year', operator: 'lt', value: 1962 },
        ],
      }),
    );
    expect(createDerivedNode).toHaveBeenNthCalledWith(
      3,
      expect.objectContaining({
        conditions: [
          { column: 'year', operator: 'gte', value: 1982 },
          { column: 'year', operator: 'lte', value: 2001 },
        ],
      }),
    );
  });

  /** The line of one group in the list of groups. */
  const row = (label: string) => {
    const found = screen.getAllByRole('listitem').find((item) => item.dataset.group === label);
    if (!found) throw new Error(`No group ${label}`);
    return found;
  };
  const rowNames = () => screen.getAllByRole('listitem').map((item) => item.dataset.group);
  const dataTransfer = { setData: vi.fn(), effectAllowed: 'none', dropEffect: 'none' };
  /** Drags the line of `from` onto the line of `onto`. */
  const drag = (from: string, onto: string) => {
    fireEvent.dragStart(row(from), { dataTransfer });
    fireEvent.dragOver(row(onto), { dataTransfer });
    fireEvent.drop(row(onto), { dataTransfer });
    fireEvent.dragEnd(screen.getAllByRole('listitem')[0] as HTMLElement, { dataTransfer });
  };
  const menuOf = async (user: ReturnType<typeof userEvent.setup>, label: string) => {
    await user.click(screen.getByRole('button', { name: `Options for ${label}` }));
    return (await screen.findAllByRole('menuitem')).map((item) => item.textContent);
  };
  const fiveRangesOfYear = async (user: ReturnType<typeof userEvent.setup>) => {
    await openColumn(user, 'year');
    const count = screen.getByRole('spinbutton', { name: 'Number of ranges' });
    await user.clear(count);
    await user.type(count, '5');
  };

  it('combines a range with the range next to it into one longer range (issue 545)', async () => {
    const user = userEvent.setup();
    await fiveRangesOfYear(user);
    expect(advancedSwitch()).not.toBeChecked();
    expect(screen.getByTestId('combine-hint')).toHaveTextContent(
      'To make one longer range, drag a range onto the one next to it, or use the menu beside a range.',
    );

    // Only the range next to it: the first and the last have one between them.
    drag('1982 to 2001', '1901 to under 1921');
    expect(rowNames()).toEqual(['1901 to under 1921', '1941 to under 1962', '1982 to 2001']);
    expect(await menuOf(user, '1901 to under 1921')).toEqual(['1941 to under 1962', 'Rename']);
    await user.keyboard('{Escape}');
    expect(await menuOf(user, '1941 to under 1962')).toEqual([
      '1901 to under 1921',
      '1982 to 2001',
      'Rename',
    ]);
    await user.keyboard('{Escape}');

    // The ranges with no rows between two listed ranges are part of the
    // longer range: it runs from the start of the one to the end of the other.
    drag('1941 to under 1962', '1901 to under 1921');
    expect(groupLabels()).toEqual(['1901 to under 1962: 7 rows', '1982 to 2001: 1 row']);
    expect(row('1901 to under 1962')).toHaveTextContent('2 ranges');
    // One longer range has no chips for its parts.
    expect(screen.queryByTestId('value-chip-member')).not.toBeInTheDocument();
    // The ranges with no rows are still counted from the five asked for.
    expect(screen.getAllByRole('note')[1]).toHaveTextContent(
      '2 of the 5 ranges of year have no rows, so they are not listed.',
    );

    // It is one Filter, from the start of the first to the end of the last.
    createDerivedNode.mockClear();
    await user.click(screen.getByRole('button', { name: 'Add 2 to Project' }));
    await vi.waitFor(() => {
      expect(createDerivedNode).toHaveBeenCalledTimes(2);
    });
    expect(createDerivedNode).toHaveBeenNthCalledWith(1, {
      kind: 'filter',
      source_node_id: 'node-1',
      conditions: [
        { column: 'year', operator: 'gte', value: 1901 },
        { column: 'year', operator: 'lt', value: 1962 },
      ],
      logic: 'and',
      name: 'speeches · 1901 to under 1962',
    });
  });

  it('takes a range out from either end, renames and splits a longer range (issue 545)', async () => {
    const user = userEvent.setup();
    await fiveRangesOfYear(user);
    drag('1941 to under 1962', '1901 to under 1921');
    // The last range joins from the menu, and its end is the longer range's end.
    await user.click(screen.getByRole('button', { name: 'Options for 1982 to 2001' }));
    await user.click(await screen.findByRole('menuitem', { name: '1901 to under 1962' }));
    expect(groupLabels()).toEqual(['1901 to 2001: 8 rows']);
    expect(row('1901 to 2001')).toHaveTextContent('3 ranges');

    // Only a range at either end can be taken out: one from the middle would
    // leave a gap.
    expect(await menuOf(user, '1901 to 2001')).toEqual([
      '1901 to under 1921',
      '1982 to 2001',
      'Rename',
      'Split back into its ranges',
    ]);
    await user.click(screen.getByRole('menuitem', { name: '1901 to under 1921' }));
    expect(groupLabels()).toEqual(['1901 to under 1921: 5 rows', '1941 to 2001: 3 rows']);

    // A typed name takes the place of the range's own name; a double click
    // on the name is the mouse's way to it.
    await user.dblClick(within(row('1941 to 2001')).getByTestId('group-name'));
    expect(screen.getByRole('textbox', { name: 'Name of the combined group' })).toHaveValue(
      '1941 to 2001',
    );
    await user.keyboard('After the war{Enter}');
    expect(groupLabels()).toEqual(['1901 to under 1921: 5 rows', 'After the war: 3 rows']);
    expect(row('After the war')).toHaveTextContent('2 ranges');
    // Under a typed name, a chip after the menu still says which range it is.
    expect(within(row('After the war')).getByTestId('group-own')).toHaveTextContent('1941 to 2001');
    // The menu has the way back to the range's own name.
    expect(await menuOf(user, 'After the war')).toEqual([
      '1901 to under 1921',
      '1941 to under 1962',
      '1982 to 2001',
      'Rename',
      'Revert to original name',
      'Split back into its ranges',
    ]);
    await user.click(screen.getByRole('menuitem', { name: 'Revert to original name' }));
    expect(rowNames()).toEqual(['1901 to under 1921', '1941 to 2001']);
    expect(screen.queryByTestId('group-own')).not.toBeInTheDocument();
    await user.dblClick(within(row('1941 to 2001')).getByTestId('group-name'));
    await user.keyboard('After the war{Enter}');

    await user.click(screen.getByRole('button', { name: 'Options for After the war' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Split back into its ranges' }));
    expect(rowNames()).toEqual(['1901 to under 1921', '1941 to under 1962', '1982 to 2001']);
  });

  it('keeps a longer range for the ranges it was made of only (issue 545)', async () => {
    const user = userEvent.setup();
    await fiveRangesOfYear(user);
    drag('1941 to under 1962', '1901 to under 1921');
    expect(rowNames()).toEqual(['1901 to under 1962', '1982 to 2001']);
    // A range that is not combined is named in the same way, and its chip
    // says which range it is.
    await user.dblClick(within(row('1982 to 2001')).getByTestId('group-name'));
    expect(screen.getByRole('textbox', { name: 'Name of the group' })).toHaveValue('1982 to 2001');
    await user.keyboard('Late{Enter}');
    expect(groupLabels()).toEqual(['1901 to under 1962: 7 rows', 'Late: 1 row']);
    expect(within(row('Late')).getByTestId('group-own')).toHaveTextContent('1982 to 2001');

    // Other ranges are other groups: nothing is combined or named in them.
    const size = screen.getByRole('spinbutton', { name: 'Range size' });
    await user.clear(size);
    await user.type(size, '10');
    expect(groupLabels()).toEqual(['1901 to under 1910: 5 rows', '2000 to 2001: 1 row']);

    // The same five ranges again have the longer range again, in Advanced too.
    const count = screen.getByRole('spinbutton', { name: 'Number of ranges' });
    await user.clear(count);
    await user.type(count, '5');
    expect(rowNames()).toEqual(['1901 to under 1962', 'Late']);
    await user.click(advancedSwitch());
    expect(rowNames()).toEqual(['1901 to under 1962', 'Late']);
  });

  it('combines ranges of dates, named by their first and last days (issue 545)', async () => {
    const user = userEvent.setup();
    await openColumn(user, 'date');
    const count = screen.getByRole('spinbutton', { name: 'Number of time ranges' });
    await user.clear(count);
    await user.type(count, '3');
    expect(rowNames()).toEqual(['1996-03-12 to 2006-02-05', '2016-01-03 to 2025-11-28']);

    drag('2016-01-03 to 2025-11-28', '1996-03-12 to 2006-02-05');
    expect(groupLabels()).toEqual(['1996-03-12 to 2025-11-28: 14 rows']);
    expect(screen.getAllByRole('note')[1]).toHaveTextContent(
      '1 of the 3 ranges of date has no rows, so it is not listed.',
    );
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

describe('Group: a second column in Advanced (issue 544)', () => {
  const micros = (moment: number) => moment * 1_000;
  const parties = [
    'Labor',
    'Liberal',
    'Nationals',
    'Greens',
    'Democrats',
    'One Nation',
    'Independent',
    'Country',
  ];
  // What the pair count answers; each test can change it.
  let pairRows: Record<string, unknown>[] = [];

  beforeEach(() => {
    createDerivedNode.mockReset();
    vi.mocked(getDistinctValueColumns).mockReset();
    listed({ party: 8, sitting: 2 });
    pairRows = [];
    sqlRows.answer = (sql) => {
      // The dates run from 12 March 1996 to 28 November 2025.
      if (sql.includes('MIN(') && sql.includes('"date"')) {
        return [{ low: micros(Date.UTC(1996, 2, 12)), high: micros(Date.UTC(2025, 10, 28)) }];
      }
      // The combinations that have rows.
      if (sql.includes('wf_group_1')) return pairRows;
      // Eight parties, most rows first.
      if (sql.includes('"party"')) {
        return parties.map((party, index) => ({ value: party, n: 80 - index * 10 }));
      }
      // Five years at a time from 1995: what the date column suggests alone.
      if (sql.includes('< 23940 THEN -1') && sql.includes('/ 60)')) {
        return [
          { value: 0, n: 30 },
          { value: 6, n: 4 },
        ];
      }
      // Decades from 1990: what it suggests beside eight parties.
      if (sql.includes('< 23880 THEN -1') && sql.includes('/ 120)')) {
        return [
          { value: 0, n: 20 },
          { value: 1, n: 30 },
          { value: 2, n: 25 },
          { value: 3, n: 10 },
        ];
      }
      return undefined;
    };
  });

  const advancedSwitch = () => screen.getByRole('switch', { name: 'Advanced settings' });
  const chooseColumn = async (
    user: ReturnType<typeof userEvent.setup>,
    picker: string,
    name: string,
  ) => {
    await user.click(screen.getByRole('combobox', { name: picker }));
    await user.click(await screen.findByRole('option', { name }));
  };
  const groupLabels = () =>
    screen
      .getAllByRole('listitem')
      .map(
        (item) =>
          `${item.dataset.group ?? ''}: ${within(item).getByTestId('group-rows').textContent}`,
      );
  const andBy = () => within(screen.getByRole('group', { name: 'and by' }));

  it('combines the groups of two columns, each with its own controls', async () => {
    const user = userEvent.setup();
    renderTool(columns);
    await chooseColumn(user, 'Split by column', 'party (8 values)');
    // Basic has one column.
    expect(screen.queryByRole('button', { name: 'Add another column' })).not.toBeInTheDocument();
    expect(groupLabels()).toHaveLength(8);

    await user.click(advancedSwitch());
    // The button is on the Split by row, on the right of the picker: the
    // column it adds is shown on the right.
    const splitByRow = screen.getByRole('group', { name: 'Split by' });
    expect(
      screen
        .getByRole('combobox', { name: 'Split by column' })
        .compareDocumentPosition(
          within(splitByRow).getByRole('button', { name: 'Add another column' }),
        ) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    // One column has the tool's width.
    expect(screen.getByTestId('group-columns')).not.toHaveClass('@4xl/group-columns:grid-cols-2');
    await user.click(screen.getByRole('button', { name: 'Add another column' }));
    // The two columns are side by side where the tool is wide enough, and
    // one above the other where it is not.
    expect(screen.getByTestId('group-columns')).toHaveClass('@4xl/group-columns:grid-cols-2');
    expect(screen.getByTestId('group-columns')).toContainElement(
      screen.getByRole('group', { name: 'Split by' }),
    );
    expect(screen.getByTestId('group-columns')).toContainElement(
      screen.getByRole('group', { name: 'and by' }),
    );
    // Nothing changes until the second column is chosen.
    expect(groupLabels()).toHaveLength(8);
    expect(screen.queryByRole('button', { name: 'Add another column' })).not.toBeInTheDocument();
    // The second picker offers every column but the first's.
    await user.click(andBy().getByRole('combobox', { name: 'and by column' }));
    expect(screen.queryByRole('option', { name: /^party/ })).not.toBeInTheDocument();
    pairRows = [
      { wf_group_1: 'Greens', wf_group_2: 3, n: 2 },
      { wf_group_1: 'Labor', wf_group_2: 0, n: 5 },
      { wf_group_1: 'Labor', wf_group_2: 1, n: 7 },
      { wf_group_1: 'Liberal', wf_group_2: 1, n: 6 },
    ];
    await user.click(screen.getByRole('option', { name: 'date' }));

    // The date column has its own controls. Beside eight parties its
    // suggestion aims for six ranges at most (50 groups together): decades,
    // not the five years it suggests alone.
    expect(andBy().getByRole('radio', { name: 'Ranges starting at' })).toBeChecked();
    expect(andBy().getByRole('spinbutton', { name: 'Range length' })).toHaveValue(10);
    expect(andBy().getByRole('combobox', { name: 'Range length unit' })).toHaveTextContent('years');
    expect(andBy().getByRole('spinbutton', { name: 'Start year' })).toHaveValue(1990);
    expect(
      screen.getByText('One Data Block per combination of the two that has rows.'),
    ).toBeInTheDocument();
    // Only combinations with rows, in the first column's order, then the second's.
    expect(groupLabels()).toEqual([
      'Labor, 1996 to 1999 (4 years): 5 rows',
      'Labor, 2000 to 2009: 7 rows',
      'Liberal, 2000 to 2009: 6 rows',
      'Greens, 2020 to 2025 (6 years): 2 rows',
    ]);
    expect(screen.getByText('Groups (4 of 4 ticked)')).toBeInTheDocument();

    // Each Data Block is a Filter on both columns.
    await user.click(screen.getByRole('button', { name: 'Add 4 to Project' }));
    await vi.waitFor(() => {
      expect(createDerivedNode).toHaveBeenCalledTimes(4);
    });
    expect(createDerivedNode).toHaveBeenNthCalledWith(1, {
      kind: 'filter',
      source_node_id: 'node-1',
      conditions: [
        { column: 'party', operator: 'eq', value: 'Labor' },
        { column: 'date', operator: 'gte', value: '1990-01-01T00:00:00Z' },
        { column: 'date', operator: 'lt', value: '2000-01-01T00:00:00Z' },
      ],
      logic: 'and',
      name: 'speeches · Labor, 1996 to 1999 (4 years)',
    });
  });

  it('hides the second column in Basic without using it, and brings it back', async () => {
    const user = userEvent.setup();
    renderTool(columns);
    await chooseColumn(user, 'Split by column', 'party (8 values)');
    await user.click(advancedSwitch());
    await user.click(screen.getByRole('button', { name: 'Add another column' }));
    pairRows = [{ wf_group_1: 'Labor', wf_group_2: 1, n: 7 }];
    await chooseColumn(user, 'and by column', 'date');
    expect(groupLabels()).toEqual(['Labor, 2000 to 2009: 7 rows']);

    await user.click(advancedSwitch());
    expect(screen.queryByRole('group', { name: 'and by' })).not.toBeInTheDocument();
    expect(groupLabels()).toHaveLength(8);
    expect(groupLabels()[0]).toBe('Labor: 80 rows');

    await user.click(advancedSwitch());
    expect(andBy().getByRole('combobox', { name: 'and by column' })).toHaveTextContent('date');
    expect(groupLabels()).toEqual(['Labor, 2000 to 2009: 7 rows']);

    // Removing it goes back to one column, with the link to add one again.
    await user.click(andBy().getByRole('button', { name: 'Remove the second column' }));
    expect(screen.queryByRole('group', { name: 'and by' })).not.toBeInTheDocument();
    expect(groupLabels()).toHaveLength(8);
    expect(screen.getByRole('button', { name: 'Add another column' })).toBeInTheDocument();
  });

  it("shortens the first column's suggestion when the second is settled", async () => {
    const user = userEvent.setup();
    renderTool(columns);
    await chooseColumn(user, 'Split by column', 'date');
    // Alone: five years at a time.
    expect(screen.getByRole('spinbutton', { name: 'Range length' })).toHaveValue(5);
    await user.click(advancedSwitch());
    await user.click(screen.getByRole('button', { name: 'Add another column' }));
    pairRows = [
      { wf_group_1: 0, wf_group_2: 'Liberal', n: 3 },
      { wf_group_1: 0, wf_group_2: 'Labor', n: 4 },
      { wf_group_1: 3, wf_group_2: 'Labor', n: 1 },
    ];
    await chooseColumn(user, 'and by column', 'party (8 values)');

    // Beside eight parties: decades.
    const length = screen.getByRole('spinbutton', { name: 'Range length' });
    expect(length).toHaveValue(10);
    expect(screen.getByRole('spinbutton', { name: 'Start year' })).toHaveValue(1990);
    // Within a decade, the parties in their own order: Labor has the most rows.
    expect(groupLabels()).toEqual([
      '1996 to 1999 (4 years), Labor: 4 rows',
      '1996 to 1999 (4 years), Liberal: 3 rows',
      '2020 to 2025 (6 years), Labor: 1 row',
    ]);
    // A typed length is kept as typed.
    await user.clear(length);
    await user.type(length, '5');
    expect(length).toHaveValue(5);
    expect(screen.getByRole('spinbutton', { name: 'Start year' })).toHaveValue(1995);
  });

  it('combines no ranges beside a second column (issue 545)', async () => {
    const user = userEvent.setup();
    renderTool(columns);
    await chooseColumn(user, 'Split by column', 'date');
    // Alone, the two ranges of five years are combined in the list.
    expect(groupLabels()).toEqual(['1996 to 1999 (4 years): 30 rows', '2025 (1 year): 4 rows']);
    await user.click(screen.getByRole('button', { name: 'Options for 2025 (1 year)' }));
    await user.click(await screen.findByRole('menuitem', { name: '1996 to 1999 (4 years)' }));
    expect(groupLabels()).toEqual(['1996 to 2025: 34 rows']);

    await user.click(advancedSwitch());
    await user.click(screen.getByRole('button', { name: 'Add another column' }));
    pairRows = [
      { wf_group_1: 0, wf_group_2: 'Labor', n: 4 },
      { wf_group_1: 6, wf_group_2: 'Labor', n: 1 },
    ];
    await chooseColumn(user, 'and by column', 'party (8 values)');
    // Five years at a time again, as alone.
    const length = screen.getByRole('spinbutton', { name: 'Range length' });
    await user.clear(length);
    await user.type(length, '5');
    expect(screen.getByRole('spinbutton', { name: 'Start year' })).toHaveValue(1995);

    // The list holds combinations of the two columns: its lines are not
    // dragged, and the ranges are each their own group.
    expect(groupLabels()).toEqual([
      '1996 to 1999 (4 years), Labor: 4 rows',
      '2025 (1 year), Labor: 1 row',
    ]);
    // They can be named, and that is all their menu offers.
    expect(screen.getByTestId('combine-hint')).toHaveTextContent(
      /^Double-click a name to change it\.$/,
    );
    expect(screen.getAllByRole('listitem')[0]).not.toHaveAttribute('draggable');
    await user.click(
      screen.getByRole('button', { name: 'Options for 1996 to 1999 (4 years), Labor' }),
    );
    expect((await screen.findAllByRole('menuitem')).map((item) => item.textContent)).toEqual([
      'Rename',
    ]);
    await user.keyboard('{Escape}');
    // The second column's values have their chips above the list.
    expect(screen.getByRole('group', { name: 'Values of party' })).toBeInTheDocument();

    // Without the second column the longer range is back.
    await user.click(screen.getByRole('button', { name: 'Remove the second column' }));
    expect(groupLabels()).toEqual(['1996 to 2025: 34 rows']);
  });

  it('says what was counted when the combinations are more than 50', async () => {
    const user = userEvent.setup();
    renderTool(columns);
    await chooseColumn(user, 'Split by column', 'party (8 values)');
    await user.click(advancedSwitch());
    await user.click(screen.getByRole('button', { name: 'Add another column' }));
    pairRows = Array.from({ length: 61 }, (_, index) => ({
      wf_group_1: `party ${String(index)}`,
      wf_group_2: 1,
      n: 1,
    }));
    await chooseColumn(user, 'and by column', 'date');

    expect(screen.queryByRole('listitem')).not.toBeInTheDocument();
    expect(
      screen.getByText(
        '61 groups (8 values of party × 4 ranges of date). Group adds at most 50 Data Blocks at a time. Use longer ranges, or use Filter first to keep only the values or dates you need.',
      ),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Add to Project' })).toBeDisabled();
  });

  it("counts the group of empty cells for the other column's suggestion", async () => {
    const answer = sqlRows.answer;
    sqlRows.answer = (sql) => {
      if (sql.includes('MIN("year")')) return [{ low: 1, high: 6 }];
      const rows = answer(sql);
      // Some rows have no party: a ninth group, which the picker's number
      // of values leaves out.
      return rows && sql.includes('"party"') && !sql.includes('wf_group_1')
        ? [...rows, { value: null, n: 3 }]
        : rows;
    };
    const user = userEvent.setup();
    renderTool(columns);
    await chooseColumn(user, 'Split by column', 'party (8 values)');
    await user.click(advancedSwitch());
    await user.click(screen.getByRole('button', { name: 'Add another column' }));
    await chooseColumn(user, 'and by column', 'year');

    // Nine groups of party leave room for five ranges, not the six that
    // eight would: the years 1 to 6 go in twos.
    expect(andBy().getByRole('spinbutton', { name: 'Range size' })).toHaveValue(2);
    expect(andBy().getByRole('spinbutton', { name: 'Start value' })).toHaveValue(0);
  });

  it("counts combined values once for the other column's suggestion (issue 545)", async () => {
    const user = userEvent.setup();
    renderTool(columns);
    await chooseColumn(user, 'Split by column', 'party (8 values)');
    await user.click(advancedSwitch());
    await user.click(screen.getByRole('button', { name: 'Add another column' }));
    await chooseColumn(user, 'and by column', 'date');
    // Beside eight parties: decades.
    expect(andBy().getByRole('spinbutton', { name: 'Range length' })).toHaveValue(10);

    // Two parties as one group leave seven, and room for seven ranges: five
    // years at a time.
    await user.click(screen.getByRole('button', { name: 'Options for Liberal' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Labor' }));
    expect(andBy().getByRole('spinbutton', { name: 'Range length' })).toHaveValue(5);
    expect(andBy().getByRole('spinbutton', { name: 'Start year' })).toHaveValue(1995);
  });
});

describe('Group: groups combined into one, in the list of groups (issue 545)', () => {
  // What the pair count answers; each test can change it.
  let pairRows: Record<string, unknown>[] = [];

  beforeEach(() => {
    createDerivedNode.mockReset();
    vi.mocked(getDistinctValueColumns).mockReset();
    listed({ party: 5, sitting: 2 });
    pairRows = [];
    sqlRows.answer = (sql) => {
      if (sql.includes('wf_group_1')) return pairRows;
      // Four parties, most rows first, and some rows with none.
      if (sql.includes('"party"')) {
        return [
          { value: 'Labor', n: 40 },
          { value: 'Liberal', n: 30 },
          { value: 'Nationals', n: 20 },
          { value: 'Greens', n: 10 },
          { value: null, n: 5 },
        ];
      }
      if (sql.includes('"sitting"')) {
        return [
          { value: true, n: 60 },
          { value: false, n: 45 },
        ];
      }
      return undefined;
    };
  });

  const advancedSwitch = () => screen.getByRole('switch', { name: 'Advanced settings' });
  const chooseColumn = async (
    user: ReturnType<typeof userEvent.setup>,
    picker: string,
    name: string,
  ) => {
    await user.click(screen.getByRole('combobox', { name: picker }));
    await user.click(await screen.findByRole('option', { name }));
  };
  const groupLabels = () =>
    screen
      .getAllByRole('listitem')
      .map(
        (item) =>
          `${item.dataset.group ?? ''}: ${within(item).getByTestId('group-rows').textContent}`,
      );
  /** A chip's name: a combined group is a box named by its label, with its values inside. */
  const chipName = (item: HTMLElement) => item.getAttribute('aria-label') ?? item.textContent;
  /** The chips of a column's values, shown beside a second column. */
  const chips = (column: string) =>
    within(screen.getByRole('group', { name: `Values of ${column}` }))
      .getAllByTestId('value-chip')
      .map(chipName);
  /** The line of one group in the list of groups. */
  const row = (label: string) => {
    const found = screen.getAllByRole('listitem').find((item) => item.dataset.group === label);
    if (!found) throw new Error(`No group ${label}`);
    return found;
  };
  const rowNames = () => screen.getAllByRole('listitem').map((item) => item.dataset.group);
  /** The values shown on a combined group's line. */
  const membersOf = (label: string) =>
    within(row(label))
      .getAllByTestId('value-chip-member')
      .map((member) => member.textContent);
  /** Combines `value` with `other` from the keyboard route: the group's menu. */
  const combine = async (
    user: ReturnType<typeof userEvent.setup>,
    value: string,
    other: string,
  ) => {
    await user.click(screen.getByRole('button', { name: `Options for ${value}` }));
    expect(await screen.findByText('Combine with…')).toBeInTheDocument();
    await user.click(screen.getByRole('menuitem', { name: other }));
  };
  const dataTransfer = { setData: vi.fn(), effectAllowed: 'none', dropEffect: 'none' };
  /** Drags the line of `from` onto the line of `onto`. */
  const drag = (from: string, onto: string) => {
    fireEvent.dragStart(row(from), { dataTransfer });
    fireEvent.dragOver(row(onto), { dataTransfer });
    fireEvent.drop(row(onto), { dataTransfer });
    fireEvent.dragEnd(screen.getAllByRole('listitem')[0] as HTMLElement, { dataTransfer });
  };

  it('combines two values from a line menu, in Basic, with no separate chips', async () => {
    const user = userEvent.setup();
    renderTool(columns);
    await chooseColumn(user, 'Split by column', 'party (5 values)');

    // The list is where groups are combined: there is no strip of chips.
    expect(advancedSwitch()).not.toBeChecked();
    expect(screen.queryByRole('group', { name: 'Values of party' })).not.toBeInTheDocument();
    expect(screen.getByTestId('combine-hint')).toHaveTextContent(
      'To make one group of several values, drag one onto another, or use the menu beside a value.',
    );
    // The group of empty cells is not combined or dragged: its menu only renames.
    await user.click(screen.getByRole('button', { name: 'Options for (empty)' }));
    expect((await screen.findAllByRole('menuitem')).map((item) => item.textContent)).toEqual([
      'Rename',
    ]);
    expect(screen.queryByText('Combine with…')).not.toBeInTheDocument();
    await user.keyboard('{Escape}');
    expect(row('(empty)')).not.toHaveAttribute('draggable');
    // The menu offers every other value, and a name.
    await user.click(screen.getByRole('button', { name: 'Options for Nationals' }));
    expect((await screen.findAllByRole('menuitem')).map((item) => item.textContent)).toEqual([
      'Labor',
      'Liberal',
      'Greens',
      'Rename',
    ]);
    await user.click(screen.getByRole('menuitem', { name: 'Liberal' }));

    expect(groupLabels()).toEqual([
      'Labor: 40 rows',
      'Liberal + Nationals: 50 rows',
      'Greens: 10 rows',
      '(empty): 5 rows',
    ]);
    // The combined group's line holds a chip for each of its values, so it
    // reads as a combination however long the names are.
    expect(membersOf('Liberal + Nationals')).toEqual(['Liberal', 'Nationals']);
    expect(row('Liberal + Nationals')).toHaveTextContent('2 values');
    expect(screen.getByTestId('combine-hint')).toHaveTextContent(
      'The × beside a value in a group takes that value out.',
    );
    // Its tick box is named by the group and unticks it.
    await user.click(screen.getByRole('checkbox', { name: 'Liberal + Nationals' }));
    expect(screen.getByRole('button', { name: 'Add 3 to Project' })).toBeInTheDocument();
    await user.click(screen.getByRole('checkbox', { name: 'Liberal + Nationals' }));

    // The combined group is one Filter with "is one of".
    await user.click(screen.getByRole('button', { name: 'Add 4 to Project' }));
    await vi.waitFor(() => {
      expect(createDerivedNode).toHaveBeenCalledTimes(4);
    });
    expect(createDerivedNode).toHaveBeenNthCalledWith(2, {
      kind: 'filter',
      source_node_id: 'node-1',
      conditions: [{ column: 'party', operator: 'in', value: ['Liberal', 'Nationals'] }],
      logic: 'and',
      name: 'speeches · Liberal + Nationals',
    });
  });

  it('combines a line dropped onto another', async () => {
    const user = userEvent.setup();
    renderTool(columns);
    await chooseColumn(user, 'Split by column', 'party (5 values)');

    drag('Greens', 'Labor');
    // Named in the column's order, and listed where Labor was.
    expect(rowNames()).toEqual(['Labor + Greens', 'Liberal', 'Nationals', '(empty)']);
    expect(groupLabels()[0]).toBe('Labor + Greens: 50 rows');

    // A third value dropped onto the combined group joins it.
    drag('Nationals', 'Labor + Greens');
    expect(rowNames()).toEqual(['Labor + Nationals + Greens', 'Liberal', '(empty)']);

    // A line dropped on itself or on the group of empty cells, and a drop
    // with nothing dragged, change nothing.
    drag('Liberal', 'Liberal');
    drag('Liberal', '(empty)');
    fireEvent.drop(row('Liberal'), { dataTransfer });
    expect(rowNames()).toEqual(['Labor + Nationals + Greens', 'Liberal', '(empty)']);
  });

  it('opens a menu on a click that came without a pointer press, as in Safari after a drag', async () => {
    const user = userEvent.setup();
    renderTool(columns);
    await chooseColumn(user, 'Split by column', 'party (5 values)');
    drag('Greens', 'Labor');

    // Safari sends "mouse down" and "click" for the first press after a drag,
    // and no "pointer down", which is what opens the menu (WebKit bug 202287).
    fireEvent.click(screen.getByRole('button', { name: 'Options for Labor + Greens' }));
    expect(await screen.findByRole('menuitem', { name: 'Rename' })).toBeInTheDocument();
    await user.keyboard('{Escape}');
    // An ordinary click opens it once, and does not close it again.
    await user.click(screen.getByRole('button', { name: 'Options for Labor + Greens' }));
    expect(await screen.findByRole('menuitem', { name: 'Rename' })).toBeInTheDocument();
  });

  it('renames a combined group and splits it back', async () => {
    const user = userEvent.setup();
    renderTool(columns);
    await chooseColumn(user, 'Split by column', 'party (5 values)');
    await combine(user, 'Nationals', 'Liberal');

    // The line leads with the name the group has from its values, before the
    // number of values.
    expect(within(row('Liberal + Nationals')).getByTestId('group-name')).toHaveTextContent(
      'Liberal + Nationals',
    );
    expect(row('Liberal + Nationals')).toHaveTextContent(/^Liberal \+ Nationals2 values/);
    expect(screen.getByTestId('combine-hint')).toHaveTextContent(
      'Double-click a name to change it.',
    );

    await user.click(screen.getByRole('button', { name: 'Options for Liberal + Nationals' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Rename' }));
    // The box starts with the name the group has, selected: typing replaces it.
    const name = screen.getByRole('textbox', { name: 'Name of the combined group' });
    expect(name).toHaveValue('Liberal + Nationals');
    expect(name).toHaveFocus();
    await user.keyboard('Coalition{Enter}');
    expect(rowNames()).toEqual(['Labor', 'Coalition', 'Greens', '(empty)']);
    expect(groupLabels()[1]).toBe('Coalition: 50 rows');
    // The line shows its name and still shows which values it holds.
    expect(within(row('Coalition')).getByTestId('group-name')).toHaveTextContent('Coalition');
    expect(membersOf('Coalition')).toEqual(['Liberal', 'Nationals']);

    // A typed name is there to edit, and Escape leaves it as it was.
    await user.click(screen.getByRole('button', { name: 'Options for Coalition' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Rename' }));
    expect(screen.getByRole('textbox', { name: 'Name of the combined group' })).toHaveValue(
      'Coalition',
    );
    await user.type(
      screen.getByRole('textbox', { name: 'Name of the combined group' }),
      'x{Escape}',
    );
    expect(rowNames()).toEqual(['Labor', 'Coalition', 'Greens', '(empty)']);

    // An emptied name gives the group its values' names again.
    await user.click(screen.getByRole('button', { name: 'Options for Coalition' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Rename' }));
    await user.clear(screen.getByRole('textbox', { name: 'Name of the combined group' }));
    await user.keyboard('{Enter}');
    expect(rowNames()).toEqual(['Labor', 'Liberal + Nationals', 'Greens', '(empty)']);

    // A double click on the name renames it too. The name it has from its
    // values, left as it is, is no name of its own: it still follows them.
    await user.dblClick(within(row('Liberal + Nationals')).getByTestId('group-name'));
    expect(screen.getByRole('textbox', { name: 'Name of the combined group' })).toHaveValue(
      'Liberal + Nationals',
    );
    await user.keyboard('{Enter}');
    await combine(user, 'Greens', 'Liberal + Nationals');
    expect(rowNames()).toEqual(['Labor', 'Liberal + Nationals + Greens', '(empty)']);
    await user.dblClick(within(row('Liberal + Nationals + Greens')).getByTestId('group-name'));
    await user.keyboard('Others{Enter}');
    expect(rowNames()).toEqual(['Labor', 'Others', '(empty)']);

    await user.click(screen.getByRole('button', { name: 'Options for Others' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Split back into its values' }));
    expect(rowNames()).toEqual(['Labor', 'Liberal', 'Nationals', 'Greens', '(empty)']);
  });

  it('takes one value out of a combined group, by its × or from the menu', async () => {
    const user = userEvent.setup();
    renderTool(columns);
    await chooseColumn(user, 'Split by column', 'party (5 values)');
    await combine(user, 'Nationals', 'Liberal');
    await combine(user, 'Greens', 'Liberal + Nationals');
    await user.click(
      screen.getByRole('button', { name: 'Options for Liberal + Nationals + Greens' }),
    );
    await user.click(await screen.findByRole('menuitem', { name: 'Rename' }));
    expect(screen.getByRole('textbox', { name: 'Name of the combined group' })).toHaveFocus();
    await user.keyboard('Others{Enter}');
    expect(rowNames()).toEqual(['Labor', 'Others', '(empty)']);
    expect(membersOf('Others')).toEqual(['Liberal', 'Nationals', 'Greens']);

    // The × of one value takes only that value out; the rest keep their name.
    await user.click(screen.getByRole('button', { name: 'Take Nationals out of the group' }));
    expect(membersOf('Others')).toEqual(['Liberal', 'Greens']);
    expect(groupLabels()).toEqual([
      'Labor: 40 rows',
      'Others: 40 rows',
      'Nationals: 20 rows',
      '(empty): 5 rows',
    ]);

    // The menu lists the values to take out, for the keyboard. A group left
    // with one value is that value again.
    await user.click(screen.getByRole('button', { name: 'Options for Others' }));
    expect(await screen.findByText('Take out…')).toBeInTheDocument();
    expect(screen.getAllByRole('menuitem').map((item) => item.textContent)).toEqual([
      'Labor',
      'Nationals',
      'Liberal',
      'Greens',
      'Rename',
      'Revert to original name',
      'Split back into its values',
    ]);
    await user.click(screen.getByRole('menuitem', { name: 'Greens' }));
    expect(rowNames()).toEqual(['Labor', 'Liberal', 'Nationals', 'Greens', '(empty)']);
  });

  it('names a group that is not combined, and shows the value it is', async () => {
    const user = userEvent.setup();
    renderTool(columns);
    await chooseColumn(user, 'Split by column', 'party (5 values)');

    // A double click on the name of any line: the box starts with the name.
    await user.dblClick(within(row('Liberal')).getByTestId('group-name'));
    expect(screen.getByRole('textbox', { name: 'Name of the group' })).toHaveValue('Liberal');
    await user.keyboard('Libs{Enter}');
    expect(groupLabels()[1]).toBe('Libs: 30 rows');
    // The value it is follows the name and the menu, as a chip with no ×.
    expect(within(row('Libs')).getByTestId('group-own')).toHaveTextContent('Liberal');
    expect(row('Libs')).toHaveTextContent(/^LibsLiberal30 rows$/);
    expect(
      screen.queryByRole('button', { name: 'Take Liberal out of the group' }),
    ).not.toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: 'Libs' })).toBeChecked();

    // The group of empty cells is named from its menu, the keyboard's way.
    await user.click(screen.getByRole('button', { name: 'Options for (empty)' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Rename' }));
    expect(screen.getByRole('textbox', { name: 'Name of the group' })).toHaveFocus();
    await user.keyboard('No party{Enter}');
    expect(rowNames()).toEqual(['Labor', 'Libs', 'Nationals', 'Greens', 'No party']);
    expect(within(row('No party')).getByTestId('group-own')).toHaveTextContent('(empty)');

    // Combined, it is the value it is; split back, it has its name again.
    drag('Libs', 'Nationals');
    expect(rowNames()).toEqual(['Labor', 'Liberal + Nationals', 'Greens', 'No party']);
    expect(membersOf('Liberal + Nationals')).toEqual(['Liberal', 'Nationals']);
    await user.click(screen.getByRole('button', { name: 'Options for Liberal + Nationals' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Split back into its values' }));
    expect(rowNames()).toEqual(['Labor', 'Libs', 'Nationals', 'Greens', 'No party']);

    // Under a typed name the menu has the way back to the group's own.
    await user.click(screen.getByRole('button', { name: 'Options for No party' }));
    expect((await screen.findAllByRole('menuitem')).map((item) => item.textContent)).toEqual([
      'Rename',
      'Revert to original name',
    ]);
    await user.click(screen.getByRole('menuitem', { name: 'Revert to original name' }));
    expect(rowNames()).toEqual(['Labor', 'Libs', 'Nationals', 'Greens', '(empty)']);
    expect(within(row('(empty)')).queryByTestId('group-own')).not.toBeInTheDocument();
    // So has an emptied box, and the group's own name typed again.
    await user.dblClick(within(row('Nationals')).getByTestId('group-name'));
    await user.keyboard('Nats{Enter}');
    await user.dblClick(within(row('Nats')).getByTestId('group-name'));
    await user.keyboard('{Backspace}{Enter}');
    expect(rowNames()).toEqual(['Labor', 'Libs', 'Nationals', 'Greens', '(empty)']);

    // The Data Block has the typed name, and is the same Filter.
    await user.click(screen.getByRole('button', { name: 'Add 5 to Project' }));
    await vi.waitFor(() => {
      expect(createDerivedNode).toHaveBeenCalledTimes(5);
    });
    expect(createDerivedNode).toHaveBeenNthCalledWith(2, {
      kind: 'filter',
      source_node_id: 'node-1',
      conditions: [{ column: 'party', operator: 'eq', value: 'Liberal' }],
      logic: 'and',
      name: 'speeches · Libs',
    });
  });

  it('keeps the combinations in Basic and in Advanced', async () => {
    const user = userEvent.setup();
    renderTool(columns);
    await chooseColumn(user, 'Split by column', 'party (5 values)');
    await combine(user, 'Nationals', 'Liberal');
    expect(groupLabels()).toHaveLength(4);

    // Advanced shows the same list, with the same group combined.
    await user.click(advancedSwitch());
    expect(screen.queryByRole('group', { name: 'Values of party' })).not.toBeInTheDocument();
    expect(groupLabels()[1]).toBe('Liberal + Nationals: 50 rows');
    await user.click(advancedSwitch());
    expect(groupLabels()[1]).toBe('Liberal + Nationals: 50 rows');
  });

  it('combines values of either column beside a second column', async () => {
    const user = userEvent.setup();
    renderTool(columns);
    await chooseColumn(user, 'Split by column', 'party (5 values)');
    await user.click(advancedSwitch());
    await user.click(screen.getByRole('button', { name: 'Add another column' }));
    pairRows = [
      { wf_group_1: 'Labor', wf_group_2: true, n: 3 },
      { wf_group_1: 'Liberal', wf_group_2: true, n: 2 },
      { wf_group_1: 'Nationals', wf_group_2: false, n: 4 },
      { wf_group_1: 'Nationals', wf_group_2: true, n: 1 },
    ];
    await chooseColumn(user, 'and by column', 'sitting (2 values)');
    // A true/false column has chips too.
    expect(chips('sitting')).toEqual(['true', 'false']);
    expect(groupLabels()).toEqual([
      'Labor, true: 3 rows',
      'Liberal, true: 2 rows',
      'Nationals, true: 1 row',
      'Nationals, false: 4 rows',
    ]);

    // A value is named in its chip, and the combinations are named after it.
    await user.dblClick(
      within(screen.getByRole('group', { name: 'Values of party' })).getAllByTestId(
        'group-name',
      )[0] as HTMLElement,
    );
    await user.keyboard('ALP{Enter}');
    expect(chips('party')).toEqual(['ALP', 'Liberal', 'Nationals', 'Greens']);
    expect(
      within(screen.getByRole('group', { name: 'ALP' })).getByTestId('group-own'),
    ).toHaveTextContent('Labor');
    expect(groupLabels()[0]).toBe('ALP, true: 3 rows');
    await user.click(screen.getByRole('button', { name: 'Options for ALP' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Revert to original name' }));
    expect(groupLabels()[0]).toBe('Labor, true: 3 rows');

    await combine(user, 'Nationals', 'Liberal');
    expect(groupLabels()).toEqual([
      'Labor, true: 3 rows',
      'Liberal + Nationals, true: 3 rows',
      'Liberal + Nationals, false: 4 rows',
    ]);

    await user.click(screen.getByRole('button', { name: 'Add 3 to Project' }));
    await vi.waitFor(() => {
      expect(createDerivedNode).toHaveBeenCalledTimes(3);
    });
    expect(createDerivedNode).toHaveBeenNthCalledWith(3, {
      kind: 'filter',
      source_node_id: 'node-1',
      conditions: [
        { column: 'party', operator: 'in', value: ['Liberal', 'Nationals'] },
        { column: 'sitting', operator: 'eq', value: 'false' },
      ],
      logic: 'and',
      name: 'speeches · Liberal + Nationals, false',
    });
  });

  it("names a combination of two columns' groups in the list, which is not dragged", async () => {
    const user = userEvent.setup();
    renderTool(columns);
    await chooseColumn(user, 'Split by column', 'party (5 values)');
    await user.click(advancedSwitch());
    await user.click(screen.getByRole('button', { name: 'Add another column' }));
    pairRows = [
      { wf_group_1: 'Labor', wf_group_2: true, n: 3 },
      { wf_group_1: 'Liberal', wf_group_2: true, n: 2 },
      { wf_group_1: 'Nationals', wf_group_2: false, n: 4 },
      { wf_group_1: 'Nationals', wf_group_2: true, n: 1 },
    ];
    await chooseColumn(user, 'and by column', 'sitting (2 values)');

    // A combination is not dragged, and its menu has nothing to combine it with.
    expect(row('Labor, true')).not.toHaveAttribute('draggable');
    await user.click(screen.getByRole('button', { name: 'Options for Labor, true' }));
    expect((await screen.findAllByRole('menuitem')).map((item) => item.textContent)).toEqual([
      'Rename',
    ]);
    await user.keyboard('{Escape}');
    expect(screen.getByTestId('combine-hint')).toHaveTextContent(
      /^Double-click a name to change it\.$/,
    );

    // A double click on its name: the box starts with the name, and the
    // typed name is bold, with the combination it is after it.
    await user.dblClick(within(row('Labor, true')).getByTestId('group-name'));
    expect(screen.getByRole('textbox', { name: 'Name of the group' })).toHaveValue('Labor, true');
    await user.keyboard('Labor at work{Enter}');
    expect(groupLabels()[0]).toBe('Labor at work: 3 rows');
    expect(within(row('Labor at work')).getByTestId('group-name')).toHaveClass('font-semibold');
    expect(within(row('Liberal, true')).getByTestId('group-name')).not.toHaveClass('font-semibold');
    expect(within(row('Labor at work')).getByTestId('group-own')).toHaveTextContent('Labor, true');
    expect(screen.getByRole('checkbox', { name: 'Labor at work' })).toBeChecked();
    expect(screen.getByText('Groups (4 of 4 ticked)')).toBeInTheDocument();

    // It stays while other values are combined, and a combination of a
    // combined group is named in the same way.
    await combine(user, 'Nationals', 'Liberal');
    expect(rowNames()).toEqual([
      'Labor at work',
      'Liberal + Nationals, true',
      'Liberal + Nationals, false',
    ]);
    await user.click(
      screen.getByRole('button', { name: 'Options for Liberal + Nationals, false' }),
    );
    await user.click(await screen.findByRole('menuitem', { name: 'Rename' }));
    expect(screen.getByRole('textbox', { name: 'Name of the group' })).toHaveFocus();
    await user.keyboard('Coalition away{Enter}');
    expect(rowNames()[2]).toBe('Coalition away');

    // Split back and combined again, the values are a new group: it does not
    // take the name of the one that is gone.
    await user.click(screen.getByRole('button', { name: 'Options for Liberal + Nationals' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Split back into its values' }));
    await combine(user, 'Nationals', 'Liberal');
    expect(rowNames()).toEqual([
      'Labor at work',
      'Liberal + Nationals, true',
      'Liberal + Nationals, false',
    ]);

    // The Data Block has the typed name, and is the same Filter.
    await user.click(screen.getByRole('button', { name: 'Add 3 to Project' }));
    await vi.waitFor(() => {
      expect(createDerivedNode).toHaveBeenCalledTimes(3);
    });
    expect(createDerivedNode).toHaveBeenNthCalledWith(1, {
      kind: 'filter',
      source_node_id: 'node-1',
      conditions: [
        { column: 'party', operator: 'eq', value: 'Labor' },
        { column: 'sitting', operator: 'eq', value: 'true' },
      ],
      logic: 'and',
      name: 'speeches · Labor at work',
    });

    // The menu has the way back to the combination's own name.
    await user.click(screen.getByRole('button', { name: 'Options for Labor at work' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Revert to original name' }));
    expect(rowNames()[0]).toBe('Labor, true');

    // Another second column has other combinations: the names are not kept.
    await user.dblClick(within(row('Labor, true')).getByTestId('group-name'));
    await user.keyboard('Labor at work{Enter}');
    await user.click(screen.getByRole('button', { name: 'Remove the second column' }));
    await user.click(screen.getByRole('button', { name: 'Add another column' }));
    await chooseColumn(user, 'and by column', 'sitting (2 values)');
    expect(rowNames()[0]).toBe('Labor, true');
  });
});
