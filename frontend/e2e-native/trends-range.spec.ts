import { browser } from '@wdio/globals';
import { it } from 'mocha';
import { trendsRangeScenario } from './scenarios/trendsRange';
it('native Trends selects x-axis ranges and points with Shift and Escape', async () => {
  const { url } = await browser.tauri.execute(({ core }) => core.invoke('get_backend_status') as Promise<{ url: string }>);
  await trendsRangeScenario(url, true);
});
