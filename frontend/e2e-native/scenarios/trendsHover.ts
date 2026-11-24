import { $, browser, expect } from '@wdio/globals';
import { resolve } from 'node:path';
import { outputDir } from '../../e2e-browser/fixtures';
import * as projectApi from '@/features/project/api';
import * as analysesApi from '@/features/tools/common/analysisApi';
import * as plotsApi from '@/features/tools/plots/api';
import { prepareResearchVisit, setResearchTheme } from './researchData';

export async function trendsHoverScenario(base: string, native = false) {
  if (!native) await browser.url('/');
  await projectApi.executeSql(base, [
    { sql: "CREATE TABLE data.hover_fixture AS SELECT TIMESTAMP '2020-10-17' + d * INTERVAL '1 day' AS day, g AS category FROM range(17) days(d), (VALUES ('A'), ('B')) groups(g), range(250) counts(n) WHERE n < 30 + (d * 61) % 180 + CASE WHEN g = 'B' THEN 20 ELSE 0 END" },
    { sql: "INSERT INTO wordflow.nodes(table_name) VALUES ('hover_fixture')" },
  ], { all: true });
  const tab = await analysesApi.createTab(base, 'trends');
  await plotsApi.runPlot(base, tab.id, 'trends', {
    source: { schema: 'data', name: 'hover_fixture' }, axis: 'day', groups: ['category'],
    measure: 'count', value: null, interval: { type: 'time', unit: 'day', step: 1 }, timezone: 'UTC',
  });
  await browser.refresh();
  await prepareResearchVisit();
  await $('button[aria-label="Plots"]').click();
  const chart = $('[data-testid="plot-chart"]');
  // Inspect the painted bitmap: SVG paths can remain in the DOM while WebKit hides them.
  const checkLines = (count: number) => browser.waitUntil(async () => {
    const coverage = await chart.execute(element => {
      const canvas = element.querySelector('canvas');
      if (!canvas) return null;
      const { width, height } = canvas;
      const pixels = canvas.getContext('2d')!.getImageData(0, 0, width, height).data;
      const blue = new Set<number>(), red = new Set<number>();
      for (let y = Math.floor(height * 0.1); y < height * 0.65; y++) {
        for (let x = 0; x < width; x++) {
          const i = (y * width + x) * 4;
          if (pixels[i]! < 110 && pixels[i + 1]! < 170 && pixels[i + 2]! > 160 && pixels[i + 3]! > 100) blue.add(x);
          if (pixels[i]! > 160 && pixels[i + 1]! < 130 && pixels[i + 2]! < 130 && pixels[i + 3]! > 100) red.add(x);
        }
      }
      return { blue: blue.size / width, red: red.size / width };
    }) as { blue: number; red: number } | null;
    return !!coverage && coverage.blue > 0.3 && (count === 2 ? coverage.red > 0.3 : coverage.red === 0);
  }, { timeoutMsg: `Expected ${count} painted main Trends lines, excluding markers and the overview` });
  const inspect = async () => {
    const offset = await chart.execute(element => {
      const canvas = element.querySelector('canvas')!;
      const { width, height } = canvas;
      const pixels = canvas.getContext('2d')!.getImageData(0, 0, width, height).data;
      for (let x = 0; x < width; x++) {
        for (let y = Math.floor(height * 0.1); y < height * 0.65; y++) {
          const i = (y * width + x) * 4;
          // Native empty-circle markers have opaque white centers, even in the dark theme.
          if (pixels[i]! > 245 && pixels[i + 1]! > 245 && pixels[i + 2]! > 245 && pixels[i + 3]! > 245) {
            const bounds = canvas.getBoundingClientRect();
            return { x: Math.round(bounds.left + x / width * bounds.width), y: Math.round(bounds.top + y / height * bounds.height) };
          }
        }
      }
      throw new Error('No painted Trends observation to hover');
    }) as { x: number; y: number };
    await browser.action('pointer', { parameters: { pointerType: 'mouse' } }).move({ origin: 'viewport', ...offset }).perform();
  };
  const hover = async (count: number) => {
    await chart.execute(element => element.scrollIntoView({ block: 'center' }));
    for (let repeat = 0; repeat < 2; repeat++) {
      await inspect();
      await checkLines(count);
      await expect($('[aria-label="Plot results"]')).toHaveText(expect.stringContaining('contributing rows'));
      await $('button=Clear Selection').moveTo();
      await checkLines(count);
    }
  };
  for (const dark of [false, true]) {
    await setResearchTheme(dark);
    for (const style of ['Lines', 'Stacked areas']) {
      await $('[aria-label="Plot presentation"]').click();
      await $(`[role="option"]=${style}`).click();
      for (const smooth of [true, false]) {
        const toggle = $('label*=Smooth curves').$('[role="checkbox"]');
        if ((await toggle.getAttribute('aria-checked') === 'true') !== smooth) await toggle.click();
        await checkLines(2);
        await hover(2);
        await chart.click();
        await browser.keys(['ArrowRight', 'Enter']);
        await expect($('[aria-label="Publication scope"]')).toHaveText(expect.stringContaining('selected'));
        await hover(2);
        await $('button*=B ·').click();
        await checkLines(1);
        await hover(1);
        await $('button*=B ·').click();
        await $('button=Zoom in').click();
        await hover(2);
        await $('button=Reset zoom').click();
        await chart.execute(element => element.scrollIntoView({ block: 'center' }));
        await inspect();
        await checkLines(2);
        await browser.saveScreenshot(resolve(outputDir, `trends-hover-${native ? 'native' : 'browser'}-${dark ? 'dark' : 'light'}-${style === 'Lines' ? 'line' : 'area'}-${smooth ? 'smooth' : 'straight'}.png`));
        await $('button=Clear Selection').click();
      }
    }
  }
  await setResearchTheme(false);
}
