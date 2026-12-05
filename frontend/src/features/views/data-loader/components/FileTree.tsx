import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronRightIcon,
  Download as DownloadIcon,
  Eye,
  FileIcon,
  FolderIcon,
  FolderPlus,
  Plus,
  Quote,
  Trash2,
  X,
} from 'lucide-react';
import HelpIcon from '@/components/help/HelpIcon';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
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
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import type {
  FileTreeDirectory,
  FileTreeFile,
  FileTreeNode,
} from '@/features/views/data-loader/types';
import {
  FILE_DRAG_MIME_TYPE,
  canMoveInto,
  countFilesInNode,
  getCitationFile,
  getParentDirectoryPath,
  getVisibleDirectoryChildren,
  selectionRoots,
} from '../utils/fileTreeHelpers';
import { FILE_ADD_DRAG_MIME_TYPE, type FileAddRequest } from '@/stores/fileAddDragStore';
import { useFileRevealStore } from '@/stores/fileRevealStore';
import { useFreshItemsStore } from '@/stores/freshItemsStore';
import { formatBytes } from '../utils/format';
import { useAuth } from '@/features/auth/hooks/useAuth';

interface FileMoveTarget {
  key: string;
  directoryPath: string;
}

interface DeleteTarget {
  path: string;
  name: string;
  type: 'file' | 'directory';
}

const directoryPathsIn = (nodes: FileTreeNode[]): string[] =>
  nodes.flatMap((node) =>
    node.type === 'directory' ? [node.path, ...directoryPathsIn(node.children)] : [],
  );

function FileNameWithSize({ name, size }: { name: string; size: number }) {
  const viewportRef = useRef<HTMLSpanElement>(null);
  const contentRef = useRef<HTMLSpanElement>(null);
  const [isOverflowing, setIsOverflowing] = useState(false);

  useEffect(() => {
    const viewport = viewportRef.current;
    const content = contentRef.current;
    if (!viewport || !content) return;

    const measure = () => {
      setIsOverflowing(content.scrollWidth > viewport.clientWidth + 1);
    };

    measure();
    if (typeof ResizeObserver === 'undefined') return;

    const observer = new ResizeObserver(measure);
    observer.observe(viewport);
    observer.observe(content);
    return () => {
      observer.disconnect();
    };
  }, [name]);

  const fadeMask = 'linear-gradient(to right, black calc(100% - 2rem), transparent)';

  return (
    <div
      data-testid="file-details"
      className="flex min-w-0 flex-[1_1_14rem] items-baseline gap-1.5 overflow-hidden whitespace-nowrap"
    >
      <span
        ref={viewportRef}
        data-testid="file-name-viewport"
        className="block min-w-0 flex-[0_1_auto] overflow-hidden whitespace-nowrap"
        style={isOverflowing ? { maskImage: fadeMask, WebkitMaskImage: fadeMask } : undefined}
        title={isOverflowing ? name : undefined}
      >
        <span
          ref={contentRef}
          className="block w-max whitespace-nowrap text-body font-medium text-foreground"
        >
          {name}
        </span>
      </span>
      <span
        aria-hidden="true"
        data-testid="file-details-separator"
        className="shrink-0 text-label-secondary text-description"
      >
        |
      </span>
      <span data-testid="file-size" className="shrink-0 text-label-secondary text-description">
        {formatBytes(size)}
      </span>
    </div>
  );
}

export interface FileTreeProps {
  nodes: FileTreeNode[];
  selectedFile: string | null;
  loadingFiles: boolean;
  hasWorkspaceSelected: boolean;
  workspaceId: string | null;
  onPreviewFile: (path: string) => void;
  /** `isFolder` adds the folder's text files as one document Data Block. */
  onAddFile: (path: string, isFolder?: boolean) => void;
  onSelectFile: (path: string) => void;
  onDownloadFile: (path: string) => void;
  onDeleteFile: (path: string) => void;
  onCreateFolderInside: (parentPath: string, parentLabel: string) => void;
  onOpenCitation: (directory: FileTreeDirectory, readmePath: string | null) => void;
  onMoveFile: (sourcePath: string, targetDirectoryPath: string) => Promise<void> | void;
  /** Moves several selected files and folders at once (issue 138). */
  onMoveMany?: (sourcePaths: string[], targetDirectoryPath: string) => Promise<void> | void;
  /** Deletes several selected files and folders at once (issue 138). */
  onDeleteMany?: (paths: string[]) => Promise<void> | void;
  /** Downloads a selection as one ZIP that keeps its folders (issue 139). */
  onDownloadMany?: (paths: string[]) => Promise<void> | void;
  /** Opens the Add dialog for a selection of files and folders (issue 309). */
  onAddMany?: (paths: string[]) => void;
}

interface FileTreeContentProps extends FileTreeProps {
  collapsedStorageKey: string;
}

/** Remounts device-local folder presentation when its user/Workspace scope changes. */
export function FileTree(props: FileTreeProps) {
  const userId = useAuth().user?.id ?? '__anonymous__';
  const collapsedStorageKey = `ldaca-wordflow-collapsed-folders-v2:${userId}:${props.workspaceId ?? '__none__'}`;
  return (
    <FileTreeContent
      key={collapsedStorageKey}
      {...props}
      collapsedStorageKey={collapsedStorageKey}
    />
  );
}

/**
 * Renders the nested file browser for uploaded data. `DataLoaderFeature` uses
 * it for preview/add/download/delete actions plus drag-to-move file handling;
 * a row dropped on the Project Graph adds it (`fileAddDragStore`).
 * Rendered by `DataLoaderFeature`; file-browser hooks supply its side-effect callbacks.
 * Flow: build rows from the browser tree, attach move/drop/create-folder handlers, and expose
 * add/preview/delete/download actions for selected files.
 */
function FileTreeContent({
  nodes,
  selectedFile,
  loadingFiles,
  hasWorkspaceSelected,
  collapsedStorageKey,
  onPreviewFile,
  onAddFile,
  onSelectFile,
  onDownloadFile,
  onDeleteFile,
  onCreateFolderInside,
  onOpenCitation,
  onMoveFile,
  onMoveMany,
  onDeleteMany,
  onDownloadMany,
  onAddMany,
}: FileTreeContentProps) {
  const [draggingPaths, setDraggingPaths] = useState<string[]>([]);
  const [selectedPaths, setSelectedPaths] = useState<Set<string>>(() => new Set());
  const [selectionAnchor, setSelectionAnchor] = useState<string | null>(null);
  const [bulkDeleteOpen, setBulkDeleteOpen] = useState(false);
  const [fileMoveTarget, setFileMoveTarget] = useState<FileMoveTarget | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<DeleteTarget | null>(null);

  const [storedCollapsedPaths, setStoredCollapsedPaths] = useState<Set<string>>(() => {
    try {
      const persisted = localStorage.getItem(collapsedStorageKey);
      return persisted ? new Set<string>(JSON.parse(persisted) as string[]) : new Set<string>();
    } catch {
      return new Set<string>();
    }
  });
  const authoritativeDirectoryPaths = useMemo(() => new Set(directoryPathsIn(nodes)), [nodes]);
  const collapsedPaths = useMemo(
    () =>
      new Set([...storedCollapsedPaths].filter((path) => authoritativeDirectoryPaths.has(path))),
    [authoritativeDirectoryPaths, storedCollapsedPaths],
  );

  useEffect(() => {
    if (collapsedPaths.size === storedCollapsedPaths.size) return;
    try {
      localStorage.setItem(collapsedStorageKey, JSON.stringify([...collapsedPaths]));
    } catch {
      // Device-local presentation persistence is best effort.
    }
  }, [collapsedPaths, collapsedStorageKey, storedCollapsedPaths.size]);

  // Show a folder asked for by a finished import's go-to button (issue 235):
  // open it and its parents, select it, scroll to it, then clear the request.
  const revealPath = useFileRevealStore((state) => state.path);
  const revealRequestId = useFileRevealStore((state) => state.requestId);
  const clearReveal = useFileRevealStore((state) => state.clearReveal);
  useEffect(() => {
    if (!revealPath) return;
    if (!authoritativeDirectoryPaths.has(revealPath)) {
      // Wait for the tree to load; a folder that no longer exists is dropped.
      if (nodes.length > 0) clearReveal();
      return;
    }
    const path = revealPath;
    const parts = path.split('/');
    const opened = new Set(parts.map((_part, index) => parts.slice(0, index + 1).join('/')));
    let scrollFrame = 0;
    // State changes run in a frame callback, not in the effect body (React
    // Compiler rule); the scroll waits one more frame for the opened rows.
    const frame = requestAnimationFrame(() => {
      setStoredCollapsedPaths((previous) => {
        const next = new Set([...previous].filter((candidate) => !opened.has(candidate)));
        try {
          localStorage.setItem(collapsedStorageKey, JSON.stringify(Array.from(next)));
        } catch {
          // Device-local presentation persistence is best effort.
        }
        return next;
      });
      setSelectedPaths(new Set([path]));
      setSelectionAnchor(path);
      clearReveal();
      scrollFrame = requestAnimationFrame(() => {
        document
          .querySelector(`[data-folder-path="${CSS.escape(path)}"]`)
          ?.scrollIntoView({ block: 'center' });
      });
    });
    return () => {
      cancelAnimationFrame(frame);
      cancelAnimationFrame(scrollFrame);
    };
  }, [
    authoritativeDirectoryPaths,
    clearReveal,
    collapsedStorageKey,
    nodes.length,
    revealPath,
    revealRequestId,
  ]);

  const handleToggleCollapse = (path: string, isOpen: boolean) => {
    setStoredCollapsedPaths((previous) => {
      const next = new Set(
        [...previous].filter((candidate) => authoritativeDirectoryPaths.has(candidate)),
      );
      if (isOpen) {
        next.delete(path);
      } else {
        next.add(path);
      }
      try {
        localStorage.setItem(collapsedStorageKey, JSON.stringify(Array.from(next)));
      } catch (e) {
        console.error("Couldn't persist collapsed folders:", e);
      }
      return next;
    });
  };

  /**
   * Recovers the dragged file path from custom drag metadata with a local state
   * fallback for browsers that clear dataTransfer during nested drag events.
   * Called by directory hover and drop handlers.
   */
  const getDraggedPaths = (event: React.DragEvent<HTMLElement>): string[] => {
    if (draggingPaths.length > 0) return draggingPaths;
    const customPath = event.dataTransfer.getData(FILE_DRAG_MIME_TYPE);
    if (customPath) return [customPath];
    const plainTextPath = event.dataTransfer.getData('text/plain');
    return plainTextPath ? [plainTextPath] : [];
  };

  /**
   * Blocks no-op moves into the file's current parent. Directory hover/drop
   * handlers use this before showing an active target or calling the API.
   * Called by move-target rendering, drag-over, and drop paths.
   */
  const canDropIntoDirectory = (sourcePaths: string[], targetDirectoryPath: string): boolean =>
    canMoveInto(sourcePaths, targetDirectoryPath);

  /**
   * Drives drag styling for the exact directory/file-row target currently able
   * to receive the dragged file.
   * Called while rendering directory and file-row drop targets.
   */
  const isFileMoveTargetActive = (targetKey: string, targetDirectoryPath: string): boolean => {
    return (
      fileMoveTarget?.key === targetKey &&
      fileMoveTarget.directoryPath === targetDirectoryPath &&
      canDropIntoDirectory(draggingPaths, targetDirectoryPath)
    );
  };

  /**
   * Seeds browser drag metadata for a file row. Row drag handles call this so
   * drop targets can recover the source path without prop drilling.
   * Attached by `renderFile` to each draggable file row's `onDragStart`.
   */
  const handleTreeFileDragStart = (
    event: React.DragEvent<HTMLElement>,
    path: string,
    isFolder: boolean,
  ) => {
    event.stopPropagation();
    // Dragging a selected row moves the whole selection; otherwise just the row.
    const paths = selectedPaths.has(path) ? selectionRoots(selectedPaths) : [path];
    // Dropped on the Project Graph, the same rule picks the Add: a ticked row
    // adds the selection (the toolbar's Add), any other row itself.
    const addRequest: FileAddRequest = liveSelected.has(path)
      ? { kind: 'selection', paths: selectionRoots(liveSelected) }
      : { kind: 'item', path, isFolder };
    // Move inside the tree, copy (add) onto the Project Graph.
    event.dataTransfer.effectAllowed = 'copyMove';
    event.dataTransfer.setData(FILE_DRAG_MIME_TYPE, path);
    event.dataTransfer.setData(FILE_ADD_DRAG_MIME_TYPE, JSON.stringify(addRequest));
    event.dataTransfer.setData('text/plain', path);
    setDraggingPaths(paths);
    setFileMoveTarget(null);
  };

  /**
   * Clears local drag bookkeeping after a file move attempt completes or is
   * cancelled by the browser.
   * Attached by `renderFile` to each draggable file row's `onDragEnd`.
   */
  const handleTreeFileDragEnd = () => {
    setDraggingPaths([]);
    setFileMoveTarget(null);
  };

  /**
   * Marks a directory/file-row parent as a valid move destination while the
   * dragged file is over it.
   * Shared by directory rows and file-row parent drop zones.
   */
  const handleDirectoryDragOver = (
    targetKey: string,
    targetDirectoryPath: string,
    event: React.DragEvent<HTMLElement>,
  ) => {
    // An internal drag stops at the row under the pointer, so a row that
    // rejects the drop never hands it to the root drop zone. OS file drags
    // (uploads) carry no internal paths and keep bubbling to the upload zone.
    if (draggingPaths.length > 0) event.stopPropagation();
    const sourcePaths = getDraggedPaths(event);
    if (!canDropIntoDirectory(sourcePaths, targetDirectoryPath)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'move';
    setFileMoveTarget({ key: targetKey, directoryPath: targetDirectoryPath });
  };

  /**
   * Removes move-target highlighting only when the drag leaves the whole row,
   * not when it moves between children inside the row.
   * Shared by directory and file-row `onDragLeave` props.
   */
  const handleDirectoryDragLeave = (targetKey: string, event: React.DragEvent<HTMLElement>) => {
    const relatedTarget = event.relatedTarget;
    if (relatedTarget instanceof Node && event.currentTarget.contains(relatedTarget)) return;
    setFileMoveTarget((current) => (current?.key === targetKey ? null : current));
  };

  /**
   * Completes a file move into the target directory. File and folder rows share
   * this drop path through the parent `onMoveFile` callback.
   * Shared by directory and file-row `onDrop` props.
   */
  const handleDirectoryDrop = async (
    targetDirectoryPath: string,
    event: React.DragEvent<HTMLElement>,
  ) => {
    if (draggingPaths.length > 0) event.stopPropagation();
    const sourcePaths = getDraggedPaths(event);
    if (!canDropIntoDirectory(sourcePaths, targetDirectoryPath)) return;
    event.preventDefault();
    setFileMoveTarget(null);
    setDraggingPaths([]);
    const moving = sourcePaths.filter(
      (path) => getParentDirectoryPath(path) !== targetDirectoryPath,
    );
    if (moving.length === 1 && moving[0]) await onMoveFile(moving[0], targetDirectoryPath);
    else if (onMoveMany) await onMoveMany(moving, targetDirectoryPath);
    setSelectedPaths(new Set());
  };

  // Paths that still exist; a refresh drops deleted or moved entries.
  const allPaths = useMemo(() => {
    const paths = new Set<string>();
    const visit = (list: FileTreeNode[]) => {
      for (const node of list) {
        paths.add(node.path);
        if (node.type === 'directory') visit(node.children);
      }
    };
    visit(nodes);
    return paths;
  }, [nodes]);

  // A new upload or import pulses until its row is clicked (issue 443). The
  // newest is shown once it is in the tree: its parents open and it scrolls
  // into view.
  const freshPaths = useFreshItemsStore((state) => state.paths);
  const freshScroll = useFreshItemsStore((state) => state.scrollRequest);
  const clearFreshScroll = useFreshItemsStore((state) => state.clearScrollRequest);
  const clearFreshPath = useFreshItemsStore((state) => state.clearPath);
  useEffect(() => {
    if (freshScroll?.kind !== 'path' || !allPaths.has(freshScroll.key)) return;
    const path = freshScroll.key;
    const parts = path.split('/');
    const parents = new Set(
      parts.slice(0, -1).map((_part, index) => parts.slice(0, index + 1).join('/')),
    );
    let scrollFrame = 0;
    const frame = requestAnimationFrame(() => {
      setStoredCollapsedPaths((previous) => {
        const next = new Set([...previous].filter((candidate) => !parents.has(candidate)));
        if (next.size === previous.size) return previous;
        try {
          localStorage.setItem(collapsedStorageKey, JSON.stringify(Array.from(next)));
        } catch {
          // Device-local presentation persistence is best effort.
        }
        return next;
      });
      clearFreshScroll();
      scrollFrame = requestAnimationFrame(() => {
        const escaped = CSS.escape(path);
        document
          .querySelector(`[data-file-path="${escaped}"], [data-folder-path="${escaped}"]`)
          ?.scrollIntoView({ block: 'center' });
      });
    });
    return () => {
      cancelAnimationFrame(frame);
      cancelAnimationFrame(scrollFrame);
    };
  }, [allPaths, clearFreshScroll, collapsedStorageKey, freshScroll]);
  const liveSelected = new Set([...selectedPaths].filter((path) => allPaths.has(path)));
  const selecting = liveSelected.size > 0;

  /** Visible rows in display order, for Shift-click ranges. */
  const visibleOrder: string[] = [];
  const collectVisible = (list: FileTreeNode[]) => {
    for (const node of list) {
      visibleOrder.push(node.path);
      if (node.type === 'directory' && !collapsedPaths.has(node.path)) {
        collectVisible(getVisibleDirectoryChildren(node));
      }
    }
  };
  collectVisible(nodes);

  const setSelection = (next: Set<string>) => {
    setSelectedPaths(next);
  };

  /** Toggle one row; with Shift, select the range from the last clicked row. */
  const selectRow = (path: string, range: boolean) => {
    const next = new Set(liveSelected);
    if (range && selectionAnchor && visibleOrder.includes(selectionAnchor)) {
      const from = visibleOrder.indexOf(selectionAnchor);
      const to = visibleOrder.indexOf(path);
      const [start, end] = from < to ? [from, to] : [to, from];
      for (const candidate of visibleOrder.slice(start, end + 1)) next.add(candidate);
    } else if (next.has(path)) {
      next.delete(path);
    } else {
      next.add(path);
    }
    setSelection(next);
    setSelectionAnchor(path);
  };

  /** Ctrl/Cmd-click toggles and Shift-click extends, anywhere on a row except its buttons. */
  const handleRowClick = (path: string, event: React.MouseEvent<HTMLElement>) => {
    if (!(event.shiftKey || event.metaKey || event.ctrlKey)) return;
    if ((event.target as HTMLElement).closest('button, a, input')) return;
    event.preventDefault();
    selectRow(path, event.shiftKey);
  };

  const setGroupSelected = (paths: string[], selected: boolean) => {
    const next = new Set(liveSelected);
    for (const path of paths) {
      if (selected) next.add(path);
      else next.delete(path);
    }
    setSelection(next);
  };

  const groupState = (paths: string[]): boolean | 'indeterminate' => {
    const count = paths.filter((path) => liveSelected.has(path)).length;
    if (count === 0) return false;
    return count === paths.length ? true : 'indeterminate';
  };

  const rowCheckbox = (path: string, label: string) => (
    <Checkbox
      aria-label={`Select ${label}`}
      checked={liveSelected.has(path)}
      className={
        selecting || liveSelected.has(path)
          ? 'shrink-0'
          : 'shrink-0 opacity-0 group-hover:opacity-100 focus-visible:opacity-100'
      }
      onClick={(event) => {
        event.stopPropagation();
        event.preventDefault();
        selectRow(path, event.shiftKey);
      }}
    />
  );

  const folderOptions = directoryPathsIn(nodes);
  const selectionSummary = () => {
    const roots = selectionRoots(liveSelected);
    let files = 0;
    let folders = 0;
    const count = (list: FileTreeNode[]) => {
      for (const node of list) {
        if (node.type === 'directory') count(node.children);
        else files += 1;
      }
    };
    const find = (list: FileTreeNode[], path: string): FileTreeNode | null => {
      for (const node of list) {
        if (node.path === path) return node;
        if (node.type === 'directory' && path.startsWith(`${node.path}/`)) {
          return find(node.children, path);
        }
      }
      return null;
    };
    for (const root of roots) {
      const node = find(nodes, root);
      if (!node) continue;
      if (node.type === 'directory') {
        folders += 1;
        count(node.children);
      } else {
        files += 1;
      }
    }
    return { roots, files, folders };
  };

  const describeCount = (files: number, folders: number) =>
    [
      files > 0 ? `${String(files)} file${files === 1 ? '' : 's'}` : null,
      folders > 0 ? `${String(folders)} folder${folders === 1 ? '' : 's'}` : null,
    ]
      .filter(Boolean)
      .join(' and ');

  const moveSelectionTo = async (targetDirectoryPath: string) => {
    const roots = selectionRoots(liveSelected);
    if (!canMoveInto(roots, targetDirectoryPath)) return;
    const moving = roots.filter((path) => getParentDirectoryPath(path) !== targetDirectoryPath);
    if (moving.length === 1 && moving[0]) await onMoveFile(moving[0], targetDirectoryPath);
    else if (onMoveMany) await onMoveMany(moving, targetDirectoryPath);
    setSelection(new Set());
  };

  const handleTreeKeyDown = (event: React.KeyboardEvent<HTMLElement>) => {
    if (!selecting) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      setSelection(new Set());
    } else if ((event.key === 'Delete' || event.key === 'Backspace') && onDeleteMany) {
      if ((event.target as HTMLElement).closest('input, textarea')) return;
      event.preventDefault();
      setBulkDeleteOpen(true);
    }
  };

  /**
   * Renders one file row with all file-level actions. `renderNode` delegates to
   * this so directory traversal and file action markup stay separate.
   * Rendered by: FileTree JSX render path.
   * Flow: derive file metadata/actions, attach drag payload and citation/download/delete
   * handlers, then render a row with add-to-workspace affordances.
   */
  const renderFileItem = (file: FileTreeFile, parentDirectoryPath: string) => (
    <div
      key={file.path}
      draggable
      data-file-path={file.path}
      data-testid={`file-row-${file.path}`}
      data-fresh-item={freshPaths.has(file.path) || undefined}
      onPointerDown={() => {
        clearFreshPath(file.path);
      }}
      onDragStart={(event) => {
        handleTreeFileDragStart(event, file.path, false);
      }}
      onDragEnd={handleTreeFileDragEnd}
      onDragEnter={(event) => {
        handleDirectoryDragOver(`file:${file.path}`, parentDirectoryPath, event);
      }}
      onDragOver={(event) => {
        handleDirectoryDragOver(`file:${file.path}`, parentDirectoryPath, event);
      }}
      onDragLeave={(event) => {
        handleDirectoryDragLeave(`file:${file.path}`, event);
      }}
      onDrop={(event) => void handleDirectoryDrop(parentDirectoryPath, event)}
      onClick={(event) => {
        handleRowClick(file.path, event);
      }}
      aria-selected={liveSelected.has(file.path) || undefined}
      className={`group flex items-start gap-2 rounded-md px-2 py-1.5 hover:bg-list-hover/50 ${
        liveSelected.has(file.path)
          ? 'bg-button/10'
          : selectedFile === file.path
            ? 'bg-panel/50'
            : ''
      } ${
        isFileMoveTargetActive(`file:${file.path}`, parentDirectoryPath)
          ? 'bg-button/10 ring-1 ring-focus/30'
          : ''
      }`}
    >
      {rowCheckbox(file.path, file.name)}
      <FileIcon className="h-4 w-4 shrink-0 text-description" />
      <div className="@container/file-row flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-1">
        <FileNameWithSize name={file.name} size={file.size} />
        <div className="flex shrink-0 items-center gap-1">
          <Button
            size="sm"
            variant="ghost"
            className="h-7 px-2"
            aria-label="Preview"
            onClick={() => {
              onPreviewFile(file.path);
            }}
          >
            <Eye className="h-3.5 w-3.5" />
            <span className="hidden @min-[640px]/file-row:inline">Preview</span>
          </Button>
          <Button
            size="sm"
            variant="ghost"
            className="h-7 px-2"
            aria-label="Add"
            data-guidance="add-data-block"
            title={
              hasWorkspaceSelected
                ? 'Add this file as a Data Block'
                : 'Add this file as a Data Block once you create or open a Project'
            }
            onClick={() => {
              onAddFile(file.path);
              onSelectFile(file.path);
            }}
          >
            <Plus className="h-3.5 w-3.5" />
            <span className="hidden @min-[640px]/file-row:inline">Add</span>
          </Button>
          <Button
            size="sm"
            variant="ghost"
            className="h-7 px-2"
            aria-label={`Download ${file.name}`}
            title={`Download ${file.name}`}
            onClick={() => {
              onDownloadFile(file.path);
            }}
          >
            <DownloadIcon className="h-3.5 w-3.5" />
            <span className="hidden @min-[640px]/file-row:inline">Download</span>
          </Button>
          <Button
            size="sm"
            variant="ghost"
            className="h-7 px-2 text-error hover:bg-error/10 hover:text-error"
            aria-label={`Delete ${file.name}`}
            title={`Delete ${file.name}`}
            onClick={() => {
              setDeleteTarget({
                path: file.path,
                name: file.name,
                type: 'file',
              });
            }}
            disabled={loadingFiles}
          >
            <Trash2 className="h-3.5 w-3.5" />
          </Button>
        </div>
      </div>
    </div>
  );

  /**
   * Recursively renders directories and files, hiding citation README files
   * from the main list while exposing their citation button on the folder row.
   * Rendered by: FileTree JSX render path.
   * Flow: split directory and file branches, render visible children recursively, and keep
   * folder/citation/delete affordances beside the relevant tree row.
   */
  const renderNode = (node: FileTreeNode): React.ReactNode => {
    if (node.type === 'file') {
      return renderFileItem(node, getParentDirectoryPath(node.path));
    }
    const fileCount = countFilesInNode(node);
    const citationFile = getCitationFile(node);
    const visibleChildren = getVisibleDirectoryChildren(node);
    const isCollapsed = collapsedPaths.has(node.path);
    return (
      <Collapsible
        key={node.path}
        open={!isCollapsed}
        onOpenChange={(isOpen) => {
          handleToggleCollapse(node.path, isOpen);
        }}
      >
        <div
          className={`group flex flex-wrap items-center gap-1 rounded-md pl-2 pr-1 hover:bg-list-hover/50 ${
            isFileMoveTargetActive(`folder:${node.path}`, node.path)
              ? 'bg-button/10 ring-1 ring-focus/30'
              : liveSelected.has(node.path)
                ? 'bg-button/10'
                : ''
          }`}
          data-folder-path={node.path}
          data-testid={`folder-row-${node.path}`}
          data-fresh-item={freshPaths.has(node.path) || undefined}
          onPointerDown={() => {
            clearFreshPath(node.path);
          }}
          draggable
          aria-selected={liveSelected.has(node.path) || undefined}
          onDragStart={(event) => {
            handleTreeFileDragStart(event, node.path, true);
          }}
          onDragEnd={handleTreeFileDragEnd}
          onClick={(event) => {
            handleRowClick(node.path, event);
          }}
          onDragEnter={(event) => {
            handleDirectoryDragOver(`folder:${node.path}`, node.path, event);
          }}
          onDragOver={(event) => {
            handleDirectoryDragOver(`folder:${node.path}`, node.path, event);
          }}
          onDragLeave={(event) => {
            handleDirectoryDragLeave(`folder:${node.path}`, event);
          }}
          onDrop={(event) => void handleDirectoryDrop(node.path, event)}
        >
          <div className="flex min-w-0 flex-[1_1_12rem] items-center gap-1 rounded-md">
            {rowCheckbox(node.path, node.name)}
            <CollapsibleTrigger asChild>
              <Button
                variant="ghost"
                size="sm"
                className="group h-8 min-w-0 justify-start gap-1 px-2 transition-none hover:bg-transparent hover:text-foreground"
              >
                <ChevronRightIcon className="h-4 w-4 shrink-0 transition-transform group-data-[state=open]:rotate-90" />
                <FolderIcon className="h-4 w-4 shrink-0" />
                <span className="truncate">{node.name}</span>
              </Button>
            </CollapsibleTrigger>
            {citationFile ? (
              <Button
                size="icon"
                variant="ghost"
                className="h-7 w-7 shrink-0 text-description hover:text-foreground"
                aria-label={`View README for ${node.name}`}
                title="View README"
                onClick={() => {
                  onOpenCitation(node, citationFile.path);
                }}
              >
                <Quote className="h-3.5 w-3.5" />
              </Button>
            ) : null}
          </div>
          <Button
            size="icon"
            variant="ghost"
            className="h-7 w-7 shrink-0 text-description hover:text-foreground"
            aria-label={`Add folder ${node.name} as a Data Block`}
            title={
              hasWorkspaceSelected
                ? 'Add the text files in this folder as one Data Block'
                : 'Add this folder as a Data Block once you create or open a Project'
            }
            onClick={() => {
              onAddFile(node.path, true);
            }}
          >
            <Plus className="h-3.5 w-3.5" />
          </Button>
          <Button
            size="icon"
            variant="ghost"
            className="h-7 w-7 shrink-0 text-description hover:text-foreground"
            aria-label={`Add folder inside ${node.name}`}
            title={`Add folder inside ${node.name}`}
            onClick={() => {
              onCreateFolderInside(node.path, node.name);
            }}
          >
            <FolderPlus className="h-3.5 w-3.5" />
          </Button>
          <Button
            size="icon"
            variant="ghost"
            className="h-7 w-7 shrink-0 text-error hover:bg-error/10 hover:text-error"
            aria-label={`Delete folder ${node.name}`}
            title={`Delete folder ${node.name}`}
            onClick={() => {
              setDeleteTarget({
                path: node.path,
                name: node.name,
                type: 'directory',
              });
            }}
            disabled={loadingFiles}
          >
            <Trash2 className="h-3.5 w-3.5" />
          </Button>
          <Badge variant="secondary" className="text-badge">
            {fileCount}
          </Badge>
        </div>
        <CollapsibleContent className="ml-3 sm:ml-5">
          <div className="flex flex-col gap-0.5 border-l border-surface-border/40 pl-2">
            {selecting && visibleChildren.length > 0 ? (
              <label className="flex items-center gap-2 px-2 py-1 text-label-secondary text-description">
                <Checkbox
                  aria-label={`Select all in ${node.name}`}
                  checked={groupState(visibleChildren.map((child) => child.path))}
                  onCheckedChange={(checked) => {
                    setGroupSelected(
                      visibleChildren.map((child) => child.path),
                      checked === true,
                    );
                  }}
                />
                Select all in {node.name}
              </label>
            ) : null}
            {visibleChildren.map((child) => renderNode(child))}
          </div>
        </CollapsibleContent>
      </Collapsible>
    );
  };

  const rootPaths = nodes.map((node) => node.path);
  const summary = selecting ? selectionSummary() : null;

  return (
    <div
      role="tree"
      aria-multiselectable="true"
      aria-label="Files"
      // Focusable so row clicks keep keyboard focus here for Esc and Delete.
      tabIndex={-1}
      className="flex flex-col gap-0.5 outline-none"
      onKeyDown={handleTreeKeyDown}
      onDragOver={(event) => {
        handleDirectoryDragOver('root', '', event);
      }}
      onDrop={(event) => void handleDirectoryDrop('', event)}
    >
      {nodes.length > 0 ? (
        <div
          className={`sticky top-0 z-10 flex flex-wrap items-center gap-2 rounded-md bg-surface px-2 py-1.5 text-label-secondary ${
            isFileMoveTargetActive('root', '') ? 'ring-1 ring-focus/30' : ''
          }`}
        >
          <Checkbox
            aria-label="Select all at root"
            checked={groupState(rootPaths)}
            onCheckedChange={(checked) => {
              setGroupSelected(rootPaths, checked === true);
            }}
          />
          {summary ? (
            <>
              <span className="font-medium text-foreground">{liveSelected.size} selected</span>
              <Select
                value=""
                onValueChange={(value) => {
                  void moveSelectionTo(value === '__root__' ? '' : value);
                }}
              >
                <SelectTrigger
                  aria-label="Move selection to"
                  className="h-7 w-auto gap-1 text-label-secondary"
                >
                  <SelectValue placeholder="Move to…" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="__root__">Root folder</SelectItem>
                  {folderOptions
                    .filter((folder) => canMoveInto(summary.roots, folder))
                    .map((folder) => (
                      <SelectItem key={folder} value={folder}>
                        {folder}
                      </SelectItem>
                    ))}
                </SelectContent>
              </Select>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                className="h-7 px-2"
                disabled={!onAddMany}
                title={
                  hasWorkspaceSelected
                    ? 'Add the selected files to the Project'
                    : 'Add the selection once you create or open a Project'
                }
                onClick={() => {
                  onAddMany?.(summary.roots);
                }}
              >
                <Plus className="mr-1 h-3.5 w-3.5" />
                Add
              </Button>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                className="h-7 px-2"
                disabled={!onDownloadMany}
                onClick={() => {
                  void onDownloadMany?.(summary.roots);
                }}
              >
                <DownloadIcon className="mr-1 h-3.5 w-3.5" />
                Download
              </Button>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                className="h-7 px-2 text-error hover:bg-error/10 hover:text-error"
                disabled={loadingFiles || !onDeleteMany}
                onClick={() => {
                  setBulkDeleteOpen(true);
                }}
              >
                <Trash2 className="mr-1 h-3.5 w-3.5" />
                Delete
              </Button>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                className="h-7 px-2"
                onClick={() => {
                  setSelection(new Set());
                }}
              >
                <X className="mr-1 h-3.5 w-3.5" />
                Clear
              </Button>
            </>
          ) : (
            <span className="text-description">Select all at root</span>
          )}
          <span className="ml-auto flex">
            <HelpIcon
              targetKey="data-loader.file-organisation"
              label="About organising files"
              tooltip="Tick files and folders to add, move, download, or delete them together, or drag them onto a folder."
              className="h-5 w-5 text-description"
            />
          </span>
        </div>
      ) : null}
      {nodes.map((node) => renderNode(node))}
      <AlertDialog open={bulkDeleteOpen} onOpenChange={setBulkDeleteOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              Delete {summary ? describeCount(summary.files, summary.folders) : 'selection'}?
            </AlertDialogTitle>
            <AlertDialogDescription>
              {summary && summary.folders > 0
                ? 'Folders are deleted with everything inside them. '
                : ''}
              This can&rsquo;t be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={loadingFiles}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              className="bg-error text-button-foreground hover:bg-error/90"
              disabled={loadingFiles || !summary}
              onClick={() => {
                if (!summary || !onDeleteMany) return;
                void onDeleteMany(summary.roots);
                setSelection(new Set());
                setBulkDeleteOpen(false);
              }}
            >
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <AlertDialog
        open={deleteTarget !== null}
        onOpenChange={(open) => {
          if (!open) setDeleteTarget(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              Delete {deleteTarget?.type === 'directory' ? 'folder ' : ''}
              &ldquo;
              {deleteTarget?.name}&rdquo;?
            </AlertDialogTitle>
            <AlertDialogDescription>
              {deleteTarget?.type === 'directory'
                ? `This will permanently delete "${deleteTarget.name}" and everything inside it. This action cannot be undone.`
                : `This will permanently delete "${deleteTarget?.name ?? 'this file'}". This action cannot be undone.`}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={loadingFiles}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              className="bg-error text-button-foreground hover:bg-error/90"
              disabled={loadingFiles}
              onClick={() => {
                if (!deleteTarget) return;
                onDeleteFile(deleteTarget.path);
                setDeleteTarget(null);
              }}
            >
              {deleteTarget?.type === 'directory' ? 'Delete folder' : 'Delete file'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
