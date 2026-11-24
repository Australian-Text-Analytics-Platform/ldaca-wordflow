import { expect, it } from 'vite-plus/test';
import {
  historyIndex,
  initialHistory,
  recordLocation,
  tabKey,
  type NavigationLocation,
} from './navigationHistory';
const loader: NavigationLocation = { tool: 'data-loader' };
const annotation: NavigationLocation = { tool: 'annotation', kind: 'annotation' };
it('coalesces initial tabs, ignores duplicates and records specific tab changes and plot modes', () => {
  let history = initialHistory('base', loader);
  history = recordLocation(history, 'base', annotation);
  history = recordLocation(history, 'base', { ...annotation, tabId: 'one' });
  expect(history.entries).toHaveLength(2);
  expect(recordLocation(history, 'base', { ...annotation, tabId: 'one' })).toBe(history);
  history = recordLocation(history, 'base', { ...annotation, tabId: 'two' });
  history = recordLocation(history, 'base', { tool: 'plots', kind: 'scatter', tabId: 'scatter' });
  history = recordLocation(history, 'base', { tool: 'plots', kind: 'trends', tabId: 'trends' });
  expect(history.entries).toHaveLength(5);
});
it('amends deleted/default tab locations and clears the forward branch after a new visit', () => {
  let history = recordLocation(initialHistory('base', loader), 'base', {
    ...annotation,
    tabId: 'old',
  });
  history = recordLocation(history, 'base', { ...annotation, tabId: 'replacement' }, false);
  expect(history.entries).toHaveLength(2);
  history = { ...history, index: 0, replay: loader };
  history = recordLocation(history, 'base', loader);
  history = recordLocation(history, 'base', { tool: 'filter' });
  expect(history.entries).toEqual([loader, { tool: 'filter' }]);
  expect(historyIndex(history, 1)).toBeUndefined();
});
it('skips deleted targets, preserves history during replay and resets per session', () => {
  const target = { ...annotation, tabId: 'deleted' };
  let history = recordLocation(initialHistory('base', loader), 'base', target);
  history = recordLocation(history, 'base', { tool: 'export' });
  history = { ...history, invalid: [tabKey(target)] };
  expect(historyIndex(history, -1)).toBe(0);
  const replaying = { ...history, index: 0, replay: loader };
  expect(recordLocation(replaying, 'base', target)).toBe(replaying);
  expect(recordLocation(replaying, 'base', loader).replay).toBeUndefined();
  expect(recordLocation(history, 'new-base', loader).entries).toEqual([loader]);
});

it('settles a replayed tool-only visit when its default tab is already selected', () => {
  let history = recordLocation(initialHistory('base', loader), 'base', annotation);
  history = recordLocation(history, 'base', { tool: 'filter' });
  history = { ...history, index: 1, replay: annotation };
  const selected = { ...annotation, tabId: 'automatic-first-tab' };
  const settled = recordLocation(history, 'base', selected);
  expect(settled.replay).toBeUndefined();
  expect(settled.entries).toEqual([loader, selected, { tool: 'filter' }]);
});
