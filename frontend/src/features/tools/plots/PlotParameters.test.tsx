import type { PlotRequest } from '@/features/tools/plots/api';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Field, Utf8 } from 'apache-arrow';
import { useState } from 'react';
import { expect, it, vi } from 'vite-plus/test';
import { decodeAnalysisRequest } from '../common/analysisRequest';
import { PlotParameters } from './PlotParameters';
import { TooltipProvider } from '@/components/ui/tooltip';

const { querySql } = vi.hoisted(() => ({ querySql: vi.fn() }));
vi.mock('@/features/project/api', async (original) => ({ ...(await original()), querySql }));

function Harness({ active = false } = {}) {
  const [draft, setDraft] = useState<PlotRequest>({
    ...decodeAnalysisRequest('trends', undefined).request,
    source: { name: 'corpus' },
    groups: ['party', 'speaker', ''],
  });
  return (
    <>
      <PlotParameters
        base="http://test"
        active={active}
        draft={draft}
        fields={['party', 'speaker', 'region'].map((name) => new Field(name, new Utf8(), true))}
        onChange={setDraft}
      />
      <output data-testid="request">{JSON.stringify(draft)}</output>
    </>
  );
}
it('removes any grouping row, preserves the other choices and permits adding again', async () => {
  const user = userEvent.setup();
  render(
    <QueryClientProvider client={new QueryClient()}>
      <TooltipProvider>
        <Harness />
      </TooltipProvider>
    </QueryClientProvider>,
  );
  expect(screen.getByRole('button', { name: 'Add group' })).toBeEnabled();
  await user.click(screen.getByRole('button', { name: 'Add group' }));
  expect(JSON.parse(screen.getByTestId('request').textContent ?? '{}').groups).toHaveLength(4);
  await user.click(screen.getByRole('button', { name: 'Remove group 4' }));
  await user.click(screen.getByRole('button', { name: 'Remove group 2' }));
  expect(JSON.parse(screen.getByTestId('request').textContent ?? '{}').groups).toEqual([
    'party',
    '',
  ]);
  await user.click(screen.getByRole('button', { name: 'Remove group 2' }));
  await user.click(screen.getByRole('button', { name: 'Add group' }));
  await user.click(screen.getByRole('combobox', { name: 'Group 2' }));
  expect(screen.queryByRole('option', { name: /^party\b/ })).not.toBeInTheDocument();
  await user.click(screen.getByRole('option', { name: 'region (text)' }));
  expect(JSON.parse(screen.getByTestId('request').textContent ?? '{}').groups).toEqual([
    'party',
    'region',
  ]);
  await user.click(screen.getByRole('button', { name: 'Remove group 1' }));
  await user.click(screen.getByRole('button', { name: 'Remove group 1' }));
  expect(screen.queryByRole('combobox', { name: 'Group 1' })).not.toBeInTheDocument();
});

it('shows the candidate count and permits a grouping above the advisory threshold', async () => {
  querySql.mockResolvedValue({
    getChildAt: (index: number) => ({ get: () => [4n, 12n, 17n][index] }),
  });
  const user = userEvent.setup();
  render(
    <QueryClientProvider client={new QueryClient()}>
      <TooltipProvider>
        <Harness active />
      </TooltipProvider>
    </QueryClientProvider>,
  );
  await user.click(screen.getByRole('combobox', { name: 'Group 3' }));
  await user.type(screen.getByRole('searchbox'), 'reg*');
  await user.click(await screen.findByRole('option', {
    name: 'region (text · 17 distinct values · many groups)',
  }));
  expect(screen.getByText('This column can create many series.')).toBeVisible();
  expect(JSON.parse(screen.getByTestId('request').textContent ?? '{}').groups).toEqual([
    'party',
    'speaker',
    'region',
  ]);
});

it('keeps common Trends controls visible and preserves the interval step while collapsed', async () => {
  const user = userEvent.setup();
  function Trends() {
    const [draft, setDraft] = useState<PlotRequest>({
      ...decodeAnalysisRequest('trends', undefined).request,
      axis: 'day', interval: { type: 'time', unit: 'day', step: 1 },
    });
    return <>
      <PlotParameters base="" active={false} draft={draft} fields={[]} onChange={setDraft} />
      <output data-testid="draft">{JSON.stringify(draft)}</output>
    </>;
  }
  render(<QueryClientProvider client={new QueryClient()}><TooltipProvider><Trends /></TooltipProvider></QueryClientProvider>);
  expect(screen.getByRole('combobox', { name: 'Axis' })).toBeVisible();
  expect(screen.getByRole('combobox', { name: 'Measure' })).toBeVisible();
  expect(screen.getByRole('button', { name: 'Add group' })).toBeVisible();
  expect(screen.queryByRole('spinbutton', { name: 'Interval step' })).not.toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Advanced' }));
  await user.clear(screen.getByRole('spinbutton', { name: 'Interval step' }));
  await user.type(screen.getByRole('spinbutton', { name: 'Interval step' }), '2');
  await user.click(screen.getByRole('button', { name: 'Advanced' }));
  expect(screen.queryByRole('spinbutton', { name: 'Interval step' })).not.toBeInTheDocument();
  expect(JSON.parse(screen.getByTestId('draft').textContent ?? '{}').interval.step).toBe(2);
});
it('does not add an empty Advanced section to Compare, Heatmap or Sankey', () => {
  const view = render(<QueryClientProvider client={new QueryClient()}><TooltipProvider>
    <PlotParameters base="" active={false} draft={decodeAnalysisRequest('compare', undefined).request} fields={[]} onChange={() => {}} />
  </TooltipProvider></QueryClientProvider>);
  expect(screen.queryByRole('button', { name: 'Advanced' })).not.toBeInTheDocument();
  for (const mode of ['heatmap', 'sankey'] as const) {
    view.rerender(<QueryClientProvider client={new QueryClient()}><TooltipProvider>
      <PlotParameters base="" active={false} draft={decodeAnalysisRequest(mode, undefined).request} fields={[]} onChange={() => {}} />
    </TooltipProvider></QueryClientProvider>);
    expect(screen.queryByRole('button', { name: 'Advanced' })).not.toBeInTheDocument();
  }
});
