/**
 * Which words the Juxtorpus cloud places (issue 565). Each end of the cloud has
 * its own Minimum uses, counted in the Data Block that end belongs to: the
 * Reference end holds words used mostly in Reference, the Study end words used
 * mostly in Study. The automatic minimums give both ends about the same rate
 * per million words of their own Data Block, so when a large Data Block meets
 * a small one, the words on each side are about as common for their side.
 */
import {
  parseStatisticsNumericValue,
  type TokenFrequencyStatisticsEntry,
} from './tokenFrequencyAdapters';

export type JuxtorpusEnd = 'reference' | 'study';

export const JUXTORPUS_ENDS: readonly JuxtorpusEnd[] = ['reference', 'study'];

/** The automatic minimum of the smaller Data Block's end: at most 10, as before issue 565. */
const JUXTORPUS_AUTOMATIC_MIN_USES_CEILING = 10;
/** No automatic minimum is lower, so words used once or twice never fill an end by themselves. */
const JUXTORPUS_AUTOMATIC_MIN_USES_FLOOR = 3;
/**
 * The automatic minimum keeps at least this many qualifying words for each
 * word an end shows, so an end takes the strongest of them and leaves the
 * weakly leaning ones out.
 */
const QUALIFYING_WORDS_PER_CLOUD_WORD = 2;
/** One Data Block this many times the size of the other calls for the size suggestion. */
const JUXTORPUS_SIZE_RATIO_SUGGESTION = 10;
/**
 * A minimum below this calls for the chance suggestion: as with the usual
 * rule of thumb that keyness counts under 5 are unreliable, a difference
 * resting on so few uses may be chance.
 */
const JUXTORPUS_LOW_MIN_USES = 5;

export type JuxtorpusMinUses = Record<JuxtorpusEnd, number>;
export type JuxtorpusTypedMinUses = Record<JuxtorpusEnd, number | null>;

/**
 * Reads a typed minimum: a whole number of 1 or more, otherwise null. The
 * caller treats an empty box as automatic and anything else as an error.
 */
export const parseJuxtorpusMinUses = (value: string | undefined): number | null => {
  const trimmed = (value ?? '').trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const parsed = Number(trimmed);
  return Number.isSafeInteger(parsed) && parsed >= 1 ? parsed : null;
};

/** Words in each Data Block, from the totals the keyness statistics were computed with. */
export const juxtorpusWordCounts = (
  statistics: readonly TokenFrequencyStatisticsEntry[] | null | undefined,
): Record<JuxtorpusEnd, number> => {
  const first = statistics?.[0];
  const count = (value: unknown) => {
    const parsed = Number(value ?? 0);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
  };
  return { reference: count(first?.reference_total), study: count(first?.study_total) };
};

/**
 * The automatic minimums for both ends.
 *
 * 1. Each end may go as high as still leaves twice as many words, used mostly
 *    in its Data Block, as the end shows (`usesAtEachEnd` holds their uses in
 *    that Data Block), and no higher than 10 for the smaller Data Block, or 10
 *    times the size ratio for the larger one.
 * 2. Both ends then take the lower of the two rates per word of their Data
 *    Block, so their minimums stand for about the same rate.
 * 3. No minimum goes below 3.
 *
 * Without word counts, each end keeps its own value from step 1.
 */
export const automaticJuxtorpusMinUses = (
  usesAtEachEnd: Record<JuxtorpusEnd, readonly number[]>,
  wordCounts: Record<JuxtorpusEnd, number>,
  wordsPerEnd: number,
): JuxtorpusMinUses => {
  const floor = JUXTORPUS_AUTOMATIC_MIN_USES_FLOOR;
  const wanted = Math.max(1, wordsPerEnd) * QUALIFYING_WORDS_PER_CLOUD_WORD;
  const smaller = Math.min(wordCounts.reference, wordCounts.study);
  const highest = (end: JuxtorpusEnd): number => {
    const ceiling =
      smaller > 0
        ? JUXTORPUS_AUTOMATIC_MIN_USES_CEILING * (wordCounts[end] / smaller)
        : JUXTORPUS_AUTOMATIC_MIN_USES_CEILING;
    const uses = usesAtEachEnd[end].toSorted((a, b) => b - a);
    const reachable = uses.length >= wanted ? (uses[wanted - 1] ?? 0) : 0;
    return Math.max(floor, Math.min(Math.floor(ceiling), Math.floor(reachable)));
  };
  const own = { reference: highest('reference'), study: highest('study') };
  if (wordCounts.reference <= 0 || wordCounts.study <= 0) return own;

  const rate = Math.min(own.reference / wordCounts.reference, own.study / wordCounts.study);
  // The small allowance stops 9.9999… from rounding down at the end that set the rate.
  const atRate = (end: JuxtorpusEnd) => Math.max(floor, Math.floor(rate * wordCounts[end] + 1e-9));
  return { reference: atRate('reference'), study: atRate('study') };
};

interface JuxtorpusWord {
  token: string;
  /** Uses in the Reference Data Block. */
  o1: number;
  /** Uses in the Study Data Block. */
  o2: number;
  /** Percentage of the Reference Data Block. */
  p1: number;
  /** Percentage of the Study Data Block. */
  p2: number;
  total: number;
  juxRank: number;
}

interface JuxtorpusEndSummary {
  /** The minimum applied: the typed one, or the automatic one. */
  minUses: number;
  automaticMinUses: number;
  isAutomatic: boolean;
  /** Words used mostly in this end's Data Block, after stop words and the token filter. */
  candidateCount: number;
  /** Those used at least `minUses` times in it. */
  qualifyingCount: number;
}

export interface JuxtorpusSelection {
  /** Words placed in the cloud. */
  words: JuxtorpusWord[];
  ends: Record<JuxtorpusEnd, JuxtorpusEndSummary>;
  wordCounts: Record<JuxtorpusEnd, number>;
  /** Words that qualify at either end, or equally used words reaching both minimums. */
  qualifyingCount: number;
}

/** Which end a word belongs to: the Data Block it is used relatively more in. */
const endOf = (logRatio: number): JuxtorpusEnd | null => {
  if (!Number.isFinite(logRatio) || logRatio === 0) return null;
  // LogRatio compares Study with the Reference baseline: positive leans Study.
  return logRatio > 0 ? 'study' : 'reference';
};

/**
 * Picks the Juxtorpus words. Words are ranked by log10(O_S + O_R) × LogRatio.
 * Each end takes up to half of `cloudLimit` of its strongest qualifying words;
 * slots an end can't fill, and an odd slot, go to the strongest words left on
 * either side. When fewer words qualify than the cloud holds, every one is shown.
 */
export const selectJuxtorpusWords = (
  statistics: readonly TokenFrequencyStatisticsEntry[],
  { typedMinUses, cloudLimit }: { typedMinUses: JuxtorpusTypedMinUses; cloudLimit: number },
): JuxtorpusSelection => {
  const limit = Math.max(0, cloudLimit);
  const half = Math.floor(limit / 2);
  const wordCounts = juxtorpusWordCounts(statistics);
  const candidates = statistics
    .map((s) => {
      const o1 = Number(s.freq_reference ?? 0);
      const o2 = Number(s.freq_study ?? 0);
      const logRatio = parseStatisticsNumericValue(s.log_ratio);
      const total = o1 + o2;
      return {
        word: {
          token: s.token,
          o1,
          o2,
          p1: parseStatisticsNumericValue(s.percent_reference),
          p2: parseStatisticsNumericValue(s.percent_study),
          total,
          juxRank: total > 0 && Number.isFinite(logRatio) ? Math.log10(total) * logRatio : 0,
        },
        end: endOf(logRatio),
      };
    })
    .filter((candidate) => candidate.word.token.length > 0);

  const usesIn = (end: JuxtorpusEnd, word: JuxtorpusWord) =>
    end === 'reference' ? word.o1 : word.o2;
  const atEnd = (end: JuxtorpusEnd) => candidates.filter((candidate) => candidate.end === end);
  const automatic = automaticJuxtorpusMinUses(
    {
      reference: atEnd('reference').map((candidate) => candidate.word.o1),
      study: atEnd('study').map((candidate) => candidate.word.o2),
    },
    wordCounts,
    half,
  );
  const minUses: JuxtorpusMinUses = {
    reference: typedMinUses.reference ?? automatic.reference,
    study: typedMinUses.study ?? automatic.study,
  };

  const qualifies = ({ word, end }: (typeof candidates)[number]) =>
    end === null
      ? word.o1 >= minUses.reference && word.o2 >= minUses.study
      : usesIn(end, word) >= minUses[end];
  const qualifying = candidates.filter(qualifies);
  const strongest = (end: JuxtorpusEnd) =>
    qualifying
      .filter((candidate) => candidate.end === end)
      .map((candidate) => candidate.word)
      .toSorted((a, b) => Math.abs(b.juxRank) - Math.abs(a.juxRank));

  const referenceWords = strongest('reference');
  const studyWords = strongest('study');
  const picked = [...referenceWords.slice(0, half), ...studyWords.slice(0, half)];
  const rest = [
    ...referenceWords.slice(half),
    ...studyWords.slice(half),
    ...qualifying.filter((candidate) => candidate.end === null).map((candidate) => candidate.word),
  ].toSorted((a, b) => Math.abs(b.juxRank) - Math.abs(a.juxRank));
  const words = [...picked, ...rest.slice(0, Math.max(0, limit - picked.length))].toSorted(
    (a, b) => a.juxRank - b.juxRank,
  );

  const summary = (end: JuxtorpusEnd): JuxtorpusEndSummary => ({
    minUses: minUses[end],
    automaticMinUses: automatic[end],
    isAutomatic: typedMinUses[end] === null,
    candidateCount: atEnd(end).length,
    qualifyingCount: end === 'reference' ? referenceWords.length : studyWords.length,
  });

  return {
    words,
    ends: { reference: summary('reference'), study: summary('study') },
    wordCounts,
    qualifyingCount: qualifying.length,
  };
};

/** Uses per million words of a Data Block, for comparing the two minimums. */
const perMillionWords = (uses: number, words: number): number =>
  words > 0 ? (uses / words) * 1_000_000 : 0;

const formatRate = (rate: number): string =>
  rate >= 10
    ? Math.round(rate).toLocaleString('en')
    : rate.toLocaleString('en', { maximumSignificantDigits: 2 });

const END_NAMES: Record<JuxtorpusEnd, string> = { reference: 'Reference', study: 'Study' };

/** The Data Block names the wording uses for each end; Reference and Study when not given. */
export type JuxtorpusEndNames = Record<JuxtorpusEnd, string>;

const countTimes = (count: number): string =>
  count === 1 ? 'once' : `${count.toLocaleString('en')} times`;

/**
 * One end's minimum box tooltip: "Words used relatively more in Honi Soit show
 * only if used at least 3 times in it (576 per million words). 40 of the 610
 * such words reach this. Chosen automatically for the sizes of the two Data
 * Blocks."
 */
export const describeJuxtorpusEnd = (
  selection: JuxtorpusSelection,
  end: JuxtorpusEnd,
  names: JuxtorpusEndNames = END_NAMES,
): string => {
  const { minUses, automaticMinUses, isAutomatic, candidateCount, qualifyingCount } =
    selection.ends[end];
  const words = selection.wordCounts[end];
  const rate =
    words > 0 ? ` (${formatRate(perMillionWords(minUses, words))} per million words)` : '';
  const source = isAutomatic
    ? 'Chosen automatically for the sizes of the two Data Blocks.'
    : `Set by hand; automatic would be ${automaticMinUses.toLocaleString('en')}.`;
  return `Words used relatively more in ${names[end]} show only if used at least ${countTimes(
    minUses,
  )} in it${rate}. ${qualifyingCount.toLocaleString('en')} of the ${candidateCount.toLocaleString(
    'en',
  )} such ${candidateCount === 1 ? 'word reaches' : 'words reach'} this. ${source}`;
};

/** A caution when the cloud holds every qualifying word, so some lean only a little. */
export const describeJuxtorpusAllShown = (
  selection: JuxtorpusSelection,
  cloudLimit: number,
): string | null =>
  selection.qualifyingCount > 0 && selection.qualifyingCount <= cloudLimit
    ? 'The cloud shows every word that reaches its minimum, so some may be used about equally by both.'
    : null;

/**
 * The download header's value: "3 times in Letters (automatic), 300 times in
 * Speeches (set by hand)", following "Show words used at least".
 */
export const describeJuxtorpusMinimumSource = (
  selection: JuxtorpusSelection,
  names: JuxtorpusEndNames = END_NAMES,
  ends: readonly JuxtorpusEnd[] = JUXTORPUS_ENDS,
): string =>
  ends
    .map((end) => {
      const { minUses, isAutomatic } = selection.ends[end];
      return `${countTimes(minUses)} in ${names[end]} (${isAutomatic ? 'automatic' : 'set by hand'})`;
    })
    .join(', ');

export interface JuxtorpusSuggestion {
  id: 'juxtorpus-size-difference' | 'juxtorpus-low-minimum';
  /** The numbers that set it off, said before the suggestion's message. */
  detail: string;
  /** The ends whose minimum boxes it outlines. */
  ends: readonly JuxtorpusEnd[];
}

/**
 * The suggestion beside the minimums, if any. A large size difference comes
 * first and names both sizes; otherwise an end whose minimum is below 5 gets
 * the chance suggestion.
 */
export const juxtorpusSuggestion = (
  selection: JuxtorpusSelection,
  names: JuxtorpusEndNames = END_NAMES,
): JuxtorpusSuggestion | null => {
  const { reference, study } = selection.wordCounts;
  const low = JUXTORPUS_ENDS.filter((end) => selection.ends[end].minUses < JUXTORPUS_LOW_MIN_USES);
  if (reference > 0 && study > 0) {
    const larger: JuxtorpusEnd = study >= reference ? 'study' : 'reference';
    const smaller: JuxtorpusEnd = larger === 'study' ? 'reference' : 'study';
    const ratio = selection.wordCounts[larger] / selection.wordCounts[smaller];
    if (ratio >= JUXTORPUS_SIZE_RATIO_SUGGESTION) {
      return {
        id: 'juxtorpus-size-difference',
        detail: `${names[larger]} has ${selection.wordCounts[larger].toLocaleString('en')} words, ${Math.round(ratio).toLocaleString('en')} times the ${selection.wordCounts[smaller].toLocaleString('en')} in ${names[smaller]}.`,
        ends: JUXTORPUS_ENDS,
      };
    }
  }
  if (low.length > 0) {
    const uses = (count: number) => `${count.toLocaleString('en')} ${count === 1 ? 'use' : 'uses'}`;
    const [first, second] = low.map((end) => ({ end, count: selection.ends[end].minUses }));
    let detail = '';
    if (first && second?.count === first.count) {
      detail = `Words at both ends need only ${uses(first.count)}.`;
    } else if (first && second) {
      detail = `Words used relatively more in ${names[first.end]} need only ${uses(first.count)}, and those in ${names[second.end]} ${uses(second.count)}.`;
    } else if (first) {
      detail = `Words used relatively more in ${names[first.end]} need only ${uses(first.count)}.`;
    }
    return { id: 'juxtorpus-low-minimum', detail, ends: low };
  }
  return null;
};
