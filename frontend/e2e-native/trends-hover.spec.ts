import { browser } from '@wdio/globals';
import { it } from 'mocha';
import { trendsHoverScenario } from './scenarios/trendsHover';
it('native Trends lines stay visible during pointer hover, selection, zoom and redraws', async function () {
  this.timeout(180000);
  const { url } = await browser.tauri.execute(
    ({ core }) => core.invoke('get_backend_status') as Promise<{ url: string }>,
  );
  await trendsHoverScenario(url, true);
});
