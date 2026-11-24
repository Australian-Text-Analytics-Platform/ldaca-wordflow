import { ImportReport } from './ImportReport';
import type { NativeTask } from './tasksApi';
import { RunError } from '@/features/tools/common/components/RunError';
import { Button } from '@/components/ui/button';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { Input } from '@/components/ui/input';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  Pagination,
  PaginationContent,
  PaginationItem,
  PaginationEllipsis,
} from '@/components/ui/Pagination';
import { buildPaginationRange } from '@/components/ui/paginationRange';
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import * as filesApi from '@/features/project/filesApi';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronLeft, ChevronRight, ExternalLink, Search } from 'lucide-react';
import { useId, useRef, useState } from 'react';
import { create } from 'zustand';
import { OperationError } from './OperationError';
import { externalLink } from '@/lib/externalLink';

const useAccess = create<{ token: string; revision: number }>(() => ({ token: '', revision: 0 }));
function setWindowToken(token: string) {
  useAccess.setState((state) => ({ token, revision: state.revision + 1 }));
}
globalThis.window?.addEventListener('wordflow-account-expired', () => setWindowToken(''));

function portalUrl(record: filesApi.OniSearchResult) {
  const identifier = record.crate_id?.trim() ? record.crate_id : record.id;
  if (/^https?:\/\//i.test(identifier)) return identifier;
  return `https://data.ldaca.edu.au/collection?id=${encodeURIComponent(identifier)}&_crateId=${encodeURIComponent(record.crate_id ?? identifier)}`;
}

function formatSize(bytes: number) {
  const unit = bytes === 0 ? 0 : Math.min(Math.floor(Math.log10(bytes) / 3), 4);
  return `${new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 }).format(bytes / 1000 ** unit)} ${['B', 'KB', 'MB', 'GB', 'TB'][unit]}`;
}

export default function NativeLdacaImport({
  base,
  active,
  tasks = [],
}: {
  base: string;
  active: boolean;
  tasks?: NativeTask[];
}) {
  const token = useAccess((state) => state.token);
  const credentialRevision = useAccess((state) => state.revision);
  const credentialLabel = useId();
  const cache = useQueryClient();
  const [store, setStore] = useState<'window' | 'config'>('window');
  const [configToken, setConfigToken] = useState('');
  const [saving, setSaving] = useState(false);
  const [credentialError, setCredentialError] = useState(false);
  const credential = useQuery({
    queryKey: [base, 'ldaca-credential'],
    queryFn: ({ signal }) => filesApi.portalCredentialStatus(base, signal),
    enabled: active,
    retry: false,
    meta: { reportError: false },
  });
  const updateCredential = async (next: string | null, retainInWindow = false) => {
    setSaving(true);
    setCredentialError(false);
    try {
      const status = await filesApi.savePortalCredential(base, next);
      cache.setQueryData([base, 'ldaca-credential'], status);
      setWindowToken(retainInWindow ? token : '');
      setConfigToken('');
      void cache.invalidateQueries({ queryKey: [base, 'ldaca-catalogue'] });
    } catch {
      setCredentialError(true);
    } finally {
      setSaving(false);
    }
  };
  const [offset, setOffset] = useState(0);
  const [query, setQuery] = useState('');
  const [format, setFormat] = useState('all');
  const [selected, setSelected] = useState<filesApi.OniSearchResult | null>(null);
  const importTrigger = useRef<HTMLButtonElement | null>(null);
  const catalogue = useQuery({
    meta: { reportError: false },
    queryKey: [base, 'ldaca-catalogue', offset],
    queryFn: ({ signal }) => filesApi.browseLdaca(base, token, offset, signal),
    enabled: active,
    staleTime: Infinity,
    retry: false,
  });
  const size = useQuery({
    meta: { reportError: false },
    queryKey: [base, 'ldaca-size', selected?.crate_id ?? selected?.id, credentialRevision],
    queryFn: ({ signal }) =>
      filesApi.ldacaSize(base, selected!.crate_id ?? selected!.id, token, signal),
    enabled: selected !== null,
    staleTime: Infinity,
    retry: false,
  });
  const search = useMutation({
    meta: { reportError: false },
    mutationFn: (query: string) => filesApi.searchLdaca(base, query, useAccess.getState().token),
    onSuccess: () => {
      setFormat('all');
    },
  });
  const imported = useMutation({
    meta: { reportError: false },
    mutationFn: (id: string) =>
      filesApi.importLdaca(base, id, useAccess.getState().token || undefined),
  });
  const records = search.data ?? catalogue.data?.items ?? [];
  const formats = [...new Set(records.flatMap((record) => record.file_formats ?? []))].sort();
  const filtered = records.filter(
    (record) => format === 'all' || record.file_formats?.includes(format),
  );
  const currentPage = offset / 5 + 1;
  const totalPages = catalogue.data ? Math.max(1, Math.ceil(catalogue.data.total / 5)) : undefined;
  return (
    <div className="min-h-0 flex-1 overflow-y-auto pr-1 pb-5">
      <Dialog
        open={selected !== null}
        onOpenChange={(open) => {
          if (!open) setSelected(null);
        }}
      >
        <DialogContent
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            importTrigger.current?.focus();
          }}
        >
          <DialogHeader>
            <DialogTitle>Import collection?</DialogTitle>
            <DialogDescription>
              Import “{selected?.title}” into the current project?
            </DialogDescription>
          </DialogHeader>
          <div role="status" className="flex flex-col gap-2 text-body">
            <p>
              Total file size:{' '}
              {size.isPending ? (
                'Calculating…'
              ) : size.error || !size.data || size.data.file_count === size.data.missing_sizes ? (
                'Unavailable — the portal did not provide a complete size estimate.'
              ) : size.data.missing_sizes > 0 ? (
                <>
                  At least {formatSize(size.data.known_bytes)} (size missing for{' '}
                  {size.data.missing_sizes} of {size.data.file_count} files)
                </>
              ) : (
                formatSize(size.data.known_bytes)
              )}
            </p>
            <p className="text-label-secondary text-description">
              Includes all files described by the collection. The import may download fewer files;
              database storage and memory usage can differ.
            </p>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setSelected(null)}>
              Cancel
            </Button>
            <Button
              disabled={!selected?.importable || imported.isPending || size.isPending}
              onClick={() => {
                if (!selected) return;
                imported.mutate(selected.crate_id ?? selected.id);
                setSelected(null);
              }}
            >
              Import collection
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <div className="flex flex-col gap-4">
        <p className="text-body text-description">
          These data come from the{' '}
          <a
            className="underline underline-offset-2"
            href="https://data.ldaca.edu.au"
            onClick={externalLink}
            target="_blank"
            rel="noreferrer"
          >
            LDaCA Data Portal
          </a>
          .
        </p>
        <form
          data-guidance-stage="setup"
          className="flex flex-wrap items-end gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            if (search.isPending || catalogue.isFetching) return;
            if (query.trim()) search.mutate(query.trim());
            else {
              search.reset();
              void catalogue.refetch();
            }
          }}
        >
          <div className="min-w-0 flex-[1_1_12rem]">
            <Input
              aria-label="Search"
              value={query}
              onChange={(event) => {
                setQuery(event.target.value);
              }}
              placeholder="Search by keyword or collection ID…"
            />
          </div>
          <Button type="submit" disabled={catalogue.isFetching || search.isPending}>
            <Search />
            {search.isPending ? 'Searching…' : 'Search'}
          </Button>
        </form>
        <Collapsible className="flex flex-col gap-2">
          <CollapsibleTrigger asChild>
            <Button variant="ghost" className="group w-fit">
              <ChevronRight className="group-data-[state=open]:rotate-90" />
              Access token{token || credential.data?.saved ? ' · Set' : ' · Optional'}
            </Button>
          </CollapsibleTrigger>
          <CollapsibleContent>
            <label className="flex flex-col gap-1 text-body">
              LDaCA access token
              <Input
                aria-label="LDaCA access token"
                type="password"
                autoComplete="off"
                value={store === 'config' ? configToken : token}
                disabled={saving}
                onChange={(event) => {
                  if (store === 'config') setConfigToken(event.target.value);
                  else setWindowToken(event.target.value);
                }}
              />
              <span className="text-label-secondary text-description">
                For collections that require access.
              </span>
            </label>
            <div className="flex flex-wrap items-end gap-2">
              <label id={credentialLabel}>
                Store access token
                <Select
                  value={store}
                  disabled={saving}
                  onValueChange={(value) => {
                    if (value === 'config') {
                      setConfigToken(token);
                      setStore('config');
                    } else {
                      setConfigToken('');
                      setStore('window');
                    }
                  }}
                >
                  <SelectTrigger aria-labelledby={credentialLabel}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="window">This window</SelectItem>
                    <SelectItem value="config">Save for this user</SelectItem>
                  </SelectContent>
                </Select>
              </label>
              {store === 'config' && (
                <Button
                  type="button"
                  disabled={saving || !configToken.trim()}
                  onClick={() => void updateCredential(configToken)}
                >
                  Save token
                </Button>
              )}
              {credential.data?.saved && (
                <Button
                  type="button"
                  variant="outline"
                  disabled={saving}
                  onClick={() => void updateCredential(null, store === 'window' && Boolean(token))}
                >
                  {store === 'window' && token ? 'Use in this window' : 'Remove saved token'}
                </Button>
              )}
            </div>
            {credential.data?.saved && <p>Saved in your user configuration.</p>}
            {credentialError && <p role="alert">Couldn't update the saved access token.</p>}
          </CollapsibleContent>
        </Collapsible>
        {catalogue.isFetching && <p role="status">Loading the LDaCA catalogue…</p>}
        {active && catalogue.error && catalogue.error.name !== 'AbortError' && (
          <OperationError
            title="Could not load collections"
            error={catalogue.error}
            onRetry={() => {
              void catalogue.refetch();
            }}
          />
        )}
        {search.isPending && (
          <p role="status" className="text-body text-description">
            Searching the LDaCA catalogue…
          </p>
        )}
        {search.error && (
          <OperationError
            title="Could not search LDaCA"
            error={search.error}
            onRetry={() => search.mutate(search.variables)}
          />
        )}
        {(search.isSuccess || catalogue.isSuccess) && (
          <>
            <ImportReport
              report={imported.data?.report}
              task={
                tasks
                  .filter((task) => task.label === 'Import from LDaCA')
                  .sort((a, b) => b.created_at - a.created_at)[0]
              }
            />
            <div className="flex flex-wrap items-end gap-3">
              <h2 className="mr-auto text-body font-semibold">
                {filtered.length} of {records.length} results
              </h2>
              {!!formats.length && (
                <label className="flex min-w-0 flex-col gap-1 text-label-secondary">
                  File type
                  <Select value={format} onValueChange={setFormat}>
                    <SelectTrigger aria-label="File type" className="w-full max-w-48">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectGroup>
                        <SelectItem value="all">All file types</SelectItem>
                        {formats.map((value) => (
                          <SelectItem value={value} key={value}>
                            {value}
                          </SelectItem>
                        ))}
                      </SelectGroup>
                    </SelectContent>
                  </Select>
                </label>
              )}
            </div>
            <div className="divide-y">
              {filtered.map((record) => (
                <article
                  key={record.id}
                  className="group relative flex min-w-0 flex-col gap-2 rounded-sm px-3 py-4 transition-colors hover:bg-list-hover focus-within:bg-list-hover"
                  aria-label={record.title}
                  aria-busy={
                    imported.isPending && imported.variables === (record.crate_id ?? record.id)
                  }
                >
                  <button
                    type="button"
                    className="absolute inset-0 cursor-pointer rounded-sm focus-visible:outline focus-visible:outline-1 focus-visible:outline-offset-2 focus-visible:outline-focus disabled:cursor-default"
                    aria-label={`Import ${record.title}`}
                    disabled={!record.importable || imported.isPending}
                    aria-haspopup="dialog"
                    onClick={(event) => {
                      importTrigger.current = event.currentTarget;
                      setSelected(record);
                    }}
                  />
                  <div className="pointer-events-none relative flex min-w-0 flex-col gap-2">
                    <h3 className="break-words text-body font-semibold">
                      {record.title}{' '}
                      <a
                        href={portalUrl(record)}
                        aria-label={`Open ${record.title} in portal`}
                        onClick={externalLink}
                        target="_blank"
                        rel="noreferrer"
                        className="pointer-events-auto inline-flex text-description hover:text-foreground"
                      >
                        <ExternalLink className="size-3.5" />
                      </a>
                    </h3>
                    {record.description && (
                      <p className="line-clamp-2 break-words text-body text-description">
                        {record.description}
                      </p>
                    )}
                    {!!record.file_formats?.length && (
                      <p className="break-words text-label-secondary text-description">
                        {record.file_formats.join(' · ')}
                      </p>
                    )}
                    {!!record.access?.length && (
                      <p className="break-words text-label-secondary text-description">
                        Access: {record.access.join(', ')}
                      </p>
                    )}
                    {!record.importable && (
                      <p className="text-label-secondary text-description">
                        Text access is required. Enter an access token and refresh collections to
                        import.
                      </p>
                    )}
                    {imported.isPending &&
                      imported.variables === (record.crate_id ?? record.id) && (
                        <p role="status" className="text-label-secondary">
                          Importing…
                        </p>
                      )}
                  </div>
                  <Collapsible className="pointer-events-none relative">
                    <CollapsibleTrigger asChild>
                      <Button variant="ghost" size="sm" className="pointer-events-auto group w-fit">
                        <ChevronRight className="group-data-[state=open]:rotate-90" />
                        Details
                      </Button>
                    </CollapsibleTrigger>
                    <CollapsibleContent className="pointer-events-auto flex flex-col gap-2 py-2 text-label-secondary text-description">
                      <p className="break-all">
                        {record.crate_id?.trim() ? record.crate_id : record.id}
                      </p>
                      {record.description && (
                        <p className="whitespace-pre-wrap break-words">{record.description}</p>
                      )}
                      {!!record.types?.length && <p>{record.types.join(', ')}</p>}
                    </CollapsibleContent>
                  </Collapsible>
                </article>
              ))}
            </div>
            {!filtered.length && (
              <p className="text-body text-description">
                {records.length
                  ? 'No results match this file type.'
                  : 'No collections found. Try another keyword or collection ID.'}
              </p>
            )}
          </>
        )}
        {!search.data && (
          <Pagination
            aria-label="Collection pages"
            className="mt-2 flex-col items-center gap-3 border-t border-surface-border pt-4"
          >
            <PaginationContent className="flex-wrap justify-center gap-2">
              <PaginationItem>
                <Button
                  variant="secondary"
                  size="lg"
                  className="min-h-[40px]"
                  disabled={offset === 0}
                  onClick={() => {
                    setOffset(offset - 5);
                    setFormat('all');
                  }}
                >
                  <ChevronLeft data-icon="inline-start" />
                  Previous
                </Button>
              </PaginationItem>
              {buildPaginationRange(currentPage, totalPages).map((page, index) => (
                <PaginationItem key={`${page}-${index}`}>
                  {page === 'dots' ? (
                    <PaginationEllipsis />
                  ) : (
                    <Button
                      variant={page === currentPage ? 'default' : 'outline'}
                      size="icon"
                      className="min-h-[40px] min-w-[40px]"
                      aria-label={`Page ${page}`}
                      aria-current={page === currentPage ? 'page' : undefined}
                      onClick={() => {
                        setOffset((page - 1) * 5);
                        setFormat('all');
                      }}
                    >
                      {page}
                    </Button>
                  )}
                </PaginationItem>
              ))}
              <PaginationItem>
                <Button
                  variant="secondary"
                  size="lg"
                  className="min-h-[40px]"
                  disabled={
                    catalogue.isFetching || !catalogue.data || offset + 5 >= catalogue.data.total
                  }
                  onClick={() => {
                    setOffset(offset + 5);
                    setFormat('all');
                  }}
                >
                  Next
                  <ChevronRight data-icon="inline-end" />
                </Button>
              </PaginationItem>
            </PaginationContent>
            <span className="text-label-secondary" aria-live="polite">
              Page {currentPage}
              {totalPages !== undefined && ` of ${totalPages}`}
            </span>
          </Pagination>
        )}
        {imported.isPending && (
          <p role="status" className="text-body text-description">
            Importing collection — follow progress or cancel in Tasks. You can switch sources.
          </p>
        )}
        <RunError
          name="Import"
          title="Could not import collection"
          taskLabel="Import from LDaCA"
          tasks={tasks}
          active={active}
          busy={imported.isPending}
          error={imported.error}
          onRetry={
            imported.error && imported.variables
              ? () => {
                  if (imported.variables) imported.mutate(imported.variables);
                }
              : undefined
          }
        />
        {!!imported.data?.replaced_paths.length && (
          <div role="status" className="text-body-secondary">
            <p>
              Invalid text encoding was replaced in {imported.data.replaced_paths.length} files.
              Their rows were retained.
            </p>
            <details>
              <summary>Affected files</summary>
              <pre className="max-h-48 overflow-auto whitespace-pre-wrap break-all">
                {imported.data.replaced_paths.slice(0, 100).join('\n')}
                {imported.data.replaced_paths.length > 100
                  ? '\nAdditional files omitted from this display.'
                  : ''}
              </pre>
            </details>
          </div>
        )}
      </div>
    </div>
  );
}
