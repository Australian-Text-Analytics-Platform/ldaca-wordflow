/**
 * VS Code-style editor tab strip with dependency-free drag interaction based on
 * adamschwartz/chrome-tabs (MIT). Tabs use contiguous 32px hit targets with
 * inset 24px fills, matching VS Code's current Modern UI geometry.
 *
 * Controlled + reusable: the parent owns tab data and persistence while this
 * component owns only transient drag and inline-rename state.
 */

import { StripScrollBar, type StripScrollMetrics } from './StripScrollBar';
import { ChevronLeft, ChevronRight, Pin, Plus, X } from 'lucide-react';
import {
  type KeyboardEvent,
  type ReactNode,
  type PointerEvent as ReactPointerEvent,
  useEffect,
  useReducer,
  useRef,
  useState,
} from 'react';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';
import { useInlineRename } from '@/lib/rename/useInlineRename';
import { cn } from '@/lib/utils';
import {
  createEditorTabsInteractionState,
  editorTabsInteractionReducer,
} from './editorTabsInteractionState';
import {
  closestIndex,
  computeContentTabWidths,
  computeTabPositions,
  computeTotalWidth,
  moveInOrder,
  TAB_MAX_WIDTH,
  TAB_MIN_WIDTH,
} from './editorTabsLayout';

export interface EditorTabItem {
  id: string;
  title: string;
  /**
   * Hover text. Without it the tooltip repeats the title, which helps for
   * named tabs that get cut off; fixed tool tabs say what the tool does.
   */
  tooltip?: string;
  icon?: ReactNode;
  /** With `onTogglePin`: whether the tab is pinned (its pin is filled). */
  pinned?: boolean;
  /** With `onTogglePin`: the pin's label, when "Pin tab" or "Unpin tab" does not say enough. */
  pinLabel?: string;
  /** Fills for a tab with its own colour: when it is on show, and when it is not. */
  tint?: { active: string; inactive: string };
  tabDomId?: string;
  panelDomId?: string;
  'data-guidance'?: string;
}

export interface EditorTabsProps {
  tabs: EditorTabItem[];
  activeTabId: string | null;
  onActivate: (id: string) => void;
  onReorder?: (orderedIds: string[]) => void;
  onClose?: (id: string) => void;
  /**
   * Gives every tab a pin before its title: hollow, or filled when the tab is
   * `pinned`. What a pin keeps is the parent's to decide.
   */
  onTogglePin?: (id: string) => void;
  onCreate?: () => void;
  /**
   * Applies a new tab name. Reject (or resolve false) to keep the rename box
   * open with the text selected (issue 210).
   */
  onRename?: (id: string, title: string) => unknown;
  className?: string;
  'aria-label'?: string;
}

/** The tab's inline rename box, following the shared rename rule (issue 210). */
function TabRenameInput({
  title,
  onSubmit,
  onClose,
}: {
  title: string;
  onSubmit: (title: string) => unknown;
  onClose: () => void;
}) {
  const { inputProps } = useInlineRename({ original: title, onSubmit, onClose });
  return (
    <input
      {...inputProps}
      onPointerDown={(event) => {
        event.stopPropagation();
      }}
      className="relative z-10 mx-[8px] h-[24px] w-full min-w-0 bg-transparent text-[13px] outline-none"
      aria-label="Rename tab"
    />
  );
}

const TAB_HEIGHT = 32;
const CREATE_BUTTON_WIDTH = 32;
const DRAG_THRESHOLD = 4;
const TITLE_LEADING_WIDTH = 8;
const TITLE_TRAILING_WIDTH = 8;
const CLOSE_ACTION_WIDTH = 24;
/** The pin's share of a tab: its 24px button starts 2px in, the title 26px in. */
const PIN_ACTION_WIDTH = 18;
const ICON_AND_GAP_WIDTH = 22;
const TITLE_WIDTH_SLACK = 4;

interface DragState {
  tabId: string;
  pointerId: number;
  startX: number;
  homeLeft: number;
  moved: boolean;
}

const EDGE_FADE = '32px';

/** Fades the strip's edges where tabs are hidden past them (issue 157). */
function edgeMask(hidden: { left: boolean; right: boolean }): React.CSSProperties | undefined {
  if (!hidden.left && !hidden.right) return undefined;
  const start = hidden.left ? `transparent, black ${EDGE_FADE}` : 'black, black';
  const end = hidden.right ? `black calc(100% - ${EDGE_FADE}), transparent` : 'black, black';
  const mask = `linear-gradient(to right, ${start}, ${end})`;
  return { maskImage: mask, WebkitMaskImage: mask };
}

/** Scrolls most of a strip's width, keeping one tab of context. */
/** The strip's `px-[8px]` side padding, around the tab row. */
const STRIP_SIDE_PADDING = 8;

function scrollStep(element: HTMLElement | null): number {
  return element ? Math.max(element.clientWidth * 0.8, TAB_MIN_WIDTH) : 0;
}

/** A small button at a strip's end that shows more tabs are out of view. */
function EdgeScrollButton({ side, onClick }: { side: 'left' | 'right'; onClick: () => void }) {
  const Icon = side === 'left' ? ChevronLeft : ChevronRight;
  return (
    <button
      type="button"
      aria-label={side === 'left' ? 'Show earlier tabs' : 'Show more tabs'}
      title={side === 'left' ? 'Show earlier tabs' : 'Show more tabs'}
      onClick={onClick}
      className={cn(
        'absolute top-[12px] z-30 flex size-[24px] items-center justify-center rounded-[4px] border border-surface-border bg-panel text-description hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus',
        side === 'left' ? 'left-0' : 'right-0',
      )}
    >
      <Icon className="size-[16px]" aria-hidden="true" />
    </button>
  );
}

/** Renders the shared editor tab strip and owns drag and inline-rename state. */
export function EditorTabs({
  tabs,
  activeTabId,
  onActivate,
  onReorder,
  onClose,
  onTogglePin,
  onCreate,
  onRename,
  className,
  'aria-label': ariaLabel = 'Tabs',
}: EditorTabsProps) {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const [containerWidth, setContainerWidth] = useState(0);
  // Whether tabs are hidden past either end, for the edge indicators (issue 157).
  const [hiddenEdges, setHiddenEdges] = useState({ left: false, right: false });
  // Scroll position for the strip's own scroll bar.
  const [scrollMetrics, setScrollMetrics] = useState<StripScrollMetrics>({
    scrollLeft: 0,
    clientWidth: 0,
    scrollWidth: 0,
  });
  const updateHiddenEdges = () => {
    const element = scrollRef.current;
    if (!element) return;
    const { scrollLeft, clientWidth, scrollWidth } = element;
    setScrollMetrics((current) =>
      current.scrollLeft === scrollLeft &&
      current.clientWidth === clientWidth &&
      current.scrollWidth === scrollWidth
        ? current
        : { scrollLeft, clientWidth, scrollWidth },
    );
    const left = element.scrollLeft > 1;
    const right = element.scrollLeft + element.clientWidth < element.scrollWidth - 1;
    setHiddenEdges((current) =>
      current.left === left && current.right === right ? current : { left, right },
    );
  };
  const [interactionState, dispatchInteraction] = useReducer(
    editorTabsInteractionReducer,
    undefined,
    createEditorTabsInteractionState,
  );
  const {
    drag: { order: dragOrder, tabId: dragTabId, deltaX: dragDeltaX, homeLeft: dragHomeLeft },
    rename: { id: renamingId },
  } = interactionState;
  const dragRef = useRef<DragState | null>(null);
  const tabRefs = useRef(new Map<string, HTMLDivElement>());
  const titleMeasureRefs = useRef(new Map<string, HTMLSpanElement>());
  const [naturalWidths, setNaturalWidths] = useState<Map<string, number>>(() => new Map());

  useEffect(() => {
    const element = scrollRef.current;
    if (!element) return undefined;
    const update = () => {
      setContainerWidth(element.clientWidth);
      updateHiddenEdges();
    };
    update();
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(update);
    observer?.observe(element);
    if (element.firstElementChild) observer?.observe(element.firstElementChild);
    window.addEventListener('resize', update);
    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', update);
    };
  }, []);

  const tabsById = new Map(tabs.map((tab) => [tab.id, tab]));
  const orderIds = (() => {
    const propIds = tabs.map((tab) => tab.id);
    if (!dragOrder) return propIds;
    const ordered = dragOrder.filter((id) => tabsById.has(id));
    for (const id of propIds) {
      if (!ordered.includes(id)) ordered.push(id);
    }
    return ordered;
  })();

  const orderedNatural = orderIds.map((id) => naturalWidths.get(id) ?? TAB_MAX_WIDTH);
  const widths = computeContentTabWidths(orderedNatural);
  const positions = computeTabPositions(widths);
  const totalWidth = computeTotalWidth(widths);

  // Keep the active tab in view (issue 218): a remount starts at the left end,
  // and the active tab is usually the newest, on the right. Runs when the
  // active tab or its slot changes, never on a manual scroll and not when the
  // strip is resized (issue 301), which used to undo a scroll the user made.
  const activeIndex = activeTabId ? orderIds.indexOf(activeTabId) : -1;
  const activeLeft = activeIndex >= 0 ? (positions[activeIndex] ?? null) : null;
  const activeWidth = activeIndex >= 0 ? (widths[activeIndex] ?? 0) : 0;
  useEffect(() => {
    const element = scrollRef.current;
    if (!element || activeLeft === null || dragTabId) return;
    const start = activeLeft;
    const end = activeLeft + activeWidth + 2 * STRIP_SIDE_PADDING;
    if (start < element.scrollLeft) {
      element.scrollLeft = start;
    } else if (end > element.scrollLeft + element.clientWidth) {
      element.scrollLeft = end - element.clientWidth;
    }
    updateHiddenEdges();
  }, [activeTabId, activeLeft, activeWidth, dragTabId]);
  // A resize only refreshes the edge indicators.
  useEffect(() => {
    updateHiddenEdges();
  }, [containerWidth]);

  const titlesKey = tabs.map((tab) => `${tab.id}:${tab.title}`).join('|');
  const widthsKey = widths.join(',');
  useEffect(() => {
    setNaturalWidths((previous) => {
      const next = new Map(previous);
      let changed = false;
      for (const [id, element] of titleMeasureRefs.current) {
        const natural =
          element.offsetWidth +
          TITLE_LEADING_WIDTH +
          TITLE_TRAILING_WIDTH +
          (tabsById.get(id)?.icon ? ICON_AND_GAP_WIDTH : 0) +
          (onClose ? CLOSE_ACTION_WIDTH : 0) +
          (onTogglePin ? PIN_ACTION_WIDTH : 0) +
          TITLE_WIDTH_SLACK;
        if (next.get(id) !== natural) {
          next.set(id, natural);
          changed = true;
        }
      }
      for (const id of next.keys()) {
        if (!tabsById.has(id)) {
          next.delete(id);
          changed = true;
        }
      }
      return changed ? next : previous;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- keyed by layout signature; maps update functionally
  }, [titlesKey, widthsKey, containerWidth]);

  const beginRename = (tab: EditorTabItem) => {
    dispatchInteraction({ type: 'renameStarted', tabId: tab.id });
  };

  const clearDrag = () => {
    dragRef.current = null;
    dispatchInteraction({ type: 'dragCleared' });
  };

  const handlePointerDown = (tab: EditorTabItem, event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || renamingId) return;
    // A press on the pin is the pin's. It still reaches the tab, so the tab's
    // tooltip knows a click is under way and does not open when the pin takes
    // focus.
    if (event.target instanceof Element && event.target.closest('[data-pinned]')) return;
    const index = orderIds.indexOf(tab.id);
    dragRef.current = {
      tabId: tab.id,
      pointerId: event.pointerId,
      startX: event.clientX,
      homeLeft: positions[index] ?? 0,
      moved: false,
    };
    if (onReorder) event.currentTarget.setPointerCapture(event.pointerId);
  };

  const handlePointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (drag?.pointerId !== event.pointerId) return;
    const delta = event.clientX - drag.startX;
    const wasMoved = drag.moved;

    if (!wasMoved) {
      if (Math.abs(delta) < DRAG_THRESHOLD || !onReorder) return;
      drag.moved = true;
      dispatchInteraction({
        type: 'dragStarted',
        tabId: drag.tabId,
        order: orderIds,
        homeLeft: drag.homeLeft,
      });
      onActivate(drag.tabId);
    }

    const order = wasMoved ? (dragOrder ?? orderIds) : orderIds;
    const fromIndex = order.indexOf(drag.tabId);
    const destIndex = closestIndex(drag.homeLeft + delta, positions);
    dispatchInteraction({
      type: 'dragMoved',
      deltaX: delta,
      order: moveInOrder(order, fromIndex, destIndex),
    });
  };

  const handlePointerUp = (tab: EditorTabItem, event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (drag?.pointerId !== event.pointerId) return;
    if (onReorder && event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }

    if (drag.moved) {
      const finalOrder = dragOrder ?? orderIds;
      const changed = finalOrder.some((id, index) => id !== tabs[index]?.id);
      if (changed) onReorder?.(finalOrder);
      clearDrag();
      return;
    }

    dragRef.current = null;
    // A click activates; renaming takes a double-click on the active tab
    // (issue 206), so a stray click on the current tab never starts it.
    if (tab.id !== activeTabId) onActivate(tab.id);
  };

  const handleTabKeyDown = (tab: EditorTabItem, event: KeyboardEvent<HTMLDivElement>) => {
    // Keys typed in the rename box bubble here; leave them to the input so
    // spaces and the arrow, Home, and End keys edit the name.
    if (event.target !== event.currentTarget) return;
    const currentIndex = orderIds.indexOf(tab.id);
    let targetIndex: number | null = null;

    if (event.key === 'ArrowRight') targetIndex = (currentIndex + 1) % orderIds.length;
    else if (event.key === 'ArrowLeft') {
      targetIndex = (currentIndex - 1 + orderIds.length) % orderIds.length;
    } else if (event.key === 'Home') targetIndex = 0;
    else if (event.key === 'End') targetIndex = orderIds.length - 1;
    else if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      onActivate(tab.id);
      return;
    }

    if (targetIndex === null) return;
    event.preventDefault();
    const targetId = orderIds[targetIndex];
    if (!targetId) return;
    onActivate(targetId);
    tabRefs.current.get(targetId)?.focus();
  };

  return (
    <TooltipProvider delayDuration={300} skipDelayDuration={100}>
      {/* The class goes on the outer box so a flex parent can shrink it and the
        strip scrolls, rather than growing to fit every tab (issue 208). */}
      <div className={cn('relative', className)}>
        <div
          ref={scrollRef}
          className="editor-tabs-scroll relative overflow-x-auto overflow-y-hidden px-[8px] pt-[8px]"
          role="tablist"
          aria-label={ariaLabel}
          onScroll={updateHiddenEdges}
          style={edgeMask(hiddenEdges)}
        >
          {/* Clipped to the computed row: Safari otherwise counts the translated,
            absolutely placed tabs as extra overflow and scrolls far past them. */}
          <div
            className="relative overflow-hidden"
            style={{ height: TAB_HEIGHT, width: totalWidth + (onCreate ? CREATE_BUTTON_WIDTH : 0) }}
          >
            {orderIds.map((id, index) => {
              const tab = tabsById.get(id);
              if (!tab) return null;
              const isActive = id === activeTabId;
              const isRenaming = id === renamingId;
              const isDragging = id === dragTabId;
              const isOverflowing =
                (naturalWidths.get(id) ?? TAB_MAX_WIDTH) > (widths[index] ?? TAB_MAX_WIDTH) + 1;
              const displayTitle = tab.title || 'Untitled';
              const slotLeft = positions[index] ?? 0;
              const translateX = isDragging ? dragHomeLeft + dragDeltaX : slotLeft;

              return (
                <Tooltip key={id}>
                  <TooltipTrigger asChild>
                    <div
                      ref={(element) => {
                        if (element) tabRefs.current.set(id, element);
                        else tabRefs.current.delete(id);
                      }}
                      id={tab.tabDomId}
                      role="tab"
                      aria-selected={isActive}
                      aria-controls={tab.panelDomId}
                      tabIndex={isActive ? 0 : -1}
                      data-guidance={tab['data-guidance']}
                      data-editor-tab
                      onKeyDown={(event) => {
                        handleTabKeyDown(tab, event);
                      }}
                      onPointerDown={(event) => {
                        handlePointerDown(tab, event);
                      }}
                      onPointerMove={handlePointerMove}
                      onPointerUp={(event) => {
                        handlePointerUp(tab, event);
                      }}
                      onDoubleClick={() => {
                        if (onRename && id === activeTabId && !isRenaming) beginRename(tab);
                      }}
                      style={{
                        width: widths[index],
                        transform: `translateX(${String(translateX)}px)`,
                      }}
                      className={cn(
                        'group absolute top-0 left-0 flex h-[32px] items-center text-[13px] select-none',
                        isDragging
                          ? 'z-20 cursor-grabbing'
                          : cn(
                              'z-1 transition-[transform,color] duration-150 ease-out',
                              onReorder ? 'cursor-grab' : 'cursor-default',
                            ),
                        isActive
                          ? 'z-10 font-semibold text-foreground'
                          : 'text-description hover:text-foreground',
                      )}
                    >
                      <span
                        aria-hidden="true"
                        data-testid="editor-tab-fill"
                        className={cn(
                          'pointer-events-none absolute inset-x-[2px] inset-y-[4px] rounded-[4px] transition-colors duration-150',
                          isActive
                            ? 'bg-editor-tab-active-background'
                            : 'bg-transparent group-hover:bg-editor-tab-hover-background group-focus-within:bg-editor-tab-hover-background',
                          tab.tint && !isActive && 'group-hover:brightness-95',
                        )}
                        style={
                          tab.tint
                            ? { backgroundColor: isActive ? tab.tint.active : tab.tint.inactive }
                            : undefined
                        }
                      />
                      {isActive ? (
                        // The fill alone fades out on low-contrast screens.
                        <span
                          aria-hidden="true"
                          data-testid="editor-tab-active-indicator"
                          className="pointer-events-none absolute inset-x-[6px] bottom-[4px] h-[2px] rounded-full bg-tab-active-indicator"
                        />
                      ) : null}

                      {isRenaming ? (
                        <TabRenameInput
                          title={tab.title}
                          onSubmit={(title) => onRename?.(id, title)}
                          onClose={() => {
                            dispatchInteraction({ type: 'renameCancelled' });
                          }}
                        />
                      ) : (
                        <span
                          className={cn(
                            'pointer-events-none relative z-10 flex min-w-0 flex-1 items-center gap-[6px] text-left whitespace-nowrap',
                            onTogglePin ? 'pl-[26px]' : 'pl-[8px]',
                            onClose ? 'pr-[28px]' : 'pr-[8px]',
                          )}
                          data-testid="editor-tab-title"
                        >
                          {tab.icon ? <span className="shrink-0">{tab.icon}</span> : null}
                          <span
                            className="min-w-0 overflow-hidden [text-overflow:clip]"
                            style={
                              isOverflowing
                                ? {
                                    maskImage:
                                      'linear-gradient(to right, black calc(100% - 24px), transparent)',
                                    WebkitMaskImage:
                                      'linear-gradient(to right, black calc(100% - 24px), transparent)',
                                  }
                                : undefined
                            }
                          >
                            {displayTitle}
                          </span>
                        </span>
                      )}

                      <span
                        ref={(element) => {
                          if (element) titleMeasureRefs.current.set(id, element);
                          else titleMeasureRefs.current.delete(id);
                        }}
                        aria-hidden="true"
                        data-testid="editor-tab-title-measure"
                        className="pointer-events-none invisible absolute w-max text-[13px] whitespace-nowrap"
                      >
                        {displayTitle}
                      </span>

                      {onTogglePin && !isRenaming ? (
                        <button
                          type="button"
                          aria-label={tab.pinLabel ?? (tab.pinned ? 'Unpin tab' : 'Pin tab')}
                          title={tab.pinLabel ?? (tab.pinned ? 'Unpin tab' : 'Pin tab')}
                          aria-pressed={Boolean(tab.pinned)}
                          data-testid="pin-tab"
                          data-pinned={tab.pinned ? 'true' : 'false'}
                          onDoubleClick={(event) => {
                            event.stopPropagation();
                          }}
                          onClick={(event) => {
                            event.stopPropagation();
                            onTogglePin(id);
                          }}
                          className={cn(
                            'group/pin absolute top-[4px] left-[2px] z-20 flex size-[24px] items-center justify-center transition-colors hover:text-foreground focus-visible:text-foreground focus-visible:outline-none',
                            tab.pinned ? 'text-link' : 'text-description/70',
                          )}
                        >
                          <span
                            aria-hidden="true"
                            className="pointer-events-none absolute inset-[2px] rounded-[3px] bg-transparent transition-colors group-hover/pin:bg-foreground/10 group-focus-visible/pin:bg-foreground/10"
                          />
                          <Pin
                            className={cn(
                              'relative z-10 size-[14px] transition-transform',
                              tab.pinned && '-rotate-45 fill-current',
                            )}
                            aria-hidden="true"
                          />
                        </button>
                      ) : null}

                      {onClose && !isRenaming ? (
                        <button
                          type="button"
                          aria-label="Close tab"
                          onPointerDown={(event) => {
                            event.stopPropagation();
                          }}
                          onClick={(event) => {
                            event.stopPropagation();
                            onClose(id);
                          }}
                          className={cn(
                            'group/close absolute top-[4px] right-[2px] z-20 flex size-[24px] items-center justify-center transition-[color,opacity] hover:text-foreground focus-visible:text-foreground focus-visible:opacity-100 focus-visible:outline-none group-hover:opacity-100 group-focus-within:opacity-100',
                            isActive
                              ? 'text-foreground/70 opacity-100'
                              : 'text-description opacity-0',
                          )}
                        >
                          <span
                            aria-hidden="true"
                            data-testid="close-tab-highlight"
                            className="pointer-events-none absolute inset-[2px] rounded-[3px] bg-transparent transition-colors group-hover/close:bg-foreground/10 group-focus-visible/close:bg-foreground/10"
                          />
                          <X className="relative z-10 size-[16px]" />
                        </button>
                      ) : null}
                    </div>
                  </TooltipTrigger>
                  <TooltipContent
                    side="bottom"
                    className="max-w-xs border border-surface-border bg-widget px-3 py-2 text-body text-widget-foreground"
                  >
                    {tab.tooltip ?? displayTitle}
                  </TooltipContent>
                </Tooltip>
              );
            })}

            {onCreate ? (
              <Tooltip>
                <TooltipTrigger asChild>
                  <button
                    type="button"
                    aria-label="New tab"
                    data-guidance="new-tab"
                    onClick={onCreate}
                    style={{ transform: `translateX(${String(totalWidth)}px)` }}
                    className="group/create absolute top-0 left-0 z-1 flex size-[32px] items-center justify-center text-description transition-colors hover:text-foreground focus-visible:outline-none"
                  >
                    <span className="flex size-[24px] items-center justify-center rounded-[4px] group-hover/create:bg-panel group-focus-visible/create:bg-panel">
                      <Plus className="size-[16px]" />
                    </span>
                  </button>
                </TooltipTrigger>
                {/* Says where tabs are turned off, without relying on hints (issue 359). */}
                <TooltipContent side="bottom">
                  New tab. Tabs can be turned off in Settings → General.
                </TooltipContent>
              </Tooltip>
            ) : null}
          </div>
        </div>
        <StripScrollBar scrollRef={scrollRef} metrics={scrollMetrics} />
        {hiddenEdges.left ? (
          <EdgeScrollButton
            side="left"
            onClick={() => {
              scrollRef.current?.scrollBy({
                left: -scrollStep(scrollRef.current),
                behavior: 'smooth',
              });
            }}
          />
        ) : null}
        {hiddenEdges.right ? (
          <EdgeScrollButton
            side="right"
            onClick={() => {
              scrollRef.current?.scrollBy({
                left: scrollStep(scrollRef.current),
                behavior: 'smooth',
              });
            }}
          />
        ) : null}
      </div>
    </TooltipProvider>
  );
}
