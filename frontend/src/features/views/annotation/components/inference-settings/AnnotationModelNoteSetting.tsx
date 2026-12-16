import HelpIcon from '@/components/help/HelpIcon';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';

interface AnnotationModelNoteSettingProps {
  notes: boolean;
  onNotesChange: (notes: boolean) => void;
  disabled?: boolean;
}

/**
 * The Model's note switch (issue 430): Preview and Run ask the model for a
 * short note with each label it was unsure of. It applies to every provider,
 * with Thinking on or off, since the note is part of the model's answer.
 */
export function AnnotationModelNoteSetting({
  notes,
  onNotesChange,
  disabled,
}: AnnotationModelNoteSettingProps) {
  return (
    <section aria-labelledby="annotation-model-note-setting">
      <div className="flex items-center justify-between gap-3">
        <div className="space-y-0.5">
          <div className="flex items-center gap-1">
            <Label id="annotation-model-note-setting" htmlFor="annotation-ai-notes">
              Model's note
            </Label>
            <HelpIcon
              targetKey="analysis.annotation.model-note"
              label="Model's note"
              tooltip="Notes show where the Codebook is unclear. A note is the model's own account and can be wrong."
            />
          </div>
          <p className="text-label-secondary text-description">
            The model adds a short note to the labels it found hard to choose; other rows stay
            empty. A few labels can differ from a Run without notes.
          </p>
        </div>
        <Switch
          id="annotation-ai-notes"
          checked={notes}
          disabled={disabled}
          aria-label="Model's note"
          onCheckedChange={onNotesChange}
        />
      </div>
    </section>
  );
}
