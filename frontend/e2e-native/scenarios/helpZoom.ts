import { browser, expect } from '@wdio/globals';
import { Key } from 'webdriverio';
import { role } from '../../e2e-browser/fixtures';

export async function helpZoomScenario({
  openHelp,
  afterOpen,
}: { openHelp?: () => Promise<void>; afterOpen?: () => Promise<void> } = {}) {
  if (openHelp) {
    await openHelp();
  } else {
    const opener = role('button', { name: 'Help', exact: true });
    await opener.waitForDisplayed();
    await opener.click();
  }
  const help = browser.$('[role="dialog"]:has(button[aria-label="Reset zoom"])');
  const screenshot = help.$('button[aria-label="Enlarge image: Wordflow main view"]');
  const helpZoom = help.$('button[aria-label="Reset zoom"]');
  await expect(screenshot).toExist();
  await afterOpen?.();

  const viewport = () => browser.execute(() => [window.innerWidth, window.devicePixelRatio]);
  async function shortcut(key: string) {
    // Dispatch from the focused layer so this reaches the same window
    // listeners, including Tauri's injected key handler, on each platform.
    const reachedWindow = await browser.execute((value) => {
      let bubbled = false;
      const observe = () => { bubbled = true; };
      window.addEventListener('keydown', observe);
      try {
        document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', {
          key: value,
          metaKey: /Mac/.test(navigator.platform),
          ctrlKey: !/Mac/.test(navigator.platform),
          bubbles: true,
          cancelable: true,
        }));
        return bubbled;
      } finally {
        window.removeEventListener('keydown', observe);
      }
    }, key);
    expect(reachedWindow).toBe(false);
  }

  const original = await viewport();
  await expect(helpZoom).toHaveText('100%');
  for (let step = 0; step < 5; step++) await shortcut('-');
  await expect(helpZoom).toHaveText('50%');
  await shortcut('0');
  for (let step = 0; step < 10; step++) await shortcut('=');
  await expect(helpZoom).toHaveText('200%');
  expect(await viewport()).toEqual(original);
  expect(await help.execute((element) => {
    const article = element.querySelector<HTMLElement>('main');
    const prose = article?.firstElementChild;
    if (!(prose instanceof HTMLElement) || !article) return false;
    return prose.scrollWidth <= prose.clientWidth + 2 &&
      prose.getBoundingClientRect().width <= article.getBoundingClientRect().width;
  })).toBe(true);

  await screenshot.click();
  const viewer = browser.$('[role="dialog"]:has(output[aria-label="Image magnification"])');
  const image = viewer.$('img[alt="Wordflow main view"]');
  const magnification = viewer.$('output[aria-label="Image magnification"]');
  const area = viewer.$('[role="region"][aria-label="Image viewing area"]');
  await expect(magnification).toHaveText('100%');
  await browser.waitUntil(() => image.execute((element) =>
    element instanceof HTMLImageElement && Boolean(element.style.width) &&
    element.getBoundingClientRect().width <= element.naturalWidth + 1,
  ));
  for (let step = 0; step < 4; step++) await shortcut('=');
  await expect(magnification).toHaveText('200%');
  expect(await area.execute((element) =>
    element.scrollWidth > element.clientWidth || element.scrollHeight > element.clientHeight,
  )).toBe(true);
  expect(await viewport()).toEqual(original);
  await viewer.$('button=Fit').click();
  await expect(magnification).toHaveText('100%');
  await browser.keys(Key.Escape);
  await expect(viewer).not.toExist();
  await browser.waitUntil(() => screenshot.execute((element) => document.activeElement === element));
  await expect(helpZoom).toHaveText('200%');
  await shortcut('-');
  await expect(helpZoom).toHaveText('190%');
}
