import type { SequentialColumnType } from '../../hooks/sequentialChartModel';
import { Plus, Trash2 } from 'lucide-react';

import HelpIcon from '@/components/help/HelpIcon';
import { NodeInputsPanel } from '@/features/views/common/components/NodeInputsPanel';
import type { UseTabNodeInputsResult } from '@/features/views/common/nodeInputs';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';

import type { SequentialAnalysisRequest } from '@/api';
import type { ArrowField } from '@/lib/arrow/arrowTable';
import { UniqueValueCount } from '../UniqueValueCount';
import { ColumnTypeLabel } from '@/features/workspace/common/ColumnTypeLabel';
import { NO_GROUP_COLUMN_REASON } from '../../trendsGroups';
import { elapsedFrequency, elapsedUnit } from '../../trendsAxisColumns';
import { AdvancedSection } from '@/features/views/common/toolMode/AdvancedSection';
import {
  SequentialReferencePanel,
  type SequentialReferencePanelProps,
} from './SequentialReferencePanel';

type SequentialFrequency = NonNullable<SequentialAnalysisRequest['frequency']>;
type SequentialCustomIntervalUnit = NonNullable<SequentialAnalysisRequest['custom_interval_unit']>;

interface ColumnLike {
  name: string;
  typeName: string;
  field: ArrowField;
}

const FREQUENCY_LABELS: Record<SequentialFrequency, string> = {
  second: 'Per second',
  minute: 'Per minute',
  hourly: 'Hourly',
  daily: 'Daily',
  weekly: 'Weekly',
  monthly: 'Monthly',
  quarterly: 'Quarterly',
  yearly: 'Yearly',
  custom: 'Customised',
};

/** Supported datetime buckets, ordered from finest to coarsest. */
const DEFAULT_FREQUENCY_OPTIONS: {
  value: SequentialFrequency;
  label: string;
}[] = [
  { value: 'second', label: FREQUENCY_LABELS.second },
  { value: 'minute', label: FREQUENCY_LABELS.minute },
  { value: 'hourly', label: FREQUENCY_LABELS.hourly },
  { value: 'daily', label: FREQUENCY_LABELS.daily },
  { value: 'weekly', label: FREQUENCY_LABELS.weekly },
  { value: 'monthly', label: FREQUENCY_LABELS.monthly },
  { value: 'quarterly', label: FREQUENCY_LABELS.quarterly },
  { value: 'yearly', label: FREQUENCY_LABELS.yearly },
  { value: 'custom', label: FREQUENCY_LABELS.custom },
];

/** Periods and units finer than a day, which a Date column cannot use (issue 187). */
const SUB_DAY_FREQUENCIES = new Set<SequentialFrequency>(['second', 'minute', 'hourly']);
const SUB_DAY_UNITS = new Set<SequentialCustomIntervalUnit>(['seconds', 'minutes', 'hours']);

const CUSTOM_INTERVAL_UNIT_OPTIONS: {
  value: SequentialCustomIntervalUnit;
  label: string;
}[] = [
  { value: 'seconds', label: 'seconds' },
  { value: 'minutes', label: 'minutes' },
  { value: 'hours', label: 'hours' },
  { value: 'days', label: 'days' },
  { value: 'weeks', label: 'weeks' },
];

export interface SequentialAnalysisParameterPanelProps {
  // Node selection
  nodeInputs: UseTabNodeInputsResult;
  onColumnChange: (nodeId: string, column: string) => void;
  /** The Data Block's colour and its picker (issue 568). */
  defaultPalette?: string[];
  nodeColors?: Record<string, string>;
  onNodeColorChange?: (nodeId: string, color: string) => void;

  // Configuration shared
  derivedColumnType: SequentialColumnType;
  /** The time column is a Date (no time of day): hide sub-day periods. */
  dateOnly?: boolean;
  inputsDisabled: boolean;
  activeNodeId: string | null | undefined;
  selectedNodeId: string | null | undefined;
  currentWorkspaceId: string | null | undefined;

  // Datetime branch
  frequency: SequentialFrequency;
  onFrequencyChange: (value: SequentialFrequency) => void;
  customIntervalValueInput: string;
  onCustomIntervalValueChange: (value: string) => void;
  customIntervalUnit: SequentialCustomIntervalUnit;
  onCustomIntervalUnitChange: (value: SequentialCustomIntervalUnit) => void;

  // Numeric branch
  numericOriginInput: string;
  onNumericOriginChange: (value: string) => void;
  numericIntervalInput: string;
  onNumericIntervalChange: (value: string) => void;

  // Group by
  availableColumns: ColumnLike[];
  /**
   * The number of different values of each column Add group may offer (those
   * with few enough). Undefined while it is not known: every column is listed.
   */
  groupColumnValueCounts?: Record<string, number>;
  groupByColumns: string[];
  onAddGroupByColumn: () => void;
  onRemoveGroupByColumn: (index: number) => void;
  onGroupByColumnChange: (index: number, value: string) => void;

  // Reference Data Block for rates such as per million words
  reference: Omit<SequentialReferencePanelProps, 'workspaceId' | 'activeNodeId' | 'disabled'>;
}

/**
 * Rendered by: SequentialAnalysisFeature. Sequential Analysis parameter panel: NodeInputsPanel + the configuration block.
 * frequency/numeric-interval/group-by configuration block. Extracted
 * from SequentialAnalysisFeature.tsx; the surrounding AnalysisCardLayout
 * frame stays in the parent because run/clear actions belong to
 * orchestration state.
 */
export function SequentialAnalysisParameterPanel({
  nodeInputs,
  onColumnChange,
  defaultPalette,
  nodeColors,
  onNodeColorChange,
  derivedColumnType,
  dateOnly = false,
  inputsDisabled,
  activeNodeId,
  selectedNodeId,
  currentWorkspaceId,
  frequency,
  onFrequencyChange,
  customIntervalValueInput,
  onCustomIntervalValueChange,
  customIntervalUnit,
  onCustomIntervalUnitChange,
  numericOriginInput,
  onNumericOriginChange,
  numericIntervalInput,
  onNumericIntervalChange,
  availableColumns,
  groupColumnValueCounts,
  groupByColumns,
  onAddGroupByColumn,
  onRemoveGroupByColumn,
  onGroupByColumnChange,
  reference,
}: SequentialAnalysisParameterPanelProps) {
  const offeredColumns = groupColumnValueCounts
    ? availableColumns.filter((column) => column.name in groupColumnValueCounts)
    : availableColumns;
  const noGroupColumn = groupColumnValueCounts !== undefined && offeredColumns.length === 0;
  const unchosenColumns = offeredColumns.filter((column) => !groupByColumns.includes(column.name));
  return (
    <>
      <NodeInputsPanel
        guidanceTarget="trends-inputs"
        resolvedNodes={nodeInputs.resolvedNodes}
        availableNodes={nodeInputs.availableNodes}
        canAddMore={nodeInputs.canAddMore}
        maxNodes={1}
        onAddNodes={nodeInputs.addNodes}
        onRemoveNode={nodeInputs.removeNode}
        onClear={nodeInputs.clear}
        onColumnChange={onColumnChange}
        defaultPalette={defaultPalette}
        nodeColors={nodeColors}
        onNodeColorChange={onNodeColorChange}
        columnLabel="Time, number or category column *"
      />

      <div className="space-y-4">
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {derivedColumnType === 'category' ? (
            <p className="md:col-span-2 text-label-secondary text-description">
              Each value of a category column is one bar, in the column&apos;s order, with empty
              values as the last bar. Choose Bars or Stacked bars for the chart.
            </p>
          ) : derivedColumnType === 'datetime' || derivedColumnType === 'elapsed' ? (
            <div className={frequency === 'custom' ? 'md:col-span-2' : 'md:col-span-1'}>
              <div className="mb-1 flex items-center gap-2">
                <label className="block text-body font-medium text-foreground">Period</label>
                <HelpIcon
                  targetKey="analysis.sequential-analysis.frequency"
                  label="Period selector"
                />
              </div>
              <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                <Select
                  value={elapsedFrequency(derivedColumnType, frequency)}
                  onValueChange={(value) => {
                    onFrequencyChange(value as SequentialFrequency);
                  }}
                  disabled={inputsDisabled}
                >
                  <SelectTrigger className={frequency === 'custom' ? 'w-full sm:w-44' : 'w-full'}>
                    <SelectValue placeholder="Select period" />
                  </SelectTrigger>
                  <SelectContent>
                    {DEFAULT_FREQUENCY_OPTIONS.filter((option) =>
                      // Elapsed time bins by seconds, minutes or hours (issue 324).
                      derivedColumnType === 'elapsed'
                        ? SUB_DAY_FREQUENCIES.has(option.value) || option.value === 'custom'
                        : !dateOnly || !SUB_DAY_FREQUENCIES.has(option.value),
                    ).map((option) => (
                      <SelectItem key={option.value} value={option.value}>
                        {option.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {frequency === 'custom' && (
                  <div className="flex flex-1 items-center gap-2">
                    <span className="text-body text-description">Every</span>
                    <Input
                      type="number"
                      min="1"
                      step="1"
                      value={customIntervalValueInput}
                      onChange={(event) => {
                        onCustomIntervalValueChange(event.target.value);
                      }}
                      placeholder="e.g. 30"
                      className="w-24"
                      disabled={inputsDisabled}
                    />
                    <Select
                      value={elapsedUnit(derivedColumnType, customIntervalUnit)}
                      onValueChange={(value) => {
                        onCustomIntervalUnitChange(value as SequentialCustomIntervalUnit);
                      }}
                      disabled={inputsDisabled}
                    >
                      <SelectTrigger className="w-32">
                        <SelectValue placeholder="Unit" />
                      </SelectTrigger>
                      <SelectContent>
                        {CUSTOM_INTERVAL_UNIT_OPTIONS.filter((option) =>
                          derivedColumnType === 'elapsed'
                            ? SUB_DAY_UNITS.has(option.value)
                            : !dateOnly || !SUB_DAY_UNITS.has(option.value),
                        ).map((option) => (
                          <SelectItem key={option.value} value={option.value}>
                            {option.label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                )}
              </div>
              {frequency === 'custom' && (
                <p className="mt-1 text-label-secondary text-description">
                  Bucket records by a fixed interval. Enter a positive whole number.
                </p>
              )}
            </div>
          ) : (
            <>
              <div>
                <label className="mb-1 block text-body font-medium text-foreground">Start</label>
                <Input
                  type="number"
                  value={numericOriginInput}
                  onChange={(event) => {
                    onNumericOriginChange(event.target.value);
                  }}
                  placeholder="Smallest value"
                  disabled={inputsDisabled}
                />
                <p className="mt-1 text-label-secondary text-description">
                  Leave blank to start at the smallest value.
                </p>
              </div>
              <div>
                <label className="mb-1 block text-body font-medium text-foreground">Step *</label>
                <Input
                  type="number"
                  min="0"
                  step="any"
                  value={numericIntervalInput}
                  onChange={(event) => {
                    onNumericIntervalChange(event.target.value);
                  }}
                  placeholder="e.g. 10"
                  disabled={inputsDisabled}
                />
                <p className="mt-1 text-label-secondary text-description">
                  The width of each group, for example 10 gives 0–9, 10–19, and so on.
                </p>
              </div>
            </>
          )}
        </div>

        <div>
          <div className="flex justify-between items-center mb-2">
            <div className="flex items-center gap-2">
              <label className="block text-body font-medium text-foreground">
                Group By Columns (Optional, max 3)
              </label>
              <HelpIcon
                targetKey="analysis.sequential-analysis.group-by"
                label="Group By columns"
              />
            </div>
            <Button
              onClick={onAddGroupByColumn}
              disabled={
                inputsDisabled || groupByColumns.length >= 3 || unchosenColumns.length === 0
              }
              size="sm"
              className="gap-1"
            >
              <Plus className="h-4 w-4" />
              Add group
            </Button>
          </div>

          {noGroupColumn ? (
            <p role="note" className="mb-2 text-label-secondary text-description">
              {NO_GROUP_COLUMN_REASON}
            </p>
          ) : null}

          {groupByColumns.map((column, index) => (
            <div key={index} className="flex items-center space-x-2 mb-2">
              <Select
                value={column}
                onValueChange={(value) => {
                  onGroupByColumnChange(index, value);
                }}
                disabled={inputsDisabled}
              >
                <SelectTrigger className="flex-1">
                  <SelectValue placeholder="Select column" />
                </SelectTrigger>
                <SelectContent>
                  {/* Only columns with few enough different values are offered,
                      each behind its type symbol and with that number. A column already chosen in another
                      row is not offered again: Trends cannot group by the same
                      column twice (issue 212). This row's own column stays
                      listed even when it has too many values, so the row
                      still shows what is chosen. */}
                  {availableColumns
                    .filter(
                      (col) =>
                        col.name === column ||
                        (offeredColumns.includes(col) &&
                          !groupByColumns.some(
                            (chosen, chosenIndex) => chosenIndex !== index && chosen === col.name,
                          )),
                    )
                    .map((col) => {
                      const values = groupColumnValueCounts?.[col.name];
                      return (
                        <SelectItem key={col.name} value={col.name} textValue={col.name}>
                          <ColumnTypeLabel field={col.field}>
                            {col.name}
                            {values === undefined
                              ? ''
                              : ` (${String(values)} ${values === 1 ? 'value' : 'values'})`}
                          </ColumnTypeLabel>
                        </SelectItem>
                      );
                    })}
                </SelectContent>
              </Select>
              {column && (
                <UniqueValueCount
                  workspaceId={currentWorkspaceId ?? ''}
                  // Empty active/selected node ids must fall through to the next
                  // candidate, so logical-OR (not nullish) is intentional here.
                  // eslint-disable-next-line @typescript-eslint/prefer-nullish-coalescing
                  nodeId={activeNodeId || selectedNodeId || ''}
                  columnName={column}
                />
              )}
              <Button
                onClick={() => {
                  onRemoveGroupByColumn(index);
                }}
                variant="destructive"
                size="sm"
                disabled={inputsDisabled}
              >
                <Trash2 className="h-4 w-4" />
                Remove
              </Button>
            </div>
          ))}
        </div>

        <AdvancedSection>
          <SequentialReferencePanel
            {...reference}
            workspaceId={currentWorkspaceId ?? null}
            activeNodeId={activeNodeId ?? ''}
            disabled={inputsDisabled}
          />
        </AdvancedSection>
      </div>
    </>
  );
}
