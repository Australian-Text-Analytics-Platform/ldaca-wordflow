import { expect, it } from 'vite-plus/test';
import { reliabilityImage } from './reliabilityImage';

it('wraps long Unicode labels and preserves literal text in the exported SVG', () => {
  const label = '資料'.repeat(20) + '<end>';
  const svg = reliabilityImage({
    title: 'Quadratic-weighted Kappa 0.750 · Confusion matrix (Preview)',
    notes: ['Data Block: <source>'],
    rows: [[label, 'Label 1', '23']],
  });
  const labelLines = [...svg.querySelectorAll('text[x="20"]')].slice(-3);
  expect(labelLines.map((line) => line.textContent).join('')).toBe(label);
  expect(svg.textContent).toContain('Data Block: <source>');
  expect(svg.querySelector('title')?.textContent).toContain('(Preview)');
  expect(svg.querySelector('end')).toBeNull();
});
