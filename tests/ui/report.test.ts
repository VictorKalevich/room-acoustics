// 061: свои фильтры сабвуфера попадают в отчёт в том же виде, что в «Настройке».
import { describe, expect, it } from 'vitest';
import { subFilterList } from '../../src/ui/screens/ReportScreen';

describe('фильтры сабвуфера в отчёте', () => {
  it('сначала PEQ, затем all-pass; усиление со знаком', () => {
    const list = subFilterList({ delayMs: 1.5, phaseDeg: 90, gainDb: -2, peq: [{ f: 45, gainDb: -6, q: 4 }, { f: 62.5, gainDb: 2, q: 1.4 }], allpass: [{ f: 70, q: 0.71 }] });
    expect(list).toHaveLength(3);
    expect(list[0]).toMatch(/^PEQ 45,0 Гц, [-−]6,0 дБ, Q 4,0$/);
    expect(list[1]).toBe('PEQ 62,5 Гц, +2,0 дБ, Q 1,4');
    expect(list[2]).toBe('All-pass 70,0 Гц, Q 0,71');
  });

  it('без своих фильтров и без настроек — пусто', () => {
    expect(subFilterList({ delayMs: 0, phaseDeg: 0, gainDb: 0 })).toEqual([]);
    expect(subFilterList({ delayMs: 0, phaseDeg: 0, gainDb: 0, peq: [], allpass: [] })).toEqual([]);
    expect(subFilterList(undefined)).toEqual([]);
  });
});
