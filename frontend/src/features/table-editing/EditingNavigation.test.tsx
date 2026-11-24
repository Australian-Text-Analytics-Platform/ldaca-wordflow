import { use } from 'react';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vite-plus/test';
import { EditingNavigation } from './EditingNavigation';
import { Navigation, useEditingGuard } from './useEditingNavigation';

it('awaits the real editor guard, ignores concurrent navigation, and leaves cancelled actions unapplied', async () => {
  const user = userEvent.setup();
  const decision = Promise.withResolvers<boolean>();
  const guard = vi.fn(() => decision.promise);
  const applied = vi.fn();
  const finished = vi.fn();
  function Editor() {
    useEditingGuard('edited-table', guard);
    const navigation = use(Navigation);
    return (
      <>
        <button
          onClick={() => {
            void navigation.navigateAsync?.(applied).then(finished);
          }}
        >
          Back
        </button>
        <button onClick={() => navigation.navigate(applied)}>Other navigation</button>
      </>
    );
  }
  render(
    <EditingNavigation>
      <Editor />
    </EditingNavigation>,
  );
  await user.click(screen.getByRole('button', { name: 'Back' }));
  await user.click(screen.getByRole('button', { name: 'Other navigation' }));
  expect(guard).toHaveBeenCalledOnce();
  expect(applied).not.toHaveBeenCalled();
  expect(finished).not.toHaveBeenCalled();
  await act(async () => {
    decision.resolve(false);
    await decision.promise;
  });
  await waitFor(() => expect(finished).toHaveBeenCalledOnce());
  expect(applied).not.toHaveBeenCalled();
  guard.mockResolvedValueOnce(true);
  await user.click(screen.getByRole('button', { name: 'Back' }));
  await waitFor(() => expect(applied).toHaveBeenCalledOnce());
  expect(finished).toHaveBeenCalledTimes(2);
});
