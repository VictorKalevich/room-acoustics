// 005: шаг мини-плеера; 058: свип с телефона можно оборвать при уходе с экрана.
import { afterAll, describe, expect, it, vi } from 'vitest';
import { playSignal, toneStep } from '../../src/ui/audio/tone';

class FakeSource {
  buffer: unknown = null;
  onended: (() => void) | null = null;
  startAt: number | null = null;
  stops = 0;
  connected = false;
  connect() { this.connected = true; }
  disconnect() { this.connected = false; }
  start(t: number) { this.startAt = t; }
  // повторный stop в части движков бросает исключение
  stop() { if (++this.stops > 1) throw new DOMException('', 'InvalidStateError'); }
}
const sources: FakeSource[] = [];
class FakeContext {
  state = 'running';
  sampleRate = 48000;
  currentTime = 2;
  destination = {};
  resume() { return Promise.resolve(); }
  createBuffer(channels: number, length: number) { return { channels, length, copyToChannel: () => undefined }; }
  createBufferSource() { const s = new FakeSource(); sources.push(s); return s; }
}
vi.stubGlobal('window', { AudioContext: FakeContext });
afterAll(() => { vi.unstubAllGlobals(); });

describe('шаг мини-плеера', () => {
  it('±0,5 Гц с точностью 0,1 Гц', () => {
    expect(toneStep(42.3, 1)).toBe(42.8);
    expect(toneStep(42.3, -1)).toBe(41.8);
  });

  it('тон моды выше 300 Гц «+» не сбрасывает на 300 Гц; предел — 500 Гц, как у списка мод', () => {
    expect(toneStep(420, 1)).toBe(420.5);
    expect(toneStep(420, -1)).toBe(419.5);
    expect(toneStep(499.8, 1)).toBe(500);
    expect(toneStep(500, 1)).toBe(500);
  });

  it('не ниже 10 Гц', () => {
    expect(toneStep(10.2, -1)).toBe(10);
    expect(toneStep(10, -1)).toBe(10);
  });
});

describe('сигнал через выход устройства', () => {
  it('начинается с задержкой; done — по окончании сигнала', async () => {
    const p = playSignal(new Float32Array(480), 0.5);
    const s = sources.at(-1)!;
    expect(s.startAt).toBe(2.5);
    expect(s.connected).toBe(true);
    let ended = false;
    void p.done.then(() => { ended = true; });
    await Promise.resolve();
    expect(ended).toBe(false);
    s.onended!();
    await p.done;
    expect(ended).toBe(true);
  });

  it('stop обрывает и отключает сигнал и завершает done; повторный stop и stop после конца безопасны', async () => {
    const p = playSignal(new Float32Array(480), 0.5);
    const s = sources.at(-1)!;
    p.stop();
    expect(s.stops).toBe(1);
    expect(s.connected).toBe(false);
    expect(s.onended).toBeNull();
    await p.done;
    expect(() => p.stop()).not.toThrow();

    const q = playSignal(new Float32Array(480), 0);
    sources.at(-1)!.onended!();
    await q.done;
    expect(() => q.stop()).not.toThrow();
  });
});
