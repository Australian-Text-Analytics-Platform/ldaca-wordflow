/**
 * Pure helpers for Group (issue 149, renamed in issue 159): the SQL that counts each group,
 * and the Filter conditions that make one Data Block per ticked group.
 */
import type { FilterConditionInput } from '@/api';
import { sqlIdentifier, sqlTable } from '@/api';
import { formatElapsed } from '@/lib/elapsedTime';
import type { ColumnKind } from '../builder/builderTypes';

const MICROS_PER_MINUTE = 60_000_000;
const MS_PER_MINUTE = 60_000;
const MS_PER_HOUR = 3_600_000;
const MINUTES_PER_DAY = 1_440;

/** At most this many Data Blocks per run. */
export const MAX_GROUPS = 50;

/**
 * A range's length or size sets itself to give at most this many groups,
 * until it is typed (Chao, 7 Dec 2026): a suggestion shown in the boxes.
 */
export const SUGGESTED_GROUPS = 12;

/**
 * Groups are counted up to this many, so the message for more than
 * MAX_GROUPS can say how many there are. It is one page of the SQL endpoint.
 */
const MAX_COUNTED_GROUPS = 500;

/** Shown when no column qualifies, so the empty list is never a mystery. */
export const NO_GROUP_COLUMN_REASON = `No column in this Data Block has ${String(MAX_GROUPS)} or fewer different values, so there is nothing to group by.`;

/**
 * Whether a column's groups are its own values. Number, date and elapsed time
 * columns are grouped into ranges or periods instead, however many different
 * values they hold.
 */
export const groupsByValues = (kind: ColumnKind): boolean => kind === 'text' || kind === 'boolean';

/** The tooltip of the help icon beside Split by. */
export const SPLIT_BY_HELP = `Text and category columns are listed only when they have ${String(MAX_GROUPS)} or fewer different values, because each value becomes a Data Block. Number and time columns are always listed: they are grouped into ranges or periods.`;

/**
 * The columns Split by offers, each named with what decides its groups
 * (Chao, 19 Nov 2026):
 *
 * - A column grouped by its values (text, category, true/false) is offered
 *   only with at most MAX_GROUPS different values, and shows that number:
 *   `party (4 values)`. `valueCounts` maps those columns to their number of
 *   values.
 * - A number, date, date and time or elapsed time column is always offered
 *   under its own name, because it is grouped into ranges or periods. The
 *   picker marks each column's type with the Data Editor's symbol.
 *
 * With `valueCounts` undefined (the numbers could not be read), every column
 * is offered, and the count of groups below the picker still stops a column
 * with too many.
 */
export function groupColumnOptions(
  columns: readonly { name: string; kind: ColumnKind }[],
  valueCounts: Record<string, number> | undefined,
): { value: string; label?: string }[] {
  const options: { value: string; label?: string }[] = [];
  for (const column of columns) {
    if (column.kind === 'other') continue;
    if (!groupsByValues(column.kind) || !valueCounts) {
      options.push({ value: column.name });
      continue;
    }
    const values = valueCounts[column.name];
    if (values === undefined) continue;
    options.push({
      value: column.name,
      label: `${column.name} (${String(values)} ${values === 1 ? 'value' : 'values'})`,
    });
  }
  return options;
}

/** What a date range's length counts. Hours and minutes need a date and time column. */
export type DateRangeUnit = 'years' | 'months' | 'weeks' | 'days' | 'hours' | 'minutes';

/** The length of a unit in minutes; years and months are counted in months instead. */
const UNIT_MINUTES: Partial<Record<DateRangeUnit, number>> = {
  weeks: 7 * MINUTES_PER_DAY,
  days: MINUTES_PER_DAY,
  hours: 60,
  minutes: 1,
};

/**
 * Date ranges of a fixed length from a start (Chao, 4 Dec 2026): every year,
 * every 5 years from 1990, every 4 months from March 1990, every week, every
 * 15 minutes. Dates before the start form one group.
 *
 * `start` is a UTC moment in milliseconds. Years and months start on the
 * first of its month; the other units start at its minute. `first` and `last`
 * are the column's earliest and latest moments: the first range is named from
 * `first` and the last range up to `last`, not by dates the data does not
 * have, and a range they cut short says so (issue 543).
 */
export interface DateIntervalGrouping {
  kind: 'dateInterval';
  start: number;
  size: number;
  unit: DateRangeUnit;
  first?: number;
  last?: number;
}

/**
 * The column's full range of dates in `count` ranges of equal length. `low`
 * and `high` are its earliest and latest moments in UTC milliseconds.
 * `withTime` is false for a date column with no time of day, whose ranges
 * are always whole days.
 */
export interface DateBinsGrouping {
  kind: 'dateBins';
  count: number;
  low: number;
  high: number;
  withTime: boolean;
}

export type Grouping =
  | { kind: 'values' }
  | DateIntervalGrouping
  | DateBinsGrouping
  // `min` and `max` are the column's lowest and highest values: the first
  // range is named from `min` and the last up to `max`.
  | { kind: 'interval'; start: number; size: number; min?: number; max?: number }
  // Elapsed time in steps of some minutes from 0:00 (issue 324).
  | { kind: 'elapsed'; minutes: number }
  // Equal ranges of a number column. `whole` is a column of whole numbers,
  // whose ranges are cut at whole numbers.
  | BinsGrouping;

interface BinsGrouping {
  kind: 'bins';
  count: number;
  low: number;
  high: number;
  whole?: boolean;
}

export interface Group {
  key: string;
  label: string;
  rows: number;
  conditions: FilterConditionInput[];
  /**
   * A range's name in two parts, for naming several neighbouring ranges
   * combined into one: where it starts (null for the dates before the start)
   * and where it ends, "under 20" or "1999".
   */
  ends?: { from: string | null; to: string };
  /** Set on a combined group: whether it is made of values or of neighbouring ranges. */
  joined?: 'values' | 'ranges';
  /** Set on a group that was given a name of its own, combined or not. */
  named?: boolean;
  /**
   * Under a typed name, what the group is: the value or range it was named
   * for, or the range a named longer range covers. Combined values have none:
   * their values are in `members`.
   */
  own?: string;
  /** The groups a combined group is made of (issue 545): each one's key and name. */
  members?: { key: string; label: string }[];
}

/** The key of the group of empty cells, which is never combined with a value. */
export const EMPTY_GROUP_KEY = '__null__';

/**
 * A date or a date and time as whole minutes since 1970 (UTC). Casting to a
 * timestamp first gives microseconds whatever the column's own type and unit.
 */
const minuteSql = (col: string): string =>
  `FLOOR(CAST(CAST(${col} AS TIMESTAMP) AS BIGINT) / ${String(MICROS_PER_MINUTE)})`;

/** Months since year 0. */
const monthSql = (col: string): string =>
  `(EXTRACT(YEAR FROM ${col}) * 12 + EXTRACT(MONTH FROM ${col}) - 1)`;

/**
 * The earliest and latest moments of a date column in microseconds since
 * 1970, for `momentFromMicros`: where its ranges start by default, the full
 * range that equal ranges divide, and where the last range's name ends.
 */
export function dateRangeSql(nodeId: string, column: string): string {
  const micros = `CAST(CAST(${sqlIdentifier(column)} AS TIMESTAMP) AS BIGINT)`;
  return `SELECT MIN(${micros}) AS low, MAX(${micros}) AS high FROM ${sqlTable(nodeId)}`;
}

/** A `dateRangeSql` value as UTC milliseconds, or null when the column is empty. */
export function momentFromMicros(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  const micros = Number(value);
  return Number.isFinite(micros) ? Math.floor(micros / 1_000) : null;
}

/**
 * A calendar moment as UTC milliseconds, or null when it is not a real one
 * (31 February, month 13, a year outside 1 to 9999).
 */
export function utcMoment(
  year: number,
  month: number,
  day = 1,
  hour = 0,
  minute = 0,
): number | null {
  if (![year, month, day, hour, minute].every(Number.isInteger)) return null;
  if (year < 1 || year > 9999) return null;
  // Built in a leap year, then moved: Date.UTC reads years below 100 as 19xx.
  const date = new Date(Date.UTC(2000, month - 1, day, hour, minute));
  date.setUTCFullYear(year);
  const real =
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day &&
    date.getUTCHours() === hour &&
    date.getUTCMinutes() === minute;
  return real ? date.getTime() : null;
}

/** A typed `YYYY-MM-DD` date and `HH:MM` time as UTC milliseconds, or null. */
export function parseMoment(date: string, time = '00:00'): number | null {
  const day = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date.trim());
  const clock = /^(\d{1,2}):(\d{2})(?::\d{2})?$/.exec(time.trim());
  if (!day || !clock) return null;
  return utcMoment(
    Number(day[1]),
    Number(day[2]),
    Number(day[3]),
    Number(clock[1]),
    Number(clock[2]),
  );
}

/** A UTC moment as `YYYY-MM-DD`. */
export const formatDay = (moment: number): string => isoDay(new Date(moment));

/** A UTC moment as `YYYY-MM-DD HH:MM`. */
export const formatMinute = (moment: number): string => {
  const date = new Date(moment);
  return `${isoDay(date)} ${pad(date.getUTCHours())}:${pad(date.getUTCMinutes())}`;
};

/**
 * Where ranges start when no start is typed (issue 543): the round boundary
 * at or before the column's first moment, so that ranges read as decades,
 * calendar quarters and Monday-to-Sunday weeks.
 *
 * - N years: 1 January of a year divisible by N.
 * - N months: the first of a month that divides the year into N-month parts
 *   when N divides 12, else of the column's first month.
 * - Weeks: the Monday on or before the first day. Days: the first day.
 * - N hours: counted from midnight of the first day. N minutes: from the
 *   start of the first hour.
 */
export function roundDateStart(first: number, size: number, unit: DateRangeUnit): number {
  const length = Number.isInteger(size) && size >= 1 ? size : 1;
  const date = new Date(first);
  const year = date.getUTCFullYear();
  const month = date.getUTCMonth();
  if (unit === 'years') {
    const rounded = year - (year % length);
    // Year 0 is not a year: such a column starts in its own first year.
    return utcMoment(rounded >= 1 ? rounded : year, 1) ?? first;
  }
  if (unit === 'months') {
    const rounded = 12 % length === 0 ? month - (month % length) : month;
    return utcMoment(year, rounded + 1) ?? first;
  }
  const day = new Date(first);
  day.setUTCHours(0, 0, 0, 0);
  if (unit === 'weeks') {
    day.setUTCDate(day.getUTCDate() - ((day.getUTCDay() + 6) % 7));
    return day.getTime();
  }
  if (unit === 'days') return day.getTime();
  const from = unit === 'hours' ? day.getTime() : Math.floor(first / MS_PER_HOUR) * MS_PER_HOUR;
  const step = (unit === 'hours' ? length * 60 : length) * MS_PER_MINUTE;
  return from + Math.floor((first - from) / step) * step;
}

/**
 * A date interval as whole numbers: where it starts and how long each range
 * is, in months since year 0 for years and months, else in minutes since
 * 1970. Null until the start and length are usable.
 */
function dateIntervalSpan(
  grouping: DateIntervalGrouping,
): { byMonth: boolean; start: number; length: number } | null {
  const { start, size, unit } = grouping;
  if (!Number.isFinite(start) || !Number.isInteger(size) || size < 1) return null;
  if (unit === 'years' || unit === 'months') {
    const date = new Date(start);
    return {
      byMonth: true,
      start: date.getUTCFullYear() * 12 + date.getUTCMonth(),
      length: unit === 'years' ? size * 12 : size,
    };
  }
  const minutes = UNIT_MINUTES[unit];
  if (minutes === undefined || start % MS_PER_MINUTE !== 0) return null;
  return { byMonth: false, start: start / MS_PER_MINUTE, length: size * minutes };
}

/** A UTC moment in months since year 0. */
const monthOf = (moment: number): number => {
  const date = new Date(moment);
  return date.getUTCFullYear() * 12 + date.getUTCMonth();
};

/**
 * How many ranges a date interval spans from its start to the column's last
 * moment, plus one for the dates before the start when there are any. Ranges
 * with no rows are counted too, so this is the most groups it can give. Null
 * until the grouping is usable and the last moment is known.
 */
export function dateIntervalCount(grouping: DateIntervalGrouping): number | null {
  const span = dateIntervalSpan(grouping);
  if (!span || grouping.last === undefined || !Number.isFinite(grouping.last)) return null;
  const position = (moment: number) =>
    span.byMonth ? monthOf(moment) : Math.floor(moment / MS_PER_MINUTE);
  const last = position(grouping.last);
  const ranges = last < span.start ? 0 : Math.floor((last - span.start) / span.length) + 1;
  const before =
    grouping.first !== undefined &&
    Number.isFinite(grouping.first) &&
    position(grouping.first) < span.start
      ? 1
      : 0;
  return ranges + before;
}

/** The lengths a date range is suggested in, finest first. */
const DATE_LADDER: readonly { size: number; unit: DateRangeUnit }[] = [
  { size: 1, unit: 'minutes' },
  { size: 5, unit: 'minutes' },
  { size: 15, unit: 'minutes' },
  { size: 30, unit: 'minutes' },
  { size: 1, unit: 'hours' },
  { size: 6, unit: 'hours' },
  { size: 1, unit: 'days' },
  { size: 1, unit: 'weeks' },
  { size: 1, unit: 'months' },
  { size: 3, unit: 'months' },
  { size: 1, unit: 'years' },
  { size: 2, unit: 'years' },
  { size: 5, unit: 'years' },
  { size: 10, unit: 'years' },
  { size: 20, unit: 'years' },
  { size: 50, unit: 'years' },
  { size: 100, unit: 'years' },
];

/**
 * The length a date column's ranges start at (issue 543): the finest step of
 * the ladder that gives at most `limit` ranges, counted from the round start.
 * A hundred years of Hansard starts at 10 years, 24 days of posts at 1 week.
 * Hours and minutes are for a column with a time of day. A span too long for
 * the ladder gets its longest step.
 */
export function suggestDateLength(
  first: number,
  last: number,
  hasTime: boolean,
  limit = SUGGESTED_GROUPS,
): { size: number; unit: DateRangeUnit } {
  const most = Math.max(1, Math.floor(limit));
  const ladder = DATE_LADDER.filter(
    (step) => hasTime || (step.unit !== 'hours' && step.unit !== 'minutes'),
  );
  for (const step of ladder) {
    const count = dateIntervalCount({
      kind: 'dateInterval',
      start: roundDateStart(first, step.size, step.unit),
      size: step.size,
      unit: step.unit,
      last,
    });
    if (count !== null && count <= most) return step;
  }
  return ladder[ladder.length - 1] ?? { size: 100, unit: 'years' };
}

/** A number without the noise of binary fractions: 0.30000000000000004 as 0.3. */
const tidy = (value: number): number => Number(value.toPrecision(12));

/**
 * Lets a quotient that should be whole, such as 0.3 / 0.1, reach its whole
 * number in spite of binary fractions.
 */
const QUOTIENT_SLACK = 1e-9;

/**
 * Where number ranges start when no start is typed (issue 543): the multiple
 * of the size at or below the column's lowest value.
 */
export function roundNumberStart(low: number, size: number): number {
  if (!Number.isFinite(low) || !Number.isFinite(size) || size <= 0) return 0;
  return tidy(Math.floor(low / size + QUOTIENT_SLACK) * size);
}

/** How many ranges of `size` from `start` reach `high`. */
const numberRangeCount = (start: number, size: number, high: number): number =>
  high < start ? 0 : Math.floor((high - start) / size + QUOTIENT_SLACK) + 1;

/**
 * The size a number column's ranges start at (issue 543): the smallest of 1,
 * 2, 5, 10, 20, 50 and so on that gives at most `limit` ranges from the round
 * start. A column of decimals goes on downwards (0.5, 0.2, 0.1); a whole
 * number column never goes below 1.
 */
export function suggestNumberSize(
  low: number,
  high: number,
  whole: boolean,
  limit = SUGGESTED_GROUPS,
): number {
  if (!Number.isFinite(low) || !Number.isFinite(high) || high <= low) return 1;
  const most = Math.max(1, Math.floor(limit));
  // One power of ten below the size that would fit exactly, to be sure of
  // starting under it.
  const from = whole ? 0 : Math.floor(Math.log10((high - low) / most)) - 1;
  for (let power = from; power < from + 40; power += 1) {
    for (const digit of [1, 2, 5]) {
      const size = tidy(digit * 10 ** power);
      if (whole && size < 1) continue;
      if (numberRangeCount(roundNumberStart(low, size), size, high) <= most) return size;
    }
  }
  return 1;
}

/** How many ranges a number interval spans up to the column's highest value. */
export function numberIntervalCount(start: number, size: number, high: number): number | null {
  if (![start, size, high].every(Number.isFinite) || size <= 0) return null;
  return numberRangeCount(start, size, high);
}

/** The steps an elapsed time column is suggested in, in minutes. */
const ELAPSED_LADDER = [1, 5, 10, 15, 30, 60] as const;

/**
 * The minutes per Data Block an elapsed time column starts at (issue 543):
 * the shortest step that gives at most `limit` groups from 0:00 up to the
 * column's longest time, `highMinutes`.
 */
export function suggestElapsedMinutes(highMinutes: number, limit = SUGGESTED_GROUPS): number {
  const most = Math.max(1, Math.floor(limit));
  // An empty column keeps the 5 minutes the tool always started with.
  if (!Number.isFinite(highMinutes) || highMinutes < 0) return 5;
  // Times too long for the ladder get its longest step, an hour.
  return ELAPSED_LADDER.find((step) => Math.floor(highMinutes / step) + 1 <= most) ?? 60;
}

/** The shortest and longest times of an elapsed time column, in microseconds. */
export function elapsedRangeSql(nodeId: string, column: string): string {
  const micros = `CAST(${sqlIdentifier(column)} AS BIGINT)`;
  return `SELECT MIN(${micros}) AS low, MAX(${micros}) AS high FROM ${sqlTable(nodeId)}`;
}

/** An equal range is cut in whole days when it covers at least this many. */
const MIN_DAYS_PER_DAY_CUT_RANGE = 30;

/**
 * Where equal date ranges start, in minutes since 1970: `count + 1` edges,
 * the last one just after the column's last moment.
 *
 * Long ranges (a month or more each, or any range of a column with no time
 * of day) are cut at midnight, so they are named by whole days and can
 * differ in length by a day. Shorter ranges are cut to the minute. A column
 * covering fewer days or minutes than `count` gets one range per day or
 * minute.
 */
function dateBinEdges(grouping: DateBinsGrouping): { byDay: boolean; edges: number[] } | null {
  const { low, high, count, withTime } = grouping;
  if (!Number.isFinite(low) || !Number.isFinite(high) || high < low) return null;
  if (!Number.isInteger(count) || count < 1) return null;
  const firstMinute = Math.floor(low / MS_PER_MINUTE);
  const lastMinute = Math.floor(high / MS_PER_MINUTE);
  const firstDay = Math.floor(firstMinute / MINUTES_PER_DAY);
  const days = Math.floor(lastMinute / MINUTES_PER_DAY) - firstDay + 1;
  const byDay = !withTime || days >= count * MIN_DAYS_PER_DAY_CUT_RANGE;
  const step = byDay ? MINUTES_PER_DAY : 1;
  const first = byDay ? firstDay : firstMinute;
  const total = byDay ? days : lastMinute - firstMinute + 1;
  const ranges = Math.min(count, total);
  return {
    byDay,
    edges: Array.from(
      { length: ranges + 1 },
      (_, index) => (first + Math.round((index * total) / ranges)) * step,
    ),
  };
}

/** Whether equal date ranges are cut in whole days or to the minute, for the note under them. */
export function dateBinCut(grouping: DateBinsGrouping): 'days' | 'minutes' | null {
  const bins = dateBinEdges(grouping);
  return bins ? (bins.byDay ? 'days' : 'minutes') : null;
}

/**
 * The SQL expression that gives each row its group in one column, and whether
 * the groups are listed most frequent first (plain text values) or in the
 * order of the expression. Null until the grouping is usable.
 */
function groupValueSql(
  column: string,
  grouping: Grouping,
  isCategory: boolean,
): { value: string; byCount: boolean } | null {
  const col = sqlIdentifier(column);
  // A category column lists its values in its own order (issue 318).
  if (grouping.kind === 'values' && isCategory) return { value: col, byCount: false };
  if (grouping.kind === 'values') {
    // Blank text joins the empty group, matching Filter's is empty (issue 166).
    const text = `CAST(${col} AS VARCHAR)`;
    return { value: `CASE WHEN TRIM(${text}) = '' THEN NULL ELSE ${text} END`, byCount: true };
  }
  if (grouping.kind === 'elapsed') {
    // Elapsed time casts to microseconds.
    const step = grouping.minutes * MICROS_PER_MINUTE;
    if (!Number.isFinite(step) || step <= 0) return null;
    return { value: `FLOOR(CAST(${col} AS BIGINT) / ${String(step)})`, byCount: false };
  }
  if (grouping.kind === 'dateInterval') {
    const span = dateIntervalSpan(grouping);
    if (!span) return null;
    // Everything before the start is range -1.
    const position = span.byMonth ? monthSql(col) : minuteSql(col);
    return {
      value: `CASE WHEN ${position} < ${String(span.start)} THEN -1 ELSE FLOOR((${position} - ${String(span.start)}) / ${String(span.length)}) END`,
      byCount: false,
    };
  }
  if (grouping.kind === 'dateBins') {
    const bins = dateBinEdges(grouping);
    if (!bins) return null;
    const minute = minuteSql(col);
    // A moment falls in the first range whose end it is before; the last
    // range takes the rest.
    const inner = bins.edges
      .slice(1, -1)
      .map((edge, index) => `WHEN ${minute} < ${String(edge)} THEN ${String(index)} `)
      .join('');
    return {
      value: `CASE WHEN ${col} IS NULL THEN NULL ${inner}ELSE ${String(bins.edges.length - 2)} END`,
      byCount: false,
    };
  }
  if (grouping.kind === 'bins') {
    const bins = binEdges(grouping);
    if (!bins) return null;
    if (bins.whole) {
      // A number falls in the first range whose end it is under; the last
      // range takes the rest.
      const inner = bins.edges
        .slice(1, -1)
        .map((edge, index) => `WHEN ${col} < ${String(edge)} THEN ${String(index)} `)
        .join('');
      return {
        value: `CASE WHEN ${col} IS NULL THEN NULL ${inner}ELSE ${String(bins.edges.length - 2)} END`,
        byCount: false,
      };
    }
  }
  const start = grouping.kind === 'interval' ? grouping.start : grouping.low;
  const size = grouping.kind === 'interval' ? grouping.size : binWidth(grouping);
  if (!Number.isFinite(start) || !Number.isFinite(size) || size <= 0) return null;
  // Ranges of a decimal size, such as 0.1: a value on a boundary (0.3) must
  // land in the range that starts there, though 0.3 / 0.1 is just under 3.
  const slack =
    grouping.kind === 'interval' && !(Number.isInteger(start) && Number.isInteger(size))
      ? ' + 0.000000001'
      : '';
  return {
    value: `FLOOR((${col} - ${String(start)}) / ${String(size)}${slack})`,
    byCount: false,
  };
}

/**
 * Counts rows per group, most frequent first for values. Up to
 * MAX_COUNTED_GROUPS groups are counted, so that more than MAX_GROUPS can be
 * reported by their number. A category column lists its values in its own
 * order instead (issue 318).
 */
export function groupCountSql(
  nodeId: string,
  column: string,
  grouping: Grouping,
  isCategory = false,
): string | null {
  const group = groupValueSql(column, grouping, isCategory);
  if (!group) return null;
  const order = group.byCount ? 'n DESC, value ASC NULLS LAST' : 'value ASC NULLS LAST';
  return `SELECT ${group.value} AS value, COUNT(*) AS n FROM ${sqlTable(nodeId)} GROUP BY value ORDER BY ${order} LIMIT ${String(MAX_COUNTED_GROUPS)}`;
}

/**
 * Groups of one column combined into one (issue 545): one group dragged onto
 * another. Values combine freely; ranges of dates, numbers or elapsed time
 * only with the range next to them, into one longer range.
 */
export interface ValueMerge {
  id: string;
  /** A typed name; empty while the group is named by what it combines. */
  name: string;
  /** The keys of the groups it combines. */
  keys: string[];
  /**
   * The grouping it was made under (`mergeScope`). Ranges are numbered from
   * their start and size, so a combination of ranges holds only while those
   * stay as they were. Without one it combines values.
   */
  scope?: string;
}

/** What a combination of a column's groups holds for: the grouping itself, or any grouping by values. */
export const mergeScope = (grouping: Grouping): string =>
  grouping.kind === 'values' ? 'values' : JSON.stringify(grouping);

/**
 * A name typed for one group of a column that is not combined (issue 545):
 * the group's key, and the grouping it was typed under (`mergeScope`), since
 * "r:0" is another range under another length. A combined group's name is in
 * its `ValueMerge`.
 */
export interface GroupName {
  key: string;
  name: string;
  scope?: string;
}

/** The combinations or names made under `grouping`; the others wait for theirs to come back. */
export const madeUnder = <T extends { scope?: string }>(
  items: readonly T[],
  grouping: Grouping | null,
): T[] =>
  grouping === null
    ? []
    : items.filter((item) => (item.scope ?? 'values') === mergeScope(grouping));

/** `all` with `made` in place of what it held for `grouping`; what was made under another is kept. */
export const withMadeUnder = <T extends { scope?: string }>(
  all: readonly T[],
  grouping: Grouping,
  made: readonly T[],
): T[] => [...all.filter((item) => (item.scope ?? 'values') !== mergeScope(grouping)), ...made];

/** One column of a split: its name, how it is grouped, the groups combined and the names typed. */
export interface GroupColumnSpec {
  column: string;
  grouping: Grouping;
  isCategory?: boolean;
  merges?: readonly ValueMerge[];
  names?: readonly GroupName[];
}

/** The names the two group expressions of a pair have in its count; no Data Block column has them. */
const PAIR_FIRST = 'wf_group_1';
const PAIR_SECOND = 'wf_group_2';

/**
 * Counts rows per combination of two columns' groups (issue 544), in one
 * GROUP BY over both group expressions, so only combinations that have rows
 * come back. Null until both groupings are usable.
 */
export function groupPairCountSql(
  nodeId: string,
  first: GroupColumnSpec,
  second: GroupColumnSpec,
): string | null {
  const a = groupValueSql(first.column, first.grouping, first.isCategory ?? false);
  const b = groupValueSql(second.column, second.grouping, second.isCategory ?? false);
  if (!a || !b) return null;
  return `SELECT ${a.value} AS ${PAIR_FIRST}, ${b.value} AS ${PAIR_SECOND}, COUNT(*) AS n FROM ${sqlTable(nodeId)} GROUP BY ${PAIR_FIRST}, ${PAIR_SECOND} ORDER BY ${PAIR_FIRST} ASC NULLS LAST, ${PAIR_SECOND} ASC NULLS LAST LIMIT ${String(MAX_COUNTED_GROUPS)}`;
}

/** The low and high values of a number column, for equal-width bins. */
export function rangeSql(nodeId: string, column: string): string {
  const col = sqlIdentifier(column);
  return `SELECT MIN(${col}) AS low, MAX(${col}) AS high FROM ${sqlTable(nodeId)}`;
}

function binWidth(grouping: { count: number; low: number; high: number }): number {
  const span = grouping.high - grouping.low;
  return span > 0 ? span / grouping.count : 1;
}

/**
 * Where equal number ranges start: one edge more than there are ranges.
 *
 * A column of whole numbers is cut at whole numbers, so that each range holds
 * about as many of them as the next and is named by numbers the column can
 * hold; its last edge is one past the highest value. A column with fewer
 * whole numbers than `count` gets one range per number. Any other column is
 * cut into `count` ranges of one width, and the highest value closes the last.
 */
function binEdges(grouping: BinsGrouping): { whole: boolean; edges: number[] } | null {
  const { count, low, high } = grouping;
  if (!Number.isFinite(low) || !Number.isFinite(high) || high < low) return null;
  if (!Number.isInteger(count) || count < 1) return null;
  // More ranges than can be counted are too many to list however they are cut.
  if (
    grouping.whole &&
    Number.isInteger(low) &&
    Number.isInteger(high) &&
    count <= MAX_COUNTED_GROUPS
  ) {
    const total = high - low + 1;
    const ranges = Math.min(count, total);
    return {
      whole: true,
      edges: Array.from(
        { length: ranges + 1 },
        (_, index) => low + Math.round((index * total) / ranges),
      ),
    };
  }
  const width = binWidth(grouping);
  return {
    whole: false,
    edges: Array.from({ length: count + 1 }, (_, index) => low + index * width),
  };
}

/**
 * How many ranges "equal ranges" cuts a column into, those with no rows
 * included: fewer than asked for when the column has fewer days, minutes or
 * whole numbers. Null for any other grouping, and until it is usable.
 */
export function equalRangeCount(grouping: Grouping): number | null {
  const edges =
    grouping.kind === 'bins'
      ? binEdges(grouping)?.edges
      : grouping.kind === 'dateBins'
        ? dateBinEdges(grouping)?.edges
        : undefined;
  return edges ? edges.length - 1 : null;
}

/**
 * A number as the group names write it: to six significant digits, or to as
 * many as keep its whole part and the decimals that tell a range of size
 * `step` from the next (two decimals when no size is given). Fewer digits
 * would round the ends of two ranges of large numbers to the same name.
 */
export function formatNumber(value: number, step?: number): string {
  if (Number.isInteger(value) || !Number.isFinite(value)) return String(value);
  const wholeDigits = Math.max(1, Math.floor(Math.log10(Math.abs(value))) + 1);
  const decimals =
    step !== undefined && step > 0 && Number.isFinite(step)
      ? Math.max(0, Math.ceil(-Math.log10(step)) + 2)
      : 2;
  const digits = Math.max(6, wholeDigits + decimals);
  return String(Number(value.toPrecision(Math.min(15, digits))));
}

const pad = (value: number): string => String(value).padStart(2, '0');

const isoYear = (year: number): string => String(year).padStart(4, '0');

const isoDay = (date: Date): string =>
  `${isoYear(date.getUTCFullYear())}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}`;

/** Minutes since 1970 as the UTC ISO string Filter parses, matching naive and UTC columns. */
function isoMinute(minute: number): string {
  const date = new Date(minute * MS_PER_MINUTE);
  return `${isoDay(date)}T${pad(date.getUTCHours())}:${pad(date.getUTCMinutes())}:00Z`;
}

/** The first day of a month counted from year 0, as Filter's ISO string. */
const isoMonthStart = (month: number): string =>
  `${isoYear(Math.floor(month / 12))}-${pad((month % 12) + 1)}-01T00:00:00Z`;

/** A month counted from year 0, as `1990` in whole years or `1990-07`. */
const monthLabel = (month: number, wholeYears: boolean): string =>
  wholeYears
    ? isoYear(Math.floor(month / 12))
    : `${isoYear(Math.floor(month / 12))}-${pad((month % 12) + 1)}`;

/** "first to last", or the one name when they are the same. */
const spanLabel = (first: string, last: string): string =>
  first === last ? first : `${first} to ${last}`;

/** A range of whole days, named by its first and last days (minutes since 1970). */
const dayRangeLabel = (first: number, last: number): string =>
  spanLabel(formatDay(first * MS_PER_MINUTE), formatDay(last * MS_PER_MINUTE));

/**
 * A range of minutes, named by its first and last minutes: "2024-01-05 09:00
 * to 09:14", with the day again only when the range ends on another day.
 */
function minuteRangeLabel(first: number, last: number): string {
  const from = formatMinute(first * MS_PER_MINUTE);
  const to = formatMinute(last * MS_PER_MINUTE);
  if (from === to) return from;
  return `${from} to ${from.slice(0, 10) === to.slice(0, 10) ? to.slice(11) : to}`;
}

/** " (4 days)" for a range the data cuts short of its `full` length, else nothing. */
const shortMark = (named: number, full: number, unit: string): string =>
  named < full ? ` (${String(named)} ${unit}${named === 1 ? '' : 's'})` : '';

/** Minutes as "45 minutes", "3 hours" or "2 h 47 min". */
function durationLabel(minutes: number): string {
  if (minutes < 60) return `${String(minutes)} minute${minutes === 1 ? '' : 's'}`;
  const hours = Math.floor(minutes / 60);
  if (minutes % 60 === 0) return `${String(hours)} hour${hours === 1 ? '' : 's'}`;
  return `${String(hours)} h ${String(minutes % 60)} min`;
}

/** One range of a date interval, or the group before its start (index below 0). */
function dateIntervalGroup(
  column: string,
  grouping: DateIntervalGrouping,
  index: number,
  rows: number,
): Group | null {
  const span = dateIntervalSpan(grouping);
  if (!span) return null;
  // The data's first and last moments: the first range is named from the
  // one and the last range up to the other.
  const dataStart =
    grouping.first !== undefined && Number.isFinite(grouping.first) ? grouping.first : null;
  const dataEnd =
    grouping.last !== undefined && Number.isFinite(grouping.last) ? grouping.last : null;
  if (span.byMonth) {
    // Ranges that start in January and cover whole years are named by
    // year, "1990 to 1994"; any other by month, "1990-07 to 1991-06".
    const wholeYears = span.start % 12 === 0 && span.length % 12 === 0;
    if (index < 0) {
      return {
        key: 'r:before',
        label: `Before ${monthLabel(span.start, wholeYears)}`,
        ends: { from: null, to: `before ${monthLabel(span.start, wholeYears)}` },
        rows,
        conditions: [{ column, operator: 'lt', value: isoMonthStart(span.start) }],
      };
    }
    const low = span.start + index * span.length;
    const high = low + span.length;
    const last = Math.max(low, Math.min(high - 1, dataEnd === null ? high : monthOf(dataEnd)));
    const first = Math.min(last, Math.max(low, dataStart === null ? low : monthOf(dataStart)));
    // A range the data cuts short says how much of it there is, in the
    // years or months its name is written in.
    const named = wholeYears
      ? Math.floor(last / 12) - Math.floor(first / 12) + 1
      : last - first + 1;
    const full = wholeYears ? span.length / 12 : span.length;
    return {
      key: `r:${String(index)}`,
      label:
        spanLabel(monthLabel(first, wholeYears), monthLabel(last, wholeYears)) +
        shortMark(named, full, wholeYears ? 'year' : 'month'),
      ends: { from: monthLabel(first, wholeYears), to: monthLabel(last, wholeYears) },
      rows,
      conditions: [
        { column, operator: 'gte', value: isoMonthStart(low) },
        { column, operator: 'lt', value: isoMonthStart(high) },
      ],
    };
  }
  const byDay = grouping.unit === 'weeks' || grouping.unit === 'days';
  if (index < 0) {
    const start = span.start * MS_PER_MINUTE;
    const startLabel =
      byDay && start % (MINUTES_PER_DAY * MS_PER_MINUTE) === 0
        ? formatDay(start)
        : formatMinute(start);
    return {
      key: 'r:before',
      label: `Before ${startLabel}`,
      ends: { from: null, to: `before ${startLabel}` },
      rows,
      conditions: [{ column, operator: 'lt', value: isoMinute(span.start) }],
    };
  }
  const low = span.start + index * span.length;
  const high = low + span.length;
  const last = Math.max(
    low,
    Math.min(high - 1, dataEnd === null ? high : Math.floor(dataEnd / MS_PER_MINUTE)),
  );
  const first = Math.min(
    last,
    Math.max(low, dataStart === null ? low : Math.floor(dataStart / MS_PER_MINUTE)),
  );
  let label: string;
  // Ranges named by days end on a day; the others on a minute.
  let ends = {
    from: formatMinute(first * MS_PER_MINUTE),
    to: formatMinute(last * MS_PER_MINUTE),
  };
  if (byDay && low % MINUTES_PER_DAY === 0) {
    // Weeks and days are named by days: a week the data cuts short says how
    // many days of it there are, "2026-11-05 to 2026-11-08 (4 days)".
    const days = Math.floor(last / MINUTES_PER_DAY) - Math.floor(first / MINUTES_PER_DAY) + 1;
    label = dayRangeLabel(first, last) + shortMark(days, span.length / MINUTES_PER_DAY, 'day');
    ends = { from: formatDay(first * MS_PER_MINUTE), to: formatDay(last * MS_PER_MINUTE) };
  } else if (grouping.size === 1) {
    // One hour or one minute is named by its start alone: "2024-01-05 09:00".
    label = formatMinute(low * MS_PER_MINUTE);
  } else {
    const minutes = last - first + 1;
    label =
      minuteRangeLabel(first, last) + (minutes < span.length ? ` (${durationLabel(minutes)})` : '');
  }
  return {
    key: `r:${String(index)}`,
    label,
    ends,
    rows,
    conditions: [
      { column, operator: 'gte', value: isoMinute(low) },
      { column, operator: 'lt', value: isoMinute(high) },
    ],
  };
}

const asText = (value: unknown): string =>
  typeof value === 'string'
    ? value
    : typeof value === 'number' || typeof value === 'boolean' || typeof value === 'bigint'
      ? String(value)
      : JSON.stringify(value);

/** Turns the counted rows into groups, each with the Filter that selects it. */
export function toGroups(
  column: string,
  grouping: Grouping,
  rows: readonly Record<string, unknown>[],
): Group[] {
  const groups: Group[] = [];
  const bins = grouping.kind === 'bins' ? binEdges(grouping) : null;
  const dateBins = grouping.kind === 'dateBins' ? dateBinEdges(grouping) : null;
  for (const row of rows) {
    const count = Number(row.n ?? 0);
    const value = row.value;
    if (value === null || value === undefined) {
      groups.push({
        key: EMPTY_GROUP_KEY,
        label: '(empty)',
        rows: count,
        conditions: [{ column, operator: 'is_null' }],
      });
      continue;
    }
    const text = asText(value);
    if (grouping.kind === 'values') {
      groups.push({
        key: `v:${text}`,
        label: text,
        rows: count,
        conditions: [{ column, operator: 'eq', value: text }],
      });
      continue;
    }
    if (grouping.kind === 'elapsed') {
      // "5:00 to under 10:00", selected with Filter's elapsed-time ranges.
      const low = Number(value) * grouping.minutes * MICROS_PER_MINUTE;
      const high = low + grouping.minutes * MICROS_PER_MINUTE;
      groups.push({
        key: `e:${text}`,
        label: `${formatElapsed(low)} to under ${formatElapsed(high)}`,
        ends: { from: formatElapsed(low), to: `under ${formatElapsed(high)}` },
        rows: count,
        conditions: [
          { column, operator: 'gte', value: formatElapsed(low) },
          { column, operator: 'lt', value: formatElapsed(high) },
        ],
      });
      continue;
    }
    if (grouping.kind === 'dateInterval') {
      const group = dateIntervalGroup(column, grouping, Number(value), count);
      if (group) groups.push(group);
      continue;
    }
    if (grouping.kind === 'dateBins') {
      const low = dateBins?.edges[Number(value)];
      const high = dateBins?.edges[Number(value) + 1];
      if (!dateBins || low === undefined || high === undefined) continue;
      groups.push({
        key: `b:${text}`,
        // Named by its first and last days or minutes, both included.
        label: dateBins.byDay
          ? dayRangeLabel(low, high - MINUTES_PER_DAY)
          : minuteRangeLabel(low, high - 1),
        ends: dateBins.byDay
          ? {
              from: formatDay(low * MS_PER_MINUTE),
              to: formatDay((high - MINUTES_PER_DAY) * MS_PER_MINUTE),
            }
          : {
              from: formatMinute(low * MS_PER_MINUTE),
              to: formatMinute((high - 1) * MS_PER_MINUTE),
            },
        rows: count,
        conditions: [
          { column, operator: 'gte', value: isoMinute(low) },
          { column, operator: 'lt', value: isoMinute(high) },
        ],
      });
      continue;
    }
    if (grouping.kind === 'bins') {
      if (!bins) continue;
      // The highest value closes the last range instead of opening another.
      const last = bins.edges.length - 2;
      const index = Math.min(Number(value), last);
      const key = `n:${String(index)}`;
      const existing = groups.find((group) => group.key === key);
      if (existing) {
        existing.rows += count;
        continue;
      }
      const low = bins.edges[index];
      const next = bins.edges[index + 1];
      if (low === undefined || next === undefined) continue;
      const closesRange = index === last;
      const high = closesRange ? grouping.high : next;
      const width = next - low;
      const from = formatNumber(low, width);
      // "0 to under 5", "5 to 10": the last range is named up to the highest
      // value, and a range of one whole number by that number.
      const to =
        closesRange || (bins.whole && width === 1)
          ? formatNumber(closesRange ? high : low, width)
          : `under ${formatNumber(high, width)}`;
      groups.push({
        key,
        label: spanLabel(from, to),
        ends: { from, to },
        rows: count,
        conditions: [
          { column, operator: 'gte', value: low },
          { column, operator: closesRange ? 'lte' : 'lt', value: high },
        ],
      });
      continue;
    }
    // What is left is ranges of a typed size.
    const { start, size, min, max } = grouping;
    const index = Number(value);
    const key = `n:${String(index)}`;
    // They are cut at tidy numbers: 0.3, not 0.30000000000000004.
    const edge = (position: number): number => tidy(start + position * size);
    const low = edge(index);
    const high = edge(index + 1);
    // The column's lowest and highest values begin and end the names of the
    // ranges they are in, so a name does not promise values the data does
    // not have: "18 to under 20", "90 to 93".
    const endsAtMax = max !== undefined && Number.isFinite(max) && max >= low && max < high;
    const from =
      min !== undefined && Number.isFinite(min) && min > low && min < high
        ? formatNumber(min, size)
        : formatNumber(low, size);
    const to = endsAtMax ? formatNumber(max, size) : `under ${formatNumber(high, size)}`;
    groups.push({
      key,
      label: spanLabel(from, to),
      ends: { from, to },
      rows: count,
      conditions: [
        { column, operator: 'gte', value: low },
        { column, operator: 'lt', value: high },
      ],
    });
  }
  return groups;
}

const mergeKey = (id: string): string => `m:${id}`;

/** The value a group selects with "is", or null for any other group. */
function valueOf(group: Group): string | null {
  const condition = group.conditions[0];
  return group.conditions.length === 1 &&
    condition?.operator === 'eq' &&
    typeof condition.value === 'string'
    ? condition.value
    : null;
}

/**
 * The name of neighbouring ranges combined into one: from where the first
 * starts to where the last ends, "1990 to 1999", "18 to under 40", "Up to
 * 1994" with the dates before the start. A time on the day the range starts
 * is written without the day again.
 */
function combinedRangeLabel(first: Group, last: Group): string {
  const from = first.ends ? first.ends.from : first.label;
  let to = last.ends?.to ?? last.label;
  if (from === null) return `Up to ${to}`;
  if (/^\d{4}-\d{2}-\d{2} \d/.test(from) && to.startsWith(from.slice(0, 11))) to = to.slice(11);
  return spanLabel(from, to);
}

/**
 * A column's groups with its combinations as one group each (issue 545),
 * listed where the first of them was, with their rows added up.
 *
 * Combined values are named by the values joined with " + " until the group
 * is given a name, and selected by Filter's "is one of". Combined ranges are
 * one longer range: named from the start of the first to the end of the last,
 * and selected from the one to the other. Ranges combine only with their
 * neighbours in the list, since a range with a gap in it is not one Filter.
 * A combination with fewer than two of its groups in the data, or of ranges
 * that are not neighbours, is left as it is.
 */
export function mergeGroups(
  column: string,
  groups: readonly Group[],
  merges: readonly ValueMerge[],
): Group[] {
  if (merges.length === 0) return [...groups];
  const merged: Group[] = [];
  const done = new Set<string>();
  for (const [position, group] of groups.entries()) {
    const merge =
      group.key === EMPTY_GROUP_KEY
        ? undefined
        : merges.find((item) => item.keys.includes(group.key));
    const members = merge
      ? groups.filter((item) => merge.keys.includes(item.key) && item.key !== EMPTY_GROUP_KEY)
      : [];
    const first = members[0];
    const last = members.at(-1);
    if (!merge || !first || !last || members.length < 2) {
      merged.push(group);
      continue;
    }
    const byValue = members.every((member) => valueOf(member) !== null);
    // Ranges are met in the list's order, so the first member is this group.
    const neighbours = members.every((member, index) => groups[position + index] === member);
    if (!byValue && !neighbours && !done.has(merge.id)) {
      merged.push(group);
      continue;
    }
    if (done.has(merge.id)) continue;
    done.add(merge.id);
    const lower = first.conditions.find((condition) => condition.operator === 'gte');
    const upper = last.conditions.find(
      (condition) => condition.operator === 'lt' || condition.operator === 'lte',
    );
    merged.push({
      key: mergeKey(merge.id),
      label:
        merge.name.trim() ||
        (byValue
          ? members.map((member) => member.label).join(' + ')
          : combinedRangeLabel(first, last)),
      rows: members.reduce((sum, member) => sum + member.rows, 0),
      conditions: byValue
        ? [{ column, operator: 'in', value: members.map((member) => valueOf(member)) }]
        : [...(lower ? [lower] : []), ...(upper ? [upper] : [])],
      members: members.map((member) => ({ key: member.key, label: member.label })),
      joined: byValue ? 'values' : 'ranges',
      ...(merge.name.trim() ? { named: true } : {}),
      // A named longer range still says which range it is.
      ...(merge.name.trim() && !byValue ? { own: combinedRangeLabel(first, last) } : {}),
    });
  }
  return merged;
}

/**
 * The groups with the names typed for them (issue 545): a named group keeps
 * its key and its Filter, and is listed and its Data Block named by the typed
 * name. Applied after `mergeGroups`: a combined group has its own name, and a
 * value inside one is shown as the value it is.
 */
export function nameGroups(groups: readonly Group[], names: readonly GroupName[]): Group[] {
  if (names.length === 0) return [...groups];
  return groups.map((group) => {
    const typed = names.find((item) => item.key === group.key)?.name.trim();
    return typed ? { ...group, label: typed, named: true, own: group.label } : group;
  });
}

/**
 * The names after the group `key` is named `name` under `scope`; an empty
 * name gives the group its own name again.
 */
export function renameGroup(
  names: readonly GroupName[],
  key: string,
  name: string,
  scope = 'values',
): GroupName[] {
  const rest = names.filter((item) => item.key !== key);
  const typed = name.trim();
  return typed ? [...rest, { key, name: typed, ...(scope === 'values' ? {} : { scope }) }] : rest;
}

/**
 * Whether the group `source` of a column's `groups` can be combined with the
 * group `target`: values with any other value, a range only with the range
 * next to it in the list. The group of empty cells is never combined.
 */
export function canCombineGroups(
  groups: readonly Group[],
  source: string,
  target: string,
): boolean {
  const a = groups.findIndex((group) => group.key === source);
  const b = groups.findIndex((group) => group.key === target);
  if (a < 0 || b < 0 || a === b) return false;
  if (source === EMPTY_GROUP_KEY || target === EMPTY_GROUP_KEY) return false;
  const byValue = (group: Group | undefined): boolean =>
    group !== undefined && (group.joined === 'values' || valueOf(group) !== null);
  if (byValue(groups[a]) || byValue(groups[b])) return byValue(groups[a]) && byValue(groups[b]);
  return Math.abs(a - b) === 1;
}

/**
 * The combinations after the group `source` is combined with the group
 * `target` (issue 545): two groups make a new combination under `scope`, a
 * group joins a combination, and two combinations become one that keeps the
 * target's name. The group of empty cells is not combined. Whether two ranges
 * are neighbours is for the caller to check, with `canCombineGroups`.
 */
export function combineValueGroups(
  merges: readonly ValueMerge[],
  source: string,
  target: string,
  scope = 'values',
): ValueMerge[] {
  const from = merges.find((merge) => mergeKey(merge.id) === source);
  const into = merges.find((merge) => mergeKey(merge.id) === target);
  // A group of its own: not the empty cells, and not a combination that is gone.
  const isOwnGroup = (key: string) => key !== EMPTY_GROUP_KEY && !key.startsWith('m:');
  if (source === target || (!from && !isOwnGroup(source)) || (!into && !isOwnGroup(target))) {
    return [...merges];
  }
  const moved = from ? from.keys : [source];
  const taken = into ? moved : [target, ...moved];
  // A group is in one combination at a time.
  const rest = merges
    .filter((merge) => merge !== from && merge !== into)
    .map((merge) => ({ ...merge, keys: merge.keys.filter((key) => !taken.includes(key)) }))
    .filter((merge) => merge.keys.length > 1);
  if (into) {
    return [
      ...rest,
      { ...into, name: into.name || (from?.name ?? ''), keys: [...into.keys, ...moved] },
    ];
  }
  const nextId = merges.reduce((highest, merge) => Math.max(highest, Number(merge.id) || 0), 0) + 1;
  return [
    ...rest,
    {
      id: from?.id ?? String(nextId),
      name: from?.name ?? '',
      keys: taken,
      ...(scope === 'values' ? {} : { scope }),
    },
  ];
}

/** The combinations with the combined group `key` named `name`; an empty name is its values again. */
export const renameValueGroup = (
  merges: readonly ValueMerge[],
  key: string,
  name: string,
): ValueMerge[] =>
  merges.map((merge) => (mergeKey(merge.id) === key ? { ...merge, name: name.trim() } : merge));

/** The combinations without the combined group `key`: its values are their own groups again. */
export const splitValueGroup = (merges: readonly ValueMerge[], key: string): ValueMerge[] =>
  merges.filter((merge) => mergeKey(merge.id) !== key);

/**
 * The combinations with the value `value` taken out of the combined group
 * `key` (issue 545): the value is its own group again, and the others stay
 * combined under the same name. A group left with one value is no longer a
 * combination.
 */
export const removeValueFromGroup = (
  merges: readonly ValueMerge[],
  key: string,
  value: string,
): ValueMerge[] =>
  merges
    .map((merge) =>
      mergeKey(merge.id) === key
        ? { ...merge, keys: merge.keys.filter((item) => item !== value) }
        : merge,
    )
    .filter((merge) => merge.keys.length > 1);

/** Joins the parts of a combination's key; no group key holds it. */
const PAIR_KEY_SEPARATOR = '\u001f';

/**
 * Turns the rows of `groupPairCountSql` into groups, one per combination of a
 * group of each column (issue 544): named "first, second", and selected by
 * both groups' Filter conditions together.
 *
 * `firstGroups` and `secondGroups` are the columns' own groups, as counted one
 * column at a time: the combinations are listed in the first column's order
 * and, within one of its groups, in the second's. They also hold the groups
 * of combined values (issue 545), which take the place of their values.
 */
export function toPairGroups(
  first: GroupColumnSpec,
  second: GroupColumnSpec,
  rows: readonly Record<string, unknown>[],
  firstGroups: readonly Group[] = [],
  secondGroups: readonly Group[] = [],
): Group[] {
  // One counted value as the column's group for it: the value's own group,
  // or the combined group the value is part of.
  const groupOf = (
    spec: GroupColumnSpec,
    groups: readonly Group[],
    value: unknown,
    n: unknown,
  ): Group | undefined => {
    const own = toGroups(spec.column, spec.grouping, [{ value, n }])[0];
    if (!own) return undefined;
    const merge = spec.merges?.find((item) => item.keys.includes(own.key));
    // As the column lists it: combined, or under a typed name.
    const listed = groups.find((group) => group.key === (merge ? mergeKey(merge.id) : own.key));
    return listed ? { ...listed, rows: own.rows } : own;
  };
  const pairs: { group: Group; a: string; b: string }[] = [];
  for (const row of rows) {
    const a = groupOf(first, firstGroups, row[PAIR_FIRST], row.n);
    const b = groupOf(second, secondGroups, row[PAIR_SECOND], row.n);
    if (!a || !b) continue;
    // Two counted rows can be one group: the highest value closes the last
    // equal range, and combined values are counted one by one.
    const existing = pairs.find((pair) => pair.a === a.key && pair.b === b.key);
    if (existing) {
      existing.group.rows += a.rows;
      continue;
    }
    pairs.push({
      a: a.key,
      b: b.key,
      group: {
        key: `${a.key}${PAIR_KEY_SEPARATOR}${b.key}`,
        label: `${a.label}, ${b.label}`,
        rows: a.rows,
        conditions: [...a.conditions, ...b.conditions],
      },
    });
  }
  // A group the column's own count does not list keeps the order it came in.
  const place = (groups: readonly Group[], key: string): number => {
    const index = groups.findIndex((group) => group.key === key);
    return index < 0 ? groups.length : index;
  };
  return pairs
    .map((pair, index) => ({
      ...pair,
      index,
      first: place(firstGroups, pair.a),
      second: place(secondGroups, pair.b),
    }))
    .sort(
      (left, right) =>
        left.first - right.first || left.second - right.second || left.index - right.index,
    )
    .map((pair) => pair.group);
}

/**
 * What a name typed for a combination of two columns' groups holds for: the
 * two columns and the way each is split. Under another length or another
 * column the combinations are others, and have their own names.
 */
export const pairNameScope = (first: GroupColumnSpec, second: GroupColumnSpec): string =>
  JSON.stringify([first.column, first.grouping, second.column, second.grouping]);

/**
 * The names typed for combinations of two columns' groups, without those of a
 * combined group that is gone from the `side` column: `merges` are that
 * column's combinations now. A new combination can get the number of one that
 * was split back, and must not get its names.
 */
export function pairNamesKept(
  names: readonly GroupName[],
  side: 'first' | 'second',
  merges: readonly ValueMerge[],
): GroupName[] {
  const present = new Set(merges.map((merge) => mergeKey(merge.id)));
  return names.filter((item) => {
    const parts = item.key.split(PAIR_KEY_SEPARATOR);
    const part = side === 'first' ? parts[0] : parts.at(-1);
    return part === undefined || !part.startsWith('m:') || present.has(part);
  });
}

/** One column's share of a count of groups: "6 values of party", "11 ranges of date". */
export interface GroupCountPart {
  column: string;
  count: number;
  /** False for a column grouped into ranges, which has a length to change. */
  byValues: boolean;
}

/**
 * What to say in place of the list when a split gives more than MAX_GROUPS
 * groups (issues 543 and 544): how many there are, what was counted when two
 * columns are combined, and the ways to get fewer.
 */
export function tooManyGroupsMessage(
  count: number,
  parts: readonly GroupCountPart[],
  advanced: boolean,
): string {
  const total =
    count >= MAX_COUNTED_GROUPS ? `${String(MAX_COUNTED_GROUPS)} or more` : String(count);
  const counted =
    parts.length > 1
      ? ` (${parts
          .map((part) => {
            const noun = part.byValues ? 'value' : 'range';
            return `${String(part.count)} ${noun}${part.count === 1 ? '' : 's'} of ${part.column}`;
          })
          .join(' × ')})`
      : '';
  const limit = `${total} groups${counted}. Group adds at most ${String(MAX_GROUPS)} Data Blocks at a time.`;
  if (parts.every((part) => part.byValues)) {
    return `${limit} Use Filter first to keep only the values you need.`;
  }
  if (parts.length > 1) {
    return `${limit} Use longer ranges, or use Filter first to keep only the values or dates you need.`;
  }
  return `${limit} Use longer ranges, split the full range into equal ranges, or use Filter first to keep only the part you need.${
    advanced ? '' : ' Advanced also sets where the ranges start.'
  }`;
}

/** "speeches · Labor", made safe for Data Block names. */
export function groupBlockName(prefix: string, label: string): string {
  const printable = Array.from(label, (character) => {
    const code = character.charCodeAt(0);
    return code < 32 || code === 127 ? ' ' : character;
  }).join('');
  const safe = printable
    .replaceAll('/', '-')
    .replaceAll('\\', '-')
    .replace(/\.{2,}/g, '.')
    .trim()
    .slice(0, 120);
  return `${prefix} · ${safe || '(blank)'}`;
}
