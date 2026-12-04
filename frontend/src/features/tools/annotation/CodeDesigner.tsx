import type { components } from '@/api/generated/native';
import HelpIcon from '@/components/help/HelpIcon';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { ProviderSelector } from '@/features/ai/ProviderSelector';
import { aiCapabilities, aiConnections } from '@/features/ai/api';
import { OperationError } from '@/features/project/OperationError';
import { useHostServices } from '@/features/settings/HostSettings';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { designCodebook, type AnnotationSetup, type DesignedCode } from './api';
import { ThinkingControls } from './ThinkingControls';

const DEFAULT_PROMPT =
  'Draft a categorical research Codebook from the brief and sample. Define distinct, observable classes that answer the research question. Describe what evidence qualifies for each class and when to use the catch-all. Use concise, reusable codes and ground the classes in the sample.';

export interface CodeDesignerSettings {
  brief: string;
  maxClasses: number;
  sampleSize: number;
  seed: number;
  prompt: string;
  provider?: string;
  model?: string;
  thinking: components['schemas']['Thinking'] | null;
}

export const codeDesignerDefaults: CodeDesignerSettings = {
  brief: '',
  maxClasses: 3,
  sampleSize: 100,
  seed: 0,
  prompt: DEFAULT_PROMPT,
  thinking: null,
};

export interface CodeDesignerOptions {
  tab: string;
  setup: Pick<AnnotationSetup, 'source' | 'document'>;
  preferredProvider: string;
  preferredModel: string;
  settings: CodeDesignerSettings;
  onChange: (patch: Partial<CodeDesignerSettings>) => void;
}

export function CodeDesigner({
  base,
  options,
  disabled,
  hasRows,
  onStage,
}: {
  base: string;
  options: CodeDesignerOptions;
  disabled: boolean;
  hasRows: boolean;
  onStage: (codes: DesignedCode[]) => Promise<void>;
}) {
  const { tab, setup, preferredProvider, preferredModel, settings, onChange } = options;
  const host = useHostServices();
  const client = useQueryClient();
  const hostBase = host?.base ?? base;
  const hostClient = host?.client ?? client;
  const [open, setOpen] = useState(false);
  const [progress, setProgress] = useState<{ stage: string; started: number } | null>(null);
  const [seconds, setSeconds] = useState(0);
  const [codes, setCodes] = useState<DesignedCode[] | null>(null);
  const [confirm, setConfirm] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [notice, setNotice] = useState('');
  const active = useRef<AbortController | null>(null);
  const connections = useQuery(
    {
      queryKey: ['host', hostBase, 'ai-providers'],
      queryFn: ({ signal }) => aiConnections(hostBase, signal),
      enabled: open,
    },
    hostClient,
  );
  const current = connections.data?.find((connection) => connection.id === preferredProvider);
  const provider = settings.provider ?? current?.id ?? '';
  const model = settings.model ?? (provider === current?.id ? preferredModel : '');
  const chosen = connections.data?.find((connection) => connection.id === provider);
  const capabilities = useQuery(
    {
      queryKey: ['host', hostBase, 'ai-capabilities', provider, model],
      queryFn: ({ signal }) => aiCapabilities(hostBase, provider, model, signal),
      enabled: open && Boolean(chosen && model.trim()),
    },
    hostClient,
  );
  const started = progress?.started;
  useEffect(() => {
    if (started === undefined) return;
    const timer = window.setInterval(() => {
      setSeconds(Math.floor((Date.now() - started) / 1000));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [started]);
  useEffect(() => () => active.current?.abort(), []);

  // Keep these ranges and the majority rule in step with the native brief limit.
  const brief = settings.brief.replace(/^\p{White_Space}+|\p{White_Space}+$/gu, '');
  const characters = Array.from(brief);
  const script = characters.filter((c) =>
    /[\u{3000}-\u{30ff}\u{31f0}-\u{31ff}\u{3400}-\u{9fff}\u{f900}-\u{faff}\u{ff01}-\u{ff9f}\u{20000}-\u{323af}]/u.test(
      c,
    ),
  ).length;
  const visible = characters.filter((c) => !/\p{White_Space}/u.test(c)).length;
  const eastAsian = script > 0 && script * 2 >= visible;
  const count = eastAsian ? characters.length : brief ? brief.split(/\p{White_Space}+/u).length : 0;
  const limit = eastAsian ? 500 : 250;
  const inRange = (value: number, min: number, max: number) =>
    Number.isInteger(value) && value >= min && value <= max;
  const ready = Boolean(
    setup.source.name &&
    setup.document &&
    chosen &&
    !chosen.credential_error &&
    model.trim() &&
    count > 0 &&
    count <= limit &&
    settings.prompt.trim() &&
    inRange(settings.maxClasses, 2, 10) &&
    inRange(settings.sampleSize, 20, 300) &&
    inRange(settings.seed, 0, 4294967295),
  );
  async function generate() {
    if (active.current || !ready || disabled) return;
    const controller = new AbortController();
    const started = Date.now();
    active.current = controller;
    setError(null);
    setNotice('');
    setCodes(null);
    setSeconds(0);
    setProgress({ stage: 'Sampling documents', started });
    try {
      const result = await designCodebook(
        base,
        tab,
        {
          ...setup,
          brief,
          max_classes: settings.maxClasses,
          sample_size: settings.sampleSize,
          seed: settings.seed,
          prompt: settings.prompt,
          inference: {
            provider,
            model,
            ...(settings.thinking ? { thinking: settings.thinking } : {}),
          },
        },
        controller.signal,
        (stage) => setProgress({ stage, started }),
      );
      controller.signal.throwIfAborted();
      setCodes(result);
    } catch (error) {
      if (!controller.signal.aborted) setError(error);
    } finally {
      if (active.current === controller) {
        active.current = null;
        setProgress(null);
      }
    }
  }
  function stop() {
    active.current?.abort();
    setNotice('Code design stopped.');
  }
  async function stage() {
    if (!codes || disabled) return;
    setError(null);
    try {
      await onStage(codes);
      setCodes(null);
      setNotice('Draft added to the editor. Review the codes before saving.');
      setOpen(false);
    } catch (error) {
      setError(error);
    }
  }

  return (
    <section aria-label="AI Code Designer" className="flex min-h-0 flex-col gap-2">
      <div className="flex shrink-0 flex-wrap items-center gap-2">
        <Button
          variant="outline"
          aria-expanded={open}
          disabled={Boolean(progress)}
          onClick={() => setOpen(!open)}
        >
          AI Code Designer
        </Button>
        <HelpIcon
          targetKey="analysis.annotation.code-designer"
          label="About the AI Code Designer"
        />
      </div>
      {notice && (
        <p role="status" className="text-description">
          {notice}
        </p>
      )}
      {open && (
        <div className="max-h-[45vh] space-y-3 overflow-auto rounded-md border border-surface-border p-3">
          <fieldset disabled={disabled || Boolean(progress)} className="space-y-3">
            <label className="block space-y-1">
              Research brief
              <Textarea
                value={settings.brief}
                maxLength={4000}
                placeholder="Describe your research question or what the codes should capture."
                onChange={(event) => onChange({ brief: event.target.value })}
              />
            </label>
            <p className={count > limit ? 'text-error' : 'text-description'}>
              {count} / {limit} {eastAsian ? 'characters' : 'words'}
            </p>
            <label className="block max-w-44 space-y-1">
              Maximum classes
              <Input
                type="number"
                min={2}
                max={10}
                value={Number.isNaN(settings.maxClasses) ? '' : settings.maxClasses}
                onChange={(event) => onChange({ maxClasses: event.target.valueAsNumber })}
              />
            </label>
            <p className="text-description">The draft includes one additional catch-all code.</p>
            <ProviderSelector
              base={base}
              provider={provider}
              model={model}
              disabled={disabled || Boolean(progress)}
              onChange={(provider, model) => onChange({ provider, model, thinking: null })}
            />
            <details className="space-y-2">
              <summary className="cursor-pointer">Advanced</summary>
              <div className="flex flex-wrap gap-3">
                <label className="space-y-1">
                  Sample texts
                  <Input
                    type="number"
                    min={20}
                    max={300}
                    value={Number.isNaN(settings.sampleSize) ? '' : settings.sampleSize}
                    onChange={(event) => onChange({ sampleSize: event.target.valueAsNumber })}
                  />
                </label>
                <label className="space-y-1">
                  Sample seed
                  <Input
                    type="number"
                    min={0}
                    max={4294967295}
                    value={Number.isNaN(settings.seed) ? '' : settings.seed}
                    onChange={(event) => onChange({ seed: event.target.valueAsNumber })}
                  />
                </label>
                <ThinkingControls
                  capabilities={capabilities.data}
                  legacy={false}
                  value={settings.thinking}
                  onChange={(thinking) => onChange({ thinking })}
                />
              </div>
              <label className="block space-y-1">
                Designer prompt
                <Textarea
                  value={settings.prompt}
                  maxLength={4000}
                  onChange={(event) => onChange({ prompt: event.target.value })}
                />
              </label>
              <Button variant="ghost" onClick={() => onChange({ prompt: DEFAULT_PROMPT })}>
                Restore default prompt
              </Button>
            </details>
            <p className="text-description">
              Your brief and excerpts from the selected text column are sent to the selected model.
              Each excerpt fits a budget of 150 words or about 300 Chinese or Japanese characters.
              Code names and definitions use the language of the brief. Review the draft before
              saving.
            </p>
            {(!setup.source.name || !setup.document) && (
              <p className="text-description">
                Choose a source Data Block and text column in Annotation setup.
              </p>
            )}
            <Button
              disabled={!ready || disabled || Boolean(progress)}
              onClick={() => void generate()}
            >
              Design Codebook
            </Button>
          </fieldset>
          {progress && (
            <div className="flex flex-wrap items-center gap-2">
              <p role="status">
                {progress.stage} · {seconds}s
                {seconds >= 30 ? ' · This is taking longer than usual.' : ''}
              </p>
              <Button variant="outline" onClick={stop}>
                Stop
              </Button>
            </div>
          )}
          {error != null && (
            <OperationError title="Could not design or stage the Codebook" error={error} />
          )}
          {codes && !progress && (
            <>
              <ul className="space-y-1" aria-label="Generated codes">
                {codes.map(({ code, description, catch_all }) => (
                  <li key={code}>
                    <strong>{code}</strong>
                    {catch_all ? ' (catch-all)' : ''} · {description}
                  </li>
                ))}
              </ul>
              <Button
                variant="outline"
                disabled={disabled}
                onClick={() => (hasRows ? setConfirm(true) : void stage())}
              >
                Use draft
              </Button>
            </>
          )}
        </div>
      )}
      <AlertDialog open={confirm} onOpenChange={setConfirm}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Replace the current codes?</AlertDialogTitle>
            <AlertDialogDescription>
              This replaces the editable codes in your draft and removes extra code rows. You can
              review the changes before saving.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep current codes</AlertDialogCancel>
            <AlertDialogAction onClick={() => void stage()}>Replace codes</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
}
