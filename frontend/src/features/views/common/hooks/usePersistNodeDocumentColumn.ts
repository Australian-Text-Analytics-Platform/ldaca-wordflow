import { useCallback } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { updateNode } from '@/api';
import { updateNodePreferenceCache } from './nodePreferenceCache';
import { toastError } from '@/lib/toastError';

/**
 * Returns the mutation used by node/column selectors to persist a preferred
 * document column and keep cached workspace metadata in sync.
 * Used by: analysis selectors that let users choose a document column per node.
 * Flow: capture QueryClient and workspace identity, return a document-column mutation that trims empty values, writes the backend preference, updates caches, and shows a toast on failure.
 */
export function usePersistNodeDocumentColumn({
  workspaceId,
}: {
  workspaceId: string | null | undefined;
}) {
  const queryClient = useQueryClient();

  return useCallback(
    async (nodeId: string, column: string) => {
      if (!workspaceId) return null;
      try {
        const { data } = await updateNode({
          path: { workspace_id: workspaceId, node_id: nodeId },
          // The exact column name: whitespace around it is part of the name (issue 108).
          body: { document: column === '' ? null : column },
          throwOnError: true,
        });
        updateNodePreferenceCache(
          queryClient,
          workspaceId,
          nodeId,
          'document',
          data.document ?? null,
        );
        return data;
      } catch (error) {
        toastError(error, 'Try again.', {
          title: "Couldn't save the document column for this Data Block.",
        });
        return null;
      }
    },
    [queryClient, workspaceId],
  );
}
