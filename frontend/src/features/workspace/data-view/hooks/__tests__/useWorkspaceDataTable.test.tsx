import type { ReactNode } from 'react';
import { act, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Field, Utf8 } from 'apache-arrow';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { queryKeys } from '@/lib/queryKeys';

const queryWorkspaceSqlTableMock = vi.hoisted(() => vi.fn());
const useWorkspaceDataMock = vi.hoisted(() => vi.fn());
const useWorkspaceSelectionMock = vi.hoisted(() => vi.fn());
const useWorkspaceStatusMock = vi.hoisted(() => vi.fn());
const useWorkspaceActionsMock = vi.hoisted(() => vi.fn());
const toastWarningMock = vi.hoisted(() => vi.fn());

vi.mock('@/api', () => ({
  queryWorkspaceSqlTable: queryWorkspaceSqlTableMock,
  sqlOrder: (column: string, descending: boolean) =>
    `"${column}" ${descending ? 'DESC' : 'ASC'} NULLS LAST`,
  sqlTable: (value: string) => `"${value}"`,
}));
vi.mock('@/features/workspace/common/hooks/useWorkspaceData', () => ({
  useWorkspaceData: useWorkspaceDataMock,
}));
vi.mock('@/features/workspace/common/hooks/useWorkspaceSelection', () => ({
  useWorkspaceSelection: useWorkspaceSelectionMock,
}));
vi.mock('@/features/workspace/common/hooks/useWorkspaceStatus', () => ({
  useWorkspaceStatus: useWorkspaceStatusMock,
}));
vi.mock('@/features/workspace/common/hooks/useWorkspaceActions', () => ({
  useWorkspaceActions: useWorkspaceActionsMock,
}));
vi.mock('sonner', () => ({
  toast: { warning: toastWarningMock, error: vi.fn(), success: vi.fn() },
}));

import { useDataEditorToolStore } from '../../dataEditorToolStore';
import { useWorkspaceDataTable } from '../useWorkspaceDataTable';

const activateNode = vi.fn();
const reorderSelectedNodes = vi.fn();
const removeNode = vi.fn();
const togglePinnedNode = vi.fn();

const makeArrowPage = (
  columns: { name: string; field: Field }[] = [
    { name: 'text', field: new Field('text', new Utf8()) },
  ],
  rows: Record<string, unknown>[] = [{ text: 'row' }],
  hasNext = false,
) => ({
  table: {},
  rows,
  columns: columns.map((column) => column.name),
  schema: columns,
  hasNext,
  etag: 'etag-1',
});

const createWrapper = (queryClient: QueryClient) =>
  function Wrapper({ children }: { children: ReactNode }) {
    return <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
  };

const deferred = <T,>() => {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((resolvePromise) => {
    resolve = resolvePromise;
  });
  return { promise, resolve };
};

describe('useWorkspaceDataTable', () => {
  beforeEach(() => {
    activateNode.mockReset();
    reorderSelectedNodes.mockReset();
    removeNode.mockReset();
    togglePinnedNode.mockReset();
    queryWorkspaceSqlTableMock.mockReset();
    queryWorkspaceSqlTableMock.mockResolvedValue(makeArrowPage());
    useWorkspaceDataMock.mockReturnValue({
      currentWorkspaceId: 'workspace-1',
    });
    const selectedNodes = [
      { id: 'node-a', name: 'A', shape: [100, 1] },
      { id: 'node-b', name: 'B', shape: [1_000, 1] },
      { id: 'node-c', name: 'C', shape: [50, 1] },
    ];
    useWorkspaceSelectionMock.mockReturnValue({
      activeNodeId: 'node-b',
      selectedNode: selectedNodes[1],
      selectedNodes,
      selectedNodeIds: selectedNodes.map((node) => node.id),
      tabNodes: selectedNodes,
      tabNodeIds: selectedNodes.map((node) => node.id),
      pinnedNodeIds: [],
    });
    useWorkspaceStatusMock.mockReturnValue({ isLoading: { nodeData: false } });
    useWorkspaceActionsMock.mockReturnValue({
      activateNode,
      reorderSelectedNodes,
      removeNode,
      togglePinnedNode,
      castColumn: vi.fn(),
      renameColumn: vi.fn(),
      deleteColumn: vi.fn(),
      refreshNodeSchema: vi.fn(),
      deleteNode: vi.fn(),
      renameNode: vi.fn(),
      undoNode: vi.fn(),
      redoNode: vi.fn(),
      selectNodes: vi.fn(),
      toggleNodeSelection: vi.fn(),
    });
  });

  it('delegates tab activation, close, and reorder to semantic selection actions', () => {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const { result } = renderHook(() => useWorkspaceDataTable(), {
      wrapper: createWrapper(queryClient),
    });

    act(() => {
      result.current.tabs.onTabChange('node-c');
      result.current.tabs.onTabClose('node-a');
      result.current.tabs.onTabReorder(['node-c', 'node-b', 'node-a']);
    });

    expect(activateNode).toHaveBeenCalledWith('node-c');
    expect(removeNode).toHaveBeenCalledWith('node-a');
    expect(reorderSelectedNodes).toHaveBeenCalledWith(['node-c', 'node-b', 'node-a']);
  });

  it('shows a pinned tab for a Data Block that is not selected, and can show it', () => {
    const nodes = [
      { id: 'node-a', name: 'A', shape: [100, 1] },
      { id: 'node-b', name: 'B', shape: [1_000, 1] },
    ];
    useWorkspaceSelectionMock.mockReturnValue({
      activeNodeId: 'node-a',
      selectedNode: nodes[0],
      selectedNodes: [nodes[0]],
      selectedNodeIds: ['node-a'],
      tabNodes: nodes,
      tabNodeIds: ['node-a', 'node-b'],
      pinnedNodeIds: ['node-b'],
    });
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const { result } = renderHook(() => useWorkspaceDataTable(), {
      wrapper: createWrapper(queryClient),
    });

    expect(result.current.tabs.shouldShowTabs).toBe(true);
    expect(result.current.tabs.totalTabs).toBe(2);
    expect(result.current.tabs.tabs).toEqual([
      { id: 'node-a', label: 'A', isActive: true, isPinned: false, isSelected: true, color: null },
      { id: 'node-b', label: 'B', isActive: false, isPinned: true, isSelected: false, color: null },
    ]);

    act(() => {
      result.current.tabs.onTabChange('node-b');
      result.current.tabs.onTabTogglePin('node-a');
    });
    expect(activateNode).toHaveBeenCalledWith('node-b');
    expect(togglePinnedNode).toHaveBeenCalledWith('node-a');
  });

  it('uses one complete request object for the query key and SDK request', async () => {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    renderHook(() => useWorkspaceDataTable(), {
      wrapper: createWrapper(queryClient),
    });

    await waitFor(() => {
      expect(queryWorkspaceSqlTableMock).toHaveBeenCalledTimes(1);
    });

    expect(queryWorkspaceSqlTableMock).toHaveBeenLastCalledWith({
      path: { workspace_id: 'workspace-1' },
      body: {
        mode: 'query',
        node_ids: ['node-b'],
        sql: 'SELECT * FROM "node-b"',
        page: 1,
        page_size: 20,
      },
    });
    expect(
      queryClient
        .getQueryCache()
        .getAll()
        .some(
          (query) =>
            JSON.stringify(query.queryKey) ===
            JSON.stringify([
              'workspaces',
              'workspace-1',
              'sql',
              {
                nodeIds: ['node-b'],
                sql: 'SELECT * FROM "node-b"',
                page: 1,
                pageSize: 20,
              },
            ]),
        ),
    ).toBe(true);
  });

  it("keeps an open tool's columns in step with the Data Block after Apply (issue 217)", async () => {
    act(() => {
      useDataEditorToolStore.getState().open('clean_text', 'node-b', {
        nodeName: 'B',
        columns: ['text'],
        column: 'text',
      });
    });
    queryWorkspaceSqlTableMock.mockResolvedValue(
      makeArrowPage([
        { name: 'text', field: new Field('text', new Utf8()) },
        { name: 'text cleaned', field: new Field('text cleaned', new Utf8()) },
      ]),
    );
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    renderHook(() => useWorkspaceDataTable(), { wrapper: createWrapper(queryClient) });

    await waitFor(() => {
      expect(useDataEditorToolStore.getState().columns).toEqual(['text', 'text cleaned']);
    });
    act(() => {
      useDataEditorToolStore.getState().close();
    });
  });

  it('projects a raw Project SQL page already cached by Annotation', () => {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    queryClient.setQueryData(
      queryKeys.workspaceSql('workspace-1', ['node-b'], 'SELECT * FROM "node-b"', 1, 20),
      makeArrowPage(),
    );

    const { result } = renderHook(() => useWorkspaceDataTable(), {
      wrapper: createWrapper(queryClient),
    });

    expect(result.current.table.data).toEqual([{ text: 'row' }]);
    expect(result.current.table.columns).toEqual(['text']);
    expect(result.current.table.columnFields.text?.type.toString()).toBe('Utf8');
  });

  it('preserves the schema of an empty class-description Data Block', () => {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    queryClient.setQueryData(
      queryKeys.workspaceSql('workspace-1', ['node-b'], 'SELECT * FROM "node-b"', 1, 20),
      makeArrowPage(
        [
          { name: 'class', field: new Field('class', new Utf8()) },
          { name: 'description', field: new Field('description', new Utf8()) },
        ],
        [],
      ),
    );

    const { result } = renderHook(() => useWorkspaceDataTable(), {
      wrapper: createWrapper(queryClient),
    });

    expect(result.current.header.isEmptyTable).toBe(true);
    expect(result.current.table.data).toEqual([]);
    expect(result.current.table.columns).toEqual(['class', 'description']);
    expect(result.current.table.columnFields.class?.type.toString()).toBe('Utf8');
    expect(result.current.table.columnFields.description?.type.toString()).toBe('Utf8');
  });

  it('reports values a type change could not convert, with the first one, and offers Undo (issue 183)', async () => {
    const castColumn = vi
      .fn()
      .mockResolvedValueOnce({
        node: {},
        emptied: 2,
        rows: 10_000,
        firstRow: 5_000,
        firstValue: '5OO',
      })
      .mockResolvedValueOnce({
        node: {},
        emptied: 0,
        rows: 10_000,
        firstRow: null,
        firstValue: null,
      });
    const undoNode = vi.fn();
    useWorkspaceActionsMock.mockReturnValue({
      ...useWorkspaceActionsMock(),
      castColumn,
      undoNode,
    });
    toastWarningMock.mockReset();
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const { result } = renderHook(() => useWorkspaceDataTable(), {
      wrapper: createWrapper(queryClient),
    });

    await act(async () => {
      await result.current.table.onCast?.('count', 'integer');
    });
    expect(toastWarningMock).toHaveBeenCalledTimes(1);
    const [message, options] = toastWarningMock.mock.calls[0]!;
    // Even a tiny share is reported: a few typos should not go unnoticed.
    expect(message).toBe(
      '2 of 10,000 values in "count" (1%) could not be converted to whole number and are now empty.',
    );
    expect(options.description).toMatch(
      /^The first is row 5,000 \(page \d+\): "5OO"\. Undo restores them\.$/,
    );
    options.action.onClick();
    expect(undoNode).toHaveBeenCalledWith('node-b');

    // Nothing emptied: no warning.
    await act(async () => {
      await result.current.table.onCast?.('count', 'integer');
    });
    expect(toastWarningMock).toHaveBeenCalledTimes(1);
  });

  it('says where the values are empty when a type change wrote a new column', async () => {
    const castColumn = vi.fn().mockResolvedValue({
      node: {},
      emptied: 1,
      rows: 40,
      firstRow: 3,
      firstValue: 'soon',
    });
    useWorkspaceActionsMock.mockReturnValue({ ...useWorkspaceActionsMock(), castColumn });
    toastWarningMock.mockReset();
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const { result } = renderHook(() => useWorkspaceDataTable(), {
      wrapper: createWrapper(queryClient),
    });

    await act(async () => {
      await result.current.table.onCast?.('when', 'date', { output_column: 'when_date' });
    });
    const [message, options] = toastWarningMock.mock.calls[0]!;
    expect(message).toBe(
      '1 value in "when" could not be converted to date and is empty in "when_date".',
    );
    expect(options.description).toMatch(
      /^The first is row 3 \(page \d+\): "soon"\. "when" is unchanged\. Undo removes the new column\.$/,
    );
  });

  it('puts rows holding given values in a Data Block named after the block and column', async () => {
    const filterNode = vi.fn().mockResolvedValue({ id: 'new', name: 'made by the server' });
    useWorkspaceActionsMock.mockReturnValue({ ...useWorkspaceActionsMock(), filterNode });
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const { result } = renderHook(() => useWorkspaceDataTable(), {
      wrapper: createWrapper(queryClient),
    });

    let name: string | undefined;
    await act(async () => {
      name = await result.current.table.onAddRowsWithValues?.('a/b', ['n/a', 'soon']);
    });
    expect(name).toBe('made by the server');
    const [nodeId, request] = filterNode.mock.calls[0]!;
    expect(nodeId).toBe('node-b');
    expect(request.conditions).toEqual([{ column: 'a/b', operator: 'in', value: ['n/a', 'soon'] }]);
    // A Data Block's name can't hold a path separator.
    expect(request.name).toMatch(/_a_b_not_converted$/);
  });

  it('uses the selected Data Block shape as the exact Data View row count', () => {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });

    const { result } = renderHook(() => useWorkspaceDataTable(), {
      wrapper: createWrapper(queryClient),
    });

    expect(result.current.table.rowCount).toBe(1_000);
    expect(result.current.table.hasNext).toBeUndefined();
  });

  it('falls back to Arrow lookahead when the Data Block row count is unknown', async () => {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const selectedNode = { id: 'node-b', name: 'B', shape: [null, 1] };
    useWorkspaceSelectionMock.mockReturnValue({
      activeNodeId: selectedNode.id,
      selectedNode,
      selectedNodes: [selectedNode],
      selectedNodeIds: [selectedNode.id],
      tabNodes: [selectedNode],
      tabNodeIds: [selectedNode.id],
      pinnedNodeIds: [],
    });
    queryWorkspaceSqlTableMock.mockResolvedValue(makeArrowPage(undefined, undefined, true));

    const { result } = renderHook(() => useWorkspaceDataTable(), {
      wrapper: createWrapper(queryClient),
    });

    await waitFor(() => {
      expect(result.current.table.hasNext).toBe(true);
    });
    expect(result.current.table.rowCount).toBeUndefined();
  });

  it('retains the current Data Block page while an uncached sort is fetching', async () => {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const sortedPage = deferred<ReturnType<typeof makeArrowPage>>();
    queryWorkspaceSqlTableMock
      .mockResolvedValueOnce(makeArrowPage(undefined, [{ text: 'before-sort' }]))
      .mockReturnValueOnce(sortedPage.promise);

    const { result } = renderHook(() => useWorkspaceDataTable(), {
      wrapper: createWrapper(queryClient),
    });

    await waitFor(() => {
      expect(result.current.table.data).toEqual([{ text: 'before-sort' }]);
    });

    act(() => {
      result.current.table.onSortingChange?.([{ id: 'text', desc: false }]);
    });

    await waitFor(() => {
      expect(queryWorkspaceSqlTableMock).toHaveBeenCalledTimes(2);
      expect(result.current.table.fetching).toBe(true);
    });
    expect(result.current.table.loading).toBe(false);
    expect(result.current.table.data).toEqual([{ text: 'before-sort' }]);

    act(() => {
      sortedPage.resolve(makeArrowPage(undefined, [{ text: 'after-sort' }]));
    });

    await waitFor(() => {
      expect(result.current.table.fetching).toBe(false);
      expect(result.current.table.data).toEqual([{ text: 'after-sort' }]);
    });
  });

  it('does not retain rows across Data Block ownership changes', async () => {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const nextNodePage = deferred<ReturnType<typeof makeArrowPage>>();
    queryWorkspaceSqlTableMock
      .mockResolvedValueOnce(makeArrowPage(undefined, [{ text: 'node-b-row' }]))
      .mockReturnValueOnce(nextNodePage.promise);

    const { result, rerender } = renderHook(() => useWorkspaceDataTable(), {
      wrapper: createWrapper(queryClient),
    });

    await waitFor(() => {
      expect(result.current.table.data).toEqual([{ text: 'node-b-row' }]);
    });

    const nextNode = { id: 'node-a', name: 'A', shape: [100, 1] };
    useWorkspaceSelectionMock.mockReturnValue({
      activeNodeId: nextNode.id,
      selectedNode: nextNode,
      selectedNodes: [nextNode],
      selectedNodeIds: [nextNode.id],
      tabNodes: [nextNode],
      tabNodeIds: [nextNode.id],
      pinnedNodeIds: [],
    });
    rerender();

    await waitFor(() => {
      expect(queryWorkspaceSqlTableMock).toHaveBeenCalledTimes(2);
      expect(result.current.table.loading).toBe(true);
      expect(result.current.table.fetching).toBe(true);
    });
    expect(result.current.table.data).toEqual([]);
  });
});
