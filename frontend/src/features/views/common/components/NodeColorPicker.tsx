import { type ReactElement, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { Input } from '@/components/ui/input';
import {
  Popover,
  PopoverContent,
  PopoverHeader,
  PopoverTitle,
  PopoverTrigger,
} from '@/components/ui/popover';
import { normalizeNodeColor } from '@/lib/nodeColor';
import { cn } from '@/lib/utils';

const requireNodeColor = (value: string): string => {
  const normalized = normalizeNodeColor(value);
  if (!normalized) throw new Error(`Expected a #rrggbb node color, received "${value}"`);
  return normalized;
};

interface ColorPickerPopoverProps {
  /** What is being coloured, for the swatches' and fields' accessible names. */
  name: string;
  color: string;
  presets: readonly string[];
  onChange: (color: string) => void;
  /** The button that opens the picker. */
  children: ReactElement;
}

/**
 * The colour popover on its own: preset swatches first, then the native
 * colour input and hex field once the user expands Custom.
 * Used by: NodeColorPicker (a Data Block's colour) and Topic Modelling's
 * Colour by legend (a value's colour), so both offer the same palette.
 */
export function ColorPickerPopover({
  name,
  color,
  presets,
  onChange,
  children,
}: ColorPickerPopoverProps) {
  const normalizedColor = requireNodeColor(color);
  const [open, setOpen] = useState(false);
  const [customOpen, setCustomOpen] = useState(false);
  const [customText, setCustomText] = useState(normalizedColor);

  const applyCustomText = () => {
    const normalizedCustomColor = normalizeNodeColor(customText);
    if (!normalizedCustomColor) {
      setCustomText(normalizedColor);
      return;
    }
    onChange(normalizedCustomColor);
  };

  return (
    <Popover
      open={open}
      onOpenChange={(nextOpen) => {
        setOpen(nextOpen);
        if (nextOpen) {
          setCustomText(normalizedColor);
        } else {
          setCustomOpen(false);
        }
      }}
    >
      <PopoverTrigger asChild>{children}</PopoverTrigger>
      <PopoverContent align="start" className="w-64 p-3">
        <PopoverHeader className="gap-0.5">
          <PopoverTitle>Colour</PopoverTitle>
        </PopoverHeader>
        <div className="mt-3 grid grid-cols-6 gap-1.5">
          {presets.map((preset) => {
            const presetColor = requireNodeColor(preset);
            const selected = presetColor === normalizedColor;
            return (
              <button
                key={presetColor}
                type="button"
                aria-label={`Use ${presetColor} for ${name}`}
                title={presetColor}
                className={cn(
                  'size-7 rounded-md border border-surface-border transition-shadow focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-focus',
                  selected && 'ring-2 ring-focus ring-offset-1 ring-offset-background',
                )}
                style={{ backgroundColor: presetColor }}
                onClick={() => {
                  setCustomText(presetColor);
                  onChange(presetColor);
                }}
              />
            );
          })}
        </div>
        <Collapsible open={customOpen} onOpenChange={setCustomOpen} className="mt-3">
          <CollapsibleTrigger asChild>
            <Button type="button" variant="ghost" size="sm" className="h-7 w-full justify-between">
              Custom
              <ChevronDown
                aria-hidden="true"
                className={cn('transition-transform', customOpen && 'rotate-180')}
              />
            </Button>
          </CollapsibleTrigger>
          <CollapsibleContent>
            <div className="mt-2 flex items-center gap-2">
              <input
                type="color"
                value={normalizedColor}
                aria-label={`Custom colour for ${name}`}
                className="h-8 w-10 rounded-md border border-input-border bg-editor p-1"
                onChange={(event) => {
                  setCustomText(event.target.value);
                  onChange(event.target.value);
                }}
              />
              <Input
                value={customText}
                aria-label={`Hex colour for ${name}`}
                className="h-8 font-mono text-label-secondary"
                onChange={(event) => {
                  setCustomText(event.target.value);
                }}
                onBlur={applyCustomText}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') {
                    applyCustomText();
                  }
                }}
              />
            </div>
          </CollapsibleContent>
        </Collapsible>
      </PopoverContent>
    </Popover>
  );
}

interface NodeColorPickerProps {
  nodeName: string;
  color: string;
  presets: readonly string[];
  onChange: (color: string) => void;
  disabled?: boolean;
}

/**
 * Field-style source-node colour picker for selected-node cards.
 * Used by: NodeInputsPanel when an analysis feature opts into per-node colour
 * controls, so users can tune chart/table colours alongside text-column and
 * tokenizer parameters.
 * Flow: open the shared colour popover from the current swatch.
 */
export function NodeColorPicker({
  nodeName,
  color,
  presets,
  onChange,
  disabled = false,
}: NodeColorPickerProps) {
  const normalizedColor = requireNodeColor(color);
  return (
    <div className="space-y-1">
      <span className="block text-label-secondary font-medium text-description">Colour</span>
      <ColorPickerPopover name={nodeName} color={color} presets={presets} onChange={onChange}>
        <Button
          type="button"
          variant="outline"
          disabled={disabled}
          className="size-9 rounded-md p-1"
          aria-label={`Change colour for ${nodeName}`}
        >
          <span
            aria-hidden="true"
            className="block size-full rounded-sm"
            style={{ backgroundColor: normalizedColor }}
          />
        </Button>
      </ColorPickerPopover>
    </div>
  );
}
