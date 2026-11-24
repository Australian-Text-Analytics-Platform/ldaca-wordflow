import { expectAppError } from './diagnostics';
import { clearResponseStubs, setTestPreferences } from './fixtures';
import { browser, expect } from '@wdio/globals';
import { it } from 'mocha';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import JSZip from 'jszip';
import * as projectApi from '@/features/project/api';
import { baseUrl, role, label, testId, checked, screenshot, stubResponse, rect, press } from './fixtures';

async function workbook() {
  const zip = new JSZip();
  zip.file('[Content_Types].xml', '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/></Types>');
  zip.file('_rels/.rels', '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>');
  zip.file('xl/workbook.xml', '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="First" sheetId="1" r:id="rId1"/><sheet name="Second" sheetId="2" r:id="rId2"/></sheets></workbook>');
  zip.file('xl/_rels/workbook.xml.rels', '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet2.xml"/></Relationships>');
  for (const [index, value] of ['first', 'second'].entries()) {
    zip.file(`xl/worksheets/sheet${index + 1}.xml`, `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>document</t></is></c></row><row r="2"><c r="A2" t="inlineStr"><is><t>${value}</t></is></c></row></sheetData></worksheet>`);
  }
  return zip.generateAsync({ type: 'nodebuffer' });
}

it('imports mixed ZIP contents atomically with selected workbook sheets and reports skipped text', async () => {
  const temp = process.env.WORDFLOW_E2E_TEMP_DIR;
  if (!temp) throw new Error('Missing runner-owned temporary directory');
  const dir = await mkdtemp(join(temp, 'mixed-import-'));
  const archive = join(dir, 'corpus.zip');
  const zip = new JSZip();
  zip.file('z.txt', 'whole\nfile');
  zip.file('nested/a.md', '猫😀');
  zip.file('invalid.txt', Buffer.from([0xff]));
  zip.file('.hidden/secret.txt', 'hidden');
  zip.file('__MACOSX/hidden.txt', 'hidden');
  zip.file('nested.zip', 'not expanded');
  zip.file('records.csv', 'id,text\n1,table row\n');
  zip.file('book.xlsx', await workbook());
  await writeFile(archive, await zip.generateAsync({ type: 'nodebuffer' }));
  try {
    await browser.url('/');
    await label('Data file path').setValue(archive);
    await role('button', { name: 'Drop data files or folders here, or click to select' }).click();
    await expect(role('region', { name: 'Choose import contents' })).toBeDisplayed();
    await expect(role('checkbox', { name: 'First', exact: true })).toHaveAttribute('aria-checked', 'true');
    await expect(role('checkbox', { name: 'Second', exact: true })).toHaveAttribute('aria-checked', 'true');
    await role('checkbox', { name: 'First', exact: true }).click();
    await role('button', { name: 'Import selected', exact: true }).click();
    for (const name of ['corpus', 'records', 'book_Second']) {
      await expect(role('button', { name: `Select ${name}`, exact: true })).toBeDisplayed();
    }
    await expect(role('button', { name: 'Select book_First', exact: true })).not.toExist();
    await expect(browser.$('[data-testid="local-file-content"]')).toHaveText(expect.stringContaining('Invalid UTF-8 text'));
    const rows = await projectApi.querySql(baseUrl, [{ sql: 'SELECT file_path, document FROM data.corpus' }]);
    expect(rows.toArray().map((row) => ({ ...row }))).toEqual([
      { file_path: 'nested/a.md', document: '猫😀' },
      { file_path: 'z.txt', document: 'whole\nfile' },
    ]);
    const sheet = await projectApi.querySql(baseUrl, [{ sql: 'SELECT document FROM data.book_Second' }]);
    expect(sheet.getChild('document')?.get(0)).toBe('second');
    await screenshot('loader-mixed-zip.png');
    const folder = join(dir, 'texts');
    await mkdir(folder);
    await writeFile(join(folder, 'note.txt'), 'one whole document');
    await label('Data file path').setValue(folder);
    await role('button', { name: 'Drop data files or folders here, or click to select' }).click();
    await expect(role('button', { name: 'Select texts', exact: true })).toBeDisplayed();
    await expect(role('region', { name: 'Choose import contents' })).not.toExist();
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

for (const theme of ['light-2026', 'dark-2026']) {
  it(`Data Loader imports immediately and keeps source navigation and recent files readable in ${theme}`, async () => {
    const temp = process.env.WORDFLOW_E2E_TEMP_DIR;
    if (!temp) throw new Error('Missing runner-owned temporary directory');
    const dir = await mkdtemp(join(temp, 'loader-'));
    const name = `long_named_text_collection_for_testing_${theme}`;
    const path = join(dir, `${name}.csv`);
    await writeFile(path, 'id,text,author\n1,hello,Alice\n2,world,Bob\n');
    const jsonPath = join(dir, 'research_metadata.json');
    const tsvPath = join(dir, 'research_notes.tsv');
    await writeFile(jsonPath, JSON.stringify([{id:1, title:'Research metadata'}]));
    await writeFile(tsvPath, 'id\ttext\n1\tResearch notes\n');
    try {
      await setTestPreferences({ theme, recentDataFiles: [jsonPath, tsvPath] });
      await stubResponse('/api/project/samples', () => JSON.stringify({ commit: 'a'.repeat(40), schema_version: 1, readmes: [], collections: [{ id: 'sample', name: 'Example text collection', description: 'Text and accompanying metadata.', total_size_bytes: 32000, files: [{ path: 'sample/text.parquet', supported: true, size_bytes: 16000 }, { path: 'sample/metadata.parquet', supported: true, size_bytes: 16000 }] }] }));
      await stubResponse('/api/project/ldaca/size', () => JSON.stringify({ known_bytes: 27686789, file_count: 1, missing_sizes: 0 }));
      await stubResponse('/api/project/ldaca/browse', () => JSON.stringify({ total: 1, items: [{ id: 'example', title: 'Example research corpus', description: 'A collection description with source information available before importing.', license: 'CC BY 4.0', file_formats: ['text/plain'], access: ['Open'], collections: ['Research'], types: ['Dataset'], importable: true }] }));
      await stubResponse('/api/project/ldaca/search', () => JSON.stringify({ items: [{ id: 'example', title: 'Example research corpus', description: 'A collection description with source information available before importing.', license: 'CC BY 4.0', file_formats: ['text/plain'], access: ['Open'], collections: ['Research'], types: ['Dataset'], importable: true }] }));
      await browser.setWindowSize(1600, 1000);
      await browser.url('/');
      await expect(role('tab', { name: 'Files' })).toHaveAttribute('aria-selected', 'true');
      await screenshot(`loader-empty-${theme}.png`);
      await label('Data file path').setValue(path);
      await role('button', { name: 'Drop data files or folders here, or click to select' }).click();
      await expect(role('button', { name: `Select ${name}`, exact: true })).toBeDisplayed();
      await expect(testId('local-import-file')).not.toExist();
      await expect(testId('project-data-overlay')).not.toExist();
      const recent = role('button', { name: `Import ${name}.csv`, exact: true });
      await expect(recent).toHaveText(expect.stringContaining('41 B'));
      expect((await rect(recent)).height).toBeGreaterThan(48);
      await expect(recent.$('img')).toHaveAttribute('src', '/icons/material/table.svg');
      await role('tab', { name: 'Samples' }).click();
      await checked(role('checkbox', { name: 'sample', exact: true }), true);
      await screenshot(`loader-samples-${theme}.png`);
      await role('tab', { name: 'LDaCA', exact: true }).click();
      await role('textbox', { name: 'Search', exact: true }).setValue('example');
      await role('button', { name: 'Search', exact: true }).click();
      await expect(role('article', { name: 'Example research corpus' })).toBeDisplayed();
      await role('button', { name: 'Details', exact: true }).click();
      await role('button', { name: 'Import Example research corpus', exact: true }).click();
      await expect(role('dialog', { name: 'Import collection?', exact: true })).toHaveText(expect.stringContaining('Example research corpus'));
      await expect(role('dialog')).toHaveText(expect.stringContaining('Total file size: 27.7 MB'));
      await screenshot(`loader-ldaca-confirm-${theme}.png`);
      await role('button', { name: 'Cancel', exact: true }).click();
      await expect(role('dialog', { name: 'Import collection?', exact: true })).not.toExist();
      await expect(role('button', { name: 'Import Example research corpus', exact: true })).toBeFocused();
      await screenshot(`loader-ldaca-${theme}.png`);
      await role('button', { name: 'Data Builder', exact: true }).click();
      await role('button', { name: 'Data Loader', exact: true }).click();
      await expect(role('textbox', { name: 'Search', exact: true })).toHaveValue('example');
      await role('tab', { name: 'Files' }).click();
      await expect(recent).toBeDisplayed();
      await recent.click();
      await expect(role('button', {name:`Select ${name}_2`, exact:true})).toBeDisplayed();
      // Both drop destinations use the one window-level drop owner and import directly.
      for (const [index, target] of ['loader', 'graph'].entries()) {
        await browser.$(`[data-project-file-drop="${target}"]`).execute((element, source) => {
          const dataTransfer = new DataTransfer(); dataTransfer.setData('application/x-wordflow-file', String(source));
          element.dispatchEvent(new DragEvent('drop', { bubbles: true, dataTransfer }));
        }, path);
        await expect(role('button', {name:`Select ${name}_${String(index + 3)}`, exact:true})).toBeDisplayed();
      }
      await expect(role('button', {name:`Select ${name}_5`, exact:true})).not.toExist();
      await expect(testId('project-data-overlay')).not.toExist();
      await screenshot(`loader-files-${theme}.png`);
      await press('End', role('separator', { name: 'Resize right panel' }));
      await browser.waitUntil(async () => (await rect(browser.$('[data-project-file-drop="loader"]'))).width < 400);
      await browser.$('main').waitForStable();
      const workspace = browser.$('[data-project-file-drop="loader"]');
      expect(await workspace.execute((element) => element.scrollWidth <= element.clientWidth + 1)).toBe(true);
      await screenshot(`loader-narrow-${theme}.png`);
      await expect(testId('project-data-overlay')).not.toExist();
      await role('tab', { name: 'Samples' }).click();
      await expect(role('checkbox', { name: 'sample', exact: true })).toHaveAttribute('aria-checked', 'true');
      await expect(role('tab', { name: 'Files' })).toBeEnabled();
      await screenshot(`loader-samples-narrow-${theme}.png`);
      await press('ArrowRight', role('tab', { name: 'Samples' }));
      await expect(role('tab', { name: 'LDaCA', exact: true })).toHaveAttribute('aria-selected', 'true');
      await screenshot(`loader-ldaca-narrow-${theme}.png`);
    } finally { await rm(dir, { recursive: true, force: true }); await browser.setWindowSize(1280, 900); }
  });
}

it('accepted import failures stay beside the source form once and Retry recovers atomically', async () => {
  const temp = process.env.WORDFLOW_E2E_TEMP_DIR;
  if (!temp) throw new Error('Missing runner-owned temporary directory');
  const dir = await mkdtemp(join(temp, 'failed-import-'));
  const path = join(dir, 'retry.parquet');
  await writeFile(path, 'This is not a Parquet file.');
  try {
    expectAppError(/parquet/i);
    await browser.url('/');
    await label('Data file path').setValue(path);
    await role('button', { name: 'Drop data files or folders here, or click to select' }).click();
    const error = role('alert', { name: 'Could not import files', exact: true });
    await expect(error).toHaveText(expect.stringContaining('Parquet'));
    await expect(role('button', { name: 'Retry failed outputs' })).toBeEnabled();
    await expect(browser.$('[data-sonner-toast]')).not.toExist();
    expect(await projectApi.graph(baseUrl)).toMatchObject({ nodes: [] });
    await rm(path);
    await projectApi.runSqlScript(baseUrl, `COPY (SELECT 1 AS id, 'Recovered' AS document) TO '${path.replaceAll("'", "''")}' (FORMAT PARQUET)`, 'execute');
    await role('button', { name: 'Retry failed outputs' }).click();
    await expect(role('button', { name: 'Select retry', exact: true })).toBeDisplayed();
    await expect(error).not.toExist();
    await expect(browser.$('[data-sonner-toast]')).not.toExist();
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});


it('LDaCA pages load independently and Previous restores cached collections after a timeout', async () => {
  const items = Array.from({ length: 5 }, (_, i) => ({ id: `collection-${i}`, title: `Collection ${i}`, importable: i !== 4 }));
  await stubResponse('/api/project/ldaca/size', () => JSON.stringify({ known_bytes: 27686789, file_count: 1, missing_sizes: 0 }));
  await stubResponse('/api/project/ldaca/browse', () => JSON.stringify({ items, total: 17 }));
  await browser.url(baseUrl);
  await role('button', { name: 'Data Loader', exact: true }).click();
  await role('tab', { name: 'LDaCA', exact: true }).click();
  await expect(role('article', { name: 'Collection 0' })).toBeDisplayed();
  await expect(role('article', { name: 'Collection 4' })).toBeDisplayed();
  await expect(role('button', { name: 'Import Collection 4', exact: true })).toBeDisabled();
  await expect(role('button', { name: 'Previous', exact: true })).toBeDisabled();
  expect((await rect(role('button', { name: 'Next', exact: true }))).height).toBeGreaterThanOrEqual(40);
  await screenshot('ldaca-first-page.png');
  await clearResponseStubs();
  await stubResponse('/api/project/ldaca/browse', () => JSON.stringify({ error: { code: 'portal_error', message: 'ONI request timed out' } }), 'application/json', 400);
  expectAppError(/ONI request timed out/);
  await role('button', { name: 'Next', exact: true }).click();
  await expect(role('alert', { name: 'Could not load collections' })).toBeDisplayed();
  await role('button', { name: 'Previous', exact: true }).click();
  await expect(role('article', { name: 'Collection 0' })).toBeDisplayed();
  await expect(role('alert', { name: 'Could not load collections' })).not.toExist();
  const card = role('article', { name: 'Collection 0' });
  const last = role('article', { name: 'Collection 4' });
  expect((await rect(role('navigation', { name: 'Collection pages' }))).y).toBeGreaterThan((await rect(last)).y);
  await expect(role('textbox', { name: 'Filter collections' })).not.toExist();
  await expect(role('combobox', { name: 'Search by' })).not.toExist();
  await expect(role('combobox', { name: 'Collection', exact: true })).not.toExist();
  await stubResponse('/api/project/ldaca/size', () => JSON.stringify({ known_bytes: 27686789, file_count: 1, missing_sizes: 0 }));
  let imports = 0;
  await stubResponse('/api/project/ldaca/import', () => {
    imports++;
    return JSON.stringify({ table_names: ['documents'], replaced_paths: [] });
  });
  await role('button', { name: 'Details', exact: true }, card).click();
  expect(imports).toBe(0);
  await role('textbox', { name: 'Search', exact: true }).click();
  const background = (await card.getCSSProperty('background-color')).value;
  await card.moveTo();
  expect((await card.getCSSProperty('background-color')).value).not.toEqual(background);
  await screenshot('ldaca-card-hover.png');
  const title = await rect(card.$('h3'));
  await browser.action('pointer').move({ x: Math.round(title.x + 20), y: Math.round(title.y + title.height / 2) }).down().up().perform();
  await expect(role('dialog', { name: 'Import collection?', exact: true })).toHaveText(expect.stringContaining('Total file size: 27.7 MB'));
  expect(imports).toBe(0);
  await role('button', { name: 'Import collection', exact: true }).click();
  await browser.waitUntil(() => imports === 1);
});
