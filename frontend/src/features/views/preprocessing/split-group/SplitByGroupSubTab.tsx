import { type DragEvent, type ReactNode, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ChevronDown, Combine, GripVertical, Plus, Split, X } from 'lucide-react';
import HelpIcon from '@/components/help/HelpIcon';
import { Checkbox } from '@/components/ui/checkbox';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { HintTooltip } from '@/components/ui/hint-tooltip';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { SearchableSelect } from '@/components/ui/searchable-select';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { distinctValueColumnsQuery } from '@/features/views/common/distinctValueColumns';
import { AdvancedSwitch } from '@/features/views/common/toolMode/AdvancedSwitch';
import { ToolModeContext, type ToolMode } from '@/features/views/common/toolMode/ToolModeContext';
import {
  readToolModeDeviceDefault,
  writeToolModeDeviceDefault,
} from '@/features/views/common/toolMode/toolMode';
import { columnOption } from '@/features/workspace/common/columnTypeOptions';
import { useWorkspaceActions } from '@/features/workspace/common/hooks/useWorkspaceActions';
import { isArrowIntegerField, isArrowTimestampField } from '@/lib/arrow/arrowTable';
import { cn } from '@/lib/utils';
import { BuilderToolCard } from '../builder/BuilderToolCard';
import type { BuilderInput } from '../builder/builderTypes';
import { useBuilderSql } from '../builder/useBuilderSql';
import {
  type DateRangeUnit,
  EMPTY_GROUP_KEY,
  type Group,
  type GroupColumnSpec,
  type Grouping,
  MAX_GROUPS,
  NO_GROUP_COLUMN_REASON,
  SPLIT_BY_HELP,
  SUGGESTED_GROUPS,
  type GroupName,
  type ValueMerge,
  canCombineGroups,
  combineValueGroups,
  dateBinCut,
  equalRangeCount,
  dateIntervalCount,
  dateRangeSql,
  elapsedRangeSql,
  formatDay,
  formatMinute,
  formatNumber,
  groupBlockName,
  groupColumnOptions,
  groupCountSql,
  groupPairCountSql,
  groupsByValues,
  mergeGroups,
  nameGroups,
  pairNameScope,
  pairNamesKept,
  mergeScope,
  madeUnder,
  withMadeUnder,
  momentFromMicros,
  numberIntervalCount,
  parseMoment,
  rangeSql,
  removeValueFromGroup,
  renameGroup,
  renameValueGroup,
  roundDateStart,
  roundNumberStart,
  splitValueGroup,
  suggestDateLength,
  suggestElapsedMinutes,
  suggestNumberSize,
  toGroups,
  toPairGroups,
  tooManyGroupsMessage,
  utcMoment,
} from './splitGroups';

/** Names Group where its Advanced choice and the hint's dismissal are kept on this device. */
const GROUP_TOOL_MODE = 'data-builder-group';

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

const MONTHS = [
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
interface ColumnDraft {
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

const newDraft = (column = ''): ColumnDraft => ({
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
const draftForColumn = (previous: ColumnDraft, column: string): ColumnDraft => ({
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
function useColumnRange(workspaceId: string | null, input: BuilderInput | null, column: string) {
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
function columnModel(range: ColumnRange, draft: ColumnDraft, advanced: boolean, limit: number) {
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

type GroupColumn = ReturnType<typeof columnModel>;

/**
 * The most groups a suggested length may give in a column that is combined
 * with another (issue 544): SUGGESTED_GROUPS, or fewer so that the two
 * together stay within MAX_GROUPS. `other` is the other column's number of
 * groups, null while it is not known.
 */
const suggestionLimit = (other: number | null): number =>
  other === null || other < 1
    ? SUGGESTED_GROUPS
    : Math.max(1, Math.min(SUGGESTED_GROUPS, Math.floor(MAX_GROUPS / other)));

/** A column's grouping as the count SQL and the groups take it; null until usable. */
const columnSpec = (model: GroupColumn, twoColumns: boolean): GroupColumnSpec | null =>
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
const columnGroups = (spec: GroupColumnSpec, rows: readonly Record<string, unknown>[]): Group[] =>
  nameGroups(
    mergeGroups(spec.column, toGroups(spec.column, spec.grouping, rows), spec.merges ?? []),
    spec.names ?? [],
  );

/** Where a date column's ranges start, in the words its groups are named in. */
function dateStartLabel(model: GroupColumn): string {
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

/**
 * The choices for how one column is split: ranges of a length (and, in
 * Advanced, a start) or equal ranges for dates and numbers, and the minutes
 * per Data Block for elapsed time. A column grouped by its values has none.
 * Rendered by: SplitByGroupSubTab, under the column's picker.
 */
function GroupColumnControls({
  model,
  draft,
  advanced,
  onChange,
}: {
  model: GroupColumn;
  draft: ColumnDraft;
  advanced: boolean;
  /** Changes the column's settings; the caller ticks every group again. */
  onChange: (patch: Partial<ColumnDraft>) => void;
}) {
  const { column, kind, unit, dateUnits, dateSize } = model;
  if (!column) return null;

  if (kind === 'date') {
    const formatMoment = model.hasTime ? formatMinute : formatDay;
    const binCut = model.grouping?.kind === 'dateBins' ? dateBinCut(model.grouping) : null;
    const startLabel = dateStartLabel(model);
    return (
      <div className="space-y-2">
        {/* Not one label: a click on a list would otherwise go to the radio. */}
        <div className="flex flex-wrap items-center gap-2 text-body">
          <label className="flex items-center gap-2">
            <input
              type="radio"
              name={`split-date-${column}`}
              checked={draft.dateMode === 'interval'}
              onChange={() => {
                onChange({ dateMode: 'interval' });
              }}
            />
            {advanced ? 'Ranges starting at' : 'One Data Block per'}
          </label>
          {advanced && model.startsOnMonth ? (
            <>
              <Input
                aria-label="Start year"
                type="number"
                min={1}
                max={9999}
                step={1}
                value={model.startYear}
                className="h-7 w-20"
                onChange={(event) => {
                  onChange({
                    dateStartMonth: { year: event.target.value, month: model.startMonth },
                    dateMode: 'interval',
                  });
                }}
              />
              <Select
                value={model.startMonth}
                onValueChange={(next) => {
                  onChange({
                    dateStartMonth: { year: model.startYear, month: next },
                    dateMode: 'interval',
                  });
                }}
              >
                <SelectTrigger className="h-7 w-32" aria-label="Start month">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {MONTHS.map((month, index) => (
                    <SelectItem key={month} value={String(index + 1)}>
                      {month}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </>
          ) : null}
          {advanced && !model.startsOnMonth ? (
            <Input
              aria-label="Start date"
              type="date"
              placeholder="YYYY-MM-DD"
              value={model.startDay}
              className="h-7 w-36"
              onChange={(event) => {
                onChange({
                  dateStartDay: { day: event.target.value, time: model.startTime },
                  dateMode: 'interval',
                });
              }}
            />
          ) : null}
          {advanced && model.startsAtTime ? (
            <Input
              aria-label="Start time"
              type="time"
              value={model.startTime}
              className="h-7 w-32"
              onChange={(event) => {
                onChange({
                  dateStartDay: { day: model.startDay, time: event.target.value },
                  dateMode: 'interval',
                });
              }}
            />
          ) : null}
          {/* The length and its unit stay together where the row wraps:
              beside a second column a row is half as wide. Both are a
              suggestion until either is changed; from then on both stay as
              they are for this column. */}
          <span className="flex items-center gap-2">
            {advanced ? 'of' : null}
            <Input
              aria-label="Range length"
              type="number"
              min={1}
              step={1}
              value={dateSize}
              className="h-7 w-20"
              onChange={(event) => {
                onChange({ dateLength: { size: event.target.value, unit }, dateMode: 'interval' });
              }}
            />
            <Select
              value={unit}
              onValueChange={(next) => {
                onChange({
                  dateLength: {
                    size: dateSize,
                    unit: dateUnits.find((option) => option.value === next)?.value ?? 'years',
                  },
                  dateMode: 'interval',
                });
              }}
            >
              <SelectTrigger className="h-7 w-28" aria-label="Range length unit">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {dateUnits.map((option) => (
                  <SelectItem key={option.value} value={option.value}>
                    {Number(dateSize) === 1 ? option.one : option.many}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </span>
        </div>
        <label className="flex flex-wrap items-center gap-2 text-body">
          <input
            type="radio"
            name={`split-date-${column}`}
            checked={draft.dateMode === 'bins'}
            onChange={() => {
              onChange({ dateMode: 'bins' });
            }}
          />
          Split the full range into
          <Input
            aria-label="Number of time ranges"
            type="number"
            min={1}
            max={MAX_GROUPS}
            step={1}
            value={draft.dateBinCount}
            className="h-7 w-20"
            onChange={(event) => {
              onChange({ dateBinCount: event.target.value, dateMode: 'bins' });
            }}
          />
          equal time ranges
        </label>
        {model.firstMoment !== null && model.lastMoment !== null ? (
          <p role="note" className="text-label-secondary text-description">
            The dates run from {formatMoment(model.firstMoment)} to {formatMoment(model.lastMoment)}
            .{' '}
            {draft.dateMode === 'interval'
              ? advanced
                ? 'Dates before the start form one group.'
                : startLabel
                  ? `The ranges start at ${startLabel}.`
                  : ''
              : binCut === 'minutes'
                ? 'The ranges are cut to the minute.'
                : 'The ranges are cut in whole days.'}
          </p>
        ) : null}
      </div>
    );
  }

  if (kind === 'elapsed') {
    return (
      <label className="flex flex-wrap items-center gap-2 text-body">
        One Data Block per
        <Input
          aria-label="Minutes per Data Block"
          type="number"
          min={0}
          step="any"
          value={model.stepMinutes}
          className="h-7 w-20"
          onChange={(event) => {
            onChange({ stepMinutes: event.target.value });
          }}
        />
        minutes of elapsed time, from 0:00
      </label>
    );
  }

  if (kind === 'number') {
    return (
      <div className="space-y-2">
        <label className="flex flex-wrap items-center gap-2 text-body">
          <input
            type="radio"
            name={`split-number-${column}`}
            checked={draft.numberMode === 'interval'}
            onChange={() => {
              onChange({ numberMode: 'interval' });
            }}
          />
          {advanced ? (
            <>
              Ranges starting at
              <Input
                aria-label="Start value"
                type="number"
                step="any"
                value={model.start}
                className="h-7 w-24"
                onChange={(event) => {
                  onChange({ start: event.target.value, numberMode: 'interval' });
                }}
              />
              of size
            </>
          ) : (
            'Ranges of size'
          )}
          {/* A suggestion until it is changed, like a date range's length. */}
          <Input
            aria-label="Range size"
            type="number"
            min={0}
            step="any"
            value={model.size}
            className="h-7 w-24"
            onChange={(event) => {
              onChange({ size: event.target.value, numberMode: 'interval' });
            }}
          />
        </label>
        <label className="flex flex-wrap items-center gap-2 text-body">
          <input
            type="radio"
            name={`split-number-${column}`}
            checked={draft.numberMode === 'bins'}
            onChange={() => {
              onChange({ numberMode: 'bins' });
            }}
          />
          Split the full range into
          <Input
            aria-label="Number of ranges"
            type="number"
            min={1}
            max={MAX_GROUPS}
            value={draft.binCount}
            className="h-7 w-20"
            onChange={(event) => {
              onChange({ binCount: event.target.value, numberMode: 'bins' });
            }}
          />
          equal ranges
        </label>
        {model.rangeKnown ? (
          <p role="note" className="text-label-secondary text-description">
            The values run from {formatNumber(model.low)} to {formatNumber(model.high)}.
            {draft.numberMode === 'interval' && !advanced && model.start.trim()
              ? ` The ranges start at ${formatNumber(Number(model.start))}.`
              : ''}
          </p>
        ) : null}
      </div>
    );
  }

  return null;
}

/** What a combined group is made of, in the singular: "value" or "range". */
const partNoun = (group: Group): string => (group.joined === 'ranges' ? 'range' : 'value');

/**
 * Combining and naming a column's groups (issue 545): the state of a drag and
 * of a name being typed, and what a group can be combined with. One group
 * dragged onto another makes one group of the two; a group's menu does the
 * same from the keyboard. Values combine with any other value, and a range of
 * dates, numbers or elapsed time only with the range next to it. The group of
 * empty cells is not combined. Any group can be given a name.
 * Used by: GroupRows (the list of groups) and ValueChips (a column's values
 * beside a second column).
 */
function useCombining({
  groups,
  combines = true,
  merges,
  names,
  scope,
  onChange,
  onNames,
}: {
  /** The column's own groups, combined ones included. */
  groups: readonly Group[];
  /** False where groups are only named: combinations of two columns' groups. */
  combines?: boolean;
  merges: readonly ValueMerge[];
  /** The names typed for groups that are not combined. */
  names: readonly GroupName[];
  /** What new combinations and names hold for (`mergeScope`). */
  scope: string;
  onChange: (merges: ValueMerge[]) => void;
  onNames: (names: GroupName[]) => void;
}) {
  // The group being dragged and the group it is over.
  const [dragged, setDragged] = useState<string | null>(null);
  const [over, setOver] = useState<string | null>(null);
  // The group being renamed, and the name as typed so far.
  const [renaming, setRenaming] = useState<{ key: string; name: string } | null>(null);
  // The group whose Rename was chosen: its name is typed once its menu has
  // closed, so that the closing menu does not take the focus back.
  const renameAfterClose = useRef<{ key: string; name: string } | null>(null);

  const endDrag = () => {
    setDragged(null);
    setOver(null);
  };
  /** Names `group`; an empty name is the one it has from its values or its range. */
  const name = (group: Group, typed: string) => {
    if (group.members) onChange(renameValueGroup(merges, group.key, typed));
    else onNames(renameGroup(names, group.key, typed, scope));
  };
  return {
    groups,
    dragged,
    over,
    renaming,
    setRenaming,
    /** Rename was chosen in the group's menu: its name is typed when the menu has closed. */
    renameOnClose: (group: Group) => {
      renameAfterClose.current = { key: group.key, name: group.label };
    },
    /** Starts the renaming a closing menu asked for; false when it asked for none. */
    startAskedRename: (): boolean => {
      const asked = renameAfterClose.current;
      if (!asked) return false;
      renameAfterClose.current = null;
      setRenaming(asked);
      return true;
    },
    /** The groups `group` can be combined with. */
    targetsOf: (group: Group): Group[] =>
      combines ? groups.filter((other) => canCombineGroups(groups, group.key, other.key)) : [],
    combine: (source: string, target: string) => {
      onChange(combineValueGroups(merges, source, target, scope));
    },
    takeOut: (group: Group, member: string) => {
      onChange(removeValueFromGroup(merges, group.key, member));
    },
    split: (group: Group) => {
      onChange(splitValueGroup(merges, group.key));
    },
    /** Takes the typed name away: the group is named by its values or its range again. */
    revertName: (group: Group) => {
      name(group, '');
    },
    finishRenaming: (group: Group) => {
      if (!renaming) return;
      // The name it has without a typed one is no name of its own.
      const unnamed = group.named ? (group.own ?? '') : group.label;
      name(group, renaming.name.trim() === unnamed ? '' : renaming.name);
      setRenaming(null);
    },
    /** The drag-and-drop handlers of one group's chip or row. */
    dragProps: (group: Group) => ({
      // Not while its name is typed: a drag would start from the text.
      draggable: renaming?.key !== group.key,
      onDragStart: (event: DragEvent<HTMLElement>) => {
        event.dataTransfer.setData('text/plain', group.label);
        event.dataTransfer.effectAllowed = 'move';
        setDragged(group.key);
      },
      onDragEnd: endDrag,
      onDragOver: (event: DragEvent<HTMLElement>) => {
        // Only a group it can be combined with can be dropped here.
        if (dragged === null || !canCombineGroups(groups, dragged, group.key)) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = 'move';
        if (over !== group.key) setOver(group.key);
      },
      onDragLeave: (event: DragEvent<HTMLElement>) => {
        // Moving onto one of its own parts is not leaving it.
        if (
          event.relatedTarget instanceof Node &&
          event.currentTarget.contains(event.relatedTarget)
        )
          return;
        if (over === group.key) setOver(null);
      },
      onDrop: (event: DragEvent<HTMLElement>) => {
        if (dragged === null || !canCombineGroups(groups, dragged, group.key)) return;
        event.preventDefault();
        onChange(combineValueGroups(merges, dragged, group.key, scope));
        endDrag();
      },
    }),
  };
}

type Combining = ReturnType<typeof useCombining>;

/** The members of a combined group that can be taken out: any value, or a range at either end. */
const removableMembers = (group: Group): { key: string; label: string }[] => {
  const members = group.members ?? [];
  if (group.joined !== 'ranges' || members.length <= 2) return members;
  const first = members[0];
  const last = members.at(-1);
  return first && last ? [first, last] : members;
};

/**
 * The menu of one group: what it can be combined with, for a combined group
 * taking one part out, then a name of its own and, under one, the way back
 * to the name it had; a combined group is also split back here.
 */
function GroupMenu({ group, combining }: { group: Group; combining: Combining }) {
  const targets = combining.targetsOf(group);
  const noun = partNoun(group);
  const [open, setOpen] = useState(false);
  // Safari sends no "pointer down" for the first press after a drag (WebKit
  // bug 202287), and the menu opens on that event: after one group is dragged
  // onto another, the first click on a menu would do nothing. A click that
  // came without a "pointer down" opens the menu itself.
  const pressed = useRef(false);
  const hint = group.members
    ? `Combine, take a ${noun} out, rename or split`
    : targets.length > 0
      ? 'Combine with another, or rename'
      : 'Rename';
  return (
    <DropdownMenu open={open} onOpenChange={setOpen}>
      <HintTooltip text={hint}>
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            aria-label={`Options for ${group.label}`}
            className="shrink-0 rounded-full p-0.5 text-description hover:bg-list-hover hover:text-foreground focus-visible:outline-hidden focus-visible:ring-1 focus-visible:ring-focus"
            onPointerDown={() => {
              pressed.current = true;
            }}
            onClick={() => {
              if (!pressed.current) setOpen(true);
              pressed.current = false;
            }}
          >
            <ChevronDown aria-hidden="true" className="size-3.5" />
          </button>
        </DropdownMenuTrigger>
      </HintTooltip>
      <DropdownMenuContent
        align="start"
        // As tall as the window has room for, which the menu itself sees to:
        // a fixed height cut the last line of a combined group's menu in half.
        className="max-w-96"
        onCloseAutoFocus={(event) => {
          // The name's box takes the focus, not the menu's button.
          if (combining.startAskedRename()) event.preventDefault();
        }}
      >
        {targets.length > 0 ? <DropdownMenuLabel>Combine with…</DropdownMenuLabel> : null}
        {targets.map((other) => (
          <DropdownMenuItem
            key={other.key}
            onSelect={() => {
              combining.combine(group.key, other.key);
            }}
          >
            <span className="truncate">{other.label}</span>
          </DropdownMenuItem>
        ))}
        {group.members ? (
          <>
            {targets.length > 0 ? <DropdownMenuSeparator /> : null}
            <DropdownMenuLabel>Take out…</DropdownMenuLabel>
            {removableMembers(group).map((member) => (
              <DropdownMenuItem
                key={member.key}
                onSelect={() => {
                  combining.takeOut(group, member.key);
                }}
              >
                <span className="truncate">{member.label}</span>
              </DropdownMenuItem>
            ))}
          </>
        ) : null}
        {targets.length > 0 || group.members ? <DropdownMenuSeparator /> : null}
        <DropdownMenuItem
          onSelect={() => {
            combining.renameOnClose(group);
          }}
        >
          Rename
        </DropdownMenuItem>
        {group.named ? (
          <DropdownMenuItem
            onSelect={() => {
              combining.revertName(group);
            }}
          >
            Revert to original name
          </DropdownMenuItem>
        ) : null}
        {group.members ? (
          <DropdownMenuItem
            onSelect={() => {
              combining.split(group);
            }}
          >
            Split back into its {noun}s
          </DropdownMenuItem>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/**
 * What one group shows where it can be combined and named: its name and its
 * menu and, around them, what it is made of.
 *
 * A combined group leads with a combine icon and says how many values or
 * ranges it holds; combined values then have a small chip each, with an ×
 * that takes that value out, on as many rows as they need. Under a typed
 * name, a group that is one value or one range (a longer range too) has a
 * chip that says which, after the menu.
 *
 * No name or chip has a width of its own: each has the room its line or box
 * has, and is cut short, with the whole of it in its tooltip, only past that.
 *
 * A double click on the name, or Rename in the menu, makes the name a text
 * box that starts with the name it has, selected: typing replaces it, and the
 * group's own name left there, or nothing, is no typed name.
 */
function GroupParts({ group, combining }: { group: Group; combining: Combining }) {
  const members = group.members ?? [];
  const noun = partNoun(group);
  const isRenaming = combining.renaming?.key === group.key;
  return (
    <>
      <span className="inline-flex max-w-full min-w-0 items-center gap-1">
        {group.members ? (
          <Combine aria-hidden="true" className="size-3.5 shrink-0 text-description" />
        ) : null}
        {isRenaming ? (
          <Input
            aria-label={group.members ? 'Name of the combined group' : 'Name of the group'}
            autoFocus
            value={combining.renaming?.name ?? ''}
            placeholder="Name of the group"
            className="h-6 w-56"
            onFocus={(event) => {
              event.target.select();
            }}
            onChange={(event) => {
              combining.setRenaming({ key: group.key, name: event.target.value });
            }}
            onBlur={() => {
              combining.finishRenaming(group);
            }}
            onKeyDown={(event) => {
              if (event.key === 'Enter') combining.finishRenaming(group);
              if (event.key === 'Escape') combining.setRenaming(null);
            }}
          />
        ) : (
          <span
            data-testid="group-name"
            // Bold says the name was typed, not made from the data.
            // As wide as the line has room for; cut short only past that.
            className={cn('min-w-0 truncate', group.named && 'font-semibold')}
            title={group.label}
            // The mouse's way to rename; the menu's Rename is the keyboard's.
            onDoubleClick={() => {
              combining.setRenaming({ key: group.key, name: group.label });
            }}
          >
            {group.label}
          </span>
        )}
        {group.members && !isRenaming ? (
          <span
            className="shrink-0 text-description text-label-secondary"
            title={members.map((member) => member.label).join(', ')}
          >
            {String(members.length)} {noun}s
          </span>
        ) : null}
        <GroupMenu group={group} combining={combining} />
      </span>
      {group.joined === 'values'
        ? members.map((member) => (
            <span
              key={member.key}
              data-testid="value-chip-member"
              className="inline-flex max-w-full items-center gap-0.5 rounded-full border border-surface-border bg-editor py-px pr-0.5 pl-2"
            >
              <span className="truncate" title={member.label}>
                {member.label}
              </span>
              <HintTooltip text="Take this value out of the group">
                <button
                  type="button"
                  aria-label={`Take ${member.label} out of the group`}
                  className="shrink-0 rounded-full p-0.5 text-description hover:bg-list-hover hover:text-foreground focus-visible:outline-hidden focus-visible:ring-1 focus-visible:ring-focus"
                  onClick={() => {
                    combining.takeOut(group, member.key);
                  }}
                >
                  <X aria-hidden="true" className="size-3" />
                </button>
              </HintTooltip>
            </span>
          ))
        : null}
      {group.own !== undefined ? (
        <span
          data-testid="group-own"
          // It has the room the typed name leaves on the line, and gives way
          // first when the two do not fit: the name is cut after it.
          className="inline-flex min-w-24 max-w-full shrink-999 items-center rounded-full border border-surface-border bg-editor px-2 py-px"
        >
          <span className="truncate" title={group.own}>
            {group.own}
          </span>
        </span>
      ) : null}
    </>
  );
}

/**
 * The values of a text, category or true/false column as chips, where the
 * list of groups cannot be used to combine them: beside a second column, the
 * list shows combinations of the two columns' groups (issue 544). One chip
 * dragged onto another makes one group of the two, shown as a box that holds
 * a chip for each of its values; a value under a typed name is a box too,
 * with the value in it.
 * Rendered by: SplitByGroupSubTab, under each column's picker when there are two.
 */
function ValueChips({
  column,
  groups,
  merges,
  names,
  onChange,
  onNames,
}: {
  column: string;
  /** The column's own groups, combined values included. */
  groups: readonly Group[];
  merges: readonly ValueMerge[];
  names: readonly GroupName[];
  onChange: (merges: ValueMerge[]) => void;
  onNames: (names: GroupName[]) => void;
}) {
  const combining = useCombining({ groups, merges, names, scope: 'values', onChange, onNames });
  const chips = groups.filter((group) => group.key !== EMPTY_GROUP_KEY);
  const anyCombined = chips.some((chip) => chip.members);
  // One value alone has nothing to be combined with.
  if (chips.length < 2 && !anyCombined) return null;

  return (
    <div role="group" aria-label={`Values of ${column}`} className="space-y-1">
      <div className="flex flex-wrap items-start gap-1.5">
        {chips.map((chip) => {
          // A box for what holds chips of its own: combined values, or a
          // value under a typed name.
          const box = Boolean(chip.members) || chip.own !== undefined;
          return (
            <div
              key={chip.key}
              data-testid="value-chip"
              // A box is announced by its name, with its values inside.
              role={box ? 'group' : undefined}
              aria-label={box ? chip.label : undefined}
              {...combining.dragProps(chip)}
              className={cn(
                'inline-flex max-w-full cursor-grab items-center border text-body',
                box
                  ? 'gap-1 rounded-lg px-2 py-1'
                  : 'gap-0.5 rounded-full border-surface-border bg-editor py-0.5 pr-1 pl-2.5',
                chip.members && 'flex-wrap',
                box && (chip.members ? 'border-info bg-info-background' : 'border-surface-border'),
                combining.dragged === chip.key && 'opacity-60',
                combining.over === chip.key && 'border-focus ring-1 ring-focus',
              )}
            >
              <GroupParts group={chip} combining={combining} />
            </div>
          );
        })}
      </div>
      <p role="note" className="text-label-secondary text-description">
        To make one group of several values, drag one onto another, or use the menu beside a value.
        {anyCombined ? ' The × beside a value in a group takes that value out.' : null}
        {' Double-click a name to change it.'}
      </p>
    </div>
  );
}

/**
 * The list of groups (issue 149): a tick box, the group and its number of
 * rows on each line. With `edit`, the lines are also where groups are
 * combined and named (issue 545): a line dragged onto another makes one group
 * of the two, a double click on a name changes it, and each line has the menu
 * that does both from the keyboard. A combined or named group's line shows
 * what it is made of. Beside a second column the lines are combinations of
 * two columns' groups: `edit` has no `onChange`, and they are named but not
 * dragged, since values are combined above the list, one column at a time.
 * Without `edit` the lines are only ticked.
 * Rendered by: SplitByGroupSubTab.
 */
function GroupRows({
  groups,
  unticked,
  onTick,
  edit,
}: {
  groups: readonly Group[];
  unticked: ReadonlySet<string>;
  onTick: (key: string, ticked: boolean) => void;
  edit: {
    names: readonly GroupName[];
    scope: string;
    onNames: (names: GroupName[]) => void;
    /** The column's combinations; none where the lines are only named. */
    merges?: readonly ValueMerge[];
    /** Absent where the lines are only named. */
    onChange?: (merges: ValueMerge[]) => void;
  } | null;
}) {
  const combines = edit?.onChange !== undefined;
  const combining = useCombining({
    groups,
    combines,
    merges: edit?.merges ?? [],
    names: edit?.names ?? [],
    scope: edit?.scope ?? 'values',
    onChange: (merges) => edit?.onChange?.(merges),
    onNames: (names) => edit?.onNames(names),
  });
  // Something to combine: two groups besides the group of empty cells.
  const combinable =
    edit !== null &&
    combines &&
    (groups.filter((group) => group.key !== EMPTY_GROUP_KEY).length > 1 ||
      groups.some((group) => group.members));
  const ranges = combinable && edit.scope !== 'values';
  const anyCombinedValues = groups.some((group) => group.joined === 'values');

  return (
    <>
      <ul className="max-h-72 divide-y divide-surface-border overflow-y-auto rounded-md border border-surface-border">
        {groups.map((group) => {
          const movable = combinable && group.key !== EMPTY_GROUP_KEY;
          const tick = (
            <Checkbox
              // Where the name can be changed it is no label that ticks, so
              // the box is named here; elsewhere by the label around it.
              aria-label={edit ? group.label : undefined}
              checked={!unticked.has(group.key)}
              onCheckedChange={(checked) => {
                onTick(group.key, checked === true);
              }}
            />
          );
          return (
            <li
              key={group.key}
              data-group={group.label}
              {...(movable ? combining.dragProps(group) : {})}
              className={cn(
                'flex items-center gap-2 px-2 py-1 text-body',
                movable && 'cursor-grab',
                group.members && 'bg-info-background',
                combining.dragged === group.key && 'opacity-60',
                combining.over === group.key && 'bg-list-hover ring-1 ring-focus ring-inset',
              )}
            >
              {movable ? (
                <GripVertical
                  aria-hidden="true"
                  className="-mx-1 size-3.5 shrink-0 text-description"
                />
              ) : combinable ? (
                // The group of empty cells is not dragged: its tick box stays in line.
                <span aria-hidden="true" className="-mx-1 size-3.5 shrink-0" />
              ) : null}
              {edit ? (
                <>
                  {tick}
                  <div
                    className={cn(
                      'flex min-w-0 flex-1 items-center gap-1',
                      // Combined values take as many rows as they need; a
                      // name and the chip that says what it is share one.
                      group.joined === 'values' && 'flex-wrap',
                    )}
                  >
                    <GroupParts group={group} combining={combining} />
                  </div>
                </>
              ) : (
                <label className="flex min-w-0 items-center gap-2">
                  {tick}
                  <span className="min-w-0 truncate" title={group.label}>
                    {group.label}
                  </span>
                </label>
              )}
              <span
                data-testid="group-rows"
                className="ml-auto shrink-0 text-label-secondary text-description"
              >
                {group.rows.toLocaleString()} row{group.rows === 1 ? '' : 's'}
              </span>
            </li>
          );
        })}
      </ul>
      {edit ? (
        <p data-testid="combine-hint" className="text-label-secondary text-description">
          {combinable
            ? ranges
              ? 'To make one longer range, drag a range onto the one next to it, or use the menu beside a range. '
              : 'To make one group of several values, drag one onto another, or use the menu beside a value. '
            : null}
          {anyCombinedValues ? 'The × beside a value in a group takes that value out. ' : null}
          Double-click a name to change it.
        </p>
      ) : null}
    </>
  );
}

/**
 * Data Builder tool (issue 149): one Filter-derived Data Block per ticked
 * value, date period, or number range of a column.
 *
 * Basic and Advanced (issue 543): Basic asks for the column and a length or
 * size, which the tool suggests from the data; Advanced adds where the ranges
 * start, and a second column (issue 544), whose groups are combined with the
 * first's: one Data Block per combination that has rows. The mode is kept on
 * this device. Basic never uses a setting it hides: what was set under
 * Advanced comes back when it is turned on again.
 *
 * Groups combined into one (issue 545), in both modes: the list of groups is
 * where one group is dragged onto another, values with any value and a range
 * with the range next to it. Beside a second column the list holds
 * combinations of the two columns' groups, so values are combined in chips
 * under their column and ranges are not combined; a combination can still be
 * given a name of its own in the list, which its Data Block takes.
 */
export function SplitByGroupSubTab({
  input,
  workspaceId,
  renderNodeInputsPanel,
  onAlert,
}: {
  input: BuilderInput | null;
  workspaceId: string | null;
  renderNodeInputsPanel?: () => ReactNode;
  /** A toast; pass the error to show its reason and Details (issue 205). */
  onAlert: (message: string, cause?: unknown) => void;
}) {
  const { createDerivedNode } = useWorkspaceActions();
  const [advanced, setAdvanced] = useState(() => readToolModeDeviceDefault(GROUP_TOOL_MODE));
  const [draft, setDraft] = useState<ColumnDraft>(newDraft);
  // The second column, Advanced only: null until "Add another column", and
  // with no column yet until one is chosen.
  const [secondDraft, setSecondDraft] = useState<ColumnDraft | null>(null);
  // Unticked groups; everything else is ticked.
  const [unticked, setUnticked] = useState<Set<string>>(new Set());
  // Names typed for combinations of the two columns' groups, each for the
  // columns and the split it was typed under (`pairNameScope`).
  const [pairNames, setPairNames] = useState<GroupName[]>([]);
  const [name, setName] = useState('');

  const resetTicks = () => {
    setUnticked(new Set());
  };
  const toolMode: ToolMode = {
    advanced,
    viewId: GROUP_TOOL_MODE,
    setAdvanced: (next) => {
      setAdvanced(next);
      writeToolModeDeviceDefault(GROUP_TOOL_MODE, next);
      // The groups can change with the mode: a typed start and a second
      // column apply only in Advanced.
      resetTicks();
    },
  };

  // Text and category columns are offered only with few enough values to
  // make a Data Block each; the rule Trends uses for its group columns.
  const valueCounts = useQuery(
    distinctValueColumnsQuery(workspaceId ?? '', input?.id ?? '', MAX_GROUPS),
  );
  // While the values are being counted, text columns wait rather than show
  // unchecked; if the count fails, every column is offered so the tool works.
  // Each column carries the Data Editor's symbol for its type, which tells
  // number and time columns (grouped into ranges or periods) from the rest.
  const columnOptions = groupColumnOptions(
    input?.columns ?? [],
    valueCounts.data ?? (valueCounts.isError ? undefined : {}),
  ).map((option) =>
    columnOption(
      option.value,
      input?.columns.find((item) => item.name === option.value)?.field,
      option.label,
    ),
  );
  const noGroupColumn = input !== null && valueCounts.isSuccess && columnOptions.length === 0;

  // Basic splits by the first column alone, whatever a hidden second row holds.
  const shownSecond = advanced ? secondDraft : null;
  const firstRange = useColumnRange(workspaceId, input, draft.column);
  const secondRange = useColumnRange(workspaceId, input, shownSecond?.column ?? '');
  // How many groups a column gives before they are counted: its number of
  // values, less those combined into one group, or the ranges it spans.
  const groupsOf = (model: GroupColumn): number | null => {
    if (!groupsByValues(model.kind)) return model.most;
    const values = valueCounts.data?.[model.column];
    if (values === undefined) return null;
    const combined = model.merges.reduce((sum, merge) => sum + merge.keys.length - 1, 0);
    return Math.max(1, values - combined);
  };
  const nodeId = input?.id ?? null;
  const countSql = (spec: GroupColumnSpec | null): string | null =>
    input && spec ? groupCountSql(input.id, spec.column, spec.grouping, spec.isCategory) : null;

  // With two columns, a suggested length aims for at most 50 groups together:
  // it follows the other column's number of groups. A column whose split is
  // settled (its values, a typed length, equal ranges) leads; of two
  // suggestions, the first column's stands and the second's follows it.
  const firstAlone = columnModel(firstRange, draft, advanced, SUGGESTED_GROUPS);
  const secondAlone = shownSecond
    ? columnModel(secondRange, shownSecond, advanced, SUGGESTED_GROUPS)
    : null;
  const follower = !secondAlone?.column
    ? null
    : secondAlone.suggesting
      ? 'second'
      : firstAlone.suggesting
        ? 'first'
        : null;
  // Each column's own groups are counted: the list when there is one column;
  // with two, the order of the combinations and what the message for too many
  // counts. The leading column's come first, since the other column's
  // suggestion follows how many there are: the group of empty cells counts,
  // and combined values count once.
  const lead = follower === 'first' && secondAlone ? secondAlone : firstAlone;
  const twoColumns = Boolean(shownSecond?.column);
  const leadSpec = columnSpec(lead, twoColumns);
  const leadCounts = useBuilderSql(workspaceId, nodeId, countSql(leadSpec));
  const leadGroups =
    leadSpec && leadCounts.data ? columnGroups(leadSpec, leadCounts.data.rows) : [];
  const limit = suggestionLimit(leadCounts.data ? leadGroups.length : groupsOf(lead));
  const other =
    follower === 'first'
      ? columnModel(firstRange, draft, advanced, limit)
      : follower === 'second' && shownSecond
        ? columnModel(secondRange, shownSecond, advanced, limit)
        : secondAlone;
  const otherSpec = other ? columnSpec(other, twoColumns) : null;
  const otherCounts = useBuilderSql(workspaceId, nodeId, countSql(otherSpec));
  const otherGroups =
    otherSpec && otherCounts.data ? columnGroups(otherSpec, otherCounts.data.rows) : [];

  const firstLeads = follower !== 'first';
  const first = firstLeads ? firstAlone : (other ?? firstAlone);
  const second = firstLeads ? other : secondAlone;
  const { column } = first;
  const firstSpec = firstLeads ? leadSpec : otherSpec;
  const secondSpec = firstLeads ? otherSpec : leadSpec;
  const firstCounts = firstLeads ? leadCounts : otherCounts;
  const secondCounts = firstLeads ? otherCounts : leadCounts;
  const firstGroups = firstLeads ? leadGroups : otherGroups;
  const secondGroups = firstLeads ? otherGroups : leadGroups;
  const combined = Boolean(second?.column);
  // The second column's row is there, with or without a column chosen.
  const secondShown = Boolean(advanced && column && second && shownSecond);
  const firstGrouping = first.grouping;

  // The combinations that have rows, counted in one query.
  const pairCounts = useBuilderSql(
    workspaceId,
    nodeId,
    input && combined && firstSpec && secondSpec
      ? groupPairCountSql(input.id, firstSpec, secondSpec)
      : null,
  );
  const pairScope =
    combined && firstSpec && secondSpec ? pairNameScope(firstSpec, secondSpec) : null;
  const pairNamesHere = pairNames.filter((item) => item.scope === pairScope);
  const groups = !combined
    ? firstGroups
    : firstSpec && secondSpec && pairCounts.data && firstCounts.data && secondCounts.data
      ? nameGroups(
          toPairGroups(firstSpec, secondSpec, pairCounts.data.rows, firstGroups, secondGroups),
          pairNamesHere,
        )
      : [];
  const countError = firstCounts.error ?? secondCounts.error ?? pairCounts.error;
  const tooMany = groups.length > MAX_GROUPS;
  const countedParts = [
    { model: first, groups: firstGroups },
    ...(combined && second ? [{ model: second, groups: secondGroups }] : []),
  ].map((part) => ({
    column: part.model.column,
    count: part.groups.length,
    byValues: part.model.grouping?.kind === 'values',
  }));
  // Equal ranges with no rows are not listed, so fewer groups can show than
  // the number asked for: each column says how many of its ranges are empty.
  const emptyRanges = [
    { model: first, groups: firstGroups, counted: firstCounts.data !== undefined },
    ...(combined && second
      ? [{ model: second, groups: secondGroups, counted: secondCounts.data !== undefined }]
      : []),
  ].flatMap((part) => {
    const ranges = part.model.grouping ? equalRangeCount(part.model.grouping) : null;
    if (ranges === null || !part.counted) return [];
    // Ranges combined into one count as the ranges they are made of.
    const listed = part.groups
      .filter((group) => group.key !== EMPTY_GROUP_KEY)
      .reduce((sum, group) => sum + (group.members?.length ?? 1), 0);
    return ranges > listed ? [{ column: part.model.column, ranges, empty: ranges - listed }] : [];
  });
  // The second picker offers every column but the first's.
  const secondColumnOptions = columnOptions.filter((option) => option.value !== column);
  const ticked = tooMany ? [] : groups.filter((group) => !unticked.has(group.key));
  const prefix = name.trim() || (input?.name ?? 'data');
  const firstBody =
    input && ticked[0]
      ? {
          kind: 'filter' as const,
          source_node_id: input.id,
          conditions: ticked[0].conditions,
          logic: 'and' as const,
        }
      : null;

  return (
    <ToolModeContext value={toolMode}>
      <BuilderToolCard
        title="Groups in a Data Block"
        subtitle="One Data Block per value, date period, or number range of a column."
        icon={<Split className="h-5 w-5 rotate-90" />}
        helpKey="preprocessing.split-group.tab"
        helpLabel="Group overview"
        tooltip="Make one Data Block per value, date period, or number range of a column."
        headerAction={<AdvancedSwitch />}
        renderNodeInputsPanel={renderNodeInputsPanel}
        workspaceId={workspaceId}
        sourceNodeId={input?.id ?? null}
        operation="split-group"
        previewBody={firstBody}
        incompleteMessage={
          !column
            ? 'Choose the column to split by.'
            : tooMany
              ? `More than ${String(MAX_GROUPS)} groups, so there is nothing to preview. The message above says how to get fewer.`
              : 'Tick at least one group.'
        }
        nameLabel="New Data Block names"
        nameHint={`Each Data Block is named after this and its group, for example ${groupBlockName(prefix, ticked[0]?.label ?? 'group')}.`}
        name={name}
        namePlaceholder={input?.name ?? ''}
        onNameChange={setName}
        createLabel={
          ticked.length <= 1 ? 'Add to Project' : `Add ${String(ticked.length)} to Project`
        }
        canCreate={ticked.length > 0}
        onCreate={async () => {
          if (!input) throw new Error('Select a Data Block first.');
          for (const group of ticked) {
            await createDerivedNode({
              kind: 'filter',
              source_node_id: input.id,
              conditions: group.conditions,
              logic: 'and',
              name: groupBlockName(prefix, group.label),
            });
          }
          return `Added ${String(ticked.length)} Data Block${ticked.length === 1 ? '' : 's'} to the Project.`;
        }}
        previewTitle={ticked[0] ? `Preview: ${groupBlockName(prefix, ticked[0].label)}` : 'Preview'}
        previewDescription="The first ticked group. Each ticked group becomes its own new Data Block."
        onAlert={onAlert}
      >
        {/* The two columns side by side where the tool is wide enough for
            both, as the two Data Blocks of an analysis tool are; one above
            the other where it is not. The tool's own width decides, since
            the panels beside it take room from the window. */}
        <div className="@container/group-columns">
          <div
            data-testid="group-columns"
            className={cn('grid gap-x-6 gap-y-4', secondShown && '@4xl/group-columns:grid-cols-2')}
          >
            <div className={cn('min-w-0', secondShown ? 'space-y-2' : 'space-y-4')}>
              <div className="space-y-1">
                <div
                  role="group"
                  aria-label="Split by"
                  className="flex flex-wrap items-center gap-2"
                >
                  <span className="text-body font-medium">Split by</span>
                  <HelpIcon
                    targetKey="preprocessing.split-group.tab"
                    label="About the columns listed under Split by"
                    tooltip={SPLIT_BY_HELP}
                    className="size-5 shrink-0 text-description"
                  />
                  <SearchableSelect
                    options={columnOptions}
                    value={column}
                    onChange={(next) => {
                      setDraft(draftForColumn(draft, next));
                      // A column is split by once: the second row gives it up.
                      if (secondDraft?.column === next) {
                        setSecondDraft(draftForColumn(secondDraft, ''));
                      }
                      // Names typed for combinations belong to the columns combined.
                      setPairNames([]);
                      resetTicks();
                    }}
                    placeholder="Choose a column"
                    emptyMessage={valueCounts.isPending && input ? 'Counting values…' : undefined}
                    ariaLabel="Split by column"
                    // The picker takes the rest of the row, so long column names and
                    // their numbers of values are not cut short; its list is as wide
                    // as it is.
                    triggerClassName="min-w-64 max-w-xl flex-1"
                    disabled={noGroupColumn}
                  />
                  {/* On the right of the row: the column it adds is shown on the
    right. There is one more column at most, so "another". */}
                  {advanced && column && !shownSecond ? (
                    <button
                      type="button"
                      className="flex shrink-0 items-center gap-1 text-body text-link underline-offset-2 hover:underline"
                      onClick={() => {
                        setSecondDraft(newDraft());
                      }}
                    >
                      <Plus aria-hidden="true" className="size-3.5" />
                      Add another column
                    </button>
                  ) : null}
                </div>
                {noGroupColumn ? (
                  <p role="note" className="text-label-secondary text-description">
                    {NO_GROUP_COLUMN_REASON}
                  </p>
                ) : null}
              </div>

              <GroupColumnControls
                model={first}
                draft={draft}
                advanced={advanced}
                onChange={(patch) => {
                  setDraft({ ...draft, ...patch });
                  resetTicks();
                }}
              />
              {combined && first.grouping?.kind === 'values' ? (
                <ValueChips
                  column={column}
                  groups={firstGroups}
                  merges={first.merges}
                  names={first.names}
                  onChange={(merges) => {
                    setDraft({ ...draft, merges });
                    setPairNames(pairNamesKept(pairNames, 'first', merges));
                  }}
                  onNames={(names) => {
                    setDraft({ ...draft, names });
                  }}
                />
              ) : null}
            </div>

            {advanced && column && second && shownSecond ? (
              <div
                role="group"
                aria-label="and by"
                className="min-w-0 space-y-2 @4xl/group-columns:border-surface-border @4xl/group-columns:border-l @4xl/group-columns:pl-6"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-body font-medium">and by</span>
                  <SearchableSelect
                    options={secondColumnOptions}
                    value={second.column}
                    onChange={(next) => {
                      setSecondDraft(draftForColumn(shownSecond, next));
                      setPairNames([]);
                      resetTicks();
                    }}
                    placeholder="Choose a second column"
                    ariaLabel="and by column"
                    triggerClassName="min-w-64 max-w-xl flex-1"
                  />
                  <HintTooltip text="Remove the second column">
                    <button
                      type="button"
                      aria-label="Remove the second column"
                      className="rounded-sm p-1 text-description hover:bg-list-hover hover:text-foreground focus-visible:outline-hidden focus-visible:ring-1 focus-visible:ring-focus"
                      onClick={() => {
                        setSecondDraft(null);
                        setPairNames([]);
                        resetTicks();
                      }}
                    >
                      <X aria-hidden="true" className="size-4" />
                    </button>
                  </HintTooltip>
                </div>
                <GroupColumnControls
                  model={second}
                  draft={shownSecond}
                  advanced={advanced}
                  onChange={(patch) => {
                    setSecondDraft({ ...shownSecond, ...patch });
                    resetTicks();
                  }}
                />
                {second.grouping?.kind === 'values' ? (
                  <ValueChips
                    column={second.column}
                    groups={secondGroups}
                    merges={second.merges}
                    names={second.names}
                    onChange={(merges) => {
                      setSecondDraft({ ...shownSecond, merges });
                      setPairNames(pairNamesKept(pairNames, 'second', merges));
                    }}
                    onNames={(names) => {
                      setSecondDraft({ ...shownSecond, names });
                    }}
                  />
                ) : null}
              </div>
            ) : null}
          </div>
        </div>
        {combined ? (
          <p role="note" className="text-label-secondary text-description">
            One Data Block per combination of the two that has rows.
          </p>
        ) : null}

        {column && groups.length > 0 && !tooMany ? (
          <div className="space-y-1">
            <div className="flex items-center justify-between gap-2">
              <Label>
                Groups ({ticked.length} of {groups.length} ticked)
              </Label>
              <div className="flex gap-2 text-label-secondary">
                <button type="button" className="underline" onClick={resetTicks}>
                  Select all
                </button>
                <button
                  type="button"
                  className="underline"
                  onClick={() => {
                    setUnticked(new Set(groups.map((group) => group.key)));
                  }}
                >
                  Select none
                </button>
              </div>
            </div>
            <GroupRows
              groups={groups}
              unticked={unticked}
              onTick={(key, isTicked) => {
                const next = new Set(unticked);
                if (isTicked) next.delete(key);
                else next.add(key);
                setUnticked(next);
              }}
              // One column's groups are combined and named in the list
              // itself. Beside a second column the list holds combinations of
              // the two, which are named there and not combined. What was
              // made under another grouping is kept for it.
              edit={
                combined
                  ? pairScope === null
                    ? null
                    : {
                        names: pairNamesHere,
                        scope: pairScope,
                        onNames: (names) => {
                          setPairNames([
                            ...pairNames.filter((item) => item.scope !== pairScope),
                            ...names,
                          ]);
                        },
                      }
                  : !firstGrouping
                    ? null
                    : {
                        merges: first.merges,
                        names: first.names,
                        scope: mergeScope(firstGrouping),
                        onChange: (merges) => {
                          setDraft({
                            ...draft,
                            merges: withMadeUnder(draft.merges, firstGrouping, merges),
                          });
                        },
                        onNames: (names) => {
                          setDraft({
                            ...draft,
                            names: withMadeUnder(draft.names, firstGrouping, names),
                          });
                        },
                      }
              }
            />
            {emptyRanges.map((part) => (
              <p key={part.column} role="note" className="text-label-secondary text-description">
                {part.empty === 1
                  ? `1 of the ${String(part.ranges)} ranges of ${part.column} has no rows, so it is not listed.`
                  : `${String(part.empty)} of the ${String(part.ranges)} ranges of ${part.column} have no rows, so they are not listed.`}
              </p>
            ))}
          </div>
        ) : null}
        {tooMany ? (
          <p className="text-body text-error">
            {tooManyGroupsMessage(groups.length, countedParts, advanced)}
          </p>
        ) : null}
        {(first.dateRangeError ?? second?.dateRangeError) ? (
          <p className="text-body text-error">
            Could not read the range of dates:{' '}
            {(first.dateRangeError ?? second?.dateRangeError)?.message}
          </p>
        ) : null}
        {countError ? (
          <p className="text-body text-error">Could not count the groups: {countError.message}</p>
        ) : null}
      </BuilderToolCard>
    </ToolModeContext>
  );
}
