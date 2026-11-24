import { use, useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { listTabs, type Tab } from '@/features/tools/common/analysisApi';
import { Navigation } from '@/features/table-editing/useEditingNavigation';
import {
  locationKey,
  historyIndex,
  initialHistory,
  recordLocation,
  tabKey,
  type NavigationLocation,
} from './navigationHistory';
import { reportProjectError } from './projectErrors';

/** Observes the active feature stores so tab-strip and task-link navigation join the same history. */
export function useNavigationHistory(
  base: string,
  location: NavigationLocation,
  knownTabs: Tab[] | undefined,
  apply: (location: NavigationLocation, tab?: Tab) => void,
) {
  const cache = useQueryClient();
  const navigation = use(Navigation);
  const [history, setHistory] = useState(() => initialHistory(base, location));
  const [busy, setBusy] = useState(false);
  const previousExists =
    !history.observed.tabId ||
    history.observed.kind !== location.kind ||
    knownTabs === undefined ||
    knownTabs.some((tab) => tab.id === history.observed.tabId);
  const reconciled = recordLocation(history, base, location, previousExists);
  if (reconciled !== history) {
    setHistory(reconciled);
    if (history.base !== base && busy) setBusy(false);
  }
  const key = locationKey(location);
  const scope = useRef({ base, key, active: true });
  useEffect(() => {
    scope.current = { base, key, active: true };
    return () => {
      scope.current.active = false;
    };
  }, [base, key]);

  const go = async (direction: -1 | 1) => {
    if (busy || history.base !== base) return;
    setBusy(true);
    let candidate = history;
    try {
      let index = historyIndex(candidate, direction);
      while (index !== undefined) {
        const target = candidate.entries[index];
        if (!target) return;
        let tab: Tab | undefined;
        if (target.tabId && target.kind) {
          const tabs = await cache.fetchQuery({
            queryKey: ['native', base, 'tabs', target.kind],
            queryFn: ({ signal }) => listTabs(base, signal, target.kind),
            meta: { reportError: false },
            retry: false,
          });
          tab = tabs.find((item) => item.id === target.tabId);
          if (!tab) {
            candidate = { ...candidate, invalid: [...candidate.invalid, tabKey(target)] };
            setHistory(candidate);
            index = historyIndex(candidate, direction, index);
            continue;
          }
        }
        const destination = index;
        if (!scope.current.active || scope.current.base !== base || scope.current.key !== key)
          return;
        const action = () => {
          if (!scope.current.active || scope.current.base !== base || scope.current.key !== key)
            return;
          setHistory({ ...candidate, index: destination, replay: target });
          apply(target, tab);
        };
        if (navigation.navigateAsync) await navigation.navigateAsync(action);
        else navigation.navigate(action);
        return;
      }
    } catch (error) {
      if (scope.current.active && scope.current.base === base && scope.current.key === key)
        reportProjectError(error);
    } finally {
      if (scope.current.active && scope.current.base === base) setBusy(false);
    }
  };
  return {
    canBack: !busy && history.base === base && historyIndex(history, -1) !== undefined,
    canForward: !busy && history.base === base && historyIndex(history, 1) !== undefined,
    back: () => {
      void go(-1);
    },
    forward: () => {
      void go(1);
    },
  };
}
