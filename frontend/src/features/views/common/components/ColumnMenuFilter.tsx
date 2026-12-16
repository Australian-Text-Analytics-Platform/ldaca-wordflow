import { useEffect, useRef } from 'react';
import { Search } from 'lucide-react';

interface ColumnMenuFilterProps {
  value: string;
  onChange: (value: string) => void;
}

/** The menu rows just before and just after the box, leaving out disabled ones. */
const rowsAround = (input: HTMLElement) => {
  const rows = Array.from(
    input
      .closest('[role="menu"]')
      ?.querySelectorAll<HTMLElement>('[role^="menuitem"]:not([data-disabled])') ?? [],
  );
  const isAfter = (row: HTMLElement) =>
    (input.compareDocumentPosition(row) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
  return {
    before: rows.filter((row) => !isAfter(row)).at(-1),
    after: rows.find(isAfter),
  };
};

/**
 * The name filter at the top of a column-picker menu (issues 373, 582). The
 * menu shows it whenever its list is long enough to scroll.
 * Used by: MetadataColumnSelector (Show metadata), ColumnComparisonSelector (Compare to).
 *
 * The box is not a menu row, so the menu's own arrow keys pass over it. It
 * takes its place in the order itself: Arrow Up from the row below it and
 * Arrow Down from the row above it go to the box, and the arrow keys in the
 * box go to those rows.
 */
export function ColumnMenuFilter({ value, onChange }: ColumnMenuFilterProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const input = inputRef.current;
    const menu = input?.closest<HTMLElement>('[role="menu"]');
    if (!input || !menu) return;
    // Before the menu's own handling, which would move past the box.
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.target === input) return;
      const { before, after } = rowsAround(input);
      const intoBox =
        (event.key === 'ArrowUp' && event.target === after) ||
        (event.key === 'ArrowDown' && event.target === before);
      if (!intoBox) return;
      event.preventDefault();
      event.stopPropagation();
      input.focus();
    };
    menu.addEventListener('keydown', onKeyDown, true);
    return () => {
      menu.removeEventListener('keydown', onKeyDown, true);
    };
  }, []);

  return (
    <div className="relative px-1 pb-1">
      <Search
        aria-hidden="true"
        className="pointer-events-none absolute top-2 left-3 size-3.5 text-description"
      />
      <input
        ref={inputRef}
        type="search"
        aria-label="Filter columns by name"
        placeholder="Filter columns…"
        value={value}
        onChange={(event) => {
          onChange(event.target.value);
        }}
        onKeyDown={(event) => {
          // Keys pressed while an input method composes a word belong to it:
          // its arrows pick a candidate and its Escape drops the word.
          if (event.nativeEvent.isComposing) {
            event.stopPropagation();
            return;
          }
          if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            const { before, after } = rowsAround(event.currentTarget);
            const next = event.key === 'ArrowDown' ? after : before;
            if (next) {
              event.preventDefault();
              next.focus();
            }
            event.stopPropagation();
            return;
          }
          // Keep typing in the box: the menu would jump to items by letter.
          if (event.key !== 'Escape') event.stopPropagation();
        }}
        className="h-7 w-full rounded-sm border border-input-border bg-editor pr-2 pl-7 text-body placeholder:text-description focus:border-focus focus:outline-hidden"
      />
    </div>
  );
}
