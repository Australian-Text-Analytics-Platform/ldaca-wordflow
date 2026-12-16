import {
  type ArrowField,
  isArrowDictionaryField,
  isArrowStringField,
} from '@/lib/arrow/arrowTable';

/**
 * Columns that can hold codes: text and category (issue 574). Used for the
 * annotation column, the correction column, the Example Data Block's
 * annotation column and Compare to.
 */
export const isLabelColumnField = (field: ArrowField): boolean =>
  isArrowStringField(field) || isArrowDictionaryField(field);
