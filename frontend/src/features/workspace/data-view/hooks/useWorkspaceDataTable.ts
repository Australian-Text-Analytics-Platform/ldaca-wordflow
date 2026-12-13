import { useCallback, useEffect, useState } from 'react';
import type { SortingState } from '@tanstack/react-table';
import { useQuery } from '@tanstack/react-query';
import { toast } from 'sonner';
import { useWorkspaceActions } from '@/features/workspace/common/hooks/useWorkspaceActions';
import { useWorkspaceData } from '@/features/workspace/common/hooks/useWorkspaceData';
import { useWorkspaceSelection } from '@/features/workspace/common/hooks/useWorkspaceSelection';
import { DataType } from 'apache-arrow';
import { queryWorkspaceSqlTable, sqlOrder, sqlTable, type SqlEmptyKind } from '@/api';
import { previewNodeEditTable } from '@/api/tableApi';
import { useSelectionStore } from '@/stores/selectionStore';
import {
  DATA_EDITOR_TOOL_LABELS,
  type DataEditorTool,
  useDataEditorToolStore,
} from '../dataEditorToolStore';
import type { NodeDataResponse } from '@/api/frontendModels';
import { isSupportedColumnField } from '@/lib/arrow/semanticTypes';
import {
  type ArrowField,
  isArrowDictionaryField,
  isArrowStringField,
} from '@/lib/arrow/arrowTable';
import { createNodeDataRequest, queryKeys, type NodeDataRequest } from '@/lib/queryKeys';
import type { WorkspaceTableProps } from '../components/WorkspaceTable';
import {
  castTypeLabel,
  getTypeDisplayName,
  type ColumnCastType,
} from '../services/schemaMutations';
import { presentError } from '@/lib/errorPresentation';
import type { CastRequestExtras } from './useColumnMutations';
import { normalizeNodeColor } from '@/lib/nodeColor';

export interface WorkspaceDataTableHeaderInfo {
  nodeLabel: string;
  tabPosition: number;
  totalTabs: number;
  isEmptyTable: boolean;
  canUndo: boolean;
  canRedo: boolean;
  /** Column names of the Data Block, for the Delete columns dialog. */
  columns: string[];
  /** What the corpus overview needs (issue 327); null without a Data Block. */
  overview: {
    workspaceId: string;
    nodeId: string;
    shape: readonly [number | null, number | null] | null;
    textColumns: string[];
    documentColumn: string | null;
  } | null;
}

interface WorkspaceDataTableNodeActions {
  onDelete?: () => void;
  onUndo?: () => void;
  onRedo?: () => void;
  onDeleteColumns?: (columns: string[]) => Promise<void>;
  /** Opens a Data Editor tool on this Data Block (issue 143). */
  onOpenTool?: (
    tool: DataEditorTool,
    options?: { column?: string | null; operation?: string | null },
  ) => void;
}

/** A block switch while a tool has unfinished settings (issue 143). */
interface DataEditorSwitchGuard {
  toolLabel: string;
  nodeName: string;
  onKeepEditing: () => void;
  onDiscard: () => void;
}

interface WorkspaceSelectionTab {
  id: string;
  label: string;
  isActive: boolean;
  /** Whether the tab stays when its Data Block is not selected. */
  isPinned: boolean;
  /** Whether the Data Block is selected; unpinning an unselected one closes its tab. */
  isSelected: boolean;
  /** The Data Block's colour, as in the Project Graph (issue 561), or null. */
  color?: string | null;
}

export interface WorkspaceSelectionTabsState {
  shouldShowTabs: boolean;
  tabs: WorkspaceSelectionTab[];
  tabPosition: number;
  totalTabs: number;
  onTabChange: (nodeId: string) => void;
  onTabClose: (nodeId: string) => void;
  onTabReorder: (orderedNodeIds: string[]) => void;
  /** Pins or unpins a tab. */
  onTabTogglePin: (nodeId: string) => void;
  /** Renames the Data Block behind a tab (double-click the active tab, issue 206). */
  onTabRename?: (nodeId: string, name: string) => Promise<unknown>;
}

export interface WorkspaceDataTableViewModel {
  selectedNode: ReturnType<typeof useWorkspaceSelection>['selectedNode'];
  header: WorkspaceDataTableHeaderInfo;
  nodeActions: WorkspaceDataTableNodeActions;
  /** Set while the user must choose to keep or discard unfinished tool settings. */
  switchGuard: DataEditorSwitchGuard | null;
  tabs: WorkspaceSelectionTabsState;
  table: WorkspaceTableProps;
  loading: {
    nodeData: boolean;
  };
}

/** The table request plus how the sorted column's empty values are recognised (issue 317). */
type DataViewRequest = NodeDataRequest & { sort_empty: SqlEmptyKind };

const DEFAULT_NODE_TABLE_REQUEST: DataViewRequest = {
  ...createNodeDataRequest({ page: 1, page_size: 20 }),
  sort_empty: 'missing',
};

/** Text and category columns also hold blank text; float columns also hold NaN. */
const sqlEmptyKind = (field: ArrowField | undefined): SqlEmptyKind => {
  if (!field) return 'missing';
  if (isArrowStringField(field) || isArrowDictionaryField(field)) return 'text';
  return DataType.isFloat(field.type) ? 'float' : 'missing';
};

const EMPTY_NODE_DATA: NodeDataResponse = Object.freeze({
  page: 1,
  page_size: 20,
  rows: [],
  columns: [],
  columnFields: {},
  has_next: false,
});

/**
 * Creates one tab descriptor for the multi-selected-node tab strip.
 * Called while mapping selected node ids into WorkspaceSelectionTabs props.
 * Flow: accept a selected node id, fall back to that id when no label is available, and attach the active-tab flag.
 */
const buildTabDescriptor = (
  node: WorkspaceSelectionTab['id'],
  label?: string,
  isActive = false,
) => ({
  id: node,
  label: label ?? node,
  isActive,
});

interface WorkspaceNodeDisplayLike {
  id?: string;
  name?: string;
  shape?: [number | null, number | null] | number[];
}

/**
 * Resolves the display label for data-view headers and selection tabs.
 * Used for the active-node header and each selected-node tab label.
 * Flow: return undefined for missing node data, otherwise prefer the display name and fall back to the node id.
 */
const resolveNodeDisplayLabel = (
  node: WorkspaceNodeDisplayLike | null | undefined,
): string | undefined => {
  if (!node) {
    return undefined;
  }

  // Empty name falls back to id, so `||` is intentional (a blank node name should show the id).
  // eslint-disable-next-line @typescript-eslint/prefer-nullish-coalescing
  return node.name || node.id;
};

/**
 * Composes workspace data, selection, actions, and table callbacks into the
 * view model consumed by `WorkspaceDataTableFeature`.
 * Used by: `WorkspaceDataTableFeature`, which needs one view model for the
 * header, canonical selection tabs, selected-node query, and `WorkspaceTable`.
 * Flow: read canonical selection membership, own per-workspace/node table
 * requests and their query, then adapt tabs, request controls, and mutations
 * into table props.
 */
/** Columns a Data Editor tool can use: topic coverage can be copied but not read as text (issue 200). */
/** Each column's plain type name, for the Data Editor's text-result note (issue 318). */
const toolColumnTypes = (nodeData: NodeDataResponse): Record<string, string> =>
  Object.fromEntries(
    nodeData.columns.map((column) => [column, getTypeDisplayName(nodeData.columnFields[column])]),
  );

const toolColumns = (tool: DataEditorTool, nodeData: NodeDataResponse): string[] =>
  tool === 'duplicate'
    ? nodeData.columns
    : nodeData.columns.filter((column) => isSupportedColumnField(nodeData.columnFields[column]));

export const useWorkspaceDataTable = (): WorkspaceDataTableViewModel => {
  const { currentWorkspaceId } = useWorkspaceData();
  const { activeNodeId, selectedNode, selectedNodeIds, tabNodes, tabNodeIds, pinnedNodeIds } =
    useWorkspaceSelection();
  const {
    castColumn,
    filterNode,
    renameColumn,
    deleteColumn,
    deleteColumns,
    undoNode,
    redoNode,
    refreshNodeSchema,
    deleteNode,
    renameNode,
    activateNode,
    reorderSelectedNodes,
    removeNode,
    togglePinnedNode,
  } = useWorkspaceActions();

  // The tab strip also carries the Data Editor title and renaming, so it
  // shows from one tab up (issue 206). A tab is a selected Data Block or a
  // pinned one.
  const shouldShowTabs = tabNodeIds.length > 0;

  const nodeById = (() => {
    const map = new Map<string, (typeof tabNodes)[number]>();
    tabNodes.forEach((node) => {
      if (node.id) {
        map.set(node.id, node);
      }
    });
    return map;
  })();

  const displayTabIds = tabNodeIds;

  const activeTabIndex = displayTabIds.findIndex((id) => id === activeNodeId);
  const tabPosition = activeTabIndex >= 0 ? activeTabIndex + 1 : displayTabIds.length > 0 ? 1 : 0;

  /**
   * Shows a tab's Data Block.
   * Called by: `WorkspaceSelectionTabs` when a user activates a tab.
   * Why: tab activation changes the active pointer without changing the tabs,
   * their order or the selection.
   */
  const handleTabChange = (nodeId: string) => {
    if (!nodeId || nodeId === activeNodeId || !tabNodeIds.includes(nodeId)) {
      return;
    }
    activateNode(nodeId);
  };

  /**
   * Closes a tab: its Data Block is deselected and unpinned.
   * Called by: `WorkspaceSelectionTabs` close controls.
   * Why: the selection store owns active fallback when either an active or
   * non-active tab closes.
   */
  const handleTabClose = (nodeId: string) => {
    if (!nodeId) {
      return;
    }
    removeNode(nodeId);
  };

  /**
   * Persists a drag-and-drop reordering of the selection tab strip.
   * Called by: WorkspaceSelectionTabs via the shared EditorTabs ``onReorder``.
   * Why: ordered membership belongs to the selection store, so every graph,
   * list, and table consumer sees the same order and active fallback.
   */
  const handleTabReorder = (orderedNodeIds: string[]) => {
    reorderSelectedNodes(orderedNodeIds);
  };

  const tableStateKey =
    currentWorkspaceId && activeNodeId ? `${currentWorkspaceId}\0${activeNodeId}` : '';
  const [requestByNode, setRequestByNode] = useState<Record<string, DataViewRequest>>({});
  const nodeTableRequest = tableStateKey
    ? (requestByNode[tableStateKey] ?? DEFAULT_NODE_TABLE_REQUEST)
    : DEFAULT_NODE_TABLE_REQUEST;
  const nodeTableSql = activeNodeId
    ? `SELECT * FROM ${sqlTable(activeNodeId)}${
        nodeTableRequest.sort_by
          ? ` ORDER BY ${sqlOrder(nodeTableRequest.sort_by, nodeTableRequest.descending, nodeTableRequest.sort_empty)}`
          : ''
      }`
    : '';

  /**
   * Updates the active table request without coupling it to selection state.
   * Called by: TanStack Table pagination, sorting, and filter adapters below.
   * Flow: start from the current complete request, apply one transition, and
   * retain each workspace/node's request while Data View remains mounted.
   */
  const updateNodeTableRequest = (updater: (request: DataViewRequest) => DataViewRequest) => {
    if (!tableStateKey) return;
    setRequestByNode((current) => {
      const existing = current[tableStateKey] ?? DEFAULT_NODE_TABLE_REQUEST;
      const next = updater(existing);
      return next === existing ? current : { ...current, [tableStateKey]: next };
    });
  };

  const nodeDataQuery = useQuery({
    queryKey: queryKeys.workspaceSql(
      currentWorkspaceId ?? '',
      activeNodeId ? [activeNodeId] : [],
      nodeTableSql,
      nodeTableRequest.page,
      nodeTableRequest.page_size,
    ),
    enabled: Boolean(currentWorkspaceId && activeNodeId),
    // Keep the active Data Block's table mounted while paging or sorting
    // changes its SQL projection. Never carry rows into another owner.
    placeholderData: (previousData, previousQuery) => {
      if (!currentWorkspaceId || !activeNodeId || !previousQuery) return undefined;
      const previousKey = previousQuery.queryKey;
      const previousRequest = previousKey[3];
      const previousNodeIds = previousRequest.nodeIds;
      return previousKey[1] === currentWorkspaceId &&
        previousNodeIds.length === 1 &&
        previousNodeIds[0] === activeNodeId
        ? previousData
        : undefined;
    },
    /**
     * Fetches the active node page for `WorkspaceTable`.
     * Called by: TanStack Query when the complete request value changes.
     * Why: the exact object in the cache key is also sent to the generated SDK,
     * preventing cache reuse across operator-only or default-shape changes.
     */
    queryFn: async () => {
      if (!currentWorkspaceId || !activeNodeId) {
        throw new Error('Missing Project or Data Block');
      }
      return await queryWorkspaceSqlTable({
        path: { workspace_id: currentWorkspaceId },
        body: {
          mode: 'query',
          node_ids: [activeNodeId],
          sql: nodeTableSql,
          page: nodeTableRequest.page,
          page_size: nodeTableRequest.page_size,
        },
      });
    },
    staleTime: 30 * 1000,
  });
  // Every consumer of a Workspace SQL key shares the raw Arrow page. Data View
  // derives its presentation model after the cache boundary so Annotation and
  // other feature projections cannot install an incompatible cached shape.
  const nodeData: NodeDataResponse = nodeDataQuery.data
    ? {
        page: nodeTableRequest.page,
        page_size: nodeTableRequest.page_size,
        rows: nodeDataQuery.data.rows,
        columns: nodeDataQuery.data.columns,
        columnFields: Object.fromEntries(
          nodeDataQuery.data.schema.map((column) => [column.name, column.field]),
        ),
        has_next: nodeDataQuery.data.hasNext,
      }
    : EMPTY_NODE_DATA;

  // A Data Editor tool previews its edit in this table (issue 143).
  const toolState = useDataEditorToolStore();
  const previewRequest =
    toolState.tool && toolState.nodeId === activeNodeId ? toolState.request : null;
  const previewQuery = useQuery({
    queryKey: [
      'workspaces',
      currentWorkspaceId ?? '',
      'nodes',
      activeNodeId ?? '',
      'edit-preview',
      previewRequest,
      nodeTableRequest.page,
      nodeTableRequest.page_size,
    ],
    enabled: Boolean(currentWorkspaceId && activeNodeId && previewRequest),
    placeholderData: (previousData) => previousData,
    queryFn: async () => {
      if (!currentWorkspaceId || !activeNodeId || !previewRequest) {
        throw new Error('Missing Project, Data Block, or edit to preview');
      }
      return await previewNodeEditTable({
        path: { workspace_id: currentWorkspaceId, node_id: activeNodeId },
        body: previewRequest,
        query: { page: nodeTableRequest.page, page_size: nodeTableRequest.page_size },
      });
    },
  });
  const previewing = Boolean(previewRequest && previewQuery.data);
  const setChangedRows = toolState.setChangedRows;
  const previewChangedRows = previewRequest ? (previewQuery.data?.changedRows ?? null) : null;
  useEffect(() => {
    setChangedRows(previewChangedRows);
  }, [previewChangedRows, setChangedRows]);
  // A failed preview shows its reason in the panel and holds back Apply
  // (issue 285): before, the status stayed "Previewing…" and Apply could
  // commit an edit the Data Block then could not read.
  const setPreviewError = toolState.setPreviewError;
  const previewErrorMessage =
    previewRequest && previewQuery.error
      ? presentError(previewQuery.error, 'The edit could not be previewed.').message
      : null;
  useEffect(() => {
    setPreviewError(previewErrorMessage);
  }, [previewErrorMessage, setPreviewError]);
  const setPreviewSample = toolState.setPreviewSample;
  const sampleColumn = toolState.highlightColumns[0];
  const previewPage = previewRequest ? previewQuery.data : undefined;
  const sampleRaw =
    sampleColumn && previewPage?.columns.includes(sampleColumn)
      ? previewPage.rows[0]?.[sampleColumn]
      : undefined;
  // Missing, NaN, and blank text all read as "empty" (issues 166 and 176);
  // JSON.stringify would otherwise show NaN as "null".
  const previewSample =
    sampleRaw === undefined
      ? undefined
      : sampleRaw === null ||
          (typeof sampleRaw === 'number' && Number.isNaN(sampleRaw)) ||
          (typeof sampleRaw === 'string' && sampleRaw.trim() === '')
        ? null
        : typeof sampleRaw === 'string'
          ? sampleRaw
          : JSON.stringify(sampleRaw);
  useEffect(() => {
    setPreviewSample(previewSample);
  }, [previewSample, setPreviewSample]);
  const shownData: NodeDataResponse =
    previewing && previewQuery.data
      ? {
          page: nodeTableRequest.page,
          page_size: nodeTableRequest.page_size,
          rows: previewQuery.data.rows,
          columns: previewQuery.data.columns,
          columnFields: Object.fromEntries(
            previewQuery.data.schema.map((column) => [column.name, column.field]),
          ),
          has_next: previewQuery.data.hasNext,
        }
      : nodeData;

  // The tool stays open after Apply (issue 217), so its column choices
  // follow the Data Block's committed columns, never the preview's.
  const setToolColumns = toolState.setColumns;
  const openToolKind = toolState.tool;
  const toolOnActiveBlock = openToolKind !== null && toolState.nodeId === activeNodeId;
  const committedColumns =
    toolOnActiveBlock && nodeDataQuery.data && !nodeDataQuery.isPlaceholderData
      ? toolColumns(openToolKind, nodeData)
      : null;
  const committedTypes = committedColumns ? toolColumnTypes(nodeData) : null;
  const committedColumnsKey = committedColumns
    ? JSON.stringify([committedColumns, committedTypes])
    : '';
  useEffect(() => {
    if (committedColumns) {
      setToolColumns(committedColumns, committedTypes ?? undefined, nodeData.columnFields);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the key captures the columns
  }, [committedColumnsKey, setToolColumns]);

  // Switching blocks: close an untouched tool, or ask before discarding.
  const toolNodeId = toolState.tool ? toolState.nodeId : null;
  const switchedAway = toolNodeId !== null && activeNodeId !== toolNodeId;
  const closeTool = toolState.close;
  const untouchedSwitch = switchedAway && !toolState.dirty;
  useEffect(() => {
    if (untouchedSwitch) closeTool();
  }, [untouchedSwitch, closeTool]);
  const switchGuard: DataEditorSwitchGuard | null =
    switchedAway && toolState.dirty && toolState.tool && toolNodeId
      ? {
          toolLabel: DATA_EDITOR_TOOL_LABELS[toolState.tool],
          nodeName: toolState.nodeName,
          onKeepEditing: () => {
            const selection = useSelectionStore.getState();
            if (selection.tabNodeIds.includes(toolNodeId)) {
              selection.activateNode(toolNodeId);
            } else {
              selection.replaceSelectedNodes(
                [...selection.selectedNodeIds, toolNodeId],
                toolNodeId,
              );
            }
          },
          onDiscard: closeTool,
        }
      : null;

  const header: WorkspaceDataTableHeaderInfo = {
    nodeLabel: resolveNodeDisplayLabel(selectedNode) ?? 'Unknown Data Block',
    tabPosition,
    totalTabs: tabNodeIds.length,
    isEmptyTable: nodeData.rows.length === 0,
    canUndo: selectedNode?.can_undo ?? false,
    canRedo: selectedNode?.can_redo ?? false,
    columns: nodeData.columns,
    overview:
      currentWorkspaceId && selectedNode?.id
        ? {
            workspaceId: currentWorkspaceId,
            nodeId: selectedNode.id,
            shape: selectedNode.shape ?? null,
            textColumns: nodeData.columns.filter(
              (column) => getTypeDisplayName(nodeData.columnFields[column]) === 'text',
            ),
            documentColumn: selectedNode.document ?? null,
          }
        : null,
  };

  const nodeActions: WorkspaceDataTableNodeActions = {
    onDelete: selectedNode?.id ? () => void deleteNode(selectedNode.id) : undefined,
    onUndo: selectedNode?.id ? () => void undoNode(selectedNode.id) : undefined,
    onRedo: selectedNode?.id ? () => void redoNode(selectedNode.id) : undefined,
    onDeleteColumns: selectedNode?.id
      ? async (columns: string[]) => {
          await deleteColumns(selectedNode.id, columns);
        }
      : undefined,
    onOpenTool: selectedNode?.id
      ? (tool, options = {}) => {
          toolState.open(tool, selectedNode.id, {
            nodeName: header.nodeLabel,
            columns: toolColumns(tool, nodeData),
            columnTypes: toolColumnTypes(nodeData),
            columnFields: nodeData.columnFields,
            column: options.column ?? null,
            operation: options.operation ?? null,
          });
        }
      : undefined,
  };

  const tabs: WorkspaceSelectionTabsState = {
    shouldShowTabs,
    tabs: displayTabIds.map((id) => ({
      ...buildTabDescriptor(
        id,
        resolveNodeDisplayLabel(nodeById.get(id)) ?? id,
        id === activeNodeId,
      ),
      isPinned: pinnedNodeIds.includes(id),
      isSelected: selectedNodeIds.includes(id),
      color: normalizeNodeColor(nodeById.get(id)?.color),
    })),
    tabPosition,
    totalTabs: tabNodeIds.length,
    onTabChange: handleTabChange,
    onTabClose: handleTabClose,
    onTabReorder: handleTabReorder,
    onTabTogglePin: togglePinnedNode,
    onTabRename: (nodeId: string, name: string) => renameNode(nodeId, name),
  };

  const sorting: SortingState = nodeTableRequest.sort_by
    ? [{ id: nodeTableRequest.sort_by, desc: nodeTableRequest.descending }]
    : [];

  /**
   * Adapts TanStack sorting into the active node's complete request.
   * Called by: `WorkspaceTable` through its controlled sorting callback.
   */
  const onSortingChange = (next: SortingState) => {
    const sort = next[0];
    updateNodeTableRequest((request) => ({
      ...request,
      page: 1,
      sort_by: sort?.id ?? null,
      descending: sort?.desc ?? false,
      sort_empty: sqlEmptyKind(sort ? nodeData.columnFields[sort.id] : undefined),
    }));
  };

  /**
   * Adapts TanStack column filters into the active node's complete request.
   * Called by: `WorkspaceTable` through its controlled filter callback.
   */
  // Mutation callbacks are stable per active node id so the WorkspaceTable
  // effect that depends on `onRefreshSchema` only fires when the selection
  // actually changes, not on every parent render.
  const selectedNodeIdForCallbacks = selectedNode?.id;

  /** Casts a column on the active node. */
  const handleCast = useCallback(
    async (column: string, targetType: ColumnCastType, extras?: CastRequestExtras) => {
      if (!selectedNodeIdForCallbacks) return;
      const nodeId = selectedNodeIdForCallbacks;
      const { emptied, rows, firstRow, firstValue } = await castColumn(
        nodeId,
        column,
        targetType,
        extras,
      );
      // Values that cannot be converted are left empty rather than refusing
      // the change; say how many, and where the first one is (issue 183).
      if (emptied && rows) {
        const label = castTypeLabel(targetType);
        const share = Math.max(1, Math.round((emptied / rows) * 100));
        // Converted into a new column, the values are empty there and the
        // column itself keeps them.
        const newColumn = extras?.output_column ?? null;
        const now =
          newColumn === null
            ? `${emptied === 1 ? 'is' : 'are'} now empty`
            : `${emptied === 1 ? 'is' : 'are'} empty in "${newColumn}"`;
        const title =
          emptied === 1
            ? `1 value in "${column}" could not be converted to ${label} and ${now}.`
            : `${emptied.toLocaleString()} of ${rows.toLocaleString()} values in "${column}" (${String(share)}%) could not be converted to ${label} and ${now}.`;
        // The page only matches the row while the table is not sorted.
        const page = nodeTableRequest.sort_by
          ? ''
          : ` (page ${Math.ceil((firstRow ?? 1) / nodeTableRequest.page_size).toLocaleString()})`;
        const where =
          firstRow !== null
            ? `The first is row ${firstRow.toLocaleString()}${page}${firstValue !== null ? `: "${firstValue}"` : ''}. `
            : '';
        const undoes =
          newColumn === null
            ? `Undo restores ${emptied === 1 ? 'it' : 'them'}.`
            : `"${column}" is unchanged. Undo removes the new column.`;
        toast.warning(title, {
          description: `${where}${undoes}`,
          duration: 15_000,
          action: {
            label: 'Undo',
            onClick: () => {
              void undoNode(nodeId);
            },
          },
        });
      }
    },
    [
      selectedNodeIdForCallbacks,
      castColumn,
      undoNode,
      nodeTableRequest.page_size,
      nodeTableRequest.sort_by,
    ],
  );

  /**
   * Puts the rows whose column holds one of the values in a Derived Data
   * Block, as every row filter does, named after the block and the column.
   */
  const selectedNodeLabel = resolveNodeDisplayLabel(selectedNode);
  const handleAddRowsWithValues = useCallback(
    async (column: string, values: string[]) => {
      if (!selectedNodeIdForCallbacks) throw new Error('No Data Block selected');
      // A Data Block's name can't hold path separators or "..".
      const name = `${selectedNodeLabel ?? 'Data Block'}_${column}_not_converted`
        .replace(/[\\/]/g, '_')
        .replace(/\.{2,}/g, '.');
      const created = await filterNode(selectedNodeIdForCallbacks, {
        conditions: [{ column, operator: 'in', value: values }],
        logic: 'and',
        name,
      });
      return created.name;
    },
    [selectedNodeIdForCallbacks, selectedNodeLabel, filterNode],
  );

  /** Renames a column on the active Data Block. */
  const handleRenameColumn = useCallback(
    async (column: string, nextName: string) => {
      if (!selectedNodeIdForCallbacks) return;
      await renameColumn(selectedNodeIdForCallbacks, column, nextName);
    },
    [renameColumn, selectedNodeIdForCallbacks],
  );

  /** Deletes a column from the active Data Block. */
  const handleDeleteColumn = useCallback(
    async (column: string) => {
      if (!selectedNodeIdForCallbacks) return;
      await deleteColumn(selectedNodeIdForCallbacks, column);
    },
    [deleteColumn, selectedNodeIdForCallbacks],
  );

  /** Refreshes schema for the active node after column mutations. */
  const handleRefreshSchema = useCallback(async () => {
    if (!selectedNodeIdForCallbacks) return undefined;
    return await refreshNodeSchema(selectedNodeIdForCallbacks);
  }, [selectedNodeIdForCallbacks, refreshNodeSchema]);

  // The graph already carries the Data Block shape, so Data View can expose an
  // exact last page and validated jump without issuing a count query. Missing
  // shape metadata deliberately retains the Arrow page's cheap lookahead.
  const nodeRowCount = selectedNode?.shape?.[0] ?? undefined;

  const table: WorkspaceTableProps = {
    data: shownData.rows,
    columns: shownData.columns,
    columnFields: shownData.columnFields,
    highlightColumns: previewing ? toolState.highlightColumns : undefined,
    // A preview's new columns are not on the Data Block until Apply, so the
    // server cannot change, sort or rename them (issue 566).
    previewOnlyColumns: previewing
      ? shownData.columns.filter((column) => !nodeData.columns.includes(column))
      : undefined,
    previewScroll: previewing
      ? { key: JSON.stringify(previewRequest), column: toolState.scrollAnchor }
      : undefined,
    loading: nodeDataQuery.isLoading,
    fetching: nodeDataQuery.isFetching,
    pageError: nodeDataQuery.error,
    onRetryPage: () => {
      void nodeDataQuery.refetch();
    },
    workspaceId: currentWorkspaceId ?? undefined,
    nodeId: selectedNode?.id,
    documentColumn: selectedNode?.document ?? undefined,
    onCast: selectedNodeIdForCallbacks ? handleCast : undefined,
    onAddRowsWithValues: selectedNodeIdForCallbacks ? handleAddRowsWithValues : undefined,
    onRenameColumn: selectedNodeIdForCallbacks ? handleRenameColumn : undefined,
    onDeleteColumn: selectedNodeIdForCallbacks ? handleDeleteColumn : undefined,
    onRefreshSchema: selectedNodeIdForCallbacks ? handleRefreshSchema : undefined,
    pagination: { page: nodeData.page, page_size: nodeData.page_size },
    rowCount: nodeRowCount,
    hasNext: nodeRowCount === undefined ? shownData.has_next : undefined,
    sorting,
    onSortingChange,
    onPageChange: (page) => {
      updateNodeTableRequest((request) => ({ ...request, page }));
    },
    onPageSizeChange: (pageSize) => {
      updateNodeTableRequest((request) => ({ ...request, page: 1, page_size: pageSize }));
    },
  };

  return {
    selectedNode,
    header,
    nodeActions,
    switchGuard,
    tabs,
    table,
    loading: {
      nodeData: nodeDataQuery.isLoading,
    },
  };
};
