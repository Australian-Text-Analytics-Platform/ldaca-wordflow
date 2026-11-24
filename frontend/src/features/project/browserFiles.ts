export type BrowserFile = { file: File; path: string };
export function selectedBrowserFiles(files: File[]): BrowserFile[] {
  return files
    .map((file) => ({ file, path: file.webkitRelativePath || file.name }))
    .filter(({ path }) =>
      path.split('/').every((part) => !part.startsWith('.') && part !== '__MACOSX'),
    );
}
/** Capture entries during the drop event, then exhaust every directory reader batch. */
export async function droppedBrowserFiles(
  files: File[],
  entries: FileSystemEntry[],
): Promise<BrowserFile[]> {
  if (!entries.some((entry) => entry.isDirectory)) return selectedBrowserFiles(files);
  const output: BrowserFile[] = [];
  async function visit(entry: FileSystemEntry, parent = ''): Promise<void> {
    if (entry.name.startsWith('.') || entry.name === '__MACOSX') return;
    const path = parent ? `${parent}/${entry.name}` : entry.name;
    if (entry.isFile) {
      const file = await new Promise<File>((resolve, reject) =>
        (entry as FileSystemFileEntry).file(resolve, reject),
      );
      output.push({ file, path });
    } else if (entry.isDirectory) {
      const reader = (entry as FileSystemDirectoryEntry).createReader();
      for (;;) {
        const children = await new Promise<FileSystemEntry[]>((resolve, reject) =>
          reader.readEntries(resolve, reject),
        );
        if (!children.length) break;
        for (const child of children) await visit(child, path);
      }
    }
  }
  for (const entry of entries) await visit(entry);
  return output;
}
