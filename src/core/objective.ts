// Цель подбора мест для баса: как оценивать АЧХ у слушателя при поиске расстановки и на картах.
// Все оценки — в децибелах, меньше — лучше, и складываются со штрафами расстановки (угол, симметрия).
//
// Почему не только «ровность»: пики эквалайзер срезает, а провалы (антирезонансы) им не поднять —
// там, сколько ни добавляй усиления, звук гасится интерференцией. Поэтому для баса важнее, где провалов
// меньше, и особенно — внизу, где их нельзя прикрыть другими источниками и где пропадает «низ».
import type { BassObjective, DeepDrop, LowReach, Mode, ModePreset, ObjectiveId, Room } from './types';
import { flatnessScore } from './metric';
import { computeModes } from './modes';
import { DEEP_DROPS, DEEP_HZ_MAX, DEEP_HZ_MIN, type DeepPlan } from './deepBass';

/** Мелкая рябь не считается провалом, дБ. */
const DIP_TOL = 1;
/** Ограничение глубины одного провала, дБ: как в оценке ровности, чтобы одна точка не решала всё. */
const DIP_MAX = 25;
/**
 * Доля общей оценки провалов в целях «моды» и «широкие внизу»: многие места по главному признаку
 * одинаково хороши (оценка ≈ 0), и между ними выбираем то, где провалов меньше вообще.
 */
const BACKGROUND = 0.2;

/**
 * Доля оценки провалов суммы в целях по каналам (060): слышна сумма каналов, и между местами с одинаковым
 * соотношением каналов выбирается то, где у суммы меньше провалов.
 */
const CHANNEL_SUM = 0.5;

/** Цели подбора в порядке списка: сначала самые полезные (060). */
export const OBJECTIVE_IDS = ['dips', 'wideLow', 'flat', 'complement', 'match', 'deep', 'modes'] as const;
export const MODE_PRESETS: readonly ModePreset[] = ['first', 'axial', 'lowest', 'custom'];

/** Что значит отсутствие цели в ограничениях (проекты до 060): ровный бас. */
export const DEFAULT_OBJECTIVE: BassObjective = { id: 'flat' };
/** Цель нового проекта (060): самая полезная на практике. */
export const NEW_PROJECT_OBJECTIVE: BassObjective = { id: 'dips' };

export function isFlat(o: BassObjective | undefined): boolean {
  return !o || o.id === 'flat';
}

/** Цель сравнивает левую и правую колонки (060): нужны отклики каждого канала, а не только суммы. */
export function isChannelGoal(o: BassObjective | undefined): boolean {
  return o?.id === 'complement' || o?.id === 'match';
}

/** Вес моды по типу: осевые сильнее всего (≈ вдвое против касательных и вчетверо против косых). */
export function modeTypeWeight(m: Pick<Mode, 'kind'>): number {
  return m.kind === 'axial' ? 1 : m.kind === 'tangential' ? 0.5 : 0.25;
}

export interface ModeTarget {
  n: [number, number, number];
  f: number;
  w: number;
}

const sameN = (a: readonly number[], b: readonly number[]) => a[0] === b[0] && a[1] === b[1] && a[2] === b[2];

/**
 * Мода системы «комната + смежные помещения» из волнового расчёта: частота, доля энергии в основной комнате
 * и на какие моды основной комнаты похожа форма поля (MAC, см. systemModes).
 */
export interface SysModeLike {
  f: number;
  roomShare: number;
  like?: readonly { n: readonly number[]; mac: number }[];
}

/** Верхняя частота расчёта мод системы: выше 150 Гц моды идут густо, и их сдвиг проёмом не важен. */
export const SYS_MODES_FMAX = 160;

/**
 * Сколько энергии моды системы должно приходиться на комнату: при сравнении по форме — от 30 % (первая по ширине
 * у коридора вдоль стены уходит в коридор почти наполовину: 49 % в комнате, MAC 0,64), без сведений о форме — от 50 %.
 */
const SYS_ROOM_SHARE = 0.3;
const SYS_ROOM_SHARE_NEAR = 0.5;
/** Форма похожа на моду комнаты, если MAC ≥ 0,5 (у слившихся мод — около 0,5 у каждой, у чужих — меньше 0,2). */
const SYS_MAC_MIN = 0.5;
/** Без сведений о форме (старые расчёты) — ближайшая мода системы в пределах ±3 полутонов. */
const SYS_SHIFT_NEAR = Math.pow(2, 3 / 12);
/** Как далеко может уйти мода из-за проёма: широкая арка в нишу опускает первую по глубине почти на 7 полутонов. */
const SYS_SHIFT_MAX = Math.pow(2, 7 / 12);

/**
 * Частоты мод основной комнаты в системе с проёмом: мода системы, форма поля которой в комнате больше
 * всего похожа на эту моду (MAC ≥ 0,5, ≥ 30 % энергии в комнате). Проём сдвигает моды на 0,5–3 полутона,
 * а широкая арка — и дальше; ближайшая по частоте мода часто чужая (например, ширина вместо глубины).
 * Не нашлось похожей — остаётся частота по основной комнате.
 */
export function shiftModesToSystem(modes: readonly { n: readonly number[]; f: number }[], sys: readonly SysModeLike[] | undefined): number[] {
  const out = modes.map((m) => m.f);
  if (!sys?.length) return out;
  const shapes = sys.some((s) => s.like);
  const own = sys.filter((s) => s.roomShare >= (shapes ? SYS_ROOM_SHARE : SYS_ROOM_SHARE_NEAR));
  modes.forEach((m, i) => {
    let best = -1;
    let bestV = shapes ? SYS_MAC_MIN : -Math.log(SYS_SHIFT_NEAR) - 1e-9;
    for (const s of own) {
      const d = Math.abs(Math.log(s.f / m.f));
      if (d > Math.log(SYS_SHIFT_MAX)) continue;
      const v = shapes ? (s.like?.find((l) => sameN(l.n, m.n))?.mac ?? 0) : -d;
      if (v >= bestV) { bestV = v; best = s.f; }
    }
    if (best > 0) out[i] = best;
  });
  return out;
}

/**
 * Моды, на которых не должно быть провала, с весами. Для комнаты со смежными помещениями (sys — моды
 * системы из волнового расчёта) частоты — настоящие, по форме поля, см. shiftModesToSystem.
 */
export function objectiveModes(room: Room, o: BassObjective, fLo: number, fHi: number, sys?: readonly SysModeLike[]): ModeTarget[] {
  // сдвиг — до отбора по полосе и выбора «низших»: мода у края полосы может уйти внутрь или наружу
  const box = computeModes(room, Math.max(fHi * (sys?.length ? SYS_SHIFT_MAX : 1), 40), 10);
  const fs = shiftModesToSystem(box, sys);
  const all = box
    .map((m, i) => ({ ...m, f: fs[i] }))
    .filter((m) => m.f >= fLo && m.f <= fHi)
    .sort((a, b) => a.f - b.f);
  const preset = o.modePreset ?? 'first';
  let picked: ModeTarget[];
  if (preset === 'first') {
    // первая осевая мода по каждому размеру: длина, ширина, высота
    picked = ([[1, 0, 0], [0, 1, 0], [0, 0, 1]] as [number, number, number][])
      .map((n) => all.find((m) => sameN(m.n, n)))
      .filter((m): m is Mode => !!m)
      .map((m) => ({ n: m.n, f: m.f, w: 1 }));
  } else if (preset === 'axial') {
    // осевые до 150 Гц: первые гармоники важнее
    picked = all
      .filter((m) => m.kind === 'axial' && m.f <= 150)
      .map((m) => {
        const order = Math.max(...m.n);
        return { n: m.n, f: m.f, w: order === 1 ? 1 : order === 2 ? 0.6 : 0.4 };
      });
  } else if (preset === 'lowest') {
    picked = all.slice(0, 6).map((m) => ({ n: m.n, f: m.f, w: modeTypeWeight(m) }));
  } else {
    const want = o.modes ?? [];
    picked = all.filter((m) => want.some((n) => sameN(n, m.n))).map((m) => ({ n: m.n, f: m.f, w: modeTypeWeight(m) }));
  }
  return picked;
}

export type Scorer = (db: ArrayLike<number>, target: ArrayLike<number>) => number;

/** Медиана быстрым выбором (массив портится). */
function median(a: Float64Array, n: number): number {
  const k = n >> 1;
  let lo = 0, hi = n - 1;
  while (hi > lo) {
    const pivot = a[(lo + hi) >> 1];
    let i = lo, j = hi;
    while (i <= j) {
      while (a[i] < pivot) i++;
      while (a[j] > pivot) j--;
      if (i <= j) { const t = a[i]; a[i] = a[j]; a[j] = t; i++; j--; }
    }
    if (k <= j) hi = j;
    else if (k >= i) lo = i;
    else break;
  }
  return a[k];
}

/**
 * Шаг сетки частот (точек на октаву) для оценки по цели. Провалы оцениваются по АЧХ, усреднённой
 * по энергии в пределах полутона (±1/24 октавы); для этого нужно ≥ 3 точек на полутон, т. е. 24 на октаву.
 * На сетке 1/12 октавы узкий провал попадает в точку или между точками случайно — и подбор
 * «прятал» провалы между точками (проверка полным перебором: до 0,5 дБ хуже при точной оценке).
 */
export function objectivePpo(o: BassObjective | undefined, flatPpo: number): number {
  return isFlat(o) ? flatPpo : Math.max(24, flatPpo);
}

/** Полуширина окна усреднения: полутон — нота; более узкие нули не забирают целую ноту и смещаются при повороте головы. */
const SEMITONE_HALF = Math.pow(2, 1 / 24);

/**
 * Оценка АЧХ по цели. freqs — сетка частот (логарифмическая), одинаковая для всех вызовов.
 * Опорный уровень для провалов — медиана отклонения от цели: пики (их срежет эквалайзер)
 * и сами провалы его не сдвигают. Уровни сначала усредняются по энергии в полосе полутона.
 */
export function makeScorer(freqs: ArrayLike<number>, o: BassObjective | undefined, room?: Room, sys?: readonly SysModeLike[], plan?: DeepPlan | null): Scorer {
  if (isFlat(o)) return flatnessScore;
  if (o!.id === 'deep' && plan) return deepScorer(freqs, plan);
  const n = freqs.length;
  const fLo = freqs[0], fHi = freqs[n - 1];
  const dev = new Float64Array(n);
  const tmp = new Float64Array(n);
  const pw = new Float64Array(n);
  const { wa, wb } = semitoneWindows(freqs);
  const prepare = (db: ArrayLike<number>, target: ArrayLike<number>) => {
    for (let i = 0; i < n; i++) pw[i] = Math.pow(10, db[i] / 10);
    for (let i = 0; i < n; i++) {
      let s = 0;
      for (let j = wa[i]; j <= wb[i]; j++) s += pw[j];
      const d = 10 * Math.log10(Math.max(s / (wb[i] - wa[i] + 1), 1e-30)) - target[i];
      dev[i] = d;
      tmp[i] = d;
    }
    return median(tmp, n);
  };
  const dip = (ref: number, v: number) => Math.min(DIP_MAX, Math.max(0, ref - v - DIP_TOL));
  const weighted = (w: Float64Array, ref: number, vals: Float64Array) => {
    let s = 0, sw = 0;
    for (let i = 0; i < n; i++) { if (!w[i]) continue; const d = dip(ref, vals[i]); s += w[i] * d * d; sw += w[i]; }
    return sw ? Math.sqrt(s / sw) : 0;
  };
  const ones = new Float64Array(n).fill(1);
  const dipsAll = (db: ArrayLike<number>, target: ArrayLike<number>) => weighted(ones, prepare(db, target), dev);

  let id: ObjectiveId | 'lowDips' = o!.id;
  if (id === 'deep') id = 'lowDips'; // без сабвуферов — просто меньше провалов внизу
  if (id === 'complement' || id === 'match') id = 'dips'; // без пары колонок каналы не сравнить — меньше провалов у суммы
  let targets: ModeTarget[] = [];
  if (id === 'modes') {
    targets = room ? objectiveModes(room, o!, fLo, fHi, sys) : [];
    if (!targets.length) id = 'lowDips'; // в полосе нет выбранных мод — ищем просто меньше провалов внизу
  }

  if (id === 'dips') return dipsAll;

  if (id === 'lowDips') {
    // вес обратно пропорционален частоте: на нижней границе — 1, октавой выше — ½, двумя — ¼
    const w = Float64Array.from({ length: n }, (_, i) => fLo / freqs[i]);
    return (db, target) => weighted(w, prepare(db, target), dev);
  }

  if (id === 'wideLow') {
    // широкие провалы переживают сглаживание 1/3 октавы; вес — две нижние октавы, к нижней границе больше
    const win: [number, number][] = [];
    const half = Math.pow(2, 1 / 6);
    for (let i = 0; i < n; i++) {
      let a = i, b = i;
      while (a > 0 && freqs[a - 1] >= freqs[i] / half) a--;
      while (b < n - 1 && freqs[b + 1] <= freqs[i] * half) b++;
      win.push([a, b]);
    }
    const w = Float64Array.from({ length: n }, (_, i) => Math.max(0, 1 - Math.log2(freqs[i] / fLo) / 2));
    const sm = new Float64Array(n);
    return (db, target) => {
      const ref = prepare(db, target);
      for (let i = 0; i < n; i++) {
        let s = 0;
        const [a, b] = win[i];
        for (let j = a; j <= b; j++) s += dev[j];
        sm[i] = s / (b - a + 1);
      }
      const wide = weighted(w, ref, sm);
      const bg = weighted(ones, ref, dev);
      return Math.sqrt((1 - BACKGROUND) * wide * wide + BACKGROUND * bg * bg);
    };
  }

  // моды: уровень на частоте моды (интерполяция по логарифму частоты) против опорного
  const at = targets.map((t) => {
    let j = 0;
    while (j < n - 2 && freqs[j + 1] < t.f) j++;
    const u = Math.min(1, Math.max(0, Math.log(t.f / freqs[j]) / Math.log(freqs[j + 1] / freqs[j])));
    return { j, u, w: t.w };
  });
  const sw = at.reduce((s, t) => s + t.w, 0);
  return (db, target) => {
    const ref = prepare(db, target);
    let s = 0;
    for (const t of at) {
      const v = dev[t.j] * (1 - t.u) + dev[t.j + 1] * t.u;
      const d = dip(ref, v);
      s += t.w * d * d;
    }
    const modes = s / sw;
    const bg = weighted(ones, ref, dev);
    return Math.sqrt((1 - BACKGROUND) * modes + BACKGROUND * bg * bg);
  };
}

/**
 * Оценка по каналам (060): left и right — АЧХ каналов (своя колонка и все сабвуферы), sum — всех источников вместе.
 * Каждый канал приводится к своей цели и своему обычному уровню (медиана отклонения, по полутону) — громкость канала
 * не важна. «Каналы одинаковые»: разница отклонений каналов сверх 1 дБ. «Каналы дополняют друг друга»: общая часть
 * отклонений — оба канала ниже обычного уровня (меньший из двух провалов) или оба выше (меньший из двух пиков) сверх
 * 1 дБ; провал или пик только у одного канала не считается. Глубина до 25 дБ, среднеквадратичное по полосе; к нему
 * добавлена доля CHANNEL_SUM оценки провалов суммы.
 */
export type ChannelScorer = (
  left: ArrayLike<number>, right: ArrayLike<number>, targetL: ArrayLike<number>, targetR: ArrayLike<number>,
  sum: ArrayLike<number>, target: ArrayLike<number>,
) => number;

/** Оценка для целей по каналам; для остальных целей — null. */
export function makeChannelScorer(freqs: ArrayLike<number>, o: BassObjective | undefined): ChannelScorer | null {
  if (!isChannelGoal(o)) return null;
  const n = freqs.length;
  const { wa, wb } = semitoneWindows(freqs);
  const pw = new Float64Array(n);
  const tmp = new Float64Array(n);
  const dl = new Float64Array(n);
  const dr = new Float64Array(n);
  const relative = (db: ArrayLike<number>, target: ArrayLike<number>, out: Float64Array) => {
    for (let i = 0; i < n; i++) pw[i] = Math.pow(10, db[i] / 10);
    for (let i = 0; i < n; i++) {
      let s = 0;
      for (let j = wa[i]; j <= wb[i]; j++) s += pw[j];
      out[i] = 10 * Math.log10(Math.max(s / (wb[i] - wa[i] + 1), 1e-30)) - target[i];
      tmp[i] = out[i];
    }
    const ref = median(tmp, n);
    for (let i = 0; i < n; i++) out[i] -= ref;
  };
  const sumDips = makeScorer(freqs, { id: 'dips' });
  const match = o!.id === 'match';
  return (left, right, targetL, targetR, sum, target) => {
    relative(left, targetL, dl);
    relative(right, targetR, dr);
    let s = 0;
    for (let i = 0; i < n; i++) {
      const a = dl[i], b = dr[i];
      const d = match ? Math.abs(a - b) : a < 0 && b < 0 ? Math.min(-a, -b) : a > 0 && b > 0 ? Math.min(a, b) : 0;
      const v = Math.min(DIP_MAX, Math.max(0, d - DIP_TOL));
      s += v * v;
    }
    const bg = sumDips(sum, target);
    return Math.sqrt((1 - CHANNEL_SUM) * (n ? s / n : 0) + CHANNEL_SUM * bg * bg);
  };
}

/** Окна полутона (±1/24 октавы) вокруг каждой точки сетки: индексы a..b. */
function semitoneWindows(freqs: ArrayLike<number>): { wa: Int32Array; wb: Int32Array } {
  const n = freqs.length;
  const wa = new Int32Array(n), wb = new Int32Array(n);
  for (let i = 0; i < n; i++) {
    let a = i, b = i;
    while (a > 0 && freqs[a - 1] >= freqs[i] / SEMITONE_HALF * 0.9999) a--;
    while (b < n - 1 && freqs[b + 1] <= freqs[i] * SEMITONE_HALF * 1.0001) b++;
    wa[i] = a; wb[i] = b;
  }
  return { wa, wb };
}

/**
 * Уровень относительно обычного уровня баса для цели «Глубже низ» (044): отклонение от цели, усреднённое по энергии в
 * полосе полутона, минус медиана отклонения на частотах от split и выше (пики и провалы её не сдвигают).
 */
function deepRelative(freqs: ArrayLike<number>, split: number): (db: ArrayLike<number>, target: ArrayLike<number>) => Float64Array {
  const n = freqs.length;
  const { wa, wb } = semitoneWindows(freqs);
  const hi: number[] = [];
  for (let i = 0; i < n; i++) if (freqs[i] >= split) hi.push(i);
  const refIdx = hi.length ? hi : Array.from({ length: n }, (_, i) => i);
  const pw = new Float64Array(n);
  const rel = new Float64Array(n);
  const tmp = new Float64Array(refIdx.length);
  return (db, target) => {
    for (let i = 0; i < n; i++) pw[i] = Math.pow(10, db[i] / 10);
    for (let i = 0; i < n; i++) {
      let s = 0;
      for (let j = wa[i]; j <= wb[i]; j++) s += pw[j];
      rel[i] = 10 * Math.log10(Math.max(s / (wb[i] - wa[i] + 1), 1e-30)) - target[i];
    }
    refIdx.forEach((i, k) => (tmp[k] = rel[i]));
    const ref = median(tmp, tmp.length);
    for (let i = 0; i < n; i++) rel[i] -= ref;
    return rel;
  };
}

/**
 * Оценка «Глубже низ»: ниже split — недобор сверх допустимого спада, от split — провалы глубже 1 дБ, как у целей по
 * провалам; глубина до 25 дБ, вес обратно пропорционален частоте (на частоте цели — 1), среднеквадратичное.
 */
function deepScorer(freqs: ArrayLike<number>, plan: Pick<DeepPlan, 'split' | 'drop'>): Scorer {
  const n = freqs.length;
  const rel = deepRelative(freqs, plan.split);
  const w = Float64Array.from({ length: n }, (_, i) => freqs[0] / freqs[i]);
  const tol = Float64Array.from({ length: n }, (_, i) => (freqs[i] < plan.split ? plan.drop : DIP_TOL));
  let sw = 0;
  for (let i = 0; i < n; i++) sw += w[i];
  return (db, target) => {
    const r = rel(db, target);
    let s = 0;
    for (let i = 0; i < n; i++) {
      const d = Math.min(DIP_MAX, Math.max(0, -r[i] - tol[i]));
      s += w[i] * d * d;
    }
    return Math.sqrt(s / sw);
  };
}

/**
 * Низ по цели «Глубже низ» для показа: уровень на частоте цели (первая точка сетки) и самая низкая частота ниже split,
 * до которой уровень, начиная от split, не ниже допустимого спада (null — уже первая точка ниже split ниже него).
 */
export function lowReach(freqs: ArrayLike<number>, db: ArrayLike<number>, target: ArrayLike<number>, plan: Pick<DeepPlan, 'split' | 'drop' | 'fT'>): LowReach {
  const r = deepRelative(freqs, plan.split)(db, target);
  let reach: number | null = null;
  let i = 0;
  while (i < freqs.length && freqs[i] < plan.split) i++;
  for (i--; i >= 0 && r[i] >= -plan.drop; i--) reach = freqs[i];
  return { fT: plan.fT, drop: plan.drop, atT: r[0], reach };
}

/** Нормализация цели из файла проекта: неизвестное — как «ровный бас». */
export function normalizeObjective(raw: unknown): BassObjective | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const r = raw as Partial<BassObjective>;
  // 060: цель «меньше провалов внизу» убрана — ближайшая к ней «без широких провалов у нижней границы»
  const id = (r.id as string) === 'lowDips' ? 'wideLow' : r.id;
  if (!OBJECTIVE_IDS.includes(id as BassObjective['id'])) return undefined;
  const out: BassObjective = { id: id as BassObjective['id'] };
  if (MODE_PRESETS.includes(r.modePreset as ModePreset)) out.modePreset = r.modePreset;
  if (Array.isArray(r.modes)) {
    out.modes = r.modes
      .filter((n): n is [number, number, number] => Array.isArray(n) && n.length === 3 && n.every((v) => Number.isInteger(v) && v >= 0 && v < 50))
      .slice(0, 40);
  }
  if (typeof r.deepHz === 'number' && r.deepHz >= DEEP_HZ_MIN && r.deepHz <= DEEP_HZ_MAX) out.deepHz = r.deepHz;
  if (DEEP_DROPS.includes(r.deepDrop as DeepDrop)) out.deepDrop = r.deepDrop;
  return out;
}
