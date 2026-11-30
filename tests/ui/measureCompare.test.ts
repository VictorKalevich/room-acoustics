// 008: прошлый замер «До и после» выбирается по замеру, а не по номеру в истории.
import { describe, expect, it } from 'vitest';
import type { Measurement } from '../../src/core/types';
import { pickedTake, takeKey } from '../../src/ui/components/MeasureCompare';

const take = (name: string, importedAt: string): Measurement => ({ name, importedAt, f: [30, 60, 120], db: [0, 0, 0] });
const a = take('do.txt', '2026-11-01T10:00:00.000Z');
const b = take('Замер свипом (точек: 3)', '2026-11-02T10:00:00.000Z');
const c = take('Замер свипом (точек: 4)', '2026-11-03T10:00:00.000Z');

describe('выбор прошлого замера', () => {
  it('ничего не выбрано — самый свежий', () => {
    expect(pickedTake([b, a], null)).toBe(0);
  });

  it('новый замер встаёт в начало истории — выбранный остаётся тем же замером', () => {
    const key = takeKey(a);
    expect(pickedTake([b, a], key)).toBe(1);
    expect(pickedTake([c, b, a], key)).toBe(2);
  });

  it('выбранного замера больше нет в истории — самый свежий', () => {
    expect(pickedTake([c, b], takeKey(a))).toBe(0);
    expect(pickedTake([], takeKey(a))).toBe(0);
  });

  it('замеры с одним названием, но разным временем различаются', () => {
    const again = take(a.name, '2026-11-04T10:00:00.000Z');
    expect(takeKey(again)).not.toBe(takeKey(a));
    expect(pickedTake([again, a], takeKey(a))).toBe(1);
  });
});
