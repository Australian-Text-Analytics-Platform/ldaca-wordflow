import { useState, type ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vite-plus/test';
import { Navigation } from '@/features/table-editing/useEditingNavigation';
import { listTabs, type Tab } from '@/features/tools/common/analysisApi';
import { reportProjectError } from './projectErrors';
import { useNavigationHistory } from './useNavigationHistory';
import type { NavigationLocation } from './navigationHistory';
vi.mock('@/features/tools/common/analysisApi', () => ({ listTabs: vi.fn() }));
vi.mock('./projectErrors', () => ({ reportProjectError: vi.fn() }));
const annotation: Tab = {
  id: 'one',
  kind: 'annotation',
  name: 'AN-1',
  position: 0,
  settings: {},
  analysis: null,
};
const scatter: Tab = { ...annotation, id: 'scatter', kind: 'scatter', name: 'SC-1' };
const annotationLocation: NavigationLocation = {
  tool: 'annotation',
  kind: 'annotation',
  tabId: 'one',
};
const scatterLocation: NavigationLocation = { tool: 'plots', kind: 'scatter', tabId: 'scatter' };
beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(listTabs).mockImplementation(async (_base, _signal, kind) =>
    [annotation, scatter].filter((tab) => tab.kind === kind),
  );
});
function mount(guard = vi.fn(async () => true)) {
  const cache = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const applied = vi.fn();
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={cache}>
      <Navigation
        value={{
          register: () => () => {},
          navigate: (action) => {
            action();
          },
          navigateAsync: async (action) => {
            if (await guard()) action();
          },
        }}
      >
        {children}
      </Navigation>
    </QueryClientProvider>
  );
  const hook = renderHook(
    ({ base }) => {
      const [location, setLocation] = useState<NavigationLocation>({ tool: 'data-loader' });
      const history = useNavigationHistory(base, location, [annotation, scatter], (target, tab) => {
        applied(target, tab);
        setLocation(target);
      });
      return { history, location, setLocation };
    },
    { wrapper, initialProps: { base: 'base' } },
  );
  return { ...hook, applied, guard };
}
it('restores specific tab and plot locations, resolving current saved names', async () => {
  const { result, applied } = mount();
  act(() => result.current.setLocation(annotationLocation));
  act(() => result.current.setLocation(scatterLocation));
  vi.mocked(listTabs).mockResolvedValueOnce([{ ...annotation, name: 'Renamed annotation' }]);
  act(() => result.current.history.back());
  await waitFor(() => expect(result.current.location).toEqual(annotationLocation));
  expect(applied).toHaveBeenLastCalledWith(
    annotationLocation,
    expect.objectContaining({ name: 'Renamed annotation' }),
  );
  expect(result.current.history.canForward).toBe(true);
  act(() => result.current.history.forward());
  await waitFor(() => expect(result.current.location).toEqual(scatterLocation));
  expect(result.current.history.canForward).toBe(false);
});
it('does not move the cursor while an edit guard is pending or cancelled', async () => {
  const decision = Promise.withResolvers<boolean>();
  const guard = vi.fn(() => decision.promise);
  const { result, applied } = mount(guard);
  act(() => result.current.setLocation(annotationLocation));
  act(() => result.current.history.back());
  expect(result.current.location).toEqual(annotationLocation);
  expect(applied).not.toHaveBeenCalled();
  await act(async () => {
    decision.resolve(false);
    await decision.promise;
  });
  await waitFor(() => expect(result.current.history.canBack).toBe(true));
  expect(result.current.history.canForward).toBe(false);
  expect(applied).not.toHaveBeenCalled();
  guard.mockResolvedValueOnce(true);
  act(() => result.current.history.back());
  await waitFor(() => expect(result.current.location.tool).toBe('data-loader'));
});
it('skips deleted tab visits without opening or creating a replacement', async () => {
  const { result, applied } = mount();
  act(() => result.current.setLocation(annotationLocation));
  act(() => result.current.setLocation(scatterLocation));
  vi.mocked(listTabs).mockResolvedValueOnce([]);
  act(() => result.current.history.back());
  await waitFor(() => expect(result.current.location.tool).toBe('data-loader'));
  expect(applied).toHaveBeenCalledExactlyOnceWith({ tool: 'data-loader' }, undefined);
  act(() => result.current.history.forward());
  await waitFor(() => expect(result.current.location).toEqual(scatterLocation));
});
it('preserves the current location and cursor when tab validation fails', async () => {
  const { result, applied } = mount();
  act(() => result.current.setLocation(annotationLocation));
  act(() => result.current.setLocation(scatterLocation));
  vi.mocked(listTabs).mockRejectedValueOnce(new Error('Metadata unavailable'));
  act(() => result.current.history.back());
  await waitFor(() => expect(reportProjectError).toHaveBeenCalledOnce());
  expect(result.current.location).toEqual(scatterLocation);
  expect(result.current.history.canBack).toBe(true);
  expect(result.current.history.canForward).toBe(false);
  expect(applied).not.toHaveBeenCalled();
});
it('discards forward visits after another navigation and resets for another document session', async () => {
  const { result, rerender } = mount();
  act(() => result.current.setLocation(annotationLocation));
  act(() => result.current.setLocation(scatterLocation));
  act(() => result.current.history.back());
  await waitFor(() => expect(result.current.location).toEqual(annotationLocation));
  act(() => result.current.setLocation({ tool: 'filter' }));
  expect(result.current.history.canForward).toBe(false);
  rerender({ base: 'another-project' });
  expect(result.current.history.canBack).toBe(false);
  expect(result.current.history.canForward).toBe(false);
});
it('abandons an old validation result when the user has already navigated elsewhere', async () => {
  const pending = Promise.withResolvers<Tab[]>();
  const { result, applied } = mount();
  act(() => result.current.setLocation(annotationLocation));
  act(() => result.current.setLocation(scatterLocation));
  vi.mocked(listTabs).mockReturnValueOnce(pending.promise);
  act(() => result.current.history.back());
  act(() => result.current.setLocation({ tool: 'export' }));
  await act(async () => {
    pending.resolve([annotation]);
    await pending.promise;
  });
  expect(result.current.location.tool).toBe('export');
  expect(applied).not.toHaveBeenCalled();
});
