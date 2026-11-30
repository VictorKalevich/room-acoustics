// Варианты расстановки и текущая расстановка проекта: сравнение и применение.
import type { Measurement, Placement, Setup, Vec3 } from '../core/types';

export type Layout = Pick<Setup, 'listener' | 'positions'>;

/** Расстановка варианта в виде, сравнимом с Setup. */
export function placementLayout(p: Placement): Layout {
  return { listener: p.listener, positions: Object.fromEntries(p.sources.filter((s) => s.pos).map((s) => [s.id, s.pos])) as Record<string, Vec3> };
}

/** Совпадают ли места слушателя и всех источников (по плану, с точностью до миллиметра). */
export function sameLayout(a: Layout, b: Layout, tol = 1e-3): boolean {
  const near = (p: { x: number; y: number }, q: { x: number; y: number }) => Math.abs(p.x - q.x) < tol && Math.abs(p.y - q.y) < tol;
  if (!near(a.listener, b.listener)) return false;
  const ids = new Set([...Object.keys(a.positions), ...Object.keys(b.positions)]);
  for (const id of ids) {
    const p = a.positions[id], q = b.positions[id];
    if (!p || !q || !near(p, q)) return false;
  }
  return true;
}

/**
 * Текущая расстановка по варианту: места, настройки сабвуферов варианта; частота раздела сбрасывается
 * (подобрана для прежних мест). Имя, id и замер остаются.
 */
export function setupFromPlacement(current: Setup, p: Placement): Setup {
  return { ...current, ...placementLayout(p), subSettings: p.subSettings ?? {}, crossoverHz: null, placed: true };
}

/**
 * Текущая расстановка по сохранённому варианту: его места, настройки сабвуферов и частота раздела. Имя, id, замер и
 * история замеров остаются текущими — как при применении варианта подбора.
 */
export function setupFromSaved(current: Setup, saved: Setup): Setup {
  const { listener, positions, subSettings, crossoverHz } = JSON.parse(JSON.stringify(saved)) as Setup;
  return { ...current, listener, positions, subSettings, crossoverHz, placed: true };
}

/**
 * «Колонки симметрично» (060): место второй колонки пары, когда первую ставят в `at`, — зеркально относительно оси
 * пары (посередине между колонками до перемещения), а не оси комнаты: у варианта со сдвигом ось системы не посередине
 * комнаты. Не колонка пары — null.
 */
export function mirroredPair(positions: Record<string, Vec3>, id: string, at: { x: number; y: number }): [string, Vec3] | null {
  const other = id === 'spkL' ? 'spkR' : id === 'spkR' ? 'spkL' : null;
  const a = positions[id], b = other ? positions[other] : undefined;
  if (!other || !a || !b) return null;
  const axis = (a.y + b.y) / 2;
  return [other, { x: at.x, y: 2 * axis - at.y, z: b.z }];
}

/**
 * После подбора лучший вариант сразу становится текущим, если места ещё не выбраны (стоят исходные по умолчанию).
 * Иначе расстановку пользователя не трогаем. 022: признак хранится у расстановки — прежнее сравнение с местами
 * по умолчанию не работало, когда размеры комнаты отличались от комнаты нового проекта.
 */
export function shouldAdoptBest(current: Setup, best: Placement | undefined): best is Placement {
  return !!best && !current.placed;
}

/**
 * Изменение мест пользователем (перетаскивание, координаты, вариант, «Колонки стоят так») — места выбраны.
 * Настройки сабвуфера, кроссовер и замер места не меняют.
 */
export function markPlaced(prev: Setup, next: Setup): Setup {
  // выбранные места остаются выбранными и тогда, когда новая расстановка с ними совпадает, но признака не несёт
  // (вариант, сохранённый до 022): иначе места сбрасывались к исходным
  return next.placed ? next : prev.placed || !sameLayout(prev, next) ? { ...next, placed: true } : next;
}

/** Сколько прошлых замеров хранится у расстановки для сравнения «до и после». */
export const HISTORY_MAX = 5;

/**
 * Новый замер становится текущим, прежний уходит в историю (свежие — первыми).
 * Повторное сохранение того же сеанса (добавили точек и сохранили снова) прежний не сохраняет —
 * это уточнение, а не новый замер.
 */
export function withMeasurement(s: Setup, m: Measurement): Setup {
  const prev = s.measurement;
  const sameSession = !!prev && !!m.session && prev.session === m.session;
  const history = prev && !sameSession ? [prev, ...(s.history ?? [])].slice(0, HISTORY_MAX) : (s.history ?? []);
  return { ...s, measurement: m, history };
}
