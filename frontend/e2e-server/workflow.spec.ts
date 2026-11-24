import { $, browser, expect } from '@wdio/globals';
import { resolve } from 'node:path';
import { it } from 'mocha';
const base='http://127.0.0.1:3237';
it('manages real research files and projects through the native server', async () => {
  await fetch(`${base}/api/preferences`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ guidance: { enabled: false }, theme: 'light-2026' }) });
  await browser.url(`${base}/`);
  await $('button=New project').click();
  await expect($('h2=Welcome to Wordflow')).not.toExist();
  await expect($('button=Project & Data')).toBeDisplayed();
  const uploaded=await browser.uploadFile(resolve('e2e/fixtures/data/community-survey.csv'));
  await $('input[aria-label="Choose data files"]').addValue(uploaded);
  await expect($('[role="tab"]=Files')).toBeDisplayed();
  await expect($('[data-id="community-survey"]')).toExist();
  await $('input[aria-label="Choose data files"]').addValue(uploaded);
  await expect($('[role="dialog"]')).toHaveText(expect.stringContaining('already exists on the server'));
  await $('[aria-label="New upload name"]').setValue('survey-copy.csv');
  await $('[role="dialog"]').$('button=Continue').click();
  await expect($('[data-id="survey-copy"]')).toExist();
  await $('button=Project & Data').click();
  await $('[role="dialog"]').$('input[aria-label="Upload data files"]').addValue(uploaded);
  const managerImport = $('button[aria-label="Import community-survey_2.csv into current project"]');
  await expect(managerImport).toBeDisplayed();
  await expect($('[data-id="community-survey_2"]')).not.toExist();
  await managerImport.click();
  await expect($('[data-id="community-survey_2"]')).toExist();
  await $('[aria-label="Current project actions"]').click(); await $('[role="menuitem"]=Rename…').click();
  await $('input[placeholder="My research.wfpj"]').setValue('Research 文本');
  await $('button=Rename').click();
  await $('[role="dialog"]').$('button=Close').click();
  await expect($('[aria-label="Current location"]')).toHaveText(expect.stringContaining('Research 文本'));
  await $('button=Project & Data').click(); await $('[role="dialog"]').$('button=New project').click();
  await expect($('[aria-label="Current location"]')).toHaveText(expect.stringContaining('Untitled'));
  await $('button=Project & Data').click();
  await $('[aria-label="Open Research 文本.wfpj"]').click();
  await expect($('[aria-label="Current location"]')).toHaveText(expect.stringContaining('Research 文本'));
  await expect($('[data-id="community-survey"]')).toExist();
  await browser.refresh();
  await expect($('[data-id="community-survey"]')).toExist();
  await browser.setWindowSize(800,900);
  await $('button=Project & Data').click();
  await expect($('[role="dialog"]')).toBeDisplayed();
  await expect($('[aria-label="Actions for community-survey.csv"]')).toExist();
  await browser.saveScreenshot(resolve('.tmp/wdio/server/narrow-library.png'));
  await $('[role="dialog"]').$('button=Close').click();
  await browser.setWindowSize(1280,900);
  await expect($('[data-sonner-toast][data-type="error"]')).not.toExist();
});

it('keeps the shared Files interface readable across themes and narrow panes', async () => {
  for (const theme of ['light-2026', 'dark-2026']) {
    await fetch(`${base}/api/preferences`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ guidance: { enabled: false }, theme }) });
    await browser.refresh();
    await expect($('[role="tab"]=Files')).toBeDisplayed();
    for (const width of [1600, 800]) {
      await browser.setViewport({ width, height: 1000 });
      await expect($('button=Drop data files or folders here, or click to select')).toBeDisplayed();
      const content = $('[data-testid="local-file-content"]');
      expect(await content.execute((element) => element.scrollWidth <= element.clientWidth + 1)).toBe(true);
      await browser.saveScreenshot(resolve(`.tmp/wdio/server/loader-${theme}-${width}.png`));
    }
  }
});
