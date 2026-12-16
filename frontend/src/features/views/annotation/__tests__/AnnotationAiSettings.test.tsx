import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';

import type { AnnotationProviderConfigurationView } from '@/features/provider-credentials/providerCredentialsStore';
import { ToolModeContext } from '@/features/views/common/toolMode/ToolModeContext';
import { AnnotationAiSettings } from '../components/AnnotationAiSettings';

vi.mock('../components/AddAnnotationProviderDialog', () => ({
  AddAnnotationProviderDialog: ({
    open,
    onCreated,
  }: {
    open: boolean;
    onCreated: (configuration: AnnotationProviderConfigurationView) => void;
  }) =>
    open ? (
      <div role="dialog">
        Add provider form
        <button
          type="button"
          onClick={() =>
            onCreated({
              id: 'keyless-provider',
              name: 'Key later',
              provider: 'openrouter',
              base_url: null,
              has_api_key: false,
              credentialRevision: 1,
            })
          }
        >
          Finish keyless provider
        </button>
      </div>
    ) : null,
}));

const configurations: AnnotationProviderConfigurationView[] = [
  {
    id: '74a93227-c081-4db9-af2e-ad357b62278d',
    name: 'OpenRouter personal',
    provider: 'openrouter',
    base_url: null,
    has_api_key: true,
    credentialRevision: 1,
  },
  {
    id: '8a342ceb-1ed6-433a-bc3f-75b6fd5dba38',
    name: 'OpenRouter org',
    provider: 'openrouter',
    base_url: null,
    has_api_key: true,
    credentialRevision: 1,
  },
];

const renderSettings = (onProviderChange = vi.fn(), advanced?: ReactNode, advancedMode = false) => {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ToolModeContext value={{ advanced: advancedMode, setAdvanced: vi.fn() }}>
        <AnnotationAiSettings
          configurations={configurations}
          selectedConfigurationId={configurations[0]!.id}
          onProviderChange={onProviderChange}
          onModelChange={vi.fn()}
          onModelCommit={vi.fn()}
          providerModels={{ [configurations[1]!.id]: 'model-2' }}
          model="model-1"
          advanced={advanced}
        >
          <div>Example Data Block</div>
        </AnnotationAiSettings>
      </ToolModeContext>
    </QueryClientProvider>,
  );
  return onProviderChange;
};

describe('AnnotationAiSettings', () => {
  it('shows the Provider box as a list to open, with an arrow like the Model box (issue 586)', () => {
    renderSettings();

    const provider = screen.getByRole('button', { name: 'Provider' });
    expect(within(provider).getByTestId('annotation-ai-provider-arrow')).toBeInTheDocument();
  });

  it('renders configured instances only and keeps Add Provider at the bottom', async () => {
    const user = userEvent.setup();
    renderSettings();

    await user.click(screen.getByRole('button', { name: 'Provider' }));
    const rows = screen.getAllByRole('button');
    expect(screen.getByText('OpenRouter org')).toBeInTheDocument();
    expect(rows.at(-1)).toHaveTextContent('Add provider');
    expect(screen.queryByText('OpenAI')).not.toBeInTheDocument();
    expect(screen.queryByText('Anthropic')).not.toBeInTheDocument();
  });

  it('selects each provider instance independently and opens Add Provider', async () => {
    const user = userEvent.setup();
    const onProviderChange = vi.fn();
    renderSettings(onProviderChange);
    await user.click(screen.getByRole('button', { name: 'Provider' }));
    await user.click(screen.getByRole('button', { name: /OpenRouter org/ }));
    expect(onProviderChange).toHaveBeenCalledWith(configurations[1], 'model-2');

    await user.click(screen.getByRole('button', { name: 'Provider' }));
    await user.click(screen.getByRole('button', { name: 'Add provider' }));
    expect(screen.getByRole('dialog')).toHaveTextContent('Add provider form');
  });

  it('keeps Provider and Model in view and hides the advanced settings in Basic (issue 205)', () => {
    renderSettings(vi.fn(), <div>Prompt and inference settings</div>);

    const provider = screen.getByRole('button', { name: 'Provider' });
    expect(within(provider).getByText('OpenRouter personal')).toHaveClass('font-medium');
    expect(screen.getByTestId('annotation-ai-provider-model-controls')).toHaveClass('grid-cols-2');
    expect(screen.queryByText('Example Data Block')).not.toBeInTheDocument();
    expect(screen.queryByText('Prompt and inference settings')).not.toBeInTheDocument();
  });

  it('lists the example, prompt and inference settings together in Advanced', () => {
    renderSettings(vi.fn(), <div>Prompt and inference settings</div>, true);

    const group = screen.getByRole('group', { name: 'Advanced settings' });
    expect(group).toHaveTextContent('Example Data Block');
    expect(group).toHaveTextContent('Prompt and inference settings');
    expect(screen.getByRole('button', { name: 'Provider' })).toBeInTheDocument();
  });

  it('retains an incomplete selected provider but disables using it', async () => {
    const user = userEvent.setup();
    const incomplete = { ...configurations[0]!, has_api_key: false };
    render(
      <QueryClientProvider client={new QueryClient()}>
        <AnnotationAiSettings
          configurations={[incomplete, configurations[1]!]}
          selectedConfigurationId={incomplete.id}
          onProviderChange={vi.fn()}
          onModelChange={vi.fn()}
          onModelCommit={vi.fn()}
          providerModels={{}}
          model=""
        />
      </QueryClientProvider>,
    );

    expect(screen.getAllByText('Needs API key')).not.toHaveLength(0);
    expect(screen.getByText(/Settings → Servers/)).toBeInTheDocument();
    expect(screen.getByLabelText('Model')).toBeDisabled();

    await user.click(screen.getByRole('button', { name: 'Provider' }));
    expect(screen.getByRole('button', { name: /OpenRouter personal/ })).toBeDisabled();
  });

  it('saves but does not auto-select a newly added keyless built-in', async () => {
    const user = userEvent.setup();
    const onProviderChange = vi.fn();
    renderSettings(onProviderChange);

    await user.click(screen.getByRole('button', { name: 'Provider' }));
    await user.click(screen.getByRole('button', { name: 'Add provider' }));
    await user.click(screen.getByRole('button', { name: 'Finish keyless provider' }));

    expect(onProviderChange).not.toHaveBeenCalled();
  });
});
