import { act, render, screen } from '@testing-library/react';
import type { PointerEvent as ReactPointerEvent } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { startDataBlockDragGesture, useDataBlockDragStore } from '@/stores/dataBlockDragStore';
import { useLayoutFocusStore } from '@/stores/layoutFocusStore';

const mocks = vi.hoisted(() => ({
  useWorkspaceDataTable: vi.fn(),
  openPinnedNode: vi.fn(),
}));

vi.mock('../../hooks/useWorkspaceDataTable', () => ({
  useWorkspaceDataTable: mocks.useWorkspaceDataTable,
}));
vi.mock('@/features/workspace/common/hooks/useWorkspaceActions', () => ({
  useWorkspaceActions: () => ({ openPinnedNode: mocks.openPinnedNode }),
}));
vi.mock('../WorkspaceSelectionTabs', () => ({
  WorkspaceSelectionTabs: () => <div data-testid="tabs" />,
}));
vi.mock('../WorkspaceDataHeader', () => ({ WorkspaceDataHeader: () => null }));
vi.mock('../WorkspaceTable', () => ({ WorkspaceTable: () => <div data-testid="table" /> }));

import { WorkspaceDataTableFeature } from '../WorkspaceDataTableFeature';

const viewModel = (selectedNode: { id: string } | null) => ({
  selectedNode,
  header: {},
  tabs: {},
  table: {},
  loading: { nodeData: false },
  nodeActions: {},
  switchGuard: null,
});

const pointer = (type: string, x: number) => {
  const event = new MouseEvent(type, { clientX: x, clientY: 0, bubbles: true, cancelable: true });
  Object.defineProperty(event, 'pointerId', { value: 1 });
  act(() => {
    window.dispatchEvent(event);
  });
};

/** Presses on a Data Block and drags it, with `underPointer` beneath it. */
const drag = (source: 'graph' | 'list', underPointer: Element) => {
  document.elementFromPoint = () => underPointer;
  startDataBlockDragGesture(
    {
      button: 0,
      isPrimary: true,
      pointerId: 1,
      clientX: 0,
      clientY: 0,
      target: document.body,
    } as unknown as ReactPointerEvent,
    { nodeId: 'node-9', name: 'tweets', source },
  );
  pointer('pointermove', 40);
};

describe('WorkspaceDataTableFeature', () => {
  beforeEach(() => {
    mocks.openPinnedNode.mockReset();
    mocks.useWorkspaceDataTable.mockReturnValue(viewModel({ id: 'node-1' }));
  });
  afterEach(() => {
    pointer('pointerup', 0);
    useDataBlockDragStore.setState({ drag: null });
    useLayoutFocusStore.getState().restore();
  });

  it('opens a Data Block dropped from the Project Graph as a pinned tab (Chao, 4 Dec 2026)', () => {
    render(<WorkspaceDataTableFeature />);
    expect(screen.queryByTestId('data-editor-drop-highlight')).not.toBeInTheDocument();

    drag('graph', screen.getByTestId('table'));
    expect(screen.getByTestId('data-editor-drop-highlight')).toHaveAttribute(
      'data-drag-over',
      'true',
    );
    expect(useDataBlockDragStore.getState().drag?.resolution).toMatchObject({
      kind: 'target',
      hint: 'Open as a pinned tab',
    });

    pointer('pointerup', 40);
    expect(mocks.openPinnedNode).toHaveBeenCalledExactlyOnceWith('node-9');
    expect(screen.queryByTestId('data-editor-drop-highlight')).not.toBeInTheDocument();
  });

  it('takes a drop while empty, and says a Data Block can be dragged in', () => {
    mocks.useWorkspaceDataTable.mockReturnValue(viewModel(null));
    render(<WorkspaceDataTableFeature />);
    expect(screen.getByRole('heading', { name: 'No Data Block open' })).toBeInTheDocument();
    expect(screen.getByText(/or drag one here to keep it open/)).toBeInTheDocument();

    drag('graph', screen.getByTestId('data-editor'));
    pointer('pointerup', 40);
    expect(mocks.openPinnedNode).toHaveBeenCalledExactlyOnceWith('node-9');
  });

  it('leaves Data Blocks dragged from the Data Blocks list to the tools', () => {
    render(<WorkspaceDataTableFeature />);

    drag('list', screen.getByTestId('table'));
    expect(screen.queryByTestId('data-editor-drop-highlight')).not.toBeInTheDocument();
    pointer('pointerup', 40);
    expect(mocks.openPinnedNode).not.toHaveBeenCalled();
  });

  it('restores a maximised layout once no tab is left, selected or pinned', () => {
    useLayoutFocusStore.getState().maximise('data-editor');
    const { rerender } = render(<WorkspaceDataTableFeature />);
    expect(useLayoutFocusStore.getState().maximised).toBe('data-editor');

    mocks.useWorkspaceDataTable.mockReturnValue(viewModel(null));
    rerender(<WorkspaceDataTableFeature />);
    expect(useLayoutFocusStore.getState().maximised).toBeNull();
  });
});
