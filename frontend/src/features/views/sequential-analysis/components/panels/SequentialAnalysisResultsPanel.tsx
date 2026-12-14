import React from 'react';
import { Download } from 'lucide-react';

import HelpIcon from '@/components/help/HelpIcon';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';

import { SequentialChart } from '../SequentialChart';
import {
  SEQUENTIAL_SCALE_LABELS,
  type ChartTypeOption,
  type SequentialChartModel,
  type SequentialOrientation,
  type SequentialScale,
  type SequentialXAxisType,
} from '../../hooks/sequentialChartModel';

/** Show as lists its options in this order, the unavailable ones left out. */
const SCALE_ORDER = Object.keys(SEQUENTIAL_SCALE_LABELS) as SequentialScale[];

export interface SequentialAnalysisResultsPanelProps {
  resultsSummary: string;
  model: SequentialChartModel;
  minimumGroupCount: number;
  onMinimumGroupCountChange: (value: number) => void;
  onChartTypeChange: (value: ChartTypeOption) => void;
  onXAxisTypeChange: (value: SequentialXAxisType) => void;
  onScaleChange: (value: SequentialScale) => void;
  onOrientationChange: (value: SequentialOrientation) => void;
  /** Show values: each side-by-side bar's value at its tip. */
  showValues: boolean;
  onShowValuesChange: (value: boolean) => void;
  onDownloadClick: () => void;
  onAddToWorkspace: () => void;
  addToWorkspaceDisabled: boolean;
  dataResetKey: string;

  onToggleGroupIndices: (groupIndices: readonly number[]) => void;
  /** Saves a colour chosen on the legend for a group, by its name (issue 557). */
  onGroupColorChange?: (label: string, color: string) => void;
  onUncasedChange: (value: boolean) => void;
  onPeriodClick: (index: number, shiftHeld: boolean) => void;
  onClearSelection: () => void;
  containerRef: React.RefObject<HTMLDivElement | null>;
}

/**
 * Rendered by: `SequentialAnalysisFeature` as the Trends result card. It reads
 * summary, counts, chart, legend, and selection metadata from one canonical
 * `SequentialChartModel`, while keeping chart-type/axis interactions outside
 * the pure model.
 */
export function SequentialAnalysisResultsPanel({
  resultsSummary,
  model,
  minimumGroupCount,
  onMinimumGroupCountChange,
  onChartTypeChange,
  onXAxisTypeChange,
  onScaleChange,
  onOrientationChange,
  showValues,
  onShowValuesChange,
  onDownloadClick,
  onAddToWorkspace,
  addToWorkspaceDisabled,
  dataResetKey,
  onToggleGroupIndices,
  onGroupColorChange,
  onUncasedChange,
  onPeriodClick,
  onClearSelection,
  containerRef,
}: SequentialAnalysisResultsPanelProps) {
  const isCategoryAxis = model.summary.columnType === 'category';
  const showValuesId = React.useId();
  const listedScales = SCALE_ORDER.filter(
    (scale) => model.availableScales.includes(scale) || model.disabledScales[scale] !== undefined,
  );

  return (
    <Card className="mt-6">
      <CardHeader className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
        <div>
          <CardTitle data-guidance="trends-results" className="flex items-center gap-2">
            Trends Results
            <HelpIcon
              targetKey="analysis.sequential-analysis.results"
              label="Trends results"
              tooltip={`${resultsSummary}. Review the chart, summaries, and adjust chart type.`}
            />
          </CardTitle>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button type="button" disabled={addToWorkspaceDisabled} onClick={onAddToWorkspace}>
            Add to Project
          </Button>
        </div>
      </CardHeader>
      <CardContent className="space-y-4">
        <SequentialChart
          model={model}
          minimumGroupCount={minimumGroupCount}
          onMinimumGroupCountChange={onMinimumGroupCountChange}
          showValues={showValues}
          onToggleGroupIndices={onToggleGroupIndices}
          onGroupColorChange={onGroupColorChange}
          onUncasedChange={onUncasedChange}
          onPeriodClick={onPeriodClick}
          onClearSelection={onClearSelection}
          dataResetKey={dataResetKey}
          containerRef={containerRef}
          toolbarStart={
            <>
              {/* Each label and its menu are one group, so they stay together
                  when the controls wrap in a narrow pane. */}
              <div className="flex shrink-0 items-center gap-2">
                <span className="shrink-0 text-body text-description">Chart</span>
                <Select
                  value={model.chartType}
                  onValueChange={(value) => {
                    onChartTypeChange(value as ChartTypeOption);
                  }}
                >
                  <SelectTrigger className="w-36 shrink-0 text-body" aria-label="Chart">
                    <SelectValue placeholder="Select chart" />
                  </SelectTrigger>
                  <SelectContent>
                    {/* A category axis has no order in time, so only bars (issue 318). */}
                    {isCategoryAxis ? null : <SelectItem value="line">Line</SelectItem>}
                    <SelectItem value="bar">Bars</SelectItem>
                    <SelectItem value="stacked-bar">Stacked bars</SelectItem>
                    {isCategoryAxis ? null : <SelectItem value="area">Area</SelectItem>}
                  </SelectContent>
                </Select>
              </div>
              {/* Horizontal bars suit long category labels; a time or number
                  axis stays across. */}
              {model.supportsOrientation ? (
                <div className="flex shrink-0 items-center gap-2">
                  <span className="shrink-0 text-body text-description">Orientation</span>
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <span className="shrink-0">
                        <Select
                          value={model.orientation}
                          onValueChange={(value) => {
                            onOrientationChange(value as SequentialOrientation);
                          }}
                        >
                          <SelectTrigger
                            className="w-32 shrink-0 text-body"
                            aria-label="Orientation"
                          >
                            <SelectValue placeholder="Orientation" />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="vertical">Vertical</SelectItem>
                            <SelectItem value="horizontal">Horizontal</SelectItem>
                          </SelectContent>
                        </Select>
                      </span>
                    </TooltipTrigger>
                    <TooltipContent>
                      Horizontal bars list the values down the side, each label on its own line.
                    </TooltipContent>
                  </Tooltip>
                </div>
              ) : null}
              {model.chartType === 'bar' ? (
                <Tooltip>
                  <TooltipTrigger asChild>
                    <label
                      htmlFor={showValuesId}
                      className="flex shrink-0 items-center gap-2 text-body text-description"
                    >
                      <Checkbox
                        id={showValuesId}
                        checked={showValues}
                        onCheckedChange={(checked) => {
                          onShowValuesChange(checked === true);
                        }}
                      />
                      <span>Show values</span>
                    </label>
                  </TooltipTrigger>
                  <TooltipContent>
                    Each bar's value at its end. Values that would overlap are left out.
                  </TooltipContent>
                </Tooltip>
              ) : null}
              {isCategoryAxis ? null : (
                <div className="flex shrink-0 items-center gap-2">
                  <span className="flex shrink-0 items-center gap-1 text-body text-description">
                    Spacing
                    <HelpIcon
                      targetKey="analysis.sequential-analysis.spacing"
                      label="About Spacing"
                      tooltip="Even: same width per period, empty ones hidden. To scale: real time, with gaps."
                      className="size-5 shrink-0 text-description"
                    />
                  </span>
                  <Select
                    value={model.xAxisType}
                    onValueChange={(value) => {
                      onXAxisTypeChange(value as SequentialXAxisType);
                    }}
                  >
                    <SelectTrigger className="w-56 shrink-0 text-body" aria-label="Spacing">
                      <SelectValue placeholder="Spacing" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="category">Even (hide empty periods)</SelectItem>
                      <SelectItem value="number">To scale (show gaps)</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              )}
              {/* Show as: counts, composition (two or more groups that meet the
                  minimum group count, issue 219), % of group (side-by-side
                  bars of a grouped result; listed but disabled with other
                  charts; % of all rows with any chart when nothing is
                  grouped), or a rate against the reference Data Block the
                  result was run with. */}
              {listedScales.length > 1 ? (
                <div className="flex shrink-0 items-center gap-2">
                  <span className="flex shrink-0 items-center gap-1 text-body text-description">
                    Show as
                    <HelpIcon
                      targetKey="analysis.sequential-analysis.show-as"
                      label="About Show as"
                      tooltip="Row count: the rows in each period. Composition: each group's share of its period. % of group: each group's share of its own rows, with Bars; with no groups, % of all rows. Per million words and % of reference rows: rates against the reference Data Block."
                      className="size-5 shrink-0 text-description"
                    />
                  </span>
                  <Select
                    value={model.scale}
                    onValueChange={(value) => {
                      onScaleChange(value as SequentialScale);
                    }}
                  >
                    <SelectTrigger className="w-56 shrink-0 text-body" aria-label="Show as">
                      <SelectValue placeholder="Show as" />
                    </SelectTrigger>
                    <SelectContent>
                      {listedScales.map((scale) => {
                        const reason = model.disabledScales[scale];
                        return (
                          <SelectItem key={scale} value={scale} disabled={reason !== undefined}>
                            {model.scaleLabels[scale]}
                            {reason ? <span className="text-description"> ({reason})</span> : null}
                          </SelectItem>
                        );
                      })}
                    </SelectContent>
                  </Select>
                </div>
              ) : null}
              <Button
                variant="outline"
                size="icon"
                className="size-control-sm shrink-0"
                aria-label="Download chart"
                onClick={onDownloadClick}
              >
                <Download className="h-4 w-4" />
              </Button>
            </>
          }
        />
      </CardContent>
    </Card>
  );
}
