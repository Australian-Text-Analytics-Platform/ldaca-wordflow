import { useEffect } from 'react';

import { useWorkspaceActions } from '@/features/workspace/common/hooks/useWorkspaceActions';
import {
  DROP_TARGET_ATTRIBUTE,
  registerDataBlockDropTarget,
  useDataBlockDragStore,
} from '@/stores/dataBlockDragStore';

const DATA_EDITOR_DROP_TARGET_ID = 'data-editor';

/**
 * Makes the Data Editor a drop target for Data Blocks dragged from the Project
 * Graph (Chao, 4 Dec 2026). A dropped block opens as a pinned tab and is
 * shown; it is not selected, and the tab stays until it is unpinned or
 * closed. Drags from the Data Blocks list are left to the tools: the list is
 * too far from the Data Editor to drag across.
 * Used by: WorkspaceDataTableFeature, on its outer box, so an empty Data
 * Editor takes a drop too.
 */
export function useDataEditorDropTarget() {
  const { openPinnedNode } = useWorkspaceActions();
  const dragActive = useDataBlockDragStore((state) => state.drag?.source === 'graph');
  const dragOver = useDataBlockDragStore(
    (state) =>
      state.drag?.resolution.kind === 'target' &&
      state.drag.resolution.id === DATA_EDITOR_DROP_TARGET_ID,
  );

  useEffect(
    () =>
      registerDataBlockDropTarget(DATA_EDITOR_DROP_TARGET_ID, {
        title: 'Data Editor',
        hint: 'Open as a pinned tab',
        source: 'graph',
        standalone: true,
        add: openPinnedNode,
      }),
    [openPinnedNode],
  );

  return {
    dragActive,
    dragOver,
    targetProps: { [DROP_TARGET_ATTRIBUTE]: DATA_EDITOR_DROP_TARGET_ID },
  };
}
