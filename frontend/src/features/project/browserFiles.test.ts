import { expect, it } from 'vite-plus/test';
import { droppedBrowserFiles, selectedBrowserFiles } from './browserFiles';
function fileEntry(name: string): FileSystemFileEntry {
  return {
    name,
    isFile: true,
    isDirectory: false,
    file: (resolve: (file: File) => void) => resolve(new File(['content'], name)),
  } as FileSystemFileEntry;
}
it('exhausts directory batches, preserves paths and ignores hidden entries', async () => {
  const batches = [[fileEntry('one.txt')], [fileEntry('two.txt'), fileEntry('.hidden')], []];
  const folder = {
    name: 'research',
    isDirectory: true,
    isFile: false,
    createReader: () => ({
      readEntries: (resolve: (entries: FileSystemEntry[]) => void) =>
        resolve(batches.shift() ?? []),
    }),
  } as FileSystemDirectoryEntry;
  expect((await droppedBrowserFiles([], [folder])).map((entry) => entry.path)).toEqual([
    'research/one.txt',
    'research/two.txt',
  ]);
});
it('preserves browser directory-selection paths', () => {
  const file = new File(['text'], 'note.txt');
  Object.defineProperty(file, 'webkitRelativePath', { value: 'research/nested/note.txt' });
  expect(selectedBrowserFiles([file])[0]?.path).toBe('research/nested/note.txt');
});
