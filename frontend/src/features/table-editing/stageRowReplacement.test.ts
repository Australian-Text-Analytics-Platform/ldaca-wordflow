import { expect, it } from 'vite-plus/test';
import { stageRowReplacement } from './stageRowReplacement';

it('stages generated codes while retaining context and other edits on reused rows', () => {
  const context = { row_ref: '3', column: 'description', value: 'Unsaved context' };
  const metadata = { row_ref: '1', column: 'notes', value: 'Unsaved notes' };
  const key = ({ row_ref, column }: typeof context) => JSON.stringify([row_ref, column]);
  const previous = {
    patches: new Map([
      [key(context), context],
      [key(metadata), metadata],
    ]),
    deletions: new Set<string>(),
    insertions: [],
  };
  const staged = stageRowReplacement(
    previous,
    [
      { ref: '1', values: { code: 'Old code', notes: 'Notes' } },
      { ref: '2', values: { code: 'Other code' } },
      { ref: '3', values: { code: '__task_context__', description: 'Context' } },
    ],
    [{ id: 'new:1', before: null, values: { code: 'New code', description: 'Definition' } }],
    'code',
  );
  expect(staged.deletions).toEqual(new Set(['2']));
  expect(staged.patches.get(key(context))).toEqual(context);
  expect(staged.patches.get(key(metadata))).toEqual(metadata);
  expect(staged.patches.get(JSON.stringify(['1', 'code']))?.value).toBe('New code');
  expect(previous.patches.size).toBe(2);
});
