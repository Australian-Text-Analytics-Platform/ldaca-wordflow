import { Check, ChevronDown, Maximize2, Minimize2, Pin } from 'lucide-react';
import { DropdownMenu as DropdownMenuPrimitive } from 'radix-ui';

import HelpIcon from '@/components/help/HelpIcon';
import { MiddleFadeLabel } from '@/components/layout/sidebar/MiddleFadeLabel';
import { EditorTabs, type EditorTabItem } from '@/components/tabs';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { toNodeTabTint } from '@/lib/nodeColor';
import { cn } from '@/lib/utils';
import { useLayoutFocusStore } from '@/stores/layoutFocusStore';
import type { WorkspaceSelectionTabsState } from '../hooks/useWorkspaceDataTable';

type WorkspaceSelectionTabsProps = WorkspaceSelectionTabsState;

/**
 * What a tab's pin does when clicked. An unpinned tab is there only while its
 * Data Block is selected, so unpinning an unselected one closes it.
 */
const pinLabel = (tab: { isPinned: boolean; isSelected: boolean }): string =>
  !tab.isPinned ? 'Pin tab' : tab.isSelected ? 'Unpin tab' : 'Unpin and close tab';

/**
 * The Data Editor's title row: the title, one tab per selected or pinned Data
 * Block, and a list of all tabs for quick switching (issue 206).
 * Rendered by: WorkspaceDataTableFeature component.
 * Flow: reuse the shared `EditorTabs` strip (drag to reorder, close, pin, and
 * double-click the active tab to rename its Data Block); the list at the right
 * end shows every tab alphabetically, each with its pin. Before it, Maximise
 * Data Editor gives the table the whole window, and Restore layout brings the
 * layout back.
 *
 * A pinned tab stays when its Data Block is deselected (Chao, 4 Dec 2026);
 * the selection store owns that rule.
 */
export const WorkspaceSelectionTabs = ({
  shouldShowTabs,
  tabs,
  onTabChange,
  onTabClose,
  onTabReorder,
  onTabTogglePin,
  onTabRename,
}: WorkspaceSelectionTabsProps) => {
  const maximised = useLayoutFocusStore((state) => state.maximised === 'data-editor');
  const maximise = useLayoutFocusStore((state) => state.maximise);
  const restore = useLayoutFocusStore((state) => state.restore);
  if (!shouldShowTabs) {
    return null;
  }

  const items: EditorTabItem[] = tabs.map((tab) => ({
    id: tab.id,
    title: tab.label,
    pinned: tab.isPinned,
    pinLabel: pinLabel(tab),
    // The Data Block's colour, as in the Project Graph (issue 561).
    ...(tab.color ? { tint: toNodeTabTint(tab.color) } : {}),
  }));
  const activeTabId = tabs.find((tab) => tab.isActive)?.id ?? null;
  const sortedTabs = tabs.toSorted((left, right) =>
    left.label.localeCompare(right.label, undefined, { sensitivity: 'base', numeric: true }),
  );

  return (
    <div className="flex shrink-0 items-end gap-1 border-b border-surface-border bg-panel pl-2">
      <div className="flex shrink-0 items-center gap-1 self-center pt-[8px]">
        <h3 className="text-body font-medium text-foreground">Data Editor</h3>
        <HelpIcon
          targetKey="ui.data-viewer"
          label="Data Editor"
          className="h-5 w-5 shrink-0 text-description"
        />
      </div>
      <EditorTabs
        className="min-w-0 flex-1"
        aria-label="Data Block tabs"
        tabs={items}
        activeTabId={activeTabId}
        onActivate={onTabChange}
        onClose={onTabClose}
        onTogglePin={onTabTogglePin}
        onReorder={onTabReorder}
        onRename={onTabRename}
      />
      <button
        type="button"
        aria-label={maximised ? 'Restore layout' : 'Maximise Data Editor'}
        title={maximised ? 'Restore layout (Esc)' : 'Maximise Data Editor'}
        data-testid="data-editor-maximise"
        className="mb-[4px] inline-flex size-6 shrink-0 items-center justify-center rounded-sm text-description hover:bg-list-hover hover:text-foreground focus-visible:outline-1 focus-visible:outline-focus"
        onClick={() => {
          if (maximised) restore();
          else maximise('data-editor');
        }}
      >
        {maximised ? (
          <Minimize2 className="size-3.5" aria-hidden="true" />
        ) : (
          <Maximize2 className="size-3.5" aria-hidden="true" />
        )}
      </button>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            aria-label="All Data Block tabs"
            title="All tabs"
            className="mr-1 mb-[4px] inline-flex size-6 shrink-0 items-center justify-center rounded-sm text-description hover:bg-list-hover hover:text-foreground focus-visible:outline-1 focus-visible:outline-focus"
          >
            <ChevronDown className="size-4" aria-hidden="true" />
          </button>
        </DropdownMenuTrigger>
        {/* Sized to the names, up to a wide cap; longer names keep their start
            and end with the middle faded (issue 208). */}
        <DropdownMenuContent
          align="end"
          className="max-h-80 w-max min-w-64 max-w-[min(36rem,calc(100vw-2rem))] overflow-y-auto"
        >
          {sortedTabs.map((tab) => (
            // Two menu items to a row, so the arrow keys reach the pin too.
            <div key={tab.id} role="none" className="flex items-center gap-0.5">
              <DropdownMenuItem
                className="min-w-0 flex-1"
                onSelect={() => {
                  if (!tab.isActive) onTabChange(tab.id);
                }}
              >
                <Check
                  className={tab.isActive ? 'size-3.5 shrink-0' : 'size-3.5 shrink-0 opacity-0'}
                  aria-hidden="true"
                />
                <MiddleFadeLabel text={tab.label} className="flex-1" />
              </DropdownMenuItem>
              <DropdownMenuPrimitive.CheckboxItem
                checked={tab.isPinned}
                aria-label={`${pinLabel(tab)}: ${tab.label}`}
                title={pinLabel(tab)}
                // The list stays open, to pin several tabs in one go.
                onSelect={(event) => {
                  event.preventDefault();
                  onTabTogglePin(tab.id);
                }}
                className={cn(
                  'flex size-control-sm shrink-0 cursor-default items-center justify-center rounded-sm outline-hidden transition-colors focus:bg-[var(--vscode-menu-selectionBackground)] focus:text-[var(--vscode-menu-selectionForeground)]',
                  tab.isPinned ? 'text-link' : 'text-description',
                )}
              >
                <Pin
                  className={cn('size-3.5', tab.isPinned && '-rotate-45 fill-current')}
                  aria-hidden="true"
                />
              </DropdownMenuPrimitive.CheckboxItem>
            </div>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
};
