import { act, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import WorkspaceNodeList from '../WorkspaceNodeList';
import { GREY } from '@/features/views/common/vizPalette';
import { toNodeSurfaceColor } from '@/lib/nodeColor';
import { useDataBlockDragStore } from '@/stores/dataBlockDragStore';
import { usePinnedNodesStore } from '@/stores/pinnedNodesStore';

/** Minimal node fixture used to verify row activation and display-name behavior. */
const nodes = [
  {
    id: 'node-1',
    name: 'Corpus',
  },
];

/** Three-node fixture used to exercise client-side pin and selection grouping. */
const orderedNodes = [
  { id: 'node-1', name: 'Alpha' },
  { id: 'node-2', name: 'Beta' },
  { id: 'node-3', name: 'Gamma' },
];

const defaultRowActions = {
  renderPinnedRowAction: () => null,
  renderRowActions: () => null,
};

const longNodeName = 'full_filtered_by_username_in_AnnastaciaMP_topic_topic_meanings';

afterEach(() => {
  usePinnedNodesStore.getState().reset();
});

/** Reads row labels in the DOM order seen by users. */
const getRenderedRowNames = () =>
  screen
    .getAllByRole('button', { name: /^(Select|Deselect) /u })
    .map((row) => row.getAttribute('aria-label')?.replace(/^(Select|Deselect) /u, ''));

describe('WorkspaceNodeList', () => {
  it('renders unavailable Data Block warnings without making them selectable', () => {
    render(
      <WorkspaceNodeList
        workspaceId="workspace-1"
        nodes={[]}
        unavailableWarnings={['This Data Block is unavailable because its stored data is invalid.']}
        selectedNodeIds={[]}
        onToggleNodeSelection={vi.fn()}
        renderPinnedRowAction={() => null}
        renderRowActions={() => null}
      />,
    );

    expect(screen.getByRole('alert')).toHaveTextContent(
      'This Data Block is unavailable because its stored data is invalid.',
    );
    expect(screen.getByText('No Data Blocks')).toBeInTheDocument();
  });

  it('uses a non-button row wrapper and supports click and keyboard toggling', async () => {
    const user = userEvent.setup();
    const onToggleNodeSelection = vi.fn();

    render(
      <WorkspaceNodeList
        {...defaultRowActions}
        workspaceId="workspace-1"
        nodes={nodes}
        selectedNodeIds={[]}
        onToggleNodeSelection={onToggleNodeSelection}
      />,
    );

    const row = screen.getByRole('button', { name: 'Select Corpus' });

    expect(row.tagName).toBe('DIV');

    await user.click(row);
    expect(onToggleNodeSelection).toHaveBeenCalledWith('node-1');

    row.focus();
    await user.keyboard('{Enter}');
    await user.keyboard(' ');

    expect(onToggleNodeSelection).toHaveBeenCalledTimes(3);
  });

  it('starts carrying the Data Block when a row is dragged, but not from its action buttons', () => {
    const onToggleNodeSelection = vi.fn();
    document.elementFromPoint = () => null;
    render(
      <WorkspaceNodeList
        workspaceId="workspace-1"
        nodes={nodes}
        selectedNodeIds={[]}
        onToggleNodeSelection={onToggleNodeSelection}
        renderPinnedRowAction={() => null}
        renderRowActions={() => <button type="button">Add to tool</button>}
      />,
    );
    const move = (x: number) => {
      const event = new MouseEvent('pointermove', { clientX: x, clientY: 0 });
      Object.defineProperty(event, 'pointerId', { value: 1 });
      act(() => {
        window.dispatchEvent(event);
      });
    };
    const release = () => {
      const event = new MouseEvent('pointerup', { clientX: 0, clientY: 0 });
      Object.defineProperty(event, 'pointerId', { value: 1 });
      act(() => {
        window.dispatchEvent(event);
      });
    };

    // The row's own buttons keep their press.
    fireEvent.pointerDown(screen.getByRole('button', { name: 'Add to tool' }), {
      button: 0,
      isPrimary: true,
      pointerId: 1,
    });
    move(40);
    expect(useDataBlockDragStore.getState().drag).toBeNull();
    release();

    fireEvent.pointerDown(screen.getByRole('button', { name: 'Select Corpus' }), {
      button: 0,
      isPrimary: true,
      pointerId: 1,
      clientX: 0,
      clientY: 0,
    });
    move(40);
    expect(useDataBlockDragStore.getState().drag).toMatchObject({
      nodeId: 'node-1',
      name: 'Corpus',
      // The Data Editor takes drags from the graph only.
      source: 'list',
    });
    release();
    expect(useDataBlockDragStore.getState().drag).toBeNull();
    expect(onToggleNodeSelection).not.toHaveBeenCalled();
  });

  it('uses a toned node color as the identity surface with theme text', () => {
    render(
      <WorkspaceNodeList
        workspaceId="workspace-1"
        nodes={[{ id: 'node-1', name: 'Corpus', color: '#2563eb' }]}
        selectedNodeIds={[]}
        {...defaultRowActions}
        onToggleNodeSelection={vi.fn()}
      />,
    );

    const identitySurface = screen.getByTestId('workspace-node-row-node-1');
    expect(identitySurface).toHaveStyle({
      backgroundColor: toNodeSurfaceColor('#2563eb'),
    });
    expect(identitySurface).toHaveClass('text-foreground');
    expect(identitySurface.style.color).toBe('');
    expect(identitySurface.style.borderLeftWidth).toBe('');
    expect(screen.getByTestId('data-block-name-head-fade').style.backgroundImage).toContain(
      identitySurface.style.backgroundColor,
    );
  });

  it('defaults an uncoloured node to a toned grey identity surface', () => {
    render(
      <WorkspaceNodeList
        workspaceId="workspace-1"
        nodes={[{ id: 'node-1', name: 'Corpus' }]}
        selectedNodeIds={[]}
        {...defaultRowActions}
        onToggleNodeSelection={vi.fn()}
      />,
    );

    const identitySurface = screen.getByTestId('workspace-node-row-node-1');
    expect(identitySurface).toHaveStyle({
      backgroundColor: toNodeSurfaceColor(GREY),
    });
    expect(identitySurface).toHaveClass('text-foreground');
    expect(identitySurface.style.borderLeftWidth).toBe('');
  });

  it('uses one detached inverse-neutral outline for selection', () => {
    render(
      <WorkspaceNodeList
        workspaceId="workspace-1"
        nodes={nodes}
        selectedNodeIds={['node-1']}
        {...defaultRowActions}
        onToggleNodeSelection={vi.fn()}
      />,
    );

    const selectedSurface = screen.getByTestId('workspace-node-row-node-1');
    expect(selectedSurface).toHaveClass(
      'outline-2',
      'outline-offset-2',
      'outline-data-block-selection',
    );
    expect(selectedSurface).not.toHaveClass('ring-focus/20');
  });

  it('groups pinned nodes before selected non-pinned nodes and regular nodes', () => {
    usePinnedNodesStore.getState().togglePinnedNode('node-3');
    render(
      <WorkspaceNodeList
        {...defaultRowActions}
        workspaceId="workspace-1"
        nodes={orderedNodes}
        selectedNodeIds={['node-2', 'node-3']}
        onToggleNodeSelection={vi.fn()}
      />,
    );

    expect(getRenderedRowNames()).toEqual(['Gamma', 'Beta', 'Alpha']);
  });

  it('pins nodes through the row toolbar and appends them to the pinned group', async () => {
    const user = userEvent.setup();
    render(
      <WorkspaceNodeList
        renderPinnedRowAction={() => null}
        workspaceId="workspace-1"
        nodes={orderedNodes}
        selectedNodeIds={[]}
        onToggleNodeSelection={vi.fn()}
        renderRowActions={(node) => (
          <button
            type="button"
            data-pin-action
            data-pinned={usePinnedNodesStore.getState().pinnedNodeIds.includes(node.id)}
            onClick={() => {
              usePinnedNodesStore.getState().togglePinnedNode(node.id);
            }}
            aria-label={`${usePinnedNodesStore.getState().pinnedNodeIds.includes(node.id) ? 'Unpin' : 'Pin'} ${node.name}`}
          >
            Pin
          </button>
        )}
      />,
    );

    await user.click(screen.getByRole('button', { name: 'Pin Beta' }));

    expect(usePinnedNodesStore.getState().pinnedNodeIds).toEqual(['node-2']);
    expect(getRenderedRowNames()).toEqual(['Beta', 'Alpha', 'Gamma']);
  });

  it('keeps only the pinned pin action visible at rest', () => {
    usePinnedNodesStore.getState().togglePinnedNode('node-2');
    render(
      <WorkspaceNodeList
        workspaceId="workspace-1"
        nodes={orderedNodes}
        selectedNodeIds={[]}
        onToggleNodeSelection={vi.fn()}
        renderPinnedRowAction={(node) => (
          <button type="button" data-pin-action aria-label={`Unpin ${node.name}`}>
            Pin
          </button>
        )}
        renderRowActions={(node) => (
          <>
            <button type="button" data-pin-action aria-label={`Unpin ${node.name}`}>
              Pin
            </button>
            <button type="button" aria-label={`More actions for ${node.name}`}>
              More
            </button>
          </>
        )}
      />,
    );

    const betaRow = screen.getByRole('button', { name: 'Select Beta' });
    const pinVisibility = within(betaRow).getByTestId('pinned-row-pin-action');
    const hoverToolbar = within(betaRow).getByRole('toolbar', { name: 'Actions for Beta' });

    expect(within(pinVisibility).getByRole('button', { name: 'Unpin Beta' })).toBeInTheDocument();
    expect(hoverToolbar).toHaveClass('opacity-0');
    expect(hoverToolbar).toHaveClass('invisible');
    expect(hoverToolbar).toHaveClass('left-1');
    expect(hoverToolbar).not.toHaveClass('right-1');
    expect(hoverToolbar).not.toHaveClass('rounded-md', 'bg-surface', 'p-0.5');
    expect(pinVisibility).toHaveClass('group-focus-within/row:invisible');
  });

  it('lets hover-revealed row actions receive pointer clicks', () => {
    render(
      <WorkspaceNodeList
        renderPinnedRowAction={() => null}
        workspaceId="workspace-1"
        nodes={orderedNodes}
        selectedNodeIds={[]}
        onToggleNodeSelection={vi.fn()}
        renderRowActions={(node) => (
          <button type="button" aria-label={`Add ${node.name}`}>
            Add
          </button>
        )}
      />,
    );

    const betaRow = screen.getByRole('button', { name: 'Select Beta' });
    const hoverToolbar = within(betaRow).getByRole('toolbar', { name: 'Actions for Beta' });

    expect(hoverToolbar).toHaveClass('pointer-events-none');
    expect(hoverToolbar).toHaveClass('group-hover/row:!pointer-events-auto');
    expect(hoverToolbar).toHaveClass(
      'group-focus-within/row:visible',
      'group-focus-within/row:!pointer-events-auto',
      'group-focus-within/row:opacity-100',
    );
  });

  it('keeps long-name suffixes on one line and fades the clipped head', () => {
    render(
      <WorkspaceNodeList
        workspaceId="workspace-1"
        nodes={[{ id: 'node-long', name: longNodeName }]}
        renderPinnedRowAction={() => null}
        selectedNodeIds={[]}
        onToggleNodeSelection={vi.fn()}
        renderRowActions={() => (
          <button type="button" aria-label="Inspect Data Block">
            Inspect
          </button>
        )}
      />,
    );

    const row = screen.getByRole('button', { name: `Select ${longNodeName}` });
    const label = within(row).getByText(longNodeName);
    const nameViewport = within(row).getByTestId('data-block-name');

    expect(label).toHaveClass('whitespace-nowrap');
    expect(label).not.toHaveClass('truncate');
    expect(nameViewport).toHaveClass('max-h-[1lh]');

    const fade = within(row).getByTestId('data-block-name-head-fade');
    expect(fade).toHaveClass('left-0');
    expect(fade).not.toHaveClass('right-0');
    expect(fade).toHaveClass('group-hover/row:w-28');
  });
});
