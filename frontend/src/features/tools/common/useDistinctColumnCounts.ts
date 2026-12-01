import { querySql } from '@/features/project/api';
import { identifier, objectSql, targetKey, type DataTarget } from '@/features/project/objects';
import { objectDependencies } from '@/features/project/projectChanges';
import { useQuery } from '@tanstack/react-query';

export function useDistinctColumnCounts(
  base: string,
  source: DataTarget,
  enabled: boolean,
  columns: { name: string; expression: string }[],
) {
  return useQuery({
    queryKey: [
      'native',
      base,
      'preprocessing-options',
      'distinct-counts',
      targetKey(source),
      columns,
    ],
    enabled: enabled && columns.length > 0,
    meta: { ...objectDependencies(source), reportError: false },
    queryFn: async ({ signal }) => {
      // Wrap each value so the missing bucket is counted once, like an actual group.
      const selections = columns.map(
        ({ expression }, i) => `count(DISTINCT row(${expression})) AS ${identifier(String(i))}`,
      );
      const result = await querySql(
        base,
        [{ sql: `SELECT ${selections.join(',')} FROM ${objectSql(source)}` }],
        signal,
      );
      return new Map(columns.map(({ name }, i) => [name, Number(result.getChildAt(i)?.get(0))]));
    },
  });
}

export function groupedColumnLabel(
  name: string,
  type: string,
  count: number | undefined,
  warning: number,
) {
  const details = [type];
  if (count !== undefined && Number.isFinite(count)) {
    details.push(`${count} distinct ${count === 1 ? 'value' : 'values'}`);
    if (count > warning) details.push('many groups');
  }
  return `${name} (${details.join(' · ')})`;
}
