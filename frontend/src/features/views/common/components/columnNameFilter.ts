/**
 * Whether a column's name holds the filter's text, whatever the letter case.
 * Used by: the column-picker menus with a ColumnMenuFilter (Show metadata, Compare to).
 */
export const columnMatchesFilter = (column: string, filter: string): boolean => {
  const query = filter.trim().toLocaleLowerCase();
  return !query || column.toLocaleLowerCase().includes(query);
};
