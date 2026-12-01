import { $, browser, expect } from '@wdio/globals';
import { Key } from 'webdriverio';
import * as projectApi from '@/features/project/api';
import * as analysesApi from '@/features/tools/common/analysisApi';
import * as plotsApi from '@/features/tools/plots/api';
import { prepareResearchVisit } from './researchData';

export async function trendsRangeScenario(base: string, native = false, verifyToolbar?: () => Promise<void>) {
  if (!native) await browser.url('/');
  await projectApi.executeSql(base, [
    { sql: 'CREATE TABLE data.range_fixture AS SELECT x, x + 1 AS y FROM range(6) t(x)' },
    { sql: "INSERT INTO wordflow.nodes(table_name) VALUES ('range_fixture')" },
  ], { all: true });
  const tab = await analysesApi.createTab(base, 'trends');
  await plotsApi.runPlot(base, tab.id, 'trends', {
    source: { schema: 'data', name: 'range_fixture' }, axis: 'x', groups: [], measure: 'mean', value: 'y',
    interval: { type: 'numeric', width: '1', origin: null }, timezone: 'UTC',
  });
  await browser.refresh();
  await prepareResearchVisit();
  await $('button[aria-label="Plots"]').click();
  const chart = $('[data-testid="plot-chart"]');
  await chart.$('canvas').waitForExist();
  await verifyToolbar?.();
  await $('button=Select range').click();
  const geometry = async () => {
    await chart.execute(element => element.scrollIntoView({ block: 'center' }));
    return await chart.execute(element => {
      const canvas = element.querySelector('canvas')!;
      const { width, height } = canvas;
      const pixels = canvas.getContext('2d')!.getImageData(0, 0, width, height).data;
      let left = width, right = 0;
      const white: { x: number; y: number }[] = [];
      // Opaque white marker centers delimit this six-point linear fixture.
      for (let y = Math.floor(height * 0.1); y < height * 0.65; y++) {
        for (let x = 0; x < width; x++) {
          const i = (y * width + x) * 4;
          if (pixels[i]! > 245 && pixels[i + 1]! > 245 && pixels[i + 2]! > 245 && pixels[i + 3]! > 245) {
            left = Math.min(left, x); right = Math.max(right, x);
            white.push({ x, y });
          }
        }
      }
      if (right <= left) throw new Error('Trends markers have not painted');
      const radius = 4 * width / canvas.clientWidth;
      const center = (points: { x: number; y: number }[]) => ({
        x: points.reduce((sum, point) => sum + point.x, 0) / points.length,
        y: points.reduce((sum, point) => sum + point.y, 0) / points.length,
      });
      const first = center(white.filter(point => point.x < left + radius));
      const last = center(white.filter(point => point.x > right - radius));
      left = first.x; right = last.x;
      const top = last.y, bottom = first.y;
      const bounds = canvas.getBoundingClientRect();
      return { left: bounds.left + left / width * bounds.width, span: (right - left) / width * bounds.width,
        y: bounds.top + bounds.height * 0.2,
        pointY: bounds.top + (bottom - (bottom - top) * 0.8) / height * bounds.height,
        baseline: bounds.top + bottom / height * bounds.height, rise: (bottom - top) / height * bounds.height };
    }) as { left: number; span: number; y: number; pointY: number; baseline: number; rise: number };
  };
  const drag = async (from: number, to: number, hold = false) => {
    const p = await geometry();
    await browser.action('pointer', { id: 'range' }).move({ x: Math.round(p.left + p.span * from), y: Math.round(p.y) }).down()
      .move({ x: Math.round(p.left + p.span * to), y: Math.round(p.y + 4), duration: 250 }).perform(true);
    if (!hold) await browser.action('pointer', { id: 'range' }).up().perform();
  };
  const scope = $('[aria-label="Publication scope"]');
  await drag(0.1, 0.5, true);
  const band = $('[data-testid="plot-drag-selection"]');
  await expect(band).toBeDisplayed();
  const bandHeight = (await band.getSize()).height;
  await browser.action('pointer', { id: 'range' }).up().perform();
  expect(bandHeight).toBeGreaterThan((await chart.getSize()).height * 0.4);
  await expect(scope).toHaveText(expect.stringContaining('2 selected intervals · 2 original rows'));
  const p = await geometry();
  const centers = await chart.execute((element, positions) => {
    const canvas = element.querySelector('canvas')!;
    const bounds = canvas.getBoundingClientRect();
    return (positions as { x: number; y: number }[]).map(point => [...canvas.getContext('2d')!.getImageData(
      Math.round((point.x - bounds.left) / bounds.width * canvas.width),
      Math.round((point.y - bounds.top) / bounds.height * canvas.height), 1, 1,
    ).data]);
  }, [0, 1, 2].map(index => ({ x: p.left + p.span * index / 5, y: p.baseline - p.rise * index / 5 }))) as number[][];
  expect(centers[0]!.slice(0, 3).every(value => value > 240)).toBe(true);
  for (const color of centers.slice(1)) {
    expect(color[0]).toBeLessThan(110);
    expect(color[1]).toBeLessThan(170);
    expect(color[2]).toBeGreaterThan(160);
  }
  await browser.action('pointer').move({ x: Math.round(p.left + p.span * 0.8), y: Math.round(p.pointY) }).down().up().perform();
  await expect(scope).toHaveText(expect.stringContaining('3 selected intervals · 3 original rows'));
  await $('button=Clear Selection').click();
  await drag(0.5, 0.1);
  await expect(scope).toHaveText(expect.stringContaining('2 selected intervals · 2 original rows'));
  if (native) {
    // Embedded driver 1.4 omits held modifiers from synthetic MouseEvents.
    // Repair only the test-owned untrusted mouseup; physical input is unaffected.
    await chart.execute(element => element.addEventListener('mouseup', event => {
      if (!event.isTrusted) Object.defineProperty(event, 'shiftKey', { value: true });
    }, { capture: true, once: true }));
  }
  await browser.action('key', { id: 'range-modifier' }).down(Key.Shift).perform(true);
  await drag(0.7, 0.9);
  await browser.action('key', { id: 'range-modifier' }).up(Key.Shift).perform();
  await expect(scope).toHaveText(expect.stringContaining('3 selected intervals · 3 original rows'));
  await drag(0.3, 0.7, true);
  await chart.execute(element => element.focus());
  await browser.keys(Key.Escape);
  await expect(band).not.toExist();
  await browser.action('pointer', { id: 'range' }).up().perform();
  await expect(scope).toHaveText(expect.stringContaining('3 selected intervals · 3 original rows'));
}
