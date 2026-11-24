import { act, renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vite-plus/test';
import { runAnnotation } from '../annotation/api';
import { runConcordance } from '../concordance/api';
import { runPlot } from '../plots/api';
import { runTopicModel } from '../topic-modeling/api';
import {
  decodeAnalysisRequest,
  defaultAnalysisRequest,
  emptyConcordance,
  matchesAnalysisRequest,
  useRequestRestoration,
} from './analysisRequest';
describe('saved request compatibility', () => {
  it('keeps unsupported provenance inspectable and requires a local reset', () => {
    const original = { inputs: [{ column: 42 }], future: { nested: [1, 2] } };
    const analysis = {
      request: original,
      request_status: { status: 'unsupported' as const, reason: 'Unknown field future' },
    };
    const before = JSON.stringify(original);
    const { result } = renderHook(() => useRequestRestoration('frequency', analysis));
    expect(result.current.blocked).toBe(true);
    expect(result.current.issues[0]?.value).toBe(original);
    const change = (request: unknown) => {
      expect(request).toEqual({ inputs: [] });
    };
    act(() => result.current.reset(change));
    expect(result.current.blocked).toBe(false);
    expect(JSON.stringify(original)).toBe(before);
    expect(result.current.issues).toHaveLength(1);
  });
  it('retains recognized missing inputs without treating live availability as format compatibility', () => {
    const request = {
      inputs: [
        { source: { schema: 'data', name: 'missing' }, column: 'text', tokenizer: 'missing-model' },
      ],
    };
    const status = {
      status: 'supported' as const,
      request: { kind: 'frequency' as const, request },
    };
    expect(decodeAnalysisRequest('frequency', status)).toEqual({ request, issues: [] });
    expect(matchesAnalysisRequest('frequency', request, status)).toBe(true);
  });
  it('rejects kind mismatch and does not match unsupported requests', () => {
    expect(
      decodeAnalysisRequest('quotation', {
        status: 'supported',
        request: { kind: 'frequency', request: { inputs: [] } },
      }).issues,
    ).toHaveLength(1);
    expect(
      matchesAnalysisRequest(
        'frequency',
        { inputs: [] },
        { status: 'unsupported', reason: 'unknown' },
      ),
    ).toBe(false);
    const request = defaultAnalysisRequest('frequency');
    request.inputs.push({ source: { name: 'x' }, column: 'text', tokenizer: 't' });
    expect(defaultAnalysisRequest('frequency').inputs).toEqual([]);
  });
});
it('ignores retained tokenizer choices for Text Concordance but compares them in Tokens mode', () => {
  const request = {
    ...emptyConcordance,
    inputs: [
      { source: { schema: 'data', name: 'corpus' }, column: 'text', tokenizer: 'plain_words' },
    ],
  };
  const captured = {
    ...request,
    inputs: request.inputs.map((input) => ({ ...input, tokenizer: null })),
  };
  expect(matchesAnalysisRequest('concordance', captured, request)).toBe(true);
  expect(
    matchesAnalysisRequest(
      'concordance',
      { ...captured, search: { ...captured.search, mode: 'tokens' } },
      { ...request, search: { ...request.search, mode: 'tokens' } },
    ),
  ).toBe(false);
});

it('leaves backend defaults out of the four analysis transport payloads', async () => {
  const fetchMock = vi.fn(async (_url: string, _init: RequestInit) => {
    throw new Error('Fixture stops after capturing the request');
  });
  vi.stubGlobal('fetch', fetchMock);
  try {
    await Promise.allSettled([
      runConcordance('', 'tab', defaultAnalysisRequest('concordance')),
      runAnnotation('', 'tab', defaultAnalysisRequest('annotation'), true),
      runTopicModel('', 'tab', defaultAnalysisRequest('topic-modeling')),
      runPlot('', 'tab', 'trends', defaultAnalysisRequest('trends')),
    ]);
    const requests = fetchMock.mock.calls.map(([, options]) => {
      if (typeof options.body !== 'string') throw new Error('Expected a JSON request body');
      return JSON.parse(options.body);
    });
    expect(requests[0].search).not.toHaveProperty('left_context');
    expect(requests[0].search).not.toHaveProperty('ignore_punctuation');
    expect(requests[1].inference).not.toHaveProperty('concurrency');
    expect(requests[1].inference).not.toHaveProperty('batch_size');
    expect(requests[1]).not.toHaveProperty('examples');
    expect(requests[2]).not.toHaveProperty('max_segment_tokens');
    expect(requests[2]).not.toHaveProperty('seed');
    expect(requests[3]).not.toHaveProperty('timezone');
    expect(requests[3].interval).not.toHaveProperty('step');
    expect(requests[3]).not.toHaveProperty('reference');
  } finally {
    vi.unstubAllGlobals();
  }
});
