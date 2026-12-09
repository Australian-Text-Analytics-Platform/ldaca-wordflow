/** The SQL Group runs: each row's group, the counts per group or pair, and a column's range. */
import { sqlIdentifier, sqlTable } from '@/api';
import {
  type GroupColumnSpec,
  type Grouping,
  MAX_COUNTED_GROUPS,
  MICROS_PER_MINUTE,
  binEdges,
  binWidth,
  dateBinEdges,
  dateIntervalSpan,
} from './splitGroups';

/**
 * A date or a date and time as whole minutes since 1970 (UTC). Casting to a
 * timestamp first gives microseconds whatever the column's own type and unit.
 */
const minuteSql = (col: string): string =>
  `FLOOR(CAST(CAST(${col} AS TIMESTAMP) AS BIGINT) / ${String(MICROS_PER_MINUTE)})`;

/** Months since year 0. */
const monthSql = (col: string): string =>
  `(EXTRACT(YEAR FROM ${col}) * 12 + EXTRACT(MONTH FROM ${col}) - 1)`;

/**
 * The earliest and latest moments of a date column in microseconds since
 * 1970, for `momentFromMicros`: where its ranges start by default, the full
 * range that equal ranges divide, and where the last range's name ends.
 */
export function dateRangeSql(nodeId: string, column: string): string {
  const micros = `CAST(CAST(${sqlIdentifier(column)} AS TIMESTAMP) AS BIGINT)`;
  return `SELECT MIN(${micros}) AS low, MAX(${micros}) AS high FROM ${sqlTable(nodeId)}`;
}

/** The shortest and longest times of an elapsed time column, in microseconds. */
export function elapsedRangeSql(nodeId: string, column: string): string {
  const micros = `CAST(${sqlIdentifier(column)} AS BIGINT)`;
  return `SELECT MIN(${micros}) AS low, MAX(${micros}) AS high FROM ${sqlTable(nodeId)}`;
}

/**
 * The SQL expression that gives each row its group in one column, and whether
 * the groups are listed most frequent first (plain text values) or in the
 * order of the expression. Null until the grouping is usable.
 */
function groupValueSql(
  column: string,
  grouping: Grouping,
  isCategory: boolean,
): { value: string; byCount: boolean } | null {
  const col = sqlIdentifier(column);
  // A category column lists its values in its own order (issue 318).
  if (grouping.kind === 'values' && isCategory) return { value: col, byCount: false };
  if (grouping.kind === 'values') {
    // Blank text joins the empty group, matching Filter's is empty (issue 166).
    const text = `CAST(${col} AS VARCHAR)`;
    return { value: `CASE WHEN TRIM(${text}) = '' THEN NULL ELSE ${text} END`, byCount: true };
  }
  if (grouping.kind === 'elapsed') {
    // Elapsed time casts to microseconds.
    const step = grouping.minutes * MICROS_PER_MINUTE;
    if (!Number.isFinite(step) || step <= 0) return null;
    return { value: `FLOOR(CAST(${col} AS BIGINT) / ${String(step)})`, byCount: false };
  }
  if (grouping.kind === 'dateInterval') {
    const span = dateIntervalSpan(grouping);
    if (!span) return null;
    // Everything before the start is range -1.
    const position = span.byMonth ? monthSql(col) : minuteSql(col);
    return {
      value: `CASE WHEN ${position} < ${String(span.start)} THEN -1 ELSE FLOOR((${position} - ${String(span.start)}) / ${String(span.length)}) END`,
      byCount: false,
    };
  }
  if (grouping.kind === 'dateBins') {
    const bins = dateBinEdges(grouping);
    if (!bins) return null;
    const minute = minuteSql(col);
    // A moment falls in the first range whose end it is before; the last
    // range takes the rest.
    const inner = bins.edges
      .slice(1, -1)
      .map((edge, index) => `WHEN ${minute} < ${String(edge)} THEN ${String(index)} `)
      .join('');
    return {
      value: `CASE WHEN ${col} IS NULL THEN NULL ${inner}ELSE ${String(bins.edges.length - 2)} END`,
      byCount: false,
    };
  }
  if (grouping.kind === 'bins') {
    const bins = binEdges(grouping);
    if (!bins) return null;
    if (bins.whole) {
      // A number falls in the first range whose end it is under; the last
      // range takes the rest.
      const inner = bins.edges
        .slice(1, -1)
        .map((edge, index) => `WHEN ${col} < ${String(edge)} THEN ${String(index)} `)
        .join('');
      return {
        value: `CASE WHEN ${col} IS NULL THEN NULL ${inner}ELSE ${String(bins.edges.length - 2)} END`,
        byCount: false,
      };
    }
  }
  const start = grouping.kind === 'interval' ? grouping.start : grouping.low;
  const size = grouping.kind === 'interval' ? grouping.size : binWidth(grouping);
  if (!Number.isFinite(start) || !Number.isFinite(size) || size <= 0) return null;
  // Ranges of a decimal size, such as 0.1: a value on a boundary (0.3) must
  // land in the range that starts there, though 0.3 / 0.1 is just under 3.
  const slack =
    grouping.kind === 'interval' && !(Number.isInteger(start) && Number.isInteger(size))
      ? ' + 0.000000001'
      : '';
  return {
    value: `FLOOR((${col} - ${String(start)}) / ${String(size)}${slack})`,
    byCount: false,
  };
}

/**
 * Counts rows per group, most frequent first for values. Up to
 * MAX_COUNTED_GROUPS groups are counted, so that more than MAX_GROUPS can be
 * reported by their number. A category column lists its values in its own
 * order instead (issue 318).
 */
export function groupCountSql(
  nodeId: string,
  column: string,
  grouping: Grouping,
  isCategory = false,
): string | null {
  const group = groupValueSql(column, grouping, isCategory);
  if (!group) return null;
  const order = group.byCount ? 'n DESC, value ASC NULLS LAST' : 'value ASC NULLS LAST';
  return `SELECT ${group.value} AS value, COUNT(*) AS n FROM ${sqlTable(nodeId)} GROUP BY value ORDER BY ${order} LIMIT ${String(MAX_COUNTED_GROUPS)}`;
}

/** The names the two group expressions of a pair have in its count; no Data Block column has them. */
export const PAIR_FIRST = 'wf_group_1';
export const PAIR_SECOND = 'wf_group_2';

/**
 * Counts rows per combination of two columns' groups (issue 544), in one
 * GROUP BY over both group expressions, so only combinations that have rows
 * come back. Null until both groupings are usable.
 */
export function groupPairCountSql(
  nodeId: string,
  first: GroupColumnSpec,
  second: GroupColumnSpec,
): string | null {
  const a = groupValueSql(first.column, first.grouping, first.isCategory ?? false);
  const b = groupValueSql(second.column, second.grouping, second.isCategory ?? false);
  if (!a || !b) return null;
  return `SELECT ${a.value} AS ${PAIR_FIRST}, ${b.value} AS ${PAIR_SECOND}, COUNT(*) AS n FROM ${sqlTable(nodeId)} GROUP BY ${PAIR_FIRST}, ${PAIR_SECOND} ORDER BY ${PAIR_FIRST} ASC NULLS LAST, ${PAIR_SECOND} ASC NULLS LAST LIMIT ${String(MAX_COUNTED_GROUPS)}`;
}

/** The low and high values of a number column, for equal-width bins. */
export function rangeSql(nodeId: string, column: string): string {
  const col = sqlIdentifier(column);
  return `SELECT MIN(${col}) AS low, MAX(${col}) AS high FROM ${sqlTable(nodeId)}`;
}
