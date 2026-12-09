/**
 * Group's combining and naming rules: values or ranges combined into one
 * group, custom names, two-column pairs, the over-the-limit message and the
 * new Data Blocks' names.
 */
import { PAIR_FIRST, PAIR_SECOND } from './groupSql';
import {
  EMPTY_GROUP_KEY,
  type Group,
  type GroupColumnSpec,
  type Grouping,
  MAX_COUNTED_GROUPS,
  MAX_GROUPS,
  spanLabel,
  toGroups,
} from './splitGroups';

/**
 * Groups of one column combined into one (issue 545): one group dragged onto
 * another. Values combine freely; ranges of dates, numbers or elapsed time
 * only with the range next to them, into one longer range.
 */
export interface ValueMerge {
  id: string;
  /** A typed name; empty while the group is named by what it combines. */
  name: string;
  /** The keys of the groups it combines. */
  keys: string[];
  /**
   * The grouping it was made under (`mergeScope`). Ranges are numbered from
   * their start and size, so a combination of ranges holds only while those
   * stay as they were. Without one it combines values.
   */
  scope?: string;
}

/** What a combination of a column's groups holds for: the grouping itself, or any grouping by values. */
export const mergeScope = (grouping: Grouping): string =>
  grouping.kind === 'values' ? 'values' : JSON.stringify(grouping);

/**
 * A name typed for one group of a column that is not combined (issue 545):
 * the group's key, and the grouping it was typed under (`mergeScope`), since
 * "r:0" is another range under another length. A combined group's name is in
 * its `ValueMerge`.
 */
export interface GroupName {
  key: string;
  name: string;
  scope?: string;
}

/** The combinations or names made under `grouping`; the others wait for theirs to come back. */
export const madeUnder = <T extends { scope?: string }>(
  items: readonly T[],
  grouping: Grouping | null,
): T[] =>
  grouping === null
    ? []
    : items.filter((item) => (item.scope ?? 'values') === mergeScope(grouping));

/** `all` with `made` in place of what it held for `grouping`; what was made under another is kept. */
export const withMadeUnder = <T extends { scope?: string }>(
  all: readonly T[],
  grouping: Grouping,
  made: readonly T[],
): T[] => [...all.filter((item) => (item.scope ?? 'values') !== mergeScope(grouping)), ...made];

const mergeKey = (id: string): string => `m:${id}`;

/** The value a group selects with "is", or null for any other group. */
function valueOf(group: Group): string | null {
  const condition = group.conditions[0];
  return group.conditions.length === 1 &&
    condition?.operator === 'eq' &&
    typeof condition.value === 'string'
    ? condition.value
    : null;
}

/**
 * The name of neighbouring ranges combined into one: from where the first
 * starts to where the last ends, "1990 to 1999", "18 to under 40", "Up to
 * 1994" with the dates before the start. A time on the day the range starts
 * is written without the day again.
 */
function combinedRangeLabel(first: Group, last: Group): string {
  const from = first.ends ? first.ends.from : first.label;
  let to = last.ends?.to ?? last.label;
  if (from === null) return `Up to ${to}`;
  if (/^\d{4}-\d{2}-\d{2} \d/.test(from) && to.startsWith(from.slice(0, 11))) to = to.slice(11);
  return spanLabel(from, to);
}

/**
 * A column's groups with its combinations as one group each (issue 545),
 * listed where the first of them was, with their rows added up.
 *
 * Combined values are named by the values joined with " + " until the group
 * is given a name, and selected by Filter's "is one of". Combined ranges are
 * one longer range: named from the start of the first to the end of the last,
 * and selected from the one to the other. Ranges combine only with their
 * neighbours in the list, since a range with a gap in it is not one Filter.
 * A combination with fewer than two of its groups in the data, or of ranges
 * that are not neighbours, is left as it is.
 */
export function mergeGroups(
  column: string,
  groups: readonly Group[],
  merges: readonly ValueMerge[],
): Group[] {
  if (merges.length === 0) return [...groups];
  const merged: Group[] = [];
  const done = new Set<string>();
  for (const [position, group] of groups.entries()) {
    const merge =
      group.key === EMPTY_GROUP_KEY
        ? undefined
        : merges.find((item) => item.keys.includes(group.key));
    const members = merge
      ? groups.filter((item) => merge.keys.includes(item.key) && item.key !== EMPTY_GROUP_KEY)
      : [];
    const first = members[0];
    const last = members.at(-1);
    if (!merge || !first || !last || members.length < 2) {
      merged.push(group);
      continue;
    }
    const byValue = members.every((member) => valueOf(member) !== null);
    // Ranges are met in the list's order, so the first member is this group.
    const neighbours = members.every((member, index) => groups[position + index] === member);
    if (!byValue && !neighbours && !done.has(merge.id)) {
      merged.push(group);
      continue;
    }
    if (done.has(merge.id)) continue;
    done.add(merge.id);
    const lower = first.conditions.find((condition) => condition.operator === 'gte');
    const upper = last.conditions.find(
      (condition) => condition.operator === 'lt' || condition.operator === 'lte',
    );
    merged.push({
      key: mergeKey(merge.id),
      label:
        merge.name.trim() ||
        (byValue
          ? members.map((member) => member.label).join(' + ')
          : combinedRangeLabel(first, last)),
      rows: members.reduce((sum, member) => sum + member.rows, 0),
      conditions: byValue
        ? [{ column, operator: 'in', value: members.map((member) => valueOf(member)) }]
        : [...(lower ? [lower] : []), ...(upper ? [upper] : [])],
      members: members.map((member) => ({ key: member.key, label: member.label })),
      joined: byValue ? 'values' : 'ranges',
      ...(merge.name.trim() ? { named: true } : {}),
      // A named longer range still says which range it is.
      ...(merge.name.trim() && !byValue ? { own: combinedRangeLabel(first, last) } : {}),
    });
  }
  return merged;
}

/**
 * The groups with the names typed for them (issue 545): a named group keeps
 * its key and its Filter, and is listed and its Data Block named by the typed
 * name. Applied after `mergeGroups`: a combined group has its own name, and a
 * value inside one is shown as the value it is.
 */
export function nameGroups(groups: readonly Group[], names: readonly GroupName[]): Group[] {
  if (names.length === 0) return [...groups];
  return groups.map((group) => {
    const typed = names.find((item) => item.key === group.key)?.name.trim();
    return typed ? { ...group, label: typed, named: true, own: group.label } : group;
  });
}

/**
 * The names after the group `key` is named `name` under `scope`; an empty
 * name gives the group its own name again.
 */
export function renameGroup(
  names: readonly GroupName[],
  key: string,
  name: string,
  scope = 'values',
): GroupName[] {
  const rest = names.filter((item) => item.key !== key);
  const typed = name.trim();
  return typed ? [...rest, { key, name: typed, ...(scope === 'values' ? {} : { scope }) }] : rest;
}

/**
 * Whether the group `source` of a column's `groups` can be combined with the
 * group `target`: values with any other value, a range only with the range
 * next to it in the list. The group of empty cells is never combined.
 */
export function canCombineGroups(
  groups: readonly Group[],
  source: string,
  target: string,
): boolean {
  const a = groups.findIndex((group) => group.key === source);
  const b = groups.findIndex((group) => group.key === target);
  if (a < 0 || b < 0 || a === b) return false;
  if (source === EMPTY_GROUP_KEY || target === EMPTY_GROUP_KEY) return false;
  const byValue = (group: Group | undefined): boolean =>
    group !== undefined && (group.joined === 'values' || valueOf(group) !== null);
  if (byValue(groups[a]) || byValue(groups[b])) return byValue(groups[a]) && byValue(groups[b]);
  return Math.abs(a - b) === 1;
}

/**
 * The combinations after the group `source` is combined with the group
 * `target` (issue 545): two groups make a new combination under `scope`, a
 * group joins a combination, and two combinations become one that keeps the
 * target's name. The group of empty cells is not combined. Whether two ranges
 * are neighbours is for the caller to check, with `canCombineGroups`.
 */
export function combineValueGroups(
  merges: readonly ValueMerge[],
  source: string,
  target: string,
  scope = 'values',
): ValueMerge[] {
  const from = merges.find((merge) => mergeKey(merge.id) === source);
  const into = merges.find((merge) => mergeKey(merge.id) === target);
  // A group of its own: not the empty cells, and not a combination that is gone.
  const isOwnGroup = (key: string) => key !== EMPTY_GROUP_KEY && !key.startsWith('m:');
  if (source === target || (!from && !isOwnGroup(source)) || (!into && !isOwnGroup(target))) {
    return [...merges];
  }
  const moved = from ? from.keys : [source];
  const taken = into ? moved : [target, ...moved];
  // A group is in one combination at a time.
  const rest = merges
    .filter((merge) => merge !== from && merge !== into)
    .map((merge) => ({ ...merge, keys: merge.keys.filter((key) => !taken.includes(key)) }))
    .filter((merge) => merge.keys.length > 1);
  if (into) {
    return [
      ...rest,
      { ...into, name: into.name || (from?.name ?? ''), keys: [...into.keys, ...moved] },
    ];
  }
  const nextId = merges.reduce((highest, merge) => Math.max(highest, Number(merge.id) || 0), 0) + 1;
  return [
    ...rest,
    {
      id: from?.id ?? String(nextId),
      name: from?.name ?? '',
      keys: taken,
      ...(scope === 'values' ? {} : { scope }),
    },
  ];
}

/** The combinations with the combined group `key` named `name`; an empty name is its values again. */
export const renameValueGroup = (
  merges: readonly ValueMerge[],
  key: string,
  name: string,
): ValueMerge[] =>
  merges.map((merge) => (mergeKey(merge.id) === key ? { ...merge, name: name.trim() } : merge));

/** The combinations without the combined group `key`: its values are their own groups again. */
export const splitValueGroup = (merges: readonly ValueMerge[], key: string): ValueMerge[] =>
  merges.filter((merge) => mergeKey(merge.id) !== key);

/**
 * The combinations with the value `value` taken out of the combined group
 * `key` (issue 545): the value is its own group again, and the others stay
 * combined under the same name. A group left with one value is no longer a
 * combination.
 */
export const removeValueFromGroup = (
  merges: readonly ValueMerge[],
  key: string,
  value: string,
): ValueMerge[] =>
  merges
    .map((merge) =>
      mergeKey(merge.id) === key
        ? { ...merge, keys: merge.keys.filter((item) => item !== value) }
        : merge,
    )
    .filter((merge) => merge.keys.length > 1);

/** Joins the parts of a combination's key; no group key holds it. */
const PAIR_KEY_SEPARATOR = '\u001f';

/**
 * Turns the rows of `groupPairCountSql` into groups, one per combination of a
 * group of each column (issue 544): named "first, second", and selected by
 * both groups' Filter conditions together.
 *
 * `firstGroups` and `secondGroups` are the columns' own groups, as counted one
 * column at a time: the combinations are listed in the first column's order
 * and, within one of its groups, in the second's. They also hold the groups
 * of combined values (issue 545), which take the place of their values.
 */
export function toPairGroups(
  first: GroupColumnSpec,
  second: GroupColumnSpec,
  rows: readonly Record<string, unknown>[],
  firstGroups: readonly Group[] = [],
  secondGroups: readonly Group[] = [],
): Group[] {
  // One counted value as the column's group for it: the value's own group,
  // or the combined group the value is part of.
  const groupOf = (
    spec: GroupColumnSpec,
    groups: readonly Group[],
    value: unknown,
    n: unknown,
  ): Group | undefined => {
    const own = toGroups(spec.column, spec.grouping, [{ value, n }])[0];
    if (!own) return undefined;
    const merge = spec.merges?.find((item) => item.keys.includes(own.key));
    // As the column lists it: combined, or under a typed name.
    const listed = groups.find((group) => group.key === (merge ? mergeKey(merge.id) : own.key));
    return listed ? { ...listed, rows: own.rows } : own;
  };
  const pairs: { group: Group; a: string; b: string }[] = [];
  for (const row of rows) {
    const a = groupOf(first, firstGroups, row[PAIR_FIRST], row.n);
    const b = groupOf(second, secondGroups, row[PAIR_SECOND], row.n);
    if (!a || !b) continue;
    // Two counted rows can be one group: the highest value closes the last
    // equal range, and combined values are counted one by one.
    const existing = pairs.find((pair) => pair.a === a.key && pair.b === b.key);
    if (existing) {
      existing.group.rows += a.rows;
      continue;
    }
    pairs.push({
      a: a.key,
      b: b.key,
      group: {
        key: `${a.key}${PAIR_KEY_SEPARATOR}${b.key}`,
        label: `${a.label}, ${b.label}`,
        rows: a.rows,
        conditions: [...a.conditions, ...b.conditions],
      },
    });
  }
  // A group the column's own count does not list keeps the order it came in.
  const place = (groups: readonly Group[], key: string): number => {
    const index = groups.findIndex((group) => group.key === key);
    return index < 0 ? groups.length : index;
  };
  return pairs
    .map((pair, index) => ({
      ...pair,
      index,
      first: place(firstGroups, pair.a),
      second: place(secondGroups, pair.b),
    }))
    .sort(
      (left, right) =>
        left.first - right.first || left.second - right.second || left.index - right.index,
    )
    .map((pair) => pair.group);
}

/**
 * What a name typed for a combination of two columns' groups holds for: the
 * two columns and the way each is split. Under another length or another
 * column the combinations are others, and have their own names.
 */
export const pairNameScope = (first: GroupColumnSpec, second: GroupColumnSpec): string =>
  JSON.stringify([first.column, first.grouping, second.column, second.grouping]);

/**
 * The names typed for combinations of two columns' groups, without those of a
 * combined group that is gone from the `side` column: `merges` are that
 * column's combinations now. A new combination can get the number of one that
 * was split back, and must not get its names.
 */
export function pairNamesKept(
  names: readonly GroupName[],
  side: 'first' | 'second',
  merges: readonly ValueMerge[],
): GroupName[] {
  const present = new Set(merges.map((merge) => mergeKey(merge.id)));
  return names.filter((item) => {
    const parts = item.key.split(PAIR_KEY_SEPARATOR);
    const part = side === 'first' ? parts[0] : parts.at(-1);
    return part === undefined || !part.startsWith('m:') || present.has(part);
  });
}

/** One column's share of a count of groups: "6 values of party", "11 ranges of date". */
export interface GroupCountPart {
  column: string;
  count: number;
  /** False for a column grouped into ranges, which has a length to change. */
  byValues: boolean;
}

/**
 * What to say in place of the list when a split gives more than MAX_GROUPS
 * groups (issues 543 and 544): how many there are, what was counted when two
 * columns are combined, and the ways to get fewer.
 */
export function tooManyGroupsMessage(
  count: number,
  parts: readonly GroupCountPart[],
  advanced: boolean,
): string {
  const total =
    count >= MAX_COUNTED_GROUPS ? `${String(MAX_COUNTED_GROUPS)} or more` : String(count);
  const counted =
    parts.length > 1
      ? ` (${parts
          .map((part) => {
            const noun = part.byValues ? 'value' : 'range';
            return `${String(part.count)} ${noun}${part.count === 1 ? '' : 's'} of ${part.column}`;
          })
          .join(' × ')})`
      : '';
  const limit = `${total} groups${counted}. Group adds at most ${String(MAX_GROUPS)} Data Blocks at a time.`;
  if (parts.every((part) => part.byValues)) {
    return `${limit} Use Filter first to keep only the values you need.`;
  }
  if (parts.length > 1) {
    return `${limit} Use longer ranges, or use Filter first to keep only the values or dates you need.`;
  }
  return `${limit} Use longer ranges, split the full range into equal ranges, or use Filter first to keep only the part you need.${
    advanced ? '' : ' Advanced also sets where the ranges start.'
  }`;
}

/** "speeches · Labor", made safe for Data Block names. */
export function groupBlockName(prefix: string, label: string): string {
  const printable = Array.from(label, (character) => {
    const code = character.charCodeAt(0);
    return code < 32 || code === 127 ? ' ' : character;
  }).join('');
  const safe = printable
    .replaceAll('/', '-')
    .replaceAll('\\', '-')
    .replace(/\.{2,}/g, '.')
    .trim()
    .slice(0, 120);
  return `${prefix} · ${safe || '(blank)'}`;
}
