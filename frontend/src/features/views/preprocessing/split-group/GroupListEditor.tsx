import { type DragEvent, useRef, useState } from 'react';
import { ChevronDown, Combine, GripVertical, X } from 'lucide-react';
import { Checkbox } from '@/components/ui/checkbox';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { HintTooltip } from '@/components/ui/hint-tooltip';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';
import { EMPTY_GROUP_KEY, type Group } from './splitGroups';
import {
  type GroupName,
  type ValueMerge,
  canCombineGroups,
  combineValueGroups,
  removeValueFromGroup,
  renameGroup,
  renameValueGroup,
  splitValueGroup,
} from './groupCombine';

/** What a combined group is made of, in the singular: "value" or "range". */
const partNoun = (group: Group): string => (group.joined === 'ranges' ? 'range' : 'value');

/**
 * Combining and naming a column's groups (issue 545): the state of a drag and
 * of a name being typed, and what a group can be combined with. One group
 * dragged onto another makes one group of the two; a group's menu does the
 * same from the keyboard. Values combine with any other value, and a range of
 * dates, numbers or elapsed time only with the range next to it. The group of
 * empty cells is not combined. Any group can be given a name.
 * Used by: GroupRows (the list of groups) and ValueChips (a column's values
 * beside a second column).
 */
function useCombining({
  groups,
  combines = true,
  merges,
  names,
  scope,
  onChange,
  onNames,
}: {
  /** The column's own groups, combined ones included. */
  groups: readonly Group[];
  /** False where groups are only named: combinations of two columns' groups. */
  combines?: boolean;
  merges: readonly ValueMerge[];
  /** The names typed for groups that are not combined. */
  names: readonly GroupName[];
  /** What new combinations and names hold for (`mergeScope`). */
  scope: string;
  onChange: (merges: ValueMerge[]) => void;
  onNames: (names: GroupName[]) => void;
}) {
  // The group being dragged and the group it is over.
  const [dragged, setDragged] = useState<string | null>(null);
  const [over, setOver] = useState<string | null>(null);
  // The group being renamed, and the name as typed so far.
  const [renaming, setRenaming] = useState<{ key: string; name: string } | null>(null);
  // The group whose Rename was chosen: its name is typed once its menu has
  // closed, so that the closing menu does not take the focus back.
  const renameAfterClose = useRef<{ key: string; name: string } | null>(null);

  const endDrag = () => {
    setDragged(null);
    setOver(null);
  };
  /** Names `group`; an empty name is the one it has from its values or its range. */
  const name = (group: Group, typed: string) => {
    if (group.members) onChange(renameValueGroup(merges, group.key, typed));
    else onNames(renameGroup(names, group.key, typed, scope));
  };
  return {
    groups,
    dragged,
    over,
    renaming,
    setRenaming,
    /** Rename was chosen in the group's menu: its name is typed when the menu has closed. */
    renameOnClose: (group: Group) => {
      renameAfterClose.current = { key: group.key, name: group.label };
    },
    /** Starts the renaming a closing menu asked for; false when it asked for none. */
    startAskedRename: (): boolean => {
      const asked = renameAfterClose.current;
      if (!asked) return false;
      renameAfterClose.current = null;
      setRenaming(asked);
      return true;
    },
    /** The groups `group` can be combined with. */
    targetsOf: (group: Group): Group[] =>
      combines ? groups.filter((other) => canCombineGroups(groups, group.key, other.key)) : [],
    combine: (source: string, target: string) => {
      onChange(combineValueGroups(merges, source, target, scope));
    },
    takeOut: (group: Group, member: string) => {
      onChange(removeValueFromGroup(merges, group.key, member));
    },
    split: (group: Group) => {
      onChange(splitValueGroup(merges, group.key));
    },
    /** Takes the typed name away: the group is named by its values or its range again. */
    revertName: (group: Group) => {
      name(group, '');
    },
    finishRenaming: (group: Group) => {
      if (!renaming) return;
      // The name it has without a typed one is no name of its own.
      const unnamed = group.named ? (group.own ?? '') : group.label;
      name(group, renaming.name.trim() === unnamed ? '' : renaming.name);
      setRenaming(null);
    },
    /** The drag-and-drop handlers of one group's chip or row. */
    dragProps: (group: Group) => ({
      // Not while its name is typed: a drag would start from the text.
      draggable: renaming?.key !== group.key,
      onDragStart: (event: DragEvent<HTMLElement>) => {
        event.dataTransfer.setData('text/plain', group.label);
        event.dataTransfer.effectAllowed = 'move';
        setDragged(group.key);
      },
      onDragEnd: endDrag,
      onDragOver: (event: DragEvent<HTMLElement>) => {
        // Only a group it can be combined with can be dropped here.
        if (dragged === null || !canCombineGroups(groups, dragged, group.key)) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = 'move';
        if (over !== group.key) setOver(group.key);
      },
      onDragLeave: (event: DragEvent<HTMLElement>) => {
        // Moving onto one of its own parts is not leaving it.
        if (
          event.relatedTarget instanceof Node &&
          event.currentTarget.contains(event.relatedTarget)
        )
          return;
        if (over === group.key) setOver(null);
      },
      onDrop: (event: DragEvent<HTMLElement>) => {
        if (dragged === null || !canCombineGroups(groups, dragged, group.key)) return;
        event.preventDefault();
        onChange(combineValueGroups(merges, dragged, group.key, scope));
        endDrag();
      },
    }),
  };
}

type Combining = ReturnType<typeof useCombining>;

/** The members of a combined group that can be taken out: any value, or a range at either end. */
const removableMembers = (group: Group): { key: string; label: string }[] => {
  const members = group.members ?? [];
  if (group.joined !== 'ranges' || members.length <= 2) return members;
  const first = members[0];
  const last = members.at(-1);
  return first && last ? [first, last] : members;
};

/**
 * The menu of one group: what it can be combined with, for a combined group
 * taking one part out, then a name of its own and, under one, the way back
 * to the name it had; a combined group is also split back here.
 */
function GroupMenu({ group, combining }: { group: Group; combining: Combining }) {
  const targets = combining.targetsOf(group);
  const noun = partNoun(group);
  const [open, setOpen] = useState(false);
  // Safari sends no "pointer down" for the first press after a drag (WebKit
  // bug 202287), and the menu opens on that event: after one group is dragged
  // onto another, the first click on a menu would do nothing. A click that
  // came without a "pointer down" opens the menu itself.
  const pressed = useRef(false);
  const hint = group.members
    ? `Combine, take a ${noun} out, rename or split`
    : targets.length > 0
      ? 'Combine with another, or rename'
      : 'Rename';
  return (
    <DropdownMenu open={open} onOpenChange={setOpen}>
      <HintTooltip text={hint}>
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            aria-label={`Options for ${group.label}`}
            className="shrink-0 rounded-full p-0.5 text-description hover:bg-list-hover hover:text-foreground focus-visible:outline-hidden focus-visible:ring-1 focus-visible:ring-focus"
            onPointerDown={() => {
              pressed.current = true;
            }}
            onClick={() => {
              if (!pressed.current) setOpen(true);
              pressed.current = false;
            }}
          >
            <ChevronDown aria-hidden="true" className="size-3.5" />
          </button>
        </DropdownMenuTrigger>
      </HintTooltip>
      <DropdownMenuContent
        align="start"
        // As tall as the window has room for, which the menu itself sees to:
        // a fixed height cut the last line of a combined group's menu in half.
        className="max-w-96"
        onCloseAutoFocus={(event) => {
          // The name's box takes the focus, not the menu's button.
          if (combining.startAskedRename()) event.preventDefault();
        }}
      >
        {targets.length > 0 ? <DropdownMenuLabel>Combine with…</DropdownMenuLabel> : null}
        {targets.map((other) => (
          <DropdownMenuItem
            key={other.key}
            onSelect={() => {
              combining.combine(group.key, other.key);
            }}
          >
            <span className="truncate">{other.label}</span>
          </DropdownMenuItem>
        ))}
        {group.members ? (
          <>
            {targets.length > 0 ? <DropdownMenuSeparator /> : null}
            <DropdownMenuLabel>Take out…</DropdownMenuLabel>
            {removableMembers(group).map((member) => (
              <DropdownMenuItem
                key={member.key}
                onSelect={() => {
                  combining.takeOut(group, member.key);
                }}
              >
                <span className="truncate">{member.label}</span>
              </DropdownMenuItem>
            ))}
          </>
        ) : null}
        {targets.length > 0 || group.members ? <DropdownMenuSeparator /> : null}
        <DropdownMenuItem
          onSelect={() => {
            combining.renameOnClose(group);
          }}
        >
          Rename
        </DropdownMenuItem>
        {group.named ? (
          <DropdownMenuItem
            onSelect={() => {
              combining.revertName(group);
            }}
          >
            Revert to original name
          </DropdownMenuItem>
        ) : null}
        {group.members ? (
          <DropdownMenuItem
            onSelect={() => {
              combining.split(group);
            }}
          >
            Split back into its {noun}s
          </DropdownMenuItem>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/**
 * What one group shows where it can be combined and named: its name and its
 * menu and, around them, what it is made of.
 *
 * A combined group leads with a combine icon and says how many values or
 * ranges it holds; combined values then have a small chip each, with an ×
 * that takes that value out, on as many rows as they need. Under a typed
 * name, a group that is one value or one range (a longer range too) has a
 * chip that says which, after the menu.
 *
 * No name or chip has a width of its own: each has the room its line or box
 * has, and is cut short, with the whole of it in its tooltip, only past that.
 *
 * A double click on the name, or Rename in the menu, makes the name a text
 * box that starts with the name it has, selected: typing replaces it, and the
 * group's own name left there, or nothing, is no typed name.
 */
function GroupParts({ group, combining }: { group: Group; combining: Combining }) {
  const members = group.members ?? [];
  const noun = partNoun(group);
  const isRenaming = combining.renaming?.key === group.key;
  return (
    <>
      <span className="inline-flex max-w-full min-w-0 items-center gap-1">
        {group.members ? (
          <Combine aria-hidden="true" className="size-3.5 shrink-0 text-description" />
        ) : null}
        {isRenaming ? (
          <Input
            aria-label={group.members ? 'Name of the combined group' : 'Name of the group'}
            autoFocus
            value={combining.renaming?.name ?? ''}
            placeholder="Name of the group"
            className="h-6 w-56"
            onFocus={(event) => {
              event.target.select();
            }}
            onChange={(event) => {
              combining.setRenaming({ key: group.key, name: event.target.value });
            }}
            onBlur={() => {
              combining.finishRenaming(group);
            }}
            onKeyDown={(event) => {
              if (event.key === 'Enter') combining.finishRenaming(group);
              if (event.key === 'Escape') combining.setRenaming(null);
            }}
          />
        ) : (
          <span
            data-testid="group-name"
            // Bold says the name was typed, not made from the data.
            // As wide as the line has room for; cut short only past that.
            className={cn('min-w-0 truncate', group.named && 'font-semibold')}
            title={group.label}
            // The mouse's way to rename; the menu's Rename is the keyboard's.
            onDoubleClick={() => {
              combining.setRenaming({ key: group.key, name: group.label });
            }}
          >
            {group.label}
          </span>
        )}
        {group.members && !isRenaming ? (
          <span
            className="shrink-0 text-description text-label-secondary"
            title={members.map((member) => member.label).join(', ')}
          >
            {String(members.length)} {noun}s
          </span>
        ) : null}
        <GroupMenu group={group} combining={combining} />
      </span>
      {group.joined === 'values'
        ? members.map((member) => (
            <span
              key={member.key}
              data-testid="value-chip-member"
              className="inline-flex max-w-full items-center gap-0.5 rounded-full border border-surface-border bg-editor py-px pr-0.5 pl-2"
            >
              <span className="truncate" title={member.label}>
                {member.label}
              </span>
              <HintTooltip text="Take this value out of the group">
                <button
                  type="button"
                  aria-label={`Take ${member.label} out of the group`}
                  className="shrink-0 rounded-full p-0.5 text-description hover:bg-list-hover hover:text-foreground focus-visible:outline-hidden focus-visible:ring-1 focus-visible:ring-focus"
                  onClick={() => {
                    combining.takeOut(group, member.key);
                  }}
                >
                  <X aria-hidden="true" className="size-3" />
                </button>
              </HintTooltip>
            </span>
          ))
        : null}
      {group.own !== undefined ? (
        <span
          data-testid="group-own"
          // It has the room the typed name leaves on the line, and gives way
          // first when the two do not fit: the name is cut after it.
          className="inline-flex min-w-24 max-w-full shrink-999 items-center rounded-full border border-surface-border bg-editor px-2 py-px"
        >
          <span className="truncate" title={group.own}>
            {group.own}
          </span>
        </span>
      ) : null}
    </>
  );
}

/**
 * The values of a text, category or true/false column as chips, where the
 * list of groups cannot be used to combine them: beside a second column, the
 * list shows combinations of the two columns' groups (issue 544). One chip
 * dragged onto another makes one group of the two, shown as a box that holds
 * a chip for each of its values; a value under a typed name is a box too,
 * with the value in it.
 * Rendered by: SplitByGroupSubTab, under each column's picker when there are two.
 */
export function ValueChips({
  column,
  groups,
  merges,
  names,
  onChange,
  onNames,
}: {
  column: string;
  /** The column's own groups, combined values included. */
  groups: readonly Group[];
  merges: readonly ValueMerge[];
  names: readonly GroupName[];
  onChange: (merges: ValueMerge[]) => void;
  onNames: (names: GroupName[]) => void;
}) {
  const combining = useCombining({ groups, merges, names, scope: 'values', onChange, onNames });
  const chips = groups.filter((group) => group.key !== EMPTY_GROUP_KEY);
  const anyCombined = chips.some((chip) => chip.members);
  // One value alone has nothing to be combined with.
  if (chips.length < 2 && !anyCombined) return null;

  return (
    <div role="group" aria-label={`Values of ${column}`} className="space-y-1">
      <div className="flex flex-wrap items-start gap-1.5">
        {chips.map((chip) => {
          // A box for what holds chips of its own: combined values, or a
          // value under a typed name.
          const box = Boolean(chip.members) || chip.own !== undefined;
          return (
            <div
              key={chip.key}
              data-testid="value-chip"
              // A box is announced by its name, with its values inside.
              role={box ? 'group' : undefined}
              aria-label={box ? chip.label : undefined}
              {...combining.dragProps(chip)}
              className={cn(
                'inline-flex max-w-full cursor-grab items-center border text-body',
                box
                  ? 'gap-1 rounded-lg px-2 py-1'
                  : 'gap-0.5 rounded-full border-surface-border bg-editor py-0.5 pr-1 pl-2.5',
                chip.members && 'flex-wrap',
                box && (chip.members ? 'border-info bg-info-background' : 'border-surface-border'),
                combining.dragged === chip.key && 'opacity-60',
                combining.over === chip.key && 'border-focus ring-1 ring-focus',
              )}
            >
              <GroupParts group={chip} combining={combining} />
            </div>
          );
        })}
      </div>
      <p role="note" className="text-label-secondary text-description">
        To make one group of several values, drag one onto another, or use the menu beside a value.
        {anyCombined ? ' The × beside a value in a group takes that value out.' : null}
        {' Double-click a name to change it.'}
      </p>
    </div>
  );
}

/**
 * The list of groups (issue 149): a tick box, the group and its number of
 * rows on each line. With `edit`, the lines are also where groups are
 * combined and named (issue 545): a line dragged onto another makes one group
 * of the two, a double click on a name changes it, and each line has the menu
 * that does both from the keyboard. A combined or named group's line shows
 * what it is made of. Beside a second column the lines are combinations of
 * two columns' groups: `edit` has no `onChange`, and they are named but not
 * dragged, since values are combined above the list, one column at a time.
 * Without `edit` the lines are only ticked.
 * Rendered by: SplitByGroupSubTab.
 */
export function GroupRows({
  groups,
  unticked,
  onTick,
  edit,
}: {
  groups: readonly Group[];
  unticked: ReadonlySet<string>;
  onTick: (key: string, ticked: boolean) => void;
  edit: {
    names: readonly GroupName[];
    scope: string;
    onNames: (names: GroupName[]) => void;
    /** The column's combinations; none where the lines are only named. */
    merges?: readonly ValueMerge[];
    /** Absent where the lines are only named. */
    onChange?: (merges: ValueMerge[]) => void;
  } | null;
}) {
  const combines = edit?.onChange !== undefined;
  const combining = useCombining({
    groups,
    combines,
    merges: edit?.merges ?? [],
    names: edit?.names ?? [],
    scope: edit?.scope ?? 'values',
    onChange: (merges) => edit?.onChange?.(merges),
    onNames: (names) => edit?.onNames(names),
  });
  // Something to combine: two groups besides the group of empty cells.
  const combinable =
    edit !== null &&
    combines &&
    (groups.filter((group) => group.key !== EMPTY_GROUP_KEY).length > 1 ||
      groups.some((group) => group.members));
  const ranges = combinable && edit.scope !== 'values';
  const anyCombinedValues = groups.some((group) => group.joined === 'values');

  return (
    <>
      <ul className="max-h-72 divide-y divide-surface-border overflow-y-auto rounded-md border border-surface-border">
        {groups.map((group) => {
          const movable = combinable && group.key !== EMPTY_GROUP_KEY;
          const tick = (
            <Checkbox
              // Where the name can be changed it is no label that ticks, so
              // the box is named here; elsewhere by the label around it.
              aria-label={edit ? group.label : undefined}
              checked={!unticked.has(group.key)}
              onCheckedChange={(checked) => {
                onTick(group.key, checked === true);
              }}
            />
          );
          return (
            <li
              key={group.key}
              data-group={group.label}
              {...(movable ? combining.dragProps(group) : {})}
              className={cn(
                'flex items-center gap-2 px-2 py-1 text-body',
                movable && 'cursor-grab',
                group.members && 'bg-info-background',
                combining.dragged === group.key && 'opacity-60',
                combining.over === group.key && 'bg-list-hover ring-1 ring-focus ring-inset',
              )}
            >
              {movable ? (
                <GripVertical
                  aria-hidden="true"
                  className="-mx-1 size-3.5 shrink-0 text-description"
                />
              ) : combinable ? (
                // The group of empty cells is not dragged: its tick box stays in line.
                <span aria-hidden="true" className="-mx-1 size-3.5 shrink-0" />
              ) : null}
              {edit ? (
                <>
                  {tick}
                  <div
                    className={cn(
                      'flex min-w-0 flex-1 items-center gap-1',
                      // Combined values take as many rows as they need; a
                      // name and the chip that says what it is share one.
                      group.joined === 'values' && 'flex-wrap',
                    )}
                  >
                    <GroupParts group={group} combining={combining} />
                  </div>
                </>
              ) : (
                <label className="flex min-w-0 items-center gap-2">
                  {tick}
                  <span className="min-w-0 truncate" title={group.label}>
                    {group.label}
                  </span>
                </label>
              )}
              <span
                data-testid="group-rows"
                className="ml-auto shrink-0 text-label-secondary text-description"
              >
                {group.rows.toLocaleString()} row{group.rows === 1 ? '' : 's'}
              </span>
            </li>
          );
        })}
      </ul>
      {edit ? (
        <p data-testid="combine-hint" className="text-label-secondary text-description">
          {combinable
            ? ranges
              ? 'To make one longer range, drag a range onto the one next to it, or use the menu beside a range. '
              : 'To make one group of several values, drag one onto another, or use the menu beside a value. '
            : null}
          {anyCombinedValues ? 'The × beside a value in a group takes that value out. ' : null}
          Double-click a name to change it.
        </p>
      ) : null}
    </>
  );
}
