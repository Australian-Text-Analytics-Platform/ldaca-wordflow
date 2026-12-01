import {
  AdvancedParameters,
  useAdvancedParameters,
} from '@/features/tools/common/components/AdvancedParameters';
import type { ReactNode } from 'react';
import { AlertCircle, Loader2, Plus, Shuffle } from 'lucide-react';

import HelpIcon from '@/components/help/HelpIcon';
import { Button } from '@/components/ui/button';
import { DisabledReasonTooltip } from '@/components/ui/disabled-reason-tooltip';
import { Card, CardContent, CardFooter, CardHeader, CardTitle } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { PreviewTable } from '../components/PreviewTable';
import { SubTabActivityTag } from '../components/SubTabActivityTag';
import { acceptPlaceholderOnTab } from '@/features/tools/common/placeholderTabFill';
import { useSliceSubTab, type SliceSubTabProps } from './hooks/useSliceSubTab';

type SliceSubTabComponentProps = SliceSubTabProps & {
  renderNodeInputsPanel?: () => ReactNode;
};

/**
 * Re-keys the Sample Rows tab when the selected node changes. This lets the
 * inner form reset naturally for each source data block.
 * Rendered by `DataPreprocessingFeature`; it composes the slice form and `PreviewTable`.
 */
export function SliceSubTab(props: SliceSubTabComponentProps) {
  const selectedNodeLabel = props.selectedNode?.name ?? props.selectedNodeId ?? '';
  const selectedNodeKey = `${props.selectedNodeId ?? ''}:${selectedNodeLabel}`;

  return <SliceSubTabContent key={selectedNodeKey} {...props} />;
}

/**
 * Renders the Sample Rows tab UI around `useSliceSubTab` state for slice and
 * random-sample modes.
 * Rendered by `SliceSubTab` to keep form markup separate from hook wiring.
 * Flow: render slice/random-sample controls from hook state, show mode-specific fields and
 * preview table, then expose apply actions.
 */
function SliceSubTabContent(props: SliceSubTabComponentProps) {
  const { renderNodeInputsPanel } = props;
  const {
    form,
    inlineError,
    hasSelection,
    isBusy,
    applyDisabled,
    applyDisabledReason,
    applySlice,
    preview,
    showActivityTag,
  } = useSliceSubTab(props);

  const advanced = useAdvancedParameters({
    configured: form.noRandomSeed || form.randomSeedInput !== '0',
    error:
      form.mode === 'random_sample' &&
      !form.noRandomSeed &&
      (form.randomSeedInput.trim() === '' ||
        !Number.isInteger(Number(form.randomSeedInput)) ||
        Number(form.randomSeedInput) < 0)
        ? 'Enter a valid random seed in Advanced.'
        : undefined,
  });
  return (
    <div className="space-y-4">
      <Card>
        <CardHeader className="space-y-0 pb-4">
          <div className="flex flex-col gap-2 md:flex-row md:items-start md:justify-between">
            <div>
              <CardTitle className="flex items-center gap-2">
                <Shuffle className="h-5 w-5" />
                Sample a Data Block
                <HelpIcon
                  targetKey="preprocessing.slice.tab"
                  label="Sample sub-tab overview"
                  tooltip="Take a random sample or a consecutive range of rows."
                />
              </CardTitle>
            </div>
            <SubTabActivityTag active={showActivityTag} verb="Running" />
          </div>
        </CardHeader>
        <CardContent className="space-y-4 pt-0">
          {renderNodeInputsPanel?.()}

          <Tabs
            value={form.mode}
            onValueChange={(value) => {
              form.setMode(value as 'slice' | 'random_sample');
            }}
          >
            <TabsList>
              <TabsTrigger value="random_sample" disabled={!hasSelection}>
                Random sample
              </TabsTrigger>
              <TabsTrigger value="slice" disabled={!hasSelection}>
                Row range
              </TabsTrigger>
            </TabsList>

            <TabsContent value="slice" className="mt-4 space-y-3">
              <p className="text-description">
                Take consecutive rows starting at the chosen row. Leave Length blank to take the
                remaining rows.
              </p>
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-2">
                  <div className="flex items-center gap-2">
                    <Label htmlFor="slice-offset">Start row</Label>
                    <HelpIcon targetKey="preprocessing.slice.offset" label="Start row" />
                  </div>
                  <Input
                    id="slice-offset"
                    type="number"
                    min={0}
                    value={form.offsetInput}
                    onChange={(event) => {
                      form.setOffsetInput(event.target.value);
                    }}
                    disabled={!hasSelection}
                  />
                  <p className="text-label-secondary text-description">0 means the first row.</p>
                </div>
                <div className="space-y-2">
                  <div className="flex items-center gap-2">
                    <Label htmlFor="slice-length">Length</Label>
                    <HelpIcon targetKey="preprocessing.slice.length" label="Row range length" />
                  </div>
                  <Input
                    id="slice-length"
                    type="number"
                    min={1}
                    value={form.lengthInput}
                    onChange={(event) => {
                      form.setLengthInput(event.target.value);
                    }}
                    onBlur={form.onLengthBlur}
                    disabled={!hasSelection}
                    placeholder="Number of rows to include"
                  />
                  <p className="text-label-secondary text-description">
                    Number of rows to include from the offset.
                  </p>
                </div>
              </div>
            </TabsContent>

            <TabsContent value="random_sample" className="mt-4 space-y-3">
              <p className="text-description">
                Pick a random fraction or number of rows from the Data Block.
              </p>
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-2">
                  <Label htmlFor="sample-fraction">Fraction / Count</Label>
                  <Input
                    id="sample-fraction"
                    type="number"
                    min={0}
                    step="any"
                    value={form.sampleSizeInput}
                    onChange={(event) => {
                      form.setSampleSizeInput(event.target.value);
                    }}
                    disabled={!hasSelection}
                    placeholder="e.g. 0.4 for 40% or 100 for 100 rows"
                  />
                  <p className="text-label-secondary text-description">
                    Fraction (0–1) for proportional sampling, or an integer ≥ 1 for an absolute row
                    count.
                  </p>
                  {form.sampleSizeHint && (
                    <p className="text-label-secondary text-error">{form.sampleSizeHint}</p>
                  )}
                </div>
                <AdvancedParameters {...advanced} className="col-span-full">
                  <div className="space-y-2">
                    <Label htmlFor="sample-random-seed">Random seed</Label>
                    <div className="flex items-center gap-2">
                      <Input
                        id="sample-random-seed"
                        type="number"
                        min={0}
                        step="1"
                        value={form.randomSeedInput}
                        onChange={(event) => {
                          form.setRandomSeedInput(event.target.value);
                        }}
                        disabled={!hasSelection || form.noRandomSeed}
                        placeholder={form.noRandomSeed ? 'No seed' : 'Seed'}
                        className="w-28"
                      />
                      <Checkbox
                        id="no-random-seed"
                        checked={form.noRandomSeed}
                        onCheckedChange={(checked) => {
                          form.setNoRandomSeed(checked === true);
                        }}
                        disabled={!hasSelection}
                      />
                      <Label
                        htmlFor="no-random-seed"
                        className="text-body font-normal text-description whitespace-nowrap"
                      >
                        No Random Seed
                      </Label>
                    </div>
                    <p className="text-label-secondary text-description">
                      Seeded parallel sampling can vary. Preview and Apply run separately.
                      Materialise the resulting View from the graph menu to keep a fixed sample.
                    </p>
                  </div>
                </AdvancedParameters>
              </div>
            </TabsContent>
          </Tabs>
        </CardContent>
        <CardFooter
          data-guidance-stage={!applyDisabled ? 'followup' : undefined}
          className="flex flex-wrap items-center gap-3 border-t border-surface-border bg-panel/20 py-4"
        >
          <div className="flex min-w-0 flex-[1_1_20rem] flex-wrap items-center gap-2">
            <Label htmlFor="slice-new-node-name" className="shrink-0">
              New data block name
            </Label>
            <HelpIcon targetKey="preprocessing.slice.new-node-name" label="Sample output name" />
            <Input
              id="slice-new-node-name"
              type="text"
              value={form.newNodeName}
              onChange={(event) => {
                form.setNewNodeName(event.target.value);
              }}
              onKeyDown={(event) => {
                acceptPlaceholderOnTab({
                  event,
                  value: form.newNodeName,
                  setValue: form.setNewNodeName,
                });
              }}
              placeholder={form.newNodeNamePlaceholder}
              disabled={!hasSelection}
              className="min-w-32 flex-1"
            />
          </div>
          {inlineError && (
            <div className="flex items-center gap-2 text-body text-error">
              <AlertCircle className="h-4 w-4" />
              <span>{inlineError}</span>
            </div>
          )}
          <DisabledReasonTooltip reason={applyDisabledReason}>
            <Button
              data-guidance-stage="action"
              size="sm"
              onClick={() => {
                void applySlice();
              }}
              disabled={applyDisabled}
              className="shrink-0"
            >
              {isBusy ? (
                <>
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                  Adding to project…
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

      <PreviewTable
        base={props.projectBase ?? undefined}
        title={
          <span className="flex items-center gap-2">
            Preview output rows
            <HelpIcon targetKey="preprocessing.common.preview" label="Preview table" />
          </span>
        }
        description="Review rows returned by the current slice or random sample configuration before adding to the project."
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
        documentColumn={props.selectedNode?.document ?? undefined}
        onPageSizeChange={preview.onPageSizeChange}
        onPageChange={preview.onPageChange}
      />
    </div>
  );
}
