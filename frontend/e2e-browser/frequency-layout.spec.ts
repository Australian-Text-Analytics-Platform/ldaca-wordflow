import { $, browser, expect } from '@wdio/globals';
import { it } from 'mocha';
import * as projectApi from '@/features/project/api';
import * as analysesApi from '@/features/tools/common/analysisApi';
import * as frequencyApi from '@/features/tools/token-frequency/api';
import { baseUrl, screenshot } from './fixtures';
import { setAnalysisPaneSize } from './layout';

it('Frequency corpora share a row in wide analysis panes and stack in narrow panes', async () => {
  await browser.url('/');
  await projectApi.executeSql(baseUrl, [
    { sql: "CREATE TABLE data.layout_reference AS SELECT 'apple banana apple' AS body" },
    { sql: "CREATE TABLE data.layout_study AS SELECT 'banana carrot carrot' AS body" },
    { sql: "INSERT INTO wordflow.nodes(table_name,document_column) VALUES ('layout_reference','body'),('layout_study','body')" },
  ], { all: true });
  const tab = await analysesApi.createTab(baseUrl, 'frequency');
  await frequencyApi.runFrequency(baseUrl, tab.id, {
    inputs: ['layout_reference', 'layout_study'].map(name => ({
      source: { schema: 'data', name }, column: 'body', tokenizer: 'native:plain_words_en',
    })),
  });
  await browser.refresh();
  await $('button[aria-label="Frequency"]').click();
  const results = $('[aria-label="Frequency results"]');
  await results.$('button=Ranked lists').waitForExist();
  const bounds = async () => browser.execute(() => {
    const sections = [...document.querySelectorAll('[aria-label="Frequency results"] section[aria-label$=" frequencies"]')];
    return sections.map(section => { const r = section.getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, bottom: r.bottom }; });
  }) as Promise<{ x: number; y: number; width: number; bottom: number }[]>;
  const expectColumns = async (columns: number) => browser.waitUntil(async () => {
    const [left, right] = await bounds();
    if (!left || !right) return false;
    return columns === 2
      ? Math.abs(left.y - right.y) <= 1 && right.x > left.x + left.width
      : Math.abs(left.x - right.x) <= 1 && right.y >= left.bottom;
  }, { timeout: 5000, timeoutMsg: `Expected Frequency results in ${columns} column(s)` });
  await setAnalysisPaneSize('normal');
  await expectColumns(2);
  await expect(results.$('[role="img"]')).toExist();
  await results.execute(element => element.scrollIntoView({ block: 'start', behavior: 'instant' }));
  await screenshot('frequency-columns-wide.png');
  await setAnalysisPaneSize('narrow');
  await expectColumns(1);
  await results.execute(element => element.scrollIntoView({ block: 'start', behavior: 'instant' }));
  await screenshot('frequency-columns-narrow.png');
  await results.$('button=Ranked lists').click();
  await expectColumns(1);
  await setAnalysisPaneSize('normal');
  await expectColumns(2);
  await results.$('button=Word clouds').click();
  await expectColumns(2);
});
