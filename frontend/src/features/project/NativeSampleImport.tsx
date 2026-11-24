import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from '@/components/ui/dialog';
import * as filesApi from './filesApi';
import { OperationError } from './OperationError';
import { SampleCollectionList } from '@/features/tools/data-loader/components/SampleCollectionList';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { useFileImportWorkflow } from './useFileImportWorkflow';
import type { NativeTask } from './tasksApi';

function SampleReadme({
  base,
  commit,
  path,
  onClose,
}: {
  base: string;
  commit: string;
  path: string;
  onClose: () => void;
}) {
  const readme = useQuery({
    queryKey: ['sample-readme', base, commit, path],
    queryFn: ({ signal }) => filesApi.sampleReadme(base, commit, path, signal),
    retry: false,
    meta: { reportError: false },
  });
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent className="flex max-h-[85vh] flex-col sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>{path}</DialogTitle>
          <DialogDescription>Sample dataset documentation</DialogDescription>
        </DialogHeader>
        <div className="min-h-0 overflow-y-auto break-words">
          {readme.isPending && <p role="status">Loading README…</p>}
          {readme.error && (
            <OperationError
              title="Could not load README"
              error={readme.error}
              onRetry={() => {
                void readme.refetch();
              }}
            />
          )}
          {readme.data && (
            <div className="prose prose-vscode max-w-none overflow-x-auto">
              <ReactMarkdown
                remarkPlugins={[remarkGfm]}
                skipHtml
                components={{
                  a: ({ href, children }) => (
                    <a
                      href={href ? new URL(href, readme.data.url).href : undefined}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      {children}
                    </a>
                  ),
                  img: ({ src, alt }) => (
                    <img
                      src={typeof src === 'string' ? new URL(src, readme.data.url).href : undefined}
                      alt={alt}
                      className="max-w-full"
                    />
                  ),
                }}
              >
                {readme.data.content}
              </ReactMarkdown>
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}

export default function NativeSampleImport({
  base,
  active,
  tasks = [],
}: {
  base: string;
  active: boolean;
  tasks?: NativeTask[];
}) {
  const [selected, setSelected] = useState<string[]>([]);
  const [readme, setReadme] = useState<{ commit: string; path: string }>();
  const workflow = useFileImportWorkflow({ host: { base }, tasks, active, source: 'samples' });
  const catalogue = useQuery({
    queryKey: ['sample-catalogue', base],
    queryFn: ({ signal }) => filesApi.sampleCatalogue(base, signal),
    enabled: active,
    staleTime: 0,
    retry: false,
    meta: { reportError: false },
  });
  const files = [
    ...new Map(
      (catalogue.data?.collections ?? [])
        .flatMap((collection) => collection.files)
        .filter((file) => file.supported)
        .map((file) => [file.path, file]),
    ).values(),
  ];
  const selectedFiles = files
    .filter((file) => selected.includes(file.path))
    .map((file) => file.path);
  return (
    <>
      <div className="min-h-0 flex-1 overflow-y-auto pr-1 pb-5">
        {catalogue.isPending && (
          <div
            role="status"
            aria-label="Loading sample collections"
            className="flex flex-col gap-3"
          >
            <Skeleton className="h-12 w-full" />
            <Skeleton className="h-12 w-full" />
          </div>
        )}
        {active &&
          !catalogue.isFetching &&
          catalogue.error &&
          catalogue.error.name !== 'AbortError' && (
            <OperationError
              title="Could not load sample collections"
              error={catalogue.error}
              onRetry={() => {
                void catalogue.refetch();
              }}
            />
          )}
        {catalogue.data && (
          <SampleCollectionList
            files={files}
            readmes={catalogue.data.readmes}
            selected={selected}
            disabled={workflow.busy}
            onReadme={(path) => setReadme({ commit: catalogue.data.commit, path })}
            onToggle={(paths) =>
              setSelected((current) =>
                paths.every((path) => current.includes(path))
                  ? current.filter((path) => !paths.includes(path))
                  : [...new Set([...current, ...paths])],
              )
            }
          />
        )}
        {catalogue.isSuccess && !files.length && (
          <p className="text-body text-description">No sample files are available.</p>
        )}
      </div>
      {readme && (
        <SampleReadme
          base={base}
          commit={readme.commit}
          path={readme.path}
          onClose={() => setReadme(undefined)}
        />
      )}
      <footer className="flex shrink-0 flex-col gap-3 border-t pt-3">
        {workflow.feedback}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="mr-auto text-label-secondary text-description" aria-live="polite">
            {selectedFiles.length} {selectedFiles.length === 1 ? 'file' : 'files'} selected
          </span>
          <Button
            disabled={
              workflow.busy || catalogue.isFetching || catalogue.isError || !selectedFiles.length
            }
            data-guidance-stage="action"
            onClick={() => {
              if (catalogue.data) {
                workflow.startSamples(catalogue.data.commit, selectedFiles);
                setSelected([]);
              }
            }}
          >
            {workflow.busy ? 'Importing…' : 'Import selected'}
          </Button>
        </div>
      </footer>
    </>
  );
}
