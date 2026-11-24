import { browser, expect } from '@wdio/globals';

export interface GraphCamera {
  width: number; height: number; left: number; top: number; bottom: number;
  x: number; y: number; zoom: number; nodes: Record<string, string>;
}
export async function graphCamera(): Promise<GraphCamera> {
  return browser.execute(() => {
    const host = document.querySelector('[aria-label="Data Block graph"] .react-flow')!;
    const viewport = host.querySelector('.react-flow__viewport')!;
    const bounds = host.getBoundingClientRect();
    const matrix = new DOMMatrix(getComputedStyle(viewport).transform);
    return { width: bounds.width, height: bounds.height, left: bounds.left, top: bounds.top, bottom: bounds.bottom,
      x: (bounds.width / 2 - matrix.e) / matrix.a, y: (bounds.height / 2 - matrix.f) / matrix.a, zoom: matrix.a,
      nodes: Object.fromEntries([...host.querySelectorAll<HTMLElement>('.react-flow__node')].map(node => [node.dataset.id!, node.style.transform])) };
  }) as Promise<GraphCamera>;
}
export async function settledGraphCamera() {
  let previous: GraphCamera | undefined;
  let current: GraphCamera | undefined;
  await browser.waitUntil(async () => {
    if (await browser.execute(() => document.querySelector('[data-testid="project-data-pane"]')?.getAttribute('data-transitioning') === 'true')) return false;
    current = await graphCamera();
    const stable = previous && Math.abs(previous.width - current.width) < 0.05 && Math.abs(previous.height - current.height) < 0.05 &&
      Math.abs(previous.x - current.x) < 0.05 && Math.abs(previous.y - current.y) < 0.05;
    previous = current;
    return !!stable;
  }, { interval: 50, timeoutMsg: 'Graph size and camera did not settle' });
  return current!;
}
export function expectSameGraphCenter(before: GraphCamera, after: GraphCamera) {
  expect(Math.abs((after.x - before.x) * before.zoom)).toBeLessThanOrEqual(2);
  expect(Math.abs((after.y - before.y) * before.zoom)).toBeLessThanOrEqual(2);
  expect(after.zoom).toBeCloseTo(before.zoom, 8);
  expect(after.nodes).toEqual(before.nodes);
}
