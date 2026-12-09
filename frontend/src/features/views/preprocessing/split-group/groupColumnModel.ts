import { isArrowIntegerField, isArrowTimestampField } from '@/lib/arrow/arrowTable';
import type { BuilderInput } from '../builder/builderTypes';
import { useBuilderSql } from '../builder/useBuilderSql';
import {
  type DateRangeUnit,
  type Group,
  type GroupColumnSpec,
  type Grouping,
  MAX_GROUPS,
  SUGGESTED_GROUPS,
  equalRangeCount,
  dateIntervalCount,
  formatDay,
  formatMinute,
  momentFromMicros,
  numberIntervalCount,
  parseMoment,
  roundDateStart,
  roundNumberStart,
  suggestDateLength,
  suggestElapsedMinutes,
  suggestNumberSize,
  toGroups,
  utcMoment,
} from './splitGroups';
import {
  type GroupName,
  type ValueMerge,
  mergeGroups,
  nameGroups,
  madeUnder,
} from './groupCombine';
import { dateRangeSql, elapsedRangeSql, rangeSql } from './groupSql';

/** Names Group where its Advanced choice and the hint's dismissal are kept on this device. */
export const GROUP_TOOL_MODE = 'data-builder-group';

const MICROS_PER_MINUTE = 60_000_000;

/** The lengths a date range can be counted in, as "1 year" and "5 years". */
const DATE_UNITS: { value: DateRangeUnit; one: string; many: string }[] = [
  { value: 'years', one: 'year', many: 'years' },
  { value: 'months', one: 'month', many: 'months' },
  { value: 'weeks', one: 'week', many: 'weeks' },
  { value: 'days', one: 'day', many: 'days' },
  { value: 'hours', one: 'hour', many: 'hours' },
  { value: 'minutes', one: 'minute', many: 'minutes' },
];

export const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

/**
 * How one column is split. A null setting has not been typed: the tool
 * suggests its value from the column's data and shows it in the box.
 */
export interface ColumnDraft {
  column: string;
  dateMode: 'interval' | 'bins';
  /** The length and unit of a date range, typed together; null while suggested. */
  dateLength: { size: string; unit: DateRangeUnit } | null;
  /** A typed start of ranges of years or months; null while it is the round start. */
  dateStartMonth: { year: string; month: string } | null;
  /** The same for ranges of weeks and days, and with a time for hours and minutes. */
  dateStartDay: { day: string; time: string } | null;
  dateBinCount: string;
  numberMode: 'interval' | 'bins';
  /** The size of a number range; null while suggested. */
  size: string | null;
  /** A typed start of number ranges; null while it is the round start. */
  start: string | null;
  binCount: string;
  /** Minutes of elapsed time per Data Block; null while suggested. */
  stepMinutes: string | null;
  /** Groups of the column combined into one each: values, or neighbouring ranges. */
  merges: ValueMerge[];
  /** Names typed for groups of the column that are not combined. */
  names: GroupName[];
}

export const newDraft = (column = ''): ColumnDraft => ({
  column,
  dateMode: 'interval',
  dateLength: null,
  dateStartMonth: null,
  dateStartDay: null,
  dateBinCount: '5',
  numberMode: 'interval',
  size: null,
  start: null,
  binCount: '5',
  stepMinutes: null,
  merges: [],
  names: [],
});

/**
 * The draft for another column: suggestions and round starts again, since a
 * typed length or start belongs to the column it was typed for, as combined
 * values do. The choice between ranges and equal ranges stays.
 */
export const draftForColumn = (previous: ColumnDraft, column: string): ColumnDraft => ({
  ...newDraft(column),
  dateMode: previous.dateMode,
  dateBinCount: previous.dateBinCount,
  numberMode: previous.numberMode,
  binCount: previous.binCount,
});

/** A counted value as a number; NaN for an empty column, whose range is null. */
const counted = (value: unknown): number =>
  value === null || value === undefined ? Number.NaN : Number(value);

/**
 * What one column of the split holds: its type and the range of its values,
 * read from the Data Block. It does not depend on how the column is split.
 * Used by: SplitByGroupSubTab, once for each of its two columns.
 */
export function useColumnRange(
  workspaceId: string | null,
  input: BuilderInput | null,
  column: string,
) {
  const nodeId = input?.id ?? null;
  const columnInfo = input?.columns.find((item) => item.name === column);
  const kind = columnInfo?.kind ?? 'text';

  // The column's lowest and highest values: what the suggested size is worked
  // out from, the full range that equal ranges divide, and where the names
  // of the first and last ranges begin and end.
  const range = useBuilderSql(
    workspaceId,
    nodeId,
    input && column && kind === 'number' ? rangeSql(input.id, column) : null,
  );
  const low = counted(range.data?.rows[0]?.low);
  const high = counted(range.data?.rows[0]?.high);

  // The same for a date column.
  const dateRange = useBuilderSql(
    workspaceId,
    nodeId,
    input && column && kind === 'date' ? dateRangeSql(input.id, column) : null,
  );

  // And the longest time of an elapsed time column.
  const elapsedRange = useBuilderSql(
    workspaceId,
    nodeId,
    input && column && kind === 'elapsed' ? elapsedRangeSql(input.id, column) : null,
  );

  return {
    column,
    kind,
    isCategory: columnInfo?.typeLabel === 'category',
    low,
    high,
    rangeKnown: Number.isFinite(low) && Number.isFinite(high),
    // An empty column, or a range that could not be read, falls back to 10 from 0.
    rangeRead: range.data !== undefined || Boolean(range.error),
    whole: columnInfo?.field
      ? isArrowIntegerField(columnInfo.field)
      : Number.isInteger(low) && Number.isInteger(high),
    firstMoment: momentFromMicros(dateRange.data?.rows[0]?.low),
    lastMoment: momentFromMicros(dateRange.data?.rows[0]?.high),
    // Hours and minutes need a time of day; a column of unknown type may have one.
    hasTime: columnInfo?.field ? isArrowTimestampField(columnInfo.field) : true,
    dateRangeError: dateRange.error,
    elapsedHighMinutes: counted(elapsedRange.data?.rows[0]?.high) / MICROS_PER_MINUTE,
    elapsedRead: elapsedRange.data !== undefined || Boolean(elapsedRange.error),
  };
}

type ColumnRange = ReturnType<typeof useColumnRange>;

/**
 * How one column is split: what its boxes show (typed, or suggested from the
 * column's range) and the grouping they give.
 *
 * In Basic (`advanced` false) a typed start is not used: ranges begin at the
 * round start, and the typed one comes back with Advanced. Combined groups
 * apply in both. `limit` is the most groups a suggested length may give.
 */
export function columnModel(
  range: ColumnRange,
  draft: ColumnDraft,
  advanced: boolean,
  limit: number,
) {
  const { column, kind, low, high, rangeKnown, rangeRead, firstMoment, lastMoment, hasTime } =
    range;

  const size =
    draft.size ??
    (rangeKnown ? String(suggestNumberSize(low, high, range.whole, limit)) : rangeRead ? '10' : '');
  const typedStart = advanced ? draft.start : null;
  const start =
    typedStart ?? (rangeKnown ? String(roundNumberStart(low, Number(size))) : rangeRead ? '0' : '');

  const dateUnits = DATE_UNITS.filter(
    (option) => hasTime || (option.value !== 'hours' && option.value !== 'minutes'),
  );
  const suggestedLength =
    firstMoment !== null && lastMoment !== null
      ? suggestDateLength(firstMoment, lastMoment, hasTime, limit)
      : null;
  const dateSize = draft.dateLength?.size ?? (suggestedLength ? String(suggestedLength.size) : '');
  const wantedUnit = draft.dateLength?.unit ?? suggestedLength?.unit ?? 'years';
  const unit = dateUnits.some((option) => option.value === wantedUnit) ? wantedUnit : 'days';
  const startsOnMonth = unit === 'years' || unit === 'months';
  const startsAtTime = unit === 'hours' || unit === 'minutes';
  // Until a start is typed, ranges begin on a round boundary for their length.
  const roundStart =
    firstMoment === null ? null : roundDateStart(firstMoment, Number(dateSize), unit);
  const roundDate = roundStart === null ? null : new Date(roundStart);
  const typedMonth = advanced ? draft.dateStartMonth : null;
  const typedDay = advanced ? draft.dateStartDay : null;
  const startYear = typedMonth?.year ?? (roundDate ? String(roundDate.getUTCFullYear()) : '');
  const startMonth = typedMonth?.month ?? (roundDate ? String(roundDate.getUTCMonth() + 1) : '1');
  const startDay = typedDay?.day ?? (roundStart === null ? '' : formatDay(roundStart));
  const startTime =
    typedDay?.time ?? (roundStart === null ? '00:00' : formatMinute(roundStart).slice(11));
  const dateStart = startsOnMonth
    ? startYear.trim()
      ? utcMoment(Number(startYear), Number(startMonth))
      : null
    : parseMoment(startDay, startsAtTime ? startTime : '00:00');

  const stepMinutes =
    draft.stepMinutes ??
    (range.elapsedRead ? String(suggestElapsedMinutes(range.elapsedHighMinutes, limit)) : '');

  let grouping: Grouping | null = null;
  // The most groups the column can give by itself, counting ranges with no
  // rows; null while it is not known, and for a column grouped by its values.
  let most: number | null = null;
  // Whether the length shown is the tool's suggestion, which follows `limit`.
  let suggesting = false;
  if (column && kind === 'date') {
    if (draft.dateMode === 'interval') {
      suggesting = draft.dateLength === null;
      if (dateStart !== null && dateSize.trim()) {
        grouping = {
          kind: 'dateInterval',
          start: dateStart,
          size: Number(dateSize),
          unit,
          first: firstMoment ?? undefined,
          last: lastMoment ?? undefined,
        };
        most = dateIntervalCount(grouping);
      }
    } else if (firstMoment !== null && lastMoment !== null && draft.dateBinCount.trim()) {
      grouping = {
        kind: 'dateBins',
        count: Number(draft.dateBinCount),
        low: firstMoment,
        high: lastMoment,
        withTime: hasTime,
      };
      most = equalRangeCount(grouping) ?? grouping.count;
    }
  } else if (column && kind === 'number') {
    if (draft.numberMode === 'interval') {
      suggesting = draft.size === null;
      grouping = {
        kind: 'interval',
        start: Number(start),
        size: Number(size),
        min: rangeKnown ? low : undefined,
        max: rangeKnown ? high : undefined,
      };
      most = rangeKnown ? numberIntervalCount(grouping.start, grouping.size, high) : null;
    } else if (rangeKnown && Number(draft.binCount) >= 1) {
      grouping = {
        kind: 'bins',
        count: Math.floor(Number(draft.binCount)),
        low,
        high,
        whole: range.whole,
      };
      most = equalRangeCount(grouping) ?? grouping.count;
    }
  } else if (column && kind === 'elapsed') {
    suggesting = draft.stepMinutes === null;
    const minutes = Number(stepMinutes);
    if (stepMinutes.trim()) grouping = { kind: 'elapsed', minutes };
    most =
      Number.isFinite(range.elapsedHighMinutes) && minutes > 0
        ? Math.floor(range.elapsedHighMinutes / minutes) + 1
        : null;
  } else if (column) {
    grouping = { kind: 'values' };
  }

  return {
    column,
    kind,
    isCategory: range.isCategory,
    grouping,
    most,
    suggesting,
    // The groups combined into one each (issue 545), in Basic and Advanced:
    // those made under this grouping.
    merges: madeUnder(draft.merges, grouping),
    // The names typed for groups that are not combined, under this grouping.
    names: madeUnder(draft.names, grouping),
    // Numbers.
    low,
    high,
    rangeKnown,
    size,
    start,
    // Dates.
    firstMoment,
    lastMoment,
    hasTime,
    dateUnits,
    dateSize,
    unit,
    startsOnMonth,
    startsAtTime,
    startYear,
    startMonth,
    startDay,
    startTime,
    dateStart,
    dateRangeError: range.dateRangeError,
    // Elapsed time.
    stepMinutes,
  };
}

export type GroupColumn = ReturnType<typeof columnModel>;

/**
 * The most groups a suggested length may give in a column that is combined
 * with another (issue 544): SUGGESTED_GROUPS, or fewer so that the two
 * together stay within MAX_GROUPS. `other` is the other column's number of
 * groups, null while it is not known.
 */
export const suggestionLimit = (other: number | null): number =>
  other === null || other < 1
    ? SUGGESTED_GROUPS
    : Math.max(1, Math.min(SUGGESTED_GROUPS, Math.floor(MAX_GROUPS / other)));

/** A column's grouping as the count SQL and the groups take it; null until usable. */
export const columnSpec = (model: GroupColumn, twoColumns: boolean): GroupColumnSpec | null =>
  model.column && model.grouping
    ? {
        column: model.column,
        grouping: model.grouping,
        isCategory: model.isCategory,
        // Beside a second column only values are combined and named, in the
        // chips above the list; combined and named ranges wait for the list
        // of one column's groups.
        merges: twoColumns && model.grouping.kind !== 'values' ? [] : model.merges,
        names: twoColumns && model.grouping.kind !== 'values' ? [] : model.names,
      }
    : null;

/** A column's own groups from its counted rows: combined ones as one group each, and under the names typed. */
export const columnGroups = (
  spec: GroupColumnSpec,
  rows: readonly Record<string, unknown>[],
): Group[] =>
  nameGroups(
    mergeGroups(spec.column, toGroups(spec.column, spec.grouping, rows), spec.merges ?? []),
    spec.names ?? [],
  );

/** Where a date column's ranges start, in the words its groups are named in. */
export function dateStartLabel(model: GroupColumn): string {
  if (model.dateStart === null) return '';
  if (model.startsOnMonth) {
    const date = new Date(model.dateStart);
    const year = String(date.getUTCFullYear()).padStart(4, '0');
    return model.unit === 'years' && date.getUTCMonth() === 0
      ? year
      : `${year}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`;
  }
  return model.startsAtTime ? formatMinute(model.dateStart) : formatDay(model.dateStart);
}
