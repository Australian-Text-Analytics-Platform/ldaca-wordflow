import type { ReactNode } from 'react';
import { Loader2, Merge, Plus } from 'lucide-react';

import HelpIcon from '@/components/help/HelpIcon';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardFooter, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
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
import { acceptPlaceholderOnTab } from '@/features/tools/common/placeholderTabFill';
import { JOIN_TYPE_OPTIONS, type JoinType } from '../types';
import { useJoinSubTab, type JoinSubTabProps } from './hooks/useJoinSubTab';

type JoinSubTabComponentProps = JoinSubTabProps & {
  renderNodeInputsPanel?: () => ReactNode;
};

/**
 * Renders the Join preprocessing tab. It consumes `useJoinSubTab` for
 * two-node selection state, preview data, and apply behavior.
 * Rendered by `DataPreprocessingFeature`; `useJoinSubTab` supplies its model.
 * Flow: consume join hook sections, render node/column selection, join type controls, preview
 * results, and apply state in one tab surface.
 */
export function JoinSubTab(props: JoinSubTabComponentProps) {
  const { renderNodeInputsPanel } = props;
  const {
    joinType,
    setJoinType,
    joinNewNodeName,
    setJoinNewNodeName,
    joinNamePlaceholder,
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
                Configure Join
                <HelpIcon
                  targetKey="preprocessing.join.tab"
                  label="Join sub-tab overview"
                  tooltip="Combine up to two data blocks using matching columns."
                />
              </CardTitle>
            </div>
            <SubTabActivityTag active={showActivityTag} verb="Joining" />
          </div>
        </CardHeader>
        <CardContent className="space-y-4 pt-0">
          {renderNodeInputsPanel?.()}

          <div className="grid gap-4 md:grid-cols-2">
            <div className="space-y-2">
              <div className="flex items-center gap-2">
                <Label htmlFor="join-type">Join type</Label>
                <HelpIcon targetKey="preprocessing.join.join-type" label="Join type selector" />
              </div>
              <Select
                value={joinType}
                onValueChange={(value) => {
                  setJoinType(value as JoinType);
                }}
              >
                <SelectTrigger id="join-type">
                  <SelectValue placeholder="Select join type">
                    {JOIN_TYPE_OPTIONS.find((option) => option.value === joinType)?.label}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  {JOIN_TYPE_OPTIONS.map((option) => (
                    <SelectItem key={option.value} value={option.value}>
                      <span>
                        {option.label} — {option.description}
                      </span>
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
        </CardContent>
        <CardFooter
          data-guidance-stage={!apply.disabled ? 'followup' : undefined}
          className="flex flex-wrap items-center gap-3 border-t pt-4"
        >
          <div className="flex min-w-0 flex-[1_1_20rem] flex-wrap items-center gap-2">
            <Label htmlFor="join-new-node-name" className="shrink-0">
              New data block name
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
              className="min-w-32 flex-1"
            />
          </div>
          <DisabledReasonTooltip reason={apply.disabledReason}>
            <Button
              data-guidance-stage="action"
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
                  Joining…
                </>
              ) : (
                <>
                  <Plus className="mr-2 h-4 w-4" />
                  Add to Project
                </>
              )}
            </Button>
          </DisabledReasonTooltip>
          <HelpIcon targetKey="preprocessing.common.apply-button" label="Apply action" />
        </CardFooter>
      </Card>

      <div className="space-y-3">
        {joinType === 'cross' && preview.ready && (
          <div className="rounded-md border border-warning/50 bg-warning-background/60 p-3 text-label-secondary text-warning">
            Cross joins can create very large outputs. The preview only displays {preview.pageSize}{' '}
            rows at a time.
          </div>
        )}

        <PreviewTable
          base={props.projectBase ?? undefined}
          title={
            <span className="flex items-center gap-2">
              Preview join output
              <HelpIcon targetKey="preprocessing.common.preview" label="Preview table" />
            </span>
          }
          description="Inspect a page of the joined rows. Multiple matches for a key produce multiple output rows; a join can contain more rows than either input."
          columns={preview.columns}
          schema={preview.schema}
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
