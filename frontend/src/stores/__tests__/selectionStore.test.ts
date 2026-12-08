import { beforeEach, describe, expect, it } from 'vitest';
import { useSelectionStore } from '../selectionStore';

describe('useSelectionStore', () => {
  beforeEach(() => {
    useSelectionStore.getState().resetSelection();
  });

  it('removes a non-active node without changing the active node', () => {
    const store = useSelectionStore.getState();
    store.replaceSelectedNodes(['node-a', 'node-b', 'node-c'], 'node-b');

    useSelectionStore.getState().removeNode('node-a');

    expect(useSelectionStore.getState()).toMatchObject({
      activeNodeId: 'node-b',
      selectedNodeIds: ['node-b', 'node-c'],
    });
  });

  it('activates the nearest remaining tab when the active node is removed', () => {
    const store = useSelectionStore.getState();
    store.replaceSelectedNodes(['node-a', 'node-b', 'node-c'], 'node-b');

    useSelectionStore.getState().removeNode('node-b');

    expect(useSelectionStore.getState()).toMatchObject({
      activeNodeId: 'node-c',
      selectedNodeIds: ['node-a', 'node-c'],
    });
  });

  it('uses the reordered tab position when choosing a deletion fallback', () => {
    const store = useSelectionStore.getState();
    store.replaceSelectedNodes(['node-a', 'node-b', 'node-c'], 'node-c');
    store.reorderSelectedNodes(['node-c', 'node-a', 'node-b']);

    useSelectionStore.getState().removeNode('node-c');

    expect(useSelectionStore.getState()).toMatchObject({
      activeNodeId: 'node-a',
      selectedNodeIds: ['node-a', 'node-b'],
    });
  });

  it('reorders membership without changing the active node', () => {
    const store = useSelectionStore.getState();
    store.replaceSelectedNodes(['node-a', 'node-b', 'node-c'], 'node-b');

    store.reorderSelectedNodes(['node-c', 'node-a', 'node-b']);

    expect(useSelectionStore.getState()).toMatchObject({
      activeNodeId: 'node-b',
      selectedNodeIds: ['node-c', 'node-a', 'node-b'],
    });
  });

  it('does not add or reorder membership when activating an absent node', () => {
    const store = useSelectionStore.getState();
    store.replaceSelectedNodes(['node-a', 'node-b'], 'node-a');

    store.activateNode('node-missing');

    expect(useSelectionStore.getState()).toMatchObject({
      activeNodeId: 'node-a',
      selectedNodeIds: ['node-a', 'node-b'],
    });
  });

  it('gives every selected Data Block a tab, in the order selected', () => {
    const store = useSelectionStore.getState();
    store.toggleNode('node-a');
    store.toggleNode('node-b');

    expect(useSelectionStore.getState()).toMatchObject({
      activeNodeId: 'node-b',
      selectedNodeIds: ['node-a', 'node-b'],
      tabNodeIds: ['node-a', 'node-b'],
      pinnedNodeIds: [],
    });

    store.toggleNode('node-b');
    expect(useSelectionStore.getState()).toMatchObject({
      activeNodeId: 'node-a',
      selectedNodeIds: ['node-a'],
      tabNodeIds: ['node-a'],
    });
  });

  describe('pinned tabs (Chao, 4 Dec 2026)', () => {
    it('keeps a pinned tab, still shown, when its Data Block is deselected', () => {
      const store = useSelectionStore.getState();
      store.replaceSelectedNodes(['node-a', 'node-b'], 'node-b');
      store.togglePinnedNode('node-b');

      store.toggleNode('node-b');

      expect(useSelectionStore.getState()).toMatchObject({
        activeNodeId: 'node-b',
        selectedNodeIds: ['node-a'],
        tabNodeIds: ['node-a', 'node-b'],
        pinnedNodeIds: ['node-b'],
      });

      // Selecting it again shows its tab where it is; no second tab appears.
      store.activateNode('node-a');
      store.toggleNode('node-b');
      expect(useSelectionStore.getState()).toMatchObject({
        activeNodeId: 'node-b',
        selectedNodeIds: ['node-a', 'node-b'],
        tabNodeIds: ['node-a', 'node-b'],
      });
    });

    it('opens a dropped Data Block as a pinned tab and shows it, without selecting it', () => {
      const store = useSelectionStore.getState();
      store.toggleNode('node-a');

      store.openPinnedNode('node-b');

      expect(useSelectionStore.getState()).toMatchObject({
        activeNodeId: 'node-b',
        selectedNodeIds: ['node-a'],
        tabNodeIds: ['node-a', 'node-b'],
        pinnedNodeIds: ['node-b'],
      });

      // Dropping a Data Block that is already open pins its tab.
      store.openPinnedNode('node-a');
      expect(useSelectionStore.getState()).toMatchObject({
        activeNodeId: 'node-a',
        selectedNodeIds: ['node-a'],
        tabNodeIds: ['node-a', 'node-b'],
        pinnedNodeIds: ['node-b', 'node-a'],
      });
    });

    it('keeps pinned tabs through Clear selection and a replaced selection', () => {
      const store = useSelectionStore.getState();
      store.replaceSelectedNodes(['node-a', 'node-b', 'node-c'], 'node-a');
      store.togglePinnedNode('node-b');

      store.clearSelection();
      expect(useSelectionStore.getState()).toMatchObject({
        activeNodeId: 'node-b',
        selectedNodeIds: [],
        tabNodeIds: ['node-b'],
        pinnedNodeIds: ['node-b'],
      });

      // Join and Stack select the Data Block they made.
      store.replaceSelectedNodes(['node-new'], 'node-new');
      expect(useSelectionStore.getState()).toMatchObject({
        activeNodeId: 'node-new',
        selectedNodeIds: ['node-new'],
        tabNodeIds: ['node-b', 'node-new'],
        pinnedNodeIds: ['node-b'],
      });
    });

    it('keeps a pinned tab in its place when the selection around it is replaced', () => {
      const store = useSelectionStore.getState();
      store.replaceSelectedNodes(['node-a', 'node-b', 'node-c'], 'node-a');
      store.togglePinnedNode('node-b');

      store.replaceSelectedNodes(['node-d', 'node-e']);

      expect(useSelectionStore.getState()).toMatchObject({
        activeNodeId: 'node-e',
        selectedNodeIds: ['node-d', 'node-e'],
        tabNodeIds: ['node-d', 'node-b', 'node-e'],
      });
    });

    it('closes a pinned tab from its close button: unpinned and deselected', () => {
      const store = useSelectionStore.getState();
      store.replaceSelectedNodes(['node-a', 'node-b'], 'node-b');
      store.togglePinnedNode('node-b');

      store.removeNode('node-b');

      expect(useSelectionStore.getState()).toMatchObject({
        activeNodeId: 'node-a',
        selectedNodeIds: ['node-a'],
        tabNodeIds: ['node-a'],
        pinnedNodeIds: [],
      });
    });

    it('unpins a selected tab in place, and closes an unselected one', () => {
      const store = useSelectionStore.getState();
      store.replaceSelectedNodes(['node-a'], 'node-a');
      store.togglePinnedNode('node-a');
      store.openPinnedNode('node-b');

      store.togglePinnedNode('node-a');
      expect(useSelectionStore.getState()).toMatchObject({
        selectedNodeIds: ['node-a'],
        tabNodeIds: ['node-a', 'node-b'],
        pinnedNodeIds: ['node-b'],
      });

      store.togglePinnedNode('node-b');
      expect(useSelectionStore.getState()).toMatchObject({
        activeNodeId: 'node-a',
        selectedNodeIds: ['node-a'],
        tabNodeIds: ['node-a'],
        pinnedNodeIds: [],
      });
    });

    it('reorders pinned and selected tabs together', () => {
      const store = useSelectionStore.getState();
      store.replaceSelectedNodes(['node-a', 'node-c'], 'node-a');
      store.openPinnedNode('node-b');

      store.reorderSelectedNodes(['node-b', 'node-c', 'node-a']);

      expect(useSelectionStore.getState()).toMatchObject({
        activeNodeId: 'node-b',
        selectedNodeIds: ['node-c', 'node-a'],
        tabNodeIds: ['node-b', 'node-c', 'node-a'],
      });
    });

    it('drops deleted Data Blocks, pinned or not, and leaves the rest untouched', () => {
      const store = useSelectionStore.getState();
      store.replaceSelectedNodes(['node-a', 'node-b'], 'node-a');
      store.openPinnedNode('node-c');
      const before = useSelectionStore.getState();

      store.pruneNodes(['node-a', 'node-b', 'node-c', 'node-other']);
      expect(useSelectionStore.getState().tabNodeIds).toBe(before.tabNodeIds);

      store.pruneNodes(['node-a']);
      expect(useSelectionStore.getState()).toMatchObject({
        activeNodeId: 'node-a',
        selectedNodeIds: ['node-a'],
        tabNodeIds: ['node-a'],
        pinnedNodeIds: [],
      });
    });

    it('forgets the pinned tabs when another Project opens', () => {
      const store = useSelectionStore.getState();
      store.toggleNode('node-a');
      store.openPinnedNode('node-b');

      store.resetSelection();

      expect(useSelectionStore.getState()).toMatchObject({
        activeNodeId: null,
        selectedNodeIds: [],
        tabNodeIds: [],
        pinnedNodeIds: [],
      });
    });
  });
});
