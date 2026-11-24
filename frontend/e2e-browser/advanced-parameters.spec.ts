import { it } from 'mocha';
import { baseUrl } from './fixtures';
import { advancedParametersScenario } from '../e2e-native/scenarios/advancedParameters';
it('keeps advanced settings across collapse and restores them across analysis visits', async () => {
  await advancedParametersScenario(baseUrl);
});
