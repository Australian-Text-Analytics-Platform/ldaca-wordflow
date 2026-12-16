import { act, renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import type { Analysis } from '@/api';
import type { RunAnalysisOptions } from '../../../common/hooks/useAnalysisFeature';
import { useQuotationTaskFlow } from '../useQuotationTaskFlow';

const submitTabAnalysis = vi.hoisted(() => vi.fn());
vi.mock('@/api', async (importOriginal) => ({ ...(await importOriginal()), submitTabAnalysis }));
const toastError = vi.hoisted(() => vi.fn());
vi.mock('@/lib/toastError', () => ({ toastError }));

const executeAnalysis = async <TAnalysis extends Analysis>(
  options: RunAnalysisOptions<TAnalysis>,
) => {
  options.resetBeforeRun?.();
  await options.prepare?.();
  const response = await options.submit();
  options.onSuccess?.(response);
  return response;
};

const queuedQuotationAnalysis = (): Analysis => ({
  cancellation_requested_at: null,
  created_at: '2026-07-20T00:00:00Z',
  error: null,
  finished_at: null,
  id: 'analysis-1',
  tab_id: 'tab-1',
  integrity: { status: 'valid' },
  parent_analysis_id: null,
  execution_scope: 'preview',
  supersedes_analysis_ids: [],
  progress: { fraction: null, message: null },
  request: {
    kind: 'quotation',
    node_id: 'node-1',
    column: 'text',
    engine: { type: 'local' },
  },
  revision: 1,
  output_node_ids: [],
  started_at: null,
  state: 'queued',
});

describe('useQuotationTaskFlow', () => {
  it('gives the Data Block its colour before submitting a Preview (issue 568)', async () => {
    const order: string[] = [];
    submitTabAnalysis.mockImplementationOnce(async () => {
      order.push('submit');
      return { data: queuedQuotationAnalysis() };
    });
    const prepareBeforeRun = vi.fn(async () => {
      order.push('colour');
    });
    const { result } = renderHook(() =>
      useQuotationTaskFlow({
        state: {
          currentWorkspaceId: 'workspace-1',
          tabId: 'tab-1',
          hasLoaded: false,
          displayedNodes: [{ id: 'node-1', name: 'Node 1' }],
          activeSelections: [{ nodeId: 'node-1', column: 'text' }],
          previewRequest: { page: 1, page_size: 50, sort_by: null, descending: false },
          originalColumnsByNode: { 'node-1': ['text'] },
          buildEngineRequest: () => ({ type: 'local' }),
          supersedesAnalysisIds: [],
        },
        actions: {
          runAnalysis: vi.fn(executeAnalysis),
          setPreviewRequest: vi.fn(),
          resetPreviewRequest: vi.fn(),
          prepareBeforeRun,
        },
      }),
    );
    await act(async () => result.current.fetchQuotations('node-1'));
    expect(prepareBeforeRun).toHaveBeenCalledTimes(1);
    expect(order).toEqual(['colour', 'submit']);
  });

  it('submits the typed quotation request through the tab-owned analysis action', async () => {
    submitTabAnalysis.mockResolvedValueOnce({ data: queuedQuotationAnalysis() });
    const runAnalysis = vi.fn(executeAnalysis);
    const { result } = renderHook(() =>
      useQuotationTaskFlow({
        state: {
          currentWorkspaceId: 'workspace-1',
          tabId: 'tab-1',
          hasLoaded: false,
          displayedNodes: [{ id: 'node-1', name: 'Node 1' }],
          activeSelections: [{ nodeId: 'node-1', column: 'text' }],
          previewRequest: { page: 1, page_size: 50, sort_by: null, descending: false },
          originalColumnsByNode: { 'node-1': ['text'] },
          buildEngineRequest: () => ({ type: 'local' }),
          supersedesAnalysisIds: [],
        },
        actions: {
          runAnalysis,
          setPreviewRequest: vi.fn(),
          resetPreviewRequest: vi.fn(),
        },
      }),
    );
    await act(async () => result.current.fetchQuotations('node-1'));
    expect(submitTabAnalysis).toHaveBeenCalledWith({
      body: {
        execution_scope: 'preview',
        request: {
          kind: 'quotation',
          node_id: 'node-1',
          column: 'text',
          engine: { type: 'local' },
        },
      },
      path: { workspace_id: 'workspace-1', tab_id: 'tab-1' },
      throwOnError: true,
    });
    expect(runAnalysis).toHaveBeenCalledWith(expect.objectContaining({ action: 'preview' }));
  });

  it('does not synthesize a Result while the submitted Analysis is queued', async () => {
    submitTabAnalysis.mockResolvedValueOnce({ data: queuedQuotationAnalysis() });
    const setPreviewRequest = vi.fn();
    const resetPreviewRequest = vi.fn();
    const { result } = renderHook(() =>
      useQuotationTaskFlow({
        state: {
          currentWorkspaceId: 'workspace-1',
          tabId: 'tab-1',
          hasLoaded: false,
          displayedNodes: [{ id: 'node-1', name: 'Node 1' }],
          activeSelections: [{ nodeId: 'node-1', column: 'text' }],
          previewRequest: { page: 1, page_size: 50, sort_by: null, descending: false },
          originalColumnsByNode: { 'node-1': ['text'] },
          buildEngineRequest: () => ({ type: 'local' }),
          supersedesAnalysisIds: [],
        },
        actions: {
          runAnalysis: executeAnalysis,
          setPreviewRequest,
          resetPreviewRequest,
        },
      }),
    );

    await act(async () => result.current.handleSearchAll());

    expect(resetPreviewRequest).toHaveBeenCalledOnce();
    expect(setPreviewRequest).not.toHaveBeenCalled();
  });

  it('sorts by the selected source column before schema options finish hydrating', async () => {
    const setPreviewRequest = vi.fn();
    const { result } = renderHook(() =>
      useQuotationTaskFlow({
        state: {
          currentWorkspaceId: 'workspace-1',
          tabId: 'tab-1',
          hasLoaded: true,
          displayedNodes: [{ id: 'node-1', name: 'Node 1' }],
          activeSelections: [{ nodeId: 'node-1', column: 'text' }],
          previewRequest: { page: 1, page_size: 100, sort_by: null, descending: false },
          originalColumnsByNode: { 'node-1': [] },
          buildEngineRequest: () => ({ type: 'local' }),
          supersedesAnalysisIds: [],
        },
        actions: {
          runAnalysis: executeAnalysis,
          setPreviewRequest,
          resetPreviewRequest: vi.fn(),
        },
      }),
    );

    await act(async () => result.current.handleSort('node-1', 'text'));

    expect(setPreviewRequest).toHaveBeenCalledWith({
      page: 1,
      page_size: 100,
      sort_by: 'text',
      descending: false,
    });
  });

  it('reports a failed Preview with the standard notice, keeping the error for Details', async () => {
    const failure = new Error('Request validation failed');
    submitTabAnalysis.mockRejectedValueOnce(failure);
    const runAnalysis = vi.fn(
      async <TAnalysis extends Analysis>(options: RunAnalysisOptions<TAnalysis>) => {
        try {
          return await options.submit();
        } catch (error) {
          options.onError(error);
          return null;
        }
      },
    );
    const { result } = renderHook(() =>
      useQuotationTaskFlow({
        state: {
          currentWorkspaceId: 'workspace-1',
          tabId: 'tab-1',
          hasLoaded: false,
          displayedNodes: [{ id: 'node-1', name: 'Node 1' }],
          activeSelections: [{ nodeId: 'node-1', column: 'text' }],
          previewRequest: { page: 1, page_size: 50, sort_by: null, descending: false },
          originalColumnsByNode: { 'node-1': ['text'] },
          buildEngineRequest: () => ({ type: 'local' }),
          supersedesAnalysisIds: [],
        },
        actions: {
          runAnalysis: runAnalysis as never,
          setPreviewRequest: vi.fn(),
          resetPreviewRequest: vi.fn(),
        },
      }),
    );

    await act(async () => result.current.fetchQuotations('node-1'));

    expect(toastError).toHaveBeenCalledWith(failure, 'Try again.', {
      title: "Couldn't run the Quotation Preview.",
    });
  });
});
