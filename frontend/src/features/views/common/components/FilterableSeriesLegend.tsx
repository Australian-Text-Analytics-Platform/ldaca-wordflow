import { VIZ_PALETTE } from '../vizPalette';
import { ColorPickerPopover } from './NodeColorPicker';

export interface FilterableSeriesLegendItem {
  key: string;
  color: string;
  text: string;
  label: string;
  hidden: boolean;
  marker?: 'line' | 'bar' | 'area';
}

interface Props {
  items: readonly FilterableSeriesLegendItem[];
  onToggle?: (key: string) => void;
  /** Lets each entry's marker open a colour picker (issue 557). */
  onColorChange?: (key: string, color: string) => void;
  ariaLabel?: string;
  className?: string;
  pressedWhenHidden?: boolean;
}

function Marker({ item }: { item: FilterableSeriesLegendItem }) {
  return item.marker === 'bar' ? (
    <span
      className="inline-block h-3 w-3 rounded-sm"
      style={{ backgroundColor: item.color }}
      aria-hidden="true"
    />
  ) : (
    <span
      className="inline-block h-0.5 w-5"
      style={{ backgroundColor: item.color }}
      aria-hidden="true"
    />
  );
}

/**
 * Application-owned series visibility used by charts and derived outputs.
 * With `onColorChange`, a click on an entry's marker changes its colour and a
 * click on its name shows or hides it, as in Topic Modelling's legend.
 */
export function FilterableSeriesLegend({
  items,
  onToggle,
  onColorChange,
  ariaLabel = 'Chart series',
  className = 'flex flex-wrap items-center gap-3',
  pressedWhenHidden = false,
}: Props) {
  const toggleProps = (item: FilterableSeriesLegendItem) => ({
    type: 'button' as const,
    disabled: !onToggle,
    'aria-pressed': pressedWhenHidden ? item.hidden : !item.hidden,
    title: item.hidden ? `Show ${item.label}` : `Hide ${item.label}`,
    onClick: () => {
      onToggle?.(item.key);
    },
  });
  return (
    <div role="group" aria-label={ariaLabel} className={className}>
      {items.map((item) =>
        onColorChange ? (
          <span
            key={item.key}
            className={`flex items-center gap-1 ${item.hidden ? 'opacity-50' : ''}`}
          >
            <ColorPickerPopover
              name={item.label}
              color={item.color}
              presets={VIZ_PALETTE}
              onChange={(color) => {
                onColorChange(item.key, color);
              }}
            >
              <button
                type="button"
                aria-label={`Change colour for ${item.label}`}
                title="Change colour"
                className="inline-flex h-5 min-w-5 items-center justify-center rounded-sm px-0.5 hover:bg-hover focus-visible:ring-1 focus-visible:ring-focus focus-visible:outline-hidden"
              >
                <Marker item={item} />
              </button>
            </ColorPickerPopover>
            <button
              {...toggleProps(item)}
              className={`rounded-sm px-1 py-0.5 hover:bg-panel/60 ${item.hidden ? 'line-through' : ''}`}
            >
              {item.text}
            </button>
          </span>
        ) : (
          <button
            key={item.key}
            {...toggleProps(item)}
            className={`flex items-center gap-2 rounded-sm px-1 py-0.5 transition-opacity hover:bg-panel/60 ${
              item.hidden ? 'opacity-50 line-through' : ''
            }`}
          >
            <Marker item={item} />
            <span>{item.text}</span>
          </button>
        ),
      )}
    </div>
  );
}
