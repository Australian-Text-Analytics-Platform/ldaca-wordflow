import {
  Download as DownloadIcon,
  FolderPlus,
  FolderUp,
  Loader2,
  RefreshCcw,
  Upload,
} from 'lucide-react';
import { type ReactNode, useEffect, useEffectEvent, useRef, useState } from 'react';
import { toast } from 'sonner';
import HelpIcon from '@/components/help/HelpIcon';
import InfoIcon from '@/components/help/InfoIcon';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { ScrollArea } from '@/components/ui/scroll-area';
import { useUserPreferences } from '@/features/preferences/useUserPreferences';
import { AddFilePanel, FilePreviewPanel } from '@/features/views/data-loader/components';
import { useQueryClient } from '@tanstack/react-query';
import { AddBatchPanel, type BatchSource } from './components/AddBatchPanel';
import { useZipTableMembers } from './hooks/useZipTableMembers';
import { useWorkbookSheets, workbookSheetsQuery } from './hooks/useWorkbookSheets';
import { expandSheets, type BatchTableFile, type TableSource } from './utils/batchTables';
import { useFiles } from '@/features/views/data-loader/hooks/useFiles';
import { useWorkspaceData } from '@/features/workspace/common/hooks/useWorkspaceData';
import { useWorkspaceStatus } from '@/features/workspace/common/hooks/useWorkspaceStatus';
import { useWorkspaceDownloads } from '@/features/workspace/workspace-downloads/WorkspaceDownloadsContext';
import { useResizableSplit } from '@/hooks/useResizableSplit';
import {
  describeFileAddRequest,
  type FileAddRequest,
  useFileAddDragStore,
} from '@/stores/fileAddDragStore';
import { ResizeHandle } from '@/components/layout/ResizeHandle';
import {
  isPendingTaskState,
  isRunningTaskState,
} from '@/features/workspace/task-stream/taskProjection';
import { useTaskResources } from '@/features/workspace/task-stream/useWorkspaceTaskInbox';
import { ActiveWorkspaceCard } from './components/ActiveWorkspaceCard';
import { DataLoaderDialogs } from './components/DataLoaderDialogs';
import { FileTree } from './components/FileTree';
import { SampleDataPanel } from './components/SampleDataPanel';
import { WorkspaceManagerCard } from './components/WorkspaceManagerCard';
import { useDataLoaderGuidance } from './hooks/useDataLoaderGuidance';
import { useDataLoaderWorkspaceActions } from './hooks/useDataLoaderWorkspaceActions';
import { useFileBrowserActions } from './hooks/useFileBrowserActions';
import { useFolderCreation } from './hooks/useFolderCreation';
import { useLdacaImport } from './hooks/useLdacaImport';
import { useUploadState } from './hooks/useUploadState';
import {
  archivesInDirectory,
  commonFolder,
  countFilesInNode,
  filesInSelection,
  findDirectory,
  isWorkbookPath,
  tableFilesInDirectory,
  textFileCountInDirectory,
} from './utils/fileTreeHelpers';
import { toastError } from '@/lib/toastError';

interface FileListShellProps {
  children: ReactNode;
  creatingFolder: boolean;
  isDropActive: boolean;
  empty?: boolean;
  onCreateRootFolder: () => void;
}

/**
 * Shared frame for the Data Loader file list.
 *
 * Rendered by: DataLoaderFeature for both empty and populated file-list states
 * because those branches share the root-folder toolbar, bordered drop-state
 * styling, and scroll-constrained frame while keeping their actual body content
 * different.
 */
function FileListShell({
  children,
  creatingFolder,
  isDropActive,
  empty = false,
  onCreateRootFolder,
}: FileListShellProps) {
  let stateClasses = '';
  if (isDropActive) {
    stateClasses = empty ? 'border-button text-foreground' : 'border-button';
  } else if (empty) {
    stateClasses = 'border-surface-border-foreground/60 text-description border-dashed';
  }

  return (
    <div
      className={`flex min-h-0 flex-1 flex-col overflow-hidden rounded-md border ${stateClasses}`}
    >
      <div
        role="toolbar"
        aria-label="File list"
        data-guidance="file-library-toolbar"
        className="border-surface-border/60 flex items-center justify-start border-b px-2 py-1.5"
      >
        <Button
          size="icon"
          variant="ghost"
          className="text-description hover:text-foreground h-7 w-7 shrink-0"
          onClick={onCreateRootFolder}
          disabled={creatingFolder}
          aria-label="Add root folder"
          title="Add root folder"
        >
          <FolderPlus className="h-3.5 w-3.5" />
        </Button>
      </div>
      {children}
    </div>
  );
}

/**
 * Orchestrates the Data Loader tab. It exists as the feature shell that wires
 * workspace actions, file browsing, uploads, sample imports, and dialogs for
 * the main app route.
 * Rendered by: ViewRouter when the user opens the Data Loader view because
 * this component is the only place that combines file-system state, workspace
 * mutations, upload/import hooks, and the split-panel layout. DataLoaderFeature
 * tests render it to verify those integrated workflows stay connected, while
 * AddFilePanel receives callbacks from it so individual selected files can be
 * promoted into workspace nodes.
 * Flow: collect workspace/auth/file-browser state, build notification and
 * mutation hooks, derive workspace/file summary values, block unsafe workspace
 * changes while tasks are active, then render the workspace, file tree, sample
 * data, preview, and dialog panels with the handlers they need.
 */
function DataLoaderFeature() {
  const { workspaceCatalogue, workspaces, currentWorkspaceId, workspaceGraph } = useWorkspaceData();
  const { isLoading } = useWorkspaceStatus();

  const {
    fileTree,
    selectedFile,
    setSelectedFile,
    loadingFiles,
    uploadFileAtPath,
    createUploadDirectory,
    getUploadResource,
    handleDeleteFile,
    handleDownloadFile,
    refreshFiles,
  } = useFiles();

  const [previewFile, setPreviewFile] = useState<string | null>(null);
  const [addFileName, setAddFileName] = useState<string | null>(null);
  const [addBatchSource, setAddBatchSource] = useState<BatchSource | null>(null);
  const queryClient = useQueryClient();
  const filesPaneRef = useRef<HTMLDivElement | null>(null);
  const [filesPaneHeight, setFilesPaneHeight] = useState<number | null>(null);
  const {
    containerRef: splitContainerRef,
    value: workspacePaneHeight,
    isDragging,
    splitterProps,
  } = useResizableSplit({
    mode: 'pixel',
    defaultValue: 500,
    min: 240,
    max: 1200,
    keyboardStep: 40,
    persistKey: 'ldaca.layout.dataLoaderWorkspaceHeight',
    onDragStart: () => {
      const height = filesPaneRef.current?.getBoundingClientRect().height;
      if (height && height > 0) setFilesPaneHeight(height);
    },
  });
  const hasWorkspaceSelected = Boolean(currentWorkspaceId);

  /**
   * Called by: Data Loader hooks when long-running file, workspace, import, or
   * folder actions need consistent user feedback. They call through this local
   * adapter so durations and Sonner entry points stay centralized instead of
   * each hook choosing its own toast behavior.
   * Flow: choose an error-specific or normal duration, map the semantic status
   * to the matching Sonner API, and fall back to the neutral toast for info.
   */
  const notify = (
    type: 'success' | 'error' | 'info',
    message: string,
    description?: string,
    cause?: unknown,
  ) => {
    // A description (such as a skipped-files report) needs time to read.
    const duration = description ? 10000 : type === 'error' ? 6000 : 3500;
    const options = { duration, description };
    if (type === 'success') {
      toast.success(message, options);
    } else if (type === 'error') {
      // The error's written message, with technical text under Details
      // (issue 205); `message` is the fallback.
      toastError(cause ?? message, message, options);
    } else {
      toast(message, options);
    }
  };

  const workspaceDownloads = useWorkspaceDownloads();
  const {
    workspaceToDelete,
    deletingWorkspace,
    workspaceNameAlert,
    refreshingWorkspaces,
    uploadingWorkspaceZip,
    closeWorkspaceNameAlert,
    closeDeleteWorkspaceDialog,
    handleCreateWorkspace,
    handleRenameWorkspace,
    handleSetCurrentWorkspace,
    handleUpdateWorkspaceDescription,
    openDeleteWorkspaceDialog,
    handleConfirmDeleteWorkspace,
    handleRefreshWorkspaces,
    handleUploadWorkspaceZip,
    handleAddFileToWorkspace,
    handleAddFilesToWorkspace,
    handleAddJsonFilesToWorkspace,
    handleAddSelectionToWorkspace,
    batchAddReport,
    closeBatchAddReport,
    workspaceLoadFailures,
    workspaceSelectionOperation,
  } = useDataLoaderWorkspaceActions({
    workspaceCatalogue,
    hasWorkspaceSelected,
    notify,
  });
  const {
    citationDirectory,
    citationPath,
    citationContent,
    citationLoading,
    refreshingFiles,
    handleRefreshFiles,
    handleMoveFile,
    handleMoveMany,
    handleDeleteMany,
    handleDownloadMany,
    openCitation,
    closeCitation,
  } = useFileBrowserActions({ refreshFiles, notify });
  const {
    ldacaImportOpen,
    setLdacaImportOpen,
    filter: ldacaFilter,
    setFilter: setLdacaFilter,
    collections: ldacaCollections,
    collectionsLoading: ldacaCollectionsLoading,
    importingId,
    ldacaImporting,
    errorMessage: ldacaErrorMessage,
    handleLdacaImport,
  } = useLdacaImport({ notify });
  const {
    fileInputRef,
    folderInputRef,
    isBusy: uploadBusy,
    progressText,
    conflicts: uploadConflicts,
    largeUploadReminder,
    acceptLargeUpload,
    declineLargeUpload,
    isFileDropActive,
    openFilePicker,
    openFolderPicker,
    cancelUpload,
    closeConflictDialog,
    handleFileAreaDragOver,
    handleFileAreaDragLeave,
    handleFileAreaDrop,
    handleFileInputChange,
    handleFolderInputChange,
  } = useUploadState({
    uploadFileAtPath,
    createUploadDirectory,
    getUploadResource,
    refreshFiles,
    notify,
  });
  const {
    createFolderOpen,
    setCreateFolderOpen,
    createFolderParentPath,
    createFolderParentLabel,
    newFolderName,
    setNewFolderName,
    creatingFolder,
    folderNameAlert,
    closeFolderNameAlert,
    openCreateFolderDialog,
    handleCreateFolder,
  } = useFolderCreation({ notify });

  const { preferences } = useUserPreferences();
  const favoriteWorkspaces = preferences.favorite_workspaces ?? [];

  const sortedWorkspaces = workspaces.toSorted((a, b) => {
    const aId = a.id;
    const bId = b.id;
    // The open project always comes first, so it is easy to find and close.
    const aCurrent = aId === currentWorkspaceId ? 1 : 0;
    const bCurrent = bId === currentWorkspaceId ? 1 : 0;
    if (aCurrent !== bCurrent) return bCurrent - aCurrent;
    const aFav = favoriteWorkspaces.includes(aId) ? 1 : 0;
    const bFav = favoriteWorkspaces.includes(bId) ? 1 : 0;
    if (aFav !== bFav) return bFav - aFav;
    // modified_at/created_at may be '' and must fall through to the next timestamp source

    const aTime = Date.parse(a.modified_at || a.created_at || '');

    const bTime = Date.parse(b.modified_at || b.created_at || '');
    return (bTime || 0) - (aTime || 0);
  });
  const sortedWorkspaceCatalogue = [
    ...sortedWorkspaces,
    ...workspaceCatalogue
      .filter((workspace) => workspace.availability === 'unavailable')
      .toSorted((a, b) => a.id.localeCompare(b.id)),
  ];

  const totalFileCount = fileTree.reduce((sum, node) => sum + countFilesInNode(node), 0);

  const currentWorkspace =
    workspaces.find((workspace) => workspace.id === currentWorkspaceId) ?? null;

  const nodeCount = workspaceGraph?.nodes.length ?? currentWorkspace?.total_nodes ?? 0;

  /**
   * Bridges the add-file dialog to workspace node creation. The AddFilePanel
   * calls this after optional sheet selection, and the feature owns clearing
   * the pending filename afterward.
   * Called by: AddFilePanel's submit path because the sheet chooser only knows
   * the selected worksheet; DataLoaderFeature holds the pending filename and the
   * workspace mutation hook needed to create the node.
   * Flow: ignore submits with no pending filename, delegate node creation to the
   * workspace action hook, report any failure through the feature toast adapter,
   * then clear the pending filename so the dialog cannot resubmit stale state.
   */
  const handleAddToWorkspace = async (recordPath: string | null) => {
    if (!addFileName) return;
    try {
      await handleAddFileToWorkspace(addFileName, null, recordPath);
    } catch (error) {
      notify('error', "Couldn't add file to Project.", undefined, error);
    } finally {
      setAddFileName(null);
    }
  };

  const zipTables = useZipTableMembers(addBatchSource?.kind === 'zip' ? addBatchSource.path : null);
  const batchFolder =
    addBatchSource?.kind === 'folder' ? findDirectory(fileTree, addBatchSource.path) : null;
  // A selection (issue 309) lists its files relative to the folder that holds
  // them all, as the Data Block's file_path column will.
  const selectionFiles =
    addBatchSource?.kind === 'selection'
      ? filesInSelection(fileTree, addBatchSource.paths ?? [])
      : null;
  const selectionBase = addBatchSource?.kind === 'selection' ? addBatchSource.path : '';
  const relativeToBase = (path: string) =>
    selectionBase ? path.slice(selectionBase.length + 1) : path;
  // Table files before their sheets are known; a workbook with several
  // sheets becomes one row per sheet (issue 323).
  const batchTableSources: TableSource[] = selectionFiles
    ? selectionFiles.tables.map((file) => ({
        path: file.path,
        label: relativeToBase(file.path),
      }))
    : batchFolder
      ? tableFilesInDirectory(batchFolder).map((file) => ({
          path: file.path,
          label: file.path.slice(batchFolder.path.length + 1),
        }))
      : addBatchSource?.kind === 'workbook'
        ? [{ path: addBatchSource.path, label: addBatchSource.path }]
        : zipTables.members.map((member) => ({
            path: member.path,
            label: member.path,
          }));
  const workbookPaths =
    addBatchSource && addBatchSource.kind !== 'zip'
      ? batchTableSources.map((source) => source.path).filter(isWorkbookPath)
      : [];
  const workbookSheets = useWorkbookSheets(workbookPaths);
  const zipSheets = new Map(zipTables.members.map((member) => [member.path, member.sheets]));
  const batchTableFiles = expandSheets(batchTableSources, (path) =>
    addBatchSource?.kind === 'zip' ? zipSheets.get(path) : workbookSheets.sheetsOf(path),
  );
  // ZIPs inside are never opened (issue 323: one level only).
  const skippedArchives = selectionFiles
    ? selectionFiles.archives.map((file) => relativeToBase(file.path))
    : batchFolder
      ? archivesInDirectory(batchFolder).map((file) => file.path.slice(batchFolder.path.length + 1))
      : addBatchSource?.kind === 'zip'
        ? zipTables.nestedArchives
        : [];
  const batchTextFiles = selectionFiles
    ? selectionFiles.texts.map((file) => ({
        id: file.path,
        label: relativeToBase(file.path),
      }))
    : undefined;
  const openAddSelection = (paths: string[]) => {
    setAddBatchSource({ kind: 'selection', path: commonFolder(paths), paths });
  };
  const closeAddBatch = () => {
    setAddBatchSource(null);
  };
  const handleAddBatchTexts = async () => {
    if (!addBatchSource) return;
    try {
      if (addBatchSource.kind === 'selection') {
        await handleAddSelectionToWorkspace(addBatchSource.paths ?? []);
      } else {
        await handleAddFileToWorkspace(addBatchSource.path);
      }
    } catch (error) {
      notify('error', "Couldn't add to Project.", undefined, error);
    }
  };
  const handleAddBatchTables = async (
    files: BatchTableFile[],
    recordPaths: Record<string, string>,
  ) => {
    if (!addBatchSource) return;
    await handleAddFilesToWorkspace(
      files,
      addBatchSource.kind === 'zip' ? addBatchSource.path : undefined,
      recordPaths,
    );
  };
  /** JSON files of a folder, selection or ZIP as one Data Block, read one way. */
  const handleAddBatchJsonRecords = async (files: BatchTableFile[], recordPath: string | null) => {
    if (!addBatchSource) return;
    try {
      await handleAddJsonFilesToWorkspace(
        files.map((file) => file.path),
        recordPath,
        addBatchSource.kind === 'zip' ? addBatchSource.path : undefined,
      );
    } catch (error) {
      notify('error', "Couldn't add the JSON files to Project.", undefined, error);
    }
  };
  // With no text documents, a window of only JSON files opens on JSON records.
  const batchTextCount =
    addBatchSource?.kind === 'zip'
      ? zipTables.textDocuments
      : batchFolder
        ? textFileCountInDirectory(batchFolder)
        : null;
  /**
   * A workbook with several sheets opens the Add window with one row per
   * sheet (issue 323); other files, and workbooks whose sheets can't be read,
   * open the single-file Add window.
   */
  const openAddFile = async (path: string) => {
    if (!isWorkbookPath(path)) {
      setAddFileName(path);
      return;
    }
    try {
      const sheets = await queryClient.query(workbookSheetsQuery([path]));
      if ((sheets.get(path)?.length ?? 0) > 1) {
        setAddBatchSource({ path, kind: 'workbook' });
        return;
      }
    } catch {
      // Unreadable: the single-file window shows why.
    }
    setAddFileName(path);
  };

  /** A row's Add: folders and ZIPs open the batch window (issue 136), files the Add window. */
  const openAddItem = (path: string, isFolder: boolean) => {
    if (isFolder) setAddBatchSource({ path, kind: 'folder' });
    else if (/\.zip$/i.test(path)) setAddBatchSource({ path, kind: 'zip' });
    else void openAddFile(path);
  };

  // The tree's Add buttons and files dropped on the Project Graph
  // (`fileAddDragStore`) arrive as a pending request. With a Project open it
  // opens the Add window; without one it waits beside Create Project.
  const pendingAdd = useFileAddDragStore((state) => state.pending);
  const holdPendingAdd = useFileAddDragStore((state) => state.holdPending);
  const clearPendingAdd = useFileAddDragStore((state) => state.clearPending);
  const setFileAddReady = useFileAddDragStore((state) => state.setReady);
  const handlePendingAdd = useEffectEvent((request: FileAddRequest) => {
    if (!hasWorkspaceSelected) {
      document.getElementById('new-workspace-name')?.focus();
      return;
    }
    clearPendingAdd();
    if (request.kind === 'item') openAddItem(request.path, request.isFolder);
    else openAddSelection(request.paths);
  });
  // State changes run in a frame callback, not in the effect body (React Compiler rule).
  useEffect(() => {
    if (!pendingAdd) return;
    const frame = requestAnimationFrame(() => {
      handlePendingAdd(pendingAdd);
    });
    return () => {
      cancelAnimationFrame(frame);
    };
  }, [hasWorkspaceSelected, pendingAdd]);
  // Leaving the Data Loader forgets waiting files.
  useEffect(() => {
    setFileAddReady(true);
    return () => {
      setFileAddReady(false);
      clearPendingAdd();
    };
  }, [clearPendingAdd, setFileAddReady]);

  const workspaceBusy = isLoading.workspaces || isLoading.currentWorkspace;
  // Block workspace switching or unloading while an Analysis on the active
  // Workspace is still running. User File Imports have no Workspace owner.
  const { tasks } = useTaskResources(currentWorkspaceId);
  const hasActiveTask = currentWorkspaceId
    ? tasks.some(
        (task) =>
          task.resource_type === 'analysis' &&
          task.workspace_id === currentWorkspaceId &&
          (isRunningTaskState(task.state) || isPendingTaskState(task.state)),
      )
    : false;

  useDataLoaderGuidance({
    currentWorkspaceId,
    loadingFiles,
    nodeCount,
    totalFileCount,
    workspaceBusy,
    workspaceCount: workspaces.length,
  });

  return (
    <div className="@container/data-loader flex min-h-0 flex-1 flex-col gap-4">
      <div className="flex flex-col gap-2">
        <div className="flex items-center gap-2">
          <h1 className="text-foreground leading-none font-semibold tracking-tight">Data Loader</h1>
          <InfoIcon
            targetKey="data-loader.overview"
            label="About the Data Loader"
            tooltip="Learn what the Data Loader is and how it helps you get started."
          />
          <HelpIcon
            targetKey="data-loader.tab"
            label="Data loader overview"
            tooltip="Manage Projects and add your files to the open Project."
          />
        </div>
      </div>

      <div
        ref={splitContainerRef}
        data-testid="data-loader-split"
        className="flex min-h-0 flex-1 flex-col"
      >
        <div
          data-testid="data-loader-workspace-pane"
          className="min-h-0 shrink-0 overflow-y-auto @min-[576px]/data-loader:overflow-hidden"
          style={{ flexBasis: `${String(workspacePaneHeight)}px` }}
        >
          <div className="grid min-h-full gap-4 @min-[576px]/data-loader:h-full @min-[576px]/data-loader:min-h-0 @min-[576px]/data-loader:grid-cols-2">
            <ActiveWorkspaceCard
              currentWorkspace={currentWorkspace}
              nodeCount={nodeCount}
              busy={workspaceBusy}
              onCreate={handleCreateWorkspace}
              pendingAdd={
                pendingAdd && !hasWorkspaceSelected ? describeFileAddRequest(pendingAdd) : null
              }
              onCancelPendingAdd={clearPendingAdd}
              onRename={handleRenameWorkspace}
              onUpdateDescription={handleUpdateWorkspaceDescription}
            />

            <WorkspaceManagerCard
              workspaces={sortedWorkspaceCatalogue}
              currentWorkspaceId={currentWorkspaceId}
              busy={workspaceBusy}
              hasActiveTask={hasActiveTask}
              selectionOperation={workspaceSelectionOperation}
              uploadingZip={uploadingWorkspaceZip}
              refreshing={refreshingWorkspaces}
              downloads={workspaceDownloads}
              loadFailures={workspaceLoadFailures}
              onUploadZip={handleUploadWorkspaceZip}
              onRefresh={() => void handleRefreshWorkspaces()}
              onLoadWorkspace={(workspaceId) => void handleSetCurrentWorkspace(workspaceId)}
              onDeleteWorkspace={openDeleteWorkspaceDialog}
            />
          </div>
        </div>

        <ResizeHandle
          orientation="horizontal"
          isDragging={isDragging}
          {...splitterProps}
          aria-label="Resize data loader sections"
          className="-my-0.5"
          title="Drag to resize. Double-click to reset."
        />

        <div
          ref={filesPaneRef}
          data-testid="data-loader-files-pane"
          className="flex min-h-0 shrink-0 flex-col overflow-hidden"
          style={{
            flexBasis: filesPaneHeight === null ? 'auto' : `${String(filesPaneHeight)}px`,
          }}
        >
          <Card className="flex h-full flex-col overflow-hidden">
            <CardHeader>
              <div className="flex items-center justify-between gap-2">
                <CardTitle className="flex items-center gap-2">
                  Files & uploads
                  <HelpIcon
                    targetKey="data-loader.files.section"
                    label="Files and uploads section"
                    tooltip="Load delimited, JSON, Parquet, Avro, Arrow IPC, spreadsheet, UTF-8 text, or ZIP document files into the active Project."
                  />
                </CardTitle>
                <Button
                  size="icon"
                  variant="ghost"
                  aria-label="Refresh file list"
                  title="Refresh file list"
                  onClick={() => {
                    void handleRefreshFiles();
                  }}
                  disabled={refreshingFiles || loadingFiles}
                >
                  <RefreshCcw className={`h-4 w-4 ${refreshingFiles ? 'animate-spin' : ''}`} />
                </Button>
              </div>
            </CardHeader>
            <CardContent className="flex min-h-0 flex-1 flex-col gap-4 overflow-hidden pb-4">
              <div data-guidance="file-sources" className="flex flex-wrap items-center gap-2">
                <div className="flex items-center gap-1">
                  <Button onClick={openFilePicker} disabled={uploadBusy}>
                    <Upload className="mr-2 h-4 w-4" /> Upload files
                  </Button>
                  <HelpIcon targetKey="data-loader.upload.button" label="About upload files" />
                </div>
                <Button variant="outline" onClick={openFolderPicker} disabled={uploadBusy}>
                  <FolderUp className="mr-2 h-4 w-4" /> Upload folder
                </Button>
                <div className="flex items-center gap-1">
                  <SampleDataPanel />
                  <HelpIcon
                    targetKey="data-loader.import-sample.button"
                    label="About import sample data"
                  />
                </div>
                <div className="flex items-center gap-1">
                  <Button
                    variant="outline"
                    onClick={() => {
                      setLdacaImportOpen(true);
                    }}
                    disabled={ldacaImporting}
                  >
                    <DownloadIcon className="mr-2 h-4 w-4" /> Import LDaCA collections
                  </Button>
                  <HelpIcon
                    targetKey="data-loader.import-ldaca.button"
                    label="About import LDaCA collections"
                  />
                </div>
                <input
                  ref={fileInputRef}
                  type="file"
                  aria-label="Upload files"
                  className="hidden"
                  multiple
                  onChange={(e) => {
                    void handleFileInputChange(e);
                  }}
                />
                <input
                  ref={(input) => {
                    folderInputRef.current = input;
                    if (input) input.setAttribute('webkitdirectory', '');
                  }}
                  type="file"
                  aria-label="Upload folder"
                  className="hidden"
                  onChange={(event) => {
                    void handleFolderInputChange(event);
                  }}
                />
              </div>

              <div className="text-description text-label-secondary">
                Drop files and folders into the file list, or use the upload buttons. Folder picking
                is available if this browser cannot accept a dropped folder.
              </div>

              {uploadBusy ? (
                <div className="bg-panel/50 flex items-center justify-between gap-3 rounded-md border px-3 py-2 text-body">
                  <div role="status" aria-live="polite" className="flex min-w-0 items-center gap-2">
                    <Loader2 className="h-4 w-4 shrink-0 animate-spin" />
                    <span className="truncate">{progressText}</span>
                  </div>
                  <Button size="sm" variant="outline" onClick={cancelUpload}>
                    Cancel
                  </Button>
                </div>
              ) : null}

              <div
                role="region"
                aria-label="Files upload area"
                onDragEnter={handleFileAreaDragOver}
                onDragOver={handleFileAreaDragOver}
                onDragLeave={handleFileAreaDragLeave}
                onDrop={(e) => {
                  void handleFileAreaDrop(e);
                }}
                className={`flex min-h-0 flex-1 flex-col rounded-md transition-colors ${isFileDropActive ? 'border-button bg-button/5 ring-focus/20 border ring-2' : ''}`}
              >
                {loadingFiles ? (
                  <div className="text-description flex items-center gap-2 text-body">
                    <Loader2 className="h-4 w-4 animate-spin" /> Loading files…
                  </div>
                ) : fileTree.length === 0 ? (
                  <FileListShell
                    creatingFolder={creatingFolder}
                    isDropActive={isFileDropActive}
                    empty
                    onCreateRootFolder={() => {
                      openCreateFolderDialog('', 'root');
                    }}
                  >
                    <div className="flex flex-1 items-start px-4 py-3 text-body">
                      {isFileDropActive
                        ? 'Drop files or folders here to upload them.'
                        : 'No files found. Upload a file to begin.'}
                    </div>
                  </FileListShell>
                ) : (
                  <FileListShell
                    creatingFolder={creatingFolder}
                    isDropActive={isFileDropActive}
                    onCreateRootFolder={() => {
                      openCreateFolderDialog('', 'root');
                    }}
                  >
                    <ScrollArea className="min-h-0 flex-1">
                      <div className="flex flex-col gap-0.5 p-2">
                        <FileTree
                          nodes={fileTree}
                          selectedFile={selectedFile}
                          loadingFiles={loadingFiles}
                          hasWorkspaceSelected={hasWorkspaceSelected}
                          workspaceId={currentWorkspaceId}
                          onPreviewFile={setPreviewFile}
                          onAddFile={(path, isFolder = false) => {
                            holdPendingAdd({ kind: 'item', path, isFolder });
                          }}
                          onSelectFile={setSelectedFile}
                          onDownloadFile={(file) => {
                            void handleDownloadFile(file);
                          }}
                          onDeleteFile={(file) => {
                            void handleDeleteFile(file, (error) => {
                              notify('error', "Couldn't delete the file.", undefined, error);
                            });
                          }}
                          onCreateFolderInside={openCreateFolderDialog}
                          onOpenCitation={(directory, readmePath) => {
                            void openCitation(directory, readmePath);
                          }}
                          onMoveFile={handleMoveFile}
                          onMoveMany={handleMoveMany}
                          onDeleteMany={handleDeleteMany}
                          onDownloadMany={handleDownloadMany}
                          onAddMany={(paths) => {
                            holdPendingAdd({ kind: 'selection', paths });
                          }}
                        />
                      </div>
                    </ScrollArea>
                  </FileListShell>
                )}
              </div>
              <div className="text-description flex shrink-0 flex-wrap items-center justify-between gap-3 text-label-secondary">
                <div>Total files: {totalFileCount}</div>
              </div>
            </CardContent>
          </Card>
        </div>
      </div>

      <FilePreviewPanel
        filename={previewFile}
        open={Boolean(previewFile)}
        /** Clears the selected preview file when the preview dialog closes. */
        onClose={() => {
          setPreviewFile(null);
        }}
      />
      <AddBatchPanel
        key={
          addBatchSource
            ? `${addBatchSource.kind}:${addBatchSource.path}:${(addBatchSource.paths ?? []).join('|')}`
            : 'none'
        }
        source={addBatchSource}
        tableFiles={batchTableFiles}
        textFiles={batchTextFiles}
        skippedArchives={skippedArchives}
        tablesLoading={
          (addBatchSource?.kind === 'zip' && zipTables.loading) || workbookSheets.loading
        }
        onClose={closeAddBatch}
        onConfirmTexts={handleAddBatchTexts}
        onConfirmTables={handleAddBatchTables}
        onConfirmJsonRecords={handleAddBatchJsonRecords}
        textCount={batchTextCount}
      />
      <AddFilePanel
        filename={addFileName}
        open={Boolean(addFileName)}
        /** Clears the pending file-to-workspace selection when the add dialog closes. */
        onClose={() => {
          setAddFileName(null);
        }}
        onConfirm={handleAddToWorkspace}
      />
      <DataLoaderDialogs
        workspaceNameAlert={{
          message: workspaceNameAlert,
          onClose: closeWorkspaceNameAlert,
        }}
        folderNameAlert={{
          message: folderNameAlert,
          onClose: closeFolderNameAlert,
        }}
        deleteWorkspace={{
          target: workspaceToDelete,
          deleting: deletingWorkspace,
          onCancel: closeDeleteWorkspaceDialog,
          /**
           * Confirms the pending workspace delete from the presentation dialog.
           * Invoked by `DataLoaderDialogs` when workspace deletion is confirmed.
           */
          onConfirm: () => void handleConfirmDeleteWorkspace(),
        }}
        ldacaImport={{
          open: ldacaImportOpen,
          onOpenChange: setLdacaImportOpen,
          filter: ldacaFilter,
          onFilterChange: setLdacaFilter,
          collections: ldacaCollections,
          collectionsLoading: ldacaCollectionsLoading,
          importingId,
          importing: ldacaImporting,
          errorMessage: ldacaErrorMessage,
          onImport: (recordId, metadataOnly) => void handleLdacaImport(recordId, metadataOnly),
        }}
        createFolder={{
          open: createFolderOpen,
          onOpenChange: setCreateFolderOpen,
          parentPath: createFolderParentPath,
          parentLabel: createFolderParentLabel,
          name: newFolderName,
          onNameChange: setNewFolderName,
          creating: creatingFolder,
          // The dialog only knows about form state; folder creation stays in
          // the hook so file-list refetch and alerts share one owner.
          // Invoked by DataLoaderDialogs when its create-folder form submits.
          onCreate: () => void handleCreateFolder(),
        }}
        citation={{
          directory: citationDirectory,
          path: citationPath,
          content: citationContent,
          loading: citationLoading,
          onClose: closeCitation,
        }}
        uploadConflicts={{
          paths: uploadConflicts,
          onClose: closeConflictDialog,
        }}
        batchAddReport={{
          report: batchAddReport,
          onClose: closeBatchAddReport,
        }}
        largeUpload={{
          reminder: largeUploadReminder,
          onAccept: acceptLargeUpload,
          onDecline: declineLargeUpload,
        }}
      />
    </div>
  );
}

export default DataLoaderFeature;
