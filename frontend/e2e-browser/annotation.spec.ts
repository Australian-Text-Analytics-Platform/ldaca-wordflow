import { readFile, rm } from 'node:fs/promises';
import { resolve } from 'node:path';
import * as projectApi from '@/features/project/api';
import { addResearchInput, chooseColumn } from '../e2e-native/scenarios/researchData';
import { $, browser, expect } from '@wdio/globals';
import { it } from 'mocha';
import { baseUrl, outputDir, post } from './fixtures';
import { annotationManualScenario } from '../e2e-native/scenarios/annotation';
it('Manual Annotation imports realistic files and preserves staged edits', async function () {
  this.timeout(180000);
  await browser.url('/');
  await annotationManualScenario(baseUrl);
});

import { annotationAiScenario } from '../e2e-native/scenarios/annotation';
import { annotationProvider } from '../e2e-native/scenarios/annotationProvider';
it('AI Annotation uses a real local provider and retains correction drafts through Clear', async function () {
  this.timeout(180000);
  const provider = await annotationProvider();
  try {
    await browser.url('/');
    await annotationAiScenario(baseUrl, provider);
    if (provider.requests() < 2) throw new Error('Preview and Run must both perform inference');
  } finally {
    await provider.close();
  }
});

it('edits an ENUM annotation and only uses ordinal scoring when selected', async () => {
  await browser.url('/');
  const created = await post('/api/project/sql', {
    response: 'command',
    script: "CREATE TABLE data.scale_reviews (text VARCHAR, rating ENUM ('Low', 'Medium', 'High'), reference VARCHAR); INSERT INTO data.scale_reviews VALUES ('one','Low','Low'), ('two','Medium','Low'), ('three','High','High'), ('four',NULL,'High'); INSERT INTO wordflow.nodes(table_name) VALUES ('scale_reviews')",
  });
  if (!created.ok) throw new Error(await created.text());
  await browser.refresh();
  await $('button=Annotation').click();
  await $('[aria-label="Annotation analyses"] button[aria-label="New tab"]').click();
  const form = $('[aria-label="Annotation request"]');
  await addResearchInput(form, 'scale_reviews');
  const text = form.$('[aria-label^="Document column"]');
  await text.waitForDisplayed();
  await chooseColumn((await text.getAttribute('aria-label')) ?? '', 'text', form);
  await chooseColumn('Annotation column', 'rating', form);
  await form.$('button=Start').click();
  const editor = $('[aria-label="Manual Annotation"]');
  await editor.waitForDisplayed();
  await expect(editor.$('[aria-label="Agreement measure"]')).toHaveText('Cohen’s κ');
  await editor.$('button*=Compare To').click();
  await $('[aria-label="Compare To"]').$('label*=reference').click();
  await browser.keys('Escape');
  await chooseColumn('Agreement measure', 'Quadratic-weighted Kappa', editor);
  const score = editor.$('button*=κw');
  await expect(score).toBeDisplayed();
  for (const format of ['svg', 'png', 'jpeg']) {
    const destination = resolve(outputDir, 'downloads', `scale_reviews_reference_confusion_matrix.${format}`);
    await rm(destination, { force: true });
    await score.execute((element) => element.focus());
    await browser.keys('Enter');
    await $('button[aria-label="Download confusion matrix"]').click();
    const dialog = $('[role="dialog"]:has([aria-label="Chart download format"])');
    await dialog.$('[aria-label="Chart download format"]').click();
    await $(`[role="option"]=${format.toUpperCase()}`).click();
    await dialog.$('button=Download').click();
    await dialog.waitForExist({ reverse: true });
    await browser.waitUntil(() => readFile(destination).then((bytes) => bytes.length > 100, () => false));
    const bytes = await readFile(destination);
    if (format === 'svg') {
      expect(bytes.toString()).toContain('Quadratic-weighted Kappa');
      expect(bytes.toString()).toContain('Comparison labels are masked.');
      expect(bytes.toString()).toContain('Label 1');
    } else {
      expect([...bytes.subarray(0, 2)]).toEqual(format === 'png' ? [137, 80] : [255, 216]);
    }
  }
  const labels = await editor.$$('[aria-label="Edit rating"]').getElements();
  await labels[0]!.click();
  await $('[role="option"]=None').click();
  await editor.$('button=Save').click();
  await editor.waitForExist({ reverse: true });
  const response = await projectApi.querySql(baseUrl, [{ sql: 'SELECT count(*) AS n FROM data.scale_reviews WHERE rating IS NULL' }]);
  expect(String(response.toArray()[0]?.n)).toBe('2');
});
