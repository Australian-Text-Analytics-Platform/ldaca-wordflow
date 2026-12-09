import { render, screen, waitFor } from '@testing-library/react';
import { TooltipProvider } from '@/components/ui/tooltip';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  saveDataPortalCredential: vi.fn(),
  clearDataPortalCredential: vi.fn(),
  configured: false,
}));

vi.mock('../useProviderCredentials', () => ({
  useProviderCredentials: () => ({
    storage: 'browser',
    dataPortal: {
      userConfigured: mocks.configured,
      deploymentConfigured: false,
    },
    saveDataPortalCredential: mocks.saveDataPortalCredential,
    clearDataPortalCredential: mocks.clearDataPortalCredential,
  }),
}));

import { useSettingsDialogStore } from '@/stores/settingsDialogStore';
import { DataPortalCredentialPanel } from '../components/DataPortalCredentialPanel';

// An open LDaCA loader re-checks access when this revision moves (issue 249).
const portalTokenRevision = () => useSettingsDialogStore.getState().portalTokenRevision;

describe('DataPortalCredentialPanel', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.configured = false;
    mocks.saveDataPortalCredential.mockResolvedValue(undefined);
    mocks.clearDataPortalCredential.mockResolvedValue(undefined);
  });

  it('owns Data Portal credential writes without rendering LLM provider setup', async () => {
    const user = userEvent.setup();
    const before = portalTokenRevision();
    render(<DataPortalCredentialPanel />, { wrapper: TooltipProvider });

    expect(screen.queryByRole('button', { name: 'Add provider' })).not.toBeInTheDocument();
    await user.type(screen.getByLabelText('LDaCA access token'), 'portal-token');
    await user.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() =>
      expect(mocks.saveDataPortalCredential).toHaveBeenCalledWith('portal-token'),
    );
    expect(screen.getByLabelText('LDaCA access token')).toHaveValue('');
    expect(portalTokenRevision()).toBe(before + 1);
  });

  it('clears an explicitly configured Data Portal token', async () => {
    mocks.configured = true;
    const user = userEvent.setup();
    const before = portalTokenRevision();
    render(<DataPortalCredentialPanel />, { wrapper: TooltipProvider });

    await user.click(screen.getByRole('button', { name: 'Clear' }));

    await waitFor(() => expect(mocks.clearDataPortalCredential).toHaveBeenCalledOnce());
    await waitFor(() => expect(portalTokenRevision()).toBe(before + 1));
  });
});
