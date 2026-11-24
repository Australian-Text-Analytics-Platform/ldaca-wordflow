import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useQueries } from '@tanstack/react-query';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import pdfWorker from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { request } from '@/api/client';
import { Button } from '@/components/ui/button';
import { OperationError } from './OperationError';
import { pdfSources, type PdfSource } from './pdfSource';
import type { ArrowField } from '@/lib/arrow/decodeArrowTable';

export function PdfOriginal({
  base,
  fields,
  record,
  header,
  children,
  onExpandedChange,
}: {
  base?: string;
  fields?: Record<string, ArrowField>;
  record: Record<string, unknown>;
  header: ReactNode;
  children: ReactNode;
  onExpandedChange: (expanded: boolean) => void;
}) {
  const sources = fields ? pdfSources(fields, record) : [];
  if (base === undefined || sources.length === 0)
    return (
      <>
        {header}
        {children}
      </>
    );
  return (
    <PdfSources base={base} sources={sources} header={header} onExpandedChange={onExpandedChange}>
      {children}
    </PdfSources>
  );
}
function PdfSources({
  base,
  sources,
  header,
  children,
  onExpandedChange,
}: {
  base: string;
  sources: ReturnType<typeof pdfSources>;
  header: ReactNode;
  children: ReactNode;
  onExpandedChange: (expanded: boolean) => void;
}) {
  const [selected, setSelected] = useState<string | null>(null);
  const metadata = useQueries({
    queries: sources.map(({ source }) => ({
      queryKey: ['native', base, 'pdf-source', source.file_id],
      queryFn: async ({ signal }: { signal: AbortSignal }) =>
        (
          await request(base, '/api/project/sources/{source_id}', 'get', {
            path: { source_id: source.file_id },
            signal,
          })
        ).json(),
      meta: { reportError: false },
      gcTime: 0,
      retry: false,
    })),
  });
  const available = sources.flatMap((item, index) =>
    metadata[index]?.data ? [{ ...item, filename: metadata[index]!.data!.filename }] : [],
  );
  const active = available.find((item) => item.field === selected);
  return (
    <>
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-3 pr-8">
        {header}
        {available.length > 0 && (
          <div className="ml-auto flex flex-wrap justify-end gap-2">
            {available.map(({ field, filename }) => (
              <Button
                key={field}
                variant="outline"
                aria-label={`${selected === field ? 'Hide' : 'Show'} original PDF for ${field}: ${filename}`}
                onClick={() => {
                  const next = selected === field ? null : field;
                  setSelected(next);
                  onExpandedChange(next !== null);
                }}
              >
                {selected === field ? 'Hide original PDF' : 'Show original PDF'}
              </Button>
            ))}
          </div>
        )}
      </div>
      <div
        className={
          active
            ? 'grid min-h-0 min-w-0 grid-rows-2 gap-6 @3xl/row-detail:grid-cols-2 @3xl/row-detail:grid-rows-1'
            : 'grid min-h-0 min-w-0'
        }
      >
        {children}
        {active && (
          <PdfViewer
            key={active.source.file_id}
            base={base}
            source={active.source}
            filename={active.filename}
          />
        )}
      </div>
    </>
  );
}

export function PdfViewer({
  base,
  source,
  filename,
}: {
  base: string;
  source: PdfSource;
  filename: string;
}) {
  const container = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [document, setDocument] = useState<PDFDocumentProxy | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [width, setWidth] = useState(600);
  const [zoom, setZoom] = useState(1);
  const selection = JSON.stringify(source);
  const [override, setOverride] = useState<{ selection: string; page: number } | null>(null);
  const pageNumber = override?.selection === selection ? override.page : source.page;
  const [aspect, setAspect] = useState<number | null>(null);
  const [rendering, setRendering] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    let disposed = false;
    let loading: ReturnType<(typeof import('pdfjs-dist'))['getDocument']> | undefined;
    void (async () => {
      try {
        const pdfjs = await import('pdfjs-dist');
        pdfjs.GlobalWorkerOptions.workerSrc = pdfWorker;
        const response = await request(base, '/api/project/sources/{source_id}/content', 'get', {
          path: { source_id: source.file_id },
          signal: controller.signal,
        });
        const data = new Uint8Array(await response.arrayBuffer());
        if (disposed) return;
        const assets = new URL('pdfjs/', window.document.baseURI).href;
        loading = pdfjs.getDocument({
          data,
          useSystemFonts: true,
          cMapUrl: assets + 'cmaps/',
          cMapPacked: true,
          standardFontDataUrl: assets + 'standard_fonts/',
          wasmUrl: assets + 'wasm/',
        });
        const pdf = await loading.promise;
        if (!disposed) setDocument(pdf);
      } catch (failure) {
        if (!disposed) setError(failure);
      }
    })();
    return () => {
      disposed = true;
      controller.abort();
      void loading?.destroy();
    };
  }, [base, source.file_id]);
  useEffect(() => {
    const target = container.current;
    if (!target) return;
    const observer = new ResizeObserver((entries) => {
      const next = entries[0]?.contentRect.width;
      if (next) setWidth(next);
    });
    observer.observe(target);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    const target = canvas.current;
    if (!document || !target) return;
    let disposed = false;
    let task: ReturnType<Awaited<ReturnType<PDFDocumentProxy['getPage']>>['render']> | undefined;
    setRendering(true);
    setError(null);
    void (async () => {
      try {
        const page = await document.getPage(pageNumber);
        if (disposed) return;
        // Paddle uses top-left raster coordinates. PDF.js applies CropBox and
        // intrinsic rotation to this same displayed frame before we scale it.
        const initial = page.getViewport({ scale: 1 });
        setAspect(initial.width / initial.height);
        const viewport = page.getViewport({ scale: (Math.max(width, 1) / initial.width) * zoom });
        const ratio = window.devicePixelRatio || 1;
        target.width = Math.ceil(viewport.width * ratio);
        target.height = Math.ceil(viewport.height * ratio);
        target.style.width = `${viewport.width}px`;
        target.style.height = `${viewport.height}px`;
        task = page.render({
          canvas: target,
          viewport,
          transform: ratio === 1 ? undefined : [ratio, 0, 0, ratio, 0, 0],
        });
        await task.promise;
      } catch (failure) {
        if (!disposed) setError(failure);
      } finally {
        if (!disposed) setRendering(false);
      }
    })();
    return () => {
      disposed = true;
      task?.cancel();
    };
  }, [document, pageNumber, width, zoom]);
  const compatible =
    aspect !== null &&
    Math.abs(aspect - source.width / source.height) / (source.width / source.height) <= 0.01;
  const highlight = pageNumber === source.page && compatible && !rendering;
  return (
    <div className="min-h-0 min-w-0 space-y-2 overflow-y-auto pr-1" ref={container}>
      <div className="flex flex-wrap items-center gap-2 text-body-secondary">
        <span className="min-w-0 break-all font-medium">{filename}</span>
        <Button
          variant="outline"
          disabled={pageNumber <= 1}
          onClick={() => setOverride({ selection, page: pageNumber - 1 })}
        >
          Previous page
        </Button>
        <span>
          Page {pageNumber}
          {document ? ` of ${document.numPages}` : ''}
        </span>
        <Button
          variant="outline"
          disabled={!document || pageNumber >= document.numPages}
          onClick={() => setOverride({ selection, page: pageNumber + 1 })}
        >
          Next page
        </Button>
        <Button variant="outline" onClick={() => setZoom(1)}>
          Fit to width
        </Button>
        <Button
          variant="outline"
          aria-label="Zoom out"
          disabled={zoom <= 0.5}
          onClick={() => setZoom(Math.max(0.5, zoom - 0.25))}
        >
          −
        </Button>
        <Button
          variant="outline"
          aria-label="Zoom in"
          disabled={zoom >= 3}
          onClick={() => setZoom(Math.min(3, zoom + 0.25))}
        >
          +
        </Button>
      </div>
      {error != null && <OperationError title="Could not display original PDF" error={error} />}
      {(!document || rendering) && <p role="status">Rendering PDF…</p>}
      {aspect !== null && pageNumber === source.page && !compatible && (
        <p role="alert">
          The OCR geometry does not match this page. The source is shown without a highlight.
        </p>
      )}
      <div className="max-h-[60vh] overflow-auto border">
        <div className="relative w-fit">
          <canvas ref={canvas} aria-label="Original PDF page" />
          {highlight && (
            <svg
              className="pointer-events-none absolute inset-0 size-full"
              viewBox={`0 0 ${source.width} ${source.height}`}
              preserveAspectRatio="none"
              aria-label="Extracted block highlight"
            >
              {source.polygon && source.polygon.length >= 3 ? (
                <polygon
                  points={source.polygon.map((point) => point.join(',')).join(' ')}
                  fill="color-mix(in srgb, var(--vscode-inputValidation-warningBorder) 25%, transparent)"
                  stroke="var(--vscode-inputValidation-warningBorder)"
                  strokeWidth="2"
                  vectorEffect="non-scaling-stroke"
                />
              ) : (
                <rect
                  x={source.bbox[0]}
                  y={source.bbox[1]}
                  width={source.bbox[2]! - source.bbox[0]!}
                  height={source.bbox[3]! - source.bbox[1]!}
                  fill="color-mix(in srgb, var(--vscode-inputValidation-warningBorder) 25%, transparent)"
                  stroke="var(--vscode-inputValidation-warningBorder)"
                  strokeWidth="2"
                  vectorEffect="non-scaling-stroke"
                />
              )}
            </svg>
          )}
        </div>
      </div>
    </div>
  );
}
