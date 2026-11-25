import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, expect, it, vi } from 'vite-plus/test';
import { ServerContext } from '@/features/server/context';
import * as uploads from '@/features/server/uploads';
import { DataLoaderWorkspace } from './DataLoaderWorkspace';
import { ProjectError } from '@/api/client';

const api = vi.hoisted(() => ({
  request: vi.fn(),
  upload: vi.fn(),
  import: vi.fn(),
  inspect: vi.fn(),
}));
vi.mock('@/api/client', async (load) => ({ ...(await load<object>()), request: api.request }));
vi.mock('@/features/server/api', () => ({
  uploadFile: api.upload,
  importFiles: api.import,
  inspectImport: api.inspect,
}));
vi.mock('@/lib/isTauri', () => ({ isTauri: () => false }));
vi.mock('@/components/help/HelpIcon', () => ({ default: () => null }));
vi.mock('./NativeSampleImport', () => ({ default: () => null }));
vi.mock('./NativeLdacaImport', () => ({ default: () => null }));

let files: { name: string; size: number; modified: null }[];
beforeEach(() => {
  vi.clearAllMocks();
  sessionStorage.clear();
  uploads.useUploads.setState({ cards: [], revision: 0, visibleLibraries: {} });
  files = [];
  api.request.mockResolvedValue({ json: async () => files });
  api.upload.mockImplementation(
    async (_base, _library, file: File, _signal, _progress, name: string) => {
      const stored = { name, size: file.size, modified: null };
      files.push(stored);
      return stored;
    },
  );
  api.inspect.mockImplementation(async (_base, _project, names: string[]) => ({
    files: names.map((path) => ({ path, format: path.split('.').at(-1), sheets: [] })),
    text_name: 'selected_files',
    collection: false,
    skipped: [],
  }));
  api.import.mockResolvedValue({ table_names: ['corpus'], skipped: [] });
});

function mount() {
  const onActivate = vi.fn();
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <ServerContext
        value={{
          base: '/prefix',
          status: {
            project_id: 'current-session',
            project: { title: 'Research', path: null, schema_version: 1 },
          },
          projects: [],
          select: vi.fn(),
          refresh: vi.fn(),
        }}
      >
        <DataLoaderWorkspace
          base="/prefix/project/current-session"
          active
          onActivate={onActivate}
        />
        <div data-project-file-drop="graph" aria-label="Data Block graph">
          Graph
        </div>
        <div aria-label="Data View">Rows</div>
      </ServerContext>
    </QueryClientProvider>,
  );
  return { onActivate };
}

it('uses Files and imports loader drops directly exactly once', async () => {
  mount();
  expect(screen.getByRole('tab', { name: 'Files' })).toHaveAttribute('aria-selected', 'true');
  expect(screen.queryByRole('heading', { name: 'Data files' })).not.toBeInTheDocument();
  expect(
    screen.queryByText('Drop files here or onto the graph to upload and import them.'),
  ).not.toBeInTheDocument();
  const file = new File(['text\nhello'], 'corpus.csv');
  fireEvent.drop(screen.getByRole('region', { name: 'Data Loader' }), {
    dataTransfer: { files: [file], types: ['Files'] },
  });
  await screen.findByText('corpus.csv');
  expect(api.upload).toHaveBeenCalledExactlyOnceWith(
    '/prefix',
    'data',
    file,
    expect.any(AbortSignal),
    expect.any(Function),
    'corpus.csv',
    true,
  );
  await waitFor(() => expect(api.import).toHaveBeenCalledOnce());
});

it('opens file and folder selection from one keyboard-accessible drop area', async () => {
  const previous = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'webkitdirectory');
  Object.defineProperty(HTMLInputElement.prototype, 'webkitdirectory', { configurable: true, value: '' });
  const click = vi.spyOn(HTMLInputElement.prototype, 'click').mockImplementation(() => undefined);
  try {
    const user = userEvent.setup();
    mount();
    const area = screen.getByRole('button', { name: 'Drop data files or folders here, or click to select' });
    expect(screen.queryByRole('button', { name: 'Choose files…' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Choose folders…' })).not.toBeInTheDocument();
    area.focus();
    await user.keyboard('{Enter}');
    await user.click(screen.getByRole('menuitem', { name: 'Select files…' }));
    expect(click.mock.contexts[0]).toBe(screen.getByLabelText('Choose data files'));
    await user.click(area);
    await user.click(screen.getByRole('menuitem', { name: 'Select folders…' }));
    expect(click.mock.contexts[1]).toBe(screen.getByLabelText('Choose data folder'));
    expect(api.upload).not.toHaveBeenCalled();
  } finally {
    click.mockRestore();
    if (previous) Object.defineProperty(HTMLInputElement.prototype, 'webkitdirectory', previous);
    else Reflect.deleteProperty(HTMLInputElement.prototype, 'webkitdirectory');
  }
});

it('rejects Data View drops without navigating away', async () => {
  mount();
  const file = new File(['text\nhello'], 'corpus.csv');
  const dataTransfer = { files: [file], types: ['Files'], dropEffect: 'copy' };
  const heading = screen.getByLabelText('Data View');
  expect(fireEvent.dragOver(heading, { dataTransfer })).toBe(false);
  expect(dataTransfer.dropEffect).toBe('none');
  expect(fireEvent.drop(heading, { dataTransfer })).toBe(false);
  expect(api.upload).not.toHaveBeenCalled();
  expect(api.import).not.toHaveBeenCalled();
});

it('uploads and imports graph drops once into the current project', async () => {
  const { onActivate } = mount();
  const file = new File(['text\nhello'], 'corpus.csv');
  fireEvent.drop(screen.getByLabelText('Data Block graph'), {
    dataTransfer: { files: [file], types: ['Files'] },
  });
  await waitFor(() =>
    expect(api.import).toHaveBeenCalledExactlyOnceWith(
      '/prefix',
      'current-session',
      ['corpus.csv'],
      undefined,
      false,
      expect.any(Function),
    ),
  );
  expect(api.upload).toHaveBeenCalledExactlyOnceWith(
    '/prefix',
    'data',
    file,
    expect.any(AbortSignal),
    expect.any(Function),
    'corpus.csv',
    true,
  );
  expect(onActivate).toHaveBeenCalledOnce();
});

function dropFiles(names: string[]) {
  fireEvent.drop(screen.getByRole('region', { name: 'Data Loader' }), {
    dataTransfer: { files: names.map((name) => new File(['hello'], name)), types: ['Files'] },
  });
}

it('uses inspection and PDF consent for graph drops', async () => {
  const user = userEvent.setup();
  mount();
  fireEvent.drop(screen.getByLabelText('Data Block graph'), {
    dataTransfer: { files: [new File(['pdf'], 'scan.pdf')], types: ['Files'] },
  });
  const dialog = await screen.findByRole('dialog');
  expect(dialog).toHaveTextContent('PaddleOCR servers in China');
  expect(api.import).not.toHaveBeenCalled();
  await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
  expect(api.import).not.toHaveBeenCalled();
  dropFiles(['again.pdf']);
  await user.click(await screen.findByRole('button', { name: 'Understand and continue' }));
  await waitFor(() => expect(api.import).toHaveBeenCalledOnce());
  expect(api.import.mock.calls[0]?.[4]).toBe(true);
});

it('asks for a different filename before transfer and keeps the existing file', async () => {
  const user = userEvent.setup();
  files.push({ name: 'corpus.csv', size: 50, modified: null });
  mount();
  dropFiles(['corpus.csv']);
  const name = await screen.findByLabelText('New upload name');
  expect(api.upload).not.toHaveBeenCalled();
  await user.clear(name);
  await user.type(name, 'new.csv');
  await user.click(screen.getByRole('button', { name: 'Continue', exact: true }));
  await waitFor(() => expect(api.import).toHaveBeenCalledOnce());
  expect(api.import.mock.calls[0]?.[2]).toEqual(['new.csv']);
  expect(files.map((file) => file.name)).toEqual(['corpus.csv', 'new.csv']);
});

it('asks again when another upload wins the destination race', async () => {
  const user = userEvent.setup();
  api.upload.mockRejectedValueOnce(
    new ProjectError(
      'Exists',
      JSON.stringify({ error: { code: 'file_exists', message: 'Exists' } }),
    ),
  );
  mount();
  dropFiles(['race.csv']);
  const name = await screen.findByLabelText('New upload name');
  await user.clear(name);
  await user.type(name, 'renamed.csv');
  await user.click(screen.getByRole('button', { name: 'Continue', exact: true }));
  await waitFor(() => expect(api.import).toHaveBeenCalledOnce());
  expect(api.import.mock.calls[0]?.[2]).toEqual(['renamed.csv']);
});

it('continues independent files when a conflicting file is cancelled', async () => {
  const user = userEvent.setup();
  files.push({ name: 'existing.pdf', size: 50, modified: null });
  mount();
  dropFiles(['existing.pdf', 'valid.csv']);
  await user.click(await screen.findByRole('button', { name: 'Cancel', exact: true }));
  await waitFor(() => expect(api.import).toHaveBeenCalledOnce());
  expect(api.import.mock.calls[0]?.[2]).toEqual(['valid.csv']);
  expect(screen.getByRole('alert')).toHaveTextContent('existing.pdf was not uploaded');
});

it('retries a failed transfer without importing completed files again', async () => {
  const user = userEvent.setup();
  api.upload.mockRejectedValueOnce(new Error('Connection lost'));
  mount();
  dropFiles(['failed.csv', 'completed.csv']);
  await waitFor(() => expect(api.import).toHaveBeenCalledOnce());
  expect(api.import.mock.calls[0]?.[2]).toEqual(['completed.csv']);
  await user.click(screen.getByRole('button', { name: 'Retry', exact: true }));
  await waitFor(() => expect(api.import).toHaveBeenCalledTimes(2));
  expect(api.import.mock.calls[1]?.[2]).toEqual(['failed.csv']);
});

it('publishes no incomplete combined text and retries the complete text group only', async () => {
  const user = userEvent.setup();
  api.upload.mockRejectedValueOnce(new Error('Connection lost'));
  mount();
  dropFiles(['failed.txt', 'arrived.txt', 'table.csv']);
  await waitFor(() => expect(api.import).toHaveBeenCalledOnce());
  expect(api.import.mock.calls[0]?.[3]).toEqual([{ path: 'table.csv', sheet: null }]);
  expect(screen.getByRole('alert', { name: 'Could not upload file' })).toHaveTextContent(
    'Connection lost',
  );
  await user.click(screen.getByRole('button', { name: 'Retry', exact: true }));
  await waitFor(() => expect(api.import).toHaveBeenCalledTimes(2));
  expect(api.import.mock.calls[1]?.[3]).toEqual(
    expect.arrayContaining([
      { path: 'failed.txt', sheet: null },
      { path: 'arrived.txt', sheet: null },
    ]),
  );
  expect(api.import.mock.calls[1]?.[3]).not.toContainEqual({ path: 'table.csv', sheet: null });
});

it('warns before preparing large browser selections and imports only after confirmation', async () => {
  const user = userEvent.setup();
  const transfer = vi
    .spyOn(uploads, 'startUpload')
    .mockImplementation(async (_base, _library, file, _folder, _id, options) => ({
      name: options?.name ?? file.name,
      size: file.size,
      modified: null,
      is_directory: false,
    }));
  try {
    mount();
    api.inspect.mockResolvedValueOnce({
      files: [{ path: 'corpus/file-0.csv', format: 'csv', sheets: [] }],
      collection: true,
      skipped: [],
    });
    const large = Array.from({ length: 1001 }, (_, index) => {
      const file = new File(['text\nhello'], `file-${index}.csv`);
      Object.defineProperty(file, 'webkitRelativePath', { value: `corpus/${file.name}` });
      return file;
    });
    fireEvent.change(screen.getByLabelText('Choose data files'), { target: { files: large } });
    const warning = await screen.findByRole('dialog', { name: /This upload has.*files/ });
    expect(warning).toHaveTextContent('one ZIP');
    expect(api.request).not.toHaveBeenCalled();
    expect(transfer).not.toHaveBeenCalled();
    await user.keyboard('{Escape}');
    expect(warning).not.toBeInTheDocument();
    expect(api.import).not.toHaveBeenCalled();

    fireEvent.drop(screen.getByRole('region', { name: 'Data Loader' }), {
      dataTransfer: { files: large, types: ['Files'] },
    });
    await user.click(await screen.findByRole('button', { name: 'Upload anyway' }));
    await user.click(await screen.findByRole('button', { name: 'Import selected' }));
    await waitFor(() => expect(api.import).toHaveBeenCalledOnce());
    expect(transfer).toHaveBeenCalledTimes(1001);
    expect(
      api.request.mock.calls.filter((call) => call[1] === '/api/server/files/folder'),
    ).toHaveLength(1);
  } finally {
    transfer.mockRestore();
  }
});
