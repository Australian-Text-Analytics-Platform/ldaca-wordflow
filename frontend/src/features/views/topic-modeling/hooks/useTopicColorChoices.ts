import { useState } from 'react';

import type { TopicColorChoices } from '../components/results/topicModelingGraph';

interface TopicColorChoicesState {
  analysisId: string | null;
  byColumn: Record<string, TopicColorChoices>;
}

const NO_CHOICES: Record<string, TopicColorChoices> = {};
const EMPTY_CHOICES: TopicColorChoices = { colors: {}, excluded: [] };

/**
 * What the user chose on the Colour by legend (Chao, 9 Dec 2026): a colour
 * for a value, and values left out of the colouring.
 * Used by: TopicModelingFeature.
 * Why: like the Colour by column itself, these are view choices for one
 * Analysis, kept while its tab is open; a new run starts with the palette
 * colours and every value coloured. They are kept per column, so choosing
 * another column and coming back keeps them.
 */
export function useTopicColorChoices(analysisId: string | null) {
  const [state, setState] = useState<TopicColorChoicesState>({ analysisId: null, byColumn: {} });
  const byColumn = state.analysisId === analysisId ? state.byColumn : NO_CHOICES;

  const change = (column: string, next: (choices: TopicColorChoices) => TopicColorChoices) => {
    setState((current) => {
      const kept = current.analysisId === analysisId ? current.byColumn : NO_CHOICES;
      return { analysisId, byColumn: { ...kept, [column]: next(kept[column] ?? EMPTY_CHOICES) } };
    });
  };

  return {
    /** The choices for a column, or null when none were made. */
    choicesFor: (column: string | null): TopicColorChoices | null =>
      column === null ? null : (byColumn[column] ?? null),
    /** Gives a value its own colour; two values may share one. */
    setGroupColor: (column: string, key: string, color: string) => {
      change(column, (choices) => ({ ...choices, colors: { ...choices.colors, [key]: color } }));
    },
    /** Leaves a value out of the colouring, or brings it back. */
    toggleGroup: (column: string, key: string) => {
      change(column, (choices) => ({
        ...choices,
        excluded: choices.excluded.includes(key)
          ? choices.excluded.filter((excluded) => excluded !== key)
          : [...choices.excluded, key],
      }));
    },
  };
}
