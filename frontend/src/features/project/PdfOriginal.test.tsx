import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Field, Struct, Utf8, Int64, Float64, List } from 'apache-arrow';
import { beforeEach, expect, it, vi } from 'vite-plus/test';
import { PdfViewer } from './PdfOriginal';
import { PDF_LOCATION_EXTENSION, PDF_PAGE_EXTENSION } from './pdfSource';
import { RowDetailPanel } from '@/features/tools/common/components/RowDetailPanel';

const mocks = vi.hoisted(() => ({
  request: vi.fn(),
  getDocument: vi.fn(),
  getPage: vi.fn(),
  destroy: vi.fn(),
  cancel: vi.fn(),
}));
vi.mock('@/api/client', () => ({ request: mocks.request }));
vi.mock('pdfjs-dist', () => ({
  GlobalWorkerOptions: { workerSrc: '' },
  getDocument: mocks.getDocument,
}));
const source = {
  file_id: 'a'.repeat(64),
  page: 2,
  width: 200,
  height: 300,
  bbox: [10, 20, 100, 150],
  polygon: [
    [10, 20],
    [100, 20],
    [100, 150],
  ],
};
beforeEach(() => {
  vi.clearAllMocks();
  mocks.request.mockResolvedValue(new Response(new Uint8Array([37, 80, 68, 70])));
  mocks.getPage.mockImplementation(async () => ({
    getViewport: ({ scale }: { scale: number }) => ({ width: 200 * scale, height: 300 * scale }),
    render: () => ({ promise: Promise.resolve(), cancel: mocks.cancel }),
  }));
  mocks.getDocument.mockReturnValue({
    promise: Promise.resolve({ numPages: 3, getPage: mocks.getPage }),
    destroy: mocks.destroy,
  });
});
function setup() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <PdfViewer base="http://project" source={source} filename="original.pdf" />
    </QueryClientProvider>,
  );
}
it('loads the authenticated embedded original, highlights the physical page, follows rows and releases its PDF', async () => {
  const user = userEvent.setup();
  const view = setup();
  expect(await screen.findByLabelText('Extracted block highlight')).toBeInTheDocument();
  expect(mocks.request).toHaveBeenCalledWith(
    'http://project',
    '/api/project/sources/{source_id}/content',
    'get',
    expect.objectContaining({ path: { source_id: source.file_id } }),
  );
  expect(mocks.getPage).toHaveBeenCalledWith(2);
  await user.click(screen.getByRole('button', { name: 'Next page' }));
  await waitFor(() => expect(mocks.getPage).toHaveBeenLastCalledWith(3));
  expect(screen.queryByLabelText('Extracted block highlight')).not.toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Previous page' }));
  expect(await screen.findByLabelText('Extracted block highlight')).toBeInTheDocument();
  view.unmount();
  expect(mocks.destroy).toHaveBeenCalledOnce();
  expect(mocks.cancel).toHaveBeenCalled();
});
it('does not guess a highlight when the rendered crop and rotation have incompatible dimensions', async () => {
  mocks.getPage.mockImplementation(async () => ({
    getViewport: ({ scale }: { scale: number }) => ({ width: 300 * scale, height: 200 * scale }),
    render: () => ({ promise: Promise.resolve(), cancel: mocks.cancel }),
  }));
  setup();
  expect(await screen.findByRole('alert')).toHaveTextContent('without a highlight');
  expect(screen.queryByLabelText('Extracted block highlight')).not.toBeInTheDocument();
});

it('keeps the PDF toggle in the row header and the original after the extracted content', async () => {
  const user = userEvent.setup();
  const point = new List(new Field('item', new Float64()));
  const provenance = new Field(
    'original',
    new Struct([
      new Field('file_id', new Utf8()),
      new Field('page_id', new Utf8()),
      new Field('width', new Int64()),
      new Field('height', new Int64()),
      new Field('bbox', point),
      new Field('polygon', new List(new Field('item', point))),
    ]),
    true,
    new Map([
      ['ARROW:extension:name', PDF_LOCATION_EXTENSION],
      ['ARROW:extension:metadata', JSON.stringify({ pdf_pages: { 'original-page': 2 } })],
    ]),
  );
  const page = new Field(
    'sheet',
    new Int64(),
    false,
    new Map([
      ['ARROW:extension:name', PDF_PAGE_EXTENSION],
      ['ARROW:extension:metadata', JSON.stringify({ pdf_pages: { 'original-page': 2 } })],
    ]),
  );
  const { page: pageNumber, ...geometry } = source;
  const location = { ...geometry, page_id: 'original-page' };
  mocks.request.mockImplementation(async (_base: string, path: string) =>
    path.endsWith('/content')
      ? new Response(new Uint8Array([37, 80, 68, 70]))
      : Response.json({ filename: 'original.pdf' }),
  );
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <RowDetailPanel
        open
        onOpenChange={vi.fn()}
        payload={{
          record: { document: 'Extracted text', original: location, sheet: pageNumber },
          textColumn: 'document',
        }}
        pdfContext={{ base: 'http://project', fields: { original: provenance, sheet: page } }}
        navigation={{
          canPrevious: false,
          canNext: false,
          pendingDirection: null,
          error: null,
          onPrevious: vi.fn(),
          onNext: vi.fn(),
        }}
      />
    </QueryClientProvider>,
  );
  const show = await screen.findByRole('button', {
    name: 'Show original PDF for original: original.pdf',
  });
  const scroll = screen.getByTestId('row-detail-scroll');
  expect(scroll).not.toContainElement(show);
  expect(show.parentElement?.parentElement).toContainElement(
    screen.getByRole('heading', { name: 'Row Details' }),
  );
  expect(screen.queryByLabelText('Original PDF page')).not.toBeInTheDocument();

  await user.click(show);
  expect(await screen.findByLabelText('Extracted block highlight')).toBeInTheDocument();
  expect(
    scroll.compareDocumentPosition(screen.getByLabelText('Original PDF page')) &
      Node.DOCUMENT_POSITION_FOLLOWING,
  ).toBeTruthy();
  expect(scroll).not.toContainElement(screen.getByTestId('row-detail-navigation'));
  await user.click(
    screen.getByRole('button', { name: 'Hide original PDF for original: original.pdf' }),
  );
  expect(screen.queryByLabelText('Original PDF page')).not.toBeInTheDocument();
  expect(screen.getByText('Extracted text')).toBeInTheDocument();
  expect(mocks.destroy).toHaveBeenCalledOnce();
});
