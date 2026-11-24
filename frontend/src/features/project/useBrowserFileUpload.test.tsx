import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vite-plus/test';
import type { ReactNode } from 'react';
import { useBrowserFileUpload } from './useBrowserFileUpload';
import { useUploads } from '@/features/server/uploads';
const api = vi.hoisted(() => ({ request: vi.fn(), upload: vi.fn() }));
vi.mock('@/api/client', async (load) => ({ ...(await load<object>()), request: api.request }));
vi.mock('@/features/server/api', async (load) => ({
  ...(await load<object>()),
  uploadFile: api.upload,
}));
beforeEach(() => {
  vi.clearAllMocks();
  useUploads.setState({ cards: [], revision: 0, visibleLibraries: {} });
  api.request.mockResolvedValue({ json: async () => [] });
  api.upload.mockImplementation(async (_base, _library, file: File, _signal, _progress, name) => ({
    name,
    size: file.size,
    modified: null,
    is_directory: false,
  }));
});
function wrapper({ children }: { children: ReactNode }) {
  return <QueryClientProvider client={new QueryClient()}>{children}</QueryClientProvider>;
}
it('uploads directly when the server is hosted at the site root', async () => {
  const start = vi.fn();
  const hook = renderHook(() => useBrowserFileUpload('', start), { wrapper });
  await act(async () => {
    await hook.result.current.upload([{ file: new File(['text'], 'root.csv'), path: 'root.csv' }]);
  });
  expect(api.request).toHaveBeenCalledWith('', '/api/server/files/{library}', 'get', {
    path: { library: 'data' },
  });
  expect(start).toHaveBeenCalledWith(['root.csv'], expect.any(Object));
});
it('captures the destination and original import callback across a project switch', async () => {
  let finish!: (value: unknown) => void;
  api.upload.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  const first = vi.fn();
  const second = vi.fn();
  const hook = renderHook(({ base, start }) => useBrowserFileUpload(base, start), {
    initialProps: { base: '/first', start: first },
    wrapper,
  });
  let done!: Promise<void>;
  act(() => {
    done = hook.result.current.upload([{ file: new File(['text'], 'data.csv'), path: 'data.csv' }]);
  });
  await waitFor(() => expect(api.upload).toHaveBeenCalledOnce());
  hook.rerender({ base: '/second', start: second });
  await act(async () => {
    finish({ name: 'data.csv', size: 4, modified: null, is_directory: false });
    await done;
  });
  expect(first).toHaveBeenCalledWith(['data.csv'], expect.any(Object));
  expect(second).not.toHaveBeenCalled();
});
it('preserves nested directory paths and imports surviving files after a folder failure', async () => {
  api.request.mockImplementation(async (_base, path, _method, options) => {
    if (path === '/api/server/files/folder' && options.body.name === 'broken')
      throw new Error('Folder creation failed');
    return { json: async () => [] };
  });
  const start = vi.fn();
  const hook = renderHook(() => useBrowserFileUpload('/server', start), { wrapper });
  await act(async () => {
    await hook.result.current.upload([
      { file: new File(['text'], 'bad.txt'), path: 'broken/bad.txt' },
      { file: new File(['text'], 'ok.csv'), path: 'research/nested/ok.csv' },
      { file: new File(['text'], 'independent.csv'), path: 'independent.csv' },
    ]);
  });
  expect(start).toHaveBeenCalledWith(['research/nested/ok.csv', 'independent.csv'], {
    excludeTexts: true,
    collection: true,
  });
  expect(api.request).toHaveBeenCalledWith('/server', '/api/server/files/folder', 'post', {
    body: { name: 'research/nested' },
  });
});
