import type { Constraints, Placement, PlacementResult, Room, SourceSpec, SubSetting, Vec3 } from './types';
import { PlacementError } from './types';
import { logFreqs, db20 } from './frequency';
import { receiverKernel, applyKernel, modeShapes, type Kernel } from './response';
import { flatnessScore, ROBUST_LISTENER_SHIFT, ROBUST_SOURCE_SHIFT } from './metric';
import { isChannelGoal, makeChannelScorer, makeScorer, objectivePpo } from './objective';
import { deepPlan } from './deepBass';
import { evalPpo, gridPpo, type Precision } from './precision';
import {
  MIN_LISTEN_DIST, channelPlan, clampToRoom, evaluateSetup, filterSet, leftHalf, makeCtx, objectiveSys, receiverSet, seatAllowed,
  sourceAllowed, speakerPenalties, sumPenalties, type EvalCtx, type Spectrum,
} from './system';
import { isWave } from './geometry';
import { speedOfSound } from './physics';
import { waveSpectra } from './acoustics';

export interface PlacementInput {
  room: Room;
  sources: SourceSpec[];
  constraints: Constraints;
  /** Точность расчёта (026): сетка частот поиска и итоговой оценки. Нет — стандартная. */
  precision?: Precision;
}

const EPS = 1e-9;

/** Наименьший полуразнос стереопары, м. */
const MIN_HALF = 0.4;
/** Шаг осей системы поперёк комнаты при поиске вне оси комнаты (060), м. */
const AXIS_STEP = 0.3;
/** «Равное расстояние» (060): расстояния от слушателя до источников различаются не больше чем на столько, м (≈ 0,7 мс). */
export const EQUAL_DIST_TOL = 0.25;
/** При заданном месте слушателя (060) — сколько лучших мест колонок идёт в варианты. */
const FIXED_POOL = 8;

const dist3 = (a: Vec3, b: Vec3) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);

// ---------- Кандидаты ----------

export function range(lo: number, hi: number, step: number): number[] {
  const out: number[] = [];
  if (hi < lo - EPS) return out;
  const n = Math.floor((hi - lo) / step + EPS);
  for (let i = 0; i <= n; i++) out.push(round(lo + i * step));
  return out;
}
const round = (v: number) => Math.round(v * 1e6) / 1e6;

interface SpeakerCfg {
  x: number;
  half: number; // полуразнос; 0 для моно
}

/** Точки колонок: пара — симметрично относительно оси системы axis (без 060 — ось комнаты), одна — на оси. */
function speakerPoints(cfg: SpeakerCfg, axis: number, h: number): Vec3[] {
  if (cfg.half === 0) return [{ x: cfg.x, y: axis, z: h }];
  return [
    { x: cfg.x, y: round(axis - cfg.half), z: h },
    { x: cfg.x, y: round(axis + cfg.half), z: h },
  ];
}

/** Кандидаты положения сабвуфера по зоне «углы / вдоль стен / где угодно», без запретных зон. */
export function subCandidates(room: Room, c: Constraints, h: number, step = 0.25): Vec3[] {
  const g = c.subWallGap;
  const X = room.depth;
  const Y = room.width;
  const pts: Vec3[] = [];
  const add = (x: number, y: number) => {
    const p = { x: round(x), y: round(y), z: h };
    if (!sourceAllowed(room, p)) return;
    if (!pts.some((q) => Math.abs(q.x - p.x) < 1e-6 && Math.abs(q.y - p.y) < 1e-6)) pts.push(p);
  };
  // углы — первыми (детерминированный порядок)
  add(g, g); add(g, Y - g); add(X - g, g); add(X - g, Y - g);
  if (c.subZone === 'corners') return pts;
  for (const x of range(g, X - g, step)) { add(x, g); add(x, Y - g); }
  for (const y of range(g, Y - g, step)) { add(g, y); add(X - g, y); }
  if (c.subZone === 'anywhere') {
    for (const x of range(0.5, X - 0.5, step * 2))
      for (const y of range(0.5, Y - 0.5, step * 2)) {
        const inListenerZone = x >= c.listenerMinX - 0.3 && x <= c.listenerMaxX + 0.3 && Math.abs(y - Y / 2) < 0.6;
        if (!inListenerZone) add(x, y);
      }
  }
  return pts;
}

/**
 * Оси системы — линии «слушатель — середина между колонками» поперёк комнаты (060): первая — ось комнаты, остальные —
 * по сторонам от неё. Пара колонок должна помещаться у оси, слушатель — не ближе 0,5 м к боковой стене.
 * Прямоугольная модель без запретных зон зеркальна относительно оси комнаты (затухание — у моды, а не у точки):
 * сдвиг вправо даёт то же, что сдвиг влево, поэтому перебирается одна сторона — левая. С зонами — обе.
 * Волновая модель: не больше пяти осей (по обе стороны) — каждое место слушателя там отдельный расчёт.
 */
export function systemAxes(room: Room, c: Constraints, pair: boolean, wave: boolean): number[] {
  const mid = room.width / 2;
  const reach = Math.min(mid - c.speakerMinSide - (pair ? MIN_HALF : 0), mid - 0.5);
  const step = wave ? Math.max(AXIS_STEP, round(reach / 2)) : AXIS_STEP;
  const oneSide = !wave && !(room.zones ?? []).length;
  const out = [mid];
  for (let k = 1; k * step <= reach + EPS; k++) {
    out.push(round(mid - k * step));
    if (!oneSide) out.push(round(mid + k * step));
  }
  return out;
}

/** Место слушателя при поиске: y — ось системы. */
interface Seat { x: number; y: number }

/** Места слушателя: заданное (060) или зона по глубине на каждой оси системы. */
function listenerSeats(room: Room, c: Constraints, axes: number[]): Seat[] {
  const ok = (x: number, y: number) => {
    if (x <= 0 || x >= room.depth) return false;
    const { pts } = receiverSet(room, c, { x, y, z: c.earHeight });
    const seats = (c.seats?.count ?? 1) > 1 ? pts : [pts[0]];
    return seats.every((p) => seatAllowed(room, p));
  };
  const at = c.listenerFixed;
  if (at) return ok(at.x, at.y) ? [{ x: at.x, y: at.y }] : [];
  const len = c.listenerMaxX - c.listenerMinX;
  const wave = isWave(room);
  const xs = (parts: number, min: number) => range(c.listenerMinX, c.listenerMaxX, Math.max(min, Math.ceil((len / parts) * 20) / 20));
  // волновая модель: каждое место слушателя — отдельный расчёт, поэтому шаг крупнее
  const out = (wave ? xs(12, 0.25) : xs(30, 0.05)).filter((x) => ok(x, axes[0])).map((x) => ({ x, y: axes[0] }));
  // 060: вне оси комнаты шаг по глубине вдвое крупнее — осей много
  for (const y of axes.slice(1)) for (const x of wave ? xs(6, 0.25) : xs(15, 0.1)) if (ok(x, y)) out.push({ x, y });
  return out;
}

function validate(input: PlacementInput) {
  const { room, sources, constraints: c } = input;
  const spk = sources.filter((s) => s.kind === 'speaker');
  const subs = sources.filter((s) => s.kind === 'sub');
  if (spk.length > 2 || subs.length > 4 || spk.length + subs.length === 0) {
    throw new PlacementError('Нужно от 1 до 2 колонок и от 0 до 4 сабвуферов (хотя бы один источник).');
  }
  const at = c.listenerFixed;
  if (at) {
    // 060: место слушателя задано — зона слушателя не читается
    if (!(at.x > 0.1 && at.x < room.depth - 0.1 && at.y >= 0.5 - EPS && at.y <= room.width - 0.5 + EPS)) {
      throw new PlacementError('Заданное место слушателя — вне комнаты или ближе 0,5 м к боковой стене.');
    }
    if (spk.length === 2 && Math.min(at.y, room.width - at.y) - c.speakerMinSide < MIN_HALF - EPS) {
      throw new PlacementError('Заданное место слушателя слишком близко к боковой стене: пара колонок не помещается по обе стороны от него.');
    }
  } else if (c.listenerMinX >= c.listenerMaxX || c.listenerMinX <= 0 || c.listenerMaxX >= room.depth) {
    throw new PlacementError('Между границами не остаётся места для слушателя: расстояния от передней и от задней стены в сумме должны быть меньше глубины комнаты.');
  }
  if (spk.length) {
    if (c.speakerMinFront + MIN_LISTEN_DIST > (at ? at.x : c.listenerMaxX) + EPS) {
      throw new PlacementError(
        'Колонки не помещаются перед слушателем: уменьшите отступ колонок от передней стены ' +
          'или сдвиньте зону слушателя дальше (нужно не меньше 1 м между ними).',
      );
    }
    if (spk.length === 2 && room.width / 2 - c.speakerMinSide < MIN_HALF - EPS) {
      throw new PlacementError('Комната слишком узкая для стерео-пары при заданном отступе от боковых стен.');
    }
  }
}

/** Ошибка в системе или границах поиска — тем же текстом, что при подборе; нет ошибки — null (061: проверка до расчёта). */
export function placementInputError(input: PlacementInput): string | null {
  try {
    validate(input);
    return null;
  } catch (e) {
    if (e instanceof PlacementError) return e.message;
    throw e;
  }
}

// ---------- Базовый вариант ----------

/** at — заданное место слушателя (060, только автоподбор): базовая расстановка строится вокруг него, колонки — по обе стороны. */
export function baselinePositions(room: Room, sources: SourceSpec[], c: Constraints, at?: { x: number; y: number } | null): { listener: Vec3; positions: Record<string, Vec3> } {
  const listenerX = at ? at.x : Math.min(c.listenerMaxX, Math.max(c.listenerMinX, 0.38 * room.depth));
  const axis = at ? at.y : room.width / 2;
  const half = at ? Math.min(room.width / 4, Math.min(axis, room.width - axis) - c.speakerMinSide) : 0;
  const positions: Record<string, Vec3> = {};
  const g = c.subWallGap;
  const corners = [[g, g], [g, room.width - g], [room.depth - g, g], [room.depth - g, room.width - g]];
  const spkX = Math.max(c.speakerMinFront, Math.min(0.5, listenerX - MIN_LISTEN_DIST));
  let subIdx = 0;
  for (const s of sources) {
    if (s.id === 'spkC') positions[s.id] = { x: spkX, y: axis, z: s.height };
    else if (s.id === 'spkL') positions[s.id] = { x: spkX, y: at ? round(axis - half) : Math.max(c.speakerMinSide, room.width / 4), z: s.height };
    else if (s.id === 'spkR') positions[s.id] = { x: spkX, y: at ? round(axis + half) : Math.min(room.width - c.speakerMinSide, (3 * room.width) / 4), z: s.height };
    else {
      const [x, y] = corners[subIdx++ % 4];
      positions[s.id] = { x, y, z: s.height };
    }
  }
  return { listener: { x: listenerX, y: axis, z: c.earHeight }, positions };
}

function toPlacement(ctx: EvalCtx, sources: SourceSpec[], c: Constraints, listener: Vec3, positions: Record<string, Vec3>, subSettings: Record<string, SubSetting> = {}, ppo = 24): Placement {
  const e = evaluateSetup(ctx.room, sources, c, { listener, positions, subSettings, crossoverHz: null }, { ctx, ppo, chart: true });
  const single = (c.seats?.count ?? 1) <= 1;
  const others = e.perReceiver.slice(1);
  return {
    listener,
    seats: e.seats,
    sources: sources.map((s) => ({ id: s.id, pos: positions[s.id] })),
    score: e.score,
    objScore: e.objScore,
    scoreCenter: e.perReceiver[0],
    // волновая модель при одном месте считает только центр — соседних точек нет
    scoreSeats: single ? (others.length >= 2 ? (others[0] + others[1]) / 2 : e.perReceiver[0]) : e.perReceiver.reduce((a, b) => a + b, 0) / e.perReceiver.length,
    penalties: e.penalties,
    angleDeg: e.angleDeg,
    response: e.response,
    ...(e.chart ? { chart: e.chart } : {}),
    ...(e.low ? { low: e.low } : {}),
  };
}

/** Базовый вариант: сабвуфер в переднем углу, колонки на ¼ ширины, слушатель на 38 % глубины. */
export function baselinePlacement(room: Room, sources: SourceSpec[], c: Constraints, ppo = 24): Placement {
  const ctx = makeCtx(room, sources);
  const b = baselinePositions(room, sources, c);
  return toPlacement(ctx, sources, c, b.listener, b.positions, {}, ppo);
}

/** Оценка произвольного варианта (например, расстановки пользователя) без регулировок. */
export function evaluatePlacement(room: Room, sources: SourceSpec[], c: Constraints, listener: Vec3, positions: Record<string, Vec3>, ppo = 24): Placement {
  return toPlacement(makeCtx(room, sources), sources, c, listener, positions, {}, ppo);
}

// ---------- Поиск ----------

interface Found {
  score: number;
  listener: Vec3;
  positions: Record<string, Vec3>;
}

/**
 * Перебор расстановок на дискретной сетке (research R8). Детерминирован.
 * onProgress получает долю выполненной работы 0…1.
 */
/** Сколько лучших мест колонок перебирать вместе с местами сабвуферов. */
const SPK_POOL = 8;

/** Параметры поиска для проверок: сколько вариантов колонок брать в перебор с сабвуферами и шаг сетки частот. */
export interface SearchTuning {
  spkPool?: number;
  ppo?: number;
  /** Сетка итоговой оценки вариантов (и их графиков), точек на октаву. */
  finalPpo?: number;
}

export function optimizePlacement(input: PlacementInput, onProgress?: (p: number) => void, tuning: SearchTuning = {}): PlacementResult {
  const t0 = Date.now();
  validate(input);
  const { room, sources, constraints: c } = input;
  const ctx = makeCtx(room, sources);
  const { pm } = ctx;
  const wave = isWave(room);
  // волновая модель: поиск на более грубой сетке (≤ 180 Гц), итог — на полной
  const searchFMax = 180;
  if (wave && ctx.fLo >= searchFMax / 1.08 / 1.2) {
    throw new PlacementError('Источники играют только выше 140 Гц — в комнате со смежными помещениями или скосом автоподбор по басу для них не работает. Расставьте вручную.');
  }
  // «Глубже низ» (044): сетка от частоты цели, спад сабвуферов по паспорту
  const plan = deepPlan(sources, c.objective);
  const freqs = logFreqs(plan ? plan.fT : ctx.fLo, wave ? Math.min(ctx.fHi, searchFMax / 1.08) : ctx.fHi, tuning.ppo ?? gridPpo(input.precision, c.objective));
  // итоговые варианты оцениваются и упорядочиваются на сетке графика: на сетке поиска порядок близких вариантов бывает неверным
  const finalPpo = tuning.finalPpo ?? evalPpo(input.precision);
  const nF = freqs.length;
  const { filt, target } = filterSet(sources, freqs, undefined, undefined, c.houseCurve, plan);
  // оценка по цели подбора (ровный бас, меньше провалов внизу, моды…)
  const scoreFn = makeScorer(freqs, c.objective, room, objectiveSys(room, c), plan);

  const spkSpecs = sources.filter((s) => s.kind === 'speaker');
  const subSpecs = sources.filter((s) => s.kind === 'sub');
  const spkIds = spkSpecs.map((s) => s.id);
  // Целевая кривая только колонок и полоса, где они влияют на НЧ-оценку. Без подъёма низа (043): его дают сабвуферы,
  // а с подъёмом в полосе одних колонок предотбор отбрасывал лучшие места (5 × 4 м, +6 дБ: 5,08 дБ против 4,63 дБ)
  const spkTarget = (() => {
    const re = new Float64Array(nF);
    const im = new Float64Array(nF);
    for (const id of spkIds) for (let i = 0; i < nF; i++) { re[i] += filt[id].re[i]; im[i] += filt[id].im[i]; }
    return Array.from(re, (r, i) => db20(Math.hypot(r, im[i])));
  })();
  const spkLow = spkSpecs.length ? Math.min(...spkSpecs.map((s) => s.fLow)) : Infinity;
  const spkBandStart = freqs.findIndex((f) => f >= spkLow * 0.7);
  const spkBandOk = subSpecs.length > 0 && spkBandStart >= 0 && nF - spkBandStart >= 6;

  const fixed = c.listenerFixed ?? null;
  const pair = spkSpecs.length === 2;
  // 060: поиск вне оси комнаты — по флажку и всегда при цели «каналы дополняют друг друга» с парой колонок
  // (на оси комнаты колонки пары звучат одинаково)
  const asym = !fixed && (!!c.asymmetric || (c.objective?.id === 'complement' && pair));
  const axes = fixed ? [fixed.y] : asym ? systemAxes(room, c, pair, wave) : [room.width / 2];

  // места сабвуферов общие, а отклик каждого считается на его высоте; под скосом место проверяется по самому высокому
  const subH = subSpecs.length ? Math.max(...subSpecs.map((s) => s.height)) : 0.3;
  const subPts = subSpecs.length ? subCandidates(room, c, subH) : [];
  const subHs = [...new Set(subSpecs.map((s) => s.height))];
  const subLevel = subSpecs.map((s) => subHs.indexOf(s.height));
  const subPsi = wave ? [] : subHs.map((h) => subPts.map((p) => modeShapes(pm, { ...p, z: h })));

  // Кандидаты колонок (вне запретных зон) — свои для каждой оси системы: пара стоит симметрично относительно неё
  const spkH = spkSpecs[0]?.height ?? 1;
  const xsAll = range(c.speakerMinFront, Math.max(c.speakerMinFront, 0.45 * room.depth), 0.1);
  interface AxisSet {
    cfgs: SpeakerCfg[];
    pts: Vec3[][];
    psi: Float64Array[][];
    /** волновая модель: все точки-кандидаты одним списком — колонки (offset[i] — первая точка расстановки i), затем сабвуферы */
    offset: number[];
    all: Vec3[];
    subOffset: number;
  }
  const axisSets = new Map<number, AxisSet>();
  const axisSet = (axis: number): AxisSet => {
    const known = axisSets.get(axis);
    if (known) return known;
    const halves = pair ? range(MIN_HALF, Math.min(axis, room.width - axis) - c.speakerMinSide, 0.1) : [0];
    const cfgs: SpeakerCfg[] = [];
    for (const x of xsAll)
      for (const half of halves) {
        const cfg = { x, half };
        if (speakerPoints(cfg, axis, spkH).every((p) => sourceAllowed(room, p))) cfgs.push(cfg);
      }
    const pts = cfgs.map((cfg) => speakerPoints(cfg, axis, spkH));
    const psi = wave ? [] : pts.map((ps) => ps.map((p) => modeShapes(pm, p)));
    const offset: number[] = [];
    const all: Vec3[] = [];
    pts.forEach((ps) => { offset.push(all.length); all.push(...ps); });
    const subOffset = all.length;
    for (const h of subHs) all.push(...subPts.map((p) => ({ ...p, z: h })));
    const set = { cfgs, pts, psi, offset, all, subOffset };
    axisSets.set(axis, set);
    return set;
  };
  if (spkSpecs.length && axes.every((a) => !axisSet(a).cfgs.length)) {
    throw new PlacementError('Все допустимые места колонок заняты запретными зонами — уменьшите зоны у передней стены.');
  }
  if (subSpecs.length && subPts.length < subSpecs.length) {
    throw new PlacementError('Для сабвуферов не осталось мест вне запретных зон — расширьте зону сабвуфера или уменьшите зоны.');
  }

  const seats = listenerSeats(room, c, axes);
  if (!seats.length) {
    throw new PlacementError(fixed
      ? 'Заданное место слушателя попадает в запретную зону или под скос потолка — поправьте место или зоны.'
      : 'В зоне слушателя все места попадают в запретные зоны — поправьте зоны или зону слушателя.');
  }
  const found: Found[] = [];
  let evaluated = 0;

  type Resp = Spectrum;
  const withFilter = (h: [Float64Array, Float64Array], id: string): Resp => {
    const f = filt[id];
    const re = new Float64Array(nF);
    const im = new Float64Array(nF);
    for (let j = 0; j < nF; j++) {
      re[j] = h[0][j] * f.re[j] - h[1][j] * f.im[j];
      im[j] = h[0][j] * f.im[j] + h[1][j] * f.re[j];
    }
    return { re, im };
  };
  const addInto = (acc: Resp, r: Resp) => {
    for (let j = 0; j < nF; j++) { acc.re[j] += r.re[j]; acc.im[j] += r.im[j]; }
  };
  const toDb = (r: Resp, from = 0) => {
    const out = new Float64Array(nF - from);
    for (let j = from; j < nF; j++) out[j - from] = 10 * Math.log10(Math.max(r.re[j] * r.re[j] + r.im[j] * r.im[j], 1e-24));
    return out;
  };

  // 060: цели по каналам — канал это своя колонка и сабвуферы своей стороны (при чётном их числе, иначе — все);
  // без пары колонок и без чётного числа сабвуферов оценивается сумма
  const chan = channelPlan(sources, c, freqs);
  const subIds = subSpecs.map((s) => s.id);
  /** Цели каналов для деления сабвуферов: left — номера сабвуферов левого канала, null — сабвуферы общие. */
  const chanTargets = (left: number[] | null) => chan!.targets(
    [...(chan!.pair ? [spkIds[0]] : []), ...(left ? subIds.filter((_, k) => left.includes(k)) : [])],
    [...(chan!.pair ? [spkIds[1]] : []), ...(left ? subIds.filter((_, k) => !left.includes(k)) : [])],
  );
  // предотбор колонок при сабвуферах — в полосе одних колонок: каналы там — сами колонки
  const chanBand = chan?.pair && spkBandOk ? {
    score: makeChannelScorer(freqs.slice(spkBandStart), c.objective)!,
    targets: spkIds.map((id) => Array.from(filt[id].re, (r, i) => db20(Math.hypot(r, filt[id].im[i]))).slice(spkBandStart)),
    target: spkTarget.slice(spkBandStart),
  } : null;

  seats.forEach((seat, li) => {
    const listener = { x: seat.x, y: seat.y, z: c.earHeight };
    const { cfgs, pts: cfgPts, psi: cfgPsi, offset: cfgOffset, all: allPts, subOffset } = axisSet(seat.y);
    const { pts: rcv, weights } = receiverSet(room, c, listener);
    const nR = rcv.length;
    const kernels: Kernel[] = wave ? [] : rcv.map((r) => receiverKernel(pm, r, freqs));
    const waveResp = wave
      ? rcv.map((r, ri) => waveSpectra(room, searchFMax, r, allPts, freqs, onProgress && ((v) => onProgress((li + (ri + v) / nR) / seats.length))))
      : [];
    /** Отклик точки-кандидата (индекс в allPts) в приёмнике r. */
    const respAt = (r: number, idx: number, psi?: Float64Array): [Float64Array, Float64Array] => {
      if (wave) { const sp = waveResp[r][idx]; return [sp.re, sp.im]; }
      return applyKernel(kernels[r], psi!);
    };
    // колонки в своей полосе (предотбор при сабвуферах) — по ровности; без сабвуферов — по цели подбора
    const weighted = (rs: Resp[], tgt: number[], from = 0) => {
      const t = from ? tgt.slice(from) : tgt;
      const fn = from ? flatnessScore : scoreFn;
      let s = 0;
      for (let r = 0; r < nR; r++) s += weights[r] * fn(toDb(rs[r], from), t);
      return s;
    };
    const okCfg = cfgs.map((cfg, i) => ({ cfg, i })).filter(({ cfg }) => seat.x - cfg.x >= MIN_LISTEN_DIST - EPS);
    if (spkSpecs.length && okCfg.length === 0) return;

    // Этап 1: колонки
    /** parts — отклик каждой колонки отдельно (только для целей по каналам); dist — расстояние от слушателя, м. */
    type SpkEval = { idx: number; resp: Resp[]; parts?: Resp[][]; pen: number; rank: number; dist: number };
    const spkEvals: SpkEval[] = [];
    if (spkSpecs.length) {
      for (const { i } of okCfg) {
        const parts: Resp[][] = spkIds.map(() => []);
        const resp = rcv.map((_, r) => {
          const acc: Resp = { re: new Float64Array(nF), im: new Float64Array(nF) };
          cfgPts[i].forEach((_p, si) => {
            const one = withFilter(respAt(r, cfgOffset[i] + si, cfgPsi[i]?.[si]), spkIds[si]);
            if (chan) parts[si][r] = one;
            addInto(acc, one);
          });
          return acc;
        });
        const pen = sumPenalties(speakerPenalties(ctx, listener, cfgPts[i]).penalties);
        let rank = pen;
        if (!subSpecs.length) {
          if (chan) {
            const t = chanTargets(null);
            for (let r = 0; r < nR; r++) rank += weights[r] * chan.score(toDb(parts[0][r]), toDb(parts[1][r]), t.targetL, t.targetR, toDb(resp[r]), target);
          } else rank += weighted(resp, target);
        } else if (chanBand) {
          for (let r = 0; r < nR; r++) {
            rank += weights[r] * chanBand.score(
              toDb(parts[0][r], spkBandStart), toDb(parts[1][r], spkBandStart), chanBand.targets[0], chanBand.targets[1],
              toDb(resp[r], spkBandStart), chanBand.target,
            );
          }
        } else if (spkBandOk) rank += weighted(resp, spkTarget, spkBandStart);
        spkEvals.push({ idx: i, resp, ...(chan ? { parts } : {}), pen, rank, dist: dist3(listener, cfgPts[i][0]) });
        evaluated++;
      }
      spkEvals.sort((a, b) => a.rank - b.rank);
    }

    const recordFound = (score: number, se: SpkEval | null, subs: number[]) => {
      const positions: Record<string, Vec3> = {};
      if (se) cfgPts[se.idx].forEach((p, k) => (positions[spkIds[k]] = p));
      // у каждого сабвуфера — своя высота
      subs.forEach((pi, k) => (positions[subSpecs[k].id] = { ...subPts[pi], z: subSpecs[k].height }));
      found.push({ score, listener, positions });
    };

    if (!subSpecs.length) {
      // при заданном месте слушателя варианты — разные места колонок, иначе — лучшее место колонок у каждого места слушателя
      for (const se of spkEvals.slice(0, fixed ? FIXED_POOL : 1)) recordFound(se.rank, se, []);
      onProgress?.((li + 1) / seats.length);
      return;
    }

    const subResp: Resp[][][] = subSpecs.map((s, k) =>
      subPts.map((_, pi) => rcv.map((_r, r) => withFilter(respAt(r, subOffset + subLevel[k] * subPts.length + pi, subPsi[subLevel[k]]?.[pi]), s.id))),
    );

    // 060: какие места сабвуферов годятся этому слушателю. Вне оси комнаты общий список мест не знает, где слушатель, —
    // место ближе 0,6 м к нему не годится; «равное расстояние» — расстояния до всех источников в пределах допуска
    const offAxis = Math.abs(seat.y - room.width / 2) > EPS;
    const tooNear = offAxis ? subPts.map((p) => Math.hypot(p.x - seat.x, p.y - seat.y) < 0.6) : null;
    const equal = !!c.equalDistance;
    const subDist = equal ? subHs.map((h) => subPts.map((p) => dist3(listener, { ...p, z: h }))) : [];
    const comboOk = (se: SpkEval | null, subs: number[]) => {
      if (!tooNear && !equal) return true;
      let lo = se && equal ? se.dist : Infinity, hi = se && equal ? se.dist : -Infinity;
      for (let k = 0; k < subs.length; k++) {
        if (tooNear?.[subs[k]]) return false;
        if (equal) { const d = subDist[subLevel[k]][subs[k]]; if (d < lo) lo = d; if (d > hi) hi = d; }
      }
      return !equal || hi - lo <= EQUAL_DIST_TOL + EPS;
    };

    // пул колонок для перебора с сабвуферами: 8 лучших по ровности в своей полосе. Проверка полным перебором
    // (3 комнаты, 1–2 сабвуфера, все цели; оценка на сетке 1/96 октавы): при 3–4 терялось до 0,95 дБ, при 8 — ≤ 0,18 дБ
    const top = spkSpecs.length ? spkEvals.slice(0, tuning.spkPool ?? SPK_POOL) : [null];
    let bestScore = Infinity;
    let bestSe: SpkEval | null = null;
    let bestSubs: number[] = [];

    const accRe = new Float64Array(nF);
    const accIm = new Float64Array(nF);
    const dev = new Float64Array(nF);
    const devL = new Float64Array(nF);
    const devR = new Float64Array(nF);
    const lRe = new Float64Array(nF), lIm = new Float64Array(nF);
    const rRe = new Float64Array(nF), rIm = new Float64Array(nF);
    const levelOf = (base: Resp | null, out: Float64Array, sRe = accRe, sIm = accIm) => {
      for (let j = 0; j < nF; j++) {
        const re = sRe[j] + (base ? base.re[j] : 0), im = sIm[j] + (base ? base.im[j] : 0);
        out[j] = 10 * Math.log10(Math.max(re * re + im * im, 1e-24));
      }
    };
    const evalCombo = (se: SpkEval | null, subs: number[]) => {
      evaluated++;
      let total = se ? se.pen : 0;
      // 060: сабвуферы делятся между каналами по месту — только когда расставлены все и их чётное число;
      // иначе (нечётное число, неполное сочетание при переборе) они общие для обоих каналов
      const left = chan?.subsSplit && subs.length === subSpecs.length ? leftHalf(subs.map((pi) => subPts[pi].y)) : null;
      const goals = chan ? chanTargets(left) : null;
      for (let r = 0; r < nR; r++) {
        if (chan && goals) {
          accRe.fill(0); accIm.fill(0);
          if (left) { lRe.fill(0); lIm.fill(0); rRe.fill(0); rIm.fill(0); }
          for (let k = 0; k < subs.length; k++) {
            const sr = subResp[k][subs[k]][r];
            for (let j = 0; j < nF; j++) { accRe[j] += sr.re[j]; accIm[j] += sr.im[j]; }
            if (left) {
              const oRe = left.includes(k) ? lRe : rRe, oIm = left.includes(k) ? lIm : rIm;
              for (let j = 0; j < nF; j++) { oRe[j] += sr.re[j]; oIm[j] += sr.im[j]; }
            }
          }
          // колонки: пара — каждая в своём канале, одна — в обоих
          const baseL = se ? (chan.pair ? se.parts![0][r] : se.resp[r]) : null;
          const baseR = se ? (chan.pair ? se.parts![1][r] : se.resp[r]) : null;
          levelOf(se ? se.resp[r] : null, dev);
          if (left) { levelOf(baseL, devL, lRe, lIm); levelOf(baseR, devR, rRe, rIm); } else { levelOf(baseL, devL); levelOf(baseR, devR); }
          total += weights[r] * chan.score(devL, devR, goals.targetL, goals.targetR, dev, target);
          continue;
        }
        if (se) { accRe.set(se.resp[r].re); accIm.set(se.resp[r].im); } else { accRe.fill(0); accIm.fill(0); }
        for (let k = 0; k < subs.length; k++) {
          const sr = subResp[k][subs[k]][r];
          for (let j = 0; j < nF; j++) { accRe[j] += sr.re[j]; accIm[j] += sr.im[j]; }
        }
        for (let j = 0; j < nF; j++) dev[j] = 10 * Math.log10(Math.max(accRe[j] * accRe[j] + accIm[j] * accIm[j], 1e-24));
        total += weights[r] * scoreFn(dev, target);
      }
      return total;
    };
    const findPt = (x: number, y: number) =>
      subPts.findIndex((q) => Math.abs(q.x - x) < 1e-6 && Math.abs(q.y - y) < 1e-6);

    // лучшее сочетание сабвуферов для каждого места колонок из пула
    const perSe: { score: number; se: SpkEval | null; subs: number[] }[] = [];
    for (const se of top) {
      const n = subSpecs.length;
      let seScore = Infinity;
      let seSubs: number[] = [];
      if (n === 1) {
        for (let a = 0; a < subPts.length; a++) {
          if (!comboOk(se, [a])) continue;
          const s = evalCombo(se, [a]);
          if (s < seScore) { seScore = s; seSubs = [a]; }
        }
      } else if (n === 2) {
        // одиночные места — только те, что годятся сами (слишком близко к слушателю — нет); расстояния сверяются у пары
        const singles = subPts.map((_, a) => a).filter((a) => !tooNear?.[a]).map((a) => ({ a, s: evalCombo(se, [a]) })).sort((p, q) => p.s - q.s);
        const pool = singles.slice(0, 24).map((x) => x.a);
        const seen = new Set<string>();
        const pairList: [number, number][] = [];
        const addPair = (a: number, b: number) => {
          if (a < 0 || b < 0 || a === b) return;
          const key = a < b ? `${a},${b}` : `${b},${a}`;
          if (seen.has(key)) return;
          seen.add(key);
          pairList.push(a < b ? [a, b] : [b, a]);
        };
        for (let i = 0; i < pool.length; i++) for (let j = i + 1; j < pool.length; j++) addPair(pool[i], pool[j]);
        subPts.forEach((p, a) => {
          addPair(a, findPt(p.x, room.width - p.y));
          addPair(a, findPt(room.depth - p.x, p.y));
        });
        for (const [a, b] of pairList) {
          if (!comboOk(se, [a, b])) continue;
          const s = evalCombo(se, [a, b]);
          if (s < seScore) { seScore = s; seSubs = [a, b]; }
        }
      } else {
        const chosen: number[] = [];
        for (let k = 0; k < n; k++) {
          let bS = Infinity;
          let bI = -1;
          for (let a = 0; a < subPts.length; a++) {
            if (chosen.includes(a) || !comboOk(se, [...chosen, a])) continue;
            const s = evalCombo(se, [...chosen, a]);
            if (s < bS) { bS = s; bI = a; }
          }
          if (bI < 0) break;
          chosen.push(bI);
        }
        if (chosen.length === n) {
          for (let k = 0; k < n; k++) {
            let bS = evalCombo(se, chosen);
            for (let a = 0; a < subPts.length; a++) {
              if (chosen.includes(a)) continue;
              const trial = chosen.slice();
              trial[k] = a;
              if (!comboOk(se, trial)) continue;
              const s = evalCombo(se, trial);
              if (s < bS) { bS = s; chosen[k] = a; }
            }
          }
          seScore = evalCombo(se, chosen);
          seSubs = chosen.slice();
        }
      }
      if (seScore < Infinity) perSe.push({ score: seScore, se, subs: seSubs });
      if (seScore < bestScore) { bestScore = seScore; bestSe = se; bestSubs = seSubs; }
    }
    // при заданном месте слушателя варианты — лучшие сочетания для разных мест колонок, иначе — одно лучшее на место слушателя
    if (fixed) for (const v of perSe) recordFound(v.score, v.se, v.subs);
    else if (bestScore < Infinity) recordFound(bestScore, bestSe, bestSubs);
    onProgress?.((li + 1) / seats.length);
  });

  if (!found.length) {
    throw new PlacementError(c.equalDistance && subSpecs.length
      ? `Нет мест сабвуфера на равном расстоянии от слушателя (в пределах ${EQUAL_DIST_TOL * 100} см): расширьте зону сабвуфера до «Где угодно» или выключите «Равное расстояние».`
      : 'Не удалось подобрать ни одного варианта: ослабьте ограничения расстановки.');
  }

  const base = baselinePositions(room, sources, c, fixed);
  const baseline = toPlacement(ctx, sources, c, base.listener, base.positions, {}, finalPpo);

  found.sort((a, b) => a.score - b.score);
  const shortlist = found.slice(0, wave ? 4 : 8).map((f) => toPlacement(ctx, sources, c, f.listener, f.positions, {}, finalPpo));
  // базовая расстановка показывается для сравнения всегда, но в «лучшие» попадает, только если сама не нарушает
  // ограничений: источники вне запретных зон, слушатель там, где можно сидеть
  const baseOk = Object.values(base.positions).every((p) => sourceAllowed(room, p))
    && (() => { const { pts } = receiverSet(room, c, base.listener); return ((c.seats?.count ?? 1) > 1 ? pts : [pts[0]]).every((p) => seatAllowed(room, p)); })();
  if (baseOk) shortlist.push(baseline);
  const rank = (p: Placement) => p.objScore ?? p.score;
  shortlist.sort((a, b) => rank(a) - rank(b));

  // варианты должны различаться: местом слушателя (по глубине и вбок), а при заданном месте — местами источников
  const close = (q: Placement, p: Placement) => (fixed
    ? q.sources.every((s, i) => Math.abs(s.pos.x - p.sources[i].pos.x) < 0.25 - EPS && Math.abs(s.pos.y - p.sources[i].pos.y) < 0.25 - EPS)
    : Math.abs(q.listener.x - p.listener.x) < 0.2 - EPS && Math.abs(q.listener.y - p.listener.y) < 0.2 - EPS);
  const best: Placement[] = [];
  for (const p of shortlist) {
    if (best.length >= 3) break;
    if (best.some((q) => close(q, p))) continue;
    best.push(p);
  }
  for (const p of shortlist) {
    if (best.length >= 3) break;
    if (!best.includes(p)) best.push(p);
  }
  best.sort((a, b) => rank(a) - rank(b));

  // схема DBA: сабвуферы у передней и задней стен, задние — с задержкой и в противофазе
  const notes = [...ctx.notes];
  if (c.dba && sources.filter((s) => s.kind === 'sub').length >= 2) {
    const d = dbaVariant(ctx, sources, c, best[0], finalPpo);
    best.push(d);
    if (d.notes?.length) notes.push(...d.notes);
  }
  // устойчивость вариантов к сдвигу на 10 см
  // в волновой модели каждый сдвиг слушателя — новый волновой расчёт (≈ 1 с): там устойчивость смотрят слоем карты в ручном режиме
  if (!wave) for (const p of new Set([...best, baseline])) p.robust = robustness(ctx, sources, c, p);
  if (wave) notes.push('Расчёт по волновой модели (комната со смежными помещениями): поиск на сетке до 180 Гц, итоговые варианты — на полной.');
  // 060: чего ждать от целей по каналам
  if (isChannelGoal(c.objective) && !chan) notes.push('Цель сравнивает левый и правый каналы, а в системе нет ни пары колонок, ни чётного числа сабвуферов: подбор шёл по цели «Меньше провалов».');
  if (chan && !chan.subsSplit && c.objective?.id === 'complement' && fixed && !wave && Math.abs(fixed.y - room.width / 2) < 0.05) {
    notes.push('Слушатель задан на оси комнаты: левая и правая колонки звучат там одинаково, развести их провалы нельзя. Сдвиньте место слушателя вбок или дайте подобрать его.');
  }
  if (rank(baseline) - rank(best[0]) < 0.3) notes.push('Базовая расстановка уже близка к оптимальной для этой комнаты.');
  return {
    best,
    baseline,
    fLo: ctx.fLo,
    fHi: ctx.fHi,
    schroeder: ctx.rev.schroeder,
    evaluated,
    elapsedMs: Date.now() - t0,
    notes,
    houseCurve: c.houseCurve,
  };
}

// ---------- DBA и устойчивость ----------

/** Расстановка сабвуферов DBA: половина у передней стены, половина у задней (зеркально), задние — задержка и 180°. */
export function dbaLayout(room: Room, sources: SourceSpec[], c: Constraints): { positions: Record<string, Vec3>; settings: Record<string, SubSetting>; notes: string[] } {
  const subs = sources.filter((s) => s.kind === 'sub');
  const nf = Math.ceil(subs.length / 2), nb = subs.length - nf;
  const g = Math.max(0.1, c.subWallGap);
  const positions: Record<string, Vec3> = {};
  const settings: Record<string, SubSetting> = {};
  const notes: string[] = [];
  const cAir = speedOfSound(room.temperatureC);
  const delayMs = ((room.depth - 2 * g) / cAir) * 1000;
  subs.forEach((s, i) => {
    const front = i < nf;
    const k = front ? i : i - nf;
    const cnt = front ? nf : nb;
    const y = (room.width * (2 * k + 1)) / (2 * cnt);
    positions[s.id] = { x: front ? g : room.depth - g, y, z: s.height };
    if (!front) {
      const canDelay = s.delayMode === 'adjustable' && (s.maxDelayMs ?? 20) >= delayMs;
      const canInvert = s.phaseMode && s.phaseMode !== 'none';
      settings[s.id] = { delayMs: canDelay ? Math.round(delayMs * 10) / 10 : 0, phaseDeg: canInvert ? 180 : 0, gainDb: 0 };
      if (!canDelay) notes.push(`DBA: задним сабвуферам нужна задержка ≈ ${delayMs.toFixed(1).replace('.', ',')} мс — у ${s.id.replace('sub', 'сабвуфера ')} её нет или не хватает, схема работает частично.`);
      if (!canInvert) notes.push(`DBA: задним сабвуферам нужна инверсия полярности (180°) — у ${s.id.replace('sub', 'сабвуфера ')} её нет.`);
    }
  });
  if (nf !== nb) notes.push('DBA лучше работает с чётным числом сабвуферов: поровну у передней и задней стен.');
  return { positions, settings, notes: [...new Set(notes)] };
}

function dbaVariant(ctx: EvalCtx, sources: SourceSpec[], c: Constraints, base: Placement, ppo = 24): Placement {
  const { positions: subPos, settings, notes } = dbaLayout(ctx.room, sources, c);
  const positions: Record<string, Vec3> = {};
  for (const s of base.sources) if (s.pos) positions[s.id] = s.pos;
  Object.assign(positions, subPos);
  const p = toPlacement(ctx, sources, c, base.listener, positions, settings, ppo);
  return { ...p, subSettings: settings, scheme: 'dba', notes };
}

/**
 * Устойчивость: на сколько дБ в среднем ухудшается оценка по цели подбора, если место слушателя сдвинуть
 * на ±25 см, а колонки и сабвуферы — на ±10 см (по осям). Половина веса — слушатель, половина — источники.
 * На басу 10 см — малая доля длины волны, поэтому слушатель смещается сильнее: так видно, у какого варианта
 * хорошая оценка держится только в одной точке. В волновой модели — только слушатель.
 * Оценка — та же, по которой выбирались варианты: при цели «без провалов» вариант может быть устойчив по
 * ровности, но в 25 см от него — провал (проверка на 4 комнатах × 5 целей: совпадение классов лишь у половины).
 * Пороги «хорошо/средне» те же для всех целей: ухудшения по провалам того же порядка (медиана 0,2–0,4 дБ).
 */
export function robustness(ctx: EvalCtx, sources: SourceSpec[], c: Constraints, p: Placement): number {
  const positions: Record<string, Vec3> = {};
  for (const s of p.sources) if (s.pos) positions[s.id] = s.pos;
  const settings = p.subSettings ?? {};
  const ppo = objectivePpo(c.objective, 12);
  const ev = (listener: Vec3, pos: Record<string, Vec3>) =>
    evaluateSetup(ctx.room, sources, c, { listener, positions: pos, subSettings: settings, crossoverHz: null }, { ctx, ppo }).objScore;
  const base = ev(p.listener, positions);
  const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]];
  let lSum = 0;
  for (const [dx, dy] of dirs) {
    const l = clampToRoom(ctx.room, { ...p.listener, x: p.listener.x + dx * ROBUST_LISTENER_SHIFT, y: p.listener.y + dy * ROBUST_LISTENER_SHIFT }, 0.1);
    lSum += Math.max(0, ev(l, positions) - base);
  }
  const ids = isWave(ctx.room) ? [] : Object.keys(positions);
  let sSum = 0, sN = 0;
  for (const id of ids)
    for (const [dx, dy] of dirs) {
      const q = positions[id];
      const moved = { ...positions, [id]: clampToRoom(ctx.room, { ...q, x: q.x + dx * ROBUST_SOURCE_SHIFT, y: q.y + dy * ROBUST_SOURCE_SHIFT }) };
      sSum += Math.max(0, ev(p.listener, moved) - base);
      sN++;
    }
  const lMean = lSum / dirs.length;
  const v = sN ? 0.5 * lMean + 0.5 * (sSum / sN) : lMean;
  return Math.round(v * 100) / 100;
}
