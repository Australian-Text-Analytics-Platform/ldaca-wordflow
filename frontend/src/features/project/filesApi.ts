import { ProjectError, request } from '@/api/client';
import type { components } from '@/api/generated/native';
import type { DataBlockExportFormat } from '@/features/project/common/exportFormats';
import { type DataTarget, objectRef } from '@/features/project/objects';
import { saveGeneratedExport } from '@/lib/download';

export interface OniSearchResult {
  id: string;
  title: string;
  importable: boolean;
  crate_id?: string | null;
  description?: string | null;
  license?: string | null;
  access?: string[];
  collections?: string[];
  file_formats?: string[];
  types?: string[];
}

/** LDaCA returns heterogeneous external records rather than a Wordflow-owned DTO. */
function isOniSearchResult(value: unknown): value is OniSearchResult {
  if (value === null || typeof value !== 'object') return false;
  if (
    !('id' in value) ||
    typeof value.id !== 'string' ||
    !('title' in value) ||
    typeof value.title !== 'string' ||
    !('importable' in value) ||
    typeof value.importable !== 'boolean'
  )
    return false;
  for (const key of ['crate_id', 'description', 'license']) {
    const field: unknown = Reflect.get(value, key);
    if (field !== undefined && field !== null && typeof field !== 'string') return false;
  }
  for (const key of ['access', 'collections', 'file_formats', 'types']) {
    const field: unknown = Reflect.get(value, key);
    if (
      field !== undefined &&
      (!Array.isArray(field) || !field.every((item) => typeof item === 'string'))
    )
      return false;
  }
  return true;
}

export async function portalCredentialStatus(base: string, signal?: AbortSignal) {
  return (await request(base, '/api/project/ldaca/credential', 'get', { signal })).json();
}

export async function savePortalCredential(base: string, token: string | null) {
  return (await request(base, '/api/project/ldaca/credential', 'put', { body: { token } })).json();
}

export async function searchLdaca(
  base: string,
  query: string,
  token?: string,
): Promise<OniSearchResult[]> {
  const results = await Promise.all(
    (['identifier', 'keyword'] as const).map(async (method) => {
      const response = await request(base, '/api/project/ldaca/search', 'post', {
        body: { method, query, token: token === '' ? undefined : token },
      });
      const { items } = await response.json();
      if (!items.every(isOniSearchResult)) throw new Error('Unsupported LDaCA search response');
      return items;
    }),
  );
  return [...new Map(results.flat().map((record) => [record.id, record])).values()];
}

export type OniCollectionPage = Omit<components['schemas']['LdacaBrowseResponse'], 'items'> & {
  items: OniSearchResult[];
};

export async function browseLdaca(
  base: string,
  token?: string,
  offset = 0,
  signal?: AbortSignal,
): Promise<OniCollectionPage> {
  const response = await request(base, '/api/project/ldaca/browse', 'post', {
    body: { token: token || undefined, offset },
    signal,
  });
  const page = await response.json();
  if (!page.items.every(isOniSearchResult)) throw new Error('Unsupported LDaCA catalogue response');
  return { ...page, items: page.items };
}

export async function ldacaSize(
  base: string,
  identifier: string,
  token?: string,
  signal?: AbortSignal,
): Promise<components['schemas']['LdacaSizeResponse']> {
  return (
    await request(base, '/api/project/ldaca/size', 'post', {
      body: { identifier, token: token || undefined },
      signal,
    })
  ).json();
}

export type SampleCatalogue = components['schemas']['SampleSnapshot'];

export async function sampleCatalogue(
  base: string,
  signal?: AbortSignal,
): Promise<SampleCatalogue> {
  return (await request(base, '/api/project/samples', 'get', { signal })).json();
}

export type StopwordSource = components['schemas']['StopwordSource'];

export async function readStopwords(
  base: string,
  selected: StopwordSource,
  signal?: AbortSignal,
): Promise<string[]> {
  return (
    await request(base, '/api/project/stopwords/read', 'post', { body: selected, signal })
  ).json();
}

export async function prepareStopwords(
  base: string,
  selected: StopwordSource | null,
  inputs: readonly StopwordSource[],
): Promise<StopwordSource> {
  return (
    await request(base, '/api/project/stopwords/prepare', 'post', {
      body: {
        selected,
        inputs: inputs.map(({ source, column }) => ({ source, column })),
      },
    })
  ).json();
}

export async function saveStopwords(
  base: string,
  selected: StopwordSource,
  before: readonly string[],
  after: readonly string[],
  sort = false,
) {
  await request(base, '/api/project/stopwords/save', 'post', {
    body: { selected, before: [...before], after: [...after], sort },
  });
}

type SampleImportRequest = components['schemas']['SampleImport'];

export async function prepareSamples(
  base: string,
  input: components['schemas']['SampleSelection'],
) {
  return (await request(base, '/api/project/samples/prepare', 'post', { body: input })).json();
}
export async function discardSamples(base: string, preparation: string) {
  await request(base, '/api/project/samples/discard', 'post', {
    body: { preparation },
    keepalive: true,
  });
}
export async function sampleReadme(
  base: string,
  commit: string,
  path: string,
  signal?: AbortSignal,
) {
  return (
    await request(base, '/api/project/samples/readme', 'post', { body: { commit, path }, signal })
  ).json();
}
export async function importSamples(
  base: string,
  input: SampleImportRequest,
  onTask?: (id: string) => void,
) {
  const response = await request(base, '/api/project/samples/import', 'post', { body: input });
  const id = response.headers.get('x-wordflow-task-id');
  if (id) onTask?.(id);
  return response.json();
}

export async function importLdaca(base: string, identifier: string, token?: string) {
  return (
    await request(base, '/api/project/ldaca/import', 'post', {
      body: { identifier, token },
    })
  ).json();
}

export type ExportRequest = components['schemas']['ExportRequest'];

export type ExportInspection = components['schemas']['ExportInspection'];

export async function inspectExport(
  base: string,
  input: ExportRequest,
  signal?: AbortSignal,
): Promise<ExportInspection> {
  return (
    await request(base, '/api/project/exports/inspect', 'post', { body: input, signal })
  ).json();
}

export async function exportProject(base: string, input: ExportRequest) {
  const { isTauri } = await import('@/lib/isTauri');
  if (isTauri()) {
    const { invoke } = await import('@tauri-apps/api/core');
    try {
      return await invoke<string | null>('save_export', { request: input });
    } catch (error) {
      throw ProjectError.fromNative(error);
    }
  }
  const response = await request(base, '/api/project/exports', 'post', { body: input });
  const disposition = response.headers.get('content-disposition');
  const encoded = disposition?.match(/filename\*=UTF-8''([^;]+)/i)?.[1];
  const filename = encoded ? decodeURIComponent(encoded) : 'export';
  return saveGeneratedExport(await response.blob(), filename);
}

export async function exportNode(base: string, name: DataTarget, format: DataBlockExportFormat) {
  return exportProject(base, { kind: 'files', objects: [objectRef(name)], format });
}

export async function localFileMetadata(base: string, paths: string[], signal?: AbortSignal) {
  return (
    await request(base, '/api/project/files/metadata', 'post', { body: { paths }, signal })
  ).json();
}

export type FileImportRequest = components['schemas']['FileImportRequest'];
export type FileImportPlan = components['schemas']['FileImportPlan'];
export type FileImportResult = components['schemas']['FileImportResult'];
export type SkippedImportFile = components['schemas']['SkippedImportFile'];
export async function inspectFileImport(
  base: string,
  input: FileImportRequest,
  signal?: AbortSignal,
): Promise<FileImportPlan> {
  return (
    await request(base, '/api/project/import/inspect', 'post', { body: input, signal })
  ).json();
}
export async function importFiles(
  base: string,
  input: FileImportRequest,
  onTask?: (id: string) => void,
): Promise<FileImportResult> {
  const response = await request(base, '/api/project/import/files', 'post', { body: input });
  const id = response.headers.get('x-wordflow-task-id');
  if (id) onTask?.(id);
  return response.json();
}

export function needsFileImportSelection(plan: FileImportPlan): boolean {
  const texts = new Set(['txt', 'text', 'md', 'rst', 'log']);
  return (
    plan.files.some((file) => file.sheets.length > 1) ||
    (plan.collection && plan.files.some((file) => !texts.has(file.format)))
  );
}
