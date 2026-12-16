import { Field, Int32, Utf8 } from 'apache-arrow';
import { describe, expect, it } from 'vitest';

import {
  annotationNoteColumn,
  clearedNotesMessage,
  explanationText,
  noteColumnToClear,
  parseAiExplanationChoice,
  shownExplanationColumn,
} from '../aiExplanations';

describe('parseAiExplanationChoice', () => {
  it('reads the three choices, and nothing else as "none"', () => {
    expect(parseAiExplanationChoice('unclear')).toBe('unclear');
    expect(parseAiExplanationChoice('all')).toBe('all');
    expect(parseAiExplanationChoice('none')).toBe('none');
    expect(parseAiExplanationChoice(undefined)).toBe('none');
    expect(parseAiExplanationChoice(null)).toBe('none');
    expect(parseAiExplanationChoice('some')).toBe('none');
  });

  it('reads the switch it once was: on meant unclear cases', () => {
    expect(parseAiExplanationChoice(true)).toBe('unclear');
    expect(parseAiExplanationChoice(false)).toBe('none');
  });
});

describe('annotationNoteColumn', () => {
  it('names the explanations column after the annotation column, as the backend does', () => {
    expect(annotationNoteColumn('stance')).toBe('stance___explanation');
  });
});

describe('shownExplanationColumn', () => {
  const fields = new Map([
    ['text', new Field('text', new Utf8())],
    ['stance', new Field('stance', new Utf8())],
    ['stance___explanation', new Field('stance___explanation', new Utf8())],
    ['score', new Field('score', new Utf8())],
    ['score___explanation', new Field('score___explanation', new Int32())],
    // A dataset's own column: one underscore is not the explanations column.
    ['topic', new Field('topic', new Utf8())],
    ['topic_explanation', new Field('topic_explanation', new Utf8())],
  ]);

  it("gives an annotation column's explanations column, whoever made it", () => {
    expect(shownExplanationColumn('stance', fields, ['text', null])).toBe('stance___explanation');
  });

  it('gives nothing without such a column, or when it is not text', () => {
    expect(shownExplanationColumn('text', fields, [])).toBeNull();
    expect(shownExplanationColumn('score', fields, [])).toBeNull();
    expect(shownExplanationColumn('topic', fields, [])).toBeNull();
    expect(shownExplanationColumn('stance', new Map(), [])).toBeNull();
  });

  it('gives nothing when the table reads that column as its texts or correction', () => {
    expect(shownExplanationColumn('stance', fields, ['stance___explanation'])).toBeNull();
    expect(shownExplanationColumn('stance', fields, ['text', 'stance___explanation'])).toBeNull();
  });
});

describe('explanationText', () => {
  it('gives the trimmed text, and nothing for an empty, blank or non-text cell', () => {
    expect(explanationText('  Fits two codes.  ')).toBe('Fits two codes.');
    expect(explanationText('   ')).toBeNull();
    expect(explanationText('')).toBeNull();
    expect(explanationText(null)).toBeNull();
    expect(explanationText(3)).toBeNull();
  });
});

describe('noteColumnToClear', () => {
  const columns = ['text', 'stance', 'stance___explanation', 'gold'];

  it("gives a label column's own explanations column when the Data Block has one", () => {
    expect(noteColumnToClear('stance', columns, ['text', 'gold'])).toEqual([
      'stance___explanation',
    ]);
  });

  it('gives nothing when the Data Block has no such column, or is still loading', () => {
    expect(noteColumnToClear('gold', columns, ['text', 'stance'])).toEqual([]);
    expect(noteColumnToClear('stance', undefined, ['text'])).toEqual([]);
  });

  it('never gives a column the table reads as its texts, annotation or correction', () => {
    // The texts sit in a column that carries the explanations column's name.
    expect(noteColumnToClear('stance', columns, ['stance___explanation', null])).toEqual([]);
    expect(noteColumnToClear('stance', columns, ['text', 'stance___explanation'])).toEqual([]);
  });
});

describe('clearedNotesMessage', () => {
  it('says how many explanations were removed and that the column can be deleted', () => {
    const message = clearedNotesMessage('stance___explanation', 1234);

    expect(message.title).toBe('1,234 AI explanations were removed from "stance___explanation"');
    expect(message.description).toContain("didn't ask for explanations");
    expect(message.description).toContain('delete it in the Data Editor');
  });

  it('uses the singular for one explanation', () => {
    expect(clearedNotesMessage('stance___explanation', 1).title).toBe(
      '1 AI explanation was removed from "stance___explanation"',
    );
  });
});
