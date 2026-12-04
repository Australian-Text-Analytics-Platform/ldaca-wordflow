import {
  browserCredentials,
  hasWindowProviderKey,
  providerKey,
  setWindowProviderKey,
  storeProviderKey,
} from '@/features/server/account';
import { request } from '@/api/client';
import type { components } from '@/api/generated/native';

export type AiProvider = components['schemas']['Provider'];

export type AiConnection = components['schemas']['ConnectionInfo'];

type WireCredentialUpdate = components['schemas']['CredentialUpdate'];
export type CredentialUpdate =
  | Exclude<WireCredentialUpdate, { action: 'window' }>
  | { action: 'window'; key: string };

function connectionStatus(row: AiConnection): AiConnection {
  if (row.credential_mode === 'window')
    return { ...row, has_credential: hasWindowProviderKey(row.id) };
  if (row.credential_mode === 'browser') return { ...row, has_credential: !!providerKey(row.id) };
  return row;
}

export async function aiConnections(base: string, signal?: AbortSignal): Promise<AiConnection[]> {
  const [personal, managed] = await Promise.all([
    request(base, '/api/ai/providers', 'get', { signal }).then((response) => response.json()),
    browserCredentials()
      ? request(base, '/api/ai/managed-providers', 'get', { signal }).then((response) =>
          response.json(),
        )
      : [],
  ]);
  return [...managed, ...personal.map(connectionStatus)];
}

/** Call directly from the credential dialog; secret variables never enter a mutation cache. */
export async function saveAiConnection(
  base: string,
  id: string | null,
  input: Omit<components['schemas']['CreateConnection'], 'provider' | 'credential'> &
    Partial<Pick<components['schemas']['CreateConnection'], 'provider'>> & {
      credential?: CredentialUpdate;
    },
): Promise<AiConnection> {
  const { credential, ...metadata } = input;
  const windowKey = credential?.action === 'window' ? credential.key : null;
  if (
    windowKey !== null &&
    (!windowKey.trim() || windowKey.length > 8192 || /[\r\n\0]/.test(windowKey))
  )
    throw new Error('Enter a nonblank API key, or choose Remove');
  const body = {
    ...metadata,
    credential: credential?.action === 'window' ? { action: 'window' as const } : credential,
  };
  const result = id
    ? await (await request(base, '/api/ai/providers/{id}', 'post', { path: { id }, body })).json()
    : input.provider
      ? await (
          await request(base, '/api/ai/providers', 'post', {
            body: { ...body, provider: input.provider },
          })
        ).json()
      : await Promise.reject(new Error('Select a provider'));
  if (credential && credential.action !== 'keep') {
    setWindowProviderKey(result.id, windowKey);
    if (browserCredentials()) storeProviderKey(result.id, null);
  }
  return connectionStatus(result);
}

export async function deleteAiConnection(base: string, id: string) {
  await request(base, '/api/ai/providers/{id}', 'delete', { path: { id } });
  setWindowProviderKey(id, null);
  if (browserCredentials()) storeProviderKey(id, null);
}

export async function aiModels(
  base: string,
  id: string,
  signal?: AbortSignal,
): Promise<components['schemas']['ModelInfo'][]> {
  return (
    await request(base, '/api/ai/providers/{id}/model-catalogue', 'get', {
      path: { id },
      signal,
    })
  ).json();
}

export async function aiCapabilities(
  base: string,
  id: string,
  model: string,
  signal?: AbortSignal,
): Promise<components['schemas']['InferenceCapabilities']> {
  return (
    await request(base, '/api/ai/providers/{id}/capabilities', 'get', {
      path: { id },
      query: { model },
      signal,
    })
  ).json();
}

export async function rememberAnnotationConcurrency(base: string, id: string, concurrency: number) {
  return (
    await request(base, '/api/ai/providers/{id}/annotation', 'patch', {
      path: { id },
      body: { concurrency },
    })
  ).json();
}
