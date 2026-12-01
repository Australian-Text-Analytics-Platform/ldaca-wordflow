import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog';
import { useZoom } from '@/hooks/useZoom';

export interface DocImage {
  src: string;
  alt: string;
  opener: HTMLButtonElement;
}

export function DocImageViewer({ image, onClose }: { image: DocImage; onClose: () => void }) {
  const [viewport, setViewport] = useState<HTMLDivElement | null>(null);
  const [area, setArea] = useState({ width: 0, height: 0 });
  const [natural, setNatural] = useState({ width: 0, height: 0 });
  const { zoom, zoomIn, zoomOut, zoomReset, canZoomIn, canZoomOut } = useZoom({
    keyboardShortcuts: true,
    min: 1,
    max: 4,
    step: 0.25,
  });

  useEffect(() => {
    if (!viewport) return;
    const measure = () => setArea({ width: viewport.clientWidth, height: viewport.clientHeight });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(viewport);
    return () => observer.disconnect();
  }, [viewport]);

  const width =
    natural.width && natural.height && area.width && area.height
      ? natural.width * Math.min(1, area.width / natural.width, area.height / natural.height) * zoom
      : undefined;

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent
        className="grid h-[92dvh] w-[96vw] max-w-none grid-rows-[auto_auto_minmax(0,1fr)]"
        aria-describedby={undefined}
        onCloseAutoFocus={(event) => {
          if (image.opener.isConnected) {
            event.preventDefault();
            image.opener.focus();
          }
        }}
      >
        <DialogTitle className="break-words pr-8">{image.alt}</DialogTitle>
        <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Image zoom">
          <Button type="button" size="sm" variant="outline" onClick={zoomReset}>
            Fit
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            aria-label="Zoom image out"
            disabled={!canZoomOut}
            onClick={zoomOut}
          >
            −
          </Button>
          <output aria-label="Image magnification">{Math.round(zoom * 100)}%</output>
          <Button
            type="button"
            size="sm"
            variant="outline"
            aria-label="Zoom image in"
            disabled={!canZoomIn}
            onClick={zoomIn}
          >
            +
          </Button>
        </div>
        <div
          ref={setViewport}
          className="min-h-0 min-w-0 overflow-auto"
          role="region"
          aria-label="Image viewing area"
          tabIndex={0}
        >
          <div className="flex min-h-full min-w-full w-max items-center justify-center">
            <img
              className="block h-auto max-w-none"
              src={image.src}
              alt={image.alt}
              style={{ width }}
              onLoad={({ currentTarget }) =>
                setNatural({
                  width: currentTarget.naturalWidth,
                  height: currentTarget.naturalHeight,
                })
              }
            />
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
