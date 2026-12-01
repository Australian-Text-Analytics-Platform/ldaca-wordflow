import { it } from 'mocha';
import { baseUrl } from './fixtures';
import { trendsRangeScenario } from '../e2e-native/scenarios/trendsRange';
import { expectNarrowChartControls } from './layout';
it('selects Trends x-axis ranges and points, supports Shift, reverse drags and Escape', async () => {
  await trendsRangeScenario(baseUrl, false, () =>
    expectNarrowChartControls('[aria-label="Plot results"]', [
      'button=Select range',
      'button=Zoom in',
      'button=Zoom out',
      'button=Reset zoom',
      'button[aria-label="Download chart"]',
    ]),
  );
});
