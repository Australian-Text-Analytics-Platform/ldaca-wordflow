import { describe, expect, it } from 'vitest';

import { annotationNoteColumn, clearedNotesMessage } from '../modelNotes';

describe('annotationNoteColumn', () => {
  it('names the notes column after the annotation column, as the backend does', () => {
    expect(annotationNoteColumn('stance')).toBe('stance_model_note');
  });
});

describe('clearedNotesMessage', () => {
  it('says how many notes were removed and that the column can be deleted', () => {
    const message = clearedNotesMessage('stance_model_note', 1234);

    expect(message.title).toBe('1,234 Model\'s notes were removed from "stance_model_note"');
    expect(message.description).toContain("didn't ask for notes");
    expect(message.description).toContain('delete it in the Data Editor');
  });

  it('uses the singular for one note', () => {
    expect(clearedNotesMessage('stance_model_note', 1).title).toBe(
      '1 Model\'s note was removed from "stance_model_note"',
    );
  });
});
