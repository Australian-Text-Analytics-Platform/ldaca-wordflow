import { Field, Struct, Utf8, Int64, Float64, List, vectorFromArray } from 'apache-arrow';
import { expect, it } from 'vite-plus/test';
import {
  decodePdfSource,
  pdfSources,
  PDF_SOURCE_EXTENSION,
  PDF_LOCATION_EXTENSION,
  PDF_PAGE_EXTENSION,
} from './pdfSource';

const point = new List(new Field('item', new Float64()));
const type = new Struct([
  new Field('file_id', new Utf8()),
  new Field('page', new Int64()),
  new Field('width', new Int64()),
  new Field('height', new Int64()),
  new Field('bbox', point),
  new Field('polygon', new List(new Field('item', point))),
]);
const marked = (name: string) =>
  new Field(name, type, true, new Map([['ARROW:extension:name', PDF_SOURCE_EXTENSION]]));
const source = {
  file_id: 'a'.repeat(64),
  page: '2',
  width: '200',
  height: '300',
  bbox: [10, 20, 100, 150],
  polygon: null,
};
const locationType = new Struct([
  new Field('page_id', new Utf8()),
  ...type.children.filter((child) => child.name !== 'page'),
]);
const { page: _page, ...geometry } = source;
const location = { ...geometry, page_id: 'page-a' };
const paired = (
  name: string,
  kind: 'page' | 'location',
  references: Record<string, number> = { 'page-a': 2 },
) =>
  new Field(
    name,
    kind === 'page' ? new Int64() : locationType,
    true,
    new Map([
      ['ARROW:extension:name', kind === 'page' ? PDF_PAGE_EXTENSION : PDF_LOCATION_EXTENSION],
      ['ARROW:extension:metadata', JSON.stringify({ pdf_pages: references })],
    ]),
  );

it('resolves a separate renamed page through semantic page references, including nested Arrow rows', () => {
  const fields = { region: paired('region', 'location'), sheet: paired('sheet', 'page') };
  expect(pdfSources(fields, { region: location, sheet: '2' })[0]?.source).toEqual({
    ...source,
    page: 2,
    width: 200,
    height: 300,
  });
  const nestedType = new Struct(Object.values(fields));
  const row = vectorFromArray(
    [{ region: { ...location, width: 200n, height: 300n }, sheet: 2n }],
    nestedType,
  ).get(0);
  expect(
    pdfSources({ saved: new Field('saved', nestedType) }, { saved: row })[0]?.source.page,
  ).toBe(2);
});

it('requires a matching annotated page instead of guessing from names or values', () => {
  const fields = { location: paired('location', 'location'), page: paired('page', 'page') };
  expect(pdfSources({ location: fields.location }, { location, page: 2 })).toEqual([]);
  expect(
    pdfSources({ ...fields, page: new Field('page', new Int64()) }, { location, page: 2 }),
  ).toEqual([]);
  expect(
    pdfSources(
      { ...fields, page: paired('page', 'page', { 'other-page': 2 }) },
      { location, page: 2 },
    ),
  ).toEqual([]);
  expect(pdfSources(fields, { location, page: 0 })).toEqual([]);
  const replaced = new Field('location', new Utf8(), true, fields.location.metadata);
  expect(pdfSources({ ...fields, location: replaced }, { location: 'replaced', page: 2 })).toEqual(
    [],
  );
});

it('matches stacked page references and rejects conflicting metadata', () => {
  const references = { 'page-a': 2, 'page-b': 3 };
  const fields = {
    location: paired('location', 'location'),
    page: paired('page', 'page', references),
  };
  expect(
    pdfSources(fields, { location: { ...location, page_id: 'page-b' }, page: 3 })[0]?.source.page,
  ).toBe(3);
  expect(
    pdfSources(
      { ...fields, page: paired('page', 'page') },
      { location: { ...location, page_id: 'page-b' }, page: 3 },
    ),
  ).toEqual([]);
  const copies = { ...fields, other: paired('other', 'page') };
  expect(pdfSources(copies, { location, page: 2, other: 2 })[0]?.source.page).toBe(2);
  expect(
    pdfSources(
      { ...copies, other: paired('other', 'page', { 'page-a': 3 }) },
      { location, page: 2, other: 3 },
    ),
  ).toEqual([]);
});

it('rejects a page from another row of the same PDF and a modified page value', () => {
  const fields = {
    location: paired('location', 'location'),
    page: paired('page', 'page', { 'page-a': 2, 'page-b': 3 }),
  };
  expect(pdfSources(fields, { location, page: 3 })).toEqual([]);
  expect(pdfSources(fields, { location: { ...location, page_id: 'page-b' }, page: 2 })).toEqual([]);
});

it('recognizes renamed and nested semantic fields using Arrow-decoded scalar values', () => {
  expect(pdfSources({ renamed: marked('renamed') }, { renamed: source })[0]?.source.page).toBe(2);
  const nested = new Field('saved', new Struct([marked('original')]));
  expect(pdfSources({ saved: nested }, { saved: { original: source } })[0]?.field).toBe(
    'saved.original',
  );
});
it('reads nested Arrow StructRow and Vector values from analysis details', () => {
  const row = vectorFromArray([{ ...source, page: 2n, width: 200n, height: 300n }], type).get(0);
  const original = pdfSources({ renamed: marked('renamed') }, { renamed: row })[0]?.source;
  expect(original?.page).toBe(2);
  expect(original?.bbox).toEqual([10, 20, 100, 150]);
});
it('requires both semantic metadata and a valid STRUCT provenance value', () => {
  expect(pdfSources({ source: new Field('source', type) }, { source })).toEqual([]);
  expect(
    pdfSources(
      {
        source: new Field(
          'source',
          new Utf8(),
          true,
          new Map([['ARROW:extension:name', PDF_SOURCE_EXTENSION]]),
        ),
      },
      { source },
    ),
  ).toEqual([]);
  expect(decodePdfSource({ ...source, page: 0 })).toBeNull();
  expect(decodePdfSource({ ...source, bbox: [0, 0, 201, 300] })).toBeNull();
  expect(decodePdfSource({ ...source, polygon: [[0, Infinity]] })).toBeNull();
  expect(decodePdfSource({ ...source, file_id: '/outside.pdf' })).toBeNull();
});
