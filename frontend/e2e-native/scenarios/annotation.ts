import { browser, $, expect } from '@wdio/globals';
import * as projectApi from '@/features/project/api';
import * as objectsApi from '@/features/project/objects';
import * as tasksApi from '@/features/project/tasksApi';
import * as analysesApi from '@/features/tools/common/analysisApi';
import * as annotationApi from '@/features/tools/annotation/api';
import { expectAppError } from '../../e2e-browser/diagnostics';
import type { AnnotationProvider } from './annotationProvider';
import { readResearchData } from './researchData';
import { setAnalysisPaneSize } from '../../e2e-browser/layout';
import {
  addResearchInput,
  chooseColumn,
  prepareResearchVisit,
  withResearchFile,
  researchScreenshot,
  setResearchTheme,
  setAdvanced,
} from './researchData';

/** Real files and imports exercise labels, materialization, typed keys and Codebook review. */
interface AnnotationRow {
  rowid: string;
  text: string | null;
  label: string | null;
  correction: string | null;
  reference: string;
  region: string;
  count: number;
}
async function sourceRows(base: string, source: string) {
  return (
    await projectApi.querySql(base, [
      { sql: `SELECT * FROM data.${ objectsApi.identifier(source)} ORDER BY count` },
    ])
  )
    .toArray()
    .map((r: Record<string, unknown>) => ({ ...r, count: Number(r.count) }));
}
export async function annotationManualScenario(base: string) {
  const original = await readResearchData<AnnotationRow>('annotation-documents.json');
  await prepareResearchVisit();
  await withResearchFile('annotation-documents.json', 'annotation_docs', async () => {
    await withResearchFile('annotation-codebook.json', 'annotation_codes', async () => {
      await $('button=Annotation').click();
      const request = $('[aria-label="Annotation request"]');
      await addResearchInput(request, 'annotation_docs');
      const document = request.$('[aria-label^="Document column"]');
      if (await document.isExisting()) {
        await chooseColumn((await document.getAttribute('aria-label')) ?? '', 'text', request);
      }
      const materialize = request.$('button=Materialise in place');
      if (await materialize.isExisting()) await materialize.click();
      await chooseColumn('Annotation column', 'label', request);
      await setAdvanced(request, true);
      await chooseColumn('Correction column', 'correction', request);
      await addResearchInput(request.$('[data-input-destination]:has([aria-label="Codebook controls"])'), 'annotation_codes');
      await chooseColumn('Code column', 'code', request);
      await chooseColumn('Description column', 'description', request);
      await researchScreenshot('annotation-setup-cards', request);
      await request.$('button=Start').waitForEnabled();
      await request.$('button=Start').click();
      const review = $('[aria-label="Manual Annotation"]');
      const label = () => review.$('[role="combobox"][aria-label="Edit label"]');
      await expect(label()).toHaveText('obsolete (not in current Codebook)');
      await label().click();
      await $('[role="option"]=B').click();
      await expect(label()).toHaveText('B');
      await review.$('[aria-label="Go to next page"]').click();
      await review.$('[aria-label="Go to previous page"]').click();
      await expect(label()).toHaveText('B');
      await $('button=Frequency').click();
      await $('[role="alertdialog"]').$('button=Stay').click();
      await expect(label()).toHaveText('B');
      expect(await sourceRows(base, 'annotation_docs')).toEqual(original);
      await researchScreenshot('annotation-manual-light', review);
      await review.$('button=Save').click();
      await review.waitForExist({ reverse: true });
      expect(await sourceRows(base, 'annotation_docs')).toEqual(
        original.map((r, i) => (i === 0 ? { ...r, label: 'B' } : r)),
      );
      await request.$('button=Start').click();
      await expect(label()).toHaveText('B');
      await request.$('button=Close').click();
      await review.waitForExist({ reverse: true });
      await setResearchTheme(true);
      await request.$('button=Start').click();
      await researchScreenshot('annotation-manual-dark', review);
      await setAnalysisPaneSize('narrow');
      await researchScreenshot('annotation-manual-narrow-dark', review);
      expect(
        await review.execute((element) => element.scrollWidth <= element.clientWidth + 1),
      ).toBe(true);
      await setAnalysisPaneSize('normal');
      await label().click();
      await $('[role="option"]=None').click();
      await review.$('button=Cancel').click();
      await review.waitForExist({ reverse: true });
      await setResearchTheme(false);
      await browser.refresh();
      await $('button=Annotation').click();
      await expect(request.$('[aria-label="Annotation column"]')).toHaveText('label');
      await expect(review).not.toExist();
      expect(await sourceRows(base, 'annotation_docs')).toEqual(
        original.map((r, i) => (i === 0 ? { ...r, label: 'B' } : r)),
      );
    });
  });
}

export async function annotationAiScenario(base: string, provider?: AnnotationProvider) {
  const endpoint = provider?.endpoint;
  const original = await readResearchData<AnnotationRow>('annotation-documents.json');
  await prepareResearchVisit();
  const sourceName = endpoint ? 'annotation_ai_docs' : 'annotation_apple_docs';
  const codebookName = endpoint ? 'annotation_ai_codes' : 'annotation_apple_codes';
  await withResearchFile('annotation-documents.json', sourceName, async () => {
    await withResearchFile('annotation-codebook.json', codebookName, async () => {
      await $('button=Annotation').click();
      const selectedTab = '[aria-label="Annotation analyses"] [role="tab"][aria-selected="true"]';
      const previousTab = await $(selectedTab).getText();
      await $('[aria-label="Annotation analyses"] button[aria-label="New tab"]').click();
      await browser.waitUntil(async () => (await $(selectedTab).getText()) !== previousTab);
      const request = $('[aria-label="Annotation request"]');
      await addResearchInput(request, sourceName);
      const document = request.$('[aria-label^="Document column"]');
      if (await document.isExisting())
        await chooseColumn((await document.getAttribute('aria-label')) ?? '', 'text', request);
      const materialize = request.$('button=Materialise in place');
      if (await materialize.isExisting()) await materialize.click();
      await chooseColumn('Annotation column', 'label', request);
      await setAdvanced(request, true);
      await chooseColumn('Correction column', 'correction', request);
      await addResearchInput(request.$('[data-input-destination]:has([aria-label="Codebook controls"])'), codebookName);
      await chooseColumn('Code column', 'code', request);
      await chooseColumn('Description column', 'description', request);
      await request.$('[role="tab"]=AI').click();
      const parameters = $('[aria-label="AI Annotation parameters"]');
      if (endpoint) {
        await parameters.$('button=Manage connections').click();
        await $('button=Add connection').click();
        const dialog = $('//div[@role="dialog"][.//h2[text()="New AI connection"]]');
        await dialog.$('[aria-label="Connection name"]').setValue('Synthetic provider');
        await chooseColumn('Provider', 'custom', dialog);
        await dialog.$('[aria-label="API endpoint"]').setValue(endpoint);
        await chooseColumn('Credential', 'No key / remove key', dialog);
        await dialog.$('button=Save').click();
        await dialog.waitForExist({ reverse: true });
        await $('//div[@role="dialog"][.//h2[text()="Settings"]]').$('button=Close').click();
        await chooseColumn('AI connection', 'Synthetic provider', parameters);
        await parameters.$('[aria-label="AI model name"]').setValue('synthetic-annotation');
        const book = { source: { schema: 'data', name: codebookName }, code: 'code', description: 'description' };
        const materializeCodebook = request.$('button=Materialise Codebook in place');
        if (await materializeCodebook.isExisting()) await materializeCodebook.click();
        const editCodebook = request.$('button=Edit Codebook');
        await editCodebook.waitForEnabled();
        const shortWindowCheck = browser.capabilities.browserName === 'chrome';
        const codebookTable = `data.${objectsApi.identifier(codebookName)}`;
        const changes = { objects: [{ schema: 'data' as const, name: codebookName }] };
        if (shortWindowCheck) {
          await projectApi.executeSql(base, [{
            sql: `INSERT INTO ${codebookTable} (code, description) SELECT 'Layout check ' || i, repeat('Long code description. ', 8) FROM range(12) r(i)`,
          }], changes);
        }
        const originalCodes = await annotationApi.annotationCodebook(base, book);
        await editCodebook.click();
        const editor = $('[role="dialog"]:has([aria-label="Codebook editor"])');
        await editor.waitForDisplayed();
        await editor.$('button=AI Code Designer').click();
        await editor.$('textarea').setValue('Which policy areas are discussed?');
        const design = editor.$('button=Design Codebook');
        await design.waitForEnabled();
        if (shortWindowCheck) {
          const viewport = await browser.execute(() => ({ width: innerWidth, height: innerHeight }));
          await browser.setViewport({ width: 1280, height: 600 });
          try {
            await editor.$('summary=Advanced').click();
            await design.scrollIntoView({ block: 'center' });
            await expect(design).toBeDisplayedInViewport();
            await expect(editor.$('button=Save')).toBeDisplayedInViewport();
            await expect(editor.$('button=Cancel')).toBeDisplayedInViewport();
            await expect(editor.$('[aria-label="Edit code"]')).toBeDisplayedInViewport();
            expect(await editor.execute((element) => {
              const box = element.getBoundingClientRect();
              return box.top >= 0 && box.bottom <= innerHeight;
            })).toBe(true);
            await editor.$('summary=Advanced').scrollIntoView({ block: 'center' });
            await editor.$('summary=Advanced').click();
          } finally {
            await browser.setViewport(viewport);
          }
        }
        if (provider) {
          provider.setDesignMode('hold');
          await design.click();
          await browser.waitUntil(() => provider.designs() === 1);
          await editor.$('button=Stop').click();
          await expect(editor).toHaveText(expect.stringContaining('Code design stopped.'));
          await design.waitForEnabled();
          provider.release();
          provider.setDesignMode('invalid');
          expectAppError(/The model returned an invalid Codebook/);
          await design.click();
          await editor.$('[role="alert"][aria-label="Could not design or stage the Codebook"]').waitForDisplayed();
          await expect(editor.$('[aria-label="Generated codes"]')).not.toExist();
          provider.setDesignMode('success');
        }
        await design.click();
        await expect(editor.$('[aria-label="Generated codes"]')).toHaveText(expect.stringContaining('Transport'));
        await editor.$('button=Use draft').click();
        await $('[role="alertdialog"]').$('button=Replace codes').click();
        await expect(editor).toHaveText(expect.stringContaining('Draft added to the editor'));
        expect(await annotationApi.annotationCodebook(base, book)).toEqual(originalCodes);
        await editor.$('button=Close').click();
        await $('[role="alertdialog"]').$('button=Stay').click();
        await expect(editor).toBeDisplayed();
        await editor.$('button=Close').click();
        await $('[role="alertdialog"]').$('button=Discard').click();
        await editor.waitForExist({ reverse: true });
        expect(await annotationApi.annotationCodebook(base, book)).toEqual(originalCodes);
        expect(provider?.designs()).toBe(3);
        if (shortWindowCheck) {
          await projectApi.executeSql(base, [{
            sql: `DELETE FROM ${codebookTable} WHERE code LIKE 'Layout check %'`,
          }], changes);
        }

      } else {
        await chooseColumn('AI connection', 'Apple Foundation Models (on-device)', parameters);
      }
      await setAdvanced(parameters, true);
      const exampleInput = parameters.$('[data-input-destination]:has([aria-label="Examples controls"])');
      await addResearchInput(exampleInput, sourceName);
      await chooseColumn('Example text column', 'text', exampleInput);
      await chooseColumn('Example label column', 'reference', exampleInput);
      await researchScreenshot('annotation-ai-example-card', parameters);
      await exampleInput.$(`[aria-label=${JSON.stringify(`Remove ${sourceName}`)}]`).click();
      await expect(exampleInput).toHaveText(expect.stringContaining('Leave empty for zero-shot annotation'));
      if (provider) {
        await parameters.$('label*=Rows per request').$('input').setValue('7');
        await parameters.$('label*=Retries per request').$('input').setValue('1');
        const concurrency = parameters.$('label*=Concurrent requests').$('input');
        await expect(concurrency).toHaveValue('2');
        // Keep the provider's native Custom default. setValue can append to a controlled number input.

      }
      await setAnalysisPaneSize('narrow');
      await researchScreenshot('annotation-ai-parameters-narrow', parameters);
      expect(
        await parameters.execute((element) => element.scrollWidth <= element.clientWidth + 1),
      ).toBe(true);
      await setAnalysisPaneSize('normal');
      await setAdvanced(parameters, false);
      await parameters.$('button=Preview').click();
      const preview = $('[aria-label="Annotation Preview"]');
      await preview.$('th*=Prediction').waitForDisplayed({ timeout: 60000 });
      const predictions = await preview
        .$('tbody')
        .$$('tr')
        .map((row) => row.$('td:first-child').getText());
      expect(predictions.length).toBe(10);
      expect(predictions.filter((value) => !['A', 'B', 'None'].includes(value))).toEqual([]);
      if (provider) {
        expect(predictions).toEqual(
          original.slice(0, 10).map((r) => (r.text?.includes('transport') ? 'B' : 'None')),
        );
        expect(await sourceRows(base, sourceName)).toEqual(original);
        const before = provider.requests();
        await preview.$('[aria-label="Go to next page"]').click();
        await browser.waitUntil(() => provider.requests() > before);
        await preview.$('th*=Prediction').waitForDisplayed();
        await preview.$('[aria-label="Go to previous page"]').click();
        await browser.waitUntil(() => provider.requests() > before + 1);
        await preview.$('th*=Prediction').waitForDisplayed();
        expect(await sourceRows(base, sourceName)).toEqual(original);
      }
      await preview.$('button=Edit corrections').click();
      const correction = preview.$('[aria-label="Edit correction"]');
      await correction.waitForEnabled();
      await correction.click();
      await $('[role="option"]=B').click();
      await expect(preview).toHaveText(expect.stringContaining('Includes unsaved changes'));
      await parameters.$('button=Clear results').click();
      await expect(preview).toHaveText(expect.stringContaining('correction draft is retained'));
      await preview.$('button=Save').click();
      await preview.waitForExist({ reverse: true });
      const corrected = original.map((r, i) => (i === 0 ? { ...r, correction: 'B' } : r));
      if (provider) {
        expect(await sourceRows(base, sourceName)).toEqual(corrected);
        await chooseColumn('Annotation processing', 'Only rows without annotation', parameters);
        await setAdvanced(parameters, true);
        await expect(parameters.$('label*=Rows per request').$('input')).toHaveValue('7');
      }
      await parameters.$('button=Run').click();
      const fill = $('[role="alertdialog"]');
      await expect(fill).toHaveText(expect.stringContaining('Existing nonblank labels will be kept.'));
      await fill.$('button=Cancel').click();
      expect(await sourceRows(base, sourceName)).toEqual(corrected);
      await parameters.$('button=Run').click();
      await $('[role="alertdialog"]').$('button=Fill empty rows').click();
      const results = $('[aria-label="Annotation Results"]');
      await results.waitForDisplayed({ timeout: 90000 });
      await results.$('p*=Historical Run:').waitForDisplayed({ timeout: 90000 });
      if (provider) {
        const predict = (row: AnnotationRow) => (row.text?.includes('transport') ? 'B' : null);
        const missing = corrected.map((r) =>
          r.text?.trim() && !r.label?.trim() ? { ...r, label: predict(r) } : r,
        );
        expect(await sourceRows(base, sourceName)).toEqual(missing);
        provider.setMode('partial');
        await chooseColumn('Annotation processing', 'All rows', parameters);
        const partialStart = provider.requests();
        await parameters.$('button=Run').click();
        await $('[role="alertdialog"]').$('button=Annotate all eligible rows').click();
        await browser.waitUntil(() => provider.requests() > partialStart);
        await browser.waitUntil(async () =>
          (await tasksApi.getTasks(base)).tasks.every((t) => t.finished_at !== null),
        );
        const completed = corrected.map((r) => (r.text?.trim() ? { ...r, label: predict(r) } : r));
        expect(await sourceRows(base, sourceName)).toEqual(
          completed.map((r, i) => (i === 11 ? { ...r, label: original[i]?.label } : r)),
        );
        const partial = (await analysesApi.listTabs(base, undefined, 'annotation')).find(
          (t) => t.analysis?.has_result,
        )?.analysis;
        if (!partial) throw new Error('Missing partial report');
        const partialResult = await annotationApi.getAnnotationResult(base, partial.id);
        if (!partialResult) throw new Error('Partial Annotation report has no saved output');
        const partialReport = partialResult.report;
        expect([partialReport.processed, partialReport.skipped, partialReport.failed]).toEqual([
          35, 3, 1,
        ]);
        await expect(parameters.$('button=Rerun')).toHaveAttribute('aria-disabled', 'false');
        provider.setMode('success');
        const before = provider.calls.length;
        await parameters.$('button=Rerun').click();
        await $('[role="alertdialog"]').$('button=Annotate all eligible rows').click();
        await browser.waitUntil(() => provider.calls.length > before);
        await browser.waitUntil(async () =>
          (await tasksApi.getTasks(base)).tasks.every((t) => t.finished_at !== null),
        );
        expect(await sourceRows(base, sourceName)).toEqual(completed);
        expect(provider.calls.slice(before).flat().sort()).toEqual(
          [...new Set(original.flatMap((r) => (r.text?.trim() ? [r.text] : [])))].sort(),
        );
        expect(provider.calls.slice(before).every((batch) => batch.length <= 7)).toBe(true);
        expect(provider.peak()).toBeLessThanOrEqual(2);
        const tab = (await analysesApi.listTabs(base, undefined, 'annotation')).find(
          (t) => t.analysis?.has_result,
        );
        if (!tab?.analysis) throw new Error('Missing completed Annotation');
        const saved = await annotationApi.getAnnotationResult(base, tab.analysis.id);
        if (!saved) throw new Error('Completed Annotation analysis has no saved output');
        expect(saved.request).toHaveProperty('inference.concurrency', 2);
        const report = saved.report;
        expect([report.processed, report.skipped, report.failed]).toEqual([36, 3, 0]);
      }
      await expect(parameters.$('button=Run')).toHaveAttribute('aria-disabled', 'false');
      await results.$('button=Captured Codebook and examples').click();
      const context = results.$('[aria-label="Captured inference context"]');
      await expect(context.$('table')).toHaveText(expect.stringContaining('Description'));
      await context.$('summary=Raw JSON').click();
      await expect(context.$('pre')).toHaveText(expect.stringContaining('description'));
      await researchScreenshot('annotation-ai-light', results);
      await setResearchTheme(true);
      await researchScreenshot('annotation-ai-dark', results);
      await setResearchTheme(false);
      await parameters.$('button=Clear results').click();
      await results.waitForExist({ reverse: true });
      await expect(parameters.$('button=Run')).toHaveAttribute('aria-disabled', 'false');
      if (provider) {
        await setAdvanced(parameters, true);
        await expect(parameters.$('label*=Concurrent requests').$('input')).toHaveValue('2');
        await setAdvanced(parameters, false);
        const savedRows = await sourceRows(base, sourceName);
        provider.setMode('authentication');
        expectAppError(/HTTP 401: Check the connection API key/);
        const tasksBefore = new Set((await tasksApi.getTasks(base)).tasks.map((task) => task.id));
        const before = provider.requests();
        await parameters.$('button=Run').click();
        await $('[role="alertdialog"]').$('button=Annotate all eligible rows').click();
        await browser.waitUntil(() => provider.requests() > before);
        await browser.waitUntil(async () =>
          (await tasksApi.getTasks(base)).tasks.some(
            (t) => t.error?.code === 'annotation_provider_authentication_failed',
          ),
        );
        const authenticationTasks = (await tasksApi.getTasks(base)).tasks.filter((task) => !tasksBefore.has(task.id));
        expect(provider.requests() - before).toBeLessThanOrEqual(2);
        expect(authenticationTasks).toHaveLength(1);
        expect(await sourceRows(base, sourceName)).toEqual(savedRows);
        const failed = (await analysesApi.listTabs(base, undefined, 'annotation')).find((t) => t.analysis);
        expect(failed?.analysis?.has_result).toBe(false);
        expect(failed?.analysis?.request).toHaveProperty('processing', 'all');
        await expect(results).not.toExist();
        provider.setMode('hold');
        const start = provider.requests();
        await expect(parameters.$('button=Run')).toHaveAttribute('aria-disabled', 'false');
        await parameters.$('button=Run').click();
        await $('[role="alertdialog"]').$('button=Annotate all eligible rows').click();
        await browser.waitUntil(() => provider.requests() > start);
        await expect(parameters.$('button=Run')).toHaveAttribute('aria-disabled', 'true');
        const active = (await tasksApi.getTasks(base)).tasks.find((t) => t.finished_at === null);
        if (!active) throw new Error('Held Annotation task is not active');
        await $('[aria-label="Analysis progress"]').$('button=Cancel').click();
        await browser.waitUntil(async () =>
          (await tasksApi.getTasks(base)).tasks.some(
            (t) => t.id === active.id && ['cancelling', 'cancelled'].includes(t.state),
          ),
        );
        provider.release();
        await browser.waitUntil(async () =>
          (await tasksApi.getTasks(base)).tasks.some(
            (t) => t.id === active.id && t.state === 'cancelled',
          ),
        );
        expect(await sourceRows(base, sourceName)).toEqual(savedRows);
        await expect(results).not.toExist();
        await expect(parameters.$('button=Run')).toHaveAttribute('aria-disabled', 'false');

        await request.$('[role="tab"]=Manual').click();
        const editCodebook = request.$('button=Edit Codebook');
        await editCodebook.waitForEnabled();
        await editCodebook.click();
        const editor = $('[role="dialog"]:has([aria-label="Codebook editor"])');
        await editor.waitForDisplayed();
        await editor.$('button=AI Code Designer').click();
        await expect(editor.$('textarea')).toHaveValue('Which policy areas are discussed?');
        await editor.$('button=Design Codebook').click();
        await editor.$('button=Use draft').waitForEnabled();
        await editor.$('button=Use draft').click();
        await $('[role="alertdialog"]').$('button=Replace codes').click();
        await expect(editor).toHaveText(expect.stringContaining('Draft added to the editor'));
        const codes = editor.$$('[aria-label="Edit code"]');
        await codes[1]!.setValue('Transport');
        await editor.$('button=Close').click();
        expectAppError(/duplicated/i);
        await $('[role="alertdialog"]').$('button=Save').click();
        await $('[role="alertdialog"]').$('button=Stay').waitForEnabled();
        await $('[role="alertdialog"]').$('button=Stay').click();
        await expect(codes[1]!).toHaveValue('Transport');
        await codes[1]!.setValue('Housing');
        await editor.$('button=Close').click();
        await $('[role="alertdialog"]').$('button=Save').click();
        await editor.waitForExist({ reverse: true });
        const updated = await projectApi.querySql(base, [
          { sql: `SELECT code, retained FROM data.${objectsApi.identifier(codebookName)} ORDER BY rowid` },
        ]);
        expect(updated.toArray().map((row: Record<string, unknown>) => [row.code, row.retained])).toEqual([
          ['Transport', 'first'], ['Housing', 'second'], ['Other', null],
        ]);
      }
    });
  });
}
