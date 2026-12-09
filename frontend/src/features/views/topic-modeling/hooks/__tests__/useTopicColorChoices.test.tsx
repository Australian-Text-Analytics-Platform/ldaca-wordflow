import { act, renderHook } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { useTopicColorChoices } from '../useTopicColorChoices';

describe('useTopicColorChoices (Chao, 9 Dec 2026)', () => {
  it('keeps colours and left-out values per column, for one Analysis', () => {
    const { result, rerender } = renderHook(
      ({ analysisId }: { analysisId: string | null }) => useTopicColorChoices(analysisId),
      { initialProps: { analysisId: 'analysis-1' } },
    );
    expect(result.current.choicesFor('party')).toBeNull();
    expect(result.current.choicesFor(null)).toBeNull();

    act(() => {
      result.current.setGroupColor('party', 'value:Labor', '#dc2626');
      result.current.setGroupColor('party', 'value:Greens', '#dc2626');
      result.current.toggleGroup('party', 'value:Other');
      result.current.toggleGroup('chamber', 'value:Senate');
    });
    expect(result.current.choicesFor('party')).toEqual({
      colors: { 'value:Labor': '#dc2626', 'value:Greens': '#dc2626' },
      excluded: ['value:Other'],
    });
    // Another column has its own choices.
    expect(result.current.choicesFor('chamber')).toEqual({
      colors: {},
      excluded: ['value:Senate'],
    });

    // A second click brings the value back.
    act(() => {
      result.current.toggleGroup('party', 'value:Other');
    });
    expect(result.current.choicesFor('party')?.excluded).toEqual([]);

    // A new run starts with the palette colours and every value coloured.
    rerender({ analysisId: 'analysis-2' });
    expect(result.current.choicesFor('party')).toBeNull();
    act(() => {
      result.current.toggleGroup('party', 'value:Labor');
    });
    expect(result.current.choicesFor('party')).toEqual({ colors: {}, excluded: ['value:Labor'] });
    expect(result.current.choicesFor('chamber')).toBeNull();
  });
});
