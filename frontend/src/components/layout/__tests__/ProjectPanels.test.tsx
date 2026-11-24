import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vite-plus/test';
import { ProjectPanels } from '../ProjectPanels';

beforeEach(() => vi.stubGlobal('matchMedia', () => ({ matches: false })));
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
it('retains a noninteractive closing preview until exit ends and keeps the graph mounted', async () => {
  vi.useFakeTimers();
  const graph = <div data-testid="canvas" />;
  const table = <input aria-label="Preview draft" defaultValue="draft" />;
  const { rerender } = render(<ProjectPanels controls="Data Graph" graph={graph} table={null} />);
  const canvas = screen.getByTestId('canvas');
  rerender(<ProjectPanels controls="Data Graph" graph={graph} table={table} />);
  expect(screen.getByTestId('project-data-pane').style.flexBasis).toBe('50%');
  fireEvent.change(screen.getByLabelText('Preview draft'), { target: { value: 'edited' } });
  expect(screen.queryByRole('button', { name: 'Data View' })).not.toBeInTheDocument();
  expect(screen.getByRole('separator')).toHaveAttribute('data-variant', 'line');
  rerender(<ProjectPanels controls="Data Graph" graph={graph} table={null} />);
  expect(screen.getByTestId('project-data-pane')).toHaveAttribute('inert');
  expect(screen.getByLabelText('Preview draft')).toHaveValue('edited');
  expect(screen.getByTestId('canvas')).toBe(canvas);
  await act(async () => vi.advanceTimersByTime(200));
  expect(screen.queryByLabelText('Preview draft')).not.toBeInTheDocument();
  expect(screen.getByTestId('project-data-pane').style.flexBasis).toBe('0px');
});
it('cancels a stale exit when another preview opens', async () => {
  vi.useFakeTimers();
  const { rerender } = render(
    <ProjectPanels controls="Data Graph" graph="graph" table={<div>First</div>} />,
  );
  rerender(<ProjectPanels controls="Data Graph" graph="graph" table={null} />);
  await act(async () => vi.advanceTimersByTime(100));
  rerender(<ProjectPanels controls="Data Graph" graph="graph" table={<div>Second</div>} />);
  await act(async () => vi.advanceTimersByTime(200));
  expect(screen.queryByText('First')).not.toBeInTheDocument();
  expect(screen.getByText('Second')).toBeInTheDocument();
  expect(screen.getByTestId('project-data-pane')).not.toHaveAttribute('inert');
});

it('finishes exits immediately for reduced motion', async () => {
  vi.useFakeTimers();
  vi.stubGlobal('matchMedia', () => ({ matches: true }));
  const { rerender } = render(
    <ProjectPanels controls="Data Graph" graph="graph" table={<div>Preview</div>} />,
  );
  rerender(<ProjectPanels controls="Data Graph" graph="graph" table={null} />);
  await act(async () => vi.advanceTimersByTime(0));
  expect(screen.queryByText('Preview')).not.toBeInTheDocument();
  expect(screen.getByTestId('project-data-pane')).toHaveAttribute('data-transitioning', 'false');
});
it('changes the divider ratio immediately without starting another transition', async () => {
  vi.useFakeTimers();
  render(<ProjectPanels controls="Data Graph" graph="graph" table={<div>Preview</div>} />);
  fireEvent.keyDown(screen.getByRole('separator'), { key: 'ArrowDown' });
  expect(parseFloat(screen.getByTestId('project-data-pane').style.flexBasis)).toBeCloseTo(45);
  expect(screen.getByTestId('project-data-pane')).toHaveAttribute('data-transitioning', 'false');
});
