import { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
} from '@/components/ui/dialog';

const FILE_COUNT_LIMIT = 1000;

export function useLargeUploadConfirmation() {
  const answer = useRef<((confirmed: boolean) => void) | null>(null);
  const [count, setCount] = useState(0);
  useEffect(
    () => () => {
      answer.current?.(false);
      answer.current = null;
    },
    [],
  );

  function confirm(count: number) {
    if (answer.current) return false;
    if (count <= FILE_COUNT_LIMIT) return true;
    return new Promise<boolean>((resolve) => {
      answer.current = resolve;
      setCount(count);
    });
  }

  function finish(confirmed: boolean) {
    const resolve = answer.current;
    answer.current = null;
    setCount(0);
    resolve?.(confirmed);
  }

  return {
    confirm,
    dialog: (
      <Dialog open={count > 0} onOpenChange={(open) => !open && finish(false)}>
        <DialogContent>
          <DialogTitle>This upload has {count.toLocaleString()} files</DialogTitle>
          <DialogDescription>
            Uploading many files individually can take a long time. Compress the files into one ZIP
            and upload the ZIP instead.
          </DialogDescription>
          <DialogFooter>
            <Button autoFocus variant="outline" onClick={() => finish(false)}>
              Cancel
            </Button>
            <Button onClick={() => finish(true)}>Upload anyway</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    ),
  };
}
