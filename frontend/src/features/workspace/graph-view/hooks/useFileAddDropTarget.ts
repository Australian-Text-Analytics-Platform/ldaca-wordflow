import { type DragEvent, useEffect, useState } from 'react';

import { isFileAddDrag, readFileAddDrag, useFileAddDragStore } from '@/stores/fileAddDragStore';

/**
 * Makes the Project Graph a drop target for rows dragged from the Data
 * Loader's file tree (`fileAddDragStore`). A drop hands the row or the
 * selection to the Data Loader, which opens its Add window (or holds it until
 * a Project opens); where it lands on the canvas does not matter, since the
 * layout places new Data Blocks. Other drags, including files from the
 * computer, are left alone.
 */
export function useFileAddDropTarget() {
  const ready = useFileAddDragStore((state) => state.ready);
  const holdPending = useFileAddDragStore((state) => state.holdPending);
  const [active, setActive] = useState(false);

  // A drag cancelled over the graph may not send dragleave everywhere.
  useEffect(() => {
    if (!active) return;
    const reset = () => {
      setActive(false);
    };
    document.addEventListener('dragend', reset);
    document.addEventListener('drop', reset);
    return () => {
      document.removeEventListener('dragend', reset);
      document.removeEventListener('drop', reset);
    };
  }, [active]);

  const accepts = (event: DragEvent<HTMLElement>) => ready && isFileAddDrag(event.dataTransfer);

  const onDragOver = (event: DragEvent<HTMLElement>) => {
    if (!accepts(event)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'copy';
    setActive(true);
  };

  const onDragLeave = (event: DragEvent<HTMLElement>) => {
    const next = event.relatedTarget;
    if (next instanceof Node && event.currentTarget.contains(next)) return;
    setActive(false);
  };

  const onDrop = (event: DragEvent<HTMLElement>) => {
    if (!accepts(event)) return;
    event.preventDefault();
    setActive(false);
    const request = readFileAddDrag(event.dataTransfer);
    if (request) holdPending(request);
  };

  return {
    active,
    handlers: { onDragEnter: onDragOver, onDragOver, onDragLeave, onDrop },
  };
}
