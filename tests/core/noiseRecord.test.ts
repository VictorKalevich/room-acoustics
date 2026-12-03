import { describe, expect, it } from 'vitest';
import { FFT_SIZE, NoiseMeter } from '../../src/core/noise';
import { checkRecord, recordHeader, recordView, recordWarnings, NoiseRecordError, type NoiseRecord, type NoiseView } from '../../src/core/noiseRecord';
import type { Weight } from '../../src/core/noiseSpectrum';
import { legacyExport, sessionRecord, testProfile, toneMeter } from '../fixtures/noise';
import { expectSameView } from '../fixtures/noiseView';
import { parseNoiseFile } from '../../src/core/noiseFile';
import { noiseMeterBytes } from '../../src/core/noiseSession';

const rows = (v: Pick<NoiseView, 'history'>) => Array.from({ length: v.history.length }, (_, i) => v.history.at(i));

describe('запись истории сеанса', () => {
  it('просмотр сохранённого сеанса совпадает с живым шумомером побитно, с профилем и без', () => {
    for (const profile of [null, testProfile]) {
      const meter = toneMeter({ seconds: 14, profile, hz: t => 200 + 400 * t, amp: t => 0.05 + 0.02 * t });
      const r = checkRecord(sessionRecord(meter));
      expectSameView(recordView(r.content, r.context), meter);
    }
  });

  it('заголовок выводится из содержимого: Leq Z/A/C, длительность, калибровка, объём', () => {
    const meter = toneMeter({ seconds: 6, profile: testProfile, skip: seq => seq === 20 || seq === 21, clipAt: 30 });
    const r = sessionRecord(meter), h = recordHeader(r);
    expect(h.leq.Z).toBe(meter.sessionPower);
    expect(h.leq.A).toBe(meter.spectral.leqPower('A'));
    expect(h.leq.C).toBe(meter.spectral.leqPower('C'));
    expect(h.activeSeconds).toBe(meter.history.length * FFT_SIZE / 48000);
    expect(h.missingBlocks).toBe(2);
    expect(h.clippedBlocks).toBe(1);
    expect(h.calibration).toEqual({ id: testProfile.id, version: 1, name: testProfile.name });
    expect(h.startedAt).toBe(new Date(meter.audioStartMs!).toISOString());
    expect(h.bytes).toBeGreaterThan(0);
    const codes = recordWarnings(r).map(w => w.code);
    expect(codes).toEqual(expect.arrayContaining(['missing', 'clipped']));
    expect(codes).not.toContain('noProfile');
  });

  it('проверка отвергает неверные идентификатор, название, контекст и несогласованные итоги', () => {
    const r = sessionRecord(toneMeter({ seconds: 3 }));
    const bad: ((x: NoiseRecord) => unknown)[] = [
      x => { x.id = 'a b'; }, x => { x.name = 'x'.repeat(101); }, x => { x.savedAt = 'вчера'; },
      x => { x.context.view.weight = 'B' as Weight; }, x => { x.context.ranges!.Z.max = -1; },
      x => { x.context.absolute = { offsetDb: NaN, verifiedAt: '2026-01-01T00:00:00.000Z', references: [] }; },
      x => { if (x.content.type === 'session') x.content.session.totals.blocks += 1; },
      x => { if (x.content.type === 'session') x.content.session.spectra.session.psd = new Float64Array(10); },
      x => { (x.content as { type: string }).type = 'pcm'; },
    ];
    for (const change of bad) {
      const copy = structuredClone(r);
      change(copy);
      expect(() => checkRecord(copy)).toThrow(NoiseRecordError);
    }
    expect(() => checkRecord(structuredClone(r))).not.toThrow();
  });
});

describe('внутренние суммы и объём сведений записи (065)', () => {
  type Session = Extract<NoiseRecord['content'], { type: 'session' }>['session'];
  const tamper = (r: NoiseRecord, edit: (s: Session) => void) => {
    const copy = structuredClone(r);
    if (copy.content.type === 'session') edit(copy.content.session);
    return copy;
  };

  it('правленые суммы, порядок кадров и столбцы отвергаются, исправная запись проходит', () => {
    for (const profile of [null, testProfile]) {
      const r = sessionRecord(toneMeter({ seconds: 25, profile, skip: seq => seq === 40, clipAt: 60 }));
      expect(() => checkRecord(structuredClone(r))).not.toThrow();
      const bad: [string, (s: Session) => void][] = [
        ['сумма квадратов ×100', s => { s.totals.sumSquares *= 100; }],
        ['пик', s => { s.totals.samplePeak *= 2; }],
        ['Leq A', s => { s.totals.weightedPower.A! *= 1.01; }],
        ['столбец 10·fs', s => { s.timeline.levels.pcm[1] = 10 * s.settings.sampleRate; }],
        ['столбец без отсчётов с энергией', s => { s.timeline.levels.z[0] += s.timeline.levels.z[1]; s.timeline.levels.pcm[0] = 0; }],
        ['обратный порядок кадров', s => { s.timeline.fine.ends.reverse(); }],
        ['RMS блоков', s => { s.blocks.rms[3] += 20; }],
        ['спектральные отсчёты', s => { s.timeline.coarse.spec[0] += 16384; }],
        ['длительность LTAS', s => { s.spectra.session.seconds *= 2; }],
      ];
      for (const [name, edit] of bad) expect(() => checkRecord(tamper(r, edit)), name).toThrow(NoiseRecordError);
    }
  });

  it('нетипизированные поля и сводка ограничены: лишний текст в capture, длинное имя проекта', () => {
    const r = sessionRecord(toneMeter({ seconds: 3 }));
    const filler = tamper(r, s => { s.capture = { ...s.capture!, note: 'x'.repeat(5 * 2 ** 20) }; });
    expect(() => checkRecord(filler)).toThrow('вне массивов');
    const project = { ...structuredClone(r), project: { id: 'p1', name: 'п'.repeat(20000) } };
    expect(() => checkRecord(project)).toThrow('слишком длинные');
    // Объём сводки — по-прежнему только массивы: сохранённые записи сверяются с ним при чтении.
    expect(recordHeader(filler).bytes).toBe(recordHeader(r).bytes);
  });

  it('объём будущей записи во время измерения равен объёму её массивов', () => {
    // 700 с — больше кольца кадров 600 с; 8 кГц, чтобы тест был быстрым.
    for (const [seconds, profile, fs] of [[0, null, 48000], [4, null, 48000], [700, testProfile, 8000]] as const) {
      const meter = toneMeter({ seconds, profile, fs, skip: seq => seq === 7 });
      expect(noiseMeterBytes(meter), String(seconds)).toBe(recordHeader(sessionRecord(meter)).bytes);
    }
  });
});

describe('частота дискретизации сеанса (058)', () => {
  it('в пределах AudioContext 3000–768000 Гц: Infinity, 1e6 и 100 Гц отвергаются и у пустого сеанса', () => {
    const empty = sessionRecord(new NoiseMeter(48000));
    expect(() => checkRecord(structuredClone(empty))).not.toThrow();
    for (const fs of [Infinity, 1e6, 100]) {
      const copy = structuredClone(empty);
      if (copy.content.type === 'session') { copy.content.session.settings.sampleRate = fs; copy.content.session.timeline.sampleRate = fs; }
      expect(() => checkRecord(copy), String(fs)).toThrow(NoiseRecordError);
    }
  });
});

describe('импорт schema 2/3 как запись истории', () => {
  it('история блоков переносится точно, спектр — только сохранённого веса и периода', () => {
    const meter = toneMeter({ seconds: 8, profile: testProfile, skip: seq => seq === 40 });
    const report = legacyExport(meter, 'A', '60');
    const { record, schema } = parseNoiseFile(JSON.stringify(report), 'old.json');
    expect(schema).toBe(3);
    const view = recordView(record.content, record.context);
    expect(rows(view)).toEqual(rows(meter));
    expect(view.timeline).toBeNull();
    const live = meter.spectral.average('60', 'A'), saved = view.spectral.average('60', 'A');
    expect(saved.density).toEqual(live.density);
    expect(saved.seconds).toBe(live.seconds);
    expect(view.spectral.average('60', 'A', true).density).toEqual(meter.spectral.average('60', 'A', true).density);
    expect(view.spectral.average('session', 'A').seconds).toBe(0);
    expect(view.spectral.average('60', 'Z').seconds).toBe(0);
    expect(view.spectral.leqPower('A')).toBe(meter.spectral.leqPower('A'));
    expect(view.spectral.leqPower('C')).toBeNull();
    const h = recordHeader(record);
    expect(h.leq.A).toBe(meter.spectral.leqPower('A'));
    expect(h.leq.C).toBeNull();
    expect(h.leq.Z).toBeCloseTo(meter.sessionPower!, 12);
    expect(h.missingBlocks).toBe(1);
    const codes = recordWarnings(record).map(w => w.code);
    expect(codes).toEqual(expect.arrayContaining(['legacy', 'legacySpectrum']));
  });

  it('schema 2 без спектра: только история RMS', () => {
    const meter = toneMeter({ seconds: 3 });
    const report = { ...legacyExport(meter, 'Z', 'session'), spectralAnalysis: null };
    const { record, schema } = parseNoiseFile(JSON.stringify(report), 'old.json');
    expect(schema).toBe(2);
    expect(record.content.type === 'legacy' && record.content.legacy.spectrum).toBeNull();
    expect(recordWarnings(record).map(w => w.code)).toContain('noSpectrum');
  });
});
