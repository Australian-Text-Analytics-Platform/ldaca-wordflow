import type { AnalysisKind } from '@/features/tools/common/analysisApi';
import type { ToolId } from '@/features/tools/toolIds';

export interface NavigationLocation {
  tool: ToolId;
  kind?: AnalysisKind;
  tabId?: string;
}
export interface NavigationHistory {
  base: string;
  entries: NavigationLocation[];
  index: number;
  observed: NavigationLocation;
  replay?: NavigationLocation;
  invalid: string[];
}
export const locationKey = (location: NavigationLocation) =>
  JSON.stringify([location.tool, location.kind, location.tabId]);
export const tabKey = (location: NavigationLocation) =>
  JSON.stringify([location.kind, location.tabId]);
export function initialHistory(base: string, location: NavigationLocation): NavigationHistory {
  return { base, entries: [location], index: 0, observed: location, invalid: [] };
}
/** Default-tab initialization and deletion amend a visit rather than creating a second visit. */
export function recordLocation(
  history: NavigationHistory,
  base: string,
  next: NavigationLocation,
  previousTabExists = true,
): NavigationHistory {
  if (history.base !== base) return initialHistory(base, next);
  if (history.replay) {
    const matches =
      history.replay.tool === next.tool &&
      history.replay.kind === next.kind &&
      (!history.replay.tabId || history.replay.tabId === next.tabId);
    return matches
      ? {
          ...history,
          observed: next,
          replay: undefined,
          entries: history.entries.map((entry, index) => (index === history.index ? next : entry)),
        }
      : history;
  }
  if (locationKey(history.observed) === locationKey(next)) return history;
  const amend =
    next.tool === history.observed.tool &&
    next.kind === history.observed.kind &&
    (!history.observed.tabId || !next.tabId || !previousTabExists);
  if (amend) {
    return {
      ...history,
      observed: next,
      entries: history.entries.map((entry, index) => (index === history.index ? next : entry)),
    };
  }
  const entries = [...history.entries.slice(0, history.index + 1), next];
  return { ...history, observed: next, entries, index: entries.length - 1 };
}
export function historyIndex(
  history: NavigationHistory,
  direction: -1 | 1,
  from = history.index,
): number | undefined {
  for (
    let index = from + direction;
    index >= 0 && index < history.entries.length;
    index += direction
  ) {
    const entry = history.entries[index];
    if (entry && (!entry.tabId || !history.invalid.includes(tabKey(entry)))) return index;
  }
  return undefined;
}
