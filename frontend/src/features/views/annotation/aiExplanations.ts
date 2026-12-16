import type { ColumnFields } from '@/features/workspace/common/columnTypeOptions';
import { isArrowStringField } from '@/lib/arrow/arrowTable';

/**
 * The AI explanation (issues 430, 585): a short note the model writes with a
 * label, for the labels another coder could have chosen differently or for
 * every label. Explanations live in a text column named after the annotation
 * column, and the tables show them with the texts, not as a column.
 */

/** Which labels the model explains; "none" asks for no explanations. */
export type AiExplanationChoice = 'none' | 'unclear' | 'all';

export const AI_EXPLANATION_CHOICES: readonly { value: AiExplanationChoice; label: string }[] = [
  { value: 'none', label: 'None' },
  { value: 'unclear', label: 'Unclear cases' },
  { value: 'all', label: 'All' },
];

/**
 * A stored choice, or what a request holds. Before the three choices this was
 * a switch, so `true` reads as "unclear".
 */
export const parseAiExplanationChoice = (value: unknown): AiExplanationChoice =>
  value === 'all' ? 'all' : value === 'unclear' || value === true ? 'unclear' : 'none';

// Three underscores: a loaded dataset is unlikely to bring a column of this
// name by chance, where "<column>_explanation" is a common header.
const EXPLANATION_COLUMN_SUFFIX = '___explanation';

/** The column that holds the AI explanations for an annotation column. */
export const annotationNoteColumn = (annotationColumn: string): string =>
  `${annotationColumn}${EXPLANATION_COLUMN_SUFFIX}`;

/**
 * The explanations column a table shows with its texts: the text column named
 * after `labelColumn`, whoever made it. Null when the Data Block has none, or
 * when the table reads that column as something else (`columnsInUse`: its
 * texts, its annotation or its correction column).
 */
export const shownExplanationColumn = (
  labelColumn: string,
  columnFields: ColumnFields,
  columnsInUse: readonly (string | null | undefined)[],
): string | null => {
  const column = annotationNoteColumn(labelColumn);
  const field = columnFields.get(column);
  return field && isArrowStringField(field) && !columnsInUse.includes(column) ? column : null;
};

/** A cell of the explanations column as shown: null when it is empty or blank. */
export const explanationText = (value: unknown): string | null =>
  typeof value === 'string' && value.trim() ? value.trim() : null;

/**
 * The last argument of a cell edit: the explanations column to empty when a
 * label in `labelColumn` is changed by hand, for an explanation explains the
 * label it was written with. Empty when the Data Block has no such column, or
 * when the table reads that column as something else (`columnsInUse`: its
 * texts, its annotation or its correction column).
 */
export const noteColumnToClear = (
  labelColumn: string,
  dataColumns: readonly string[] | null | undefined,
  columnsInUse: readonly (string | null | undefined)[],
): [] | [string] => {
  const noteColumn = annotationNoteColumn(labelColumn);
  return dataColumns?.includes(noteColumn) && !columnsInUse.includes(noteColumn)
    ? [noteColumn]
    : [];
};

/** What to tell the person when a Run emptied earlier explanations. */
export const clearedNotesMessage = (
  noteColumn: string,
  clearedCount: number,
): { title: string; description: string } => ({
  title:
    clearedCount === 1
      ? `1 AI explanation was removed from "${noteColumn}"`
      : `${clearedCount.toLocaleString()} AI explanations were removed from "${noteColumn}"`,
  description:
    "This Run didn't ask for explanations, and an explanation belongs to one label, so the explanations of the rows it annotated again were emptied. If you no longer need the column, you can delete it in the Data Editor.",
});
