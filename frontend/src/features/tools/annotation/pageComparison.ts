import type { AnnotationComparison, AnnotationPrediction } from '@/features/tools/annotation/api';

/** Preview is bounded to one page. Presentation comparisons never submit another prediction. */
export function pageComparison(
  column: string,
  predictions: AnnotationPrediction[],
  values: unknown[],
  codes: string[] | null,
  order?: string[],
): AnnotationComparison {
  const valid = (value: unknown) => {
    if (typeof value !== 'string' || !value.trim()) return null;
    const label = order?.includes(value) ? value : value.trim();
    if (order?.length && !order.includes(label)) return null;
    return codes === null || codes.includes(label) ? label : null;
  };
  const result: AnnotationComparison = {
    column,
    included: 0,
    excluded: 0,
    agreement: null,
    kappa: null,
    alpha: null,
    matrix: [],
  };
  const margins = new Map<string, { a: number; b: number }>();
  let agreements = 0;
  for (const [index, prediction] of predictions.entries()) {
    const a = prediction?.status === 'success' ? valid(prediction.label) : null;
    const b = valid(values[index]);
    if (a === null || b === null) {
      result.excluded++;
      continue;
    }
    result.included++;
    if (a === b) agreements++;
    const left = margins.get(a) ?? { a: 0, b: 0 };
    left.a++;
    margins.set(a, left);
    const right = margins.get(b) ?? { a: 0, b: 0 };
    right.b++;
    margins.set(b, right);
    const pair = result.matrix.find((p) => p.annotation === a && p.comparison === b);
    if (pair) pair.count++;
    else result.matrix.push({ annotation: a, comparison: b, count: 1 });
  }
  result.matrix.sort(
    (a, b) => a.annotation.localeCompare(b.annotation) || a.comparison.localeCompare(b.comparison),
  );
  const n = result.included;
  if (!n) return result;
  const observed = agreements / n;
  const expected = [...margins.values()].reduce((sum, m) => sum + (m.a / n) * (m.b / n), 0);
  result.agreement = observed;
  if (expected < 1) result.kappa = (observed - expected) / (1 - expected);
  const ratings = 2 * n;
  const same = [...margins.values()].reduce((sum, m) => sum + (m.a + m.b) * (m.a + m.b - 1), 0);
  const disagreement = 1 - same / (ratings * (ratings - 1));
  if (disagreement > 0) result.alpha = 1 - (1 - observed) / disagreement;
  if (order && order.length >= 2) {
    const rank = new Map(order.map((label, index) => [label, index]));
    const pairs = result.matrix.filter(
      ({ annotation, comparison }) => rank.has(annotation) && rank.has(comparison),
    );
    const counts = order.map(() => ({ left: 0, right: 0 }));
    for (const entry of pairs) {
      counts[rank.get(entry.annotation)!]!.left += entry.count;
      counts[rank.get(entry.comparison)!]!.right += entry.count;
    }
    const paired = counts.reduce((sum, count) => sum + count.left, 0);
    if (paired > 0) {
      let prefix = 0;
      const midpoints = counts.map(({ left, right }) => {
        const midpoint = prefix + (left + right) / 2;
        prefix += left + right;
        return midpoint;
      });
      const observedDistance = (coordinates: number[]) =>
        pairs.reduce(
          (sum, { annotation, comparison, count }) =>
            sum +
            count *
              (coordinates[rank.get(annotation)!]! - coordinates[rank.get(comparison)!]!) ** 2,
          0,
        );
      const ranks = order.map((_, index) => index);
      const moment = (weights: number[], coords: number[], power: number) =>
        weights.reduce((sum, weight, index) => sum + weight * coords[index]! ** power, 0);
      const left = counts.map((count) => count.left);
      const right = counts.map((count) => count.right);
      const pooled = counts.map((count) => count.left + count.right);
      const expectedKappa =
        moment(left, ranks, 2) +
        moment(right, ranks, 2) -
        (2 * moment(left, ranks, 1) * moment(right, ranks, 1)) / paired;
      const expectedAlpha =
        (2 * paired * moment(pooled, midpoints, 2) - moment(pooled, midpoints, 1) ** 2) /
        (2 * paired - 1);
      if (expectedKappa > 0) result.weighted_kappa = 1 - observedDistance(ranks) / expectedKappa;
      if (expectedAlpha > 0) result.ordinal_alpha = 1 - observedDistance(midpoints) / expectedAlpha;
    }
  }
  return result;
}
