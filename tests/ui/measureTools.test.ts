// 058: точка «Свипа» и «Хлопка» из цифровой тишины — признак прерванного входа, а не тихой комнаты.
import { describe, expect, it } from 'vitest';
import { silentInput } from '../../src/ui/screens/MeasureScreen';

const fs = 48000;

describe('вход замолчал во время записи', () => {
  it('запись из одних нулей не короче порога — вход прерван', () => {
    expect(silentInput(new Float32Array(fs), fs)).toBe(true);
    expect(silentInput(new Float32Array(3.5 * fs), fs)).toBe(true);
  });

  it('у живого микрофона есть шум: даже один ненулевой отсчёт — запись принимается к разбору', () => {
    const x = new Float32Array(fs);
    x[fs - 1] = 1e-7;
    expect(silentInput(x, fs)).toBe(false);
  });

  it('запись короче порога не судится: её отвергают прежние проверки', () => {
    expect(silentInput(new Float32Array(fs - 1), fs)).toBe(false);
    expect(silentInput(new Float32Array(0), fs)).toBe(false);
  });

  it('кадр анализатора без порога: нули — тишина', () => {
    expect(silentInput(new Float32Array(32768), 0)).toBe(true);
    const x = new Float32Array(32768);
    x[100] = -0.001;
    expect(silentInput(x, 0)).toBe(false);
  });
});
