import { describe, expect, it } from 'vitest';
import { concordanceTermColors } from '../concordanceDispersionDomain';

const palette = ['#111111', '#222222', '#333333'];

describe('concordanceTermColors (issue 557)', () => {
  it('uses a chosen colour, else the palette in term order', () => {
    expect(
      concordanceTermColors(['Tax', 'tax', 'vote'], palette, false, { tax: '#16a34a' }, '#000000'),
    ).toEqual({
      Tax: '#111111',
      tax: '#16a34a',
      vote: '#333333',
    });
  });

  it('gives case variants one colour, chosen under the lower-case term', () => {
    expect(
      concordanceTermColors(['Tax', 'tax', 'vote'], palette, true, { tax: '#16a34a' }, '#000000'),
    ).toEqual({
      Tax: '#16a34a',
      tax: '#16a34a',
      vote: '#222222',
    });
  });
});
