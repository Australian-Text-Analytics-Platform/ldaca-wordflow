import { act, renderHook } from '@testing-library/react';
import { useState } from 'react';
import { describe, expect, it } from 'vitest';

import type { LegendColors } from '@/api';
import { useTopicColorChoices } from '../useTopicColorChoices';

/** The hook as the feature uses it, with the tab's saved colours in state. */
const useWithSavedColours = (analysisId: string | null, initial: LegendColors | null = null) => {
  const [saved, setSaved] = useState<LegendColors | null>(initial);
  return { saved, ...useTopicColorChoices(analysisId, saved, setSaved) };
};

describe('useTopicColorChoices', () => {
  it('saves colours with the tab, per column, and keeps them for a new run (issue 557)', () => {
    const { result, rerender } = renderHook(
      ({ analysisId }: { analysisId: string | null }) => useWithSavedColours(analysisId),
      { initialProps: { analysisId: 'analysis-1' } },
    );
    expect(result.current.choicesFor('party')).toBeNull();
    expect(result.current.choicesFor(null)).toBeNull();

    act(() => {
      result.current.setGroupColor('party', 'value:Labor', '#dc2626');
    });
    act(() => {
      result.current.setGroupColor('party', 'value:Greens', '#dc2626');
    });
    expect(result.current.saved).toEqual({
      party: { 'value:Labor': '#dc2626', 'value:Greens': '#dc2626' },
    });

    // A new run keeps the chosen colours.
    rerender({ analysisId: 'analysis-2' });
    expect(result.current.choicesFor('party')).toEqual({
      colors: { 'value:Labor': '#dc2626', 'value:Greens': '#dc2626' },
      excluded: [],
    });
  });

  it('keeps left-out values per column for one run only, and never saves them', () => {
    const { result, rerender } = renderHook(
      ({ analysisId }: { analysisId: string | null }) =>
        useWithSavedColours(analysisId, { party: { 'value:Labor': '#dc2626' } }),
      { initialProps: { analysisId: 'analysis-1' } },
    );

    act(() => {
      result.current.toggleGroup('party', 'value:Other');
      result.current.toggleGroup('chamber', 'value:Senate');
    });
    expect(result.current.choicesFor('party')).toEqual({
      colors: { 'value:Labor': '#dc2626' },
      excluded: ['value:Other'],
    });
    expect(result.current.choicesFor('chamber')).toEqual({
      colors: {},
      excluded: ['value:Senate'],
    });
    expect(result.current.saved).toEqual({ party: { 'value:Labor': '#dc2626' } });

    // A second click brings the value back.
    act(() => {
      result.current.toggleGroup('party', 'value:Other');
    });
    expect(result.current.choicesFor('party')?.excluded).toEqual([]);

    // A new run colours every value again.
    rerender({ analysisId: 'analysis-2' });
    expect(result.current.choicesFor('chamber')).toBeNull();
    expect(result.current.choicesFor('party')?.excluded).toEqual([]);
  });
});
