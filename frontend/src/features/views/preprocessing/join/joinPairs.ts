/**
 * Pure helpers for Join's pairs of columns (issue 541): which columns each
 * picker offers, what a new pair starts as, whether a pair's two columns can
 * match, and the SQL that tells whether the join will multiply rows.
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

/** One side's key values that more than one row has, as `k0, k1, …`. */
const repeatedKeysSql = (nodeId: string, columns: readonly string[]): string =>
  `SELECT ${columns
    .map((column, index) => `${sqlIdentifier(column)} AS k${String(index)}`)
    .join(', ')} FROM ${sqlTable(nodeId)} GROUP BY ${keyList(columns)} HAVING COUNT(*) > 1`;

/**
 * Counts the key values that repeat in both Data Blocks, as `n`. Each such
 * value multiplies rows: every left row with it is paired with every right
 * row with it. A key that is unique on either side gives 0, the ordinary
 * lookup join. Empty key cells never match, so they are not counted.
 */
export function repeatedOnBothSidesSql(
  leftNodeId: string,
  rightNodeId: string,
  pairs: readonly JoinPair[],
): string {
  const on = pairs.map((_, index) => `l.k${String(index)} = r.k${String(index)}`).join(' AND ');
  return `SELECT COUNT(*) AS n FROM (${repeatedKeysSql(
    leftNodeId,
    pairs.map((pair) => pair.left),
  )}) AS l INNER JOIN (${repeatedKeysSql(
    rightNodeId,
    pairs.map((pair) => pair.right),
  )}) AS r ON ${on}`;
}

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
