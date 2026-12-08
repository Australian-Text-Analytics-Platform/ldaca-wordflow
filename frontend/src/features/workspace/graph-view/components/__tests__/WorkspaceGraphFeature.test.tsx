import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ButtonHTMLAttributes, ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { FILE_ADD_DRAG_MIME_TYPE, useFileAddDragStore } from '@/stores/fileAddDragStore';
import { buildGraphLayouts } from '../../services/graphLayout';
import { fitGraphViewport } from '../../services/graphViewport';
import { WorkspaceGraphFeature } from '../WorkspaceGraphFeature';

/** Captures React Flow props so graph configuration can be asserted. */
const reactFlowMock = vi.fn();
const deleteNode = vi.fn().mockResolvedValue(undefined);
const clearSelection = vi.fn();
const zoomIn = vi.fn().mockResolvedValue(undefined);
const zoomOut = vi.fn().mockResolvedValue(undefined);
const setViewport = vi.fn().mockResolvedValue(true);
const getViewport = vi.fn(() => ({ x: 0, y: 0, zoom: 1 }));
const flowStoreState = {
  transform: [0, 0, 1] as [number, number, number],
  minZoom: 0.05,
  maxZoom: 4,
  width: 800,
  height: 600,
  domNode: null,
};
const layouts = buildGraphLayouts(
  [
    { id: 'a', name: 'Source' },
    { id: 'b', name: 'Filtered' },
  ],
  [{ source: 'a', target: 'b' }],
);

const graphState = {
  nodes: [],
  edges: [],
  nodeTypes: {},
  isGraphLoading: false,
  showEmptyState: false,
  selectedCount: 0,
  totalNodes: 2,
  canClearSelection: false,
  handleNodeClick: vi.fn(),
  handleNodeDoubleClick: vi.fn(),
  handleNodesChange: vi.fn(),
  handleEdgesChange: vi.fn(),
  handlePaneClick: vi.fn(),
  handleSelectionStart: vi.fn(),
  handleSelectionEnd: vi.fn(),
  handleConnect: vi.fn(),
  handleConnectStart: vi.fn(),
  handleConnectEnd: vi.fn(),
  layouts,
  compactLayout: false,
  setCompactLayout: vi.fn(),
  layoutKey: 'project-1',
  clearSelection,
  connectionLineType: 'bezier',
  defaultEdgeOptions: {
    type: 'default',
    animated: true,
    style: {
      strokeDasharray: '6 4',
      strokeWidth: 2.5,
      stroke: '#0f172a',
    },
  },
};

const selectionState = { selectedNodeIds: [] as string[] };

vi.mock('@xyflow/react', () => ({
  /**
   * Stubs the graph background while preserving the expected test id.
   */
  Background: () => <div data-testid="graph-background" />,
  BackgroundVariant: { Dots: 'dots' },
  /**
   * Stubs controls so children still render for graph feature assertions.
   */
  Controls: ({
    children,
    orientation,
    position,
    showZoom,
    showFitView,
    showInteractive,
    ...props
  }: {
    children?: ReactNode;
    orientation?: string;
    position?: string;
    showZoom?: boolean;
    showFitView?: boolean;
    showInteractive?: boolean;
  }) => (
    <div
      data-testid="graph-controls"
      data-orientation={orientation}
      data-position={position}
      data-show-zoom={showZoom}
      data-show-fit-view={showFitView}
      data-show-interactive={showInteractive}
      {...props}
    >
      {children}
    </div>
  ),
  ControlButton: ({ children, ...props }: ButtonHTMLAttributes<HTMLButtonElement>) => (
    <button {...props}>{children}</button>
  ),
  SelectionMode: { Full: 'full', Partial: 'partial' },
  /**
   * Captures graph props while rendering children for component tests.
   */
  ReactFlow: ({ children, ...props }: { children?: ReactNode }) => {
    reactFlowMock(props);
    return <div data-testid="react-flow">{children}</div>;
  },
  useReactFlow: () => ({ zoomIn, zoomOut, setViewport, getViewport }),
  useStore: (selector: (state: typeof flowStoreState) => unknown) => selector(flowStoreState),
}));

vi.mock('../../hooks/useWorkspaceGraph', () => ({
  /**
   * Supplies deterministic graph state for WorkspaceGraphFeature rendering.
   * Flow: return the full graph view-model shape with empty nodes, disabled controls, and spy handlers.
   */
  useWorkspaceGraph: () => graphState,
}));

vi.mock('@/features/workspace/common/hooks/useWorkspaceData', () => ({
  useWorkspaceData: () => ({
    currentWorkspace: { id: 'ws-1', name: 'Main Project' },
    workspaceGraph: {
      nodes: [
        { id: 'a', name: 'Alpha', operation: 'import' },
        { id: 'b', name: 'Beta', operation: 'filter' },
      ],
      edges: [{ source: 'a', target: 'b' }],
    },
  }),
}));

vi.mock('@/features/workspace/common/hooks/useWorkspaceActions', () => ({
  useWorkspaceActions: () => ({ deleteNode, clearSelection }),
}));

vi.mock('@/features/workspace/common/hooks/useWorkspaceSelection', () => ({
  useWorkspaceSelection: () => ({ selectedNodeIds: selectionState.selectedNodeIds }),
}));

describe('WorkspaceGraphFeature', () => {
  beforeEach(() => {
    reactFlowMock.mockClear();
    deleteNode.mockClear();
    clearSelection.mockClear();
    zoomIn.mockClear();
    zoomOut.mockClear();
    setViewport.mockClear();
    selectionState.selectedNodeIds = [];
    graphState.selectedCount = 0;
    graphState.totalNodes = 2;
    graphState.canClearSelection = false;
  });

  it('relaxes the graph zoom bounds so the full project can fit on screen', () => {
    render(<WorkspaceGraphFeature />);

    expect(reactFlowMock).toHaveBeenCalled();
    const props = reactFlowMock.mock.calls[0]?.[0] as Record<string, unknown>;

    expect(props.minZoom).toBe(0.05);
    expect(props.maxZoom).toBe(4);
  });

  it('puts selection, graph actions, and delete in a fixed-width upper-left control rail', () => {
    render(<WorkspaceGraphFeature />);

    const controls = screen.getByLabelText('Project graph controls');
    expect(controls).toHaveAttribute('data-orientation', 'vertical');
    expect(controls).toHaveAttribute('data-position', 'top-left');
    expect(controls).toHaveAttribute('data-show-zoom', 'false');
    expect(controls).toHaveAttribute('data-show-fit-view', 'false');
    expect(controls).toHaveAttribute('data-show-interactive', 'false');
    expect(within(controls).getByRole('status', { name: '0 of 2 selected' })).toHaveTextContent(
      '0/2',
    );

    const clearButton = within(controls).getByRole('button', { name: 'Clear selection' });
    expect(clearButton).toBeDisabled();
    expect(clearButton).toHaveClass(
      'disabled:!bg-editor',
      'disabled:!text-[var(--vscode-icon-foreground)]',
      'disabled:!opacity-40',
    );

    const deleteButton = within(controls).getByRole('button', { name: 'Delete (0)' });
    expect(deleteButton).toBeDisabled();
    expect(deleteButton).toHaveClass(
      // Lets the tooltip wrapper receive hover for a disabled button.
      'disabled:!pointer-events-none',
      'disabled:!bg-editor',
      'disabled:!text-[var(--vscode-icon-foreground)]',
      'disabled:!opacity-40',
    );

    const buttons = within(controls).getAllByRole('button');
    expect(buttons.map((button) => button.getAttribute('aria-label'))).toEqual([
      'Zoom in',
      'Zoom out',
      'Fit view',
      'Drag to pan. Switch to drag to select',
      'Clear selection',
      'Delete (0)',
    ]);
    for (const button of buttons) {
      expect(button).not.toHaveAttribute('title');
      // Issue 195: the rail never widens on hover, so no hover-width classes.
      expect(button.className).not.toMatch(/group-hover|w-40/);
    }
  });

  it('uses explicit graph buttons for viewport actions', () => {
    render(<WorkspaceGraphFeature />);

    fireEvent.click(screen.getByRole('button', { name: 'Zoom in' }));
    fireEvent.click(screen.getByRole('button', { name: 'Zoom out' }));
    fireEvent.click(screen.getByRole('button', { name: 'Fit view' }));

    expect(zoomIn).toHaveBeenCalledOnce();
    expect(zoomOut).toHaveBeenCalledOnce();
    // Fit view places the graph with the shared fit rule (issue 345).
    expect(setViewport).toHaveBeenLastCalledWith(
      fitGraphViewport(layouts, { width: 800, height: 600 })?.viewport,
    );
  });

  it('pans by default and switches dragging to a selection box (issue 194)', () => {
    render(<WorkspaceGraphFeature />);

    const lastProps = () => reactFlowMock.mock.calls.at(-1)?.[0] as Record<string, unknown>;
    expect(lastProps()).toMatchObject({
      panOnDrag: true,
      selectionOnDrag: false,
      selectionMode: 'partial',
      // Data Blocks stay where the layout puts them (Chao, 2026-10-09).
      nodesDraggable: false,
      // A double-click on a Data Block adds it; it must not zoom too.
      zoomOnDoubleClick: false,
      panOnScroll: true,
      // The same zoom key as every chart (issue 215); jsdom is not macOS.
      zoomActivationKeyCode: 'Control',
      onSelectionStart: graphState.handleSelectionStart,
      onSelectionEnd: graphState.handleSelectionEnd,
    });

    fireEvent.click(screen.getByRole('button', { name: 'Drag to pan. Switch to drag to select' }));
    expect(lastProps()).toMatchObject({ panOnDrag: [1, 2], selectionOnDrag: true });

    fireEvent.click(screen.getByRole('button', { name: 'Drag to select. Switch to drag to pan' }));
    expect(lastProps()).toMatchObject({ panOnDrag: true, selectionOnDrag: false });
  });

  it('keeps the clear-selection action wired from the relocated rail', () => {
    graphState.selectedCount = 1;
    graphState.canClearSelection = true;
    render(<WorkspaceGraphFeature />);

    fireEvent.click(screen.getByRole('button', { name: 'Clear selection' }));
    expect(clearSelection).toHaveBeenCalledOnce();
  });

  it('deletes the selected Data Blocks from the graph toolbar after confirmation', async () => {
    selectionState.selectedNodeIds = ['b', 'a'];
    graphState.selectedCount = 2;
    graphState.canClearSelection = true;
    render(<WorkspaceGraphFeature />);

    fireEvent.click(screen.getByRole('button', { name: 'Delete (2)' }));

    const dialog = screen.getByRole('alertdialog');
    expect(within(dialog).getByText('Alpha')).toBeInTheDocument();
    expect(within(dialog).getByText('Beta')).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Delete 2' }));

    await waitFor(() => {
      expect(deleteNode).toHaveBeenCalledTimes(2);
      expect(clearSelection).toHaveBeenCalledOnce();
    });
    expect(deleteNode).toHaveBeenNthCalledWith(1, 'a');
    expect(deleteNode).toHaveBeenNthCalledWith(2, 'b');
  });

  it('lets the user untick blocks in the confirmation to keep them (issue 204)', async () => {
    selectionState.selectedNodeIds = ['b', 'a'];
    graphState.selectedCount = 2;
    graphState.canClearSelection = true;
    render(<WorkspaceGraphFeature />);

    fireEvent.click(screen.getByRole('button', { name: 'Delete (2)' }));
    const dialog = screen.getByRole('alertdialog');
    const beta = within(dialog).getByRole('checkbox', { name: 'Beta' });
    expect(beta).toBeChecked();
    fireEvent.click(beta);

    expect(within(dialog).getByText('Delete 1 Data Block?')).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Delete 1' }));

    await waitFor(() => {
      expect(deleteNode).toHaveBeenCalledOnce();
    });
    expect(deleteNode).toHaveBeenCalledWith('a');
    // The unticked block stays selected in the graph.
    expect(clearSelection).not.toHaveBeenCalled();
  });

  it('disables Delete when every block is unticked', () => {
    selectionState.selectedNodeIds = ['a'];
    graphState.selectedCount = 1;
    render(<WorkspaceGraphFeature />);

    fireEvent.click(screen.getByRole('button', { name: 'Delete (1)' }));
    const dialog = screen.getByRole('alertdialog');
    fireEvent.click(within(dialog).getByRole('checkbox', { name: 'Alpha' }));

    expect(within(dialog).getByRole('button', { name: 'Delete 0' })).toBeDisabled();
  });
});

describe('WorkspaceGraphFeature file drops from the Data Loader', () => {
  const treeDrag = (request: unknown) => ({
    types: [FILE_ADD_DRAG_MIME_TYPE, 'application/x-ldaca-file-path', 'text/plain'],
    dropEffect: 'none',
    getData: vi.fn((type: string) =>
      type === FILE_ADD_DRAG_MIME_TYPE ? JSON.stringify(request) : '',
    ),
  });

  beforeEach(() => {
    graphState.showEmptyState = false;
    useFileAddDragStore.setState({ ready: true, pending: null });
  });

  it('highlights while tree rows are dragged over and hands the drop to the Data Loader', () => {
    render(<WorkspaceGraphFeature />);
    const graph = screen.getByTestId('workspace-graph');
    const request = { kind: 'selection', paths: ['one.csv', 'speeches'] };
    const transfer = treeDrag(request);

    fireEvent.dragOver(graph, { dataTransfer: transfer });
    expect(screen.getByTestId('workspace-graph-file-drop')).toHaveTextContent(
      'Drop to add to the Project',
    );
    expect(transfer.dropEffect).toBe('copy');

    fireEvent.drop(graph, { dataTransfer: transfer });
    expect(screen.queryByTestId('workspace-graph-file-drop')).not.toBeInTheDocument();
    expect(useFileAddDragStore.getState().pending).toEqual(request);
  });

  it('ignores files from the computer and drags while the Data Loader is not open', () => {
    render(<WorkspaceGraphFeature />);
    const graph = screen.getByTestId('workspace-graph');

    fireEvent.dragOver(graph, {
      dataTransfer: { types: ['Files'], dropEffect: 'none', getData: vi.fn(() => '') },
    });
    expect(screen.queryByTestId('workspace-graph-file-drop')).not.toBeInTheDocument();

    useFileAddDragStore.setState({ ready: false });
    const transfer = treeDrag({ kind: 'item', path: 'one.csv', isFolder: false });
    fireEvent.dragOver(graph, { dataTransfer: transfer });
    fireEvent.drop(graph, { dataTransfer: transfer });
    expect(screen.queryByTestId('workspace-graph-file-drop')).not.toBeInTheDocument();
    expect(useFileAddDragStore.getState().pending).toBeNull();
  });

  it('takes a drop with no Project open and says the files wait for one', () => {
    graphState.showEmptyState = true;
    render(<WorkspaceGraphFeature />);
    const graph = screen.getByTestId('workspace-graph');
    const transfer = treeDrag({ kind: 'item', path: 'speeches/a.txt', isFolder: false });

    fireEvent.dragOver(graph, { dataTransfer: transfer });
    expect(screen.getByTestId('workspace-graph-file-drop')).toHaveTextContent(
      'Drop, then create or open a Project to add',
    );
    fireEvent.drop(graph, { dataTransfer: transfer });

    expect(useFileAddDragStore.getState().pending).toEqual({
      kind: 'item',
      path: 'speeches/a.txt',
      isFolder: false,
    });
    expect(
      screen.getByText(/a\.txt will be added once you create or open a Project/),
    ).toBeInTheDocument();
    graphState.showEmptyState = false;
  });
});
