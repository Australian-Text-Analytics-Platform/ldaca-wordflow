import { browser, $, expect } from '@wdio/globals';
import { it } from 'mocha';
import { readFile, rm } from 'node:fs/promises';
import { resolve } from 'node:path';
import JSZip from 'jszip';
import { inspectProjectFile } from '../e2e-native/scenarios/projectFile';
import { exportScenario } from '../e2e-native/scenarios/export';
import {
  readResearchData,
  type SurveyRow,
  withResearchFile,
  addResearchInput,
  chooseColumn,
  runResearchAnalysis,
} from '../e2e-native/scenarios/researchData';
import * as projectApi from '@/features/project/api';
import * as analysesApi from '@/features/tools/common/analysisApi';
import * as frequencyApi from '@/features/tools/token-frequency/api';
import * as objectsApi from '@/features/project/objects';
import * as tasksApi from '@/features/project/tasksApi';
import { baseUrl, outputDir, screenshot } from './fixtures';
import { expectAppError } from './diagnostics';

const literal = (text: string) => `'${text.replaceAll("'", "''")}'`;
async function downloaded(name: string, action: () => Promise<unknown>) {
  const path = resolve(outputDir, 'downloads', name);
  await rm(path, { force: true });
  await action();
  await browser.waitUntil(
    async () => {
      try {
        return (await readFile(path)).length > 0;
      } catch {
        return false;
      }
    },
    { timeoutMsg: `${name} was not downloaded` },
  );
  return path;
}

// Format-specific readers check every original value. They do not call the exporter.
async function verifySurvey(path: string, extension: string, expected: SurveyRow[]) {
  if (extension === 'xlsx') {
    const zip = await JSZip.loadAsync(await readFile(path));
    const workbook = await zip.file('xl/workbook.xml')!.async('string');
    expect(workbook.match(/<sheet /g)).toHaveLength(1);
    expect(workbook).toContain('name="Data"');
    const xml = await zip.file('xl/worksheets/sheet1.xml')!.async('string');
    const rows = await browser.execute((text) => {
      const document = new DOMParser().parseFromString(text, 'application/xml');
      return Array.from(document.querySelectorAll('row'), (row) =>
        Object.fromEntries(Array.from(row.querySelectorAll('c'), (cell) => [
          cell.getAttribute('r')!.replace(/\d+$/, ''),
          cell.getAttribute('t') === 'inlineStr'
            ? cell.querySelector('t')!.textContent
            : Number(cell.querySelector('v')?.textContent),
        ])));
    }, xml);
    const headers = Object.entries(rows.shift()!);
    expect(headers.map(([, name]) => name)).toEqual(Object.keys(expected[0]!));
    expect(rows).toHaveLength(expected.length);
    for (const [index, row] of rows.entries()) {
      for (const [column, key] of headers) {
        const value = expected[index]![key as keyof SurveyRow];
        const actual = row[column];
        if (value == null || value === '') expect(actual ?? '').toBe('');
        else if (key === 'day' || key === 'recorded_at')
          expect(Number(actual)).toBeCloseTo(Date.parse(String(value)) / 86_400_000 + 25569, 7);
        else if (typeof value === 'number') expect(Number(actual)).toBe(value);
        else if (typeof value === 'boolean') expect(Boolean(actual)).toBe(value);
        else expect(actual).toBe(value);
      }
    }
    return;
  }
  const reader =
    extension === 'parquet' ? 'read_parquet' : extension === 'csv' ? 'read_csv' : 'read_json_auto';
  const table = await projectApi.querySql(baseUrl, [
    {
      sql: `SELECT * EXCLUDE(day,recorded_at,measurement), day::VARCHAR AS day, epoch_ms(recorded_at::TIMESTAMPTZ) AS recorded_ms, measurement::DOUBLE AS measurement FROM ${reader}(${literal(path)}) ORDER BY row_id`,
    },
  ]);
  const rows = table
    .toArray()
    .map((row: Record<string, unknown>) =>
      Object.fromEntries(
        Object.entries(row).map(([k, v]) => [k, typeof v === 'bigint' ? Number(v) : v]),
      ),
    );
  expect(rows).toEqual(
    expected.map(({ recorded_at, ...row }) => ({
      ...row,
      region: extension === 'csv' && row.region === '' ? null : row.region,
      recorded_ms: Date.parse(recorded_at),
    })),
  );
}

it('exports every row and value in four formats, ZIP members, and reopens selected/complete projects', async function () {
  this.timeout(240000);
  const expected = await readResearchData<SurveyRow>('community-survey.json');
  await browser.url('/');
  await exportScenario(async (panel, source) => {
    for (const [label, extension] of [
      ['CSV (.csv)', 'csv'],
      ['JSON (.json)', 'json'],
      ['Excel (.xlsx)', 'xlsx'],
      ['Parquet (.parquet)', 'parquet'],
    ] as const) {
      await panel.$('#export-format').click();
      await $(`[role="option"]=${label}`).click();
      await panel.$('button=Export').waitForEnabled();
      const path = await downloaded(`${source}.${extension}`, () =>
        panel.$('button=Export').click(),
      );
      await verifySurvey(path, extension, expected);
      await expect(panel.$('button=Export')).toBeEnabled();
    }
    await withResearchFile('annotation-codebook.json', 'export_codes', async () => {
      await $('button=Export').click();
      await panel.$('button=Add data block').click();
      await $('button=export_codes').click();
      await panel.$('#export-format').click();
      await $('[role="option"]=JSON (.json)').click();
      const path = await downloaded('Untitled_data_blocks.zip', () =>
        panel.$('button=Export').click(),
      );
      const zip = await JSZip.loadAsync(await readFile(path));
      expect(Object.keys(zip.files).sort()).toEqual(['export_codes.json', `${source}.json`].sort());
      const codes = zip.file('export_codes.json');
      const survey = zip.file(`${source}.json`);
      if (!codes || !survey) throw new Error('ZIP is missing an exported Data Block');
      expect(JSON.parse(await codes.async('string'))).toEqual(
        await readResearchData('annotation-codebook.json'),
      );
      expect(JSON.parse(await survey.async('string'))).toHaveLength(480);
    });
    // A UI-created tab must travel only with complete-project export.
    await $('button=Frequency').click();
    const frequency = $('[data-testid="frequency-workspace"]');
    await addResearchInput(frequency, source);
    await chooseColumn('Column', 'label', frequency);
    await chooseColumn(`${source} tokenizer`, 'Plain words (languages with spaces)', frequency);
    const analysisId = await runResearchAnalysis(baseUrl, 'frequency', frequency);
    const tabs = await analysesApi.listTabs(baseUrl);
    expect(tabs).toHaveLength(1);
    await $('button=Export').click();
    await panel.$('[role="tab"]=Wordflow project').click();
    await screenshot('export-project.png');
    await panel.$('button=Export').waitForEnabled();
    const selected = await downloaded('Untitled_selected.wfpj', () =>
      panel.$('button=Export').click(),
    );
    await panel.$('#export-scope').click();
    await $('[role="option"]=Complete project').click();
    await panel.$('button=Export').waitForEnabled();
    const complete = await downloaded('Untitled_portable.wfpj', () =>
      panel.$('button=Export').click(),
    );
    // Fresh processes load each output. Refreshing this page alone would not prove reopening.
    for (const [path, expectedTabs] of [
      [selected, []],
      [complete, tabs],
    ] as const) {
      await inspectProjectFile(path, async (base) => {
        const reopenedTabs = await analysesApi.listTabs(base);
        const withoutDisplayZone = (items: analysesApi.Tab[]) => items.map((tab) => ({
          ...tab,
          analysis: tab.analysis ? { ...tab.analysis, created_at: null } : null,
        }));
        expect(withoutDisplayZone(reopenedTabs)).toEqual(withoutDisplayZone([...expectedTabs]));
        const instant = (value: string) => Date.parse(value.replace(/([+-]\d{2})$/, '$1:00'));
        reopenedTabs.forEach((tab, index) => {
          if (tab.analysis && expectedTabs[index]?.analysis)
            expect(instant(tab.analysis.created_at)).toBe(instant(expectedTabs[index]!.analysis!.created_at));
        });
        if (path === complete) {
          const counts = await frequencyApi.queryFrequency(base, analysisId, {
            view: 'corpus',
            corpus_index: 0,
            filter: 'synthetic',
          });
          expect(
            counts.table
              .toArray()
              .map((r: Record<string, unknown>) => [r.token, Number(r.frequency)]),
          ).toEqual([['synthetic', 480]]);
        }
        const values = await projectApi.querySql(base, [
          {
            sql: `SELECT row_id, label, measurement::DOUBLE AS measurement FROM data.${ objectsApi.identifier(source)} ORDER BY row_id`,
          },
        ]);
        expect(
          values
            .toArray()
            .map((r: Record<string, unknown>) => [Number(r.row_id), r.label, r.measurement]),
        ).toEqual(expected.map((r) => [r.row_id, r.label, r.measurement]));
        expect((await tasksApi.getTasks(base)).tasks).toEqual([]);
      });
    }
  });
});

it('names the oversized Excel column and opens bundled format Help', async () => {
  await browser.url('/');
  const source = { schema: 'data' as const, name: 'excel_limit_check' };
  const table = `data.${objectsApi.identifier(source.name)}`;
  const changed = { objects: [source], resources: ['graph' as const] };
  await projectApi.executeSql(
    baseUrl,
    [
      { sql: `CREATE TABLE ${table} AS SELECT repeat('x', 32768) AS transcript` },
      {
        sql: 'INSERT INTO wordflow.nodes(table_name, visible) VALUES (?, true)',
        parameters: [source.name],
      },
    ],
    changed,
  );
  try {
    await browser.refresh();
    await $('button=Export').click();
    const panel = $('[data-testid="export-feature"]');
    await addResearchInput(panel, source.name);
    await panel.$('#export-format').click();
    await $('[role="option"]=Excel (.xlsx)').click();
    expectAppError(/32,767-character limit/);
    await panel.$('button=Export').click();
    const notice = $('//*[@data-sonner-toast][contains(., "32,767-character limit")]');
    await expect(notice).toHaveText(expect.stringContaining('Column "transcript"'));
    await expect(notice).toHaveText(expect.stringContaining('CSV, JSON, or Parquet'));
    await notice.$('button=Excel export limits and alternatives').click();
    await expect($('h1=Export data and projects')).toBeDisplayed();
  } finally {
    await projectApi.executeSql(
      baseUrl,
      [
        { sql: 'DELETE FROM wordflow.nodes WHERE table_name = ?', parameters: [source.name] },
        { sql: `DROP TABLE ${table}` },
      ],
      changed,
    );
  }
});
