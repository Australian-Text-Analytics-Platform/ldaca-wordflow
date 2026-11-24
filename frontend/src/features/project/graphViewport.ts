import type { ReactFlowInstance } from '@xyflow/react';
import { useGraphState, type GraphMode } from './graphState';

/** Keep the current graph-space center when the canvas gains or loses screen space. */
export function resizeGraphViewport(mode: GraphMode, host: HTMLElement, flow: ReactFlowInstance) {
  const { width, height } = host.getBoundingClientRect();
  if (width <= 0 || height <= 0) return;
  const canvas = useGraphState.getState()[mode];
  const previous = canvas.viewportSize;
  if (previous?.width === width && previous.height === height) return;
  const live = flow.getViewport();
  const viewport = previous
    ? {
        ...live,
        x: live.x + (width - previous.width) / 2,
        y: live.y + (height - previous.height) / 2,
      }
    : undefined;
  useGraphState.setState((state) => ({
    [mode]: { ...state[mode], viewportSize: { width, height }, ...(viewport ? { viewport } : {}) },
  }));
  // Layout supplies the animation frames. A second camera tween would lag behind it.
  if (viewport) void flow.setViewport(viewport, { duration: 0 });
}
