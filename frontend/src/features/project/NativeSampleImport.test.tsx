import * as filesApi from './filesApi';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import NativeSampleImport from './NativeSampleImport';

vi.mock('./filesApi', async (original) => ({
  ...(await original<typeof filesApi>()),
  sampleCatalogue: vi.fn(),
  prepareSamples: vi.fn(),
  discardSamples: vi.fn(),
  sampleReadme: vi.fn(),
  importSamples: vi.fn(),
}));
const commit = 'a'.repeat(40);
const tweets = 'ADO/twitter/tweets.csv';
const gender = 'ADO/twitter/gender.csv';
const article = 'SCL/articles.zip';
const report = { items: [] };
const plan = {
  files: [
    { path: tweets, format: 'csv', sheets: [] },
    { path: gender, format: 'csv', sheets: [] },
  ],
  collection: false,
  skipped: [],
  text_name: 'selected_files',
  report,
};
function open(base = 'http://native') {
  const cache = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={cache}>
      <NativeSampleImport base={base} active />
    </QueryClientProvider>,
  );
}
async function chooseTwitter() {
  const user = userEvent.setup();
  await user.click(await screen.findByRole('button', { name: 'Show files in ADO' }));
  await user.click(screen.getByRole('button', { name: 'Show files in ADO/twitter' }));
  return user;
}
describe('sample downloads and tree', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    sessionStorage.clear();
    vi.mocked(filesApi.sampleCatalogue).mockResolvedValue({
      commit,
      schema_version: 1,
      readmes: ['ADO/twitter/README.md'],
      collections: [
        {
          id: 'ADO/twitter',
          name: 'Tweets',
          description: 'Brief intro',
          total_size_bytes: 200,
          files: [
            { path: tweets, supported: true, size_bytes: 100 },
            { path: gender, supported: true, size_bytes: 100 },
            { path: 'ADO/twitter/README.md', supported: false, size_bytes: 40 },
          ],
        },
        {
          id: 'SCL',
          name: 'Articles',
          description: '',
          total_size_bytes: 100,
          files: [{ path: article, supported: true, size_bytes: 100 }],
        },
      ],
    });
    vi.mocked(filesApi.prepareSamples).mockResolvedValue({ id: 'prepared', commit, plan, report });
    vi.mocked(filesApi.importSamples).mockResolvedValue({
      table_names: ['tweets', 'gender'],
      report,
      skipped: [],
    });
    vi.mocked(filesApi.discardSamples).mockResolvedValue(undefined);
    vi.mocked(filesApi.sampleReadme).mockResolvedValue({
      content: '# About Twitter\n\n[Details](details.md)\n\n<script>unsafe()</script>',
      url: `https://raw.githubusercontent.com/example/samples/${commit}/ADO/twitter/README.md`,
    });
  });
  it('shows nested folders, recursive partial selection and a separate README dialog', async () => {
    open();
    const user = await chooseTwitter();
    expect(screen.queryByText('Brief intro')).not.toBeInTheDocument();
    expect(screen.queryByText(/Choose sample files/)).not.toBeInTheDocument();
    expect(screen.queryByRole('checkbox', { name: 'Import as views' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('checkbox', { name: 'tweets.csv' }));
    expect(screen.getByRole('checkbox', { name: 'ADO' })).toBePartiallyChecked();
    expect(screen.getByRole('checkbox', { name: 'ADO/twitter' })).toBePartiallyChecked();
    await user.click(screen.getByRole('button', { name: 'Read README for ADO/twitter' }));
    expect(await screen.findByRole('heading', { name: 'About Twitter' })).toBeVisible();
    expect(screen.getByRole('link', { name: 'Details' })).toHaveAttribute(
      'href',
      `https://raw.githubusercontent.com/example/samples/${commit}/ADO/twitter/details.md`,
    );
    expect(document.querySelector('script')).toBeNull();
    await user.keyboard('{Escape}');
    expect(screen.getByRole('checkbox', { name: 'tweets.csv' })).toBeChecked();
    await user.click(screen.getByRole('checkbox', { name: 'ADO' }));
    expect(screen.getByRole('checkbox', { name: 'gender.csv' })).toBeChecked();
    expect(screen.getByRole('checkbox', { name: 'SCL' })).not.toBeChecked();
    await user.click(screen.getByRole('checkbox', { name: 'ADO' }));
    expect(screen.getByText('0 files selected')).toBeVisible();
  });
  it('downloads a pinned selection and imports with an opaque handle', async () => {
    open();
    const user = await chooseTwitter();
    await user.click(screen.getByRole('checkbox', { name: 'gender.csv' }));
    await user.click(screen.getByRole('button', { name: 'Import selected' }));
    await waitFor(() =>
      expect(filesApi.prepareSamples).toHaveBeenCalledWith('http://native', {
        commit,
        file_paths: [gender],
      }),
    );
    await waitFor(() =>
      expect(filesApi.importSamples).toHaveBeenCalledWith(
        'http://native',
        { preparation: 'prepared', selected: undefined, cloud_upload_acknowledged: false },
        expect.any(Function),
      ),
    );
  });
  it('retains worksheet selection and discards a dismissed preparation', async () => {
    vi.mocked(filesApi.prepareSamples).mockResolvedValue({
      id: 'prepared',
      commit,
      plan: {
        ...plan,
        files: [{ path: 'book.xlsx', format: 'xlsx', sheets: ['First', 'Second'] }],
      },
      report,
    });
    open();
    const user = await chooseTwitter();
    await user.click(screen.getByRole('checkbox', { name: 'ADO' }));
    await user.click(screen.getByRole('button', { name: 'Import selected' }));
    await screen.findByRole('region', { name: 'Choose import contents' });
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    await waitFor(() =>
      expect(filesApi.discardSamples).toHaveBeenCalledWith('http://native', 'prepared'),
    );
    expect(filesApi.importSamples).not.toHaveBeenCalled();
  });
  it('requires PDF consent and discards downloads when it is declined', async () => {
    vi.mocked(filesApi.prepareSamples).mockResolvedValue({
      id: 'prepared',
      commit,
      plan: { ...plan, files: [{ path: 'paper.pdf', format: 'pdf', sheets: [] }] },
      report,
    });
    open();
    const user = await chooseTwitter();
    await user.click(screen.getByRole('checkbox', { name: 'ADO' }));
    await user.click(screen.getByRole('button', { name: 'Import selected' }));
    expect(await screen.findByRole('button', { name: 'Understand and continue' })).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(filesApi.importSamples).not.toHaveBeenCalled();
    expect(filesApi.discardSamples).toHaveBeenCalledWith('http://native', 'prepared');
  });
  it('retries only failed outputs, downloading again without duplicating successes', async () => {
    vi.mocked(filesApi.importSamples).mockResolvedValueOnce({
      table_names: ['tweets'],
      skipped: [],
      report: {
        items: [
          {
            source: tweets,
            sheet: null,
            outcome: 'imported',
            table_names: ['tweets'],
            error: null,
          },
          {
            source: gender,
            sheet: null,
            outcome: 'failed',
            table_names: [],
            error: { code: 'io_error', message: 'Failed' },
          },
        ],
      },
    });
    open();
    const user = await chooseTwitter();
    await user.click(screen.getByRole('checkbox', { name: 'ADO' }));
    await user.click(screen.getByRole('button', { name: 'Import selected' }));
    await user.click(await screen.findByRole('button', { name: 'Retry failed outputs' }));
    await waitFor(() =>
      expect(filesApi.prepareSamples).toHaveBeenLastCalledWith('http://native', {
        commit,
        file_paths: [gender],
      }),
    );
    await waitFor(() =>
      expect(filesApi.importSamples).toHaveBeenLastCalledWith(
        'http://native',
        {
          preparation: 'prepared',
          selected: [{ path: gender, sheet: null }],
          cloud_upload_acknowledged: false,
        },
        expect.any(Function),
      ),
    );
  });
  it('does not import into another project when the original view unmounts during download', async () => {
    const pending = Promise.withResolvers<Awaited<ReturnType<typeof filesApi.prepareSamples>>>();
    vi.mocked(filesApi.prepareSamples).mockReturnValue(pending.promise);
    const view = open();
    const user = await chooseTwitter();
    await user.click(screen.getByRole('checkbox', { name: 'ADO' }));
    await user.click(screen.getByRole('button', { name: 'Import selected' }));
    view.unmount();
    pending.resolve({ id: 'late', commit, plan, report });
    await waitFor(() =>
      expect(filesApi.discardSamples).toHaveBeenCalledWith('http://native', 'late'),
    );
    expect(filesApi.importSamples).not.toHaveBeenCalled();
  });
  it('retries a failed transfer that was absent from the original inspection', async () => {
    vi.mocked(filesApi.prepareSamples).mockResolvedValueOnce({
      id: 'first',
      commit,
      plan: { ...plan, files: [plan.files[0]] },
      report: {
        items: [
          {
            source: gender,
            sheet: null,
            outcome: 'failed',
            table_names: [],
            error: { code: 'sample_data_error', message: 'Transfer failed' },
          },
        ],
      },
    });
    vi.mocked(filesApi.importSamples).mockResolvedValueOnce({
      table_names: ['tweets'],
      skipped: [],
      report: {
        items: [
          {
            source: tweets,
            sheet: null,
            outcome: 'imported',
            table_names: ['tweets'],
            error: null,
          },
          {
            source: gender,
            sheet: null,
            outcome: 'failed',
            table_names: [],
            error: { code: 'sample_data_error', message: 'Transfer failed' },
          },
        ],
      },
    });
    open();
    const user = await chooseTwitter();
    await user.click(screen.getByRole('checkbox', { name: 'ADO' }));
    await user.click(screen.getByRole('button', { name: 'Import selected' }));
    await user.click(await screen.findByRole('button', { name: 'Retry failed outputs' }));
    await waitFor(() =>
      expect(filesApi.prepareSamples).toHaveBeenLastCalledWith('http://native', {
        commit,
        file_paths: [gender],
      }),
    );
    await waitFor(() =>
      expect(filesApi.importSamples).toHaveBeenLastCalledWith(
        'http://native',
        {
          preparation: 'prepared',
          selected: [{ path: gender, sheet: null }],
          cloud_upload_acknowledged: false,
        },
        expect.any(Function),
      ),
    );
  });
  it('passes session acknowledgement for PDFs and never offers ambiguous submissions as retries', async () => {
    vi.mocked(filesApi.prepareSamples).mockResolvedValue({
      id: 'prepared',
      commit,
      plan: { ...plan, files: [{ path: tweets, format: 'pdf', sheets: [] }] },
      report,
    });
    vi.mocked(filesApi.importSamples).mockResolvedValueOnce({
      table_names: [],
      skipped: [],
      report: {
        items: [
          {
            source: tweets,
            sheet: null,
            outcome: 'failed',
            table_names: [],
            error: { code: 'ocr_submission_unknown', message: 'Acceptance unknown' },
          },
        ],
      },
    });
    open();
    const user = await chooseTwitter();
    await user.click(screen.getByRole('checkbox', { name: 'ADO' }));
    await user.click(screen.getByRole('button', { name: 'Import selected' }));
    await user.click(await screen.findByRole('button', { name: 'Understand and continue' }));
    await waitFor(() =>
      expect(filesApi.importSamples).toHaveBeenCalledWith(
        'http://native',
        { preparation: 'prepared', selected: undefined, cloud_upload_acknowledged: true },
        expect.any(Function),
      ),
    );
    expect(screen.queryByRole('button', { name: 'Retry failed outputs' })).not.toBeInTheDocument();
  });
});
