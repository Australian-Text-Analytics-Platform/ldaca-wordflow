import * as projectApi from '@/features/project/api';
import type { ProjectNode } from '@/features/project/api';
import { tableFromArrays } from 'apache-arrow';
import { refreshProjectQueries } from './projectChanges';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen } from '@testing-library/react';
import type { ComponentType, ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vite-plus/test';
import ProjectGraph from './ProjectGraph';

const state = vi.hoisted(() => ({ zoom: 1, count: vi.fn() }));
vi.mock('@/lib/isTauri', () => ({ isTauri: () => false }));
vi.mock('@xyflow/react', () => ({
  Position: { Top: 'top', Bottom: 'bottom', Left: 'left', Right: 'right' },
  ConnectionLineType: { Bezier: 'bezier' },
  MarkerType: { ArrowClosed: 'arrowclosed', Arrow: 'arrow' },
  Handle: () => null,
  NodeToolbar: ({ children, isVisible }: { children: ReactNode; isVisible: boolean }) =>
    isVisible ? children : null,
  useStore: (select: (s: { transform: number[] }) => number) =>
    select({ transform: [0, 0, state.zoom] }),
}));
vi.mock('./graph-view/components/ProjectGraphView', () => ({
  ProjectGraphView: ({
    graph,
  }: {
    graph: {
      nodes: { id: string; data: Record<string, unknown> }[];
      nodeTypes: { customNode: ComponentType<{ id: string; data: Record<string, unknown> }> };
    };
  }) => {
    const Card = graph.nodeTypes.customNode;
    return graph.nodes.map((node) => <Card key={node.id} id={node.id} data={node.data} />);
  },
}));
beforeEach(() => {
  state.zoom = 1;
  state.count.mockReset().mockResolvedValue(tableFromArrays({ row_count: [3n] }));
  vi.spyOn(projectApi, 'querySql').mockImplementation(state.count);
  vi.stubGlobal('fetch', vi.fn());
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});
function mount(node: Partial<ProjectNode> = {}) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const props = {
    graph: {
      nodes: [
        {
          table_name: 'documents',
          kind: 'table' as const,
          column_count: 2,
          color: null,
          visible: true,
          document_column: null,
          can_undo: false,
          ...node,
        },
      ],
      edges: [],
    },
    base: 'http://project',
    selected: [],
    onSelect: vi.fn(),
    onPreview: vi.fn(),
    previewed: null,
    onClear: vi.fn(),
    onDelete: vi.fn(),
    onDeleteMany: vi.fn(),
    onRename: vi.fn(),
    onClone: vi.fn(),
    onUndo: vi.fn(),
    onMaterialize: vi.fn(),
    onEditSql: vi.fn(),
    onDropFiles: vi.fn(),
  };
  const ui = (
    <QueryClientProvider client={client}>
      <ProjectGraph {...props} />
    </QueryClientProvider>
  );
  return { ...render(ui), client, ui, props };
}
it('caches exact dimensions across hover, focus, graph metadata refresh and remounts', async () => {
  const { props, client, ui, unmount } = mount();
  const card = screen.getByTestId('custom-node-card');
  expect(card).toHaveTextContent('Rows & Columns: … × 2');
  await screen.findByText('Rows & Columns: 3 × 2');
  fireEvent.mouseEnter(card);
  fireEvent.mouseLeave(card);
  fireEvent.mouseEnter(card);
  fireEvent.focus(card);
  fireEvent.click(screen.getByRole('button', { name: 'Preview data' }));
  expect(props.onPreview).toHaveBeenCalledWith('documents');
  await act(() => refreshProjectQueries(client, 'http://project', { resources: ['graph'] }));
  await act(() =>
    refreshProjectQueries(client, 'http://project', {
      objects: [{ schema: 'data', name: 'unrelated' }],
    }),
  );
  unmount();
  render(ui);
  await screen.findByText('Rows & Columns: 3 × 2');
  expect(state.count).toHaveBeenCalledOnce();
  expect(fetch).not.toHaveBeenCalled();
});
it('refreshes dimensions after changes to the underlying object', async () => {
  const { client } = mount();
  await screen.findByText('Rows & Columns: 3 × 2');
  state.count.mockResolvedValueOnce(tableFromArrays({ row_count: [4n] }));
  await act(() =>
    refreshProjectQueries(client, 'http://project', {
      objects: [{ schema: 'data', name: 'documents' }],
    }),
  );
  await screen.findByText('Rows & Columns: 4 × 2');
  expect(state.count).toHaveBeenCalledTimes(2);
});
it('retains unavailable counts without retrying on remount and recovers after an object change', async () => {
  state.count.mockRejectedValueOnce(new Error('Broken View'));
  const { client, ui, unmount } = mount({ kind: 'view' });
  await screen.findByText('Rows & Columns: Unavailable × 2');
  unmount();
  render(ui);
  expect(state.count).toHaveBeenCalledOnce();
  await act(() =>
    refreshProjectQueries(client, 'http://project', {
      objects: [{ schema: 'data', name: 'documents' }],
    }),
  );
  await screen.findByText('Rows & Columns: 3 × 2');
  expect(state.count).toHaveBeenCalledTimes(2);
});
it('does not query data on compact hover and retains keyboard Preview access', () => {
  state.zoom = 0.4;
  const { props } = mount();
  const card = screen.getByTestId('custom-node-compact-card');
  fireEvent.mouseEnter(card);
  fireEvent.focus(card);
  fireEvent.click(screen.getByRole('button', { name: 'Preview data' }));
  expect(props.onPreview).toHaveBeenCalledWith('documents');
  expect(fetch).not.toHaveBeenCalled();
  expect(state.count).not.toHaveBeenCalled();
});
it('retains unavailable objects and their diagnostic without inventing a count', () => {
  mount({
    kind: 'missing',
    column_count: null,
    diagnostic: { code: 'missing_object', message: 'Registered object is missing' },
  });
  expect(screen.getByTestId('custom-node-card')).toHaveTextContent(
    'Rows & Columns: Unavailable × Unavailable',
  );
  expect(screen.getByText('Registered object is missing')).toBeVisible();
  expect(state.count).not.toHaveBeenCalled();
  expect(fetch).not.toHaveBeenCalled();
});

it('retries an unavailable count after its object changes while the card is unmounted', async () => {
  state.count.mockRejectedValueOnce(new Error('Broken View'));
  const { client, ui, unmount } = mount({ kind: 'view' });
  await screen.findByText('Rows & Columns: Unavailable × 2');
  unmount();
  await refreshProjectQueries(client, 'http://project', {
    objects: [{ schema: 'data', name: 'documents' }],
  });
  render(ui);
  await screen.findByText('Rows & Columns: 3 × 2');
  expect(state.count).toHaveBeenCalledTimes(2);
});
