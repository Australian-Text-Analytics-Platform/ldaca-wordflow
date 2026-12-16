import { describe, expect, it } from 'vitest';

import { annotationNoteColumn, clearedNotesMessage, noteColumnToClear } from '../modelNotes';

describe('annotationNoteColumn', () => {
  it('names the notes column after the annotation column, as the backend does', () => {
    expect(annotationNoteColumn('stance')).toBe('stance_model_note');
  });
});

describe('noteColumnToClear', () => {
  const columns = ['text', 'stance', 'stance_model_note', 'gold'];

  it("gives a label column's own notes column when the Data Block has one", () => {
    expect(noteColumnToClear('stance', columns, ['text', 'gold'])).toEqual(['stance_model_note']);
  });

  it('gives nothing when the Data Block has no such column, or is still loading', () => {
    expect(noteColumnToClear('gold', columns, ['text', 'stance'])).toEqual([]);
    expect(noteColumnToClear('stance', undefined, ['text'])).toEqual([]);
  });

  it('never gives a column the table reads as its texts, annotation or correction', () => {
    // The texts sit in a column that carries the notes column's name.
    expect(noteColumnToClear('stance', columns, ['stance_model_note', null])).toEqual([]);
    expect(noteColumnToClear('stance', columns, ['text', 'stance_model_note'])).toEqual([]);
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
