import { describe, expect, it } from 'vitest';

import {
  type JoinColumn,
  joinResultRows,
  joinTypeMultipliesRows,
  type MatchSummary,
  matchSummarySentences,
  matchSummarySql,
  multiplyNote,
  nextPair,
  nothingMatches,
  pairColumnOptions,
  pairsComplete,
  pairTypeMismatch,
  readMatchSummary,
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

  it("counts matches from each side's key values, never from the joined rows", () => {
    expect(
      matchSummarySql('left-id', 'right-id', [
        { left: 'source_file', right: 'file' },
        { left: 'speaker_code', right: 'code' },
      ]),
    ).toBe(
      'SELECT (SELECT COUNT(*) FROM "left-id") AS left_rows, (SELECT COUNT(*) FROM "right-id") AS right_rows, m.* FROM (' +
        'SELECT COALESCE(SUM(l.c), 0) AS left_matched, COALESCE(SUM(r.c), 0) AS right_matched, ' +
        'COALESCE(SUM(CAST(l.c AS BIGINT) * CAST(r.c AS BIGINT)), 0) AS matched_pairs, ' +
        'COALESCE(SUM(CASE WHEN l.c > 1 AND r.c > 1 THEN 1 ELSE 0 END), 0) AS repeated_keys ' +
        'FROM (SELECT "source_file" AS k0, "speaker_code" AS k1, COUNT(*) AS c FROM "left-id" GROUP BY "source_file", "speaker_code") AS l ' +
        'INNER JOIN (SELECT "file" AS k0, "code" AS k1, COUNT(*) AS c FROM "right-id" GROUP BY "file", "code") AS r ' +
        'ON l.k0 = r.k0 AND l.k1 = r.k1) AS m',
    );
  });

  it('quotes column names in the SQL', () => {
    expect(matchSummarySql('l', 'r', [{ left: 'a "b"', right: 'c' }])).toContain(
      'SELECT "a ""b""" AS k0, COUNT(*) AS c FROM "l" GROUP BY "a ""b"""',
    );
  });

  it('reads the counts, whatever number type the table gives', () => {
    expect(
      readMatchSummary({
        left_rows: 7n,
        right_rows: 6,
        left_matched: 4,
        right_matched: 4,
        matched_pairs: 5n,
        repeated_keys: 0,
      }),
    ).toEqual({
      leftRows: 7,
      rightRows: 6,
      leftMatched: 4,
      rightMatched: 4,
      matchedPairs: 5,
      repeatedKeys: 0,
    });
    expect(readMatchSummary(undefined)).toBeNull();
    expect(readMatchSummary({ left_rows: 7 })).toBeNull();
  });

  // Counts checked against Polars joins of the same two tables: on one pair
  // inner 10, left 12, right 12, full 14, semi 5, anti 2; on two pairs
  // inner 5, left 8, right 7, full 10, semi 4, anti 3.
  it.each([
    [{ leftMatched: 5, rightMatched: 4, matchedPairs: 10 }, [10, 12, 12, 14, 5, 2]],
    [{ leftMatched: 4, rightMatched: 4, matchedPairs: 5 }, [5, 8, 7, 10, 4, 3]],
  ])('gives the result size of every join type from the counts', (counts, expected) => {
    const summary: MatchSummary = { leftRows: 7, rightRows: 6, repeatedKeys: 0, ...counts };

    expect(
      (['inner', 'left', 'right', 'full', 'semi', 'anti'] as const).map((type) =>
        joinResultRows(summary, type),
      ),
    ).toEqual(expected);
  });

  it('reports matched and unmatched rows of both Data Blocks and the result size', () => {
    const summary: MatchSummary = {
      leftRows: 1300,
      rightRows: 45,
      leftMatched: 1240,
      rightMatched: 42,
      matchedPairs: 1240,
      repeatedKeys: 0,
    };

    expect(matchSummarySentences(summary, 'inner', 'turns', 'speakers')).toEqual([
      '1,240 of 1,300 rows of turns have a match in speakers; 60 do not.',
      '3 of 45 rows of speakers match nothing in turns.',
      'The result will have 1,240 rows.',
    ]);
    // Only the last sentence follows the join type.
    expect(matchSummarySentences(summary, 'left', 'turns', 'speakers')[2]).toBe(
      'The result will have 1,300 rows.',
    );
    expect(matchSummarySentences(summary, 'anti', 'turns', 'speakers')[2]).toBe(
      'The result will have 60 rows.',
    );
    expect(nothingMatches(summary)).toBe(false);
  });

  it('says so when every row matches, and when none does', () => {
    const all: MatchSummary = {
      leftRows: 36,
      rightRows: 6,
      leftMatched: 36,
      rightMatched: 6,
      matchedPairs: 36,
      repeatedKeys: 0,
    };
    expect(matchSummarySentences(all, 'left', 'turns', 'speakers')).toEqual([
      'All 36 rows of turns have a match in speakers.',
      'All 6 rows of speakers are matched.',
      'The result will have 36 rows.',
    ]);

    const none: MatchSummary = { ...all, leftMatched: 0, rightMatched: 0, matchedPairs: 0 };
    expect(matchSummarySentences(none, 'inner', 'turns', 'speakers')).toEqual([
      'None of the 36 rows of turns has a match in speakers.',
      '6 of 6 rows of speakers match nothing in turns.',
      'The result will have 0 rows.',
    ]);
    expect(nothingMatches(none)).toBe(true);
  });

  it('keeps its grammar for one row', () => {
    const one: MatchSummary = {
      leftRows: 3,
      rightRows: 2,
      leftMatched: 2,
      rightMatched: 1,
      matchedPairs: 1,
      repeatedKeys: 0,
    };
    expect(matchSummarySentences(one, 'semi', 'a', 'b')).toEqual([
      '2 of 3 rows of a have a match in b; 1 does not.',
      '1 of 2 rows of b matches nothing in a.',
      'The result will have 2 rows.',
    ]);
    expect(matchSummarySentences(one, 'inner', 'a', 'b')[2]).toBe('The result will have 1 row.');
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
