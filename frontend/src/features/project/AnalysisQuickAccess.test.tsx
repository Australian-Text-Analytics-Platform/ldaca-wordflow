import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, expect, it, vi } from 'vite-plus/test';
import { listTabs, type Tab } from '@/features/tools/common/analysisApi';
import { graph } from './api';
import { AnalysisQuickAccess } from './AnalysisQuickAccess';
vi.mock('@/features/tools/common/analysisApi', () => ({ listTabs: vi.fn() }));
vi.mock('./api', () => ({ graph: vi.fn() }));
const tab: Tab = {
  id: 'annotation',
  kind: 'annotation',
  name: 'AN-1',
  position: 0,
  settings: {},
  analysis: null,
};
beforeEach(() => {
  vi.mocked(listTabs)
    .mockReset()
    .mockResolvedValue([tab, { ...tab, id: 'frequency', kind: 'frequency', name: 'AN-1' }]);
  vi.mocked(graph).mockReset().mockResolvedValue({ nodes: [], edges: [] });
});
function mount(available = true) {
  const selected = vi.fn();
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <AnalysisQuickAccess
        base="http://project"
        available={available}
        label="Untitled ▸ Annotation ▸ AN-1"
        onSelect={selected}
      />
    </QueryClientProvider>,
  );
  return selected;
}
it('opens an overlay, searches across kinds and restores focus after keyboard selection', async () => {
  const user = userEvent.setup();
  const selected = mount();
  expect(listTabs).not.toHaveBeenCalled();
  expect(graph).not.toHaveBeenCalled();
  const trigger = screen.getByRole('button', { name: 'Open quick access' });
  expect(trigger).toHaveAttribute('data-tauri-drag-region', 'false');
  await user.click(trigger);
  expect(await screen.findByRole('option', { name: 'Frequency ▸ AN-1' })).toBeVisible();
  const input = screen.getByRole('combobox', { name: 'Search quick access' });
  expect(input).toHaveFocus();
  await user.type(input, 'Annotation*AN-1');
  expect(screen.queryByRole('option', { name: 'Frequency ▸ AN-1' })).not.toBeInTheDocument();
  await user.keyboard('{Enter}');
  expect(selected).toHaveBeenCalledExactlyOnceWith({ type: 'tab', tab });
  await waitFor(() => expect(trigger).toHaveFocus());
  await user.click(trigger);
  expect(screen.getByRole('combobox')).toHaveValue('');
  expect(screen.getByRole('tab', { name: 'All', exact: true })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await user.keyboard('{Escape}');
  expect(selected).toHaveBeenCalledTimes(1);
});
it('searches tools even when they are hidden in the sidebar and retains the query across category changes', async () => {
  const user = userEvent.setup();
  const selected = mount();
  await user.click(screen.getByRole('button', { name: 'Open quick access' }));
  await user.type(screen.getByRole('combobox'), 'Concordance');
  await user.click(screen.getByRole('tab', { name: 'Tools', exact: true }));
  expect(screen.getByRole('combobox')).toHaveValue('Concordance');
  await user.click(screen.getByRole('option', { name: 'Concordance', exact: true }));
  expect(selected).toHaveBeenCalledWith({ type: 'tool', tool: 'concordance' });
});
it('shows visible graph Data Blocks as a separate category', async () => {
  const user = userEvent.setup();
  vi.mocked(graph).mockResolvedValue({
    nodes: [{ table_name: 'visible_corpus' }] as Awaited<ReturnType<typeof graph>>['nodes'],
    edges: [],
  });
  const selected = mount();
  await user.click(screen.getByRole('button', { name: 'Open quick access' }));
  await user.click(screen.getByRole('tab', { name: 'Data Blocks', exact: true }));
  await user.click(await screen.findByRole('option', { name: 'visible_corpus' }));
  expect(selected).toHaveBeenCalledWith({ type: 'block', name: 'visible_corpus' });
});
it('allows tools while a tab lookup fails and offers retry', async () => {
  const user = userEvent.setup();
  vi.mocked(listTabs).mockRejectedValueOnce(new Error('Unavailable')).mockResolvedValueOnce([]);
  mount();
  await user.click(screen.getByRole('button', { name: 'Open quick access' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('Could not load analysis tabs.');
  expect(screen.getByRole('option', { name: 'Annotation', exact: true })).toBeVisible();
  await user.click(screen.getByRole('button', { name: 'Retry analysis tabs' }));
  await user.click(screen.getByRole('tab', { name: 'Analysis tabs', exact: true }));
  expect(await screen.findByText('No matching results.')).toBeVisible();
});
it('explains when no project is open without requesting metadata', async () => {
  const user = userEvent.setup();
  mount(false);
  await user.click(screen.getByRole('button', { name: 'Open quick access' }));
  expect(screen.getByText('Open a project to access tabs, tools and Data Blocks.')).toBeVisible();
  expect(listTabs).not.toHaveBeenCalled();
  expect(graph).not.toHaveBeenCalled();
});
