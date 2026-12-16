import { FoldVertical, Info, UnfoldVertical } from 'lucide-react';
import type { ReactNode } from 'react';

import HelpIcon from '@/components/help/HelpIcon';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';
import {
  AI_EXPLANATION_CHOICES,
  type AiExplanationChoice,
  parseAiExplanationChoice,
} from '../aiExplanations';

interface AiExplanationSettingProps {
  choice: AiExplanationChoice;
  onChoiceChange: (choice: AiExplanationChoice) => void;
  disabled?: boolean;
}

/**
 * The AI explanation choice (issues 430, 585), at the end of the Manual / AI
 * row: Preview and Run ask the model for a short explanation with the labels
 * another coder could have chosen differently, or with every label. It applies
 * to every provider, with Thinking on or off, since the explanation is part of
 * the model's answer.
 */
export function AiExplanationSetting({
  choice,
  onChoiceChange,
  disabled,
}: AiExplanationSettingProps) {
  return (
    <div className="ml-auto flex items-center gap-2">
      <Label htmlFor="annotation-ai-explanation" className="text-body font-medium">
        AI explanation
      </Label>
      <Select
        value={choice}
        disabled={disabled}
        onValueChange={(value) => {
          onChoiceChange(parseAiExplanationChoice(value));
        }}
      >
        <SelectTrigger id="annotation-ai-explanation" aria-label="AI explanation" className="w-36">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {AI_EXPLANATION_CHOICES.map((option) => (
            <SelectItem key={option.value} value={option.value}>
              {option.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <HelpIcon
        targetKey="analysis.annotation.ai-explanation"
        label="AI explanation"
        tooltip="The model says in a few words why it chose a label: for unclear cases only, or for every text. An explanation is the model's own account and can be wrong."
      />
    </div>
  );
}

interface ExplanationsToggleProps {
  shown: boolean;
  onShownChange: (shown: boolean) => void;
}

/** The button in the text column's header that shows every explanation under its text. */
export function ExplanationsToggle({ shown, onShownChange }: ExplanationsToggleProps) {
  const label = shown ? 'Hide AI explanations' : 'Show AI explanations';
  const Icon = shown ? FoldVertical : UnfoldVertical;
  return (
    <TooltipProvider delayDuration={120} skipDelayDuration={0}>
      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            type="button"
            variant={shown ? 'default' : 'outline'}
            size="sm"
            className="size-7 p-0"
            aria-label={label}
            aria-pressed={shown}
            onClick={() => {
              onShownChange(!shown);
            }}
          >
            <Icon aria-hidden="true" className="size-3.5" />
          </Button>
        </TooltipTrigger>
        <TooltipContent>{label}</TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}

interface TextWithExplanationProps {
  children: ReactNode;
  /** The row's explanation; null when it has none. */
  explanation: string | null;
  /** Whether every explanation is shown under its text. */
  shown: boolean;
  /** The Data Block's colour, for the bar beside a shown explanation. */
  color: string;
}

/**
 * A text cell's content with the row's AI explanation: an info icon after
 * the text that shows it on hover or focus, or, with the explanations shown,
 * the explanation under the text.
 */
export function TextWithExplanation({
  children,
  explanation,
  shown,
  color,
}: TextWithExplanationProps) {
  if (!explanation) return <>{children}</>;
  if (shown) {
    return (
      <>
        {children}
        <span
          data-testid="ai-explanation"
          className="mt-1 block border-l-2 pl-2 text-label-secondary text-description"
          style={{ borderColor: color }}
        >
          <span className="sr-only">AI explanation: </span>
          {explanation}
        </span>
      </>
    );
  }
  return (
    <>
      {children}
      {/* A no-break space, kept with the icon, so the icon never starts a line of its own. */}
      <span className="whitespace-nowrap">
        {'\u00A0'}
        <TooltipProvider delayDuration={120} skipDelayDuration={0}>
          <Tooltip>
            <TooltipTrigger asChild>
              <button
                type="button"
                aria-label={`AI explanation: ${explanation}`}
                className="inline-flex size-4 items-center justify-center rounded-full align-text-bottom text-description hover:text-foreground focus-visible:outline focus-visible:outline-1 focus-visible:outline-focus"
              >
                <Info aria-hidden="true" className="size-3.5" />
              </button>
            </TooltipTrigger>
            <TooltipContent>{explanation}</TooltipContent>
          </Tooltip>
        </TooltipProvider>
      </span>
    </>
  );
}
