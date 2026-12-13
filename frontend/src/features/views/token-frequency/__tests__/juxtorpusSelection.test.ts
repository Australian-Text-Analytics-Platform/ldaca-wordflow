import { describe, expect, it } from 'vitest';
import {
  automaticJuxtorpusMinUses,
  describeJuxtorpusAllShown,
  describeJuxtorpusEnd,
  describeJuxtorpusMinimumSource,
  juxtorpusSuggestion,
  juxtorpusWordCounts,
  parseJuxtorpusMinUses,
  selectJuxtorpusWords,
} from '../juxtorpusSelection';
import type { TokenFrequencyStatisticsEntry } from '../tokenFrequencyAdapters';

const AUTOMATIC = { reference: null, study: null };

const statistic = (
  token: string,
  uses: { reference: number; study: number },
  logRatio: number,
  totals: { reference: number; study: number },
): TokenFrequencyStatisticsEntry => ({
  token,
  freq_reference: uses.reference,
  freq_study: uses.study,
  percent_reference: (uses.reference / totals.reference) * 100,
  percent_study: (uses.study / totals.study) * 100,
  log_ratio: logRatio,
  // Int64 totals arrive as text.
  reference_total: String(totals.reference),
  study_total: String(totals.study),
});

/**
 * A small pair of 10,000 words each: 30 words used mostly in Reference (4
 * uses there), 30 used mostly in Study (4 uses there), and 100 words used once
 * in Reference.
 */
const smallPair = (totals = { reference: 10_000, study: 10_000 }) => [
  ...Array.from({ length: 30 }, (_, i) =>
    statistic(`r${String(i)}`, { reference: 4, study: 1 }, -(i + 1) / 10, totals),
  ),
  ...Array.from({ length: 30 }, (_, i) =>
    statistic(`s${String(i)}`, { reference: 1, study: 4 }, (i + 1) / 10, totals),
  ),
  ...Array.from({ length: 100 }, (_, i) =>
    statistic(`once${String(i)}`, { reference: 1, study: 0 }, -1, totals),
  ),
];

describe('automaticJuxtorpusMinUses (issue 565)', () => {
  const many = (count: number, uses: number) => Array<number>(count).fill(uses);

  it('gives two large Data Blocks of the same size 10 at both ends, as before', () => {
    expect(
      automaticJuxtorpusMinUses(
        { reference: many(200, 50), study: many(200, 50) },
        { reference: 1_000_000, study: 1_000_000 },
        40,
      ),
    ).toEqual({ reference: 10, study: 10 });
  });

  it('sets each end for its Data Block’s size, at about the same rate per million words', () => {
    // Reference is 5,000 words, Study 1,000,000. Reference can go to 4 uses (800
    // per million); Study could reach 1,000 but takes the same rate: 800.
    expect(
      automaticJuxtorpusMinUses(
        {
          reference: [...many(60, 4), ...many(40, 3)],
          study: [...many(50, 1000), ...many(100, 300)],
        },
        { reference: 5_000, study: 1_000_000 },
        20,
      ),
    ).toEqual({ reference: 4, study: 800 });
  });

  it('lets the larger Data Block go above 10 by the size ratio only', () => {
    // Study is 10 times Reference: at most 10 and 100.
    expect(
      automaticJuxtorpusMinUses(
        { reference: many(100, 50), study: many(100, 500) },
        { reference: 10_000, study: 100_000 },
        20,
      ),
    ).toEqual({ reference: 10, study: 100 });
  });

  it('lowers an end until twice its share of the cloud reaches it, never below 3', () => {
    expect(
      automaticJuxtorpusMinUses(
        { reference: [...many(30, 12), ...many(30, 6)], study: many(5, 2) },
        { reference: 0, study: 0 },
        20,
      ),
    ).toEqual({ reference: 6, study: 3 });
  });
});

describe('parseJuxtorpusMinUses', () => {
  it('accepts whole numbers of 1 or more only', () => {
    expect(parseJuxtorpusMinUses(' 4 ')).toBe(4);
    expect(parseJuxtorpusMinUses('1')).toBe(1);
    expect(parseJuxtorpusMinUses('0')).toBeNull();
    expect(parseJuxtorpusMinUses('2.5')).toBeNull();
    expect(parseJuxtorpusMinUses('-3')).toBeNull();
    expect(parseJuxtorpusMinUses('')).toBeNull();
  });
});

describe('selectJuxtorpusWords', () => {
  it('reads each Data Block’s word count from the statistics', () => {
    expect(juxtorpusWordCounts(smallPair())).toEqual({ reference: 10_000, study: 10_000 });
    expect(juxtorpusWordCounts([])).toEqual({ reference: 0, study: 0 });
  });

  it('places a small pair’s words, which the old limit of 11 uses left out', () => {
    const selection = selectJuxtorpusWords(smallPair(), {
      typedMinUses: AUTOMATIC,
      cloudLimit: 20,
    });

    expect(selection.ends.reference).toMatchObject({
      minUses: 4,
      isAutomatic: true,
      candidateCount: 130,
      qualifyingCount: 30,
    });
    expect(selection.ends.study).toMatchObject({ minUses: 4, qualifyingCount: 30 });
    const tokens = selection.words.map((word) => word.token);
    expect(tokens).toHaveLength(20);
    // The strongest ten of each end; words used once stay out.
    expect(tokens.filter((token) => token.startsWith('r')).toSorted()).toEqual(
      Array.from({ length: 10 }, (_, i) => `r${String(20 + i)}`).toSorted(),
    );
    expect(tokens.filter((token) => token.startsWith('s'))).toHaveLength(10);
    expect(tokens.some((token) => token.startsWith('once'))).toBe(false);
  });

  it('applies a typed minimum to its own end only', () => {
    const selection = selectJuxtorpusWords(smallPair(), {
      typedMinUses: { reference: 1, study: null },
      cloudLimit: 400,
    });

    // A 400-word cloud wants more words than the pair has, so automatic is 3.
    expect(selection.ends.reference).toMatchObject({
      minUses: 1,
      automaticMinUses: 3,
      isAutomatic: false,
      qualifyingCount: 130,
    });
    expect(selection.ends.study).toMatchObject({ minUses: 3, isAutomatic: true });
    expect(selection.words).toHaveLength(160);
  });

  it('gives an end’s unused slots to the strongest words left', () => {
    const totals = { reference: 10_000, study: 10_000 };
    const statistics = [
      statistic('r0', { reference: 20, study: 1 }, -2, totals),
      ...Array.from({ length: 10 }, (_, i) =>
        statistic(`s${String(i)}`, { reference: 1, study: 20 }, i + 1, totals),
      ),
    ];
    const { words } = selectJuxtorpusWords(statistics, { typedMinUses: AUTOMATIC, cloudLimit: 6 });

    expect(words.map((word) => word.token).toSorted()).toEqual(
      ['r0', 's5', 's6', 's7', 's8', 's9'].toSorted(),
    );
  });
});

describe('Juxtorpus minimum wording', () => {
  it('gives each end’s minimum as a rate per million words of its Data Block', () => {
    const selection = selectJuxtorpusWords(smallPair(), {
      typedMinUses: AUTOMATIC,
      cloudLimit: 20,
    });
    expect(describeJuxtorpusEnd(selection, 'reference')).toBe(
      'Words used relatively more in Reference show only if used at least 4 times in it (400 per million words). 30 of the 130 such words reach this. Chosen automatically for the sizes of the two Data Blocks.',
    );
    expect(describeJuxtorpusMinimumSource(selection)).toBe(
      '4 times in Reference (automatic), 4 times in Study (automatic)',
    );
    expect(describeJuxtorpusAllShown(selection, 20)).toBeNull();
  });

  it('names a typed minimum and cautions when the cloud shows every qualifying word', () => {
    const selection = selectJuxtorpusWords(smallPair(), {
      typedMinUses: { reference: 1, study: null },
      cloudLimit: 400,
    });
    expect(describeJuxtorpusEnd(selection, 'reference')).toBe(
      'Words used relatively more in Reference show only if used at least once in it (100 per million words). 130 of the 130 such words reach this. Set by hand; automatic would be 3.',
    );
    expect(describeJuxtorpusMinimumSource(selection)).toBe(
      'once in Reference (set by hand), 3 times in Study (automatic)',
    );
    expect(describeJuxtorpusAllShown(selection, 400)).toMatch(/every word that reaches/);
  });
});

describe('juxtorpusSuggestion', () => {
  it('names both sizes when one Data Block is 10 or more times the other', () => {
    const selection = selectJuxtorpusWords(smallPair({ reference: 5_000, study: 1_000_000 }), {
      typedMinUses: AUTOMATIC,
      cloudLimit: 20,
    });
    expect(juxtorpusSuggestion(selection)).toEqual({
      id: 'juxtorpus-size-difference',
      detail: 'Study has 1,000,000 words, 200 times the 5,000 in Reference.',
      ends: ['reference', 'study'],
    });
    expect(
      juxtorpusSuggestion(selection, { reference: 'Letters', study: 'Speeches' })?.detail,
    ).toBe('Speeches has 1,000,000 words, 200 times the 5,000 in Letters.');
  });

  it('warns that few uses can be chance, outlining only the low ends', () => {
    const selection = selectJuxtorpusWords(smallPair(), {
      typedMinUses: AUTOMATIC,
      cloudLimit: 20,
    });
    expect(juxtorpusSuggestion(selection)).toEqual({
      id: 'juxtorpus-low-minimum',
      detail: 'Words at both ends need only 4 uses.',
      ends: ['reference', 'study'],
    });

    const raised = selectJuxtorpusWords(smallPair(), {
      typedMinUses: { reference: null, study: 6 },
      cloudLimit: 20,
    });
    expect(juxtorpusSuggestion(raised)).toEqual({
      id: 'juxtorpus-low-minimum',
      detail: 'Words used relatively more in Reference need only 4 uses.',
      ends: ['reference'],
    });
  });

  it('suggests nothing for two large Data Blocks of similar size', () => {
    const totals = { reference: 1_000_000, study: 1_200_000 };
    const statistics = Array.from({ length: 200 }, (_, i) =>
      statistic(`w${String(i)}`, { reference: 40, study: 60 }, i % 2 ? 1 : -1, totals),
    );
    const selection = selectJuxtorpusWords(statistics, { typedMinUses: AUTOMATIC, cloudLimit: 80 });
    expect(selection.ends.reference.minUses).toBe(10);
    expect(selection.ends.study.minUses).toBe(12);
    expect(juxtorpusSuggestion(selection)).toBeNull();
  });
});
