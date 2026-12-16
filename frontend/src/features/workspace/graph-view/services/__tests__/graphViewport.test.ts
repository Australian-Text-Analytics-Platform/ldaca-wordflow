import { describe, expect, it } from 'vitest';

import { buildGraphLayouts, COMPACT_NODE_ZOOM_THRESHOLD } from '../graphLayout';
import { anchoredGraphViewport, FIT_MIN_ZOOM, fitGraphViewport } from '../graphViewport';

/** A chain of `length` Data Blocks, the shape that made Fit view unreadable. */
const chain = (length: number) => {
  const nodes = Array.from({ length }, (_, index) => ({
    id: `n${String(index)}`,
    name: `Data Block ${String(index)}`,
  }));
  const edges = nodes.slice(1).map((node, index) => ({
    source: nodes[index].id,
    target: node.id,
  }));
  return buildGraphLayouts(nodes, edges);
};

/**
 * One root whose branches fan out to the right, each ending in `leaves` Data
 * Blocks: the later columns are far taller than the first, so the root sits
 * halfway down and the top-left corner of the graph is empty (issue 575).
 */
const fan = (branches: number, leaves: number) => {
  const nodes = [{ id: 'root', name: 'Survey responses' }];
  const edges: { source: string; target: string }[] = [];
  for (let branch = 0; branch < branches; branch += 1) {
    const branchId = `b${String(branch)}`;
    nodes.push({ id: branchId, name: `Branch ${String(branch)}` });
    edges.push({ source: 'root', target: branchId });
    for (let leaf = 0; leaf < leaves; leaf += 1) {
      const leafId = `${branchId}-l${String(leaf)}`;
      nodes.push({ id: leafId, name: `Branch ${String(branch)} filtered ${String(leaf)}` });
      edges.push({ source: branchId, target: leafId });
    }
  }
  return buildGraphLayouts(nodes, edges);
};

/** Many unrelated Data Blocks: a first column taller than any pane. */
const roots = (count: number) =>
  buildGraphLayouts(
    Array.from({ length: count }, (_, index) => ({
      id: `r${String(index)}`,
      name: `Imported file ${String(index)}`,
    })),
    [],
  );

/** Where a Data Block of the fitted layout lands on screen. */
const onScreen = (
  layouts: ReturnType<typeof buildGraphLayouts>,
  fit: NonNullable<ReturnType<typeof fitGraphViewport>>,
  id: string,
) => {
  const layout = fit.compact ? layouts.compact : layouts.full;
  const position = layout.positions.get(id);
  const size = layout.sizes.get(id);
  if (!position || !size) throw new Error(id);
  const left = position.x * fit.viewport.zoom + fit.viewport.x;
  const top = position.y * fit.viewport.zoom + fit.viewport.y;
  return {
    left,
    top,
    right: left + size.width * fit.viewport.zoom,
    bottom: top + size.height * fit.viewport.zoom,
  };
};

describe('buildGraphLayouts (issue 345)', () => {
  it('gives every Data Block its own position in both layouts', () => {
    const layouts = chain(5);
    for (const layout of [layouts.full, layouts.compact]) {
      const xs = new Set([...layout.positions.values()].map((position) => position.x));
      expect(xs.size).toBe(5);
    }
  });

  it('packs the compact layout tighter than the full one', () => {
    const layouts = chain(5);
    const span = (layout: typeof layouts.full) => {
      const xs = [...layout.positions.values()].map((position) => position.x);
      return Math.max(...xs) - Math.min(...xs);
    };
    expect(span(layouts.compact)).toBeLessThan(span(layouts.full) / 1.5);
  });
});

describe('fitGraphViewport (issue 345)', () => {
  it('fits a small graph with full cards', () => {
    const fit = fitGraphViewport(chain(2), { width: 1200, height: 600 });
    expect(fit?.compact).toBe(false);
    expect(fit?.viewport.zoom).toBeGreaterThanOrEqual(COMPACT_NODE_ZOOM_THRESHOLD);
  });

  it('never zooms out past the readable minimum and starts at the first Data Block', () => {
    const layouts = chain(20);
    const fit = fitGraphViewport(layouts, { width: 380, height: 380 });
    expect(fit?.compact).toBe(true);
    expect(fit?.viewport.zoom).toBe(FIT_MIN_ZOOM);
    const first = layouts.compact.positions.get('n0');
    if (!fit || !first) throw new Error('expected a fit and a first block');
    // The first Data Block is on screen, to the right of the control rail.
    const screenX = first.x * fit.viewport.zoom + fit.viewport.x;
    expect(screenX).toBeGreaterThan(56);
    expect(screenX).toBeLessThan(380 / 2);
  });

  it('uses the compact layout below the full-card zoom when it fits', () => {
    const fit = fitGraphViewport(chain(6), { width: 900, height: 500 });
    expect(fit?.compact).toBe(true);
    expect(fit?.viewport.zoom).toBeGreaterThan(FIT_MIN_ZOOM);
    expect(fit?.viewport.zoom).toBeLessThan(COMPACT_NODE_ZOOM_THRESHOLD);
  });

  it('shows the first Data Block of a graph too large for the pane (issue 575)', () => {
    const layouts = fan(8, 5);
    const pane = { width: 760, height: 290 };
    const fit = fitGraphViewport(layouts, pane);
    if (!fit) throw new Error('expected a fit');
    expect(fit.viewport.zoom).toBe(FIT_MIN_ZOOM);
    // The root sits halfway down a graph far taller than the pane.
    const layout = layouts.compact;
    const tops = [...layout.positions.values()].map((position) => position.y);
    const rootTop = layout.positions.get('root')?.y ?? 0;
    expect((rootTop - Math.min(...tops)) * fit.viewport.zoom).toBeGreaterThan(pane.height);
    // It is whole on screen, right of the control rail and centred top to bottom.
    const root = onScreen(layouts, fit, 'root');
    expect(root.left).toBeGreaterThan(56);
    expect(root.right).toBeLessThan(pane.width);
    expect(root.top).toBeGreaterThan(0);
    expect(root.bottom).toBeLessThan(pane.height);
    expect((root.top + root.bottom) / 2).toBeCloseTo(pane.height / 2);
  });

  it('starts at the first Data Block when the first column is too tall itself', () => {
    const layouts = roots(40);
    const pane = { width: 760, height: 290 };
    const fit = fitGraphViewport(layouts, pane);
    if (!fit) throw new Error('expected a fit');
    // The layout chooses the order, so take whichever block it put on top.
    const blocks = [...layouts.compact.positions.keys()].map((id) => onScreen(layouts, fit, id));
    const first = blocks.reduce((top, block) => (block.top < top.top ? block : top));
    expect(first.top).toBeCloseTo(24);
    expect(first.left).toBeGreaterThan(56);
    expect(first.right).toBeLessThan(pane.width);
  });

  it('does not run past the top of a graph whose first column is near the top', () => {
    // One long branch below a root: the root is near the top of the graph.
    const nodes = [
      { id: 'root', name: 'Root' },
      { id: 'mid', name: 'Middle' },
      ...Array.from({ length: 30 }, (_, index) => ({
        id: `l${String(index)}`,
        name: `Leaf ${String(index)}`,
      })),
    ];
    const edges = [
      { source: 'root', target: 'mid' },
      ...Array.from({ length: 30 }, (_, index) => ({ source: 'mid', target: `l${String(index)}` })),
    ];
    const layouts = buildGraphLayouts(nodes, edges);
    const pane = { width: 760, height: 290 };
    const fit = fitGraphViewport(layouts, pane);
    if (!fit) throw new Error('expected a fit');
    const layout = fit.compact ? layouts.compact : layouts.full;
    const ids = [...layout.positions.keys()];
    const graphTop = Math.min(...ids.map((id) => onScreen(layouts, fit, id).top));
    const graphBottom = Math.max(...ids.map((id) => onScreen(layouts, fit, id).bottom));
    expect(graphTop).toBeLessThanOrEqual(24 + 1e-6);
    expect(graphBottom).toBeGreaterThanOrEqual(pane.height - 24 - 1e-6);
    const root = onScreen(layouts, fit, 'root');
    expect(root.top).toBeGreaterThanOrEqual(0);
    expect(root.bottom).toBeLessThanOrEqual(pane.height);
  });

  it('returns nothing before the pane has a size', () => {
    expect(fitGraphViewport(chain(3), { width: 0, height: 0 })).toBeNull();
  });
});

describe('anchoredGraphViewport (issue 345)', () => {
  it('keeps the Data Block nearest the centre in place when the layout switches', () => {
    const layouts = chain(6);
    const pane = { width: 800, height: 600 };
    const viewport = { x: 100, y: 50, zoom: 0.5 };
    const next = anchoredGraphViewport(viewport, pane, layouts.full, layouts.compact);
    const screen = (layout: typeof layouts.full, id: string, at: typeof viewport) => {
      const position = layout.positions.get(id);
      const size = layout.sizes.get(id);
      if (!position || !size) throw new Error(id);
      return {
        x: (position.x + size.width / 2) * at.zoom + at.x,
        y: (position.y + size.height / 2) * at.zoom + at.y,
      };
    };
    const ids = [...layouts.full.positions.keys()];
    const nearest = ids.reduce((best, id) => {
      const a = screen(layouts.full, id, viewport);
      const b = screen(layouts.full, best, viewport);
      return Math.hypot(a.x - 400, a.y - 300) < Math.hypot(b.x - 400, b.y - 300) ? id : best;
    });
    const before = screen(layouts.full, nearest, viewport);
    const after = screen(layouts.compact, nearest, next);
    expect(after.x).toBeCloseTo(before.x);
    expect(after.y).toBeCloseTo(before.y);
    expect(next.zoom).toBe(viewport.zoom);
  });
});
