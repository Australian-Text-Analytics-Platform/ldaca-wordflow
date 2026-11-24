import { act, fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vite-plus/test';
import { NodeInputsPanel } from './NodeInputsPanel';
import userEvent from '@testing-library/user-event';
import { InputDestinationSelection, DATA_BLOCK_TRANSFER, ToolInputScope, useInputDestinations } from '../inputDestinations';

beforeEach(() => useInputDestinations.setState({ destinations: [], selection: null, dragged: null, hovered: null, dropHandled: false }));

it('highlights and accepts only an available Data Block in the active project with space', () => {
  const add = vi.fn(() => []);
  const props = {
    resolvedNodes: [],
    availableNodes: [{ id: 'A', name: 'A', color: null, document: null, tokenizerModel: null }],
    canAddMore: true,
    onAddNodes: add,
    onRemoveNode: vi.fn(),
    onClear: vi.fn(),
    onColumnChange: vi.fn(),
  };
  const ui = (overrides = {}) => (
    <ToolInputScope value={{ base: 'one', tool: 'filter', active: true }}>
      <NodeInputsPanel {...props} {...overrides} />
    </ToolInputScope>
  );
  const view = render(ui());
  const panel = view.container.querySelector('[data-input-destination]')!;
  const transfer = { types: [DATA_BLOCK_TRANSFER], dropEffect: 'none', getData: () =>
    JSON.stringify(useInputDestinations.getState().dragged) };
  const drag = (base: string, name: string) => act(() =>
    useInputDestinations.setState({ dragged: { base, target: { schema: 'data', name } } }),
  );
  for (const [base, name] of [['other', 'A'], ['one', 'missing']]) {
    drag(base!, name!);
    expect(panel).not.toHaveAttribute('data-drop-guide');
    expect(fireEvent.dragOver(panel, { dataTransfer: transfer })).toBe(true);
    expect(panel).toHaveAttribute('data-input-drag-over', 'false');
    fireEvent.drop(panel, { dataTransfer: transfer });
    expect(add).not.toHaveBeenCalled();
  }
  drag('one', 'A');
  expect(panel).toHaveAttribute('data-drop-guide', 'Add data block here');
  for (const types of [['Files'], ['application/x-wordflow-file'], ['text/plain']]) {
    expect(fireEvent.dragOver(panel, { dataTransfer: { ...transfer, types } })).toBe(true);
    fireEvent.drop(panel, { dataTransfer: { ...transfer, types } });
    expect(add).not.toHaveBeenCalled();
  }
  expect(fireEvent.dragOver(panel, { dataTransfer: transfer })).toBe(false);
  expect(panel).toHaveAttribute('data-input-drag-over', 'true');
  view.rerender(ui({ canAddMore: false }));
  expect(panel).not.toHaveAttribute('data-drop-guide');
  expect(panel).toHaveAttribute('data-input-drag-over', 'false');
  fireEvent.drop(panel, { dataTransfer: transfer });
  expect(add).not.toHaveBeenCalled();
  view.rerender(ui({ disabled: true }));
  expect(panel).not.toHaveAttribute('data-drop-guide');
  expect(fireEvent.dragOver(panel, { dataTransfer: transfer })).toBe(true);
  view.rerender(ui());
  fireEvent.dragOver(panel, { dataTransfer: transfer });
  act(() => useInputDestinations.setState({ dragged: null }));
  expect(panel).not.toHaveAttribute('data-drop-guide');
  expect(panel).toHaveAttribute('data-input-drag-over', 'false');
  drag('one', 'A');
  expect(panel).toHaveAttribute('data-input-drag-over', 'false');
  fireEvent.dragOver(panel, { dataTransfer: transfer });
  const payload = transfer.getData();
  act(() => useInputDestinations.setState({ dragged: null }));
  fireEvent.drop(panel, { dataTransfer: { ...transfer, getData: () => payload } });
  fireEvent.drop(panel, { dataTransfer: { ...transfer, getData: () => payload } });
  expect(add).toHaveBeenCalledExactlyOnceWith(['A']);
  expect(panel).toHaveAttribute('data-input-drag-over', 'false');
});

it('uses clickable and keyboard-accessible masks to choose a valid input without a dialog', async () => {
  const left = vi.fn(() => []), right = vi.fn(() => []), user = userEvent.setup();
  const props = {
    resolvedNodes: [],
    availableNodes: [{ id: 'A', name: 'A', color: null, document: null, tokenizerModel: null }],
    canAddMore: true,
    onRemoveNode: vi.fn(), onClear: vi.fn(), onColumnChange: vi.fn(),
  };
  const ui = (disabled = false) => (
    <ToolInputScope value={{ base: 'one', tool: 'join', active: true }}>
      <NodeInputsPanel {...props} title="Left input" onAddNodes={left} />
      <NodeInputsPanel {...props} title="Right input" onAddNodes={right} disabled={disabled} />
      <InputDestinationSelection base="one" tool="join" />
    </ToolInputScope>
  );
  const view = render(ui());
  const start = () => act(() => useInputDestinations.getState().add('one', 'join', ['A']));
  start();
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Add data block here: Left input' })).toHaveFocus();
  const target = screen.getByRole('button', { name: 'Add data block here: Right input' });
  expect(target.parentElement).toHaveAttribute('data-drop-guide', 'Add data block here');
  target.focus();
  await user.keyboard('{Enter}');
  expect(right).toHaveBeenCalledExactlyOnceWith(['A']);
  expect(left).not.toHaveBeenCalled();
  expect(screen.queryByRole('button', { name: /Add data block here:/ })).not.toBeInTheDocument();
  start();
  await user.keyboard('{Escape}');
  expect(useInputDestinations.getState().selection).toBeNull();
  start();
  await user.click(document.body);
  expect(useInputDestinations.getState().selection).toBeNull();
  start();
  view.rerender(ui(true));
  expect(screen.queryByRole('button', { name: 'Add data block here: Right input' })).not.toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Add data block here: Left input' }));
  expect(left).toHaveBeenCalledExactlyOnceWith(['A']);
  expect(right).toHaveBeenCalledOnce();
});
