import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { annotationCellText } from '../../annotationCellText';
import { NOT_A_CODE_EXPLANATION } from '../../annotationLabelModel';
import { AnnotationComparisonCell } from '../AnnotationComparisonCell';

const renderCell = (props: Partial<Parameters<typeof AnnotationComparisonCell>[0]>) =>
  render(
    <table>
      <tbody>
        <tr>
          <AnnotationComparisonCell
            isComparison
            revealed
            referenceValue="positive"
            value="not-a-code"
            displayText="not-a-code"
            classOptions={['positive', 'negative']}
            differenceColor="rgb(1, 2, 3)"
            {...props}
          />
        </tr>
      </tbody>
    </table>,
  );

describe('AnnotationComparisonCell', () => {
  it('hides a comparison value, its difference and its validity until revealed', () => {
    renderCell({ revealed: false });

    const cell = screen.getByRole('cell');
    expect(screen.getByLabelText('Comparison value hidden')).toHaveTextContent('•••');
    expect(cell).not.toHaveTextContent('not-a-code');
    expect(cell).not.toHaveAttribute('style');
    expect(screen.queryByTitle(NOT_A_CODE_EXPLANATION)).not.toBeInTheDocument();
  });

  it('tints a revealed code that differs from the row code', () => {
    renderCell({ value: 'negative', displayText: 'negative' });

    expect(screen.getByRole('cell')).toHaveStyle({ backgroundColor: 'rgb(1, 2, 3)' });
    expect(screen.queryByTitle(NOT_A_CODE_EXPLANATION)).not.toBeInTheDocument();
  });

  it('marks a revealed value that is not a code, without a tint', () => {
    renderCell({});

    expect(screen.getByRole('cell')).not.toHaveAttribute('style');
    expect(screen.getByTitle(NOT_A_CODE_EXPLANATION)).toHaveClass('italic');
  });

  it('wraps a metadata value and never tints it', () => {
    renderCell({ isComparison: false, revealed: false, displayText: 'a long note' });

    const cell = screen.getByRole('cell');
    expect(screen.getByText('a long note')).toHaveClass('whitespace-pre-wrap');
    expect(cell).not.toHaveAttribute('style');
  });
});

describe('annotationCellText', () => {
  it('shows a decoded date the same way in every Annotation table', () => {
    expect(annotationCellText('2020-01-30T00:00:00.000Z')).toBe('2020-01-30 00:00');
    expect(annotationCellText(['a', 'b'])).toBe('["a","b"]');
    expect(annotationCellText(null)).toBe('');
  });
});
