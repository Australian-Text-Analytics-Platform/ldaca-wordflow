import type React from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderHook } from '@testing-library/react';
import { Field, Utf8 } from 'apache-arrow';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const previewNodeCreationTableMock = vi.hoisted(() => vi.fn());
const usePreprocessingPreviewMock = vi.hoisted(() => vi.fn());
const queryWorkspaceSqlTableMock = vi.hoisted(() => vi.fn());

vi.mock('@/api', async (importOriginal) => ({
  ...(await importOriginal()),
  previewNodeCreationTable: previewNodeCreationTableMock,
  queryWorkspaceSqlTable: queryWorkspaceSqlTableMock,
}));

vi.mock('../../hooks/usePreprocessingPreview', () => ({
  usePreprocessingPreview: usePreprocessingPreviewMock,
}));

import { useConcatSubTab } from '../../concat/hooks/useConcatSubTab';
import { useJoinSubTab } from '../../join/hooks/useJoinSubTab';
import { projectWorkspaceNodeMetadata } from '@/features/workspace/common/workspaceNodeMetadata';

const previewState = {
  data: [],
  columns: [],
  pagination: null,
  loading: false,
  error: null,
  ready: true,
  page: 1,
  pageSize: 10,
  setPage: vi.fn(),
  setPageSize: vi.fn(),
  refresh: vi.fn(),
};

describe('direct preprocessing preview adapters', () => {
  beforeEach(() => {
    previewNodeCreationTableMock.mockReset();
    usePreprocessingPreviewMock.mockReset();
    usePreprocessingPreviewMock.mockReturnValue(previewState);
    queryWorkspaceSqlTableMock.mockReset();
    queryWorkspaceSqlTableMock.mockResolvedValue({ rows: [{ n: 0 }] });
  });

  it('maps the Join request project and exact signal to the generated client', async () => {
    previewNodeCreationTableMock.mockResolvedValue({ rows: [], columns: [], hasNext: false });
    const workspaceNodes = [
      projectWorkspaceNodeMetadata({ id: 'left', name: 'Left' }),
      projectWorkspaceNodeMetadata({ id: 'right', name: 'Right' }),
    ];

    renderHook(
      () =>
        useJoinSubTab({
          selectedNodeIds: ['left', 'right'],
          selectedNodeColumns: {},
          setSelectedNodeColumns: vi.fn(),
          currentWorkspaceId: 'closure-workspace',
          workspaceNodes,
          getColumnInfos: () => [
            { name: 'id', typeName: 'Utf8', field: new Field('id', new Utf8()) },
          ],
          joinNodes: vi.fn(),
          isLoading: { operations: false },
          onAlert: vi.fn(),
        }),
      // Join counts repeated key values through TanStack Query (issue 541).
      {
        wrapper: ({ children }: { children: React.ReactNode }) => (
          <QueryClientProvider client={new QueryClient()}>{children}</QueryClientProvider>
        ),
      },
    );

    const fetcher = usePreprocessingPreviewMock.mock.calls[0]?.[0].fetcher as (args: {
      request: {
        workspaceId: string;
        leftNodeId: string;
        rightNodeId: string;
        leftOn: string[];
        rightOn: string[];
        joinType: 'left';
      };
      page: number;
      pageSize: number;
      signal: AbortSignal;
    }) => Promise<unknown>;
    const signal = new AbortController().signal;
    await fetcher({
      request: {
        workspaceId: 'request-workspace',
        leftNodeId: 'left',
        rightNodeId: 'right',
        leftOn: ['file', 'code'],
        rightOn: ['source', 'speaker_code'],
        joinType: 'left',
      },
      page: 2,
      pageSize: 25,
      signal,
    });

    expect(previewNodeCreationTableMock).toHaveBeenCalledWith(
      expect.objectContaining({
        path: { workspace_id: 'request-workspace' },
        // Several pairs of columns travel as two lists (issue 541).
        body: expect.objectContaining({
          left_on: ['file', 'code'],
          right_on: ['source', 'speaker_code'],
        }),
        query: expect.objectContaining({ page: 2, page_size: 25 }),
        signal,
      }),
    );
  });

  it('maps the Stack request project and exact signal to its project action', async () => {
    const concatPreview = vi.fn().mockResolvedValue({ data: [], columns: [], pagination: null });
    const workspaceNodes = [
      projectWorkspaceNodeMetadata({ id: 'node-1', name: 'One' }),
      projectWorkspaceNodeMetadata({ id: 'node-2', name: 'Two' }),
    ];

    renderHook(
      () =>
        useConcatSubTab({
          selectedNodeIds: ['node-1', 'node-2'],
          currentWorkspaceId: 'closure-workspace',
          workspaceNodes,
          getColumnInfos: () => [
            { name: 'id', typeName: 'Utf8', field: new Field('id', new Utf8()) },
          ],
          concatPreview,
          concatNodes: vi.fn(),
          isLoading: { operations: false },
          onAlert: vi.fn(),
        }),
      // Stack reads category orders through TanStack Query (issue 318).
      {
        wrapper: ({ children }: { children: React.ReactNode }) => (
          <QueryClientProvider client={new QueryClient()}>{children}</QueryClientProvider>
        ),
      },
    );

    const fetcher = usePreprocessingPreviewMock.mock.calls[0]?.[0].fetcher as (args: {
      request: { workspaceId: string; nodeIds: string[]; deduplicate: boolean };
      page: number;
      pageSize: number;
      signal: AbortSignal;
    }) => Promise<unknown>;
    const signal = new AbortController().signal;
    await fetcher({
      request: {
        workspaceId: 'request-workspace',
        nodeIds: ['node-1', 'node-2'],
        deduplicate: true,
      },
      page: 2,
      pageSize: 25,
      signal,
    });

    expect(concatPreview).toHaveBeenCalledWith({
      workspaceId: 'request-workspace',
      nodeIds: ['node-1', 'node-2'],
      deduplicate: true,
      page: 2,
      pageSize: 25,
      signal,
    });
  });
});
