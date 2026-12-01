import { $, browser, expect } from '@wdio/globals';
import * as projectApi from '@/features/project/api';
import * as analysesApi from '@/features/tools/common/analysisApi';
import {
  addResearchInput, chooseColumn, prepareResearchVisit, researchScreenshot,
  setAdvanced, setResearchTheme,
} from './researchData';
import { setAnalysisPaneSize } from '../../e2e-browser/layout';

export async function advancedParametersScenario(base: string, native = false) {
  if (!native) await browser.url('/');
  await prepareResearchVisit();
  await projectApi.executeSql(base, [
    { sql: "CREATE TABLE data.advanced_fixture AS SELECT i AS id, TIMESTAMP '2026-01-01' + i * INTERVAL '1 day' AS day, 'Example' AS category FROM range(5) t(i)" },
    { sql: "INSERT INTO wordflow.nodes(table_name) VALUES ('advanced_fixture')" },
  ], { all: true });
  await browser.refresh();
  await $('button[aria-label="Plots"]').click();
  const trends = $('[aria-label="Trends request"]');
  await addResearchInput(trends, 'advanced_fixture');
  await chooseColumn('Axis', 'day', trends);
  await expect(trends.$('button=Advanced')).toHaveAttribute('aria-expanded', 'false');
  await expect(trends.$('[aria-label="Interval step"]')).not.toBeDisplayed();
  await expect(trends.$('[aria-label="Add group"]')).toBeDisplayed();
  await researchScreenshot('advanced-trends-collapsed-light', trends);
  await setAdvanced(trends, true);
  // Change through the real DOM setter and input event; the native driver's
  // setValue can append to controlled number inputs instead of replacing them.
  await trends.$('[aria-label="Interval step"]').execute(element => {
    const input = element as HTMLInputElement;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, '2');
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await expect(trends.$('[aria-label="Interval step"]')).toHaveValue('2');
  await setAdvanced(trends, false);
  await trends.$('button=Run').waitForEnabled();
  await trends.$('button=Run').click();
  await browser.waitUntil(async () => (await analysesApi.listTabs(base, undefined, 'trends')).some(tab => tab.analysis?.has_result), { timeout: 30000 });
  const saved = (await analysesApi.listTabs(base, undefined, 'trends')).find(tab => tab.analysis?.has_result)!;
  expect(saved.analysis?.request).toMatchObject({ interval: { type: 'time', unit: 'day', step: 2 } });
  await browser.refresh();
  await $('button[aria-label="Plots"]').click();
  await expect(trends.$('button=Advanced')).toHaveAttribute('aria-expanded', 'true');
  await expect(trends.$('[aria-label="Interval step"]')).toHaveValue('2');
  await setAnalysisPaneSize('narrow');
  await setResearchTheme(true);
  await researchScreenshot('advanced-trends-expanded-dark-narrow', trends);
  expect(await trends.execute(element => element.scrollWidth <= element.clientWidth + 1)).toBe(true);
  await setResearchTheme(false);
  await setAnalysisPaneSize('normal');

  await $('button[aria-label="Data Builder"]').click();
  await $('#preprocessing-tab-slice').click();
  await browser.keys('Enter');
  const sample = $('#preprocessing-panel-slice');
  await addResearchInput(sample, 'advanced_fixture');
  await expect(sample.$('[role="tab"]=Random sample')).toHaveAttribute('aria-selected', 'true');
  await expect(sample.$('button=Advanced')).toHaveAttribute('aria-expanded', 'false');
  await setAdvanced(sample, true);
  await expect(sample.$('#sample-random-seed')).toHaveValue('0');
  await setAdvanced(sample, false);
  await expect(sample.$('#sample-random-seed')).not.toBeDisplayed();

  await $('button[aria-label="Export"]').click();
  const include = $('label*=Include hidden and other schema objects');
  await expect(include).not.toBeDisplayed();
  await setAdvanced($('[data-testid="export-feature"]'), true);
  await expect(include).toBeDisplayed();
}
