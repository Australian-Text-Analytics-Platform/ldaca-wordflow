import { useState } from 'react';

import type { LegendColors } from '@/api';
import { legendColorsFor, withLegendColor } from '../../common/legendColors';
import type { TopicColorChoices } from '../components/results/topicModelingGraph';

interface LeftOutState {
  analysisId: string | null;
  byColumn: Record<string, string[]>;
}

const NO_LEFT_OUT: Record<string, string[]> = {};

/**
 * What the user chose on the Colour by legend: a colour for a value, and
 * values left out of the colouring.
 * Used by: TopicModelingFeature.
 * Why: chosen colours belong to the value within the tab and are saved with
 * it, so they survive a new Run and the Project being opened again (issue
 * 557, Chao, 9 Dec 2026). Left-out values are a view of one Run, kept while
 * the tab is open; both are kept per column.
 */
export function useTopicColorChoices(
  analysisId: string | null,
  saved: LegendColors | null,
  save: (next: LegendColors) => void,
) {
  const [leftOut, setLeftOut] = useState<LeftOutState>({ analysisId: null, byColumn: {} });
  const excludedByColumn = leftOut.analysisId === analysisId ? leftOut.byColumn : NO_LEFT_OUT;

  return {
    /** The choices for a column, or null when none were made. */
    choicesFor: (column: string | null): TopicColorChoices | null => {
      if (column === null) return null;
      const colors = legendColorsFor(saved, column);
      const excluded = excludedByColumn[column] ?? [];
      return Object.keys(colors).length === 0 && excluded.length === 0
        ? null
        : { colors, excluded };
    },
    /** Gives a value its own colour; two values may share one. */
    setGroupColor: (column: string, key: string, color: string) => {
      save(withLegendColor(saved, column, key, color));
    },
    /** Leaves a value out of the colouring, or brings it back. */
    toggleGroup: (column: string, key: string) => {
      setLeftOut((current) => {
        const kept = current.analysisId === analysisId ? current.byColumn : NO_LEFT_OUT;
        const excluded = kept[column] ?? [];
        return {
          analysisId,
          byColumn: {
            ...kept,
            [column]: excluded.includes(key)
              ? excluded.filter((value) => value !== key)
              : [...excluded, key],
          },
        };
      });
    },
  };
}
