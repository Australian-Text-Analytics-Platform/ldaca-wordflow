import { browser, expect } from '@wdio/globals';
import { it } from 'mocha';
import { post, role, press, screenshot, rect } from './fixtures';

async function seed() {
  for (const [kind, name] of [['annotation', 'AN-1'], ['frequency', 'AN-1'], ['scatter', 'Scatter study']]) {
    const response = await post('/api/project/tabs', { kind, name });
    if (!response.ok) throw new Error(await response.text());
  }
  const response = await post('/api/project/sql', { response: 'command', script: "CREATE TABLE data.visible_corpus AS SELECT 'A document' AS text; CREATE TABLE data.hidden_source AS SELECT 'Hidden' AS text; INSERT INTO wordflow.nodes(table_name,visible) VALUES ('visible_corpus',true),('hidden_source',false)" });
  if (!response.ok) throw new Error(await response.text());
}
const trigger = () => role('button', { name: 'Open quick access', exact: true });
const input = () => role('combobox', { name: 'Search quick access', exact: true });
async function choose(query: string, name: string) {
  await trigger().click();
  await input().setValue(query);
  await role('option', { name, exact: true }).click();
}

it('the titlebar overlay searches tabs, tools and visible blocks and records tool/tab history', async () => {
  await seed();
  await browser.url('/');
  await expect(role('button', { name: 'Go back', exact: true })).toBeDisabled();
  await choose('Annotation*AN-1', 'Annotation ▸ AN-1');
  await expect(role('heading', { name: 'Annotation', exact: true })).toBeDisplayed();
  await choose('Scatter study', 'Scatter ▸ Scatter study');
  await expect(role('navigation', { name: 'Current location', exact: true })).toHaveAttribute('title', 'Untitled ▸ Plots ▸ Scatter ▸ Scatter study');
  await role('button', { name: 'Go back', exact: true }).click();
  await expect(role('navigation', { name: 'Current location', exact: true })).toHaveAttribute('title', 'Untitled ▸ Annotation ▸ AN-1');
  await role('button', { name: 'Go forward', exact: true }).click();
  await expect(role('navigation', { name: 'Current location', exact: true })).toHaveAttribute('title', 'Untitled ▸ Plots ▸ Scatter ▸ Scatter study');
  await role('button', { name: 'Go back', exact: true }).click();
  await trigger().click();
  await role('tab', { name: 'Data Blocks', exact: true }).click();
  await expect(role('option', { name: 'hidden_source', exact: true })).not.toExist();
  await role('option', { name: 'visible_corpus', exact: true }).click();
  await expect(role('button', { name: 'Close preview', exact: true })).toBeDisplayed();
  await expect(role('navigation', { name: 'Current location', exact: true })).toHaveAttribute('title', 'Untitled ▸ Annotation ▸ AN-1');
  await expect(role('button', { name: 'Go forward', exact: true })).toBeEnabled();
  await trigger().click();
  await role('tab', { name: 'Tools', exact: true }).click();
  await input().setValue('Data Builder');
  await role('option', { name: 'Data Builder', exact: true }).click();
  await expect(role('navigation', { name: 'Current location', exact: true })).toHaveAttribute('title', 'Untitled ▸ Data Builder');
  await expect(role('button', { name: 'Go forward', exact: true })).toBeDisabled();
});

it('centers long titlebar text and presents a top-center overlay in both themes and narrow windows', async () => {
  await seed();
  await browser.url('/');
  for (const width of [1280, 700]) {
    await browser.setViewport({ width, height: 900 });
    for (const theme of ['light-2026', 'dark-2026']) {
      await browser.execute((value) => {
        document.documentElement.setAttribute('data-theme', value);
        document.documentElement.style.colorScheme = value.startsWith('dark') ? 'dark' : 'light';
      }, theme);
      const bar = await rect(role('navigation', { name: 'Current location', exact: true }));
      const title = await rect(browser.$('[data-testid="quick-access-location"]'));
      const back = await rect(role('button', { name: 'Go back', exact: true }));
      const settings = await rect(role('button', { name: 'Open settings', exact: true }));
      expect(Math.abs(settings.x + settings.width - (width - 8))).toBeLessThan(2);
      expect(Math.abs(bar.x + bar.width / 2 - width / 2)).toBeLessThan(2);
      expect(Math.abs(title.x + title.width / 2 - (bar.x + bar.width / 2))).toBeLessThan(2);
      expect(back.x + back.width).toBeLessThan(bar.x);
      await expect(trigger()).toHaveAttribute('data-tauri-drag-region', 'false');
      await trigger().click();
      const overlay = role('dialog', { name: 'Quick access', exact: true });
      await expect(input()).toBeFocused();
      await expect(role('tab', { name: 'All', exact: true })).toHaveAttribute('aria-selected', 'true');
      const bounds = await rect(overlay);
      expect(bounds.y).toBeLessThanOrEqual(bar.y);
      expect(bounds.y + bounds.height).toBeGreaterThan(bar.y + bar.height);
      expect(bounds.x).toBeLessThanOrEqual(bar.x + 1);
      expect(bounds.x + bounds.width).toBeGreaterThanOrEqual(bar.x + bar.width - 1);
      expect(bounds.width).toBeLessThanOrEqual(600);
      expect(Math.abs(bounds.x + bounds.width / 2 - width / 2)).toBeLessThan(2);
      await screenshot(`quick-access-${theme}-${width}.png`);
      await press('Escape');
      await expect(trigger()).toBeFocused();
      await trigger().click();
      const nextBounds = await rect(role('dialog', { name: 'Quick access', exact: true }));
      await browser.action('pointer').move({ x: Math.round(width / 2), y: Math.round(nextBounds.y + nextBounds.height + 25) }).down().up().perform();
      await expect(role('dialog', { name: 'Quick access', exact: true })).not.toExist();
    }
  }
});

it('keeps a long breadcrumb centered and ellipsized with history controls available', async () => {
  const name = 'Research annotations with a deliberately long title across several corpora and project sessions';
  const response = await post('/api/project/tabs', { kind: 'annotation', name });
  if (!response.ok) throw new Error(await response.text());
  await browser.url('/');
  await choose('deliberately long', `Annotation ▸ ${name}`);
  await expect(role('button', { name: 'Go back', exact: true })).toBeEnabled();
  for (const width of [1280, 700]) {
    await browser.setViewport({ width, height: 900 });
    const bar = await rect(role('navigation', { name: 'Current location', exact: true }));
    const label = browser.$('[data-testid="quick-access-location"]');
    const bounds = await rect(label);
    expect(Math.abs(bounds.x + bounds.width / 2 - (bar.x + bar.width / 2))).toBeLessThan(2);
    expect((await label.execute((element) => element.scrollWidth > element.clientWidth))).toBe(true);
    await expect(role('navigation', { name: 'Current location', exact: true })).toHaveAttribute('title', `Untitled ▸ Annotation ▸ ${name}`);
  }
});
