import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vite-plus/test';
import { useState } from 'react';
import {
  acceptPreferences,
  defaultPreferences,
  patchPreferences,
} from '@/features/preferences/preferences';
import { AdvancedParameters, useAdvancedParameters } from './AdvancedParameters';

function Form({
  configured = false,
  ready = true,
  error,
  identity = 'one',
  submit = () => {},
}: {
  configured?: boolean;
  ready?: boolean;
  error?: string;
  identity?: string;
  submit?: (value: string) => void;
}) {
  const advanced = useAdvancedParameters({ configured, ready, error, identity });
  const [value, setValue] = useState('unchanged');
  return (
    <>
      <AdvancedParameters {...advanced}>
        <input
          aria-label="Tuning"
          aria-invalid={Boolean(error)}
          value={value}
          onChange={(e) => setValue(e.target.value)}
        />
      </AdvancedParameters>
      <button onClick={() => submit(value)}>Run</button>
    </>
  );
}
it('starts collapsed and keeps draft values and submissions when collapsed again', async () => {
  const user = userEvent.setup(),
    submit = vi.fn();
  render(<Form submit={submit} />);
  const trigger = screen.getByRole('button', { name: 'Advanced' });
  expect(trigger).toHaveAttribute('aria-expanded', 'false');
  expect(screen.queryByRole('textbox', { name: 'Tuning' })).not.toBeInTheDocument();
  expect(screen.getByLabelText('Tuning').closest('[inert]')).not.toBeNull();
  trigger.focus();
  await user.keyboard('{Enter}');
  await user.clear(screen.getByRole('textbox', { name: 'Tuning' }));
  await user.type(screen.getByRole('textbox', { name: 'Tuning' }), 'custom');
  await user.click(trigger);
  await user.click(screen.getByRole('button', { name: 'Run' }));
  expect(submit).toHaveBeenCalledExactlyOnceWith('custom');
  await user.click(trigger);
  expect(screen.getByRole('textbox', { name: 'Tuning' })).toHaveValue('custom');
});
it('waits for restoration, expands configured values, and respects an explicit collapse', async () => {
  const user = userEvent.setup();
  const view = render(<Form configured ready={false} />);
  const trigger = screen.getByRole('button', { name: 'Advanced' });
  expect(trigger).toHaveAttribute('aria-expanded', 'false');
  view.rerender(<Form configured />);
  expect(trigger).toHaveAttribute('aria-expanded', 'true');
  await user.click(trigger);
  view.rerender(<Form configured />);
  expect(trigger).toHaveAttribute('aria-expanded', 'false');
  view.rerender(<Form configured identity="two" />);
  expect(trigger).toHaveAttribute('aria-expanded', 'true');
});
it('reveals an advanced validation error and focuses its invalid field', async () => {
  const view = render(<Form />);
  view.rerender(<Form error="Fix tuning before running." />);
  expect(screen.getByRole('alert')).toHaveTextContent('Fix tuning before running.');
  await waitFor(() => expect(screen.getByRole('textbox', { name: 'Tuning' })).toHaveFocus());
  view.rerender(<Form />);
  expect(screen.getByRole('button', { name: 'Advanced' })).toHaveAttribute('aria-expanded', 'true');
  fireEvent.click(screen.getByRole('button', { name: 'Advanced' }));
  expect(screen.queryByRole('textbox', { name: 'Tuning' })).not.toBeInTheDocument();
});

vi.mock('@/features/preferences/preferences', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/features/preferences/preferences')>()),
  patchPreferences: vi.fn().mockResolvedValue(undefined),
}));
it('uses guidance settings and acknowledges a version per tool', async () => {
  const user = userEvent.setup();
  const parameters = (tool: 'concordance' | 'trends', open = false) => (
    <AdvancedParameters reminderTool={tool} onOpenChange={vi.fn()} open={open}>
      More settings
    </AdvancedParameters>
  );
  const view = render(parameters('concordance'));
  await user.click(screen.getByRole('button', { name: 'Got it' }));
  expect(patchPreferences).toHaveBeenCalledWith({
    guidance: { acknowledge: { id: 'concordance.advanced', version: 1 } },
  });
  act(() =>
    acceptPreferences({
      ...defaultPreferences,
      guidance: { enabled: true, acknowledgments: { 'concordance.advanced': 1 } },
    }),
  );
  expect(screen.queryByRole('note')).not.toBeInTheDocument();
  view.rerender(parameters('trends'));
  expect(screen.getByRole('note')).toBeVisible();
  view.rerender(parameters('trends', true));
  expect(screen.queryByRole('note')).not.toBeInTheDocument();
  act(() =>
    acceptPreferences({ ...defaultPreferences, guidance: { enabled: false, acknowledgments: {} } }),
  );
  view.rerender(parameters('trends'));
  expect(screen.queryByRole('note')).not.toBeInTheDocument();
});
