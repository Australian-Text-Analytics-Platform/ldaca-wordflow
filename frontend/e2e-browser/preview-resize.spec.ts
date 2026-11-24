import { it } from 'mocha';
import { baseUrl } from './fixtures';
import { previewResizeScenario } from '../e2e-native/scenarios/previewResize';
it('resizes the preview split while preserving the graph center and zoom', async function () {
  this.timeout(180000);
  await previewResizeScenario(baseUrl);
});
