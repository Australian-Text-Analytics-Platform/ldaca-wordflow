import type { ReactFlowInstance, Viewport } from '@xyflow/react';
import { beforeEach, expect, it, vi } from 'vite-plus/test';
import { useGraphState } from './graphState';
import { resizeGraphViewport } from './graphViewport';

beforeEach(() =>
  useGraphState.setState({ logical: { nodes: new Map() }, dependencies: { nodes: new Map() } }),
);
function canvas(width: number, height: number, viewport: Viewport) {
  const host = document.createElement('div');
  const bounds = vi
    .spyOn(host, 'getBoundingClientRect')
    .mockReturnValue(new DOMRect(0, 0, width, height));
  let live = viewport;
  const setViewport = vi.fn((next: Viewport) => {
    live = next;
    return Promise.resolve(true);
  });
  const flow = { getViewport: () => live, setViewport } as unknown as ReactFlowInstance;
  return { host, bounds, flow, setViewport };
}
it('records first dimensions without fabricating a saved viewport or moving initial fit', () => {
  const c = canvas(400, 800, { x: 0, y: 0, zoom: 1 });
  resizeGraphViewport('logical', c.host, c.flow);
  expect(useGraphState.getState().logical).toMatchObject({
    viewportSize: { width: 400, height: 800 },
  });
  expect(useGraphState.getState().logical.viewport).toBeUndefined();
  expect(c.setViewport).not.toHaveBeenCalled();
});
it('preserves the live center and zoom rather than replaying a stale saved camera', () => {
  useGraphState.setState({
    logical: {
      nodes: new Map(),
      viewport: { x: 0, y: 0, zoom: 1 },
      viewportSize: { width: 400, height: 800 },
    },
  });
  const c = canvas(600, 400, { x: -100, y: 40, zoom: 2 });
  resizeGraphViewport('logical', c.host, c.flow);
  expect(c.setViewport).toHaveBeenCalledExactlyOnceWith(
    { x: 0, y: -160, zoom: 2 },
    { duration: 0 },
  );
  expect(useGraphState.getState().logical.viewport).toEqual({ x: 0, y: -160, zoom: 2 });
  c.bounds.mockReturnValue(new DOMRect(0, 0, 400, 800));
  resizeGraphViewport('logical', c.host, c.flow);
  expect(c.flow.getViewport()).toEqual({ x: -100, y: 40, zoom: 2 });
});
it('ignores zero-sized and unchanged canvases without changing another mode', () => {
  const saved = {
    nodes: new Map(),
    viewport: { x: 10, y: 20, zoom: 0.5 },
    viewportSize: { width: 400, height: 800 },
  };
  useGraphState.setState({ logical: saved, dependencies: saved });
  const c = canvas(0, 0, saved.viewport);
  resizeGraphViewport('logical', c.host, c.flow);
  expect(useGraphState.getState().logical).toBe(saved);
  c.bounds.mockReturnValue(new DOMRect(0, 0, 400, 800));
  resizeGraphViewport('logical', c.host, c.flow);
  expect(c.setViewport).not.toHaveBeenCalled();
  c.bounds.mockReturnValue(new DOMRect(0, 0, 500, 300));
  resizeGraphViewport('dependencies', c.host, c.flow);
  expect(useGraphState.getState().logical).toBe(saved);
  expect(useGraphState.getState().dependencies.viewport).toEqual({ x: 60, y: -230, zoom: 0.5 });
});

it('keeps the latest pan and zoom throughout successive animation frames', () => {
  useGraphState.setState({
    logical: {
      nodes: new Map(),
      viewport: { x: 10, y: 20, zoom: 1 },
      viewportSize: { width: 400, height: 800 },
    },
  });
  const c = canvas(400, 800, { x: -30, y: 70, zoom: 2 });
  const center = { x: (400 / 2 + 30) / 2, y: (800 / 2 - 70) / 2 };
  for (let frame = 1; frame <= 20; frame++) {
    const width = 400 + frame * 5,
      height = 800 - frame * 15;
    c.bounds.mockReturnValue(new DOMRect(0, 0, width, height));
    resizeGraphViewport('logical', c.host, c.flow);
    const live = c.flow.getViewport();
    expect((width / 2 - live.x) / live.zoom).toBeCloseTo(center.x, 10);
    expect((height / 2 - live.y) / live.zoom).toBeCloseTo(center.y, 10);
  }
});

it('compensates after initial measurement even before React Flow saves its first move', () => {
  const c = canvas(400, 800, { x: -20, y: 30, zoom: 1.5 });
  resizeGraphViewport('dependencies', c.host, c.flow);
  c.bounds.mockReturnValue(new DOMRect(0, 0, 400, 400));
  resizeGraphViewport('dependencies', c.host, c.flow);
  expect(c.flow.getViewport()).toEqual({ x: -20, y: -170, zoom: 1.5 });
});
