import { useEffect, useRef, useState, type ReactNode } from 'react';
import { PanelBottomOpen, PanelRightOpen } from 'lucide-react';
import { InsetCard } from './InsetCard';
import { useResizableSplit } from '@/hooks/useResizableSplit';
import { ResizeHandle } from './ResizeHandle';
import { cn } from '@/lib/utils';

/** Graph or Editor above a resizable Data View. Ratios live only until reload. */
export function ProjectPanels({
  controls,
  graph,
  table,
  collapsed = false,
  onToggleCollapse,
}: {
  controls: ReactNode;
  graph: ReactNode;
  table: ReactNode;
  collapsed?: boolean;
  onToggleCollapse?: () => void;
}) {
  const hasTable = Boolean(table);
  const layout = hasTable ? 'open' : 'closed';
  const [motion, setMotion] = useState({ layout, animating: false });
  // Retain only the presentation during exit; the preview target still belongs to ProjectView.
  const [retainedTable, setRetainedTable] = useState(table);
  if (table && table !== retainedTable) setRetainedTable(table);
  if (motion.layout !== layout) setMotion({ layout, animating: true });
  const bottom = useRef<HTMLDivElement>(null);
  const {
    containerRef,
    value: ratio,
    isDragging,
    splitterProps,
  } = useResizableSplit({
    defaultValue: 0.5,
    min: 0.2,
    max: 0.8,
    onLiveUpdate: (value) => {
      if (bottom.current) bottom.current.style.flexBasis = `${String((1 - value) * 100)}%`;
    },
  });
  const finishTransition = () => {
    setMotion({ layout, animating: false });
    if (!hasTable) setRetainedTable(null);
  };
  useEffect(() => {
    if (!motion.animating) return;
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    // Also completes exits when reduced motion or a hidden panel produces no transitionend.
    const timeout = window.setTimeout(
      () => {
        setMotion({ layout, animating: false });
        if (layout === 'closed') setRetainedTable(null);
      },
      reduced || collapsed ? 0 : 200,
    );
    return () => window.clearTimeout(timeout);
  }, [motion.animating, layout, collapsed]);
  if (collapsed)
    return (
      <>
        <button
          type="button"
          onClick={onToggleCollapse}
          className="absolute top-4.5 right-0 z-30 inline-flex h-7 w-7 items-center justify-center rounded-l-full border border-surface-border bg-surface text-foreground max-md:hidden @max-[639px]/project-shell:hidden"
          aria-label="Expand right panel"
          title="Expand right panel"
        >
          <PanelRightOpen className="h-4 w-4" />
        </button>
        <button
          type="button"
          onClick={onToggleCollapse}
          className="hidden w-full items-center justify-center gap-2 border-t border-surface-border bg-surface px-2 py-1 text-body text-foreground max-md:flex @max-[639px]/project-shell:flex"
          aria-label="Expand project panel"
        >
          <PanelBottomOpen className="h-4 w-4" /> Project
        </button>
      </>
    );
  return (
    <div ref={containerRef} className="flex h-full min-h-0 flex-col overflow-hidden bg-transparent">
      <div className="flex min-h-0 flex-1 flex-col" data-testid="project-graph-pane">
        <InsetCard
          className={cn(
            'flex-1 p-2 pt-0 pl-0 max-md:pl-2 @max-[639px]/project-shell:pl-2',
            hasTable && 'pb-0',
          )}
        >
          <div className="shrink-0 border-b border-surface-border bg-panel p-2">{controls}</div>
          <div className="min-h-0 flex-1">{graph}</div>
        </InsetCard>
      </div>
      <div
        ref={bottom}
        data-testid="project-data-pane"
        data-state={layout}
        data-transitioning={motion.animating && !isDragging}
        inert={!hasTable}
        aria-hidden={!hasTable || undefined}
        className={cn(
          'flex min-h-0 shrink-0 flex-col overflow-hidden motion-reduce:transition-none',
          motion.animating && !isDragging
            ? 'transition-[flex-basis] duration-200 ease-in-out'
            : 'transition-none',
        )}
        style={{
          flexBasis: hasTable ? `${String((1 - ratio) * 100)}%` : '0px',
        }}
        onTransitionEnd={(event) => {
          if (event.target === event.currentTarget && event.propertyName === 'flex-basis')
            finishTransition();
        }}
      >
        {retainedTable && (
          <>
            {hasTable && (
              <ResizeHandle
                orientation="horizontal"
                variant="line"
                isDragging={isDragging}
                aria-label="Resize graph and data panels"
                title="Drag or use arrow keys to resize"
                {...splitterProps}
              />
            )}
            <div data-testid="project-data-overlay" className="flex min-h-0 flex-1">
              <InsetCard className="h-full w-full p-2 pt-0 pl-0 max-md:pl-2 @max-[639px]/project-shell:pl-2">
                <div className="min-h-0 flex-1">{retainedTable}</div>
              </InsetCard>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
