import * as projectApi from '@/features/project/api';
import { QueryClient } from '@tanstack/react-query';
import { expect, it, vi } from 'vite-plus/test';

import { refreshProjectQueries } from './projectChanges';
import { rowCountQuery, schemaQuery } from './projectQueries';
import { tableFromArrays } from 'apache-arrow';

it('shares one schema request for a Data Block and its qualified target, invalidated by object', async () => {
  const read = vi.spyOn(projectApi, 'nodeSchema').mockResolvedValue([]);
  const cache = new QueryClient({
    defaultOptions: { queries: { staleTime: Infinity, retry: false } },
  });
  const object = { schema: 'data', name: 'Corpus' };
  const logical = schemaQuery('base', 'Corpus');
  const qualified = schemaQuery('base', object);
  await Promise.all([cache.fetchQuery(logical), cache.fetchQuery(qualified)]);
  expect(read).toHaveBeenCalledOnce();
  expect(cache.getQueryCache().getAll()).toHaveLength(1);
  await refreshProjectQueries(cache, 'base', { objects: [{ schema: 'other', name: 'Corpus' }] });
  expect(cache.getQueryState(logical.queryKey)?.isInvalidated).toBe(false);
  await refreshProjectQueries(cache, 'base', { objects: [object] });
  expect(cache.getQueryState(logical.queryKey)?.isInvalidated).toBe(true);
  read.mockRestore();
});

it('shares cached BIGINT row counts between logical and schema-qualified nodes', async () => {
  const read = vi
    .spyOn(projectApi, 'querySql')
    .mockResolvedValue(tableFromArrays({ row_count: [9007199254740993n] }));
  const cache = new QueryClient();
  const logical = rowCountQuery('base', 'Corpus');
  const qualified = rowCountQuery('base', { schema: 'data', name: 'Corpus' });
  const values = await Promise.all([cache.fetchQuery(logical), cache.fetchQuery(qualified)]);
  expect(values).toEqual(['9007199254740993', '9007199254740993']);
  expect(read).toHaveBeenCalledOnce();
  expect(read.mock.calls[0]?.[1]).toEqual([
    { sql: 'SELECT count(*) AS row_count FROM "data"."Corpus"' },
  ]);
  await refreshProjectQueries(cache, 'base', { resources: ['graph'] });
  expect(await cache.fetchQuery(logical)).toBe('9007199254740993');
  expect(read).toHaveBeenCalledOnce();
  await refreshProjectQueries(cache, 'base', { all: true });
  await cache.fetchQuery(logical);
  expect(read).toHaveBeenCalledTimes(2);
  cache.clear();
  read.mockRestore();
});
