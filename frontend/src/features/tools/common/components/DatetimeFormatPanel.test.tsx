import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vite-plus/test';
import { DatetimeFormatPanel } from './DatetimeFormatPanel';

it('fills the spaced offset format and preserves a manual retry', async () => {
  const user = userEvent.setup();
  const props = {
    open: true,
    columnName: 'created_at',
    onClose: vi.fn(),
    onConfirm: vi.fn().mockResolvedValue(undefined),
    examples: ['2020-10-16 15:20:22.000 +0530'],
  };
  const view = render(<DatetimeFormatPanel {...props} />);
  const input = screen.getByRole('textbox', { name: 'Date and time format' });
  expect(screen.getByText(props.examples[0]!)).toBeVisible();
  await user.click(screen.getByRole('button', { name: /2020-10-17 15:20:22\.000 \+0000/ }));
  expect(input).toHaveValue('%Y-%m-%d %H:%M:%S.%f %z');
  await user.click(screen.getByRole('button', { name: 'Convert' }));
  expect(props.onConfirm).toHaveBeenCalledWith('%Y-%m-%d %H:%M:%S.%f %z');
  view.rerender(
    <DatetimeFormatPanel {...props} error={new Error('1 values could not be converted')} />,
  );
  expect(input).toHaveValue('%Y-%m-%d %H:%M:%S.%f %z');
  expect(screen.getByRole('alert')).toHaveTextContent('1 values could not be converted');
});
