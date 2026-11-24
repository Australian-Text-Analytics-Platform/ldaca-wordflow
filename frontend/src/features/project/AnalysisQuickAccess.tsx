import { useEffect, useId, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { FileText, Search, Table2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { listTabs, type AnalysisKind, type Tab } from '@/features/tools/common/analysisApi';
import { TOOL_DEFINITIONS } from '@/features/tools/toolRegistry';
import type { ToolId } from '@/features/tools/toolIds';
import { plotLabels } from '@/features/tools/plots/plotState';
import { createWildcardMatcher } from '@/lib/wildcardFilter';
import { cn } from '@/lib/utils';
import { graph } from './api';

const labels: Record<AnalysisKind, string> = {
  frequency: 'Frequency',
  concordance: 'Concordance',
  quotation: 'Quotation',
  annotation: 'Annotation',
  'topic-modeling': 'Topic Modelling',
  ...plotLabels,
};
const categories = [
  { key: 'all', label: 'All' },
  { key: 'tabs', label: 'Analysis tabs' },
  { key: 'tools', label: 'Tools' },
  { key: 'blocks', label: 'Data Blocks' },
] as const;
type Category = (typeof categories)[number]['key'];
export type QuickAccessTarget =
  | { type: 'tab'; tab: Tab }
  | { type: 'tool'; tool: ToolId }
  | { type: 'block'; name: string };

/** Project-local navigation overlay; queries are shared with the graph and task navigation. */
export function AnalysisQuickAccess({
  base,
  available,
  label,
  onSelect,
}: {
  base: string;
  available: boolean;
  label: string;
  onSelect: (target: QuickAccessTarget) => void;
}) {
  const [open, setOpen] = useState(false);
  const [category, setCategory] = useState<Category>('all');
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const listId = useId();
  const tabs = useQuery({
    queryKey: ['native', base, 'tabs'],
    queryFn: ({ signal }) => listTabs(base, signal),
    enabled: available && open,
    meta: { reportError: false },
    retry: false,
  });
  const blocks = useQuery({
    queryKey: ['native', base, 'graph', 'logical'],
    queryFn: ({ signal }) => graph(base, signal),
    enabled: available && open,
    meta: { reportError: false },
    retry: false,
  });
  const matcher = createWildcardMatcher(query);
  const matches = (text: string) => !matcher || matcher(text);
  const groups = available
    ? [
        {
          key: 'tabs',
          label: 'Analysis tabs',
          items: (tabs.error ? [] : (tabs.data ?? []))
            .toSorted(
              (a, b) =>
                labels[a.kind].localeCompare(labels[b.kind]) ||
                a.position - b.position ||
                a.name.localeCompare(b.name),
            )
            .map((tab) => ({
              id: `tab:${tab.id}`,
              text: `${labels[tab.kind]} ▸ ${tab.name}`,
              icon: FileText,
              target: { type: 'tab', tab } as QuickAccessTarget,
            })),
        },
        {
          key: 'tools',
          label: 'Tools',
          items: TOOL_DEFINITIONS.map((tool) => ({
            id: `tool:${tool.id}`,
            text: tool.label,
            icon: tool.icon,
            target: { type: 'tool', tool: tool.id } as QuickAccessTarget,
          })),
        },
        {
          key: 'blocks',
          label: 'Data Blocks',
          items: (blocks.error ? [] : (blocks.data?.nodes ?? []))
            .toSorted((a, b) => a.table_name.localeCompare(b.table_name))
            .map((block) => ({
              id: `block:${block.table_name}`,
              text: block.table_name,
              icon: Table2,
              target: { type: 'block', name: block.table_name } as QuickAccessTarget,
            })),
        },
      ]
        .filter((group) => category === 'all' || category === group.key)
        .map((group) => ({ ...group, items: group.items.filter((item) => matches(item.text)) }))
    : [];
  const rows = groups.flatMap((group) => group.items);
  const active = rows.length ? Math.min(activeIndex, rows.length - 1) : -1;
  const activeId = rows[active]?.id;
  useEffect(() => {
    if (open && activeId)
      list.current
        ?.querySelector<HTMLElement>('[data-active="true"]')
        ?.scrollIntoView({ block: 'nearest' });
  }, [open, activeId]);
  const select = (target: QuickAccessTarget) => {
    setOpen(false);
    onSelect(target);
  };
  const showTabs = category === 'all' || category === 'tabs';
  const showBlocks = category === 'all' || category === 'blocks';
  const loading = available && ((showTabs && tabs.isPending) || (showBlocks && blocks.isPending));
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (next) {
          setQuery('');
          setCategory('all');
          setActiveIndex(0);
        }
      }}
    >
      <DialogTrigger asChild>
        <button
          type="button"
          aria-label="Open quick access"
          data-tauri-drag-region="false"
          className="relative flex h-full w-full min-w-0 items-center justify-center rounded-md px-7 text-[13px] outline-hidden hover:bg-list-hover focus-visible:outline-1 focus-visible:outline-focus"
        >
          <Search aria-hidden="true" className="absolute left-1.5 size-[18px] opacity-80" />
          <span className="min-w-0 truncate text-center" data-testid="quick-access-location">
            {label}
          </span>
        </button>
      </DialogTrigger>
      <DialogContent
        placement="quick-access"
        overlayClassName="bg-transparent"
        showCloseButton={false}
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          input.current?.focus();
        }}
      >
        <DialogTitle className="sr-only">Quick access</DialogTitle>
        <DialogDescription className="sr-only">
          Search analysis tabs, tools and visible Data Blocks.
        </DialogDescription>
        <Input
          ref={input}
          role="combobox"
          aria-label="Search quick access"
          placeholder="Search tabs, tools and Data Blocks…"
          aria-expanded
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={activeId ? `${listId}-${activeId}` : undefined}
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            setActiveIndex(0);
          }}
          onKeyDown={(event) => {
            if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
              event.preventDefault();
              setActiveIndex(
                Math.max(
                  0,
                  Math.min(rows.length - 1, active + (event.key === 'ArrowDown' ? 1 : -1)),
                ),
              );
            } else if (event.key === 'Enter') {
              event.preventDefault();
              const row = rows[active];
              if (row) select(row.target);
            }
          }}
        />
        <Tabs
          value={category}
          onValueChange={(value) => {
            const next = categories.find((item) => item.key === value);
            if (next) {
              setCategory(next.key);
              setActiveIndex(0);
            }
          }}
        >
          <TabsList
            aria-label="Search categories"
            className="h-auto w-full flex-wrap justify-start p-0"
          >
            {categories.map((item) => (
              <TabsTrigger key={item.key} value={item.key}>
                {item.label}
              </TabsTrigger>
            ))}
          </TabsList>
          <TabsContent value={category} className="mt-0 min-h-0">
            {!available && (
              <p className="p-3 text-body text-description">
                Open a project to access tabs, tools and Data Blocks.
              </p>
            )}
            {available &&
              [
                {
                  show: showTabs,
                  error: tabs.error,
                  label: 'analysis tabs',
                  retry: () => void tabs.refetch(),
                  busy: tabs.isFetching,
                },
                {
                  show: showBlocks,
                  error: blocks.error,
                  label: 'Data Blocks',
                  retry: () => void blocks.refetch(),
                  busy: blocks.isFetching,
                },
              ].map(
                (source) =>
                  source.show &&
                  source.error && (
                    <div
                      key={source.label}
                      role="alert"
                      className="flex items-center justify-between gap-2 p-2 text-body"
                    >
                      <p>Could not load {source.label}.</p>
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={source.busy}
                        onClick={source.retry}
                      >
                        Retry {source.label}
                      </Button>
                    </div>
                  ),
              )}
            {loading && (
              <p role="status" className="px-2 py-1 text-label-secondary text-description">
                Loading results…
              </p>
            )}
            <div
              id={listId}
              ref={list}
              role="listbox"
              aria-label="Quick access results"
              className="max-h-[50vh] overflow-y-auto"
            >
              {groups.map(
                (group) =>
                  group.items.length > 0 && (
                    <div key={group.key} role="group" aria-label={group.label}>
                      {category === 'all' && (
                        <p className="px-2 pb-1 pt-3 text-label-secondary text-description">
                          {group.label}
                        </p>
                      )}
                      {group.items.map((row) => {
                        const highlighted = row.id === activeId;
                        const Icon = row.icon;
                        return (
                          <button
                            type="button"
                            role="option"
                            tabIndex={-1}
                            aria-selected={highlighted}
                            id={`${listId}-${row.id}`}
                            key={row.id}
                            data-active={highlighted ? 'true' : undefined}
                            className={cn(
                              'flex min-h-8 w-full items-center gap-2 rounded-sm px-2 py-1 text-left text-body',
                              highlighted
                                ? 'bg-list-active text-[var(--vscode-list-activeSelectionForeground)]'
                                : 'text-foreground hover:bg-list-hover',
                            )}
                            onPointerMove={() =>
                              setActiveIndex(rows.findIndex((item) => item.id === row.id))
                            }
                            onClick={() => select(row.target)}
                          >
                            <Icon aria-hidden="true" className="size-4 shrink-0" />
                            <span className="min-w-0 break-words">{row.text}</span>
                          </button>
                        );
                      })}
                    </div>
                  ),
              )}
              {available && !loading && rows.length === 0 && (
                <p className="p-3 text-body text-description">No matching results.</p>
              )}
            </div>
          </TabsContent>
        </Tabs>
      </DialogContent>
    </Dialog>
  );
}
