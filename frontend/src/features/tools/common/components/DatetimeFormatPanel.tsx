import { OperationError } from '@/features/project/OperationError';
import { useState } from 'react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

const formatExamples = [
  { sample: '17/10/2020', format: '%d/%m/%Y' },
  { sample: '10/17/2020', format: '%m/%d/%Y' },
  { sample: '2020-10-17 15:20:22', format: '%Y-%m-%d %H:%M:%S' },
  { sample: '2020-10-17 15:20:22.000 +0000', format: '%Y-%m-%d %H:%M:%S.%f %z' },
];

interface DatetimeFormatPanelProps {
  open: boolean;
  onClose: () => void;
  onConfirm: (format?: string) => Promise<void>;
  columnName: string;
  error?: unknown;
  examples?: string[];
  examplesError?: unknown;
}

/** Manual fallback after bounded automatic datetime discovery could not resolve the format. */
export function DatetimeFormatPanel({ open, onClose, ...props }: DatetimeFormatPanelProps) {
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      {open && <DatetimeFormatForm {...props} onClose={onClose} />}
    </Dialog>
  );
}

function DatetimeFormatForm({
  columnName,
  onConfirm,
  onClose,
  error,
  examples,
  examplesError,
}: Omit<DatetimeFormatPanelProps, 'open'>) {
  const [format, setFormat] = useState('');
  const [pending, setPending] = useState(false);
  return (
    <DialogContent className="max-h-[90dvh] max-w-lg overflow-y-auto">
      <DialogHeader>
        <DialogTitle>Convert {columnName} to date and time</DialogTitle>
        <DialogDescription>
          Wordflow could not choose a format from up to 200 rows. Pick an example that looks like
          your data, or enter your own format.
        </DialogDescription>
      </DialogHeader>
      <form
        className="flex flex-col gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          if (!format.trim() || pending) return;
          setPending(true);
          void onConfirm(format.trim()).finally(() => {
            setPending(false);
          });
        }}
      >
        {examples && examples.length > 0 && (
          <div className="space-y-1">
            <p className="text-body">Source examples</p>
            <ul className="list-disc pl-5 text-body">
              {examples.map((value, index) => (
                <li key={index} className="break-all font-mono">
                  {value}
                </li>
              ))}
            </ul>
          </div>
        )}
        {examplesError != null && (
          <OperationError title="Couldn't load source examples" error={examplesError} />
        )}
        <div className="flex flex-col gap-2">
          <Label htmlFor="datetime-format">Date and time format</Label>
          <Input
            id="datetime-format"
            aria-describedby="datetime-format-help"
            value={format}
            onChange={(event) => {
              setFormat(event.target.value);
            }}
            placeholder="e.g., %Y-%m-%d %H:%M:%S"
          />
          <p id="datetime-format-help" className="text-label-secondary text-description">
            Match the order, punctuation, and spaces in your data. Use <code>.%f</code> for
            fractional seconds and <code>%z</code> for a UTC offset.
          </p>
        </div>
        <div className="space-y-1">
          <p className="text-body font-medium">Format examples</p>
          <ul className="space-y-1">
            {formatExamples.map(({ sample, format: code }) => (
              <li key={sample}>
                <button
                  type="button"
                  className="w-full rounded-sm border border-input-border px-2 py-1 text-left hover:bg-list-hover focus-visible:outline-2 focus-visible:outline-focus"
                  onClick={() => setFormat(code)}
                >
                  <span className="block text-body">{sample}</span>
                  <code className="text-description text-label-secondary">{code}</code>
                </button>
              </li>
            ))}
          </ul>
        </div>
        {error != null && <OperationError title="Couldn't convert date and time" error={error} />}
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={pending || !format.trim()}>
            {pending ? 'Converting…' : 'Convert'}
          </Button>
        </DialogFooter>
      </form>
    </DialogContent>
  );
}
