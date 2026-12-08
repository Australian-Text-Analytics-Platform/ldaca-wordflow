import { create } from 'zustand';
import { devtools } from 'zustand/middleware';
import { immer } from 'zustand/middleware/immer';

/**
 * Data Block selection and the Data Editor's tabs.
 *
 * `selectedNodeIds` is the selection: the blocks highlighted in the Project
 * Graph and the Data Blocks list, and what the graph's Delete removes.
 * `tabNodeIds` is the Data Editor's tab strip, in order: every selected block
 * plus every pinned one. `pinnedNodeIds` are the tabs that stay when their
 * block is not selected (Chao, 4 Dec 2026): pinned from the tab, or by
 * dragging a block from the graph onto the Data Editor. `activeNodeId` is the
 * tab shown; it is always one of `tabNodeIds`, and need not be selected.
 *
 * `selectedNodeIds` keeps the order of the tabs. Pins last for the open
 * Project: `resetSelection` (a Project switch) drops them, `clearSelection`
 * does not.
 *
 * Graph-level selection (React Flow, multi-select pagination, etc.) lives
 * with those feature components — don't add it back here.
 */

interface SelectionState {
  activeNodeId: string | null;
  selectedNodeIds: string[];
  pinnedNodeIds: string[];
  tabNodeIds: string[];
}

interface SelectionActions {
  /** Show a tab without changing the tabs, their order or the selection. */
  activateNode: (nodeId: string) => void;
  /** Reorder the tabs while retaining every current one. */
  reorderSelectedNodes: (nodeIds: string[]) => void;
  /** Close a tab: deselect and unpin its block, and show the nearest remaining tab. */
  removeNode: (nodeId: string) => void;
  /** Replace the selection and choose an explicit valid tab to show; pinned tabs stay. */
  replaceSelectedNodes: (nodeIds: string[], activeNodeId?: string | null) => void;
  /** Toggle selection; a newly selected block is shown. A pinned tab stays when deselected. */
  toggleNode: (nodeId: string) => void;
  /** Deselect everything; pinned tabs stay. */
  clearSelection: () => void;
  /** Pin or unpin a tab; unpinning a block that is not selected closes its tab. */
  togglePinnedNode: (nodeId: string) => void;
  /** Open a block as a pinned tab and show it, without selecting it. */
  openPinnedNode: (nodeId: string) => void;
  /** Drop blocks that no longer exist from the selection, the pins and the tabs. */
  pruneNodes: (existingNodeIds: readonly string[]) => void;
  /** Clear the selection, the pins and the tabs (a Project switch). */
  resetSelection: () => void;
}

type SelectionStore = SelectionState & SelectionActions;

/**
 * Normalizes node membership before selection actions commit it.
 * Used by: `replaceSelectedNodes` and `reorderSelectedNodes`, whose callers can
 * receive repeated ids from graph/list input aggregation or drag payloads.
 * Flow: discard empty ids, keep first occurrence order, and return one stable
 * membership list for the store transition.
 */
const uniqueNodeIds = (nodeIds: readonly string[]): string[] =>
  nodeIds.filter((nodeId, index) => Boolean(nodeId) && nodeIds.indexOf(nodeId) === index);

const sameNodeIds = (left: readonly string[], right: readonly string[]): boolean =>
  left.length === right.length && left.every((nodeId, index) => nodeId === right[index]);

/**
 * Commits a new tab strip. The selection takes the tabs' order, and when the
 * tab shown has gone, the tab that moved into its place is shown, else the
 * one before it.
 */
const commitTabs = (state: SelectionState, tabNodeIds: string[], selected: Set<string>) => {
  const previousIndex = state.activeNodeId ? state.tabNodeIds.indexOf(state.activeNodeId) : -1;
  const pinnedNodeIds = state.pinnedNodeIds.filter((nodeId) => tabNodeIds.includes(nodeId));
  const selectedNodeIds = tabNodeIds.filter((nodeId) => selected.has(nodeId));
  // Unchanged lists keep their identity, so their readers do not re-render.
  if (!sameNodeIds(state.pinnedNodeIds, pinnedNodeIds)) state.pinnedNodeIds = pinnedNodeIds;
  if (!sameNodeIds(state.selectedNodeIds, selectedNodeIds)) state.selectedNodeIds = selectedNodeIds;
  if (!sameNodeIds(state.tabNodeIds, tabNodeIds)) state.tabNodeIds = tabNodeIds;
  if (state.activeNodeId && tabNodeIds.includes(state.activeNodeId)) return;
  state.activeNodeId =
    previousIndex < 0
      ? (tabNodeIds.at(-1) ?? null)
      : (tabNodeIds[previousIndex] ?? tabNodeIds[previousIndex - 1] ?? tabNodeIds.at(-1) ?? null);
};

export const useSelectionStore = create<SelectionStore>()(
  devtools(
    immer((set) => ({
      activeNodeId: null,
      selectedNodeIds: [],
      pinnedNodeIds: [],
      tabNodeIds: [],

      /** Used by data-table tab activation to show a tab without reordering tabs. */
      activateNode: (nodeId) => {
        set((state) => {
          if (!nodeId || !state.tabNodeIds.includes(nodeId)) return;
          state.activeNodeId = nodeId;
        });
      },

      /**
       * Used by the data-table tab strip after drag-and-drop.
       * Flow: accept the caller's order for known tabs, append any omitted
       * current tabs, and leave the independent active pointer unchanged.
       */
      reorderSelectedNodes: (nodeIds) => {
        set((state) => {
          const tabs = new Set(state.tabNodeIds);
          const orderedKnown = uniqueNodeIds(nodeIds).filter((nodeId) => tabs.has(nodeId));
          const omitted = state.tabNodeIds.filter((nodeId) => !orderedKnown.includes(nodeId));
          commitTabs(state, [...orderedKnown, ...omitted], new Set(state.selectedNodeIds));
        });
      },

      /**
       * Used by successful delete mutations and tab-close controls.
       * Flow: the block leaves the selection, the pins and the tabs; when its
       * tab was shown, prefer the tab that moved into its index and otherwise
       * the previous final tab.
       */
      removeNode: (nodeId) => {
        set((state) => {
          if (!state.tabNodeIds.includes(nodeId)) return;
          const selected = new Set(state.selectedNodeIds);
          selected.delete(nodeId);
          commitTabs(
            state,
            state.tabNodeIds.filter((id) => id !== nodeId),
            selected,
          );
        });
      },

      /**
       * Used by graph/list selection replacement and created-node success flows.
       * Flow: the tabs become the given blocks in the given order; a pinned
       * tab outside them keeps its place in the strip. Without a valid
       * explicit tab to show, the last selected block is shown.
       */
      replaceSelectedNodes: (nodeIds, activeNodeId) => {
        set((state) => {
          const selectedNodeIds = uniqueNodeIds(nodeIds);
          const selected = new Set(selectedNodeIds);
          const tabNodeIds = [...selectedNodeIds];
          state.tabNodeIds.forEach((nodeId, index) => {
            if (selected.has(nodeId) || !state.pinnedNodeIds.includes(nodeId)) return;
            tabNodeIds.splice(Math.min(index, tabNodeIds.length), 0, nodeId);
          });
          const nextActive =
            activeNodeId && tabNodeIds.includes(activeNodeId)
              ? activeNodeId
              : selectedNodeIds.at(-1);
          if (nextActive) state.activeNodeId = nextActive;
          commitTabs(state, tabNodeIds, selected);
        });
      },

      /**
       * Used by graph and sidebar row clicks for membership selection.
       * Flow: a newly selected block gets a tab, if it has none, and is
       * shown. A deselected block loses its tab unless the tab is pinned.
       */
      toggleNode: (nodeId) => {
        set((state) => {
          if (!nodeId) return;
          const selected = new Set(state.selectedNodeIds);
          if (!selected.has(nodeId)) {
            selected.add(nodeId);
            state.activeNodeId = nodeId;
            commitTabs(
              state,
              state.tabNodeIds.includes(nodeId) ? state.tabNodeIds : [...state.tabNodeIds, nodeId],
              selected,
            );
            return;
          }
          selected.delete(nodeId);
          commitTabs(
            state,
            state.pinnedNodeIds.includes(nodeId)
              ? state.tabNodeIds
              : state.tabNodeIds.filter((id) => id !== nodeId),
            selected,
          );
        });
      },

      /** Used by the Clear selection controls and preprocessing mutations that reset selection. */
      clearSelection: () => {
        set((state) => {
          if (state.selectedNodeIds.length === 0) return;
          commitTabs(
            state,
            state.tabNodeIds.filter((nodeId) => state.pinnedNodeIds.includes(nodeId)),
            new Set(),
          );
        });
      },

      /** Used by the pin on a Data Editor tab and in the list of all tabs. */
      togglePinnedNode: (nodeId) => {
        set((state) => {
          if (!nodeId || !state.tabNodeIds.includes(nodeId)) return;
          if (!state.pinnedNodeIds.includes(nodeId)) {
            state.pinnedNodeIds.push(nodeId);
            return;
          }
          state.pinnedNodeIds = state.pinnedNodeIds.filter((id) => id !== nodeId);
          if (state.selectedNodeIds.includes(nodeId)) return;
          commitTabs(
            state,
            state.tabNodeIds.filter((id) => id !== nodeId),
            new Set(state.selectedNodeIds),
          );
        });
      },

      /** Used when a Data Block is dropped on the Data Editor. */
      openPinnedNode: (nodeId) => {
        set((state) => {
          if (!nodeId) return;
          if (!state.pinnedNodeIds.includes(nodeId)) state.pinnedNodeIds.push(nodeId);
          if (!state.tabNodeIds.includes(nodeId)) state.tabNodeIds.push(nodeId);
          state.activeNodeId = nodeId;
        });
      },

      /** Used once the Project's Data Blocks are known, and after each change to them. */
      pruneNodes: (existingNodeIds) => {
        set((state) => {
          const existing = new Set(existingNodeIds);
          if (state.tabNodeIds.every((nodeId) => existing.has(nodeId))) return;
          commitTabs(
            state,
            state.tabNodeIds.filter((nodeId) => existing.has(nodeId)),
            new Set(state.selectedNodeIds),
          );
        });
      },

      /** Used when the open Project changes. */
      resetSelection: () => {
        set((state) => {
          state.activeNodeId = null;
          state.selectedNodeIds = [];
          state.pinnedNodeIds = [];
          state.tabNodeIds = [];
        });
      },
    })),
    { name: 'selection-store' },
  ),
);
