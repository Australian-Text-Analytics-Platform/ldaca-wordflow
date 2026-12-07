import { describe, expect, it } from 'vitest';

import {
  type JoinColumn,
  joinTypeMultipliesRows,
  multiplyNote,
  nextPair,
  pairColumnOptions,
  pairsComplete,
  pairTypeMismatch,
  repeatedOnBothSidesSql,
} from '../joinPairs';

const text = (name: string): JoinColumn => ({ name, typeLabel: 'text' });
const whole = (name: string): JoinColumn => ({ name, typeLabel: 'whole number' });

// The tables of issue 541: a speaker code is unique within a file only.
const TURNS = [text('source_file'), whole('turn_number'), text('speaker_code'), text('text')];
const SPEAKERS = [text('source_file'), text('speaker_code'), text('speaker')];

describe('join pairs', () => {
  it('fills an added pair with the next shared column of the same type', () => {
    const first = { left: 'source_file', right: 'source_file' };

    expect(nextPair(TURNS, SPEAKERS, [first])).toEqual({
      left: 'speaker_code',
      right: 'speaker_code',
    });
  });

  it('leaves an added pair empty when no shared column is left', () => {
    const pairs = [
      { left: 'source_file', right: 'source_file' },
      { left: 'speaker_code', right: 'speaker_code' },
    ];

    expect(nextPair(TURNS, SPEAKERS, pairs)).toEqual({ left: '', right: '' });
  });

  it('does not suggest a shared name whose types differ, or one already used on either side', () => {
    const left = [text('id'), text('code'), text('file')];
    const right = [whole('id'), text('code'), text('file')];

    // `id` differs in type; `code` is already the right column of a pair.
    expect(nextPair(left, right, [{ left: 'file', right: 'code' }])).toEqual({
      left: '',
      right: '',
    });
  });

  it('offers each picker the columns no other pair uses on its side', () => {
    const pairs = [
      { left: 'source_file', right: 'source_file' },
      { left: 'speaker_code', right: '' },
    ];

    expect(pairColumnOptions(TURNS, pairs, 'left', 0).map((column) => column.name)).toEqual([
      'source_file',
      'turn_number',
      'text',
    ]);
    expect(pairColumnOptions(SPEAKERS, pairs, 'right', 1).map((column) => column.name)).toEqual([
      'speaker_code',
      'speaker',
    ]);
  });

  it('is complete only when every pair has both columns', () => {
    expect(pairsComplete([])).toBe(false);
    expect(pairsComplete([{ left: 'a', right: 'b' }])).toBe(true);
    expect(
      pairsComplete([
        { left: 'a', right: 'b' },
        { left: 'c', right: '' },
      ]),
    ).toBe(false);
  });

  it('says why two columns of different types cannot match', () => {
    expect(pairTypeMismatch({ left: 'turn_number', right: 'speaker' }, TURNS, SPEAKERS)).toBe(
      '"turn_number" (whole number) and "speaker" (text) are different types, so no rows would match. Choose columns of the same type, or change one column\'s type in the Data Editor first.',
    );
    expect(pairTypeMismatch({ left: 'text', right: 'speaker' }, TURNS, SPEAKERS)).toBeNull();
    expect(pairTypeMismatch({ left: '', right: 'speaker' }, TURNS, SPEAKERS)).toBeNull();
  });

  it('counts the key values that repeat in both Data Blocks', () => {
    expect(
      repeatedOnBothSidesSql('left-id', 'right-id', [
        { left: 'source_file', right: 'file' },
        { left: 'speaker_code', right: 'code' },
      ]),
    ).toBe(
      'SELECT COUNT(*) AS n FROM (SELECT "source_file" AS k0, "speaker_code" AS k1 FROM "left-id" GROUP BY "source_file", "speaker_code" HAVING COUNT(*) > 1) AS l INNER JOIN (SELECT "file" AS k0, "code" AS k1 FROM "right-id" GROUP BY "file", "code" HAVING COUNT(*) > 1) AS r ON l.k0 = r.k0 AND l.k1 = r.k1',
    );
  });

  it('quotes column names in the SQL', () => {
    expect(repeatedOnBothSidesSql('l', 'r', [{ left: 'a "b"', right: 'c' }])).toContain(
      'SELECT "a ""b""" AS k0 FROM "l" GROUP BY "a ""b"""',
    );
  });

  it('names the column in the note when one pair shares its name', () => {
    expect(multiplyNote([{ left: 'source_file', right: 'source_file' }], 'turns', 'speakers')).toBe(
      'Both Data Blocks have several rows with the same "source_file", so each of those rows in turns is paired with every one of them in speakers. If rows should match on more columns, add another pair of columns.',
    );
    expect(multiplyNote([{ left: 'source_file', right: 'file' }], 'turns', 'speakers')).toContain(
      'the same values in the chosen columns',
    );
  });

  it('never expects Keep matches or Keep non-matches to multiply rows', () => {
    expect(joinTypeMultipliesRows('semi')).toBe(false);
    expect(joinTypeMultipliesRows('anti')).toBe(false);
    expect(
      ['left', 'inner', 'right', 'full'].every((type) => joinTypeMultipliesRows(type as 'left')),
    ).toBe(true);
  });
});
