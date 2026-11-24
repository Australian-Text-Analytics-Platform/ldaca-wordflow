import * as projectApi from '@/features/project/api';
import * as objectsApi from '@/features/project/objects';
import { queryOptions } from '@tanstack/react-query';
import { objectDependencies } from './projectChanges';

/** Data Blocks and schema-qualified objects share one schema cache and refresh boundary. */
export function schemaQuery(base: string, target: objectsApi.DataTarget, reportError = false) {
  const { schema, name } = objectsApi.objectRef(target);
  return queryOptions({
    queryKey: ['native', base, 'schema', schema, name],
    queryFn: ({ signal }) => projectApi.nodeSchema(base, { schema, name }, signal),
    meta: { ...objectDependencies({ schema, name }), reportError },
  });
}

/** Exact dimensions are expensive for Views: retain one count until its object changes. */
export function rowCountQuery(base: string, target: objectsApi.DataTarget) {
  const object = objectsApi.objectRef(target);
  return queryOptions({
    queryKey: ['native', base, 'row-count', object.schema, object.name],
    queryFn: async ({ signal }) => {
      try {
        const table = await projectApi.querySql(
          base,
          [{ sql: `SELECT count(*) AS row_count FROM ${objectsApi.objectSql(object)}` }],
          signal,
        );
        const value = table.getChild('row_count')?.get(0);
        return value === null || value === undefined ? null : String(value);
      } catch (error) {
        if (signal.aborted) throw error;
        // Cache unavailable results too. Object invalidation retries them, even after remounting.
        return null;
      }
    },
    meta: { ...objectDependencies(object), reportError: false },
    staleTime: Infinity,
    gcTime: Infinity,
    retry: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });
}
