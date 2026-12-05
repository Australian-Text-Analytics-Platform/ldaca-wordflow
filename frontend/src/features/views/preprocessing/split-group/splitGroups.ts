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
const MINUTES_PER_DAY = 1_440;

/** At most this many Data Blocks per run. */
export const MAX_GROUPS = 50;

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
 * first of its month; the other units start at its minute. `last` is the
 * column's latest moment: the last range is named up to it, not to dates the
 * data does not have.
 */
export interface DateIntervalGrouping {
  kind: 'dateInterval';
  start: number;
  size: number;
  unit: DateRangeUnit;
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
  // `max` is the column's highest value: the last range is named up to it.
  | { kind: 'interval'; start: number; size: number; max?: number }
  // Elapsed time in steps of some minutes from 0:00 (issue 324).
  | { kind: 'elapsed'; minutes: number }
  | { kind: 'bins'; count: number; low: number; high: number };

export interface Group {
  key: string;
  label: string;
  rows: number;
  conditions: FilterConditionInput[];
}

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
 * The day ranges start on when no start is typed: the column's first day, or
 * for weeks the Monday on or before it, so that weeks run Monday to Sunday.
 */
export function defaultStartDay(first: number, unit: DateRangeUnit): string {
  const day = new Date(first);
  day.setUTCHours(0, 0, 0, 0);
  if (unit === 'weeks') day.setUTCDate(day.getUTCDate() - ((day.getUTCDay() + 6) % 7));
  return isoDay(day);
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
 * Counts rows per group, most frequent first for values; one extra row signals "too many".
 * A category column lists its values in its own order instead (issue 318).
 */
export function groupCountSql(
  nodeId: string,
  column: string,
  grouping: Grouping,
  isCategory = false,
): string | null {
  const col = sqlIdentifier(column);
  const table = sqlTable(nodeId);
  const limit = MAX_GROUPS + 1;
  if (grouping.kind === 'values' && isCategory) {
    return `SELECT ${col} AS value, COUNT(*) AS n FROM ${table} GROUP BY value ORDER BY value ASC NULLS LAST LIMIT ${String(limit)}`;
  }
  if (grouping.kind === 'values') {
    // Blank text joins the empty group, matching Filter's is empty (issue 166).
    const text = `CAST(${col} AS VARCHAR)`;
    return `SELECT CASE WHEN TRIM(${text}) = '' THEN NULL ELSE ${text} END AS value, COUNT(*) AS n FROM ${table} GROUP BY value ORDER BY n DESC, value ASC NULLS LAST LIMIT ${String(limit)}`;
  }
  if (grouping.kind === 'elapsed') {
    // Elapsed time casts to microseconds.
    const step = grouping.minutes * MICROS_PER_MINUTE;
    if (!Number.isFinite(step) || step <= 0) return null;
    return `SELECT FLOOR(CAST(${col} AS BIGINT) / ${String(step)}) AS value, COUNT(*) AS n FROM ${table} GROUP BY value ORDER BY value ASC NULLS LAST LIMIT ${String(limit)}`;
  }
  if (grouping.kind === 'dateInterval') {
    const span = dateIntervalSpan(grouping);
    if (!span) return null;
    // Everything before the start is range -1.
    const position = span.byMonth ? monthSql(col) : minuteSql(col);
    return `SELECT CASE WHEN ${position} < ${String(span.start)} THEN -1 ELSE FLOOR((${position} - ${String(span.start)}) / ${String(span.length)}) END AS value, COUNT(*) AS n FROM ${table} GROUP BY value ORDER BY value ASC NULLS LAST LIMIT ${String(limit + 1)}`;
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
    return `SELECT CASE WHEN ${col} IS NULL THEN NULL ${inner}ELSE ${String(bins.edges.length - 2)} END AS value, COUNT(*) AS n FROM ${table} GROUP BY value ORDER BY value ASC NULLS LAST LIMIT ${String(limit + 1)}`;
  }
  const start = grouping.kind === 'interval' ? grouping.start : grouping.low;
  const size = grouping.kind === 'interval' ? grouping.size : binWidth(grouping);
  if (!Number.isFinite(start) || !Number.isFinite(size) || size <= 0) return null;
  return `SELECT FLOOR((${col} - ${String(start)}) / ${String(size)}) AS value, COUNT(*) AS n FROM ${table} GROUP BY value ORDER BY value ASC NULLS LAST LIMIT ${String(limit + 1)}`;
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

const formatNumber = (value: number): string =>
  Number.isInteger(value) ? String(value) : String(Number(value.toPrecision(6)));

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

/** One range of a date interval, or the group before its start (index below 0). */
function dateIntervalGroup(
  column: string,
  grouping: DateIntervalGrouping,
  index: number,
  rows: number,
): Group | null {
  const span = dateIntervalSpan(grouping);
  if (!span) return null;
  // The data's last month or minute: the last range is named up to it.
  const dataEnd =
    grouping.last !== undefined && Number.isFinite(grouping.last) ? new Date(grouping.last) : null;
  if (span.byMonth) {
    // Ranges that start in January and cover whole years are named by
    // year, "1990 to 1994"; any other by month, "1990-07 to 1991-06".
    const wholeYears = span.start % 12 === 0 && span.length % 12 === 0;
    if (index < 0) {
      return {
        key: 'r:before',
        label: `Before ${monthLabel(span.start, wholeYears)}`,
        rows,
        conditions: [{ column, operator: 'lt', value: isoMonthStart(span.start) }],
      };
    }
    const low = span.start + index * span.length;
    const high = low + span.length;
    const lastMonth = dataEnd ? dataEnd.getUTCFullYear() * 12 + dataEnd.getUTCMonth() : high;
    const last = Math.max(low, Math.min(high - 1, lastMonth));
    return {
      key: `r:${String(index)}`,
      label: spanLabel(monthLabel(low, wholeYears), monthLabel(last, wholeYears)),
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
    return {
      key: 'r:before',
      label: `Before ${byDay && start % (MINUTES_PER_DAY * MS_PER_MINUTE) === 0 ? formatDay(start) : formatMinute(start)}`,
      rows,
      conditions: [{ column, operator: 'lt', value: isoMinute(span.start) }],
    };
  }
  const low = span.start + index * span.length;
  const high = low + span.length;
  const lastMinute = dataEnd ? Math.floor(dataEnd.getTime() / MS_PER_MINUTE) : high;
  const last = Math.max(low, Math.min(high - 1, lastMinute));
  return {
    key: `r:${String(index)}`,
    label:
      byDay && low % MINUTES_PER_DAY === 0
        ? dayRangeLabel(low, last)
        : // One hour or one minute is named by its start alone: "2024-01-05 09:00".
          grouping.size === 1
          ? formatMinute(low * MS_PER_MINUTE)
          : minuteRangeLabel(low, last),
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
  const bins = grouping.kind === 'bins' ? grouping : null;
  const size = grouping.kind === 'interval' ? grouping.size : bins ? binWidth(bins) : 0;
  const start = grouping.kind === 'interval' ? grouping.start : bins ? bins.low : 0;
  const dateBins = grouping.kind === 'dateBins' ? dateBinEdges(grouping) : null;
  for (const row of rows) {
    const count = Number(row.n ?? 0);
    const value = row.value;
    if (value === null || value === undefined) {
      groups.push({
        key: '__null__',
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
        rows: count,
        conditions: [
          { column, operator: 'gte', value: isoMinute(low) },
          { column, operator: 'lt', value: isoMinute(high) },
        ],
      });
      continue;
    }
    // With equal-width bins, the highest value closes the last bin.
    const index = bins ? Math.min(Number(value), bins.count - 1) : Number(value);
    const key = `n:${String(index)}`;
    const existing = groups.find((group) => group.key === key);
    if (existing) {
      existing.rows += count;
      continue;
    }
    const low = start + index * size;
    const closesRange = bins !== null && index === bins.count - 1;
    const high = closesRange ? bins.high : low + size;
    // The column's highest value ends the name of the range it is in, so the
    // name does not promise values the data does not have: "90 to 93".
    const max = grouping.kind === 'interval' ? grouping.max : undefined;
    const endsAtMax = max !== undefined && Number.isFinite(max) && max >= low && max < high;
    groups.push({
      key,
      label: endsAtMax
        ? spanLabel(formatNumber(low), formatNumber(max))
        : `${formatNumber(low)} to ${closesRange ? '' : 'under '}${formatNumber(high)}`,
      rows: count,
      conditions: [
        { column, operator: 'gte', value: low },
        { column, operator: closesRange ? 'lte' : 'lt', value: high },
      ],
    });
  }
  return groups;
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
