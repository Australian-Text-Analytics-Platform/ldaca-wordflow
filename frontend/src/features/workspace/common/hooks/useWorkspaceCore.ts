import { useShallow } from 'zustand/react/shallow';
import { useAuth } from '@/features/auth/hooks/useAuth';
import { useSelectionStore } from '@/stores/selectionStore';

/**
 * Reads the selection store fields the workspace feature owns.
 * Called only by useWorkspaceCore so query and mutation composition shares one
 * shallow selection subscription.
 */
const useSelectionSlice = () =>
  useSelectionStore(
    useShallow((state) => ({
      activeNodeId: state.activeNodeId,
      selectedNodeIds: state.selectedNodeIds,
      pinnedNodeIds: state.pinnedNodeIds,
      tabNodeIds: state.tabNodeIds,
      activateNode: state.activateNode,
      reorderSelectedNodes: state.reorderSelectedNodes,
      removeNode: state.removeNode,
      replaceSelectedNodes: state.replaceSelectedNodes,
      toggleNode: state.toggleNode,
      clearSelection: state.clearSelection,
      togglePinnedNode: state.togglePinnedNode,
      openPinnedNode: state.openPinnedNode,
      pruneNodes: state.pruneNodes,
      resetSelection: state.resetSelection,
    })),
  );

/**
 * Core workspace wiring for auth and semantic node selection. Data-view request state is intentionally
 * absent: `useWorkspaceDataTable` owns its per-node pagination/sort/filter
 * lifecycle and server query.
 * Used by: `useWorkspaceInternal`, which supplies these client-state inputs to
 * query and mutation hooks before building provider slices.
 * Flow: read authenticated readiness plus selection and operation state, clear
 * selection at workspace boundaries, and expose the query gate, semantic
 * selection actions, and operation helpers to the workspace orchestrator.
 */
export const useWorkspaceCore = () => {
  const { isAuthenticated, user } = useAuth();
  const {
    activeNodeId,
    selectedNodeIds,
    pinnedNodeIds,
    tabNodeIds,
    activateNode,
    reorderSelectedNodes,
    removeNode,
    replaceSelectedNodes,
    toggleNode,
    clearSelection,
    togglePinnedNode,
    openPinnedNode,
    pruneNodes,
    resetSelection,
  } = useSelectionSlice();

  return {
    isAuthenticated,
    userId: user?.id ?? '__anonymous__',
    activeNodeId,
    selectedNodeIds,
    pinnedNodeIds,
    tabNodeIds,
    activateNode,
    reorderSelectedNodes,
    removeNode,
    replaceSelectedNodes,
    toggleNode,
    clearSelection,
    togglePinnedNode,
    openPinnedNode,
    pruneNodes,
    resetSelection,
  } as const;
};
