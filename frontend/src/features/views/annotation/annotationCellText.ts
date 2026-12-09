import { displayDateTime } from '@/lib/displayDateTime';

/**
 * A cell value as the three Annotation tables (Manual, AI Preview, Review)
 * show it: dates read as "2020-01-30 00:00", lists and objects as JSON.
 */
export const annotationCellText = (value: unknown): string => {
  if (value == null) return '';
  if (typeof value === 'string') return displayDateTime(value);
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return JSON.stringify(value);
};

/** A cell value as text to compare or edit, unchanged. */
export const annotationValueText = (value: unknown): string => {
  if (value == null) return '';
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return JSON.stringify(value);
};
