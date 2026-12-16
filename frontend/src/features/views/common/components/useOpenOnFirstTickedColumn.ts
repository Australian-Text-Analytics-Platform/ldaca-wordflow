import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * Scrolls the column list so the first ticked column shows, with two rows
 * above it for the columns nearby.
 */
const showFirstTickedColumn = (list: HTMLElement) => {
  const ticked = list.querySelector<HTMLElement>('[role="menuitemcheckbox"][aria-checked="true"]');
  if (!ticked) return;
  list.scrollTop = Math.max(0, ticked.offsetTop - 2 * ticked.offsetHeight);
};

const hasMoreRowsThanRoom = (list: HTMLElement) => list.scrollHeight > list.clientHeight;

/**
 * A column-picker menu that opens on its first ticked column, as the
 * Correction list opens on its chosen one (issues 577, 578, 580), and that
 * says whether its list is long enough to scroll, which is when the menu
 * shows its filter box (issue 582).
 * Used by: ColumnComparisonSelector (Compare to), MetadataColumnSelector (Show metadata).
 *
 * `onOpenChange` goes to the DropdownMenu and `attachList` to the element
 * that scrolls the columns, which needs `relative` so the rows' offsets count
 * from it. The menu's portal mounts after it opens, and the menu gets its
 * height a moment later still, so the list is scrolled when it first has more
 * rows than room. Ticking a column never scrolls.
 *
 * `listScrolls` turns true at that same moment and stays true until the menu
 * closes, so the filter box does not go away when a filter shortens the list.
 */
export function useOpenOnFirstTickedColumn() {
  const [open, setOpen] = useState(false);
  const [listScrolls, setListScrolls] = useState(false);
  const listRef = useRef<HTMLDivElement | null>(null);
  const sizeWatchRef = useRef<ResizeObserver | null>(null);
  const attachList = useCallback((node: HTMLDivElement | null) => {
    listRef.current = node;
    sizeWatchRef.current?.disconnect();
    sizeWatchRef.current = null;
    if (!node) return;
    showFirstTickedColumn(node);
    if (typeof ResizeObserver === 'undefined') return;
    const watch = new ResizeObserver(() => {
      if (!hasMoreRowsThanRoom(node)) return;
      showFirstTickedColumn(node);
      setListScrolls(true);
      watch.disconnect();
    });
    watch.observe(node);
    sizeWatchRef.current = watch;
  }, []);
  // Reopened while still fading out, the list never unmounted.
  useEffect(() => {
    const list = listRef.current;
    if (!open || !list) return;
    showFirstTickedColumn(list);
    if (hasMoreRowsThanRoom(list)) setListScrolls(true);
  }, [open]);
  const onOpenChange = useCallback((next: boolean) => {
    setOpen(next);
    if (!next) setListScrolls(false);
  }, []);
  return { onOpenChange, attachList, listScrolls };
}
