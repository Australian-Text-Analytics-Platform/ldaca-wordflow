import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { TooltipProvider } from '@/components/ui/tooltip';
import { FilterableSeriesLegend } from '../FilterableSeriesLegend';

const items = [
  { key: 'group:0', color: '#2563eb', text: 'Labor (12)', label: 'Labor', hidden: false },
  { key: 'group:1', color: '#dc2626', text: 'Greens (3)', label: 'Greens', hidden: true },
];

describe('FilterableSeriesLegend (issue 557)', () => {
  it('opens a colour picker from the marker, and shows or hides from the name', async () => {
    const user = userEvent.setup();
    const onToggle = vi.fn();
    const onColorChange = vi.fn();
    render(
      <FilterableSeriesLegend items={items} onToggle={onToggle} onColorChange={onColorChange} />,
      { wrapper: TooltipProvider },
    );
    const legend = screen.getByRole('group', { name: 'Chart series' });

    await user.click(within(legend).getByRole('button', { name: 'Greens (3)' }));
    expect(onToggle).toHaveBeenCalledWith('group:1');

    await user.click(within(legend).getByRole('button', { name: 'Change colour for Labor' }));
    await user.click(await screen.findByRole('button', { name: 'Use #16a34a for Labor' }));
    expect(onColorChange).toHaveBeenCalledWith('group:0', '#16a34a');
    expect(onToggle).toHaveBeenCalledTimes(1);
  });

  it('has no colour picker without onColorChange', () => {
    render(<FilterableSeriesLegend items={items} onToggle={vi.fn()} />);
    expect(screen.queryByRole('button', { name: /Change colour/ })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Labor (12)' })).toBeInTheDocument();
  });
});
