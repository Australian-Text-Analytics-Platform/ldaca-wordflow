/**
 * The Model's note (issue 430): a short note the model writes beside a label
 * it found hard to choose. Notes live in a text column named after the
 * annotation column.
 */

const MODEL_NOTE_COLUMN_SUFFIX = '_model_note';

/** The column that holds the Model's notes for an annotation column. */
export const annotationNoteColumn = (annotationColumn: string): string =>
  `${annotationColumn}${MODEL_NOTE_COLUMN_SUFFIX}`;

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
