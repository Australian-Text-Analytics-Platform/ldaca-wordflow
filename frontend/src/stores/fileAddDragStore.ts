/**
 * Dragging files from the Data Loader's file tree onto the Project Graph adds
 * them, as the tree's Add buttons do.
 *
 * FileTree puts a `FileAddRequest` on every row drag. While the Data Loader
 * is mounted (`ready`, so the drag came from its tree), the Project Graph
 * accepts a drop that carries one and stores it as `pending`; the tree's Add
 * buttons store theirs the same way. The Data Loader then opens the same Add
 * window as the matching button: a single file or folder as the row's Add, a
 * selection as the selection's Add.
 *
 * With no Project open the request stays pending until a Project is created
 * or opened, and the Add window opens then (Chao, 4 Dec 2026). Cancel, a
 * newer request or leaving the Data Loader discards it; nothing is created
 * or added.
 */
import { create } from 'zustand';

/** Drag data type carrying a JSON `FileAddRequest`. */
export const FILE_ADD_DRAG_MIME_TYPE = 'application/x-ldaca-file-add';

export type FileAddRequest =
  /** An unticked row, or any row while nothing is ticked: the row's Add. */
  | { kind: 'item'; path: string; isFolder: boolean }
  /** A ticked row: the selection's Add, for the ticked roots. */
  | { kind: 'selection'; paths: string[] };

interface FileAddDragState {
  /** Whether the Data Loader is mounted to handle requests. */
  ready: boolean;
  setReady: (ready: boolean) => void;
  /** Files to add: handled at once with a Project open, else waiting for one. */
  pending: FileAddRequest | null;
  holdPending: (request: FileAddRequest) => void;
  clearPending: () => void;
}

export const useFileAddDragStore = create<FileAddDragState>()((set) => ({
  ready: false,
  setReady: (ready) => {
    set({ ready });
  },
  pending: null,
  holdPending: (pending) => {
    set({ pending });
  },
  clearPending: () => {
    set({ pending: null });
  },
}));

/** What a request adds, for notes: the file or folder name, or a count. */
export const describeFileAddRequest = (request: FileAddRequest): string =>
  request.kind === 'item'
    ? (request.path.split('/').pop() ?? request.path)
    : request.paths.length === 1
      ? (request.paths[0]?.split('/').pop() ?? '1 item')
      : `${String(request.paths.length)} items`;

/** Whether a drag carries files from the file tree (its data is unreadable until the drop). */
export const isFileAddDrag = (dataTransfer: Pick<DataTransfer, 'types'> | null): boolean =>
  Array.from(dataTransfer?.types ?? []).includes(FILE_ADD_DRAG_MIME_TYPE);

/** The request a drop carries, or null when it is missing or malformed. */
export function readFileAddDrag(
  dataTransfer: Pick<DataTransfer, 'getData'>,
): FileAddRequest | null {
  let value: unknown;
  try {
    value = JSON.parse(dataTransfer.getData(FILE_ADD_DRAG_MIME_TYPE));
  } catch {
    return null;
  }
  if (!value || typeof value !== 'object') return null;
  const request = value as Record<string, unknown>;
  if (request.kind === 'item' && typeof request.path === 'string' && request.path) {
    return {
      kind: 'item',
      path: request.path,
      isFolder: request.isFolder === true,
    };
  }
  if (
    request.kind === 'selection' &&
    Array.isArray(request.paths) &&
    request.paths.length > 0 &&
    request.paths.every((path) => typeof path === 'string' && path)
  ) {
    return { kind: 'selection', paths: request.paths as string[] };
  }
  return null;
}
