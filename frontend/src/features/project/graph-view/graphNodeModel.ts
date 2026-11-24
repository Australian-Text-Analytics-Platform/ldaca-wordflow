export const COMPACT_NODE_ZOOM_THRESHOLD = 0.6;

/** Exact node-card data rendered by React Flow's `CustomNode`. */
export interface ProjectGraphNodeCard {
  id: string;
  name: string;
  color: string | null;
  columnCount: number | null;
  /** Undefined while loading, null when unavailable; string retains exact BIGINT counts. */
  rowCount?: string | null;
  canUndo: boolean;
  kind?: 'table' | 'view' | 'missing';
}
