import { describe, expect, it } from 'vitest';
import { binDigits, strongestBand, timelineSpan } from '../../src/ui/noisePlot';

describe('подписи и выбор на экранах шумомера (058)', () => {
  it('точность частоты пика — по шагу спектра', () => {
    expect(binDigits(48000 / 32768)).toBe(0);
    expect(binDigits(8000 / 32768)).toBe(1);
    expect(binDigits(0.05)).toBe(2);
  });
  it('наибольшая полоса — по средней PSD, а не по мощности полосы', () => {
    const edges = [0, 1, 3, 11];
    expect(strongestBand([1, 3, 4], edges, 0, 3)).toBe(1);
    expect(strongestBand([1, 3, 4], edges, 2, 3)).toBe(2);
    expect(strongestBand([0, 0, 0], edges, 0, 3)).toBeNull();
  });
  it('свой интервал: начало не дальше последнего столбца — интервал не пустой', () => {
    expect(timelineSpan('custom', 31, 60, 30.4, 31, false)).toMatchObject({ n0: 30, n1: 31 });
    expect(timelineSpan('custom', 3, 1, 30.4, 31, false)).toMatchObject({ start: 1, end: 3, n0: 1, n1: 3 });
    expect(timelineSpan('auto', 0, 60, 90, 90, true)).toMatchObject({ start: 30, end: 90 });
    expect(timelineSpan('auto', 0, 60, 90, 90, false)).toMatchObject({ start: 0, end: 90 });
  });
});
