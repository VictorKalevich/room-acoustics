// 045: окно шкалы графика АЧХ опускается под продолжение ниже полосы оценки.
import { describe, expect, it } from 'vitest';
import { chartWindow } from '../../src/ui/components/Charts';

const f = [15, 20, 25, 30, 40, 60, 80, 120];

describe('окно шкалы графика АЧХ', () => {
  it('без продолжения ниже полосы и с помещающимся продолжением окно прежнее: −18…+15 дБ от центра', () => {
    expect(chartWindow([{ f, db: f.map(() => 4) }], null)).toEqual({ ref: 5, yMin: -13, yMax: 20 });
    expect(chartWindow([{ f, db: [-10, -8, -4, 4, 4, 4, 4, 4] }], 30)).toEqual({ ref: 5, yMin: -13, yMax: 20 });
  });

  it('хвост и пунктир цели ниже окна опускают его низ до себя с запасом до 2 дБ; центр — по оцениваемой части', () => {
    const room = { f, db: [-14, -9, -3, 5, 6, 4, 5, 5] };
    const target = { f, db: [-20, -12, -5, 5, 5, 5, 5, 5] };
    expect(chartWindow([room, target], 30)).toEqual({ ref: 5, yMin: -21, yMax: 20 });
  });

  it('глубокий провал в хвосте опускает окно не ниже −30 дБ от центра; нечисловые точки не учитываются', () => {
    expect(chartWindow([{ f, db: [-60, -30, -10, 0, 0, 0, 0, 0] }], 30)).toEqual({ ref: 0, yMin: -30, yMax: 15 });
    expect(chartWindow([{ f, db: [-Infinity, NaN, -10, 0, 0, 0, 0, 0] }], 30)).toEqual({ ref: 0, yMin: -18, yMax: 15 });
  });
});
