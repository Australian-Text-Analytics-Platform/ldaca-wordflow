import { AdvancedParameters, useAdvancedParameters } from '../common/components/AdvancedParameters';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { SearchableSelect } from '@/components/ui/searchable-select';
import { identifier } from '@/features/project/objects';
import * as plotsApi from '@/features/tools/plots/api';
import { arrowTypeDisplayName, type ArrowField } from '@/lib/arrow/decodeArrowTable';
import { useQuery } from '@tanstack/react-query';
import { DataType } from 'apache-arrow';
import { Plus, X } from 'lucide-react';
import HelpIcon from '@/components/help/HelpIcon';
import { NodeColumnSelector } from '../common/components/NodeColumnSelector';
import { groupedColumnLabel, useDistinctColumnCounts } from '../common/useDistinctColumnCounts';

const TRENDS_GROUP_WARNING = 16;
export function usePlotAdvanced(r: plotsApi.PlotRequest) {
  const timeStep =
    'axis' in r &&
    r.interval.type === 'time' &&
    ['second', 'minute', 'hour', 'day', 'week'].includes(r.interval.unit);
  return useAdvancedParameters({
    configured:
      'x' in r
        ? Boolean(r.label)
        : 'axis' in r &&
          (Boolean(r.reference) ||
            (r.interval.type === 'numeric'
              ? r.interval.origin != null
              : r.interval.type === 'time' &&
                ((timeStep && r.interval.step !== 1) || r.timezone !== 'UTC'))),
    identity: 'axis' in r ? 'trends' : 'x' in r ? 'scatter' : 'other',
    modeSwitch: 'axis' in r,
    error:
      'axis' in r &&
      r.interval.type === 'time' &&
      timeStep &&
      (!Number.isInteger(r.interval.step) || r.interval.step < 1)
        ? 'Every must be a whole number of at least 1.'
        : 'axis' in r &&
            r.interval.type === 'numeric' &&
            r.interval.origin != null &&
            !Number.isFinite(Number(r.interval.origin))
          ? 'Interval origin must be a number or left blank.'
          : undefined,
  });
}
export function PlotParameters({
  base,
  active,
  draft: r,
  fields,
  onChange,
  advancedMode,
  referenceControls,
}: {
  base: string;
  active: boolean;
  draft: plotsApi.PlotRequest;
  fields: ArrowField[];
  onChange: (r: plotsApi.PlotRequest) => void;
  advancedMode?: ReturnType<typeof usePlotAdvanced>;
  referenceControls?: React.ReactNode;
}) {
  const all = fields.map((f) => f.name);
  const numeric = fields
    .filter((f) => DataType.isInt(f.type) || DataType.isFloat(f.type) || DataType.isDecimal(f.type))
    .map((f) => f.name);
  const temporal = fields
    .filter((f) => DataType.isDate(f.type) || DataType.isTimestamp(f.type))
    .map((f) => f.name);
  const categorical = fields.filter((f) => DataType.isDictionary(f.type)).map((f) => f.name);
  const aware =
    'axis' in r &&
    fields.some(
      (f) => f.name === r.axis && DataType.isTimestamp(f.type) && Boolean(f.type.timezone),
    );
  const zones = useQuery({
    queryKey: ['native', base, 'timezones'],
    queryFn: ({ signal }) => plotsApi.plotTimezones(base, signal),
    enabled: active && aware,
    staleTime: Infinity,
  });
  const localAdvanced = usePlotAdvanced(r);
  const advanced = advancedMode ?? localAdvanced;
  const hasAdvanced = 'x' in r || 'axis' in r;
  const distinct = useDistinctColumnCounts(
    base,
    r.source,
    active && Boolean(r.source.name) && 'groups' in r && r.groups.length > 0,
    all.map((name) => ({ name, expression: `CAST(${identifier(name)} AS VARCHAR)` })),
  );
  const groupLabels = new Map(
    fields.map((field) => [
      field.name,
      groupedColumnLabel(
        field.name,
        arrowTypeDisplayName(field),
        distinct.data?.get(field.name),
        TRENDS_GROUP_WARNING,
      ),
    ]),
  );
  const column = (
    label: string,
    value: string | null,
    change: (v: string) => void,
    columns = all,
    optional = false,
    columnLabels?: ReadonlyMap<string, string>,
  ) => (
    <NodeColumnSelector
      label={label}
      value={value ?? ''}
      preserveValue={value ?? undefined}
      columns={columns}
      columnLabels={columnLabels}
      clearOptionValue={optional ? '__none' : undefined}
      clearOptionLabel="None"
      onChange={(v) => {
        change(v === '__none' ? '' : v);
      }}
    />
  );
  const measure =
    'measure' in r ? (
      <>
        <label className="space-y-1">
          <span>Measure</span>
          <SearchableSelect
            ariaLabel="Measure"
            value={r.measure}
            options={('axis' in r || 'row' in r
              ? ['count', 'sum', 'mean', 'median']
              : ['count', 'sum']
            ).map((value) => ({
              value,
              label:
                value === 'count' ? 'Count rows' : value.slice(0, 1).toUpperCase() + value.slice(1),
            }))}
            onChange={(value) => {
              onChange({
                ...r,
                measure: value as plotsApi.PlotMeasure,
                value: value === 'count' ? null : r.value,
              });
            }}
          />
        </label>
        {r.measure !== 'count' &&
          column(
            'Value',
            r.value,
            (value) => {
              onChange({ ...r, value: value || null });
            },
            numeric,
          )}
      </>
    ) : null;
  return (
    <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,14rem),1fr))] gap-3">
      {'axis' in r && (
        <>
          {column(
            'Axis',
            r.axis,
            (axis) => {
              onChange({
                ...r,
                axis,
                interval: temporal.includes(axis)
                  ? { type: 'time', unit: 'day', step: 1 }
                  : categorical.includes(axis)
                    ? { type: 'categories' }
                    : { type: 'numeric', width: '1', origin: null },
              });
            },
            [...numeric, ...temporal, ...categorical],
          )}
          {r.interval.type === 'numeric' ? (
            <>
              <label>
                Interval width
                <Input
                  aria-label="Interval width"
                  value={r.interval.width}
                  onChange={(e) => {
                    if (r.interval.type === 'numeric')
                      onChange({ ...r, interval: { ...r.interval, width: e.target.value } });
                  }}
                />
              </label>
            </>
          ) : r.interval.type === 'time' ? (
            <>
              <label>
                Interval
                <SearchableSelect
                  ariaLabel="Time interval"
                  value={r.interval.unit}
                  options={['second', 'minute', 'hour', 'day', 'week', 'month', 'quarter', 'year']
                    .filter(
                      (unit) =>
                        !fields.some(
                          (field) =>
                            'axis' in r && field.name === r.axis && DataType.isDate(field.type),
                        ) || !['second', 'minute', 'hour'].includes(unit),
                    )
                    .map((value) => ({ value }))}
                  onChange={(value) => {
                    onChange({
                      ...r,
                      interval: { type: 'time', unit: value as plotsApi.PlotTimeUnit, step: 1 },
                    });
                  }}
                />
              </label>
            </>
          ) : (
            <p>Categories follow the column’s native order.</p>
          )}
          {measure}
          <section
            aria-label="Grouping"
            className="col-span-full space-y-2 border-t border-surface-border pt-3"
          >
            <div className="flex items-center justify-between gap-2">
              <div>
                <h3 className="text-description font-medium">
                  Grouping <span className="text-label-secondary">({r.groups.length}/3)</span>
                  <HelpIcon targetKey="analysis.plots.grouping" label="About grouping" />
                </h3>
                <p className="text-description text-label-secondary">
                  Split the measure into series. Leave empty for all rows.
                </p>
              </div>
              <Button
                variant="ghost"
                size="sm"
                aria-label="Add group"
                onClick={() => {
                  onChange({ ...r, groups: [...r.groups, ''] });
                }}
              >
                <Plus className="size-4" /> Add
              </Button>
            </div>
            <div className="max-h-60 space-y-3 overflow-y-auto pr-1">
              {r.groups.map((name, i) => (
                <div key={i} className="flex items-start gap-2">
                  <div className="min-w-0 flex-1 space-y-1">
                    {column(
                      `Group ${String(i + 1)}`,
                      name,
                      (value) => {
                        onChange({
                          ...r,
                          groups: r.groups.map((group, index) => (index === i ? value : group)),
                        });
                      },
                      all.filter((column) => column === name || !r.groups.includes(column)),
                      false,
                      groupLabels,
                    )}
                    {name && (
                      <p className="text-description text-label-secondary">
                        {!all.includes(name)
                          ? 'Column unavailable'
                          : distinct.isError
                            ? 'Distinct count unavailable'
                            : (distinct.data?.get(name) ?? 0) > TRENDS_GROUP_WARNING
                              ? 'This column can create many series.'
                              : null}
                      </p>
                    )}
                  </div>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="mt-5 shrink-0"
                    aria-label={`Remove group ${String(i + 1)}`}
                    onClick={() => {
                      onChange({ ...r, groups: r.groups.filter((_, index) => index !== i) });
                    }}
                  >
                    <X className="size-4" />
                  </Button>
                </div>
              ))}
            </div>
          </section>
        </>
      )}
      {'category' in r && (
        <>
          {column('Category', r.category, (category) => {
            onChange({ ...r, category });
          })}
          {column(
            'Stack category',
            r.stack,
            (stack) => {
              onChange({ ...r, stack: stack || null });
            },
            all,
            true,
          )}
        </>
      )}
      {'x' in r && (
        <>
          {column(
            'X',
            r.x,
            (x) => {
              onChange({ ...r, x });
            },
            numeric,
          )}
          {column(
            'Y',
            r.y,
            (y) => {
              onChange({ ...r, y });
            },
            numeric,
          )}
          {column(
            'Color category',
            r.color,
            (color) => {
              onChange({ ...r, color: color || null });
            },
            all,
            true,
          )}
          {column(
            'Bubble size',
            r.size,
            (size) => {
              onChange({ ...r, size: size || null });
            },
            numeric,
            true,
          )}
        </>
      )}
      {'row' in r && (
        <>
          {column('Row category', r.row, (row) => {
            onChange({ ...r, row });
          })}
          {column('Column category', r.column, (column) => {
            onChange({ ...r, column });
          })}
        </>
      )}
      {'stages' in r && (
        <>
          {[...r.stages, ''].map((name, i) => (
            <div key={i}>
              {column(
                `Stage ${String(i + 1)}`,
                name,
                (v) => {
                  onChange({
                    ...r,
                    stages: [...r.stages.slice(0, i), ...(v ? [v] : []), ...r.stages.slice(i + 1)],
                  });
                },
                all.filter((n) => n === name || !r.stages.includes(n)),
                true,
              )}
            </div>
          ))}
          <p className="text-description text-label-secondary">
            Bands connect adjacent stages. Selecting several bands matches any selected transition.
          </p>
        </>
      )}
      {!('axis' in r) && measure}
      {hasAdvanced && (
        <AdvancedParameters
          {...advanced}
          className="col-span-full"
          reminderTool={'axis' in r ? 'trends' : undefined}
        >
          {referenceControls}
          <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,14rem),1fr))] gap-3">
            {'axis' in r && r.interval.type === 'numeric' && (
              <label>
                Origin (blank = minimum)
                <Input
                  aria-label="Interval origin"
                  value={r.interval.origin ?? ''}
                  onChange={(e) => {
                    if (r.interval.type === 'numeric')
                      onChange({
                        ...r,
                        interval: { ...r.interval, origin: e.target.value || null },
                      });
                  }}
                />
              </label>
            )}
            {'axis' in r && r.interval.type === 'time' && (
              <>
                {['second', 'minute', 'hour', 'day', 'week'].includes(r.interval.unit) && (
                  <label>
                    Every
                    <Input
                      type="number"
                      aria-label="Interval step"
                      min={1}
                      value={r.interval.step}
                      onChange={(e) => {
                        if (r.interval.type === 'time')
                          onChange({
                            ...r,
                            interval: { ...r.interval, step: Number(e.target.value) },
                          });
                      }}
                    />
                  </label>
                )}
                {aware && (
                  <label>
                    Timezone
                    <SearchableSelect
                      ariaLabel="Timezone"
                      value={r.timezone}
                      options={(zones.data ?? ['UTC']).map((value) => ({ value }))}
                      onChange={(timezone) => {
                        onChange({ ...r, timezone });
                      }}
                    />
                    {zones.isError && (
                      <span role="alert">
                        Timezone catalogue unavailable. Retry after provisioning ICU.
                      </span>
                    )}
                  </label>
                )}
              </>
            )}
            {'x' in r && (
              <>
                {column(
                  'Row label',
                  r.label,
                  (label) => {
                    onChange({ ...r, label: label || null });
                  },
                  all,
                  true,
                )}
              </>
            )}
          </div>
        </AdvancedParameters>
      )}
    </div>
  );
}
