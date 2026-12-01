import type { CellPatch } from './api';

export interface InsertedRow {
  id: string;
  before: string | null;
  values: Record<string, string | null>;
}

export interface Draft {
  patches: Map<string, CellPatch>;
  deletions: Set<string>;
  insertions: InsertedRow[];
}

export interface SnapshotRow {
  ref: string;
  values: Record<string, string | null>;
}

/** Retain other column values on reused rows and keep reserved rows untouched. */
export function stageRowReplacement(
  previous: Draft,
  rows: SnapshotRow[],
  replacements: InsertedRow[],
  identityColumn: string,
): Draft {
  const patches = new Map(previous.patches);
  const deletions = new Set(previous.deletions);
  const reserved = (value: string | null | undefined) =>
    value?.trim().toLowerCase() === '__task_context__';

  const candidates = rows.filter(({ ref, values }) => {
    const changed = previous.patches.get(JSON.stringify([ref, identityColumn]));
    return !deletions.has(ref) && !reserved(changed ? changed.value : values[identityColumn]);
  });

  for (const [index, row] of candidates.entries()) {
    const replacement = replacements[index];
    if (!replacement) {
      deletions.add(row.ref);
      continue;
    }
    for (const [column, value] of Object.entries(replacement.values)) {
      const key = JSON.stringify([row.ref, column]);
      if (value === row.values[column]) patches.delete(key);
      else patches.set(key, { row_ref: row.ref, column, value });
    }
  }
  for (const [key, patch] of patches) {
    if (deletions.has(patch.row_ref)) patches.delete(key);
  }

  let replacementIndex = candidates.length;
  const insertions = previous.insertions.flatMap((row) => {
    if (reserved(row.values[identityColumn])) return [row];
    const replacement = replacements[replacementIndex++];
    return replacement
      ? [{ ...row, before: null, values: { ...row.values, ...replacement.values } }]
      : [];
  });

  return {
    patches,
    deletions,
    insertions: [...insertions, ...replacements.slice(replacementIndex)],
  };
}
