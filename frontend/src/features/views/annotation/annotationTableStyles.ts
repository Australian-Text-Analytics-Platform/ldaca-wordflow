/**
 * Column widths shared by the Annotation Manual, Preview and Review tables.
 *
 * The text column keeps a readable width however many columns are shown
 * beside it (issue 581): the other columns never wrap, so with many of them
 * the text was squeezed to a few words a line and each row grew very tall.
 * Past this width the table scrolls sideways instead. The app's root font is
 * 13px, so 28rem is about 364px, some 55 characters a line.
 */
export const ANNOTATION_TEXT_CELL_CLASS = 'min-w-[28rem] break-words whitespace-pre-wrap';

/** The Model's note column: a note of 20 words in about four lines. */
export const ANNOTATION_NOTE_HEAD_CLASS = 'min-w-64';
export const ANNOTATION_NOTE_CELL_CLASS = `${ANNOTATION_NOTE_HEAD_CLASS} break-words text-description`;
