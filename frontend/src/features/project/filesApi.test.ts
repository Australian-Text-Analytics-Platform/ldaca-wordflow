import { afterEach, expect, it, vi } from 'vite-plus/test';
import { importLdaca, searchLdaca } from './filesApi';

afterEach(() => vi.unstubAllGlobals());

function requestBody(init?: RequestInit) {
  if (typeof init?.body !== 'string') throw new Error('Expected a JSON request body');
  return JSON.parse(init.body);
}

it.each([
  'corpus',
  'arcp://name,corpus',
  'https://data.ldaca.edu.au/collection?id=arcp%3A%2F%2Fname%2Ccorpus',
])('searches both identifiers and keywords for %s and deduplicates matches', async (query) => {
  const fetch = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
    const body = requestBody(init);
    return new Response(
      JSON.stringify({
        items: [
          { id: body.method, title: body.method, importable: true },
          { id: 'shared', title: 'Shared result', importable: true },
        ],
      }),
      { status: 200 },
    );
  });
  vi.stubGlobal('fetch', fetch);
  const results = await searchLdaca('http://project', query, 'session-token');
  expect(fetch).toHaveBeenCalledTimes(2);
  expect(fetch.mock.calls.map(([url, init]) => ({ url, body: requestBody(init) }))).toEqual([
    {
      url: 'http://project/api/project/ldaca/search',
      body: { method: 'identifier', query, token: 'session-token' },
    },
    {
      url: 'http://project/api/project/ldaca/search',
      body: { method: 'keyword', query, token: 'session-token' },
    },
  ]);
  expect(results.map((record) => record.id)).toEqual(['identifier', 'shared', 'keyword']);
});

it('imports text without a metadata-only option', async () => {
  const fetch = vi.fn(
    async () => new Response(JSON.stringify({ table_names: ['documents'], replaced_paths: [] })),
  );
  vi.stubGlobal('fetch', fetch);
  await importLdaca('http://project', 'collection', 'session-token');
  expect(fetch).toHaveBeenCalledWith(
    'http://project/api/project/ldaca/import',
    expect.objectContaining({
      body: JSON.stringify({ identifier: 'collection', token: 'session-token' }),
    }),
  );
});

it('requests collection sizes with authentication and cancellation', async () => {
  const { ldacaSize } = await import('./filesApi');
  const fetch = vi.fn(
    async () => new Response(JSON.stringify({ known_bytes: 500, file_count: 2, missing_sizes: 0 })),
  );
  vi.stubGlobal('fetch', fetch);
  const controller = new AbortController();
  expect(
    await ldacaSize('http://project', 'collection', 'session-token', controller.signal),
  ).toEqual({ known_bytes: 500, file_count: 2, missing_sizes: 0 });
  expect(fetch).toHaveBeenCalledWith(
    'http://project/api/project/ldaca/size',
    expect.objectContaining({
      body: JSON.stringify({ identifier: 'collection', token: 'session-token' }),
      signal: controller.signal,
    }),
  );
});
