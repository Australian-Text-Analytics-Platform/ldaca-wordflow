import { Loader2, Pin } from 'lucide-react';
import { useEffect } from 'react';
import { cn } from '@/lib/utils';
import { useLayoutFocusStore } from '@/stores/layoutFocusStore';
import { Skeleton } from '@/components/ui/skeleton';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { WorkspaceDataHeader } from './WorkspaceDataHeader';
import { WorkspaceSelectionTabs } from './WorkspaceSelectionTabs';
import { WorkspaceTable } from './WorkspaceTable';
import { useDataEditorDropTarget } from '../hooks/useDataEditorDropTarget';
import { useWorkspaceDataTable } from '../hooks/useWorkspaceDataTable';

export type WorkspaceDataTableFeatureProps = Record<string, never>;

/**
 * Loading placeholder shown while selected node rows are fetching.
 * Rendered within `WorkspaceDataTableFeature` because data-view loading needs a table-shaped placeholder.
 * Flow: render a spinner label followed by table-shaped skeleton rows so the data view keeps its expected layout while rows load.
 */
const LoadingState = () => (
  <div className="space-y-4 p-6">
    <div className="flex items-center gap-2 text-body text-description">
      <Loader2 className="h-4 w-4 animate-spin" />
      <span>Loading Data Block…</span>
    </div>
    <div className="space-y-4">
      <div className="flex items-center gap-4">
        <Skeleton className="h-6 w-40" />
        <Skeleton className="h-6 w-32" />
        <Skeleton className="h-6 w-20" />
      </div>
      <div className="space-y-3 rounded-lg border border-dashed border-surface-border/50 p-4">
        {Array.from({ length: 6 }).map((_, index) => (
          <div key={index} className="grid grid-cols-4 gap-4">
            <Skeleton className="h-3 w-full" />
            <Skeleton className="h-3 w-full" />
            <Skeleton className="h-3 w-full" />
            <Skeleton className="h-3 w-full" />
          </div>
        ))}
      </div>
    </div>
  </div>
);

/**
 * Empty placeholder shown until a Data Block is open in the Data Editor.
 * Rendered within `WorkspaceDataTableFeature` because the feature needs an idle state before a block is opened.
 * Flow: render the heading and prompt directly on the data surface when the Data Editor has no tab.
 */
const EmptyState = () => (
  <div className="flex h-full items-center justify-center p-6 text-center">
    <div>
      <h3 className="text-body font-semibold text-foreground">No Data Block open</h3>
      <p className="mt-1 text-label-secondary text-description">
        Select a Data Block in the Project Graph to see its data, or drag one here to keep it open.
      </p>
    </div>
  </div>
);

/**
 * The highlight over the Data Editor while a Data Block is dragged from the
 * Project Graph: a dashed outline marks it as a place to drop, and with the
 * pointer over it a label says what a release does. The label has a nearly
 * opaque backdrop so it reads over the table or the empty state. It ignores
 * the pointer: the drop is resolved from the box underneath.
 */
const DropHighlight = ({ over }: { over: boolean }) => (
  <div
    aria-hidden="true"
    data-testid="data-editor-drop-highlight"
    data-drag-over={over || undefined}
    className={cn(
      'pointer-events-none absolute inset-0 z-20 flex items-center justify-center gap-2 rounded-md border-2 border-dashed px-4 text-center text-body font-medium',
      over ? 'border-button bg-surface/95 text-foreground' : 'border-surface-border-foreground/40',
    )}
  >
    {over ? (
      <>
        <Pin className="size-4 shrink-0 -rotate-45" aria-hidden="true" />
        Drop here to open as a pinned tab
      </>
    ) : null}
  </div>
);

/**
 * Feature shell that renders the Data Block tabs, header, and server table.
 * Rendered by `WorkspaceView`; `useWorkspaceDataTable` supplies its view model.
 * Flow: read the table view model, branch to loading or empty states, then render the tabs, header actions, and the server-backed table.
 * The whole shell, empty or not, takes a Data Block dragged from the Project
 * Graph (`useDataEditorDropTarget`).
 */
export function WorkspaceDataTableFeature(_props: WorkspaceDataTableFeatureProps) {
  const { selectedNode, header, tabs, table, loading, nodeActions, switchGuard } =
    useWorkspaceDataTable();
  const drop = useDataEditorDropTarget();
  // A maximised Data Editor with no tab left to show gives the layout back.
  // `selectedNode` is the block of the tab shown, selected or pinned. Loading
  // a Data Block is not that: the title row only steps aside.
  const nothingOpen = !loading.nodeData && !selectedNode;
  useEffect(() => {
    if (!nothingOpen) return;
    const { maximised, restore } = useLayoutFocusStore.getState();
    if (maximised === 'data-editor') restore();
  }, [nothingOpen]);
  const guardDialog = (
    <AlertDialog open={switchGuard !== null}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>
            Discard your unfinished {switchGuard?.toolLabel} on {switchGuard?.nodeName}?
          </AlertDialogTitle>
          <AlertDialogDescription>
            The settings have not been applied. Keep editing to return to that Data Block.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel onClick={switchGuard?.onKeepEditing}>Keep editing</AlertDialogCancel>
          <AlertDialogAction onClick={switchGuard?.onDiscard}>Discard</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );

  return (
    <div
      className="relative flex h-full min-h-0 flex-col"
      data-testid="data-editor"
      {...drop.targetProps}
    >
      {loading.nodeData ? (
        <LoadingState />
      ) : !selectedNode ? (
        <EmptyState />
      ) : (
        <>
          <WorkspaceSelectionTabs {...tabs} />
          <div className="flex min-h-0 flex-1 flex-col">
            <WorkspaceDataHeader
              info={header}
              onUndo={nodeActions.onUndo}
              onRedo={nodeActions.onRedo}
              onDeleteColumns={nodeActions.onDeleteColumns}
              onOpenTool={nodeActions.onOpenTool}
            />
            <div className="min-h-0 flex-1">
              <WorkspaceTable {...table} onOpenTool={nodeActions.onOpenTool} />
            </div>
          </div>
        </>
      )}
      {drop.dragActive ? <DropHighlight over={drop.dragOver} /> : null}
      {loading.nodeData ? null : guardDialog}
    </div>
  );
}
