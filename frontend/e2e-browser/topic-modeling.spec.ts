import { readFile, rm } from 'node:fs/promises';
import { resolve } from 'node:path';
import { $, browser, expect } from '@wdio/globals';
import JSZip from 'jszip';
import { it } from 'mocha';
import { Key } from 'webdriverio';
import { topicModelingScenario } from '../e2e-native/scenarios/topicModeling';
import { baseUrl, outputDir, role, post } from './fixtures';
import { expectNarrowChartControls, setAnalysisPaneSize } from './layout';
import * as topicApi from '@/features/tools/topic-modeling/api';
import * as projectApi from '@/features/project/api';
import * as analysisApi from '@/features/tools/common/analysisApi';
import { getTasks } from '@/features/project/tasksApi';
import { decodeAnalysisRequest } from '@/features/tools/common/analysisRequest';
import { expectAppError } from './diagnostics';

it('fits a temporary joint sample and publishes a full-data topic model from imported files', async function () {
  this.timeout(300000);
  await browser.url('/');
  await topicModelingScenario(baseUrl, 'browser_topic', async (topicCount) => {
    await expectNarrowChartControls('[aria-label="Topic Modelling results"]', [
      'button[aria-label="Zoom in"]',
      'button[aria-label="Zoom out"]',
      'button[aria-label="Fit view"]',
    ]);
    for (let i = 0; i < 3; i++) {
      await setAnalysisPaneSize('narrow');
      await setAnalysisPaneSize('normal');
    }
    const windowSize = await browser.getWindowSize();
    await browser.setWindowSize(1000, 800);
    await setAnalysisPaneSize('normal');
    await browser.setWindowSize(windowSize.width, windowSize.height);
    await setAnalysisPaneSize('normal');
    const results = $('[aria-label="Topic Modelling results"]');
    const display = role('button', { name: 'Display options', exact: true }, results);
    await display.execute((element) => element.focus());
    await browser.keys(Key.Enter);
    await expect(display).toHaveAttribute('aria-expanded', 'false');
    await expect(role('spinbutton', { name: 'Words per topic', exact: true }, results)).not.toBeDisplayed();
    await browser.keys(Key.Enter);
    await expect(display).toHaveAttribute('aria-expanded', 'true');
    await expect(role('spinbutton', { name: 'Words per topic', exact: true }, results)).toBeDisplayed();
    const layout = async () => (await results.execute((element) => {
      const chart = element.querySelector('[aria-label="Topic graph controls"]');
      const options = Array.from(element.querySelectorAll('button[aria-controls][aria-expanded]'))
        .find((button) => button.textContent?.trim() === 'Display options');
      if (!chart || !options) return null;
      const controlBounds = options.getBoundingClientRect();
      const chartBounds = chart.getBoundingClientRect();
      return { beside: controlBounds.left > chartBounds.right, above: controlBounds.top < chartBounds.top };
    })) as { beside: boolean; above: boolean } | null;
    try {
      await browser.setViewport({ width: 1920, height: 900 });
      await setAnalysisPaneSize('normal');
      await browser.waitUntil(async () => (await layout())?.beside === true);
      await browser.setViewport({ width: 1000, height: 740 });
      await setAnalysisPaneSize('normal');
      await browser.waitUntil(async () => {
        const placement = await layout();
        return placement?.beside === false && placement.above;
      });
    } finally {
      await browser.setViewport(windowSize);
      await setAnalysisPaneSize('normal');
    }
    const search = results.$('[aria-label="Search representative words"]');
    await search.setValue('wordflowabsentsearchterm');
    await results.$('[aria-label="Topic graph controls"]').click();
    await expect(results.$('p=No topics match the current filters.')).not.toExist();
    await results.$('button=Apply').click();
    await expect(results.$('p=No topics match the current filters.')).toBeDisplayed();
    await search.click();
    const modifier = await browser.execute(() => /Mac/.test(navigator.platform)) ? Key.Command : Key.Control;
    await browser.keys([modifier, 'a']);
    await browser.keys(Key.Backspace);
    await expect(results.$('p=No topics match the current filters.')).not.toExist();
    await search.setValue('*');
    await browser.keys('Enter');
    await results.$('[aria-label="Topic graph controls"]').scrollIntoView({block:'start'});
    await results.$('[aria-label="Fit view"]').click();
    const highlighted = await results.$$('[data-testid^="topic-flow-node-"]').getElements();
    let inspected = 0;
    for (const bubble of highlighted) {
      const id = await bubble.getAttribute('data-topic-id');
      const point = await bubble.execute((element) => {
        const bounds = element.getBoundingClientRect();
        const radius = Math.min(bounds.width, bounds.height) / 2;
        for (const fraction of [0, 0.3, 0.6, 0.85]) {
          for (let angle = 0; angle < 16; angle++) {
            const x = bounds.x + bounds.width / 2 + radius * fraction * Math.cos(angle * Math.PI / 8);
            const y = bounds.y + bounds.height / 2 + radius * fraction * Math.sin(angle * Math.PI / 8);
            if (document.elementFromPoint(x, y)?.closest('[data-testid^="topic-flow-node-"]') === element) return {x:Math.round(x),y:Math.round(y)};
          }
        }
        return null;
      });
      if (!point) continue;
      await browser.performActions([{type:'pointer',id:'topic-hover',parameters:{pointerType:'mouse'},actions:[{type:'pointerMove',duration:150,x:point.x,y:point.y}]}]);
      const tooltip = $(`[data-testid="topic-flow-tooltip-${id}"]`);
      await tooltip.waitForDisplayed();
      await browser.waitUntil(() => tooltip.execute((element) => Boolean(element.querySelector('svg text'))));
      const stable = await browser.executeAsync<boolean, [string]>((testId, done) => {
        const element = document.querySelector(`[data-testid="${testId}"]`);
        let frames = 0;
        const check = () => {
          if (!element?.querySelector('svg text')) return done(false);
          if (++frames === 30) return done(true);
          requestAnimationFrame(check);
        };
        requestAnimationFrame(check);
      }, `topic-flow-tooltip-${id}`);
      expect(stable).toBe(true);
      inspected++;
    }
    expect(inspected).toBeGreaterThan(0);
    await browser.releaseActions();
    await search.click();
    await browser.keys(Key.Backspace);
    await results.$('[aria-label="Fit view"]').click();
    const fittedTransform = await results.$('.react-flow__viewport').getAttribute('style');
    await results.$('[aria-label="Zoom out"]').click();
    await expect(results.$('.react-flow__viewport')).not.toHaveAttribute(
      'style',
      fittedTransform ?? '',
    );
    await results.$('[aria-label="Fit view"]').click();
    await expect(results.$('.react-flow__viewport')).toHaveAttribute(
      'style',
      fittedTransform ?? '',
    );
    await results.$('[aria-label="Zoom in"]').click();
    const viewport = results.$('.react-flow__viewport');
    let zoomedTransform: string | null = null;
    await browser.waitUntil(async () => {
      const current = await viewport.getAttribute('style');
      const stable = current === zoomedTransform;
      zoomedTransform = current;
      return stable;
    });
    const settledTransform = await viewport.getAttribute('style');
    const visibleBubbles = results.$$('[data-testid^="topic-flow-node-"]');
    const exposed = visibleBubbles[(await visibleBubbles.length) - 1];
    if (!exposed) throw new Error('Expected a visible Topic bubble');
    await exposed.click();
    await expect(viewport).toHaveAttribute('style', settledTransform ?? '');
    await results.$('button[aria-label="Clear selected topics"]').scrollIntoView({ block: 'center' });
    await results.$('button[aria-label="Clear selected topics"]').click();
    await expect(results.$('button[aria-label="Clear selected topics"]')).not.toExist();
    await expect(viewport).toHaveAttribute('style', settledTransform ?? '');
    await results.$('[aria-label="Enable additive lasso"]').scrollIntoView({ block: 'center' });
    await results.$('[aria-label="Enable additive lasso"]').click();
    const canvas = results.$('[data-testid="topic-lasso-canvas"]');
    await canvas.scrollIntoView({ block: 'center' });
    const { left, right, top, bottom } = await canvas.execute((element) => {
      const bounds = element.getBoundingClientRect();
      const pane = element.closest('[data-slot="scroll-area-viewport"]')?.getBoundingClientRect();
      return {
        left: Math.round(Math.max(bounds.left, pane?.left ?? 0) + 40),
        right: Math.round(Math.min(bounds.right, pane?.right ?? innerWidth, innerWidth) - 8),
        top: Math.round(Math.max(bounds.top, pane?.top ?? 0) + 8),
        bottom: Math.round(Math.min(bounds.bottom, pane?.bottom ?? innerHeight, innerHeight) - 8),
      };
    }) as { left: number; right: number; top: number; bottom: number };
    await browser.performActions([
      {
        type: 'pointer',
        id: 'topic-lasso',
        parameters: { pointerType: 'mouse' },
        actions: [
          { type: 'pointerMove', duration: 0, x: right, y: bottom },
          { type: 'pointerDown', button: 0 },
          { type: 'pointerMove', duration: 100, x: right, y: top },
          { type: 'pointerMove', duration: 100, x: left, y: top },
          { type: 'pointerMove', duration: 100, x: left, y: bottom },
          { type: 'pointerMove', duration: 100, x: right, y: bottom },
          { type: 'pointerUp', button: 0 },
        ],
      },
    ]);
    await browser.releaseActions();
    await expect(results.$('[aria-label="Clear lasso filter"]')).toBeEnabled();
    await expect(results.$('button[aria-label="Clear selected topics"]')).not.toExist();
    await results.$('[aria-label="Clear lasso filter"]').click();
    await results.$('[aria-label="Disable additive lasso"]').click();
    await results.$('[aria-label="Fit view"]').click();
    for (const format of ['PNG', 'SVG', 'JPEG', 'ZIP']) {
      await results.$('button[aria-label="Download chart"]').scrollIntoView({ block: 'center' });
      await $('[aria-label="Topic Modelling results"]')
        .$('button[aria-label="Download chart"]')
        .click();
      const dialog = $('[role="dialog"]');
      const csv = dialog.$('[role="checkbox"]');
      if (((await csv.getAttribute('aria-checked')) === 'true') !== (format === 'ZIP'))
        await csv.click();
      if (format !== 'ZIP') {
        await dialog.$('[aria-label="Chart download format"]').click();
        await $(`[role="option"]=${format}`).click();
      }
      const path = resolve(outputDir, 'downloads', `TM-1.${format.toLowerCase()}`);
      await rm(path, { force: true });
      await dialog.$('button=Download').click();
      await browser.waitUntil(
        async () => {
          try {
            return (await readFile(path)).length > 100;
          } catch {
            return false;
          }
        },
        { timeout: 30000, timeoutMsg: `${format} topic export did not arrive` },
      );
      const bytes = await readFile(path);
      if (format === 'SVG') {
        const svg = bytes.toString();
        expect(svg).toContain('Full data');
        expect(svg).toContain('browser_topic_reference');
        expect(svg).not.toContain('var(--');
      } else if (format === 'PNG') expect(bytes.subarray(1, 4).toString()).toBe('PNG');
      else if (format === 'JPEG') expect([...bytes.subarray(0, 2)]).toEqual([255, 216]);
      else {
        const zip = await JSZip.loadAsync(bytes);
        const csv = await zip.file('TM-1_topics.csv')?.async('string');
        expect(csv).toContain('Representative words');
        expect(csv?.split('\r\n')).toHaveLength(topicCount + 1);
      }
      await dialog.waitForExist({ reverse: true });
    }
  });
});

it('adjusts retained stages atomically and colours current metadata with own-population shares', async function () {
  this.timeout(300000);
  const fixture = await readFile(resolve(import.meta.dirname, '../e2e/fixtures/data/topic-consultation-reference.json'), 'utf8');
  await projectApi.runSqlScript(baseUrl, `CREATE TABLE data.retained_topics AS SELECT key::BIGINT AS id, value->>'text' AS document, CASE WHEN key::BIGINT%7=0 THEN NULL WHEN key::BIGINT%2=0 THEN '研究' ELSE 'Other' END AS category FROM json_each('${fixture.replaceAll("'", "''")}') ORDER BY id; INSERT INTO wordflow.nodes(table_name,document_column) VALUES ('retained_topics','document')`, 'execute');
  const tab = await analysisApi.createTab(baseUrl, 'topic-modeling');
  const request = { ...decodeAnalysisRequest('topic-modeling', undefined).request, inputs: [{ source: { schema: 'data', name: 'retained_topics' }, column: 'document' }] };
  const saved = await topicApi.runTopicModel(baseUrl, tab.id, request);
  const id = saved.id;
  expect(saved.result.payload.retained_stages).toBeTruthy();
  const initial = await topicApi.queryTopicModel(baseUrl, { analysis: id }, { projection: 'map', topic_count: saved.result.payload.natural_topic_count, colour_by: 'category' });
  if (initial.projection !== 'map') throw new Error('Expected a Topic map');
  const category = initial.colour_fields.find((field) => field.column === 'category');
  expect(category?.groups.reduce((sum, group) => sum + group.count, 0)).toBe(95);
  expect(category?.groups.some((group) => group.missing)).toBe(true);
  await projectApi.runSqlScript(baseUrl, `UPDATE data.retained_topics SET category='Changed after Run' WHERE category='Other'`, 'execute');
  const unchanged = await topicApi.queryTopicModel(baseUrl, { analysis: id }, { projection: 'map', topic_count: saved.result.payload.natural_topic_count, colour_by: 'category' });
  if (unchanged.projection !== 'map') throw new Error('Expected a live Topic map');
  expect(unchanged.topics).toEqual(initial.topics);
  expect(unchanged.document_counts).toEqual([95]);
  expect(unchanged.colour_fields[0]?.groups.some((group) => group.label === 'Changed after Run')).toBe(true);
  await browser.url('/');
  await role('button', { name: 'Topic Modelling', exact: true }).click();
  const results = $('[aria-label="Topic Modelling results"]');
  await results.waitForDisplayed({ timeout: 30000 });
  await expect(results.$('[title*="dominant documents out of 95"]')).toBeDisplayed();
  await results.$('[aria-label="Colour by"]').click();
  await role('option', { name: 'category', exact: true }).click();
  await expect(results.$('[aria-label="Metadata colour legend"]')).toHaveText(expect.stringContaining('研究'));
  await expect(results.$('[aria-label="Metadata colour legend"]')).toHaveText(expect.stringContaining('Changed after Run'));
  await projectApi.changeColumn(baseUrl, 'retained_topics', { operation: 'rename', column: 'category', name: 'ordered_category' });
  await expect(results.$('[aria-label="Colour by"]')).toHaveText('ordered_category');
  await results.$('label=Limit maximum topic size').click();
  const maximum = results.$('[aria-label="Maximum topic size"]');
  await maximum.setValue('40');
  await browser.keys('Enter');
  await browser.waitUntil(async () => (await topicApi.getTopicResult(baseUrl, id))?.result.payload.parameters?.maximum_topic_size === 40, { timeout: 60000 });
  await results.$('[data-testid^="topic-flow-node-"]').waitForDisplayed();
  const adjusted = await topicApi.getTopicResult(baseUrl, id);
  if (!adjusted) throw new Error('Missing adjusted result');
  expect(adjusted.result.payload.natural_projection).not.toBe(saved.result.payload.natural_projection);
  expect(adjusted.request).toEqual(saved.request);
  expect((await getTasks(baseUrl)).tasks.filter((task) => task.tab_id === tab.id)).toHaveLength(1);
  const stale = await post(`/api/project/analyses/${id}/topic-modeling/adjust`, { expected_projection: saved.result.payload.natural_projection, settings: { minimum_topic_size: 10, maximum_topic_size: 50, tokenizer: request.tokenizer } });
  expect(stale.status).toBe(409);
  expectAppError(/Required Topic intermediates|Rerun/);
  await projectApi.runSqlScript(baseUrl, `UPDATE wordflow.analyses SET result=json_merge_patch(result::JSON, '{"retained_stages":null}') WHERE id='${id}'`, 'execute');
  await maximum.setValue('50');
  await browser.keys('Enter');
  await expect(results.$('[role="alert"]')).toHaveText(expect.stringContaining('Rerun'));
  await expect(maximum).toHaveValue('50');
  await expect(results.$('[data-testid^="topic-flow-node-"]')).toBeDisplayed();
  expect((await topicApi.getTopicResult(baseUrl, id))?.result.payload.natural_projection).toBe(adjusted.result.payload.natural_projection);
  await $('[data-testid="topic-modeling-workspace"]').$('button=Clear results').click();
  await expect(results).not.toExist();
});
