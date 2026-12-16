import { ResultChartFit, ResultFrame } from '@/features/views/common/components/ResultFrame';
import { NudgeCard } from '@/features/nudges/NudgeCard';
import { NUDGE_TARGETS } from '@/features/nudges/nudges';
import HelpIcon from '@/components/help/HelpIcon';
import React from 'react';

import { MultiSeriesChart } from '@/features/views/common/components/MultiSeriesChart';
import { FilterableSeriesControls } from '@/features/views/common/components/FilterableSeriesControls';
import { Input } from '@/components/ui/input';
import {
  minimumGroupCountTooltip,
  referenceNote,
  type SequentialReferenceSummary,
  type SequentialChartModel,
} from '../hooks/sequentialChartModel';
import { portableFormatter } from '@/lib/chartHtml/portableFormatter';

interface SequentialChartProps {
  model: SequentialChartModel;
  onToggleGroupIndices: (groupIndices: readonly number[]) => void;
  /** Saves a colour chosen on the legend for a group, by its name (issue 557). */
  onGroupColorChange?: (label: string, color: string) => void;
  onUncasedChange: (value: boolean) => void;
  minimumGroupCount: number;
  onMinimumGroupCountChange: (value: number) => void;
  /** Show values: each side-by-side bar's value at its tip. */
  showValues?: boolean;
  onPeriodClick: (index: number, shiftHeld: boolean) => void;
  onClearSelection: () => void;
  dataResetKey: string;
  toolbarStart?: React.ReactNode;
  containerRef?: React.RefObject<HTMLDivElement | null>;
}

const CHART_HEIGHT_PX = 400;
const TRENDS_LEGEND_HELP = {
  targetKey: 'analysis.sequential-analysis.legend',
  tooltip:
    'Rows in each group and their share of all groups, hidden ones too. Click an entry to hide or show it.',
};

/**
 * Renders the chart and interaction controls from a canonical Sequential model.
 *
 * Rendered by: `SequentialAnalysisResultsPanel`. The pure model already owns
 * row/axis/series/legend shaping; this component only binds ECharts selection,
 * legend clicks, resize container identity, and chart selection controls.
 */

/** The note under a rate chart, with the Group By columns the reference lacks in bold. */
function referenceNoteText(reference: SequentialReferenceSummary, rows: boolean) {
  const note = referenceNote(reference, rows);
  if (!note.missing) return note.divides;
  return (
    <>
      {note.divides} <strong>{note.missing.columns}</strong>
      {note.missing.effect}
    </>
  );
}

export function SequentialChart({
  model,
  onToggleGroupIndices,
  onGroupColorChange,
  onUncasedChange,
  minimumGroupCount,
  onMinimumGroupCountChange,
  showValues = false,
  onPeriodClick,
  onClearSelection,
  dataResetKey,
  toolbarStart,
  containerRef,
}: SequentialChartProps) {
  const minimumGroupCountId = React.useId();
  // A refreshed result can invalidate indices held by the interaction hook.
  // Keep Clear enabled for that stale state even though the model deliberately
  // excludes invalid indices from rendering.
  const hasSelection = model.selection.selectedCount > 0 || model.selection.hasInvalidSelection;
  const allGroupsFiltered =
    model.groupFilter.totalGroupCount > 0 &&
    model.groupFilter.filteredGroupCount === model.groupFilter.totalGroupCount;
  if (!model.chartData.length) {
    return (
      <div className="flex h-40 items-center justify-center rounded-md border border-dashed border-surface-border-foreground/30 text-body text-description">
        {model.status === 'malformed'
          ? 'This Trends result is damaged and has nothing to chart. Run it again.'
          : 'No Trends data available. Adjust your configuration and try again.'}
      </div>
    );
  }

  return (
    <div ref={containerRef}>
      {model.status === 'malformed' ? (
        <div className="mb-3 rounded-md border border-warning bg-warning-background px-3 py-2 text-body text-foreground">
          Some malformed result rows were ignored ({String(model.diagnostics.length)} issue
          {model.diagnostics.length === 1 ? '' : 's'}).
        </div>
      ) : null}
      {allGroupsFiltered ? (
        <div className="flex h-40 items-center justify-center rounded-md border border-dashed border-surface-border-foreground/30 px-4 text-center text-body text-description">
          No groups meet the minimum group count of {String(model.groupFilter.minimumCount)}. Lower
          the filter to show groups.
        </div>
      ) : (
        <ResultFrame storageKey="trends.chart" minHeight={240}>
          {(frameHeight) => (
            <ResultChartFit frameHeight={frameHeight} fallbackHeight={CHART_HEIGHT_PX}>
              {(chartHeight) => (
                <MultiSeriesChart
                  data={model.axisData}
                  xKey={model.xKey}
                  series={model.series}
                  chartType={model.chartType}
                  xAxis={model.xAxis}
                  height={chartHeight}
                  overviewValue={model.overviewValue}
                  orientation={model.orientation}
                  valueLabel={showValues ? model.valueLabel : undefined}
                  tooltip={{
                    labelFormatter: model.tooltip.labelFormatter,
                    valueFormatter: model.tooltip.valueFormatter,
                  }}
                  yAxis={{
                    // Trends counts rows: documents for a corpus, matches for a
                    // Concordance Data Block (issue 346).
                    name: model.axisName,
                    nameLocation: 'end',
                    nameGap: 8,
                    nameTextStyle: {
                      color: 'var(--vscode-charts-foreground)',
                      align: 'left',
                    },
                    ...(model.scale === 'composition' ||
                    model.scale === 'percent-of-group' ||
                    model.scale === 'percent-of-rows'
                      ? {
                          min: 0,
                          // Stacked areas and bars of every group reach 100%.
                          ...(model.scale === 'composition' &&
                          (model.chartType === 'area' || model.chartType === 'stacked-bar')
                            ? { max: 100 }
                            : {}),
                          axisLabel: {
                            formatter: portableFormatter({
                              kind: 'percent',
                              round: false,
                            }),
                          },
                        }
                      : model.scale === 'count'
                        ? // Counts are whole numbers, so no 0.5 ticks on small counts.
                          { minInterval: 1 }
                        : { min: 0 }),
                  }}
                  selection={{
                    selectedIndices: model.selection.selectedIndices,
                    onSelect: onPeriodClick,
                    hint: 'Click a period to select it, click it again to deselect it, and Shift-click another period to select every period in between.',
                  }}
                  ariaLabel="Trends chart"
                  fitBarsLabel="periods"
                  dataResetKey={`${dataResetKey}:${model.chartData
                    .map((row) =>
                      typeof row.__period_key__ === 'string' ? row.__period_key__ : '',
                    )
                    .join('|')}`}
                  toolbarStart={toolbarStart}
                />
              )}
            </ResultChartFit>
          )}
        </ResultFrame>
      )}
      {model.scale === 'composition' && !allGroupsFiltered ? (
        <p className="mt-2 text-label-secondary text-description">
          Each period adds up to 100% across the groups listed below, hidden ones included, so
          hiding a group does not change the others. A period with no rows is left blank.
        </p>
      ) : null}
      {model.scale === 'percent-of-group' && !allGroupsFiltered ? (
        <p className="mt-2 text-label-secondary text-description">
          {model.summary.groupBy.length === 0
            ? 'Each period shows its share of all the rows in the result, so the periods add up to 100%. Zooming does not change any value.'
            : "Each group adds up to 100% across all its periods, so groups of different sizes can be compared. A group's total is its count in the list below; zooming or hiding a group does not change any value."}
        </p>
      ) : null}
      {model.scale !== 'composition' &&
      model.scale !== 'percent-of-group' &&
      model.scale !== 'count' &&
      model.summary.reference &&
      !allGroupsFiltered ? (
        <>
          <p
            className="mt-2 text-label-secondary text-description"
            data-nudge-target={NUDGE_TARGETS.trendsReferenceNote}
          >
            {referenceNoteText(model.summary.reference, model.scale === 'percent-of-rows')} A period
            with no reference total is left blank.
          </p>
          {model.summary.reference.ignoredGroupBy.length > 0 ? (
            <NudgeCard
              id="trends-reference-grouping"
              occurrence={dataResetKey}
              detail={`${referenceNote(model.summary.reference, false).missing?.columns ?? ''}.`}
              className="mt-2"
            />
          ) : null}
        </>
      ) : null}
      <div className="mt-4">
        <FilterableSeriesControls
          items={model.groups.map((group) => ({
            key: group.id,
            color: group.color,
            text: group.legendText,
            label: group.label,
            hidden: group.hidden,
            marker:
              model.chartType === 'line' || model.chartType === 'area' ? model.chartType : 'bar',
          }))}
          ariaLabel="Trends groups"
          legendHelp={TRENDS_LEGEND_HELP}
          uncased={model.uncased}
          onUncasedChange={model.supportsUncased ? onUncasedChange : undefined}
          controlsAfterUncased={
            model.summary.groupBy.length > 0 ? (
              <div className="flex items-center gap-2 text-label-secondary text-foreground">
                <span className="flex shrink-0 items-center gap-1">
                  <label htmlFor={minimumGroupCountId}>Minimum group count</label>
                  {/* Beside the label, not inside it, so a click on the icon
                      opens help and does not move focus to the number. */}
                  <HelpIcon
                    targetKey="analysis.sequential-analysis.minimum-group-count"
                    label="About Minimum group count"
                    tooltip={minimumGroupCountTooltip(minimumGroupCount)}
                    className="size-5 shrink-0 text-description"
                  />
                </span>
                <Input
                  id={minimumGroupCountId}
                  type="number"
                  min="0"
                  step="1"
                  value={minimumGroupCount}
                  className="w-20"
                  onChange={(event) => {
                    onMinimumGroupCountChange(event.currentTarget.valueAsNumber);
                  }}
                />
              </div>
            ) : null
          }
          onClearSelection={onClearSelection}
          clearSelectionDisabled={!hasSelection}
          onToggle={(key) => {
            const group = model.groups.find((candidate) => candidate.id === key);
            if (group) onToggleGroupIndices(group.memberGroupIndices);
          }}
          onColorChange={
            onGroupColorChange
              ? (key, color) => {
                  const group = model.groups.find((candidate) => candidate.id === key);
                  if (group) onGroupColorChange(group.label, color);
                }
              : undefined
          }
        />
      </div>
    </div>
  );
}
