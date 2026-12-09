import { type ReactNode, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Plus, Split, X } from 'lucide-react';
import HelpIcon from '@/components/help/HelpIcon';
import { HintTooltip } from '@/components/ui/hint-tooltip';
import { Label } from '@/components/ui/label';
import { SearchableSelect } from '@/components/ui/searchable-select';
import { distinctValueColumnsQuery } from '@/features/views/common/distinctValueColumns';
import { AdvancedSwitch } from '@/features/views/common/toolMode/AdvancedSwitch';
import { ToolModeContext, type ToolMode } from '@/features/views/common/toolMode/ToolModeContext';
import {
  readToolModeDeviceDefault,
  writeToolModeDeviceDefault,
} from '@/features/views/common/toolMode/toolMode';
import { columnOption } from '@/features/workspace/common/columnTypeOptions';
import { useWorkspaceActions } from '@/features/workspace/common/hooks/useWorkspaceActions';
import { cn } from '@/lib/utils';
import { BuilderToolCard } from '../builder/BuilderToolCard';
import type { BuilderInput } from '../builder/builderTypes';
import { useBuilderSql } from '../builder/useBuilderSql';
import {
  EMPTY_GROUP_KEY,
  type GroupColumnSpec,
  MAX_GROUPS,
  NO_GROUP_COLUMN_REASON,
  SPLIT_BY_HELP,
  SUGGESTED_GROUPS,
  equalRangeCount,
  groupColumnOptions,
  groupsByValues,
} from './splitGroups';
import {
  type GroupName,
  groupBlockName,
  nameGroups,
  pairNameScope,
  pairNamesKept,
  mergeScope,
  withMadeUnder,
  toPairGroups,
  tooManyGroupsMessage,
} from './groupCombine';
import { groupCountSql, groupPairCountSql } from './groupSql';
import { GroupColumnControls } from './GroupColumnControls';
import { GroupRows, ValueChips } from './GroupListEditor';
import {
  type ColumnDraft,
  GROUP_TOOL_MODE,
  type GroupColumn,
  columnGroups,
  columnModel,
  columnSpec,
  draftForColumn,
  newDraft,
  suggestionLimit,
  useColumnRange,
} from './groupColumnModel';

/**
 * Data Builder tool (issue 149): one Filter-derived Data Block per ticked
 * value, date period, or number range of a column.
 *
 * Basic and Advanced (issue 543): Basic asks for the column and a length or
 * size, which the tool suggests from the data; Advanced adds where the ranges
 * start, and a second column (issue 544), whose groups are combined with the
 * first's: one Data Block per combination that has rows. The mode is kept on
 * this device. Basic never uses a setting it hides: what was set under
 * Advanced comes back when it is turned on again.
 *
 * Groups combined into one (issue 545), in both modes: the list of groups is
 * where one group is dragged onto another, values with any value and a range
 * with the range next to it. Beside a second column the list holds
 * combinations of the two columns' groups, so values are combined in chips
 * under their column and ranges are not combined; a combination can still be
 * given a name of its own in the list, which its Data Block takes.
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
  // The second column, Advanced only: null until "Add another column", and
  // with no column yet until one is chosen.
  const [secondDraft, setSecondDraft] = useState<ColumnDraft | null>(null);
  // Unticked groups; everything else is ticked.
  const [unticked, setUnticked] = useState<Set<string>>(new Set());
  // Names typed for combinations of the two columns' groups, each for the
  // columns and the split it was typed under (`pairNameScope`).
  const [pairNames, setPairNames] = useState<GroupName[]>([]);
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
  const twoColumns = Boolean(shownSecond?.column);
  const leadSpec = columnSpec(lead, twoColumns);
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
  const otherSpec = other ? columnSpec(other, twoColumns) : null;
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
  // The second column's row is there, with or without a column chosen.
  const secondShown = Boolean(advanced && column && second && shownSecond);
  const firstGrouping = first.grouping;

  // The combinations that have rows, counted in one query.
  const pairCounts = useBuilderSql(
    workspaceId,
    nodeId,
    input && combined && firstSpec && secondSpec
      ? groupPairCountSql(input.id, firstSpec, secondSpec)
      : null,
  );
  const pairScope =
    combined && firstSpec && secondSpec ? pairNameScope(firstSpec, secondSpec) : null;
  const pairNamesHere = pairNames.filter((item) => item.scope === pairScope);
  const groups = !combined
    ? firstGroups
    : firstSpec && secondSpec && pairCounts.data && firstCounts.data && secondCounts.data
      ? nameGroups(
          toPairGroups(firstSpec, secondSpec, pairCounts.data.rows, firstGroups, secondGroups),
          pairNamesHere,
        )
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
    // Ranges combined into one count as the ranges they are made of.
    const listed = part.groups
      .filter((group) => group.key !== EMPTY_GROUP_KEY)
      .reduce((sum, group) => sum + (group.members?.length ?? 1), 0);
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
        {/* The two columns side by side where the tool is wide enough for
            both, as the two Data Blocks of an analysis tool are; one above
            the other where it is not. The tool's own width decides, since
            the panels beside it take room from the window. */}
        <div className="@container/group-columns">
          <div
            data-testid="group-columns"
            className={cn('grid gap-x-6 gap-y-4', secondShown && '@4xl/group-columns:grid-cols-2')}
          >
            <div className={cn('min-w-0', secondShown ? 'space-y-2' : 'space-y-4')}>
              <div className="space-y-1">
                <div
                  role="group"
                  aria-label="Split by"
                  className="flex flex-wrap items-center gap-2"
                >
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
                      // Names typed for combinations belong to the columns combined.
                      setPairNames([]);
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
                  {/* On the right of the row: the column it adds is shown on the
    right. There is one more column at most, so "another". */}
                  {advanced && column && !shownSecond ? (
                    <button
                      type="button"
                      className="flex shrink-0 items-center gap-1 text-body text-link underline-offset-2 hover:underline"
                      onClick={() => {
                        setSecondDraft(newDraft());
                      }}
                    >
                      <Plus aria-hidden="true" className="size-3.5" />
                      Add another column
                    </button>
                  ) : null}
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
              {combined && first.grouping?.kind === 'values' ? (
                <ValueChips
                  column={column}
                  groups={firstGroups}
                  merges={first.merges}
                  names={first.names}
                  onChange={(merges) => {
                    setDraft({ ...draft, merges });
                    setPairNames(pairNamesKept(pairNames, 'first', merges));
                  }}
                  onNames={(names) => {
                    setDraft({ ...draft, names });
                  }}
                />
              ) : null}
            </div>

            {advanced && column && second && shownSecond ? (
              <div
                role="group"
                aria-label="and by"
                className="min-w-0 space-y-2 @4xl/group-columns:border-surface-border @4xl/group-columns:border-l @4xl/group-columns:pl-6"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-body font-medium">and by</span>
                  <SearchableSelect
                    options={secondColumnOptions}
                    value={second.column}
                    onChange={(next) => {
                      setSecondDraft(draftForColumn(shownSecond, next));
                      setPairNames([]);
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
                        setPairNames([]);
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
                    names={second.names}
                    onChange={(merges) => {
                      setSecondDraft({ ...shownSecond, merges });
                      setPairNames(pairNamesKept(pairNames, 'second', merges));
                    }}
                    onNames={(names) => {
                      setSecondDraft({ ...shownSecond, names });
                    }}
                  />
                ) : null}
              </div>
            ) : null}
          </div>
        </div>
        {combined ? (
          <p role="note" className="text-label-secondary text-description">
            One Data Block per combination of the two that has rows.
          </p>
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
            <GroupRows
              groups={groups}
              unticked={unticked}
              onTick={(key, isTicked) => {
                const next = new Set(unticked);
                if (isTicked) next.delete(key);
                else next.add(key);
                setUnticked(next);
              }}
              // One column's groups are combined and named in the list
              // itself. Beside a second column the list holds combinations of
              // the two, which are named there and not combined. What was
              // made under another grouping is kept for it.
              edit={
                combined
                  ? pairScope === null
                    ? null
                    : {
                        names: pairNamesHere,
                        scope: pairScope,
                        onNames: (names) => {
                          setPairNames([
                            ...pairNames.filter((item) => item.scope !== pairScope),
                            ...names,
                          ]);
                        },
                      }
                  : !firstGrouping
                    ? null
                    : {
                        merges: first.merges,
                        names: first.names,
                        scope: mergeScope(firstGrouping),
                        onChange: (merges) => {
                          setDraft({
                            ...draft,
                            merges: withMadeUnder(draft.merges, firstGrouping, merges),
                          });
                        },
                        onNames: (names) => {
                          setDraft({
                            ...draft,
                            names: withMadeUnder(draft.names, firstGrouping, names),
                          });
                        },
                      }
              }
            />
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
