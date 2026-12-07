import type { ReactNode } from 'react';
import { Loader2, Merge, Plus, TriangleAlert } from 'lucide-react';

import HelpIcon from '@/components/help/HelpIcon';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardFooter, CardHeader, CardTitle } from '@/components/ui/card';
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
import { DisabledReasonTooltip } from '@/components/ui/disabled-reason-tooltip';
import { PreviewTable } from '../components/PreviewTable';
import { SubTabActivityTag } from '../components/SubTabActivityTag';
import { acceptPlaceholderOnTab } from '@/features/views/common/placeholderTabFill';
import { JOIN_TYPE_OPTIONS, type JoinType } from '../types';
import {
  useJoinSubTab,
  type JoinMatchSummary,
  type JoinPairRow,
  type JoinSubTabProps,
  type UseJoinSubTabResult,
} from './hooks/useJoinSubTab';

/**
 * The match summary above the preview (issue 542): how many rows of each
 * Data Block found a match and how many rows the join will give. It stands
 * out when no row matches at all, which a Left join otherwise hides behind
 * a table of empty cells.
 */
function MatchSummaryLine({ summary }: { summary: JoinMatchSummary }) {
  if (summary.status === 'none') return null;
  if (summary.status !== 'ready') {
    return (
      <p role="status" className="text-body text-description">
        {summary.status === 'counting' ? 'Counting matches…' : 'The matches could not be counted.'}
      </p>
    );
  }
  return (
    <p
      role="status"
      className={
        summary.nothingMatches
          ? 'flex items-start gap-2 rounded-md border border-warning bg-warning-background px-3 py-2 text-body text-foreground'
          : 'text-body text-foreground'
      }
    >
      {summary.nothingMatches ? (
        <TriangleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
      ) : null}
      <span>{summary.sentences.join(' ')}</span>
    </p>
  );
}

type JoinSubTabComponentProps = JoinSubTabProps & {
  renderNodeInputsPanel?: () => ReactNode;
};

/**
 * One pair of columns as four cells of the pairs grid: the left column, an
 * equals sign, the right column, and Remove for every pair past the first.
 * A pair whose columns cannot match says why on the line below.
 */
function JoinPairFields({
  row,
  index,
  pairs,
}: {
  row: JoinPairRow;
  index: number;
  pairs: UseJoinSubTabResult['pairs'];
}) {
  const number = String(index + 1);
  return (
    <>
      <SearchableSelect
        options={row.leftOptions}
        value={row.left}
        onChange={(column) => {
          pairs.setColumn(index, 'left', column);
        }}
        placeholder="Choose a column"
        ariaLabel={`Pair ${number}: column of ${pairs.leftName}`}
        triggerClassName="w-full min-w-0"
      />
      <span aria-hidden="true" className="text-description">
        =
      </span>
      <SearchableSelect
        options={row.rightOptions}
        value={row.right}
        onChange={(column) => {
          pairs.setColumn(index, 'right', column);
        }}
        placeholder="Choose a column"
        ariaLabel={`Pair ${number}: column of ${pairs.rightName}`}
        triggerClassName="w-full min-w-0"
      />
      {row.removable ? (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          aria-label={`Remove pair ${number}`}
          onClick={() => {
            pairs.remove(index);
          }}
        >
          Remove
        </Button>
      ) : (
        <span />
      )}
      {row.mismatch ? (
        <p role="alert" className="col-span-4 text-body text-error">
          {row.mismatch}
        </p>
      ) : null}
    </>
  );
}

/**
 * Renders the Join preprocessing tab. It consumes `useJoinSubTab` for
 * two-node selection state, preview data, and apply behavior.
 * Rendered by `DataPreprocessingFeature`; `useJoinSubTab` supplies its model.
 * Flow: consume join hook sections, render the Data Blocks, the pairs of
 * columns to match, join type controls, preview results, and apply state in
 * one tab surface.
 */
export function JoinSubTab(props: JoinSubTabComponentProps) {
  const { renderNodeInputsPanel } = props;
  const {
    joinType,
    setJoinType,
    joinNewNodeName,
    setJoinNewNodeName,
    joinNamePlaceholder,
    pairs,
    matchSummary,
    preview,
    apply,
    showActivityTag,
  } = useJoinSubTab(props);

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader className="space-y-0 pb-4">
          <div className="flex flex-col gap-2 md:flex-row md:items-start md:justify-between">
            <div>
              <CardTitle className="flex items-center gap-2">
                <Merge className="h-5 w-5" />
                Join two Data Blocks
                <HelpIcon
                  targetKey="preprocessing.join.tab"
                  label="About Join"
                  tooltip="Combine two Data Blocks using matching columns."
                />
              </CardTitle>
            </div>
            <SubTabActivityTag active={showActivityTag} verb="Joining" />
          </div>
        </CardHeader>
        <CardContent className="space-y-4 pt-0">
          {renderNodeInputsPanel?.()}

          {/* One row per pair of columns: the row is the pairing, so columns
              with different names need no order (issue 541). */}
          {pairs.available ? (
            <div role="group" aria-label="Columns to match" className="space-y-2">
              <div className="flex items-center gap-2">
                <span className="text-body font-medium">Match rows where</span>
                <HelpIcon
                  targetKey="preprocessing.join.column"
                  label="About the columns to match"
                  tooltip="Rows match when every pair of columns below holds the same value."
                />
              </div>
              <div className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)_auto] items-center gap-x-2 gap-y-1.5">
                <span
                  className="truncate text-label-secondary text-description"
                  title={pairs.leftName}
                >
                  {pairs.leftName}
                </span>
                <span />
                <span
                  className="truncate text-label-secondary text-description"
                  title={pairs.rightName}
                >
                  {pairs.rightName}
                </span>
                <span />
                {pairs.rows.map((row, index) => (
                  // Pairs have no identity beyond their place in the list.
                  <JoinPairFields key={index} row={row} index={index} pairs={pairs} />
                ))}
              </div>
              <Button type="button" variant="outline" size="sm" onClick={pairs.add}>
                <Plus className="mr-2 h-4 w-4" />
                Add another pair of columns
              </Button>
              {pairs.multiplyNote ? (
                <p
                  role="note"
                  className="flex items-start gap-2 rounded-md border border-warning bg-warning-background px-3 py-2 text-body text-foreground"
                >
                  <TriangleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
                  <span>{pairs.multiplyNote}</span>
                </p>
              ) : null}
            </div>
          ) : null}

          {/* One row: label, selector, and what the chosen type keeps (issue 179). */}
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <div className="flex shrink-0 items-center gap-2">
              <Label htmlFor="join-type">Join type</Label>
              <HelpIcon targetKey="preprocessing.join.join-type" label="Join type selector" />
            </div>
            <Select
              value={joinType}
              onValueChange={(value) => {
                setJoinType(value as JoinType);
              }}
            >
              <SelectTrigger
                id="join-type"
                className="w-44 shrink-0"
                aria-describedby="join-type-description"
              >
                <SelectValue placeholder="Select join type" />
              </SelectTrigger>
              <SelectContent>
                {JOIN_TYPE_OPTIONS.map((option) => (
                  <SelectItem key={option.value} value={option.value}>
                    {option.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <p
              id="join-type-description"
              className="min-w-48 flex-1 text-label-secondary text-description"
            >
              {JOIN_TYPE_OPTIONS.find((option) => option.value === joinType)?.description}
            </p>
          </div>
        </CardContent>
        <CardFooter className="flex items-center gap-3 border-t pt-4">
          <div className="flex flex-1 items-center gap-2">
            <Label htmlFor="join-new-node-name" className="shrink-0">
              New Data Block name
            </Label>
            <HelpIcon targetKey="preprocessing.join.new-node-name" label="Join output name" />
            <Input
              id="join-new-node-name"
              value={joinNewNodeName}
              placeholder={joinNamePlaceholder}
              onChange={(event) => {
                setJoinNewNodeName(event.target.value);
              }}
              onKeyDown={(event) => {
                acceptPlaceholderOnTab({
                  event,
                  value: joinNewNodeName,
                  setValue: setJoinNewNodeName,
                });
              }}
              autoComplete="off"
              className="min-w-0 flex-1"
            />
          </div>
          <DisabledReasonTooltip reason={apply.disabledReason}>
            <Button
              type="button"
              size="sm"
              onClick={() => {
                void apply.run();
              }}
              disabled={apply.disabled}
              className="shrink-0"
            >
              {apply.isBusy ? (
                <>
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                  Adding…
                </>
              ) : (
                <>
                  <Plus className="mr-2 h-4 w-4" />
                  Add to Project
                </>
              )}
            </Button>
          </DisabledReasonTooltip>
          <HelpIcon targetKey="preprocessing.common.apply-button" label="About Add to Project" />
        </CardFooter>
      </Card>

      <div className="space-y-3">
        <PreviewTable
          summary={<MatchSummaryLine summary={matchSummary} />}
          title={
            <span className="flex items-center gap-2">
              Preview join output
              <HelpIcon targetKey="preprocessing.common.preview" label="Preview table" />
            </span>
          }
          description="Inspect a sample of the joined rows before creating the Data Block."
          columns={preview.columns}
          data={preview.data}
          pagination={preview.pagination}
          loading={preview.loading}
          error={preview.error}
          ready={preview.ready}
          readyMessage={preview.readyMessage}
          page={preview.page}
          pageSize={preview.pageSize}
          onPageSizeChange={preview.onPageSizeChange}
          onPageChange={preview.onPageChange}
        />
      </div>
    </div>
  );
}
