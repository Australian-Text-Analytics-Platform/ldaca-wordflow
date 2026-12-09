/**
 * 1024-based byte formatter for every size the Data Loader, Sample Data,
 * uploads and the tool caches show: "0 B", "512 B", "1.5 KB", "24 MB",
 * "1.0 GB". A missing size is a dash.
 * `lib/utils.ts` exports a 1000-based variant; do not merge — they target
 * different displays.
 */
export const formatBytes = (bytes?: number | null): string => {
  if (bytes == null || Number.isNaN(bytes)) return '—';
  if (bytes < 1024) return `${String(Math.max(0, Math.round(bytes)))} B`;
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const idx = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  const value = bytes / 1024 ** idx;
  return `${value.toFixed(value >= 10 ? 0 : 1)} ${units[idx] ?? ''}`;
};

/**
 * Formats workspace timestamps for compact card metadata. Data Loader cards
 * call this for both backend epoch values and ISO strings.
 * Used by Data Loader status copy and `ActiveWorkspaceCard` metadata.
 * Steps: normalize epoch seconds/milliseconds or ISO text into a Date, then fall back when parsing fails.
 */
export const formatProjectDateTime = (value?: number | string | null): string => {
  if (!value) return '—';
  let date: Date | null = null;
  if (typeof value === 'number') {
    date = new Date(value * (value > 1e12 ? 1 : 1000));
  } else if (typeof value === 'string') {
    const parsed = Date.parse(value);
    if (!Number.isNaN(parsed)) {
      date = new Date(parsed);
    }
  }
  return date ? date.toLocaleString() : '—';
};
