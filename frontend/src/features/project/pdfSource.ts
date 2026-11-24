import { DataType } from 'apache-arrow';
import {
  arrowExtensionName,
  normalizeArrowValue,
  type ArrowField,
} from '@/lib/arrow/decodeArrowTable';

export const PDF_SOURCE_EXTENSION = 'org.ldaca.wordflow.pdf_source.v1';
export const PDF_LOCATION_EXTENSION = 'org.ldaca.wordflow.pdf_location.v1';
export const PDF_PAGE_EXTENSION = 'org.ldaca.wordflow.pdf_page.v1';
export interface PdfSource {
  file_id: string;
  page: number;
  width: number;
  height: number;
  bbox: number[];
  polygon: number[][] | null;
}
// Arrow's lossless display decoder represents Int64 scalars as decimal strings.
const numeric = (value: unknown): number =>
  typeof value === 'bigint'
    ? Number(value)
    : typeof value === 'number'
      ? value
      : typeof value === 'string' && /^\d+$/.test(value)
        ? Number(value)
        : NaN;
export function decodePdfSource(value: unknown): PdfSource | null {
  if (value === null || typeof value !== 'object') return null;
  const row = value as Record<string, unknown>;
  const page = numeric(row.page),
    width = numeric(row.width),
    height = numeric(row.height);
  if (
    typeof row.file_id !== 'string' ||
    !/^[a-f0-9]{64}$/.test(row.file_id) ||
    !Number.isSafeInteger(page) ||
    page < 1 ||
    !Number.isFinite(width) ||
    !Number.isFinite(height) ||
    width <= 0 ||
    height <= 0
  )
    return null;
  if (!Array.isArray(row.bbox) || row.bbox.length !== 4) return null;
  const bbox = row.bbox.map(numeric);
  if (
    bbox.some((n) => !Number.isFinite(n)) ||
    bbox[0]! < 0 ||
    bbox[1]! < 0 ||
    bbox[2]! > width ||
    bbox[3]! > height ||
    bbox[0]! > bbox[2]! ||
    bbox[1]! > bbox[3]!
  )
    return null;
  let polygon: number[][] | null = null;
  if (row.polygon != null) {
    if (!Array.isArray(row.polygon)) return null;
    polygon = [];
    for (const point of row.polygon) {
      if (!Array.isArray(point) || point.length !== 2) return null;
      const x = numeric(point[0]),
        y = numeric(point[1]);
      if (!Number.isFinite(x) || !Number.isFinite(y) || x < 0 || y < 0 || x > width || y > height)
        return null;
      polygon.push([x, y]);
    }
  }
  return { file_id: row.file_id, page, width, height, bbox, polygon };
}
export function pdfSources(fields: Record<string, ArrowField>, record: Record<string, unknown>) {
  const sources: { field: string; source: PdfSource }[] = [];
  const locations: { field: string; value: Record<string, unknown>; pageId: string }[] = [];
  const pages: { value: number; references: Record<string, unknown> }[] = [];
  function pageReferences(field: ArrowField): Record<string, unknown> {
    try {
      const metadata: unknown = JSON.parse(field.metadata.get('ARROW:extension:metadata') ?? '{}');
      if (!metadata || typeof metadata !== 'object' || !('pdf_pages' in metadata)) return {};
      const pages = metadata.pdf_pages;
      return pages !== null && typeof pages === 'object' && !Array.isArray(pages)
        ? (pages as Record<string, unknown>)
        : {};
    } catch {
      return {};
    }
  }
  function visit(field: ArrowField, value: unknown, path: string) {
    const extension = arrowExtensionName(field);
    if (extension === PDF_PAGE_EXTENSION && DataType.isInt(field.type)) {
      const page = numeric(value);
      if (Number.isSafeInteger(page) && page > 0)
        pages.push({ value: page, references: pageReferences(field) });
    } else if (
      (extension === PDF_SOURCE_EXTENSION || extension === PDF_LOCATION_EXTENSION) &&
      DataType.isStruct(field.type)
    ) {
      const children = field.type.children;
      const child = (name: string) => children.find((item) => item.name === name)?.type;
      const text = child('file_id'),
        page = child('page'),
        pageId = child('page_id'),
        width = child('width'),
        height = child('height'),
        bbox = child('bbox'),
        polygon = child('polygon');
      if (
        !text ||
        !(DataType.isUtf8(text) || DataType.isUtf8View(text)) ||
        (extension === PDF_SOURCE_EXTENSION && (!page || !DataType.isInt(page))) ||
        (extension === PDF_LOCATION_EXTENSION &&
          (!pageId || !(DataType.isUtf8(pageId) || DataType.isUtf8View(pageId)))) ||
        !width ||
        !DataType.isInt(width) ||
        !height ||
        !DataType.isInt(height) ||
        !bbox ||
        !DataType.isList(bbox) ||
        !DataType.isFloat(bbox.valueType) ||
        !polygon ||
        !DataType.isList(polygon) ||
        !DataType.isList(polygon.valueType) ||
        !DataType.isFloat(polygon.valueType.valueType)
      )
        return;
      const normalized = normalizeArrowValue(value, field.type);
      if (extension === PDF_SOURCE_EXTENSION) {
        const source = decodePdfSource(normalized);
        if (source) sources.push({ field: path, source });
      } else if (
        normalized &&
        typeof normalized === 'object' &&
        'page_id' in normalized &&
        typeof normalized.page_id === 'string'
      ) {
        locations.push({
          field: path,
          value: normalized as Record<string, unknown>,
          pageId: normalized.page_id,
        });
      }
    } else if (DataType.isStruct(field.type) && value !== null && typeof value === 'object') {
      for (const child of field.type.children)
        visit(child, (value as Record<string, unknown>)[child.name], `${path}.${child.name}`);
    }
  }
  for (const [name, field] of Object.entries(fields)) visit(field, record[name], name);
  for (const location of locations) {
    const matching = pages.filter(
      ({ value, references }) => numeric(references[location.pageId]) === value,
    );
    const page = matching[0]?.value;
    // A stable page reference prevents joins or edits from pairing a region with another page.
    if (page === undefined || matching.some((item) => item.value !== page)) continue;
    const source = decodePdfSource({ ...location.value, page });
    if (source) sources.push({ field: location.field, source });
  }
  return sources;
}
