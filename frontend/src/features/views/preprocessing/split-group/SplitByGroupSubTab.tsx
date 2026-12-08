import { type ReactNode, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ChevronDown, Combine, Plus, Split, X } from 'lucide-react';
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
  type ValueMerge,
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
  momentFromMicros,
  numberIntervalCount,
  parseMoment,
  rangeSql,
  removeValueFromGroup,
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
  /** Values of a text or true/false column combined into one group each (Advanced). */
  merges: ValueMerge[];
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
 * round start, and the typed one comes back with Advanced. The same goes for
 * combined values: in Basic every value is its own group. `limit` is the most
 * groups a suggested length may give.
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
    // Values combined into one group each (issue 545).
    merges: advanced && grouping?.kind === 'values' ? draft.merges : [],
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
const columnSpec = (model: GroupColumn): GroupColumnSpec | null =>
  model.column && model.grouping
    ? {
        column: model.column,
        grouping: model.grouping,
        isCategory: model.isCategory,
        merges: model.merges,
      }
    : null;

/** A column's own groups from its counted rows, with its combined values as one group each. */
const columnGroups = (spec: GroupColumnSpec, rows: readonly Record<string, unknown>[]): Group[] =>
  mergeGroups(spec.column, toGroups(spec.column, spec.grouping, rows), spec.merges ?? []);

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
          {advanced ? 'of' : null}
          {/* The length and unit are a suggestion until either is changed;
              from then on both stay as they are for this column. */}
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

/**
 * The values of a text or true/false column as chips (issue 545, Advanced):
 * one chip dragged onto another makes one group of the two, and a chip's menu
 * does the same from the keyboard. A combined group is a box that holds a
 * small chip for each of its values, on as many rows as they need, so that it
 * looks combined however long the values' names are. A value's × takes that
 * one value out; the box's menu also renames the group and splits it back
 * into its values. The group of empty cells has no chip: it is not combined.
 * Rendered by: SplitByGroupSubTab, under the column's picker.
 */
function ValueChips({
  column,
  groups,
  merges,
  onChange,
}: {
  column: string;
  /** The column's own groups, combined values included. */
  groups: readonly Group[];
  merges: readonly ValueMerge[];
  onChange: (merges: ValueMerge[]) => void;
}) {
  // The chip being dragged and the chip it is over.
  const [dragged, setDragged] = useState<string | null>(null);
  const [over, setOver] = useState<string | null>(null);
  // The combined chip being renamed, and the name as typed so far.
  const [renaming, setRenaming] = useState<{ key: string; name: string } | null>(null);
  // The chip whose Rename was chosen: its name is typed once its menu has
  // closed, so that the closing menu does not take the focus back.
  const renameAfterClose = useRef<{ key: string; name: string } | null>(null);

  const chips = groups.filter((group) => group.key !== EMPTY_GROUP_KEY);
  const anyCombined = chips.some((chip) => chip.members);
  // One value alone has nothing to be combined with.
  if (chips.length < 2 && !anyCombined) return null;

  /** The name a combined group has until one is typed. */
  const valuesName = (chip: Group) =>
    (chip.members ?? []).map((member) => member.label).join(' + ');
  const endDrag = () => {
    setDragged(null);
    setOver(null);
  };
  const finishRenaming = () => {
    if (!renaming) return;
    const chip = chips.find((item) => item.key === renaming.key);
    // Its values' own names are the name it has without one.
    const name = chip && renaming.name.trim() === valuesName(chip) ? '' : renaming.name;
    onChange(renameValueGroup(merges, renaming.key, name));
    setRenaming(null);
  };

  return (
    <div role="group" aria-label={`Values of ${column}`} className="space-y-1">
      <div className="flex flex-wrap items-start gap-1.5">
        {chips.map((chip) => {
          const members = chip.members;
          const isRenaming = renaming?.key === chip.key;
          const menu = (
            <DropdownMenu>
              <HintTooltip
                text={
                  members ? 'Combine, take a value out, rename or split' : 'Combine with another'
                }
              >
                <DropdownMenuTrigger asChild>
                  <button
                    type="button"
                    aria-label={`Options for ${chip.label}`}
                    className="shrink-0 rounded-full p-0.5 text-description hover:bg-list-hover hover:text-foreground focus-visible:outline-hidden focus-visible:ring-1 focus-visible:ring-focus"
                  >
                    <ChevronDown aria-hidden="true" className="size-3.5" />
                  </button>
                </DropdownMenuTrigger>
              </HintTooltip>
              <DropdownMenuContent
                align="start"
                className="max-h-72 max-w-96 overflow-y-auto"
                onCloseAutoFocus={(event) => {
                  if (!renameAfterClose.current) return;
                  event.preventDefault();
                  setRenaming(renameAfterClose.current);
                  renameAfterClose.current = null;
                }}
              >
                <DropdownMenuLabel>Combine with…</DropdownMenuLabel>
                {chips
                  .filter((other) => other.key !== chip.key)
                  .map((other) => (
                    <DropdownMenuItem
                      key={other.key}
                      onSelect={() => {
                        onChange(combineValueGroups(merges, chip.key, other.key));
                      }}
                    >
                      <span className="truncate">{other.label}</span>
                    </DropdownMenuItem>
                  ))}
                {members ? (
                  <>
                    <DropdownMenuSeparator />
                    <DropdownMenuLabel>Take out…</DropdownMenuLabel>
                    {members.map((member) => (
                      <DropdownMenuItem
                        key={member.key}
                        onSelect={() => {
                          onChange(removeValueFromGroup(merges, chip.key, member.key));
                        }}
                      >
                        <span className="truncate">{member.label}</span>
                      </DropdownMenuItem>
                    ))}
                    <DropdownMenuSeparator />
                    <DropdownMenuItem
                      onSelect={() => {
                        // A name is typed over; a group named by its values starts empty.
                        renameAfterClose.current = {
                          key: chip.key,
                          name: chip.label === valuesName(chip) ? '' : chip.label,
                        };
                      }}
                    >
                      Rename
                    </DropdownMenuItem>
                    <DropdownMenuItem
                      onSelect={() => {
                        onChange(splitValueGroup(merges, chip.key));
                      }}
                    >
                      Split back into its values
                    </DropdownMenuItem>
                  </>
                ) : null}
              </DropdownMenuContent>
            </DropdownMenu>
          );
          const named = members !== undefined && chip.label !== valuesName(chip);
          return (
            <div
              key={chip.key}
              data-testid="value-chip"
              // A combined group is announced by its name, with its values inside.
              role={members ? 'group' : undefined}
              aria-label={members ? chip.label : undefined}
              // Not while its name is typed: a drag would start from the text.
              draggable={!isRenaming}
              onDragStart={(event) => {
                event.dataTransfer.setData('text/plain', chip.label);
                event.dataTransfer.effectAllowed = 'move';
                setDragged(chip.key);
              }}
              onDragEnd={endDrag}
              onDragOver={(event) => {
                // Only another chip of this column can be dropped here.
                if (dragged === null || dragged === chip.key) return;
                event.preventDefault();
                event.dataTransfer.dropEffect = 'move';
                if (over !== chip.key) setOver(chip.key);
              }}
              onDragLeave={(event) => {
                // Moving onto one of the chip's own parts is not leaving it.
                if (
                  event.relatedTarget instanceof Node &&
                  event.currentTarget.contains(event.relatedTarget)
                )
                  return;
                if (over === chip.key) setOver(null);
              }}
              onDrop={(event) => {
                if (dragged === null || dragged === chip.key) return;
                event.preventDefault();
                onChange(combineValueGroups(merges, dragged, chip.key));
                endDrag();
              }}
              className={cn(
                'inline-flex max-w-full cursor-grab items-center border text-body',
                members
                  ? 'flex-wrap gap-1 rounded-lg border-info bg-info-background px-2 py-1'
                  : 'gap-0.5 rounded-full border-surface-border bg-editor py-0.5 pr-1 pl-2.5',
                dragged === chip.key && 'opacity-60',
                over === chip.key && 'border-focus ring-1 ring-focus',
              )}
            >
              {members ? (
                <>
                  {/* The group's own part: its name, how many values, and its menu. */}
                  <span className="inline-flex max-w-full items-center gap-1">
                    {isRenaming ? (
                      <Input
                        aria-label="Name of the combined group"
                        autoFocus
                        value={renaming.name}
                        placeholder="Name of the group"
                        className="h-6 w-56"
                        onFocus={(event) => {
                          event.target.select();
                        }}
                        onChange={(event) => {
                          setRenaming({ key: chip.key, name: event.target.value });
                        }}
                        onBlur={finishRenaming}
                        onKeyDown={(event) => {
                          if (event.key === 'Enter') finishRenaming();
                          if (event.key === 'Escape') setRenaming(null);
                        }}
                      />
                    ) : (
                      <>
                        <Combine
                          aria-hidden="true"
                          className="size-3.5 shrink-0 text-description"
                        />
                        {named ? (
                          <span className="max-w-64 truncate font-medium" title={chip.label}>
                            {chip.label}
                          </span>
                        ) : null}
                        <span className="shrink-0 text-description text-label-secondary">
                          {String(members.length)} values
                        </span>
                      </>
                    )}
                    {menu}
                  </span>
                  {members.map((member) => (
                    <span
                      key={member.key}
                      data-testid="value-chip-member"
                      className="inline-flex max-w-full items-center gap-0.5 rounded-full border border-surface-border bg-editor py-px pr-0.5 pl-2"
                    >
                      <span className="max-w-64 truncate" title={member.label}>
                        {member.label}
                      </span>
                      <HintTooltip text="Take this value out of the group">
                        <button
                          type="button"
                          aria-label={`Take ${member.label} out of the group`}
                          className="shrink-0 rounded-full p-0.5 text-description hover:bg-list-hover hover:text-foreground focus-visible:outline-hidden focus-visible:ring-1 focus-visible:ring-focus"
                          onClick={() => {
                            onChange(removeValueFromGroup(merges, chip.key, member.key));
                          }}
                        >
                          <X aria-hidden="true" className="size-3" />
                        </button>
                      </HintTooltip>
                    </span>
                  ))}
                </>
              ) : (
                <>
                  <span className="max-w-64 truncate" title={chip.label}>
                    {chip.label}
                  </span>
                  {menu}
                </>
              )}
            </div>
          );
        })}
      </div>
      <p role="note" className="text-label-secondary text-description">
        To make one group of several values, drag one onto another, or use the menu beside a value.
        {anyCombined ? ' The × beside a value in a group takes that value out.' : null}
      </p>
    </div>
  );
}

/**
 * Data Builder tool (issue 149): one Filter-derived Data Block per ticked
 * value, date period, or number range of a column.
 *
 * Basic and Advanced (issue 543): Basic asks for the column and a length or
 * size, which the tool suggests from the data; Advanced adds where the ranges
 * start, a second column (issue 544), whose groups are combined with the
 * first's: one Data Block per combination that has rows, and values combined
 * into one group (issue 545). The mode is kept on this device. Basic never
 * uses a setting it hides: what was set under Advanced comes back when it is
 * turned on again.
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
  // The second column, Advanced only: null until "Add a second column", and
  // with no column yet until one is chosen.
  const [secondDraft, setSecondDraft] = useState<ColumnDraft | null>(null);
  // Unticked groups; everything else is ticked.
  const [unticked, setUnticked] = useState<Set<string>>(new Set());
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
  const leadSpec = columnSpec(lead);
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
  const otherSpec = other ? columnSpec(other) : null;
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

  // The combinations that have rows, counted in one query.
  const pairCounts = useBuilderSql(
    workspaceId,
    nodeId,
    input && combined && firstSpec && secondSpec
      ? groupPairCountSql(input.id, firstSpec, secondSpec)
      : null,
  );
  const groups = !combined
    ? firstGroups
    : firstSpec && secondSpec && pairCounts.data && firstCounts.data && secondCounts.data
      ? toPairGroups(firstSpec, secondSpec, pairCounts.data.rows, firstGroups, secondGroups)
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
    const listed = part.groups.filter((group) => group.key !== EMPTY_GROUP_KEY).length;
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
        <div className="space-y-1">
          <div role="group" aria-label="Split by" className="flex flex-wrap items-center gap-2">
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
        {advanced && first.grouping?.kind === 'values' ? (
          <ValueChips
            column={column}
            groups={firstGroups}
            merges={first.merges}
            onChange={(merges) => {
              setDraft({ ...draft, merges });
            }}
          />
        ) : null}

        {advanced && column && second && shownSecond ? (
          <div role="group" aria-label="and by" className="space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-body font-medium">and by</span>
              <SearchableSelect
                options={secondColumnOptions}
                value={second.column}
                onChange={(next) => {
                  setSecondDraft(draftForColumn(shownSecond, next));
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
                onChange={(merges) => {
                  setSecondDraft({ ...shownSecond, merges });
                }}
              />
            ) : null}
            {second.column ? (
              <p role="note" className="text-label-secondary text-description">
                One Data Block per combination of the two that has rows.
              </p>
            ) : null}
          </div>
        ) : null}
        {advanced && column && !shownSecond ? (
          <button
            type="button"
            className="flex items-center gap-1 text-body text-link underline-offset-2 hover:underline"
            onClick={() => {
              setSecondDraft(newDraft());
            }}
          >
            <Plus aria-hidden="true" className="size-3.5" />
            Add a second column
          </button>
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
            <ul className="max-h-72 divide-y divide-surface-border overflow-y-auto rounded-md border border-surface-border">
              {groups.map((group) => (
                <li key={group.key}>
                  <label className="flex items-center gap-2 px-2 py-1 text-body">
                    <Checkbox
                      checked={!unticked.has(group.key)}
                      onCheckedChange={(checked) => {
                        const next = new Set(unticked);
                        if (checked === true) next.delete(group.key);
                        else next.add(group.key);
                        setUnticked(next);
                      }}
                    />
                    <span className="min-w-0 flex-1 truncate" title={group.label}>
                      {group.label}
                    </span>
                    <span className="text-label-secondary text-description">
                      {group.rows.toLocaleString()} row{group.rows === 1 ? '' : 's'}
                    </span>
                  </label>
                </li>
              ))}
            </ul>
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
