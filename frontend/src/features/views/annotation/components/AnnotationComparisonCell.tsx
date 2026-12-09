import { TableCell } from '@/components/ui/table';
import {
  annotationValuesDiffer,
  isInvalidAnnotationLabel,
  NOT_A_CODE_EXPLANATION,
} from '../annotationLabelModel';

interface AnnotationComparisonCellProps {
  /** A comparison column; otherwise a metadata column, shown wrapped. */
  isComparison: boolean;
  /** Whether the person chose to see this comparison column's values. */
  revealed: boolean;
  /** The row's own code: the saved one in Manual, the prediction in Preview, the reference in Review. */
  referenceValue: unknown;
  /** This column's value in the row. */
  value: unknown;
  /** `value` as the table shows it. */
  displayText: string;
  classOptions: readonly string[];
  /** The tint for a revealed comparison that differs from the row's code. */
  differenceColor: string;
}

/**
 * One comparison or metadata cell, the same in the three Annotation tables.
 * A hidden comparison shows neither its text nor whether it differs; a
 * revealed one is tinted when it differs, and set in italics, with the
 * reason, when it is not a code of the Codebook.
 */
export function AnnotationComparisonCell({
  isComparison,
  revealed,
  referenceValue,
  value,
  displayText,
  classOptions,
  differenceColor,
}: AnnotationComparisonCellProps) {
  const shown = isComparison && revealed;
  const differs = shown && annotationValuesDiffer(referenceValue, value, classOptions);
  const invalid = shown && isInvalidAnnotationLabel(value, classOptions);
  return (
    <TableCell
      className={isComparison ? 'w-px whitespace-nowrap' : 'w-px'}
      style={differs ? { backgroundColor: differenceColor } : undefined}
    >
      {isComparison && !revealed ? (
        <span aria-label="Comparison value hidden">•••</span>
      ) : isComparison ? (
        <span
          className={invalid ? 'italic text-description' : undefined}
          title={invalid ? NOT_A_CODE_EXPLANATION : undefined}
        >
          {displayText}
        </span>
      ) : (
        <div className="w-max max-w-64 break-words whitespace-pre-wrap">{displayText}</div>
      )}
    </TableCell>
  );
}
