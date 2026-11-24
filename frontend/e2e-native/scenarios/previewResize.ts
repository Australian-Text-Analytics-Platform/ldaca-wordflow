import { $, browser, expect } from '@wdio/globals';
import { Key } from 'webdriverio';
import { resolve } from 'node:path';
import { writeFile } from 'node:fs/promises';
import * as projectApi from '@/features/project/api';
import { outputDir } from '../../e2e-browser/fixtures';
import { setAnalysisPaneSize } from '../../e2e-browser/layout';
import { graphCamera, settledGraphCamera, expectSameGraphCenter } from './graphCamera';
import { setResearchTheme } from './researchData';

export async function previewResizeScenario(base: string, native = false) {
  if (!native) await browser.url('/');
  await projectApi.executeSql(base, [
    { sql: 'CREATE TABLE data.preview_alpha AS SELECT 42 AS answer' },
    { sql: 'CREATE VIEW data.preview_beta AS SELECT * FROM data.preview_alpha' },
    { sql: "INSERT INTO wordflow.nodes(table_name) VALUES ('preview_alpha'),('preview_beta')" },
  ], { all: true });
  await browser.refresh();
  await $('.react-flow__node').waitForExist();
  const controls = $('[aria-label="Project graph controls"]');
  await controls.$('[aria-label="Fit view"]').click();
  await controls.$('[aria-label="Zoom in"]').click();
  const initial = await settledGraphCamera();
  await browser.action('pointer').move({ x: Math.round(initial.left + initial.width - 20), y: Math.round(initial.top + 20) }).down()
    .move({ x: Math.round(initial.left + initial.width - 55), y: Math.round(initial.top + 45), duration: 150 }).up().perform();
  const original = await settledGraphCamera();
  const preview = async (name: string) => {
    const find = $('[role="combobox"][aria-label="Find Data Block"]');
    await find.click();
    await $('[role="searchbox"][aria-label="Filter options"]').setValue(name);
    await $(`[role="option"]=${name}`).click();
    await expect($('[data-testid="project-data-overlay"]')).toBeDisplayed();
    return settledGraphCamera();
  };
  // Sample real intermediate frames, not only the settled endpoints.
  await browser.execute(() => {
    const state = window as typeof window & { previewFrames?: { observer: ResizeObserver; samples: number[][] } };
    const samples: number[][] = [];
    const observer = new ResizeObserver(() => {
      if (!state.previewFrames) return;
      const host = document.querySelector('[aria-label="Data Block graph"] .react-flow')!;
      const r = host.getBoundingClientRect();
      const m = new DOMMatrix(getComputedStyle(host.querySelector('.react-flow__viewport')!).transform);
      const pane = document.querySelector('[data-testid="project-data-pane"]')!.getBoundingClientRect();
      samples.push([r.height, (r.width / 2 - m.e) / m.a, (r.height / 2 - m.f) / m.a, m.a, r.bottom - pane.top]);
    });
    state.previewFrames = { observer, samples };
    observer.observe(document.querySelector('[aria-label="Data Block graph"]')!);
  });
  const short = await preview('preview_alpha');
  const frames = await browser.execute(() => {
    const state = window as typeof window & { previewFrames?: { observer: ResizeObserver; samples: number[][] } };
    state.previewFrames!.observer.disconnect();
    const samples = state.previewFrames!.samples;
    delete state.previewFrames;
    return samples;
  }) as [number, number, number, number, number][];
  await writeFile(resolve(outputDir, `preview-frames-${native ? 'native' : 'browser'}.json`), JSON.stringify({ original, short, frames }, null, 2));
  for (const [, x, y, zoom, overlap] of frames) {
    expect(Math.abs((x - original.x) * original.zoom)).toBeLessThanOrEqual(2);
    expect(Math.abs((y - original.y) * original.zoom)).toBeLessThanOrEqual(2);
    expect(zoom).toBeCloseTo(original.zoom, 8);
    expect(overlap).toBeLessThanOrEqual(1);
  }
  expect(frames.length).toBeGreaterThan(1);
  // Native UI command delivery may coalesce observer samples; Chrome must exercise intermediate frames.
  if (!native) expect(frames.some(([height]) => height < original.height - 2 && height > short.height + 2)).toBe(true);
  expectSameGraphCenter(original, short);
  expect(short.height).toBeLessThan(original.height * 0.75);
  const dataTop = await $('[data-testid="project-data-pane"]').getLocation('y');
  expect(short.bottom).toBeLessThanOrEqual(dataTop + 1);
  expectSameGraphCenter(short, await preview('preview_beta'));
  const divider = $('[aria-label="Resize graph and data panels"]');
  await divider.execute(element => element.focus());
  await browser.keys([Key.ArrowDown, Key.ArrowDown]);
  const resized = await settledGraphCamera();
  expectSameGraphCenter(short, resized);
  expect(resized.height).toBeGreaterThan(short.height);
  if (!native) {
    const point = await divider.execute(element => { const r = element.getBoundingClientRect(); return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }; }) as { x: number; y: number };
    await browser.action('pointer').move(point).down().move({ x: point.x, y: point.y - 35, duration: 200 }).up().perform();
    expectSameGraphCenter(resized, await settledGraphCamera());
  }
  const savedRatio = await divider.getAttribute('aria-valuenow');
  const beforeClose = await settledGraphCamera();
  await $('button[aria-label="Close preview"]').click();
  const full = await settledGraphCamera();
  expectSameGraphCenter(beforeClose, full);
  expect(full.height).toBeGreaterThan(beforeClose.height);
  const reopened = await preview('preview_alpha');
  expectSameGraphCenter(full, reopened);
  expect(reopened.height).toBeCloseTo(beforeClose.height, 0);
  await expect(divider).toHaveAttribute('aria-valuenow', savedRatio ?? '');
  // Each graph mode restores its own center even if its previous canvas had a different size.
  const logical = await settledGraphCamera();
  await controls.$('[aria-label="Show Dependencies"]').click();
  await $('.react-flow__node').waitForExist();
  const dependencies = await settledGraphCamera();
  await $('button[aria-label="Close preview"]').click();
  expectSameGraphCenter(dependencies, await settledGraphCamera());
  await controls.$('[aria-label="Show Dependencies"]').click();
  expectSameGraphCenter(logical, await settledGraphCamera());
  const beforeWidth = await settledGraphCamera();
  await setAnalysisPaneSize('narrow');
  expectSameGraphCenter(beforeWidth, await settledGraphCamera());
  await setAnalysisPaneSize('normal');
  expectSameGraphCenter(beforeWidth, await settledGraphCamera());
  if (!native) {
    await browser.setWindowSize(1100, 650);
    expectSameGraphCenter(beforeWidth, await settledGraphCamera());
    await preview('preview_alpha');
    const small = await settledGraphCamera();
    expect(small.bottom).toBeLessThanOrEqual(await $('[data-testid="project-data-pane"]').getLocation('y') + 1);
    await $('button[aria-label="Close preview"]').click();
    expectSameGraphCenter(small, await settledGraphCamera());
    await browser.setWindowSize(1280, 900);
  }
  const beforeHide = await settledGraphCamera();
  await $('[aria-label="Collapse project panel"]').click();
  if (!native) await browser.setWindowSize(1150, 750);
  await $('[aria-label="Expand right panel"]').click();
  expectSameGraphCenter(beforeHide, await settledGraphCamera());
  await preview('preview_alpha');
  await browser.saveScreenshot(resolve(outputDir, `preview-resize-${native ? 'native' : 'browser'}.png`));
  // Closing and reopening without awaiting the exit must not unmount the new preview.
  const rapid = await graphCamera();
  await $('button[aria-label="Close preview"]').click();
  await preview('preview_beta');
  expectSameGraphCenter(rapid, await settledGraphCamera());
  await setResearchTheme(true);
  const dark = await settledGraphCamera();
  await $('button[aria-label="Close preview"]').click();
  expectSameGraphCenter(dark, await settledGraphCamera());
  expectSameGraphCenter(dark, await preview('preview_beta'));
  await browser.saveScreenshot(resolve(outputDir, `preview-resize-${native ? 'native' : 'browser'}-dark.png`));
  await setResearchTheme(false);
}
