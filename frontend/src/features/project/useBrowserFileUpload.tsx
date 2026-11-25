import { useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { request, ProjectError } from '@/api/client';
import { useLargeUploadConfirmation } from '@/features/server/useLargeUploadConfirmation';
import { startUpload } from '@/features/server/uploads';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogFooter,
} from '@/components/ui/dialog';
import { OperationError } from './OperationError';
import { isTextInput } from './useFileImportWorkflow';
import type { BrowserFile } from './browserFiles';

type Options = { excludeTexts?: boolean; onlyTexts?: boolean; collection?: boolean };
type Conflict = { id: string; name: string; resolve: (name: string | null) => void };
const couldContainTexts = (path: string) =>
  isTextInput(path) || path.toLowerCase().endsWith('.zip');
const basename = (path: string) => path.split('/').at(-1) ?? path;
function ConflictPrompt({
  conflict,
  finish,
}: {
  conflict: Conflict;
  finish: (name: string | null) => void;
}) {
  const [name, setName] = useState(basename(conflict.name));
  const valid =
    name.trim() !== basename(conflict.name) &&
    name.trim().length > 0 &&
    !/[\\/:*?"<>|]/.test(name) &&
    !Array.from(name).some(
      (character) => character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127,
    ) &&
    !name.startsWith('.') &&
    !/[. ]$/.test(name);
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) finish(null);
      }}
    >
      <DialogContent>
        <DialogTitle>Choose another name</DialogTitle>
        <DialogDescription>
          {conflict.name} already exists on the server. Enter a different name to keep both copies.
          Cancel skips this file or folder.
        </DialogDescription>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            if (valid) finish(name.trim());
          }}
          className="space-y-4"
        >
          <Input
            autoFocus
            aria-label="New upload name"
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => finish(null)}>
              Cancel
            </Button>
            <Button disabled={!valid}>Continue</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
/** Transfers stay browser-owned. Only acknowledged files enter the project import workflow. */
export function useBrowserFileUpload(
  base: string | undefined,
  start: (paths: string[], options?: Options) => void,
) {
  const cache = useQueryClient();
  const confirmation = useLargeUploadConfirmation();
  const [conflicts, setConflicts] = useState<Conflict[]>([]);
  const waiting = useRef(new Map<string, Conflict>());
  const [error, setError] = useState<unknown>(null);
  const [textFailure, setTextFailure] = useState(false);
  const [pending, setPending] = useState(0);
  useEffect(
    () => () => {
      for (const conflict of waiting.current.values()) conflict.resolve(null);
    },
    [],
  );
  function rename(name: string) {
    return new Promise<string | null>((resolve) => {
      const conflict = { id: crypto.randomUUID(), name, resolve };
      waiting.current.set(conflict.id, conflict);
      setConflicts((before) => [...before, conflict]);
    });
  }
  function finish(name: string | null) {
    const current = conflicts[0];
    if (!current) return;
    waiting.current.delete(current.id);
    current.resolve(name);
    setConflicts((before) => before.slice(1));
  }
  async function upload(entries: BrowserFile[]) {
    if (base === undefined || !entries.length) return;
    // Capture both the destination and start callback before any asynchronous transfer.
    const destination = base;
    const publish = start;
    if (!(await confirmation.confirm(entries.length))) return;
    const published = new Map<BrowserFile, string>();
    const failed = new Set<BrowserFile>();
    const names = new Map(entries.map((entry) => [entry, entry.path]));
    const collection = entries.some((entry) => entry.path.includes('/'));
    const known = new Set<string>();
    const cards = new Map<BrowserFile, string>();
    setError(null);
    setTextFailure(false);
    async function transfer(selection: BrowserFile[], retry = false) {
      setPending((count) => count + 1);
      const fresh: string[] = [];
      try {
        for (const entry of selection) {
          failed.add(entry);
          let name = names.get(entry) ?? entry.path;
          for (;;) {
            if (known.has(name)) {
              const replacement = await rename(name);
              if (!replacement) {
                setError(new Error(`${name} was not uploaded. The existing server file was kept.`));
                break;
              }
              name = [...name.split('/').slice(0, -1), replacement].join('/');
              names.set(entry, name);
              continue;
            }
            let diagnostic: unknown;
            const id = cards.get(entry) ?? crypto.randomUUID();
            cards.set(entry, id);
            // Register the ID up front so Retry replaces its original card.
            const result = await startUpload(
              destination,
              'data',
              entry.file,
              name.split('/').slice(0, -1).join('/'),
              id,
              {
                rejectConflicts: true,
                retry: () => {
                  void transfer([entry], true);
                },
                onError: (failure) => {
                  diagnostic = failure;
                },
                name,
              },
            );
            if (result) {
              known.add(result.name);
              published.set(entry, result.name);
              fresh.push(result.name);
              failed.delete(entry);
              break;
            }
            if (diagnostic instanceof ProjectError && diagnostic.code === 'file_exists') {
              known.add(name);
              continue;
            }
            break;
          }
        }
        const incompleteTexts = [...failed].some((entry) => couldContainTexts(entry.path));
        setTextFailure(incompleteTexts);
        if (fresh.length) {
          if (!retry) publish(fresh, { excludeTexts: incompleteTexts, collection });
          else {
            const nonText = fresh.filter((name) => !isTextInput(name));
            if (nonText.length) publish(nonText, { excludeTexts: true, collection });
            if (!incompleteTexts && selection.some((entry) => couldContainTexts(entry.path))) {
              publish(
                [...published]
                  .filter(([entry]) => couldContainTexts(entry.path))
                  .map(([, name]) => name),
                { onlyTexts: true, collection },
              );
            }
          }
        }
      } catch (failure) {
        setError(failure);
      } finally {
        setPending((count) => count - 1);
        void cache.invalidateQueries({ queryKey: ['server-files', destination, 'data'] });
      }
    }
    try {
      const inventory = await (
        await request(destination, '/api/server/files/{library}', 'get', {
          path: { library: 'data' },
        })
      ).json();
      for (const entry of inventory) known.add(entry.name);
      const roots = [
        ...new Set(
          entries
            .filter((entry) => entry.path.includes('/'))
            .map((entry) => entry.path.split('/')[0] ?? ''),
        ),
      ];
      const cancelled = new Set<BrowserFile>();
      for (const root of roots) {
        let name = root;
        for (;;) {
          if (known.has(name)) {
            const replacement = await rename(name);
            if (!replacement) {
              setError(new Error(`${name} was not uploaded. The existing server folder was kept.`));
              for (const entry of entries.filter((entry) => entry.path.startsWith(`${root}/`))) {
                cancelled.add(entry);
                failed.add(entry);
              }
              break;
            }
            name = replacement;
            continue;
          }
          try {
            await request(destination, '/api/server/files/folder', 'post', { body: { name } });
            known.add(name);
            for (const entry of entries.filter((entry) => entry.path.startsWith(`${root}/`)))
              names.set(entry, `${name}/${entry.path.slice(root.length + 1)}`);
            break;
          } catch (failure) {
            if (failure instanceof ProjectError && failure.code === 'file_exists') {
              known.add(name);
              continue;
            }
            setError(failure);
            for (const entry of entries.filter((entry) => entry.path.startsWith(`${root}/`))) {
              cancelled.add(entry);
              failed.add(entry);
            }
            break;
          }
        }
      }
      const directories = [
        ...new Set(
          [...names]
            .filter(([entry]) => !cancelled.has(entry))
            .flatMap(([, name]) =>
              name
                .split('/')
                .slice(0, -1)
                .map((_, index, parts) => parts.slice(0, index + 1).join('/')),
            ),
        ),
      ].sort((a, b) => a.split('/').length - b.split('/').length);
      for (const name of directories)
        if (!known.has(name)) {
          try {
            await request(destination, '/api/server/files/folder', 'post', { body: { name } });
            known.add(name);
          } catch (failure) {
            setError(failure);
            for (const [entry, path] of names)
              if (path.startsWith(`${name}/`)) {
                cancelled.add(entry);
                failed.add(entry);
              }
          }
        }
      await transfer(entries.filter((entry) => !cancelled.has(entry)));
    } catch (failure) {
      setError(failure);
    }
  }
  return {
    upload,
    feedback: (
      <>
        {confirmation.dialog}
        {conflicts[0] && (
          <ConflictPrompt key={conflicts[0].id} conflict={conflicts[0]} finish={finish} />
        )}
        {pending > 0 && <p role="status">Uploading files…</p>}
        {error != null && <OperationError title="Could not prepare uploads" error={error} />}
        {textFailure && (
          <p role="alert">
            The combined text output was not imported because a required upload did not finish.
            Retry the failed upload to import the complete collection.
          </p>
        )}
      </>
    ),
  };
}
