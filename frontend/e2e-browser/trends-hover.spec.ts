import { it } from 'mocha';
import { $, browser, expect } from '@wdio/globals';
import { readFile, rm } from 'node:fs/promises';
import { resolve } from 'node:path';
import { baseUrl, outputDir } from './fixtures';
import { trendsHoverScenario } from '../e2e-native/scenarios/trendsHover';
it('keeps Trends lines visible during pointer hover, selection, zoom and redraws', async function () {
  this.timeout(180000);
  await trendsHoverScenario(baseUrl);
  // This is a live Canvas chart; the download must still be a vector SVG.
  const file = resolve(outputDir, 'downloads', 'hover_fixture_trends.svg');
  await rm(file, { force: true });
  await $('button[aria-label="Download chart"]').click();
  await $('[aria-label="Chart download format"]').click();
  await $('[role="option"]=SVG').click();
  await $('[role="dialog"]').$('button=Download').click();
  await browser.waitUntil(async () => {
    try { return (await readFile(file, 'utf8')).includes('hover_fixture'); }
    catch { return false; }
  });
  const svg = await readFile(file, 'utf8');
  expect(svg).toContain('<svg');
  expect(svg).toContain('clipPath');
  expect(svg).not.toContain('<image');
});
