export const concordanceFields = {
  matched_text: {
    label: 'Text found',
    description:
      'The exact text found in the document. It can differ from the typed query in case-insensitive, regular-expression and multi-term searches.',
  },
  extraction: {
    label: 'Match in context',
    description:
      'One passage containing the text before the match, the text found, and the text after it.',
  },
};

export function concordanceSearchSuffix(query: string): string {
  const normalized = query.replace(/[^\p{L}\p{M}\p{N}]+/gu, '_').replace(/^_+/, '');
  return Array.from(normalized).slice(0, 20).join('').replace(/_+$/, '');
}
