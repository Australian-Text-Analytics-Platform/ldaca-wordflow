import { $, browser, expect } from '@wdio/globals';
import { Key } from 'webdriverio';
import { ASIDE_PANEL_DEFAULT_RATIO } from '../src/config/layout';

/** Normal layout is the baseline; extremes are explicit responsive checks. */
export async function setAnalysisPaneSize(size: 'normal' | 'narrow' | 'wide') {
  const splitter = $('[role="separator"][aria-label="Resize right panel"]');
  await splitter.execute((element) => { element.focus(); });
  if (size === 'normal') {
    await browser.keys(Key.Enter);
  } else {
    // The embedded driver maps arrows, but not WebDriver Home/End codes.
    for (let step = 0; step < 20; step++) {
      await browser.keys(size === 'narrow' ? Key.ArrowLeft : Key.ArrowRight);
    }
  }
  const expected = size === 'normal'
    ? String(ASIDE_PANEL_DEFAULT_RATIO * 100)
    : await splitter.getAttribute(size === 'narrow' ? 'aria-valuemax' : 'aria-valuemin');
  await expect(splitter).toHaveAttribute('aria-valuenow', expected ?? '');
  // WebKit can report a background native window as hidden. Its animation API
  // then refuses waitForStable even though layout is readable and events work.
  let previous: number | undefined;
  await browser.waitUntil(async () => {
    const position = await splitter.getLocation('x');
    const stable = position === previous;
    previous = position;
    return stable;
  }, { timeoutMsg: 'The analysis splitter did not settle after resizing' });
}

export async function expectNarrowChartControls(container: string, selectors: string[]) {
  await setAnalysisPaneSize('narrow');
  try {
    for (const selector of selectors) {
      const control = $(container).$(selector);
      await expect(control).toBeDisplayed();
      const issue = await control.execute((element, root) => {
        element.scrollIntoView({ block: 'nearest', inline: 'nearest' });
        const bounds = element.getBoundingClientRect();
        const panel = element.closest('aside') ??
          (typeof root === 'string' ? element.closest(root) : null);
        const pane = panel?.getBoundingClientRect();
        if (!pane || bounds.left < Math.max(0, pane.left) - 1 ||
            bounds.right > Math.min(window.innerWidth, pane.right) + 1) return 'clipped';
        if (!(element instanceof HTMLElement)) return 'not a control';
        if (element.matches(':disabled')) return null;
        element.focus();
        return document.activeElement === element && element.tabIndex >= 0 ? null : 'cannot focus';
      }, container);
      expect(typeof issue === 'string' ? `${selector}: ${issue}` : issue).toBeNull();
    }
  } finally {
    await setAnalysisPaneSize('normal');
  }
}
