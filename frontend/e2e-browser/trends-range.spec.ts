import { it } from 'mocha';
import { baseUrl } from './fixtures';
import { trendsRangeScenario } from '../e2e-native/scenarios/trendsRange';
it('selects Trends x-axis ranges and points, supports Shift, reverse drags and Escape', async () => {
  await trendsRangeScenario(baseUrl);
});
