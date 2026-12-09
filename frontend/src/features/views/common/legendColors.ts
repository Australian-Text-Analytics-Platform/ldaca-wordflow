import type { LegendColors } from '@/api';

/**
 * Legend colours people chose (issue 557), saved with the tab and so kept
 * when the Project is opened again. One map per tab: by what was coloured
 * (a Topic Modelling "Colour by" column, the Trends grouping, Concordance's
 * terms), then by the value as its legend names it.
 * Used by: Topic Modelling, Trends and the Concordance dispersion chart.
 */
export const legendColorsFor = (
  saved: LegendColors | null | undefined,
  scope: string | null,
): Record<string, string> => {
  const colors = scope === null ? undefined : saved?.[scope];
  if (!colors) return {};
  // The generated type marks each entry optional; saved maps hold no gaps.
  return Object.fromEntries(
    Object.entries(colors).filter((entry): entry is [string, string] => entry[1] !== undefined),
  );
};

/** The saved map with one value's colour set. */
export const withLegendColor = (
  saved: LegendColors | null | undefined,
  scope: string,
  key: string,
  color: string,
): LegendColors => ({ ...saved, [scope]: { ...saved?.[scope], [key]: color } });

/** A value's chosen colour, or the colour the chart would give it. */
export const legendColorOr = (
  chosen: Record<string, string>,
  key: string,
  fallback: string,
): string => chosen[key] ?? fallback;
