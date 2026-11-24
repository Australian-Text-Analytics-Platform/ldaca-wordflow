import { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import type { FileImportPlan, FileImportRequest } from './filesApi';

const CONSENT_KEY = 'wordflow.pdf-cloud-consent.v1';
export function selectedPdfs(plan: FileImportPlan, selected?: FileImportRequest['selected']) {
  return plan.files.filter(
    (file) =>
      file.format === 'pdf' &&
      (selected == null || selected.some((item) => item.path === file.path)),
  );
}

export function usePdfCloudConsent() {
  const [count, setCount] = useState(0);
  const disposed = useRef(false);
  const pending = useRef<Array<(accepted: boolean) => void>>([]);
  useEffect(() => {
    disposed.current = false;
    return () => {
      disposed.current = true;
      pending.current.forEach((resolve) => resolve(false));
      pending.current = [];
    };
  }, []);
  function finish(accepted: boolean) {
    if (accepted) {
      try {
        sessionStorage.setItem(CONSENT_KEY, 'accepted');
      } catch {
        /* Storage can be disabled; ask again next time. */
      }
    }
    pending.current.forEach((resolve) => resolve(accepted));
    pending.current = [];
    setCount(0);
  }
  async function confirm(plan: FileImportPlan, selected?: FileImportRequest['selected']) {
    if (disposed.current) return false;
    const pdfs = selectedPdfs(plan, selected);
    if (!pdfs.length) return true;
    try {
      if (sessionStorage.getItem(CONSENT_KEY) === 'accepted') return true;
    } catch {
      /* Confirmation remains available without browser storage. */
    }
    return new Promise<boolean>((resolve) => {
      pending.current.push(resolve);
      setCount((previous) => previous + pdfs.length);
    });
  }
  const dialog = (
    <Dialog
      open={count > 0}
      onOpenChange={(open) => {
        if (!open) finish(false);
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            Process {count} PDF{count === 1 ? '' : 's'} with PaddleOCR?
          </DialogTitle>
          <DialogDescription>
            PDFs will be uploaded to PaddleOCR servers in China for text and layout extraction.
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="outline" onClick={() => finish(false)}>
            Cancel
          </Button>
          <Button variant="destructive" onClick={() => finish(true)}>
            Understand and continue
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
  return { confirm, dialog };
}
