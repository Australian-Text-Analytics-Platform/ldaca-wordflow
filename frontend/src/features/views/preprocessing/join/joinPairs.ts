/**
 * Pure helpers for Join's pairs of columns (issue 541): which columns each
 * picker offers, what a new pair starts as, and whether a pair's two columns
 * can match; and for the match summary (issue 542): the SQL that counts how
 * well the two Data Blocks match, and the words that report it.
 */
import { sqlIdentifier, sqlTable } from '@/api';
import type { JoinType } from '../types';

/**
 * One row of the Join card: a column of the left Data Block and the column of
 * the right Data Block it has to equal. Either is `''` until it is chosen.
 */
export interface JoinPair {
  left: string;
  right: string;
}

/** A column a pair can use, with its type in the Data Editor's words. */
export interface JoinColumn {
  name: string;
  typeLabel: string;
}

export type JoinSide = 'left' | 'right';

const typeOf = (columns: readonly JoinColumn[], name: string): string | undefined =>
  columns.find((column) => column.name === name)?.typeLabel;

/** Whether every pair has a column on both sides. */
export const pairsComplete = (pairs: readonly JoinPair[]): boolean =>
  pairs.length > 0 && pairs.every((pair) => pair.left !== '' && pair.right !== '');

/**
 * The columns one picker offers: every column of its Data Block that no other
 * pair uses on that side, because a column can be in one pair only.
 */
export function pairColumnOptions(
  columns: readonly JoinColumn[],
  pairs: readonly JoinPair[],
  side: JoinSide,
  row: number,
): JoinColumn[] {
  const usedElsewhere = new Set(
    pairs.filter((_, index) => index !== row).map((pair) => pair[side]),
  );
  return columns.filter((column) => !usedElsewhere.has(column.name));
}

/**
 * What "Add another pair of columns" adds: the next column name both Data
 * Blocks have, with the same type in both, that no pair uses yet. With none
 * left, the pair is empty and the user chooses both columns.
 */
export function nextPair(
  leftColumns: readonly JoinColumn[],
  rightColumns: readonly JoinColumn[],
  pairs: readonly JoinPair[],
): JoinPair {
  const usedLeft = new Set(pairs.map((pair) => pair.left));
  const usedRight = new Set(pairs.map((pair) => pair.right));
  const shared = leftColumns.find(
    (column) =>
      !usedLeft.has(column.name) &&
      !usedRight.has(column.name) &&
      typeOf(rightColumns, column.name) === column.typeLabel,
  );
  return shared ? { left: shared.name, right: shared.name } : { left: '', right: '' };
}

/**
 * Why a pair's two columns cannot match, or null. Columns of different types
 * never match; the server refuses the join with the same advice, and this
 * says it beside the pair before a preview is asked for.
 */
export function pairTypeMismatch(
  pair: JoinPair,
  leftColumns: readonly JoinColumn[],
  rightColumns: readonly JoinColumn[],
): string | null {
  const leftType = typeOf(leftColumns, pair.left);
  const rightType = typeOf(rightColumns, pair.right);
  if (!leftType || !rightType || leftType === rightType) return null;
  return `"${pair.left}" (${leftType}) and "${pair.right}" (${rightType}) are different types, so no rows would match. Choose columns of the same type, or change one column's type in the Data Editor first.`;
}

/** Join types that add a row for every match; Keep matches and Keep non-matches never do. */
export const joinTypeMultipliesRows = (joinType: JoinType): boolean =>
  joinType !== 'semi' && joinType !== 'anti';

const keyList = (columns: readonly string[]): string => columns.map(sqlIdentifier).join(', ');

/** One side's key values with the number of rows that have each, as `k0, k1, …, c`. */
const keyCountsSql = (nodeId: string, columns: readonly string[]): string =>
  `SELECT ${columns
    .map((column, index) => `${sqlIdentifier(column)} AS k${String(index)}`)
    .join(', ')}, COUNT(*) AS c FROM ${sqlTable(nodeId)} GROUP BY ${keyList(columns)}`;

/**
 * How well two Data Blocks match on the chosen pairs (issue 542), counted
 * over all their rows.
 */
export interface MatchSummary {
  leftRows: number;
  rightRows: number;
  /** Left rows that have at least one match on the right. */
  leftMatched: number;
  /** Right rows that have at least one match on the left. */
  rightMatched: number;
  /** Rows of an Inner join: every left row with every right row it matches. */
  matchedPairs: number;
  /** Key values that more than one row has in both Data Blocks; each multiplies rows. */
  repeatedKeys: number;
}

/**
 * One row of counts for `readMatchSummary`. Each side is first reduced to
 * its key values and how many rows have each, and those two short tables are
 * joined, so the count never builds the joined rows: a key that repeats a
 * thousand times on both sides is one row here, not a million. Empty key
 * cells never match, as in the join itself.
 */
export function matchSummarySql(
  leftNodeId: string,
  rightNodeId: string,
  pairs: readonly JoinPair[],
): string {
  const on = pairs.map((_, index) => `l.k${String(index)} = r.k${String(index)}`).join(' AND ');
  const matched =
    'SELECT COALESCE(SUM(l.c), 0) AS left_matched, COALESCE(SUM(r.c), 0) AS right_matched, ' +
    // COUNT is 32-bit in Polars SQL; the product needs more room.
    'COALESCE(SUM(CAST(l.c AS BIGINT) * CAST(r.c AS BIGINT)), 0) AS matched_pairs, ' +
    'COALESCE(SUM(CASE WHEN l.c > 1 AND r.c > 1 THEN 1 ELSE 0 END), 0) AS repeated_keys ' +
    `FROM (${keyCountsSql(
      leftNodeId,
      pairs.map((pair) => pair.left),
    )}) AS l INNER JOIN (${keyCountsSql(
      rightNodeId,
      pairs.map((pair) => pair.right),
    )}) AS r ON ${on}`;
  return (
    `SELECT (SELECT COUNT(*) FROM ${sqlTable(leftNodeId)}) AS left_rows, ` +
    `(SELECT COUNT(*) FROM ${sqlTable(rightNodeId)}) AS right_rows, m.* FROM (${matched}) AS m`
  );
}

/** The counts of `matchSummarySql`'s one row, or null when it is missing or not numbers. */
export function readMatchSummary(row: Record<string, unknown> | undefined): MatchSummary | null {
  if (!row) return null;
  const summary: MatchSummary = {
    leftRows: Number(row.left_rows),
    rightRows: Number(row.right_rows),
    leftMatched: Number(row.left_matched),
    rightMatched: Number(row.right_matched),
    matchedPairs: Number(row.matched_pairs),
    repeatedKeys: Number(row.repeated_keys),
  };
  return Object.values(summary).every((value) => Number.isFinite(value)) ? summary : null;
}

/** How many rows the join gives, from the counts and the join type. */
export function joinResultRows(summary: MatchSummary, joinType: JoinType): number {
  const leftOnly = summary.leftRows - summary.leftMatched;
  const rightOnly = summary.rightRows - summary.rightMatched;
  switch (joinType) {
    case 'inner':
      return summary.matchedPairs;
    case 'left':
      return summary.matchedPairs + leftOnly;
    case 'right':
      return summary.matchedPairs + rightOnly;
    case 'full':
      return summary.matchedPairs + leftOnly + rightOnly;
    case 'semi':
      return summary.leftMatched;
    case 'anti':
      return leftOnly;
  }
}

const count = (value: number): string => value.toLocaleString('en-AU');
const rows = (value: number): string => `${count(value)} ${value === 1 ? 'row' : 'rows'}`;

/**
 * The match summary above the preview: how many rows of each Data Block
 * found a match, and how many rows the chosen join type will give. The first
 * two sentences are the same for every join type.
 */
export function matchSummarySentences(
  summary: MatchSummary,
  joinType: JoinType,
  leftName: string,
  rightName: string,
): string[] {
  const { leftRows, rightRows, leftMatched, rightMatched } = summary;
  const leftOnly = leftRows - leftMatched;
  const rightOnly = rightRows - rightMatched;

  const left =
    leftRows === 0
      ? `${leftName} has no rows.`
      : leftOnly === 0
        ? leftRows === 1
          ? `The 1 row of ${leftName} has a match in ${rightName}.`
          : `All ${count(leftRows)} rows of ${leftName} have a match in ${rightName}.`
        : leftMatched === 0
          ? leftRows === 1
            ? `The 1 row of ${leftName} has no match in ${rightName}.`
            : `None of the ${count(leftRows)} rows of ${leftName} has a match in ${rightName}.`
          : `${count(leftMatched)} of ${count(leftRows)} rows of ${leftName} have a match in ${rightName}; ${count(leftOnly)} ${leftOnly === 1 ? 'does' : 'do'} not.`;

  const right =
    rightRows === 0
      ? `${rightName} has no rows.`
      : rightOnly === 0
        ? rightRows === 1
          ? `The 1 row of ${rightName} is matched.`
          : `All ${count(rightRows)} rows of ${rightName} are matched.`
        : `${count(rightOnly)} of ${count(rightRows)} rows of ${rightName} ${rightOnly === 1 ? 'matches' : 'match'} nothing in ${leftName}.`;

  return [left, right, `The result will have ${rows(joinResultRows(summary, joinType))}.`];
}

/** Whether no left row found a match: usually the wrong columns, or values that differ in spelling. */
export const nothingMatches = (summary: MatchSummary): boolean =>
  summary.leftRows > 0 && summary.rightRows > 0 && summary.leftMatched === 0;

/**
 * The note shown when the join will multiply rows: what happens, and that
 * another pair of columns may be what is missing.
 */
export function multiplyNote(
  pairs: readonly JoinPair[],
  leftName: string,
  rightName: string,
): string {
  const [first] = pairs;
  const same =
    pairs.length === 1 && first && first.left === first.right
      ? `the same "${first.left}"`
      : 'the same values in the chosen columns';
  return `Both Data Blocks have several rows with ${same}, so each of those rows in ${leftName} is paired with every one of them in ${rightName}. If rows should match on more columns, add another pair of columns.`;
}
