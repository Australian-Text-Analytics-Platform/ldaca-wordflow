import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { MAX_GROUPS, dateBinCut, formatDay, formatMinute, formatNumber } from './splitGroups';
import { type ColumnDraft, type GroupColumn, MONTHS, dateStartLabel } from './groupColumnModel';

/**
 * The choices for how one column is split: ranges of a length (and, in
 * Advanced, a start) or equal ranges for dates and numbers, and the minutes
 * per Data Block for elapsed time. A column grouped by its values has none.
 * Rendered by: SplitByGroupSubTab, under the column's picker.
 */
export function GroupColumnControls({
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
