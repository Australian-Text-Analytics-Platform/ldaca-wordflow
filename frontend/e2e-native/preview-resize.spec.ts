import { browser } from '@wdio/globals';
import { it } from 'mocha';
import { previewResizeScenario } from './scenarios/previewResize';
it('native preview split preserves the graph center and zoom', async function () {
  this.timeout(180000);
  const { url } = await browser.tauri.execute(({ core }) => core.invoke('get_backend_status') as Promise<{ url: string }>);
  await previewResizeScenario(url, true);
});
