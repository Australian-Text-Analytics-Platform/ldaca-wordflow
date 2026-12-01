import { useState, useEffect } from 'react';
import { DOC_ZOOM_MIN, DOC_ZOOM_MAX, DOC_ZOOM_STEP } from '@/config/layout';

interface UseZoomOptions {
  /** Whether to listen for Ctrl/Cmd +/-/0 keyboard shortcuts. */
  keyboardShortcuts?: boolean;
  /** Initial zoom level (default 1 = 100%). */
  initial?: number;
  min?: number;
  max?: number;
  step?: number;
}

const adjust = (zoom: number, delta: number, min: number, max: number) =>
  Math.min(max, Math.max(min, Number((zoom + delta).toFixed(2))));

/** Generic zoom controls with optional keyboard shortcut listeners. */
export const useZoom = ({
  keyboardShortcuts = false,
  initial = 1,
  min = DOC_ZOOM_MIN,
  max = DOC_ZOOM_MAX,
  step = DOC_ZOOM_STEP,
}: UseZoomOptions = {}) => {
  const [zoom, setZoom] = useState(initial);

  const zoomIn = () => {
    setZoom((z) => adjust(z, step, min, max));
  };
  const zoomOut = () => {
    setZoom((z) => adjust(z, -step, min, max));
  };
  const zoomReset = () => {
    setZoom(initial);
  };

  useEffect(() => {
    if (!keyboardShortcuts) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.altKey || e.isComposing) return;
      if (e.key === '+' || e.key === '=') {
        setZoom((z) => adjust(z, step, min, max));
      } else if (e.key === '-' || e.key === '_') {
        setZoom((z) => adjust(z, -step, min, max));
      } else if (e.key === '0') {
        setZoom(initial);
      } else {
        return;
      }
      e.preventDefault();
      // Tauri's window-level zoom handler listens in the bubble phase.
      e.stopPropagation();
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
    };
  }, [initial, keyboardShortcuts, max, min, step]);

  return { zoom, zoomIn, zoomOut, zoomReset, canZoomIn: zoom < max, canZoomOut: zoom > min };
};
