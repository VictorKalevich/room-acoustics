// 060: цели по каналам стереопары, поиск вне оси комнаты, заданное место слушателя, равное расстояние.
import { describe, expect, it } from 'vitest';
import {
  NEW_PROJECT_OBJECTIVE, OBJECTIVE_IDS, isChannelGoal, makeChannelScorer, makeScorer, normalizeObjective,
} from '../../src/core/objective';
import { logFreqs } from '../../src/core/frequency';
import { EQUAL_DIST_TOL, optimizePlacement, systemAxes } from '../../src/core/placement';
import { channelPlan, evaluateSetup } from '../../src/core/system';
import { listenerHeatmap, subHeatmap } from '../../src/core/field';
import { defaultConstraints, defaultRoom, defaultSources, newProject } from '../../src/state/project';
import { normalizeProject, serializeProject } from '../../src/state/storage';
import { fitConstraints } from '../../src/state/transitions';
import { PlacementError, type Constraints, type Placement, type Room, type Vec3 } from '../../src/core/types';

const room = defaultRoom();
const mid = room.width / 2;
const freqs = logFreqs(20, 200, 24);
const zero = freqs.map(() => 0);
const bump = (f0: number, a: number, w: number) => freqs.map((f) => a * Math.exp(-0.5 * (Math.log2(f / f0) / w) ** 2));
const base = defaultConstraints(room);
const goal = (id: 'complement' | 'match' | 'dips' | 'flat', more: Partial<Constraints> = {}): Constraints => ({ ...base, objective: { id }, ...more });
const dist = (a: Vec3, b: Vec3) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
const posOf = (p: Placement, id: string) => p.sources.find((s) => s.id === id)!.pos;
const setupOf = (p: Placement) => ({ listener: p.listener, positions: Object.fromEntries(p.sources.map((s) => [s.id, s.pos])), subSettings: {}, crossoverHz: null });

describe('список целей', () => {
  it('порядок — по пользе, «меньше провалов внизу» в списке нет, у нового проекта — «меньше провалов»', () => {
    expect([...OBJECTIVE_IDS]).toEqual(['dips', 'wideLow', 'flat', 'complement', 'match', 'deep', 'modes']);
    expect(NEW_PROJECT_OBJECTIVE).toEqual({ id: 'dips' });
    expect(newProject().constraints.objective).toEqual({ id: 'dips' });
  });

  it('сохранённая цель «меньше провалов внизу» читается как «без широких провалов у нижней границы»', () => {
    expect(normalizeObjective({ id: 'lowDips' })).toEqual({ id: 'wideLow' });
    const p = newProject();
    const raw = JSON.parse(serializeProject(p)).project;
    raw.constraints.objective = { id: 'lowDips' };
    expect(normalizeProject(raw).constraints.objective).toEqual({ id: 'wideLow' });
  });

  it('проект без записанной цели остаётся с «ровным басом»: цель не подставляется', () => {
    const raw = JSON.parse(serializeProject(newProject())).project;
    delete raw.constraints.objective;
    expect(normalizeProject(raw).constraints.objective).toBeUndefined();
  });
});

describe('оценка по каналам', () => {
  const match = makeChannelScorer(freqs, { id: 'match' })!;
  const comp = makeChannelScorer(freqs, { id: 'complement' })!;
  const dips = makeScorer(freqs, { id: 'dips' });
  const ev = (s: typeof match, l: number[], r: number[], sum = zero) => s(l, r, zero, zero, sum, zero);

  it('есть только у целей по каналам', () => {
    expect(makeChannelScorer(freqs, { id: 'dips' })).toBeNull();
    expect(makeChannelScorer(freqs, undefined)).toBeNull();
    expect(isChannelGoal({ id: 'match' }) && isChannelGoal({ id: 'complement' })).toBe(true);
    expect(isChannelGoal({ id: 'flat' }) || isChannelGoal(undefined)).toBe(false);
  });

  it('«каналы одинаковые»: одинаковые каналы — 0, разные — штраф; громкость канала не важна', () => {
    const a = bump(50, -10, 0.1), b = bump(90, -10, 0.1);
    expect(ev(match, a, a)).toBe(0);
    expect(ev(match, a, a.map((v) => v + 9))).toBeCloseTo(0, 9);
    expect(ev(match, a, b)).toBeGreaterThan(1);
  });

  it('«каналы дополняют»: общий провал и общий пик штрафуются, провал или пик только одного канала — нет', () => {
    const dipA = bump(50, -10, 0.1), dipB = bump(90, -10, 0.1), peak = bump(50, 10, 0.1);
    expect(ev(comp, dipA, dipB)).toBeLessThan(0.05);
    expect(ev(comp, dipA, zero)).toBeLessThan(0.05);
    expect(ev(comp, dipA, peak)).toBeLessThan(0.05);
    expect(ev(comp, dipA, dipA)).toBeGreaterThan(1);
    expect(ev(comp, peak, peak)).toBeGreaterThan(1);
    // общая часть — меньший из двух провалов
    expect(ev(comp, dipA, bump(50, -4, 0.1))).toBeLessThan(ev(comp, dipA, dipA));
  });

  it('провалы суммы каналов входят в обе оценки поровну с главным признаком', () => {
    const sum = bump(60, -12, 0.1);
    const half = Math.sqrt(0.5) * dips(sum, zero);
    expect(ev(match, zero, zero, sum)).toBeCloseTo(half, 9);
    expect(ev(comp, zero, zero, sum)).toBeCloseTo(half, 9);
  });
});

describe('оценка расстановки по каналам', () => {
  const sources = defaultSources(2, 1);
  const sym = { listener: { x: 2.4, y: mid, z: 1.1 }, positions: { spkL: { x: 0.6, y: 1, z: 1 }, spkR: { x: 0.6, y: room.width - 1, z: 1 }, sub1: { x: 0.2, y: 0.2, z: 0.3 } }, subSettings: {}, crossoverHz: null };
  const shifted = { ...sym, positions: { ...sym.positions, spkR: { x: 1.4, y: room.width - 0.5, z: 1 } } };

  it('«каналы одинаковые»: зеркальная пара лучше перекошенной; неровность суммы от цели не зависит', () => {
    const a = evaluateSetup(room, sources, goal('match'), sym);
    const b = evaluateSetup(room, sources, goal('match'), shifted);
    expect(a.objScore).toBeLessThan(b.objScore - 0.3);
    expect(a.score).toBe(evaluateSetup(room, sources, goal('flat'), sym).score);
  });

  it('канал — своя колонка и все сабвуферы: цель канала без другой колонки', () => {
    const f = logFreqs(30, 200, 24);
    const plan = channelPlan(sources, goal('match'), f)!;
    expect([plan.left, plan.right]).toEqual(['spkL', 'spkR']);
    expect(plan.targetL).toEqual(plan.targetR);
    expect(channelPlan(sources, goal('dips'), f)).toBeNull();
    // у одной из колонок нет места — пары нет
    expect(channelPlan(sources, goal('match'), f, null, (id) => id !== 'spkR')).toBeNull();
  });

  it('без пары колонок цель по каналам считается как «меньше провалов»', () => {
    const mono = defaultSources(1, 1);
    const s = { listener: sym.listener, positions: { spkC: { x: 0.6, y: mid, z: 1 }, sub1: sym.positions.sub1 }, subSettings: {}, crossoverHz: null };
    for (const id of ['match', 'complement'] as const) {
      expect(evaluateSetup(room, mono, goal(id), s).objScore).toBe(evaluateSetup(room, mono, goal('dips'), s).objScore);
    }
  });

  it('карты слушателя и сабвуфера считают ту же оценку, что evaluateSetup', () => {
    for (const id of ['match', 'complement'] as const) {
      const c = goal(id);
      const e = evaluateSetup(room, sources, c, shifted, { ppo: 24 });
      expect(listenerHeatmap(room, sources, c, shifted, { step: 0.5, ppo: 24 }).current).toBeCloseTo(e.objScore, 6);
      expect(subHeatmap(room, sources, c, shifted, 'sub1', { step: 0.5, ppo: 24 }).current).toBeCloseTo(e.objScore, 6);
    }
  });
});

describe('оси системы', () => {
  const zoned: Room = { ...room, zones: [{ id: 'z', kind: 'furniture', x0: 0, x1: 0.5, y0: 0, y1: 0.5, canSit: false }] };

  it('первая — ось комнаты; без запретных зон перебирается одна сторона, с зонами — обе', () => {
    const one = systemAxes(room, base, true, false);
    expect(one[0]).toBe(mid);
    expect(one.length).toBeGreaterThan(2);
    expect(one.slice(1).every((y) => y < mid)).toBe(true);
    const both = systemAxes(zoned, base, true, false);
    expect(both.length).toBe(2 * one.length - 1);
    expect(both.some((y) => y > mid)).toBe(true);
  });

  it('пара колонок помещается у каждой оси, слушатель не ближе 0,5 м к стене; волновая модель — не больше пяти осей', () => {
    for (const y of systemAxes(zoned, base, true, false)) {
      expect(Math.min(y, room.width - y) - base.speakerMinSide).toBeGreaterThanOrEqual(0.4 - 1e-9);
      expect(Math.min(y, room.width - y)).toBeGreaterThanOrEqual(0.5 - 1e-9);
    }
    const wave = systemAxes(room, base, true, true);
    expect(wave.length).toBeLessThanOrEqual(5);
    expect(wave.some((y) => y > mid) && wave.some((y) => y < mid)).toBe(true);
  });
});

describe('подбор: вне оси комнаты, заданное место, равное расстояние', () => {
  const pairOnly = defaultSources(2, 0);
  const withSub = defaultSources(2, 1);
  const rank = (p: Placement) => p.objScore ?? p.score;
  /** Слушатель на равном расстоянии от колонок, пара симметрична относительно его оси. */
  const expectTriangle = (p: Placement) => {
    const l = posOf(p, 'spkL'), r = posOf(p, 'spkR');
    expect(l.x).toBeCloseTo(r.x, 6);
    expect((l.y + r.y) / 2).toBeCloseTo(p.listener.y, 6);
    expect(dist(p.listener, l)).toBeCloseTo(dist(p.listener, r), 6);
  };

  it('без флажка подбор — по оси комнаты, как раньше', () => {
    const r = optimizePlacement({ room, sources: pairOnly, constraints: goal('dips') });
    for (const p of r.best) expect(p.listener.y).toBe(mid);
  });

  it('с флажком лучший вариант не хуже подбора по оси; слушатель равноудалён от колонок', () => {
    const two = defaultSources(2, 2);
    const sym = optimizePlacement({ room, sources: two, constraints: goal('dips') });
    const asym = optimizePlacement({ room, sources: two, constraints: goal('dips', { asymmetric: true }) });
    expect(rank(asym.best[0])).toBeLessThanOrEqual(rank(sym.best[0]) + 1e-9);
    expect(asym.evaluated).toBeGreaterThan(sym.evaluated);
    for (const p of asym.best) if (p !== asym.baseline) expectTriangle(p);
  });

  it('«каналы дополняют» ищет вне оси комнаты и без флажка: на оси каналы одинаковы', () => {
    const r = optimizePlacement({ room, sources: pairOnly, constraints: goal('complement') });
    const b = r.best[0];
    expect(Math.abs(b.listener.y - mid)).toBeGreaterThan(0.2);
    expectTriangle(b);
    // лучше по своей цели, чем лучший вариант подбора «меньше провалов» по оси комнаты
    const onAxis = optimizePlacement({ room, sources: pairOnly, constraints: goal('dips') }).best[0];
    expect(rank(b)).toBeLessThan(evaluateSetup(room, pairOnly, goal('complement'), setupOf(onAxis)).objScore);
  });

  it('заданное место слушателя: все варианты — с ним, колонки по обе стороны; варианты различаются', () => {
    const at = { x: 3.2, y: 1.6 };
    const r = optimizePlacement({ room, sources: withSub, constraints: goal('dips', { listenerFixed: at }) });
    expect(r.best.length).toBeGreaterThan(1);
    for (const p of [...r.best, r.baseline]) {
      expect([p.listener.x, p.listener.y]).toEqual([at.x, at.y]);
      expectTriangle(p);
    }
    const [a, b] = r.best;
    expect(a.sources.some((s, i) => Math.abs(s.pos.x - b.sources[i].pos.x) >= 0.25 - 1e-9 || Math.abs(s.pos.y - b.sources[i].pos.y) >= 0.25 - 1e-9)).toBe(true);
  });

  it('заданное место вне комнаты или у самой стены — понятная ошибка', () => {
    const run = (at: { x: number; y: number }) => () => optimizePlacement({ room, sources: withSub, constraints: goal('dips', { listenerFixed: at }) });
    expect(run({ x: 9, y: 2 })).toThrow(PlacementError);
    expect(run({ x: 3, y: 0.6 })).toThrow(/слишком близко к боковой стене/);
    expect(run({ x: 0.9, y: 2 })).toThrow(/не помещаются перед слушателем/);
  });

  it('«равное расстояние»: расстояния до всех источников в пределах допуска', () => {
    const c = goal('dips', { equalDistance: true, subZone: 'anywhere' });
    const r = optimizePlacement({ room, sources: withSub, constraints: c });
    for (const p of r.best) {
      if (p === r.baseline) continue;
      const ds = p.sources.map((s) => dist(p.listener, s.pos));
      expect(Math.max(...ds) - Math.min(...ds)).toBeLessThanOrEqual(EQUAL_DIST_TOL + 1e-9);
    }
    // без условия лучший вариант не хуже
    const free = optimizePlacement({ room, sources: withSub, constraints: goal('dips', { subZone: 'anywhere' }) });
    expect(rank(free.best[0])).toBeLessThanOrEqual(rank(r.best[0]) + 1e-9);
  });

  it('«равное расстояние» невыполнимо — ошибка с советом, а не случайный вариант', () => {
    // длинная комната, сабвуфер только в углах: до углов заметно дальше, чем до колонок
    const long: Room = { ...room, depth: 8, width: 3 };
    const c: Constraints = { ...defaultConstraints(long), objective: { id: 'dips' }, equalDistance: true, subZone: 'corners', listenerMinX: 3.8, listenerMaxX: 4.2 };
    expect(() => optimizePlacement({ room: long, sources: withSub, constraints: c })).toThrow(/на равном расстоянии/);
  });

  it('цель по каналам без пары колонок: подбор идёт, в заметках сказано, по какой цели', () => {
    const mono = defaultSources(1, 1);
    const r = optimizePlacement({ room, sources: mono, constraints: goal('match') });
    expect(r.notes.some((n) => n.includes('пары колонок в системе нет'))).toBe(true);
    expect(rank(r.best[0])).toBe(rank(optimizePlacement({ room, sources: mono, constraints: goal('dips') }).best[0]));
  });
});

describe('настройки поиска в проекте', () => {
  it('сохраняются и читаются; мусор отбрасывается', () => {
    const p = newProject();
    p.constraints = { ...p.constraints, asymmetric: true, equalDistance: true, listenerFixed: { x: 2.5, y: 1.5 } };
    const back = normalizeProject(JSON.parse(serializeProject(p)).project);
    expect(back.constraints).toMatchObject({ asymmetric: true, equalDistance: true, listenerFixed: { x: 2.5, y: 1.5 } });
    const raw = JSON.parse(serializeProject(p)).project;
    raw.constraints = { ...raw.constraints, asymmetric: 'yes', equalDistance: 1, listenerFixed: { x: 'a', y: 2 } };
    const bad = normalizeProject(raw).constraints;
    expect(bad.asymmetric).toBeUndefined();
    expect(bad.equalDistance).toBeUndefined();
    expect(bad.listenerFixed).toBeUndefined();
  });

  it('заданное место слушателя остаётся внутри комнаты после смены размеров', () => {
    const c: Constraints = { ...base, listenerFixed: { x: 4.5, y: 3.6 } };
    const small: Room = { ...room, depth: 3.5, width: 3 };
    expect(fitConstraints(c, small).listenerFixed).toEqual({ x: 3.3, y: 2.5 });
    const same = { ...base, listenerFixed: { x: 2, y: 2 } };
    expect(fitConstraints(same, room)).toBe(same);
  });
});
