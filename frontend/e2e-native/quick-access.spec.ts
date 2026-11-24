import { browser, $, expect } from '@wdio/globals';
import { it } from 'mocha';

it('the native titlebar opens quick access and restores tab navigation through back and forward', async () => {
  const { url } = await browser.tauri.execute(({ core }) => core.invoke('get_backend_status') as Promise<{ url: string }>);
  const created = await fetch(`${url}/api/project/tabs`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ kind: 'annotation', name: 'AN-1' }) });
  if (!created.ok) throw new Error(await created.text());
  await browser.refresh();
  const trigger = $('button[aria-label="Open quick access"]');
  await expect(trigger).toHaveAttribute('data-tauri-drag-region', 'false');
  await trigger.click();
  const input = $('input[aria-label="Search quick access"]');
  await expect(input).toBeDisplayed();
  await input.setValue('AN-1');
  await $('[role="option"]=Annotation ▸ AN-1').click();
  const location = $('nav[aria-label="Current location"]');
  await expect(location).toHaveAttribute('title', 'Untitled ▸ Annotation ▸ AN-1');
  await $('button[aria-label="Go back"]').click();
  await expect(location).toHaveAttribute('title', 'Untitled ▸ Data Loader');
  await $('button[aria-label="Go forward"]').click();
  await expect(location).toHaveAttribute('title', 'Untitled ▸ Annotation ▸ AN-1');
  await trigger.click();
  await expect($('[role="dialog"]')).toBeDisplayed();
  await browser.waitUntil(async () => Number((await $('[role="dialog"]').getCSSProperty('opacity')).value) === 1);
  const geometry = await browser.execute(() => {
    const bar = document.querySelector('nav[aria-label="Current location"]')!.getBoundingClientRect();
    const label = document.querySelector('[data-testid="quick-access-location"]')!.getBoundingClientRect();
    const settings = document.querySelector('button[aria-label="Open settings"]')!.getBoundingClientRect();
    return { barCenter: bar.x + bar.width / 2, labelCenter: label.x + label.width / 2, viewportCenter: innerWidth / 2, settingsRight: settings.right, viewportRight: innerWidth };
  });
  expect(Math.abs(geometry.barCenter - geometry.viewportCenter)).toBeLessThan(2);
  expect(Math.abs(geometry.labelCenter - geometry.barCenter)).toBeLessThan(2);
  expect(Math.abs(geometry.settingsRight - (geometry.viewportRight - 8))).toBeLessThan(2);
  await browser.saveScreenshot(`${process.env.WORDFLOW_E2E_OUTPUT_DIR}/titlebar-native-overlay.png`);
  await browser.keys('Escape');
  await expect($('[role="dialog"]')).not.toExist();
});
