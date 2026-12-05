import { type ReactNode, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Split } from 'lucide-react';
import HelpIcon from '@/components/help/HelpIcon';
import { Checkbox } from '@/components/ui/checkbox';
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
import { columnOption } from '@/features/workspace/common/columnTypeOptions';
import { useWorkspaceActions } from '@/features/workspace/common/hooks/useWorkspaceActions';
import { isArrowTimestampField } from '@/lib/arrow/arrowTable';
import { BuilderToolCard } from '../builder/BuilderToolCard';
import type { BuilderInput } from '../builder/builderTypes';
import { useBuilderSql } from '../builder/useBuilderSql';
import {
  type DateRangeUnit,
  type Grouping,
  MAX_GROUPS,
  NO_GROUP_COLUMN_REASON,
  SPLIT_BY_HELP,
  dateBinCut,
  dateRangeSql,
  defaultStartDay,
  formatDay,
  formatMinute,
  groupBlockName,
  groupColumnOptions,
  groupCountSql,
  momentFromMicros,
  parseMoment,
  rangeSql,
  toGroups,
  utcMoment,
} from './splitGroups';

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
 * Data Builder tool (issue 149): one Filter-derived Data Block per ticked
 * value, date period, or number range of a column.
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
  const [column, setColumn] = useState('');
  // A date column is split into ranges of a fixed length from a start (one
  // per year until changed), or into equal time ranges.
  const [dateMode, setDateMode] = useState<'interval' | 'bins'>('interval');
  const [dateSize, setDateSize] = useState('1');
  const [dateUnit, setDateUnit] = useState<DateRangeUnit>('years');
  // Years and months start at a year and month; the shorter units at a day,
  // and hours and minutes at a time on it. Null until typed: the start is
  // then taken from the column's first date.
  const [dateStartYear, setDateStartYear] = useState<string | null>(null);
  const [dateStartMonth, setDateStartMonth] = useState('1');
  const [dateStartDay, setDateStartDay] = useState<string | null>(null);
  const [dateStartTime, setDateStartTime] = useState('00:00');
  const [dateBinCount, setDateBinCount] = useState('5');
  const [numberMode, setNumberMode] = useState<'interval' | 'bins'>('interval');
  const [start, setStart] = useState('0');
  const [size, setSize] = useState('10');
  const [binCount, setBinCount] = useState('5');
  const [stepMinutes, setStepMinutes] = useState('5');
  // Unticked groups; everything else is ticked.
  const [unticked, setUnticked] = useState<Set<string>>(new Set());
  const [name, setName] = useState('');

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

  const columnInfo = input?.columns.find((item) => item.name === column);
  const kind = columnInfo?.kind ?? 'text';
  // The column's lowest and highest values: the full range that equal ranges
  // divide, and where the name of the last fixed-size range ends.
  const range = useBuilderSql(
    workspaceId,
    input?.id ?? null,
    input && column && kind === 'number' ? rangeSql(input.id, column) : null,
  );
  const low = Number(range.data?.rows[0]?.low);
  const high = Number(range.data?.rows[0]?.high);

  // The same for a date column, and where its ranges start until a start is typed.
  const dateRange = useBuilderSql(
    workspaceId,
    input?.id ?? null,
    input && column && kind === 'date' ? dateRangeSql(input.id, column) : null,
  );
  const firstMoment = momentFromMicros(dateRange.data?.rows[0]?.low);
  const lastMoment = momentFromMicros(dateRange.data?.rows[0]?.high);
  // Hours and minutes need a time of day; a column of unknown type may have one.
  const hasTime = columnInfo?.field ? isArrowTimestampField(columnInfo.field) : true;
  const dateUnits = DATE_UNITS.filter(
    (unit) => hasTime || (unit.value !== 'hours' && unit.value !== 'minutes'),
  );
  const unit = dateUnits.some((option) => option.value === dateUnit) ? dateUnit : 'days';
  const startsOnMonth = unit === 'years' || unit === 'months';
  const startsAtTime = unit === 'hours' || unit === 'minutes';
  const startYear =
    dateStartYear ?? (firstMoment === null ? '' : String(new Date(firstMoment).getUTCFullYear()));
  const startDay = dateStartDay ?? (firstMoment === null ? '' : defaultStartDay(firstMoment, unit));
  const dateStart = startsOnMonth
    ? startYear.trim()
      ? utcMoment(Number(startYear), Number(dateStartMonth))
      : null
    : parseMoment(startDay, startsAtTime ? dateStartTime : '00:00');
  const formatMoment = hasTime ? formatMinute : formatDay;

  let grouping: Grouping | null = null;
  if (column && kind === 'date') {
    if (dateMode === 'interval') {
      grouping =
        dateStart !== null && dateSize.trim()
          ? {
              kind: 'dateInterval',
              start: dateStart,
              size: Number(dateSize),
              unit,
              last: lastMoment ?? undefined,
            }
          : null;
    } else {
      grouping =
        firstMoment !== null && lastMoment !== null && dateBinCount.trim()
          ? {
              kind: 'dateBins',
              count: Number(dateBinCount),
              low: firstMoment,
              high: lastMoment,
              withTime: hasTime,
            }
          : null;
    }
  } else if (column && kind === 'number') {
    grouping =
      numberMode === 'interval'
        ? {
            kind: 'interval',
            start: Number(start),
            size: Number(size),
            max: Number.isFinite(high) ? high : undefined,
          }
        : Number.isFinite(low) && Number.isFinite(high) && Number(binCount) >= 1
          ? { kind: 'bins', count: Math.floor(Number(binCount)), low, high }
          : null;
  } else if (column && kind === 'elapsed') {
    grouping = { kind: 'elapsed', minutes: Number(stepMinutes) };
  } else if (column) {
    grouping = { kind: 'values' };
  }
  const binCut = grouping?.kind === 'dateBins' ? dateBinCut(grouping) : null;
  const sql =
    input && column && grouping
      ? groupCountSql(input.id, column, grouping, columnInfo?.typeLabel === 'category')
      : null;
  const counts = useBuilderSql(workspaceId, input?.id ?? null, sql);
  const groups = grouping && counts.data ? toGroups(column, grouping, counts.data.rows) : [];
  const tooMany = groups.length > MAX_GROUPS;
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

  const resetTicks = () => {
    setUnticked(new Set());
  };

  return (
    <BuilderToolCard
      title="Groups in a Data Block"
      subtitle="One Data Block per value, date period, or number range of a column."
      icon={<Split className="h-5 w-5 rotate-90" />}
      helpKey="preprocessing.split-group.tab"
      helpLabel="Group overview"
      tooltip="Make one Data Block per value, date period, or number range of a column."
      renderNodeInputsPanel={renderNodeInputsPanel}
      workspaceId={workspaceId}
      sourceNodeId={input?.id ?? null}
      operation="split-group"
      previewBody={firstBody}
      incompleteMessage={
        !column
          ? 'Choose the column to split by.'
          : tooMany
            ? `More than ${String(MAX_GROUPS)} groups: narrow the data first, for example with Filter.`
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
              setColumn(next);
              // A typed start belongs to the column it was typed for; another
              // column starts at its own first date.
              setDateStartYear(null);
              setDateStartDay(null);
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

      {column && kind === 'date' ? (
        <div className="space-y-2">
          {/* Not one label: a click on a list would otherwise go to the radio. */}
          <div className="flex flex-wrap items-center gap-2 text-body">
            <label className="flex items-center gap-2">
              <input
                type="radio"
                name="split-date"
                checked={dateMode === 'interval'}
                onChange={() => {
                  setDateMode('interval');
                  resetTicks();
                }}
              />
              Ranges starting at
            </label>
            {startsOnMonth ? (
              <>
                <Input
                  aria-label="Start year"
                  type="number"
                  min={1}
                  max={9999}
                  step={1}
                  value={startYear}
                  className="h-7 w-20"
                  onChange={(event) => {
                    setDateStartYear(event.target.value);
                    setDateMode('interval');
                    resetTicks();
                  }}
                />
                <Select
                  value={dateStartMonth}
                  onValueChange={(next) => {
                    setDateStartMonth(next);
                    setDateMode('interval');
                    resetTicks();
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
            ) : (
              <Input
                aria-label="Start date"
                type="date"
                placeholder="YYYY-MM-DD"
                value={startDay}
                className="h-7 w-36"
                onChange={(event) => {
                  setDateStartDay(event.target.value);
                  setDateMode('interval');
                  resetTicks();
                }}
              />
            )}
            {startsAtTime ? (
              <Input
                aria-label="Start time"
                type="time"
                value={dateStartTime}
                className="h-7 w-32"
                onChange={(event) => {
                  setDateStartTime(event.target.value);
                  setDateMode('interval');
                  resetTicks();
                }}
              />
            ) : null}
            of
            <Input
              aria-label="Range length"
              type="number"
              min={1}
              step={1}
              value={dateSize}
              className="h-7 w-20"
              onChange={(event) => {
                setDateSize(event.target.value);
                setDateMode('interval');
                resetTicks();
              }}
            />
            <Select
              value={unit}
              onValueChange={(next) => {
                setDateUnit(dateUnits.find((option) => option.value === next)?.value ?? 'years');
                setDateMode('interval');
                resetTicks();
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
              name="split-date"
              checked={dateMode === 'bins'}
              onChange={() => {
                setDateMode('bins');
                resetTicks();
              }}
            />
            Split the full range into
            <Input
              aria-label="Number of time ranges"
              type="number"
              min={1}
              max={MAX_GROUPS}
              step={1}
              value={dateBinCount}
              className="h-7 w-20"
              onChange={(event) => {
                setDateBinCount(event.target.value);
                setDateMode('bins');
                resetTicks();
              }}
            />
            equal time ranges
          </label>
          {firstMoment !== null && lastMoment !== null ? (
            <p role="note" className="text-label-secondary text-description">
              The dates run from {formatMoment(firstMoment)} to {formatMoment(lastMoment)}.{' '}
              {dateMode === 'interval'
                ? 'Dates before the start form one group.'
                : binCut === 'minutes'
                  ? 'The ranges are cut to the minute.'
                  : 'The ranges are cut in whole days.'}
            </p>
          ) : null}
        </div>
      ) : null}

      {column && kind === 'elapsed' ? (
        <label className="flex flex-wrap items-center gap-2 text-body">
          One Data Block per
          <Input
            aria-label="Minutes per Data Block"
            type="number"
            min={0}
            step="any"
            value={stepMinutes}
            className="h-7 w-20"
            onChange={(event) => {
              setStepMinutes(event.target.value);
              resetTicks();
            }}
          />
          minutes of elapsed time, from 0:00
        </label>
      ) : null}

      {column && kind === 'number' ? (
        <div className="space-y-2">
          <label className="flex flex-wrap items-center gap-2 text-body">
            <input
              type="radio"
              name="split-number"
              checked={numberMode === 'interval'}
              onChange={() => {
                setNumberMode('interval');
                resetTicks();
              }}
            />
            Ranges starting at
            <Input
              aria-label="Start value"
              type="number"
              value={start}
              className="h-7 w-24"
              onChange={(event) => {
                setStart(event.target.value);
                setNumberMode('interval');
                resetTicks();
              }}
            />
            of size
            <Input
              aria-label="Range size"
              type="number"
              min={0}
              value={size}
              className="h-7 w-24"
              onChange={(event) => {
                setSize(event.target.value);
                setNumberMode('interval');
                resetTicks();
              }}
            />
          </label>
          <label className="flex flex-wrap items-center gap-2 text-body">
            <input
              type="radio"
              name="split-number"
              checked={numberMode === 'bins'}
              onChange={() => {
                setNumberMode('bins');
                resetTicks();
              }}
            />
            Split the full range into
            <Input
              aria-label="Number of ranges"
              type="number"
              min={1}
              max={MAX_GROUPS}
              value={binCount}
              className="h-7 w-20"
              onChange={(event) => {
                setBinCount(event.target.value);
                setNumberMode('bins');
                resetTicks();
              }}
            />
            equal ranges
          </label>
        </div>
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
        </div>
      ) : null}
      {tooMany ? (
        <p className="text-body text-error">
          This column has more than {MAX_GROUPS} groups. Narrow the data first (for example with
          Filter), or use longer or wider ranges.
        </p>
      ) : null}
      {dateRange.error ? (
        <p className="text-body text-error">
          Could not read the range of dates: {dateRange.error.message}
        </p>
      ) : null}
      {counts.error ? (
        <p className="text-body text-error">Could not count the groups: {counts.error.message}</p>
      ) : null}
    </BuilderToolCard>
  );
}
