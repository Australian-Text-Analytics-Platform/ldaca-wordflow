import { browser, $, expect } from '@wdio/globals';
import { it } from 'mocha';
import { resolve } from 'node:path';
import * as projectApi from '@/features/project/api';
import { directInputsAndBuilder, explicitSavedRequestReset } from './scenarios/modularity';
async function base() {
  return (await browser.tauri.execute(({ core }) => core.invoke('get_backend_status') as Promise<{ url: string }>)).url;
}
it('native input destinations and one-way builder preserve tool drafts', async () => {
  // The embedded driver synthesizes neither dblclick nor keyboard button
  // activation. Native checks use pointer buttons; Chrome checks both gestures.
  await directInputsAndBuilder(await base(), async () => {
    await $('[data-id="mod_input"] [tabindex="0"]').execute(element => element.focus());
    const add = $('[aria-label="Add to tool"]');
    await add.waitForDisplayed();
    await add.waitForEnabled();
    await add.click();
  }, 'pointer');
});
it('native Frequency requires explicit reset and preserves saved JSON until Run', async () => {
  await explicitSavedRequestReset(await base());
});

it('native input masks replace the destination dialog', async () => {
  await projectApi.executeSql(await base(), [
    { sql: "CREATE TABLE data.mask_input AS SELECT 1 AS id, 'Example' AS text" },
    { sql: "INSERT INTO wordflow.nodes(table_name) VALUES ('mask_input')" },
  ], { all: true });
  await browser.refresh();
  await $('button[aria-label="Data Builder"]').click();
  await $('#preprocessing-tab-join').click();
  await browser.keys('Enter');
  const add = async () => {
    await $('[data-id="mask_input"] [tabindex="0"]').execute(element => element.focus());
    await $('[aria-label="Add to tool"]').click();
  };
  const left = () => $('button[aria-label="Add data block here: Left input"]');
  const right = () => $('button[aria-label="Add data block here: Right input"]');
  await add();
  await expect(left()).toBeDisplayed();
  await expect(right()).toBeDisplayed();
  await expect($('[role="dialog"]')).not.toExist();
  await browser.saveScreenshot(resolve(process.env.WORDFLOW_E2E_OUTPUT_DIR ?? '.tmp/wdio/native-debug', 'join-input-masks.png'));
  await browser.keys('Escape');
  await expect($('[data-input-choice]')).not.toExist();
  await add();
  await left().click();
  await expect($('label=Left input (1/1)')).toBeDisplayed();
  await add();
  await expect(left()).not.toExist();
  await expect(right()).toBeDisplayed();
  await right().click();
  await expect($('label=Right input (1/1)')).toBeDisplayed();
  await expect($('[data-input-choice]')).not.toExist();
});
