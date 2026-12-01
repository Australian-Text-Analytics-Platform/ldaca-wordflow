import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Field, Utf8 } from 'apache-arrow';
import { beforeEach, expect, it, vi } from 'vite-plus/test';
import { GroupTool } from './GroupingTools';
import { groupCountSql } from './sql';
const api = vi.hoisted(() => ({ querySql: vi.fn(), createViews: vi.fn() }));
vi.mock('@/features/project/api', async (original) => ({ ...(await original()), ...api }));
vi.mock('../hooks/usePreprocessingPreview', () => ({
  usePreprocessingPreview: () => ({ data: [], columns: [], ready: false }),
}));
beforeEach(() => {
  vi.resetAllMocks();
});
function mount() {
  return render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <GroupTool
        base="project"
        source="source"
        columns={[{ name: 'category', field: new Field('category', new Utf8()) }]}
        existingNames={[]}
        active
        inputs={null}
        suggested="source_grp_1"
      />
    </QueryClientProvider>,
  );
}
it('initially selects every group and creates the selected live Views atomically', async () => {
  api.querySql.mockResolvedValue([
    { value: 'A', rows: '3' },
    { value: null, rows: '2' },
  ]);
  api.createViews
    .mockRejectedValueOnce(new Error('second View failed'))
    .mockResolvedValueOnce(['source · A', 'source · (empty)']);
  mount();
  expect(await screen.findByRole('checkbox', { name: 'A — 3 rows' })).toBeChecked();
  expect(screen.getByRole('checkbox', { name: '(empty) — 2 rows' })).toBeChecked();
  await userEvent.click(screen.getByRole('button', { name: 'Add 2 to Project' }));
  await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('second View failed'));
  expect(api.createViews).toHaveBeenCalledTimes(1);
  expect(api.createViews.mock.calls[0]?.[1]).toHaveLength(2);
  expect(api.createViews.mock.calls[0]?.[1][1].sql).toContain('IS NOT DISTINCT FROM NULL');
  await userEvent.click(screen.getByRole('button', { name: 'Retry' }));
  expect(await screen.findByRole('status')).toHaveTextContent('Created source · A');
});
it('allows more than 50 groups', async () => {
  api.querySql.mockImplementation((_base, [{ sql }]) =>
    Promise.resolve(
      sql.startsWith('SELECT count(DISTINCT')
        ? { getChildAt: () => ({ get: () => 51n }) }
        : Array.from({ length: 51 }, (_, n) => ({ value: String(n), rows: '1' })),
    ),
  );
  mount();
  expect(
    await screen.findByRole('option', {
      name: 'category (text · 51 distinct values · many groups)',
    }),
  ).toBeEnabled();
  expect(await screen.findByRole('button', { name: 'Add 51 to Project' })).toBeEnabled();
  expect(api.createViews).not.toHaveBeenCalled();
});

it('counts all groups without a hidden SQL cutoff', () => {
  expect(groupCountSql('source', 'value')).not.toMatch(/LIMIT/i);
});
