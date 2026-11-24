import * as filesApi from '@/features/project/filesApi';
import { useSelectionStore } from '@/stores/selectionStore';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, expect, it, vi } from 'vite-plus/test';
import { DataLoaderWorkspace } from './DataLoaderWorkspace';
import { useProjectPreview } from './previewState';
vi.mock('@/features/project/filesApi', () => ({
  importLdaca: vi.fn(),
  portalCredentialStatus: vi.fn(async () => ({ saved: false })),
  savePortalCredential: vi.fn(async (_base, token) => ({ saved: Boolean(token) })),
  ldacaSize: vi.fn(async () => ({ known_bytes: 27686789, file_count: 1, missing_sizes: 0 })),
  searchLdaca: vi.fn(),
  browseLdaca: vi.fn(async () => ({ items: [], total: 0 })),
  sampleCatalogue: vi.fn(),
}));
vi.mock('@/components/help/HelpIcon', () => ({ default: () => null }));
beforeEach(() => {
  vi.clearAllMocks();
  window.dispatchEvent(new Event('wordflow-account-expired'));
  HTMLElement.prototype.hasPointerCapture = vi.fn(() => false);
  HTMLElement.prototype.scrollIntoView = vi.fn();
});
it('searches with a session token, retains results and drafts across tabs, and imports without opening previews', async () => {
  const user = userEvent.setup();
  useProjectPreview.setState({ active: 'existing' });
  useSelectionStore.getState().replaceSelectedNodes(['selected']);
  vi.mocked(filesApi.searchLdaca).mockResolvedValue([
    {
      id: 'record',
      title: 'Example corpus',
      importable: true,
      description: 'Full collection description',
      license: 'CC BY',
      collections: ['Corpus'],
      file_formats: ['text/plain'],
    },
  ]);
  const result = Promise.withResolvers<Awaited<ReturnType<typeof filesApi.importLdaca>>>();
  vi.mocked(filesApi.importLdaca).mockReturnValue(result.promise);
  render(
    <QueryClientProvider client={new QueryClient()}>
      <DataLoaderWorkspace base="http://project" active onActivate={vi.fn()} />
    </QueryClientProvider>,
  );
  await user.click(screen.getByRole('tab', { name: 'LDaCA' }));
  await waitFor(() => expect(filesApi.browseLdaca).toHaveBeenCalledOnce());
  expect(screen.queryByText('Staff Picks')).not.toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: /Access token/ }));
  await user.clear(screen.getByLabelText('LDaCA access token'));
  await user.type(screen.getByLabelText('LDaCA access token'), 'session-token');
  await user.type(screen.getByRole('textbox', { name: 'Search', exact: true }), 'corpus{Enter}');
  await screen.findByRole('article', { name: 'Example corpus' });
  expect(filesApi.searchLdaca).toHaveBeenCalledExactlyOnceWith(
    'http://project',
    'corpus',
    'session-token',
  );
  expect(screen.queryByText('Licence: CC BY')).not.toBeInTheDocument();
  expect(screen.queryByRole('combobox', { name: 'Search by' })).not.toBeInTheDocument();
  expect(
    screen.queryByRole('combobox', { name: 'Collection', exact: true }),
  ).not.toBeInTheDocument();
  expect(screen.queryByRole('textbox', { name: 'Filter collections' })).not.toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Details' }));
  expect(screen.getByText('record')).toBeVisible();
  expect(filesApi.importLdaca).not.toHaveBeenCalled();
  await user.click(screen.getByRole('tab', { name: 'Files' }));
  await user.click(screen.getByRole('tab', { name: 'LDaCA' }));
  expect(screen.getByRole('textbox', { name: 'Search', exact: true })).toHaveValue('corpus');
  await user.click(
    within(screen.getByRole('article')).getByRole('button', {
      name: 'Import Example corpus',
      exact: true,
    }),
  );
  const dialog = screen.getByRole('dialog', { name: 'Import collection?' });
  expect(dialog).toHaveTextContent('Example corpus');
  expect(await within(dialog).findByText(/Total file size: 27.7 MB/)).toBeVisible();
  expect(filesApi.ldacaSize).toHaveBeenCalledWith(
    'http://project',
    'record',
    'session-token',
    expect.any(AbortSignal),
  );
  expect(filesApi.importLdaca).not.toHaveBeenCalled();
  await user.click(within(dialog).getByRole('button', { name: 'Cancel', exact: true }));
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  expect(filesApi.importLdaca).not.toHaveBeenCalled();
  const card = screen.getByRole('button', { name: 'Import Example corpus', exact: true });
  expect(card).toHaveFocus();
  await user.click(card);
  await user.click(
    within(screen.getByRole('dialog')).getByRole('button', {
      name: 'Import collection',
      exact: true,
    }),
  );
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  expect(filesApi.importLdaca).toHaveBeenCalledExactlyOnceWith(
    'http://project',
    'record',
    'session-token',
  );
  expect(screen.getByRole('button', { name: 'Import Example corpus', exact: true })).toBeDisabled();
  await user.click(screen.getByRole('tab', { name: 'Files' }));
  result.resolve({ table_names: ['documents', 'metadata'], replaced_paths: [] });
  await user.click(screen.getByRole('tab', { name: 'LDaCA' }));
  await waitFor(() =>
    expect(
      screen.getByRole('button', { name: 'Import Example corpus', exact: true }),
    ).toBeEnabled(),
  );
  expect(screen.getByRole('article', { name: 'Example corpus' })).toBeVisible();
  expect(useProjectPreview.getState()).toMatchObject({ active: 'existing' });
  expect(useSelectionStore.getState().selectedNodeIds).toEqual(['selected']);
  expect(filesApi.sampleCatalogue).not.toHaveBeenCalled();
  expect(screen.queryByText('Search', { selector: 'label' })).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Refresh collections' })).not.toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Search', exact: true }));
  await waitFor(() => expect(filesApi.searchLdaca).toHaveBeenCalledTimes(2));
  await user.clear(screen.getByRole('textbox', { name: 'Search', exact: true }));
  await user.click(screen.getByRole('button', { name: 'Search', exact: true }));
  await waitFor(() => expect(filesApi.browseLdaca).toHaveBeenCalledTimes(2));
  expect(screen.queryByRole('article', { name: 'Example corpus' })).not.toBeInTheDocument();
});

it('keeps an unsaved configuration token out of Portal requests and cached inputs', async () => {
  const user = userEvent.setup();
  const cache = new QueryClient();
  vi.mocked(filesApi.searchLdaca).mockResolvedValue([]);
  render(
    <QueryClientProvider client={cache}>
      <DataLoaderWorkspace base="http://credential-project" active onActivate={vi.fn()} />
    </QueryClientProvider>,
  );
  await user.click(screen.getByRole('tab', { name: 'LDaCA' }));
  await user.click(screen.getByRole('button', { name: /Access token/ }));
  const input = screen.getByLabelText('LDaCA access token');
  await user.clear(input);
  await user.click(screen.getByRole('combobox', { name: 'Store access token' }));
  await user.click(screen.getByRole('option', { name: 'Save for this user' }));
  await user.type(input, 'mock-config-key');
  await user.type(screen.getByRole('textbox', { name: 'Search', exact: true }), 'corpus{Enter}');
  expect(filesApi.searchLdaca).toHaveBeenCalledWith('http://credential-project', 'corpus', '');
  expect(filesApi.savePortalCredential).not.toHaveBeenCalled();
  await user.click(screen.getByRole('button', { name: 'Save token' }));
  expect(filesApi.savePortalCredential).toHaveBeenCalledWith(
    'http://credential-project',
    'mock-config-key',
  );
  expect(await screen.findByText('Saved in your user configuration.')).toBeVisible();
  expect(input).toHaveValue('');
  expect(
    JSON.stringify(
      cache
        .getQueryCache()
        .getAll()
        .map((query) => query.queryKey),
    ),
  ).not.toContain('mock-config-key');
  expect(
    JSON.stringify(
      cache
        .getMutationCache()
        .getAll()
        .map((mutation) => mutation.state.variables),
    ),
  ).not.toContain('mock-config-key');
});

it('blocks restricted collections and imports accessible text by keyboard with errors and encoding reports', async () => {
  const user = userEvent.setup();
  vi.mocked(filesApi.browseLdaca).mockResolvedValueOnce({
    items: [
      {
        id: 'restricted',
        title: 'Restricted interview',
        importable: false,
        access: ['Research group'],
      },
      { id: 'public', title: 'Public corpus', importable: true },
    ],
    total: 2,
  });
  vi.mocked(filesApi.importLdaca)
    .mockRejectedValueOnce(new Error('Portal import diagnostic'))
    .mockResolvedValueOnce({ table_names: ['documents'], replaced_paths: ['member: text.txt'] });
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <DataLoaderWorkspace base="http://project" active onActivate={vi.fn()} />
    </QueryClientProvider>,
  );
  expect(filesApi.browseLdaca).not.toHaveBeenCalled();
  await user.click(screen.getByRole('tab', { name: 'LDaCA' }));
  const record = await screen.findByRole('article', { name: 'Restricted interview' });
  expect(screen.getByRole('article', { name: 'Public corpus' })).toBeVisible();
  expect(filesApi.searchLdaca).not.toHaveBeenCalled();
  expect(
    within(record).getByRole('button', { name: 'Import Restricted interview' }),
  ).toBeDisabled();
  const importCard = screen.getByRole('button', { name: 'Import Public corpus', exact: true });
  importCard.focus();
  await user.keyboard('{Enter}');
  expect(screen.getByRole('dialog')).toHaveTextContent('Public corpus');
  expect(filesApi.importLdaca).not.toHaveBeenCalled();
  await user.keyboard('{Escape}');
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  expect(importCard).toHaveFocus();
  await user.keyboard(' ');
  await user.click(
    within(screen.getByRole('dialog')).getByRole('button', {
      name: 'Import collection',
      exact: true,
    }),
  );
  expect(await screen.findByRole('alert')).toHaveTextContent('Portal import diagnostic');
  expect(vi.mocked(filesApi.importLdaca).mock.calls.at(-1)).toEqual([
    'http://project',
    'public',
    undefined,
  ]);
  await user.click(screen.getByRole('button', { name: 'Retry' }));
  expect(await screen.findByText(/Their rows were retained/)).toBeVisible();
  await user.click(screen.getByText('Affected files'));
  expect(screen.getByText('member: text.txt')).toBeVisible();
});

it('loads five collections per page on demand and recovers from a later page failure', async () => {
  const user = userEvent.setup();
  const page = (offset: number, count: number) => ({
    items: Array.from({ length: count }, (_, i) => ({
      id: `collection-${offset + i}`,
      title: `Collection ${offset + i}`,
      importable: true,
    })),
    total: 12,
  });
  vi.mocked(filesApi.browseLdaca)
    .mockResolvedValueOnce(page(0, 5))
    .mockRejectedValueOnce(new Error('ONI request timed out'))
    .mockResolvedValueOnce(page(5, 5))
    .mockResolvedValueOnce(page(10, 2));
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <DataLoaderWorkspace base="http://project" active onActivate={vi.fn()} />
    </QueryClientProvider>,
  );
  await user.click(screen.getByRole('tab', { name: 'LDaCA' }));
  await screen.findByRole('article', { name: 'Collection 0' });
  expect(screen.getAllByRole('article')).toHaveLength(5);
  expect(
    screen
      .getAllByRole('article')
      .at(-1)
      ?.compareDocumentPosition(screen.getByRole('navigation', { name: 'Collection pages' })),
  ).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  expect(filesApi.browseLdaca).toHaveBeenCalledExactlyOnceWith(
    'http://project',
    expect.any(String),
    0,
    expect.any(AbortSignal),
  );
  expect(screen.getByRole('button', { name: 'Previous', exact: true })).toBeDisabled();
  expect(screen.getByRole('button', { name: 'Page 1', exact: true })).toHaveAttribute(
    'aria-current',
    'page',
  );
  expect(screen.getByRole('button', { name: 'Page 3', exact: true })).toBeEnabled();
  await user.click(screen.getByRole('button', { name: 'Next', exact: true }));
  expect(await screen.findByRole('alert')).toHaveTextContent('ONI request timed out');
  await user.click(screen.getByRole('button', { name: 'Previous', exact: true }));
  expect(await screen.findByRole('article', { name: 'Collection 0' })).toBeVisible();
  expect(filesApi.browseLdaca).toHaveBeenCalledTimes(2);
  await user.click(screen.getByRole('button', { name: 'Next', exact: true }));
  await screen.findByRole('article', { name: 'Collection 5' });
  expect(screen.getByText('Page 2 of 3')).toBeVisible();
  expect(filesApi.browseLdaca).toHaveBeenLastCalledWith(
    'http://project',
    expect.any(String),
    5,
    expect.any(AbortSignal),
  );
  await user.click(screen.getByRole('button', { name: 'Page 3', exact: true }));
  await screen.findByRole('article', { name: 'Collection 10' });
  expect(screen.getAllByRole('article')).toHaveLength(2);
  expect(screen.getByRole('button', { name: 'Next', exact: true })).toBeDisabled();
});

it.each([
  [
    { known_bytes: 1500000, file_count: 3, missing_sizes: 1 },
    'At least 1.5 MB (size missing for 1 of 3 files)',
  ],
  [{ known_bytes: 0, file_count: 1, missing_sizes: 0 }, 'Total file size: 0 B'],
  [{ known_bytes: 0, file_count: 2, missing_sizes: 2 }, 'Total file size: Unavailable'],
  [{ known_bytes: 0, file_count: 0, missing_sizes: 0 }, 'Total file size: Unavailable'],
])('shows complete, partial and unknown collection sizes: %j', async (summary, text) => {
  const user = userEvent.setup();
  vi.mocked(filesApi.browseLdaca).mockResolvedValueOnce({
    items: [{ id: 'sized', title: 'Sized collection', importable: true }],
    total: 1,
  });
  vi.mocked(filesApi.ldacaSize).mockResolvedValueOnce(summary);
  render(
    <QueryClientProvider client={new QueryClient()}>
      <DataLoaderWorkspace base="http://project" active onActivate={vi.fn()} />
    </QueryClientProvider>,
  );
  await user.click(screen.getByRole('tab', { name: 'LDaCA' }));
  expect(filesApi.ldacaSize).not.toHaveBeenCalled();
  await user.click(
    await screen.findByRole('button', { name: 'Import Sized collection', exact: true }),
  );
  await waitFor(() => expect(screen.getByRole('dialog')).toHaveTextContent(text));
  expect(screen.getByRole('button', { name: 'Import collection', exact: true })).toBeEnabled();
  expect(filesApi.importLdaca).not.toHaveBeenCalled();
});

it('shows loading then allows confirmation with an unavailable size if the lookup fails', async () => {
  const user = userEvent.setup();
  vi.mocked(filesApi.browseLdaca).mockResolvedValueOnce({
    items: [{ id: 'sized', title: 'Sized collection', importable: true }],
    total: 1,
  });
  const pending = Promise.withResolvers<Awaited<ReturnType<typeof filesApi.ldacaSize>>>();
  vi.mocked(filesApi.ldacaSize).mockReturnValueOnce(pending.promise);
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <DataLoaderWorkspace base="http://project" active onActivate={vi.fn()} />
    </QueryClientProvider>,
  );
  await user.click(screen.getByRole('tab', { name: 'LDaCA' }));
  await user.click(
    await screen.findByRole('button', { name: 'Import Sized collection', exact: true }),
  );
  expect(screen.getByRole('dialog')).toHaveTextContent('Total file size: Calculating…');
  expect(screen.getByRole('button', { name: 'Import collection', exact: true })).toBeDisabled();
  pending.reject(new Error('Portal unavailable'));
  await waitFor(() =>
    expect(screen.getByRole('dialog')).toHaveTextContent('Total file size: Unavailable'),
  );
  expect(screen.getByRole('button', { name: 'Import collection', exact: true })).toBeEnabled();
  expect(filesApi.importLdaca).not.toHaveBeenCalled();
});
