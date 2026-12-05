import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { DateDay, Field, Int64, TimestampMicrosecond, Utf8 } from 'apache-arrow';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getDistinctValueColumns } from '@/api';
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
vi.mock('../../builder/BuilderToolCard', () => ({
  BuilderToolCard: ({ children }: { children: ReactNode }) => <div>{children}</div>,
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

describe('Group: ranges of a date column (Chao, 4 Dec 2026)', () => {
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
      // One year at a time from the first year in the data, 1996.
      if (sql.includes('< 23952 THEN -1') && sql.includes('/ 12)')) {
        return [
          { value: 0, n: 30 },
          { value: 29, n: 4 },
        ];
      }
      // Every 5 years from 1990: two rows before the start.
      if (sql.includes('< 23880 THEN -1') && sql.includes('/ 60)')) {
        return [
          { value: -1, n: 2 },
          { value: 1, n: 16 },
          { value: 7, n: 3 },
        ];
      }
      // Every 6 hours from midnight on the posts' first day.
      if (sql.includes('"posted"') && sql.includes('/ 360)')) {
        return [
          { value: 1, n: 7 },
          { value: 11, n: 2 },
        ];
      }
      // Three equal time ranges.
      if (sql.includes('ELSE 2 END')) {
        return [
          { value: 0, n: 5 },
          { value: 2, n: 9 },
        ];
      }
      return undefined;
    };
  });

  const chooseColumn = async (user: ReturnType<typeof userEvent.setup>, name: string) => {
    renderTool(datedColumns);
    await user.click(screen.getByRole('combobox', { name: 'Split by column' }));
    await user.click(await screen.findByRole('option', { name }));
  };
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

  it('makes one Data Block per year until the ranges are changed', async () => {
    const user = userEvent.setup();
    await chooseColumn(user, 'date');

    expect(screen.getByRole('radio', { name: 'Ranges starting at' })).toBeChecked();
    expect(
      screen.getByRole('radio', { name: /Split the full range into .* equal time ranges/ }),
    ).not.toBeChecked();
    // The ranges start in the first year of the data.
    expect(screen.getByRole('spinbutton', { name: 'Start year' })).toHaveValue(1996);
    expect(screen.getByRole('combobox', { name: 'Start month' })).toHaveTextContent('January');
    expect(screen.getByRole('spinbutton', { name: 'Range length' })).toHaveValue(1);
    expect(screen.getByRole('combobox', { name: 'Range length unit' })).toHaveTextContent('year');
    expect(screen.getByRole('note')).toHaveTextContent(
      'The dates run from 1996-03-12 to 2025-11-28. Dates before the start form one group.',
    );
    expect(groupLabels()).toEqual(['1996: 30 rows', '2025: 4 rows']);
    // The former Year, Year and month and Day choices are lengths of 1 now.
    expect(screen.queryByRole('radio', { name: 'Year' })).not.toBeInTheDocument();
  });

  it('puts the dates before a typed start in one group and ends the last range at the data', async () => {
    const user = userEvent.setup();
    await chooseColumn(user, 'date');
    const startYear = screen.getByRole('spinbutton', { name: 'Start year' });
    const length = screen.getByRole('spinbutton', { name: 'Range length' });
    await user.clear(startYear);
    // The box can be emptied to type another year; nothing is listed meanwhile.
    expect(startYear).toHaveValue(null);
    expect(screen.queryByRole('listitem')).not.toBeInTheDocument();
    await user.type(startYear, '1990');
    await user.clear(length);
    await user.type(length, '5');

    expect(screen.getByRole('combobox', { name: 'Range length unit' })).toHaveTextContent('years');
    // 2025 to 2029 holds dates up to November 2025 only.
    expect(groupLabels()).toEqual(['Before 1990: 2 rows', '1995 to 1999: 16 rows', '2025: 3 rows']);
  });

  it('offers hours and minutes only for a column with a time of day', async () => {
    const user = userEvent.setup();
    await chooseColumn(user, 'date');
    expect(await unitNames(user)).toEqual(['year', 'month', 'week', 'day']);
  });

  it('starts shorter ranges on a day and, for hours and minutes, at a time', async () => {
    const user = userEvent.setup();
    await chooseColumn(user, 'posted');
    expect(screen.getByRole('note')).toHaveTextContent(
      'The dates run from 2024-01-05 09:13 to 2024-01-07 22:40.',
    );
    expect(await unitNames(user)).toEqual(['year', 'month', 'week', 'day', 'hour', 'minute']);
    expect(screen.queryByLabelText('Start date')).not.toBeInTheDocument();

    // Weeks start on the Monday on or before the first day, days on that day.
    await user.click(screen.getByRole('combobox', { name: 'Range length unit' }));
    await user.click(screen.getByRole('option', { name: 'week' }));
    expect(screen.queryByRole('spinbutton', { name: 'Start year' })).not.toBeInTheDocument();
    expect(screen.getByLabelText('Start date')).toHaveValue('2024-01-01');
    expect(screen.queryByLabelText('Start time')).not.toBeInTheDocument();
    await user.click(screen.getByRole('combobox', { name: 'Range length unit' }));
    await user.click(screen.getByRole('option', { name: 'day' }));
    expect(screen.getByLabelText('Start date')).toHaveValue('2024-01-05');

    await user.click(screen.getByRole('combobox', { name: 'Range length unit' }));
    await user.click(screen.getByRole('option', { name: 'hour' }));
    expect(screen.getByLabelText('Start date')).toHaveValue('2024-01-05');
    expect(screen.getByLabelText('Start time')).toHaveValue('00:00');
    const length = screen.getByRole('spinbutton', { name: 'Range length' });
    await user.clear(length);
    await user.type(length, '6');
    expect(screen.getByRole('combobox', { name: 'Range length unit' })).toHaveTextContent('hours');
    // The last range is named up to the last minute in the data.
    expect(groupLabels()).toEqual([
      '2024-01-05 06:00 to 11:59: 7 rows',
      '2024-01-07 18:00 to 22:40: 2 rows',
    ]);
  });

  it('splits the full range into equal time ranges, named by their first and last days', async () => {
    const user = userEvent.setup();
    await chooseColumn(user, 'date');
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
});
