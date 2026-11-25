import { expect, it } from 'vite-plus/test';
import { dataBlockNameStem } from '@/features/project/automaticNames';
import { concordanceSearchSuffix } from './concordanceOutput';

it('makes a portable suffix without splitting Unicode characters', () => {
  expect(concordanceSearchSuffix('  thé / [cat]+ dog\n ')).toBe('thé_cat_dog');
  expect(concordanceSearchSuffix('𐐀'.repeat(21))).toBe('𐐀'.repeat(20));
  expect(concordanceSearchSuffix('a'.repeat(19) + ' / b')).toBe('a'.repeat(19));
  expect(dataBlockNameStem(['Corpus'], 'cc', concordanceSearchSuffix('.*'))).toBe('Corpus_cc');
});
