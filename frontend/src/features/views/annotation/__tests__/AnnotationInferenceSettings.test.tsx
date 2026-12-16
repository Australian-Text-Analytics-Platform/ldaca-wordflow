import { render as renderUi, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { type ReactElement, useState } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { TooltipProvider } from '@/components/ui/tooltip';
import type { AnnotationProviderType } from '../aiProviders';
import { AnnotationInferenceSettings } from '../components/AnnotationInferenceSettings';

// Stateful host so the reasoning switch + effort select actually update as the
// user interacts, exercising the "effort appears only when reasoning is on" flow
// and letting us assert the commit callbacks fire with the right values.
function Harness({
  provider = 'openai',
  initialTemperature = 0,
  initialMaxRetriesPerBatch = 2,
  initialBatchSize = 20,
  initialProcessingMode = 'reprocess_all',
  initialReasoning = false,
  initialEffort = 'medium',
  disabled = false,
  onTemperatureCommit = vi.fn(),
  onMaxRetriesPerBatchCommit = vi.fn(),
  onBatchSizeCommit = vi.fn(),
  onProcessingModeChange = vi.fn(),
  onMaxConcurrencyCommit = vi.fn(),
  onNotesChange = vi.fn(),
}: {
  provider?: AnnotationProviderType | null;
  initialTemperature?: number;
  initialMaxRetriesPerBatch?: number;
  initialBatchSize?: number;
  initialProcessingMode?: 'reprocess_all' | 'fill_missing';
  initialReasoning?: boolean;
  initialEffort?: string;
  disabled?: boolean;
  onTemperatureCommit?: (value: number) => void;
  onMaxRetriesPerBatchCommit?: (value: number) => void;
  onBatchSizeCommit?: (value: number) => void;
  onProcessingModeChange?: (value: 'reprocess_all' | 'fill_missing') => void;
  onMaxConcurrencyCommit?: (value: number) => void;
  onNotesChange?: (value: boolean) => void;
}) {
  const [temperature, setTemperature] = useState(initialTemperature);
  const [maxRetriesPerBatch, setMaxRetriesPerBatch] = useState(initialMaxRetriesPerBatch);
  const [batchSize, setBatchSize] = useState(initialBatchSize);
  const [processingMode, setProcessingMode] = useState(initialProcessingMode);
  const defaultMaxConcurrency = provider === 'custom' ? 2 : 10;
  const [maxConcurrency, setMaxConcurrency] = useState(defaultMaxConcurrency);
  const [reasoningEnabled, setReasoningEnabled] = useState(initialReasoning);
  const [reasoningEffort, setReasoningEffort] = useState(initialEffort);
  const [notes, setNotes] = useState(false);
  return (
    <AnnotationInferenceSettings
      provider={provider}
      temperature={temperature}
      onTemperatureCommit={(value) => {
        setTemperature(value);
        onTemperatureCommit(value);
      }}
      maxRetriesPerBatch={maxRetriesPerBatch}
      onMaxRetriesPerBatchCommit={(value) => {
        setMaxRetriesPerBatch(value);
        onMaxRetriesPerBatchCommit(value);
      }}
      batchSize={batchSize}
      onBatchSizeCommit={(value) => {
        setBatchSize(value);
        onBatchSizeCommit(value);
      }}
      processingMode={processingMode}
      onProcessingModeChange={(value) => {
        setProcessingMode(value);
        onProcessingModeChange(value);
      }}
      maxConcurrency={maxConcurrency}
      defaultMaxConcurrency={defaultMaxConcurrency}
      onMaxConcurrencyCommit={(value) => {
        setMaxConcurrency(value);
        onMaxConcurrencyCommit(value);
      }}
      reasoningEnabled={reasoningEnabled}
      onReasoningEnabledChange={setReasoningEnabled}
      reasoningEffort={reasoningEffort}
      onReasoningEffortChange={setReasoningEffort}
      notes={notes}
      onNotesChange={(value) => {
        setNotes(value);
        onNotesChange(value);
      }}
      disabled={disabled}
    />
  );
}

// The Thinking help icon needs a tooltip provider, as in the app.
const render = (ui: ReactElement) => renderUi(<TooltipProvider>{ui}</TooltipProvider>);

beforeEach(() => {
  vi.clearAllMocks();
  // Radix Select relies on pointer-capture + scrollIntoView, which jsdom lacks.
  window.HTMLElement.prototype.hasPointerCapture = vi.fn();
  window.HTMLElement.prototype.releasePointerCapture = vi.fn();
  window.HTMLElement.prototype.scrollIntoView = vi.fn();
});

describe('AnnotationInferenceSettings', () => {
  it('renders OpenAI sampling and reasoning controls', () => {
    render(<Harness initialTemperature={0.5} />);

    expect(screen.getByText('OpenAI parameters')).toBeInTheDocument();
    expect(screen.getByLabelText('Temperature')).toHaveValue(0.5);
    expect(screen.getByLabelText('Retries if a request fails')).toHaveValue(2);
    expect(screen.getByLabelText('Rows per request')).toHaveValue(20);
    expect(screen.getByRole('radio', { name: 'Annotate all rows again' })).toBeChecked();
    expect(
      screen.getByRole('radio', { name: 'Only rows without an annotation' }),
    ).not.toBeChecked();
    expect(screen.getByRole('switch', { name: 'Toggle thinking' })).not.toBeChecked();
    expect(screen.queryByLabelText('Thinking effort')).not.toBeInTheDocument();
  });

  it('renders native Anthropic thinking controls without temperature', () => {
    render(<Harness provider="anthropic" />);

    expect(screen.getByText('Anthropic parameters')).toBeInTheDocument();
    expect(screen.queryByLabelText('Temperature')).not.toBeInTheDocument();
    expect(screen.getByText(/think step by step before it answers/i)).toBeInTheDocument();
    expect(screen.getByText('Thinking')).toBeInTheDocument();
    expect(screen.getByRole('switch', { name: 'Toggle thinking' })).not.toBeChecked();
  });

  it('renders Google temperature and native thinking controls', () => {
    render(<Harness provider="google" initialTemperature={0.5} />);

    expect(screen.getByText('Google parameters')).toBeInTheDocument();
    expect(screen.getByLabelText('Temperature')).toHaveValue(0.5);
    expect(screen.getByText(/think step by step before it answers/i)).toBeInTheDocument();
    expect(screen.getByText('Thinking')).toBeInTheDocument();
    expect(screen.getByRole('switch', { name: 'Toggle thinking' })).not.toBeChecked();
  });

  it.each([
    ['openrouter', 'OpenRouter parameters'],
    ['custom', 'Custom endpoint parameters'],
  ] as const)('renders the distinct %s provider component', (provider, heading) => {
    render(<Harness provider={provider} />);

    expect(screen.getByText(heading)).toBeInTheDocument();
    expect(screen.getByLabelText('Temperature')).toBeInTheDocument();
    expect(screen.getByRole('switch', { name: 'Toggle thinking' })).toBeInTheDocument();
  });

  it('shows no native controls before a provider is selected', () => {
    render(<Harness provider={null} />);

    expect(screen.getByText('Provider parameters')).toBeInTheDocument();
    expect(screen.queryByLabelText('Temperature')).not.toBeInTheDocument();
    expect(screen.queryByRole('switch', { name: 'Toggle thinking' })).not.toBeInTheDocument();
    expect(screen.getByText('Run controls')).toBeInTheDocument();
  });

  it.each(['openai', 'anthropic', 'google', 'openrouter', 'custom'] as const)(
    "offers the Model's note for %s, off until switched on (issue 430)",
    async (provider) => {
      const user = userEvent.setup();
      const onNotesChange = vi.fn();
      render(<Harness provider={provider} onNotesChange={onNotesChange} />);

      const notesSwitch = screen.getByRole('switch', { name: "Model's note" });
      expect(notesSwitch).not.toBeChecked();
      await user.click(notesSwitch);

      expect(onNotesChange).toHaveBeenCalledWith(true);
      expect(notesSwitch).toBeChecked();
    },
  );

  it('shows the reasoning-effort select only after OpenAI reasoning is enabled', async () => {
    const user = userEvent.setup();
    render(<Harness />);

    expect(screen.queryByLabelText('Thinking effort')).not.toBeInTheDocument();

    await user.click(screen.getByRole('switch', { name: 'Toggle thinking' }));

    const effort = screen.getByLabelText('Thinking effort');
    expect(effort).toBeInTheDocument();
    expect(effort).toHaveTextContent('medium');
  });

  it('commits the temperature clamped to [0, 2] on blur', async () => {
    const user = userEvent.setup();
    const onTemperatureCommit = vi.fn();
    render(<Harness onTemperatureCommit={onTemperatureCommit} />);

    const input = screen.getByLabelText('Temperature');
    await user.clear(input);
    await user.type(input, '9');
    await user.tab();

    // The persisted request schema accepts up to 2 even though model support varies.
    expect(onTemperatureCommit).toHaveBeenLastCalledWith(2);
  });

  it('commits an integer retry count clamped to [0, 10] on blur', async () => {
    const user = userEvent.setup();
    const onMaxRetriesPerBatchCommit = vi.fn();
    render(<Harness onMaxRetriesPerBatchCommit={onMaxRetriesPerBatchCommit} />);

    const input = screen.getByLabelText('Retries if a request fails');
    await user.clear(input);
    await user.type(input, '12.8');
    await user.tab();

    expect(onMaxRetriesPerBatchCommit).toHaveBeenLastCalledWith(10);
  });

  it('commits an integer batch size clamped to [1, 100] on blur', async () => {
    const user = userEvent.setup();
    const onBatchSizeCommit = vi.fn();
    render(<Harness onBatchSizeCommit={onBatchSizeCommit} />);

    const input = screen.getByLabelText('Rows per request');
    await user.clear(input);
    await user.type(input, '150.8');
    await user.tab();

    expect(onBatchSizeCommit).toHaveBeenLastCalledWith(100);
  });

  it('lets the user pick a different thinking effort', async () => {
    const user = userEvent.setup();
    render(<Harness provider="anthropic" initialReasoning />);

    await user.click(screen.getByLabelText('Thinking effort'));
    await user.click(await screen.findByRole('option', { name: 'high' }));

    expect(screen.getByLabelText('Thinking effort')).toHaveTextContent('high');
  });

  it('lets the user resume by filling only missing annotations', async () => {
    const user = userEvent.setup();
    const onProcessingModeChange = vi.fn();
    render(<Harness onProcessingModeChange={onProcessingModeChange} />);

    await user.click(screen.getByRole('radio', { name: 'Only rows without an annotation' }));

    expect(onProcessingModeChange).toHaveBeenCalledWith('fill_missing');
    expect(screen.getByRole('radio', { name: 'Only rows without an annotation' })).toBeChecked();
  });

  it.each([
    ['custom', '2'],
    ['openai', '10'],
  ] as const)(
    'starts Requests at once at the %s default and clamps what is typed',
    async (provider, expected) => {
      const user = userEvent.setup();
      const onMaxConcurrencyCommit = vi.fn();
      render(<Harness provider={provider} onMaxConcurrencyCommit={onMaxConcurrencyCommit} />);

      const field = screen.getByLabelText('Requests at once');
      expect(field).toHaveValue(Number(expected));
      await user.clear(field);
      await user.type(field, '99');
      await user.tab();

      expect(onMaxConcurrencyCommit).toHaveBeenCalledWith(32);
    },
  );

  it('renders every control read-only when the Advanced section is locked', () => {
    render(<Harness initialTemperature={0.5} initialReasoning disabled />);

    expect(screen.getByLabelText('Temperature')).toBeDisabled();
    expect(screen.getByLabelText('Retries if a request fails')).toBeDisabled();
    expect(screen.getByLabelText('Rows per request')).toBeDisabled();
    expect(screen.getByRole('radio', { name: 'Annotate all rows again' })).toBeDisabled();
    expect(screen.getByRole('radio', { name: 'Only rows without an annotation' })).toBeDisabled();
    expect(screen.getByRole('switch', { name: 'Toggle thinking' })).toBeDisabled();
    expect(screen.getByLabelText('Thinking effort')).toBeDisabled();
  });
});
