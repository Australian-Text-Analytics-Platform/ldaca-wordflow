import { it } from 'mocha';
import { browser } from '@wdio/globals';
import { helpZoomScenario } from './scenarios/helpZoom';

it('scopes zoom to Help and its image viewer in the native webview', async () => {
  await helpZoomScenario({
    openHelp: async () => {
      await browser.$('button[aria-label="Open settings"]').click();
      await browser.$('[role="dialog"]').$('button=Guidance').click();
      await browser.$('button[aria-label="About resetting hint history"]').click();
      const help = browser.$('[role="dialog"]:has(button[aria-label="Reset zoom"])');
      await help.$('a=Interface guide').click();
      await help.$('a*=Back to Help').click();
    },
  });
});
