import { describe, expect, it } from 'vitest';
import type { Analysis } from '@/api';
import { compareCreatedAt } from '../useTabAnalysisForest';

const at = (created_at: string) => ({ created_at }) as Analysis;

describe('compareCreatedAt', () => {
  it('orders a whole second before a later time in the same second', () => {
    const whole = at('2026-12-08T12:00:00Z');
    const later = at('2026-12-08T12:00:00.500000Z');

    // As text, "...00Z" sorts after "...00.5...Z"; as times it is earlier.
    expect(whole.created_at > later.created_at).toBe(true);
    expect(compareCreatedAt(whole, later)).toBeLessThan(0);
    expect([later, whole].toSorted(compareCreatedAt)).toEqual([whole, later]);
  });
});
