import { act, fireEvent, render, renderHook, screen } from '@testing-library/react';
import { beforeEach, expect, it } from 'vite-plus/test';
import { usePdfCloudConsent } from './PdfCloudConsent';
import type { FileImportPlan } from './filesApi';

const plan: FileImportPlan = {
  files: [{ path: 'scan.pdf', format: 'pdf', sheets: [] }],
  collection: false,
  text_name: 'selected_files',
  skipped: [],
  report: { items: [] },
};
beforeEach(() => sessionStorage.clear());
it('resolves concurrent PDF confirmations together', async () => {
  const { result } = renderHook(usePdfCloudConsent);
  let first!: Promise<boolean>;
  let second!: Promise<boolean>;
  act(() => {
    first = result.current.confirm(plan);
    second = result.current.confirm(plan);
  });
  render(result.current.dialog);
  expect(screen.getByRole('dialog')).toHaveTextContent('Process 2 PDFs');
  fireEvent.click(screen.getByRole('button', { name: 'Understand and continue' }));
  await expect(first).resolves.toBe(true);
  await expect(second).resolves.toBe(true);
});
it('declines late consent work after its original project interface unmounts', async () => {
  const { result, unmount } = renderHook(usePdfCloudConsent);
  const confirm = result.current.confirm;
  unmount();
  await expect(confirm(plan)).resolves.toBe(false);
});
