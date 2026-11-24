import { useEffect, useEffectEvent, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { open } from '@tauri-apps/plugin-dialog';
import { invoke } from '@tauri-apps/api/core';
import { isMacOSDesktop } from '@/lib/isMacOSDesktop';
import { File, FolderOpen, Upload, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { usePreferences, patchPreferences } from '@/features/preferences/preferences';
import { useServer } from '@/features/server/context';
import { UploadCards, useUploads } from '@/features/server/uploads';
import { request } from '@/api/client';
import { isTauri } from '@/lib/isTauri';
import * as filesApi from './filesApi';
import { useFileImportWorkflow } from './useFileImportWorkflow';
import { useBrowserFileUpload } from './useBrowserFileUpload';
import { droppedBrowserFiles, selectedBrowserFiles } from './browserFiles';
import { OperationError } from './OperationError';
import type { NativeTask } from './tasksApi';

const extensions = [
  'pdf',
  'csv',
  'tsv',
  'parquet',
  'json',
  'jsonl',
  'ndjson',
  'avro',
  'arrow',
  'ipc',
  'feather',
  'xlsx',
  'xls',
  'xlsm',
  'xlsb',
  'ods',
  'txt',
  'text',
  'md',
  'rst',
  'log',
  'zip',
];
const filename = (path: string) => path.split(/[\\/]/).at(-1) ?? path;
const icons: Record<string, string> = {
  csv: 'table',
  tsv: 'table',
  parquet: 'database',
  json: 'json',
  jsonl: 'json',
  ndjson: 'json',
};
function fileSize(bytes: number) {
  const unit = bytes === 0 ? 0 : Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), 4);
  return `${new Intl.NumberFormat(undefined, { maximumFractionDigits: unit ? 1 : 0 }).format(bytes / 1024 ** unit)} ${String(['B', 'KB', 'MB', 'GB', 'TB'][unit])}`;
}
export type IncomingFiles = { paths: string[] } | { files: File[]; entries: FileSystemEntry[] };
export function FileImport({
  base,
  dropped,
  active,
  tasks,
  onDropHandled,
}: {
  base: string;
  dropped: IncomingFiles | null;
  active: boolean;
  tasks: NativeTask[];
  onDropHandled: () => void;
}) {
  const server = useServer();
  const host = {
    base,
    ...(server ? { server: { base: server.base, projectId: server.status.project_id } } : {}),
  };
  const workflow = useFileImportWorkflow({ host, tasks, active });
  const transfers = useBrowserFileUpload(server?.base, workflow.start);
  const fileInput = useRef<HTMLInputElement>(null);
  const folderInput = useRef<HTMLInputElement>(null);
  const [path, setPath] = useState('');
  const [chooserError, setChooserError] = useState<unknown>(null);
  const recent = usePreferences().recentDataFiles;
  const cache = useQueryClient();
  const revision = useUploads((state) => state.revision);
  const localMetadata = useQuery({
    queryKey: [base, 'local-file-metadata', recent],
    enabled: !server && recent.length > 0,
    queryFn: ({ signal }) => filesApi.localFileMetadata(base, recent, signal),
  });
  const inventory = useQuery({
    queryKey: ['server-files', server?.base, 'data'],
    enabled: Boolean(server) && recent.length > 0,
    queryFn: async ({ signal }) =>
      (
        await request(server?.base ?? '', '/api/server/files/{library}', 'get', {
          path: { library: 'data' },
          signal,
        })
      ).json(),
  });
  useEffect(() => {
    if (server) void cache.invalidateQueries({ queryKey: ['server-files', server.base, 'data'] });
  }, [cache, server, revision]);
  const metadata = server
    ? {
        ...inventory,
        data: inventory.data
          ? recent.map((name) => ({
              path: name,
              size_bytes: inventory.data.find((file) => file.name === name)?.size ?? null,
            }))
          : undefined,
      }
    : localMetadata;
  useEffect(() => {
    if (!server || !active) return;
    useUploads.setState((state) => ({
      visibleLibraries: { ...state.visibleLibraries, data: (state.visibleLibraries.data ?? 0) + 1 },
    }));
    return () => {
      useUploads.setState((state) => ({
        visibleLibraries: {
          ...state.visibleLibraries,
          data: (state.visibleLibraries.data ?? 1) - 1,
        },
      }));
    };
  }, [server, active]);
  const receiveDrop = useEffectEvent((incoming: IncomingFiles) => {
    if ('paths' in incoming) workflow.start(incoming.paths);
    else
      void droppedBrowserFiles(incoming.files, incoming.entries)
        .then(transfers.upload)
        .catch(setChooserError);
    onDropHandled();
  });
  useEffect(() => {
    if (dropped) receiveDrop(dropped);
  }, [dropped]);
  async function choose(directory = false) {
    if (server) {
      (directory ? folderInput : fileInput).current?.click();
      return;
    }
    if (!isTauri()) {
      workflow.start([path.trim()]);
      return;
    }
    try {
      const selected = isMacOSDesktop() ? await invoke<string[] | null>('pick_import_sources') : await open({
        directory,
        multiple: true,
        filters: [{ name: 'Data', extensions }],
      });
      if (selected) workflow.start(typeof selected === 'string' ? [selected] : selected);
    } catch (error) {
      setChooserError(error);
    }
  }
  const folders = isTauri() || (server && 'webkitdirectory' in document.createElement('input'));
  const separatePickers = folders && !isMacOSDesktop();
  const chooser = (
    <Button
      type="button"
      variant="outline"
      data-guidance-stage="action"
      className="h-auto min-h-48 w-full flex-col justify-center gap-4 whitespace-normal rounded-lg border-dashed px-6 py-8 text-body font-medium"
      disabled={!server && !isTauri() && !path.trim()}
      onClick={separatePickers ? undefined : () => { void choose(); }}
    >
      <Upload aria-hidden="true" className="size-14! shrink-0 text-description" />
      <span>Drop data files or folders here, or click to select</span>
    </Button>
  );
  return (
    <div className="min-h-0 flex-1 overflow-y-auto" data-testid="local-file-content">
      <div className="flex flex-col gap-6 pb-3">
        <section className="space-y-3">
          {separatePickers ? (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>{chooser}</DropdownMenuTrigger>
              <DropdownMenuContent align="center">
                <DropdownMenuItem onSelect={() => { void choose(); }}>
                  <File aria-hidden="true" /> Select files…
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => { void choose(true); }}>
                  <FolderOpen aria-hidden="true" /> Select folders…
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          ) : chooser}
          {!server && !isTauri() && (
            <Input
              aria-label="Data file path"
              placeholder="Absolute file path on this computer"
              value={path}
              onChange={(event) => setPath(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && path.trim()) workflow.start([path.trim()]);
              }}
            />
          )}
          {server && !folders && (
            <p className="text-body-secondary text-description">
              For a folder, choose its files or upload a ZIP.
            </p>
          )}
          {server && (
            <>
              <input
                ref={fileInput}
                type="file"
                multiple
                accept={extensions.map((extension) => `.${extension}`).join(',')}
                className="hidden"
                aria-label="Choose data files"
                onChange={(event) => {
                  void transfers.upload(selectedBrowserFiles(Array.from(event.target.files ?? [])));
                  event.target.value = '';
                }}
              />
              <input
                ref={(node) => {
                  folderInput.current = node;
                  node?.setAttribute('webkitdirectory', '');
                }}
                type="file"
                multiple
                className="hidden"
                aria-label="Choose data folder"
                onChange={(event) => {
                  void transfers.upload(selectedBrowserFiles(Array.from(event.target.files ?? [])));
                  event.target.value = '';
                }}
              />
            </>
          )}
        </section>
        {chooserError != null && (
          <OperationError title="Could not choose files" error={chooserError} />
        )}
        {transfers.feedback}
        {server && <UploadCards library="data" />}
        {workflow.feedback}
        {recent.length > 0 && (
          <section aria-label="Recent files" className="min-w-0">
            <h2 className="mb-2 text-body font-semibold">Recent files</h2>
            <ul className="divide-y divide-surface-border">
              {recent.map((file) => {
                const name = filename(file);
                const parent = file.slice(0, -name.length);
                const icon = icons[file.split('.').at(-1)?.toLowerCase() ?? ''];
                const size = metadata.data?.find((item) => item.path === file)?.size_bytes;
                return (
                  <li key={file} className="flex min-w-0 items-center">
                    <Button
                      variant="ghost"
                      className="h-auto! w-full justify-start gap-3 whitespace-normal px-2 py-3 text-left"
                      aria-label={`Import ${name}`}
                      title={file}
                      onClick={() => {
                        workflow.start([file]);
                      }}
                      draggable
                      onDragStart={(event) => {
                        event.dataTransfer.setData('application/x-wordflow-file', file);
                      }}
                    >
                      {icon ? (
                        <img
                          src={`${server?.base ?? ''}/icons/material/${icon}.svg`}
                          alt=""
                          draggable={false}
                          className="size-6 shrink-0"
                        />
                      ) : (
                        <File className="size-6 shrink-0" />
                      )}
                      <span className="flex min-w-0 flex-1 flex-col gap-1.5">
                        <span className="truncate text-body font-medium">{name}</span>
                        <span className="flex min-w-0 items-baseline gap-3 text-body-secondary text-description">
                          <span className="min-w-0 flex-1 truncate">{parent}</span>
                          <span className="shrink-0 tabular-nums">
                            {size != null
                              ? fileSize(size)
                              : metadata.isPending
                                ? '…'
                                : metadata.isError
                                  ? 'Size unavailable'
                                  : 'File unavailable'}
                          </span>
                        </span>
                      </span>
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon"
                      className="shrink-0"
                      aria-label={`Remove ${name} from recent files`}
                      onClick={() => {
                        const next = recent.filter((path) => path !== file);
                        void patchPreferences({ recentDataFiles: next }).catch(() => undefined);
                      }}
                    >
                      <X aria-hidden />
                    </Button>
                  </li>
                );
              })}
            </ul>
          </section>
        )}
      </div>
    </div>
  );
}
