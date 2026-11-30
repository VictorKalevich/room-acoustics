import { describe, expect, it } from 'vitest';
import { fmtSigned, noiseFileName, parseNumber } from '../../src/ui/format';

describe('parseNumber — число из поля ввода (062)', () => {
  it('запятая или точка, пробелы между разрядами', () => {
    expect(parseNumber('2,5')).toBe(2.5);
    expect(parseNumber('2.5')).toBe(2.5);
    expect(parseNumber(' 1 200,5 ')).toBe(1200.5);
  });
  it('минус — и дефис, и «−» (U+2212), как его выводит fmtSigned', () => {
    expect(parseNumber('-3')).toBe(-3);
    expect(parseNumber('−3,5')).toBe(-3.5);
    expect(parseNumber(fmtSigned(-2.4))).toBe(-2.4);
    expect(parseNumber(fmtSigned(2.4))).toBe(2.4);
  });
  it('не число — NaN', () => {
    expect(parseNumber('−')).toBeNaN();
    expect(parseNumber('3 м')).toBeNaN();
  });
});

describe('fmtSigned', () => {
  it('знак — по округлённому значению: малое отрицательное — «0,0», а не «−0,0» (046)', () => {
    expect(fmtSigned(-0.04)).toBe('0,0');
    expect(fmtSigned(0.04)).toBe('0,0');
    expect(fmtSigned(-0)).toBe('0,0');
    expect(fmtSigned(-0.06)).toBe('−0,1');
    expect(fmtSigned(0.06)).toBe('+0,1');
    expect(fmtSigned(-12.34)).toBe('−12,3');
    expect(fmtSigned(-0.4, 0)).toBe('0');
    expect(fmtSigned(2.6, 0)).toBe('+3');
  });
});

describe('noiseFileName (054, UX-001)', () => {
  const start = new Date(2026, 10, 22, 9, 5).getTime();
  it('название пользователя без префикса и без двойного расширения, безопасные символы', () => {
    expect(noiseFileName('Ступени 1 кГц', start)).toBe('Ступени 1 кГц.json');
    expect(noiseFileName('  кухня.json ', start)).toBe('кухня.json');
    expect(noiseFileName('a/b:c*?', start)).toBe('a-b-c.json');
    expect(noiseFileName('..скрытый', start)).toBe('скрытый.json');
    expect(noiseFileName('x'.repeat(200), start)).toBe('x'.repeat(80) + '.json');
  });
  it('расширение файла в названии не остаётся перед суффиксом вида: «test.json» → «test-spectrum.csv» (058)', () => {
    expect(noiseFileName('test.json', start, start, '-spectrum', '.csv')).toBe('test-spectrum.csv');
    expect(noiseFileName('замер.CSV', start, start, '-session')).toBe('замер-session.json');
    expect(noiseFileName('кухня.csv', start)).toBe('кухня.json');
  });
  it('без названия — информативное имя по началу записи', () => {
    expect(noiseFileName('', start)).toBe('noise-2026-11-22-0905.json');
    expect(noiseFileName('///', start)).toBe('noise-2026-11-22-0905.json');
    expect(noiseFileName('', null, start)).toBe('noise-2026-11-22-0905.json');
  });
});
