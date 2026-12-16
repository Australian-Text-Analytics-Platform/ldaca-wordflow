/**
 * The Model's note (issue 430): a short note the model writes beside a label
 * it found hard to choose. Notes live in a text column named after the
 * annotation column.
 */

const MODEL_NOTE_COLUMN_SUFFIX = '_model_note';

/** The column that holds the Model's notes for an annotation column. */
export const annotationNoteColumn = (annotationColumn: string): string =>
  `${annotationColumn}${MODEL_NOTE_COLUMN_SUFFIX}`;

/**
 * The last argument of a cell edit: the notes column to empty when a label in
 * `labelColumn` is changed by hand, for a note explains the label it was
 * written with. Empty when the Data Block has no such column, or when the
 * table reads that column as something else (`columnsInUse`: its texts, its
 * annotation or its correction column).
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

/** What to tell the person when a Run emptied earlier notes. */
export const clearedNotesMessage = (
  noteColumn: string,
  clearedCount: number,
): { title: string; description: string } => ({
  title:
    clearedCount === 1
      ? `1 Model's note was removed from "${noteColumn}"`
      : `${clearedCount.toLocaleString()} Model's notes were removed from "${noteColumn}"`,
  description:
    "This Run didn't ask for notes, and a note explains one label, so the notes of the rows it annotated again were emptied. If you no longer need the column, you can delete it in the Data Editor.",
});
