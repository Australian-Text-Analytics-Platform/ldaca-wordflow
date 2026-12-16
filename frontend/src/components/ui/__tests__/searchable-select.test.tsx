import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { SearchableSelect } from '../searchable-select';

const options = Array.from({ length: 40 }, (_, index) => ({ value: `column_${String(index)}` }));

describe('SearchableSelect', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('opens with the chosen option in the middle of the list', async () => {
    // jsdom has no layout: every row is 20px tall in a 200px list.
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(20);
    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(200);
    vi.spyOn(HTMLElement.prototype, 'offsetTop', 'get').mockImplementation(function offsetTop(
      this: HTMLElement,
    ) {
      // An option's id ends in its row number.
      return Number(this.id.split('-').at(-1)) * 20;
    });
    const user = userEvent.setup();
    render(
      <SearchableSelect
        ariaLabel="Column"
        options={options}
        value="column_30"
        onChange={vi.fn()}
      />,
    );

    await user.click(screen.getByRole('combobox', { name: 'Column' }));
    expect(screen.getByRole('option', { name: 'column_30' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    // Row 30 starts at 600px; 90px of the list shows above it.
    expect(screen.getByRole('listbox', { name: 'Column' }).scrollTop).toBe(510);
  });

  it('leaves the list at its top when nothing is chosen', async () => {
    const user = userEvent.setup();
    render(<SearchableSelect ariaLabel="Column" options={options} onChange={vi.fn()} />);

    await user.click(screen.getByRole('combobox', { name: 'Column' }));
    expect(screen.getByRole('listbox', { name: 'Column' }).scrollTop).toBe(0);
  });
});
