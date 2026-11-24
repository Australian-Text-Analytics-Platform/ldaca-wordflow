import { browser } from '@wdio/globals';
import { it } from 'mocha';
import { advancedParametersScenario } from './scenarios/advancedParameters';
it('native advanced settings survive collapse and analysis restoration', async () => {
  const status = await browser.tauri.execute(({ core }) => core.invoke('get_backend_status') as Promise<{ url: string }>);
  await advancedParametersScenario(status.url, true);
});
