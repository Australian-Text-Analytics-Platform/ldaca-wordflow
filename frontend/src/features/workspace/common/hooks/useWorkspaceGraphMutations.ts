import { useMemo } from 'react';
import { type QueryClient, useMutation } from '@tanstack/react-query';
import {
  createNode,
  deleteNode,
  reorderWorkspaceNodesById,
  previewNodeCreationTable,
  updateNode,
} from '@/api';
import type {
  JoinNodeCreateRequest,
  WorkspaceGraphResponse,
  WorkspaceNodeInfo as NodeInfoResponse,
} from '@/api';
import { queryKeys } from '@/lib/queryKeys';
import { useFreshNodesStore } from '@/stores/freshNodesStore';
import { notifyTypeAdjustments } from '../notifyTypeAdjustments';
import {
  invalidateNodeWorkspaceQueries,
  invalidateWorkspaceGraphQuery,
  invalidateWorkspaceSummaries,
} from './workspaceMutationCache';

interface WorkspaceGraphMutationsParams {
  currentWorkspaceId: string | null;
  removeNode: (nodeId: string) => void;
  replaceSelectedNodes: (nodeIds: string[], activeNodeId?: string | null) => void;
  clearSelection: () => void;
  queryClient: QueryClient;
}

/** Complete identity and transport context for a cancellable stack preview. */
interface WorkspaceConcatPreviewRequest {
  workspaceId: string;
  nodeIds: string[];
  page: number;
  pageSize: number;
  deduplicate: boolean;
  signal: AbortSignal;
}

/**
 * Owns node and graph mutations exposed through WorkspaceProvider actions.
 * Used by: useWorkspaceNodeMutations because graph operations share selection
 * updates, workspace-graph invalidation, summary refreshes, and created-node
 * inference that should not be mixed with workspace CRUD or table transforms.
 * Flow: build generated-SDK mutations, update operation state, refresh graph
 * caches, select newly-created join/concat nodes, and return stable actions
 * for graph, data loader, and node-history consumers.
 */
export const useWorkspaceGraphMutations = ({
  currentWorkspaceId,
  removeNode,
  replaceSelectedNodes,
  clearSelection,
  queryClient,
}: WorkspaceGraphMutationsParams) => {
  const ensureWorkspaceSelected = () => {
    if (!currentWorkspaceId) {
      throw new Error('No Project selected');
    }
    return currentWorkspaceId;
  };
  const markCreatedNode = (node: NodeInfoResponse) => {
    if (currentWorkspaceId) {
      useFreshNodesStore.getState().markCreated(currentWorkspaceId, [node.id]);
    }
  };
  const renameNodeMutation = useMutation({
    mutationKey: ['workspace', 'rename-node'],
    mutationFn: ({ nodeId, newName }: { nodeId: string; newName: string }) =>
      updateNode({
        body: { name: newName },
        path: { workspace_id: ensureWorkspaceSelected(), node_id: nodeId },
        throwOnError: true,
      }).then(({ data }) => {
        return data;
      }),
    onSuccess: () => {
      invalidateWorkspaceGraphQuery(queryClient, currentWorkspaceId);
    },
  });

  const copyNodeMutation = useMutation({
    mutationKey: ['workspace', 'copy-node'],
    mutationFn: ({ nodeId }: { nodeId: string }) =>
      createNode({
        body: { kind: 'clone', source_node_id: nodeId },
        path: { workspace_id: ensureWorkspaceSelected() },
        throwOnError: true,
      }).then(({ data }) => {
        return data;
      }),
    onSuccess: (createdNode: NodeInfoResponse) => {
      markCreatedNode(createdNode);
      invalidateWorkspaceGraphQuery(queryClient, currentWorkspaceId);
      invalidateWorkspaceSummaries(queryClient);
    },
  });

  const setNodeColorMutation = useMutation({
    mutationKey: ['workspace', 'set-node-color'],
    mutationFn: ({ nodeId, color }: { nodeId: string; color: string }) =>
      updateNode({
        body: { color },
        path: { workspace_id: ensureWorkspaceSelected(), node_id: nodeId },
        throwOnError: true,
      }).then(({ data }) => {
        return data;
      }),
    onSuccess: (_data, { nodeId }) => {
      invalidateNodeWorkspaceQueries(queryClient, currentWorkspaceId, nodeId);
    },
  });

  const deleteNodeMutation = useMutation({
    mutationKey: ['workspace', 'delete-node'],
    // throwOnError rejects on any error reply. The 204 success has no body
    // (the API client gives {}), so there is nothing to check.
    mutationFn: ({ nodeId }: { nodeId: string }) =>
      deleteNode({
        path: { workspace_id: ensureWorkspaceSelected(), node_id: nodeId },
        throwOnError: true,
      }).then(() => undefined),
    onSuccess: (_, { nodeId }) => {
      removeNode(nodeId);
      invalidateNodeWorkspaceQueries(queryClient, currentWorkspaceId, nodeId, {
        includeData: true,
      });
      invalidateWorkspaceSummaries(queryClient);
    },
  });

  const createNodeMutation = useMutation({
    mutationKey: ['workspace', 'create-node'],
    mutationFn: ({
      filename,
      sheetName,
      zipMember,
      filePaths,
      recordPath,
      jsonFiles,
    }: {
      filename: string;
      sheetName?: string;
      zipMember?: string;
      /** Chosen files and folders, added as one document Data Block (issue 309). */
      filePaths?: string[];
      /** Where a JSON file's rows are; null or absent reads its default place. */
      recordPath?: string | null;
      /** JSON files (members of `zipPath` when given) read as one Data Block. */
      jsonFiles?: { paths: string[]; zipPath?: string };
    }) =>
      createNode({
        path: { workspace_id: ensureWorkspaceSelected() },
        body: jsonFiles
          ? {
              kind: 'json_files',
              file_paths: jsonFiles.paths,
              ...(jsonFiles.zipPath ? { zip_path: jsonFiles.zipPath } : {}),
              ...(recordPath == null ? {} : { record_path: recordPath }),
            }
          : filePaths
            ? { kind: 'files', file_paths: filePaths }
            : {
                kind: 'file',
                file_path: filename,
                sheet_name: sheetName,
                ...(zipMember ? { zip_member: zipMember } : {}),
                ...(recordPath == null ? {} : { record_path: recordPath }),
              },
        throwOnError: true,
      }).then(({ data }) => {
        return data;
      }),
    onSuccess: (response: NodeInfoResponse) => {
      markCreatedNode(response);
      invalidateWorkspaceGraphQuery(queryClient, currentWorkspaceId);
      invalidateWorkspaceSummaries(queryClient);
      notifyTypeAdjustments(response.dtype_normalization ?? []);
    },
  });

  const joinNodesMutation = useMutation({
    mutationKey: ['workspace', 'join-nodes'],
    mutationFn: ({
      leftNodeId,
      rightNodeId,
      joinType,
      leftColumns,
      rightColumns,
      newNodeName,
    }: {
      leftNodeId: string;
      rightNodeId: string;
      joinType: JoinNodeCreateRequest['how'];
      leftColumns: string[];
      rightColumns: string[];
      newNodeName?: string;
    }) =>
      createNode({
        path: { workspace_id: ensureWorkspaceSelected() },
        body: {
          kind: 'join',
          left_node_id: leftNodeId,
          right_node_id: rightNodeId,
          // One pair of columns is sent as two names, several as two
          // lists paired by position (issue 541).
          left_on: leftColumns.length === 1 ? (leftColumns[0] ?? '') : leftColumns,
          right_on: rightColumns.length === 1 ? (rightColumns[0] ?? '') : rightColumns,
          how: joinType,
          name: newNodeName,
        },
        throwOnError: true,
      }).then(({ data }) => {
        return data;
      }),
    onMutate: () => {
      clearSelection();
    },
    onSuccess: (createdNode: NodeInfoResponse) => {
      markCreatedNode(createdNode);
      replaceSelectedNodes([createdNode.id], createdNode.id);
      invalidateWorkspaceGraphQuery(queryClient, currentWorkspaceId);
    },
  });

  const concatNodesMutation = useMutation({
    mutationKey: ['workspace', 'concat-nodes'],
    mutationFn: ({
      nodeIds,
      newNodeName,
      deduplicate,
    }: {
      nodeIds: string[];
      newNodeName?: string;
      deduplicate?: boolean;
    }) =>
      createNode({
        body: { kind: 'concat', source_node_ids: nodeIds, name: newNodeName, deduplicate },
        path: { workspace_id: ensureWorkspaceSelected() },
        throwOnError: true,
      }).then(({ data }) => {
        return data;
      }),
    onMutate: () => {
      clearSelection();
    },
    onSuccess: (createdNode: NodeInfoResponse) => {
      markCreatedNode(createdNode);
      replaceSelectedNodes([createdNode.id], createdNode.id);
      invalidateWorkspaceGraphQuery(queryClient, currentWorkspaceId);
    },
  });

  const reorderNodesMutation = useMutation<
    undefined,
    Error,
    { orderedIds: string[] },
    { previousGraph: WorkspaceGraphResponse | undefined }
  >({
    mutationKey: ['workspace', 'reorder-nodes'],
    mutationFn: ({ orderedIds }: { orderedIds: string[] }) => {
      if (!currentWorkspaceId) {
        throw new Error('No Project selected');
      }
      return reorderWorkspaceNodesById({
        body: { ordered_ids: orderedIds },
        path: { workspace_id: currentWorkspaceId },
        throwOnError: true,
      }).then(() => undefined);
    },
    onMutate: async ({ orderedIds }) => {
      if (!currentWorkspaceId) {
        return { previousGraph: undefined };
      }
      const graphKey = queryKeys.workspaceGraph(currentWorkspaceId);
      await queryClient.cancelQueries({ queryKey: graphKey });
      const previousGraph = queryClient.getQueryData<WorkspaceGraphResponse>(graphKey);
      if (previousGraph?.nodes) {
        const rankById = new Map(orderedIds.map((id, index) => [id, index]));
        const reordered = [...previousGraph.nodes].sort((a, b) => {
          const aRank = rankById.get(a.id) ?? Number.MAX_SAFE_INTEGER;
          const bRank = rankById.get(b.id) ?? Number.MAX_SAFE_INTEGER;
          return aRank - bRank;
        });
        queryClient.setQueryData<WorkspaceGraphResponse>(graphKey, {
          ...previousGraph,
          nodes: reordered,
        });
      }
      return { previousGraph };
    },
    onSuccess: () => {
      invalidateWorkspaceGraphQuery(queryClient, currentWorkspaceId);
    },
    onError: (_error, _vars, context) => {
      if (currentWorkspaceId && context?.previousGraph) {
        queryClient.setQueryData(
          queryKeys.workspaceGraph(currentWorkspaceId),
          context.previousGraph,
        );
      }
    },
  });

  const actions = useMemo(
    () => ({
      renameNode: (nodeId: string, newName: string) =>
        renameNodeMutation.mutateAsync({ nodeId, newName }),
      copyNode: (nodeId: string) => copyNodeMutation.mutateAsync({ nodeId }),
      setNodeColor: (nodeId: string, color: string) =>
        setNodeColorMutation.mutateAsync({ nodeId, color }),
      deleteNode: (nodeId: string) => deleteNodeMutation.mutateAsync({ nodeId }),
      reorderNodes: (orderedIds: string[]) => reorderNodesMutation.mutateAsync({ orderedIds }),
      createNodeFromFile: (
        filename: string,
        sheetName?: string,
        zipMember?: string,
        recordPath?: string | null,
      ) =>
        createNodeMutation.mutateAsync({
          filename,
          sheetName,
          zipMember,
          recordPath,
        }),
      /** JSON files read at one place as one Data Block, a `file_path` column first. */
      createNodeFromJsonFiles: (paths: string[], recordPath: string | null, zipPath?: string) =>
        createNodeMutation.mutateAsync({
          filename: zipPath ?? paths[0] ?? '',
          recordPath,
          jsonFiles: { paths, zipPath },
        }),
      createNodeFromFiles: (filePaths: string[]) =>
        createNodeMutation.mutateAsync({ filename: filePaths[0] ?? '', filePaths }),
      joinNodes: (
        leftNodeId: string,
        rightNodeId: string,
        joinType: JoinNodeCreateRequest['how'],
        leftColumns: string[],
        rightColumns: string[],
        newNodeName?: string,
      ) =>
        joinNodesMutation.mutateAsync({
          leftNodeId,
          rightNodeId,
          joinType,
          leftColumns,
          rightColumns,
          newNodeName,
        }),
      concatNodes: (nodeIds: string[], newNodeName?: string, deduplicate?: boolean) =>
        concatNodesMutation.mutateAsync({ nodeIds, newNodeName, deduplicate }),
      concatPreview: ({
        workspaceId,
        nodeIds,
        page,
        pageSize,
        deduplicate,
        signal,
      }: WorkspaceConcatPreviewRequest) =>
        previewNodeCreationTable({
          body: { kind: 'concat', source_node_ids: nodeIds, deduplicate },
          path: { workspace_id: workspaceId },
          query: { page, page_size: pageSize },
          signal,
        }).then((data) => {
          return {
            data: data.rows,
            columns: data.columns,
            pagination: {
              page,
              page_size: pageSize,
              has_next: data.hasNext,
            },
          };
        }),
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- mutation refs intentionally omitted; mutateAsync identities are stable
    [currentWorkspaceId, queryClient],
  );

  return { actions } as const;
};
