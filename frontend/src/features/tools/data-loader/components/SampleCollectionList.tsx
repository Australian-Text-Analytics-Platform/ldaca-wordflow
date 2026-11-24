import { Checkbox } from '@/components/ui/checkbox';
import { ChevronRight, FileArchive, FileSpreadsheet, FileText, Folder, Quote } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import type { SampleCatalogue } from '@/features/project/filesApi';

type SampleFile = SampleCatalogue['collections'][number]['files'][number];
type FolderEntry = {
  name: string;
  path: string;
  folders: Map<string, FolderEntry>;
  files: SampleFile[];
};
function buildTree(files: SampleFile[]) {
  const root: FolderEntry = { name: '', path: '', folders: new Map(), files: [] };
  for (const file of files) {
    const parts = file.path.split('/');
    let folder = root;
    for (const part of parts.slice(0, -1)) {
      const path = folder.path ? `${folder.path}/${part}` : part;
      let child = folder.folders.get(part);
      if (!child) {
        child = { name: part, path, folders: new Map(), files: [] };
        folder.folders.set(part, child);
      }
      folder = child;
    }
    folder.files.push(file);
  }
  return root;
}
function descendants(folder: FolderEntry): SampleFile[] {
  return [...folder.files, ...[...folder.folders.values()].flatMap(descendants)];
}
function size(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** Repository-relative sample folders, with recursive selection and separate README actions. */
export function SampleCollectionList({
  files,
  readmes,
  selected,
  onToggle,
  onReadme,
  disabled,
}: {
  files: SampleFile[];
  readmes: string[];
  selected: string[];
  onToggle: (paths: string[]) => void;
  onReadme: (path: string) => void;
  disabled: boolean;
}) {
  function contents(folder: FolderEntry) {
    return (
      <ul className="space-y-1">
        {[...folder.folders.values()]
          .sort((a, b) => a.name.localeCompare(b.name))
          .map((child) => {
            const files = descendants(child);
            const count = files.filter((file) => selected.includes(file.path)).length;
            const readme = readmes.find(
              (path) => path.slice(0, path.lastIndexOf('/')) === child.path,
            );
            return (
              <li key={child.path}>
                <Collapsible>
                  <div className="flex min-w-0 items-center gap-2 py-1">
                    <CollapsibleTrigger asChild>
                      <Button
                        variant="ghost"
                        size="icon"
                        className="group size-7 shrink-0"
                        aria-label={`Show files in ${child.path}`}
                      >
                        <ChevronRight className="size-4 group-data-[state=open]:rotate-90" />
                      </Button>
                    </CollapsibleTrigger>
                    <Checkbox
                      aria-label={child.path}
                      checked={
                        count === 0 ? false : count === files.length ? true : 'indeterminate'
                      }
                      disabled={disabled}
                      onCheckedChange={() => onToggle(files.map((file) => file.path))}
                    />
                    <Folder className="size-4 shrink-0 text-label-secondary" aria-hidden />
                    <span className="min-w-0 flex-1 break-words text-body font-medium">
                      {child.name}
                    </span>
                    {readme && (
                      <Button
                        variant="ghost"
                        size="icon"
                        className="size-7 shrink-0"
                        aria-label={`Read README for ${child.path}`}
                        title="Read README"
                        onClick={() => onReadme(readme)}
                      >
                        <Quote className="size-4" />
                      </Button>
                    )}
                    <span className="shrink-0 text-description text-label-secondary">
                      {size(files.reduce((sum, file) => sum + (file.size_bytes ?? 0), 0))}
                    </span>
                  </div>
                  <CollapsibleContent className="border-l pl-3 ml-3">
                    {contents(child)}
                  </CollapsibleContent>
                </Collapsible>
              </li>
            );
          })}
        {[...folder.files]
          .sort((a, b) => a.path.localeCompare(b.path))
          .map((file) => {
            const extension = file.path.split('.').at(-1);
            const Icon =
              extension === 'zip'
                ? FileArchive
                : ['txt', 'text', 'md', 'rst', 'log', 'pdf'].includes(extension ?? '')
                  ? FileText
                  : FileSpreadsheet;
            return (
              <li key={file.path}>
                <label className="flex min-w-0 cursor-pointer items-start gap-2 py-2 pl-2 text-body">
                  <Checkbox
                    aria-label={file.path.split('/').at(-1)}
                    className="mt-0.5"
                    checked={selected.includes(file.path)}
                    disabled={disabled}
                    onCheckedChange={() => onToggle([file.path])}
                  />
                  <Icon className="mt-0.5 size-4 shrink-0 text-label-secondary" aria-hidden />
                  <span className="min-w-0 flex-1 break-all" title={file.path}>
                    {file.path.split('/').at(-1)}
                  </span>
                  <span className="shrink-0 text-description text-label-secondary">
                    {size(file.size_bytes ?? 0)}
                  </span>
                </label>
              </li>
            );
          })}
      </ul>
    );
  }
  return contents(buildTree(files));
}
