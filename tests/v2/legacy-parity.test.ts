// Сверка v2 с исправлениями legacy 058–063: настройки сабвуферов в пределах регулировок, применение найденного варианта,
// ручная герметичность после подстройки, зона слушателя при новых размерах, предел Q эквалайзера, цифровая тишина записи.
import { describe, expect, it } from 'vitest';
import type { Placement } from '../../src/core/types';
import { defaultConstraints } from '../../src/state/project';
import { coreInputs, fitSettings, toCore } from '../../src/v2/adapters/core';
import { DEFAULT_LIMITS } from '../../src/v2/application/autoeq';
import { addSource, moveRef, patchSource, setDimensions, setLayout, settle } from '../../src/v2/application/editing';
import { applyProposal } from '../../src/v2/application/experiment';
import { placementOp } from '../../src/v2/application/optimize';
import { paretoOp } from '../../src/v2/application/pareto';
import { buildRoom, DEFAULT_NEW_ROOM } from '../../src/v2/application/rooms';
import type { RoomConfiguration, Source } from '../../src/v2/domain/model';
import { applyLayout, setLeakage } from '../../src/v2/domain/operations';
import { silentRecord } from '../../src/v2/shared/audio';

const NOW = '2026-11-30T00:00:00.000Z';
let n = 0;
const id = () => `p${++n}`;
const fresh = (): RoomConfiguration => buildRoom({ ...DEFAULT_NEW_ROOM, depth: 4.5, width: 3.8, height: 2.7, layout: '2.1' }, id, NOW).current;
const subOf = (c: RoomConfiguration) => c.audio.sources.find((s) => s.kind === 'sub')!;
const SETTING = { delayMs: 30, phaseDeg: 120, gainDb: 9, peq: [{ f: 40, gainDb: -3, q: 4 }, { f: 60, gainDb: -2, q: 3 }] };

describe('063 FR-6322 · настройки сабвуфера — в пределах его регулировок', () => {
  it('fitSettings приводит значения к возможностям, как legacy fitSubSetting', () => {
    const s = { ...subOf(fresh()), capabilities: { delayMode: 'adjustable', maxDelayMs: 10, phaseMode: 'polarity', levelAdjustable: false, peqBands: 1 }, settings: SETTING } as Source;
    expect(fitSettings(s).settings).toEqual({ delayMs: 10, phaseDeg: 180, gainDb: 0, peq: [SETTING.peq[0]] });
    const free = { ...s, capabilities: { delayMode: 'adjustable', maxDelayMs: 40, phaseMode: 'full', levelAdjustable: true, peqBands: 4 } } as Source;
    const ok = { ...free, settings: { ...SETTING, gainDb: 3 } };
    expect(fitSettings(ok)).toBe(ok);
  });

  it('скрытые значения не входят в расчёт; смена возможностей сразу приводит настройки', () => {
    let c = fresh();
    const sub = subOf(c);
    c = patchSource(c, sub.id, { settings: SETTING, capabilities: { delayMode: 'adjustable', maxDelayMs: 40, phaseMode: 'full', levelAdjustable: true, peqBands: 4 } });
    expect(subOf(c).settings).toEqual({ ...SETTING, gainDb: 6 });
    c = patchSource(c, sub.id, { capabilities: { delayMode: 'none', phaseMode: 'none', levelAdjustable: false, peqBands: 0 } });
    expect(subOf(c).settings).toEqual({ delayMs: 0, phaseDeg: 0, gainDb: 0 });
    const r = toCore({ ...c, audio: { ...c.audio, sources: c.audio.sources.map((s) => (s.id === sub.id ? { ...s, settings: SETTING } : s)) } });
    if (!r.ok) throw new Error('toCore');
    expect(r.inputs.setup.subSettings[sub.id]).toEqual({ delayMs: 0, phaseDeg: 0, gainDb: 0 });
  });
});

describe('применение варианта — как legacy setupFromPlacement', () => {
  const placement = (c: RoomConfiguration, subSettings?: Placement['subSettings']) => ({
    listener: { x: 2.2, y: 1.9, z: 1.1 }, seats: [], sources: c.audio.sources.map((s) => ({ id: s.id, pos: { ...s.position, x: s.position.x + 0.1 } })),
    score: 1, scoreCenter: 1, scoreSeats: 1, penalties: [], ...(subSettings ? { subSettings } : {}),
  }) as unknown as Placement;

  it('настройки сабвуферов — из варианта; без них в варианте прежние снимаются', () => {
    const c0 = fresh();
    const sub = subOf(c0);
    const c = patchSource(c0, sub.id, { settings: { delayMs: 2, phaseDeg: 0, gainDb: 0 } });
    expect(subOf(placementOp(placement(c))(c)).settings).toBeUndefined();
    const v = { delayMs: 5, phaseDeg: 180, gainDb: -1 };
    expect(subOf(placementOp(placement(c, { [sub.id]: v }))(c)).settings).toEqual(v);
  });

  it('регулируемая частота раздела сбрасывается, нерегулируемая остаётся', () => {
    const c = fresh();
    const adj = { ...c, audio: { ...c.audio, crossoverHz: 90, crossover: { ...c.audio.crossover, adjustable: true } } };
    expect(placementOp(placement(adj))(adj).audio.crossoverHz).toBeNull();
    const fixed = { ...c, audio: { ...c.audio, crossoverHz: 90, crossover: { ...c.audio.crossover, adjustable: false } } };
    expect(placementOp(placement(fixed))(fixed).audio.crossoverHz).toBe(90);
  });

  it('вариант Парето меняет места и сохраняет текущие настройки', () => {
    const c0 = fresh();
    const sub = subOf(c0);
    const c = patchSource(c0, sub.id, { settings: { delayMs: 2, phaseDeg: 0, gainDb: 0 } });
    const positions = Object.fromEntries(c.audio.sources.map((s) => [s.id, { ...s.position, x: s.position.x + 0.2 }]));
    const next = paretoOp({ listener: { x: 2, y: 1.9, z: 1.1 }, positions } as never)(c);
    expect(subOf(next).settings).toEqual(subOf(c).settings);
    expect(subOf(next).position.x).toBeCloseTo(sub.position.x + 0.2);
  });

  it('applyLayout заменяет настройки источника целиком и не трогает источники вне варианта', () => {
    const c0 = fresh();
    const sub = subOf(c0);
    const c = patchSource(c0, sub.id, { settings: { delayMs: 2, phaseDeg: 0, gainDb: 0 } });
    const next = applyLayout(c, { listener: { x: 2, y: 1.9, z: 1.1 }, positions: {}, subSettings: {}, crossoverHz: null });
    expect(subOf(next).settings).toEqual(subOf(c).settings);
  });
});

describe('063 FR-6359 · ручная герметичность после подстройки', () => {
  it('выбор вручную заменяет запомненную «до подстройки»; то же значение её не трогает', () => {
    const c0 = fresh();
    const c = { ...c0, simulation: { ...c0.simulation, leakage: 'sealed' as const, calibration: { dampingScale: 1.2, model: 1, source: 'm', leakageBefore: 'typical' as const } } } as RoomConfiguration;
    expect(setLeakage(c, 'sealed').simulation.calibration?.leakageBefore).toBe('typical');
    const next = setLeakage(c, 'door');
    expect(next.simulation.leakage).toBe('door');
    expect(next.simulation.calibration?.leakageBefore).toBeUndefined();
    expect(next.simulation.calibration?.dampingScale).toBe(1.2);
  });
});

describe('зона слушателя при новых размерах — как legacy fitConstraints', () => {
  it('зона, неверная для новой комнаты, — по умолчанию; верная — остаётся', () => {
    const c0 = fresh();
    const c = { ...c0, simulation: { ...c0.simulation, placement: { ...c0.simulation.placement, listenerMinX: 1.2, listenerMaxX: 4.0 } } };
    const small = setDimensions(c, { depth: 3.5, width: 3.8, height: 2.7 }).config;
    const def = defaultConstraints(coreInputs(small).room);
    expect([small.simulation.placement.listenerMinX, small.simulation.placement.listenerMaxX]).toEqual([def.listenerMinX, def.listenerMaxX]);
    const big = setDimensions(c, { depth: 6, width: 3.8, height: 2.7 }).config;
    expect([big.simulation.placement.listenerMinX, big.simulation.placement.listenerMaxX]).toEqual([1.2, 4.0]);
  });
});

describe('исходные места, пока места не выбраны, — как legacy fitSetup (R75)', () => {
  const build = (layout: '2.0' | '2.1' | '2.2') => buildRoom({ ...DEFAULT_NEW_ROOM, depth: 4.5, width: 3.8, height: 2.7, layout }, id, NOW);
  const at = (c: RoomConfiguration, sid: string) => c.audio.sources.find((s) => s.id === sid)!.position;
  const ear = (c: RoomConfiguration) => c.listening.listeners.find((l) => l.primary)!.position;

  it('смена состава системы ставит все колонки и слушателя на исходные места, а не только новые', () => {
    const c0 = build('2.1').current;
    // невыбранные места, сохранённые не на исходных (например, комната до правила R75)
    const off = { ...c0, audio: { ...c0.audio, sources: c0.audio.sources.map((s) => ({ ...s, position: { ...s.position, x: s.position.x + 0.4 } })) } };
    const c = settle(setLayout(off, '2.2'));
    const want = build('2.2').current;
    for (const s of want.audio.sources) expect(at(c, s.id)).toEqual(s.position);
    expect(ear(c)).toEqual(ear(want));
    const plus = settle(addSource(off, 'speaker'));
    expect(at(plus, 'spkL')).toEqual(at(c0, 'spkL'));
  });

  it('новые правила расстановки сдвигают невыбранные места', () => {
    const c = build('2.1').current;
    const far = { ...c, simulation: { ...c.simulation, placement: { ...c.simulation.placement, speakerMinFront: 1.2 } } };
    expect(at(settle(far), 'spkL').x).toBeGreaterThanOrEqual(1.2);
  });

  it('закреплённая колонка остаётся на месте, остальные встают на исходные', () => {
    const c = build('2.1').current;
    const locked = { ...c, audio: { ...c.audio, sources: c.audio.sources.map((s) => (s.id === 'spkL' ? { ...s, locked: true } : s)) } };
    const far = settle({ ...locked, simulation: { ...c.simulation, placement: { ...c.simulation.placement, speakerMinFront: 1.2 } } });
    expect(at(far, 'spkL')).toEqual(at(c, 'spkL'));
    expect(at(far, 'spkR').x).toBeGreaterThanOrEqual(1.2);
  });

  it('выбранные места не меняются', () => {
    const c = moveRef(build('2.1').current, { type: 'source', id: 'spkL' }, { x: 0.9, y: 1.0 });
    expect(c.placed).toBe(true);
    const next = setLayout(c, '2.2');
    expect(settle(next)).toBe(next);
  });

  it('предложение, применённое к эксперименту, тоже ставит места заново', () => {
    const r = applyProposal(build('2.1'), (c) => setLayout(c, '2.2'), id, NOW);
    const want = build('2.2').current;
    for (const s of want.audio.sources) expect(at(r.experimental!, s.id)).toEqual(s.position);
  });
});

describe('места внутри комнаты после новых размеров — как legacy fitSetup', () => {
  it('выбранные места: источник — не ближе 5 см к стене, слушатель — 10 см', () => {
    let c = buildRoom({ ...DEFAULT_NEW_ROOM, depth: 4.5, width: 3.8, height: 2.7, layout: '2.1' }, id, NOW).current;
    c = moveRef(c, { type: 'source', id: 'spkR' }, { y: 3.75 });
    c = moveRef(c, { type: 'listener', id: c.listening.listeners[0].id }, { x: 4.4 });
    const next = setDimensions(c, { depth: 4, width: 3.5, height: 2.7 }).config;
    expect(next.audio.sources.find((s) => s.id === 'spkR')!.position.y).toBeCloseTo(3.45);
    expect(next.listening.listeners[0].position.x).toBeCloseTo(3.9);
  });
});

describe('эквалайзер и запись', () => {
  it('предел Q подбора по замеру — 12, как в legacy', () => {
    expect(DEFAULT_LIMITS.maxQ).toBe(12);
  });

  it('цифровая тишина — запись из одних нулей не короче порога', () => {
    expect(silentRecord(new Float32Array(48000), 48000)).toBe(true);
    expect(silentRecord(new Float32Array(1000), 48000)).toBe(false);
    const x = new Float32Array(48000);
    x[100] = 1e-6;
    expect(silentRecord(x, 48000)).toBe(false);
  });
});
