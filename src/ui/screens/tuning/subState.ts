// Состояние подборов сабвуфера, которое живёт дольше панели «Настройки»: она перемонтируется при смене мест и входов
// расчёта и при открытии другого проекта. Хранится по проекту, на время работы приложения.
import type { Setup } from '../../../core/types';

/** Подбор настроек (задержка, фаза, уровень, частота раздела) или своих фильтров сабвуферов. */
export type SubRun = 'settings' | 'filters';

/** Возврат к настройкам до последнего применённого подбора (061). */
export interface SubUndo {
  run: SubRun;
  before: Pick<Setup, 'subSettings' | 'crossoverHz'>;
  /** Подбор настроек сбросил прежние свои фильтры сабвуферов. */
  filtersReset?: boolean;
  /** Отпечаток настроек и мест сразу после применения. */
  applied: string;
}

const sorted = (_: string, v: unknown) =>
  v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) : v;

/** Отпечаток настроек сабвуферов, частоты раздела и мест; порядок полей не важен. */
export function setupPrint(s: Pick<Setup, 'subSettings' | 'crossoverHz' | 'positions' | 'listener'>): string {
  return JSON.stringify([s.subSettings, s.crossoverHz, s.positions, s.listener], sorted);
}

const undos = new Map<string, SubUndo>();

/** Возврат проекта, пока настройки и места те же, что сразу после применения; любая правка его снимает. */
export function currentUndo(projectId: string, setup: Setup): SubUndo | null {
  const u = undos.get(projectId);
  if (!u) return null;
  if (u.applied === setupPrint(setup)) return u;
  undos.delete(projectId);
  return null;
}

/** Найденное применено как `applied` (как его записал проект): прежний возврат проекта заменяется. */
export function rememberUndo(projectId: string, u: Omit<SubUndo, 'applied'>, applied: Setup): void {
  undos.set(projectId, { ...u, applied: setupPrint(applied) });
}

export function forgetUndo(projectId: string): void {
  undos.delete(projectId);
}

/** Последняя отрисованная панель каждого подбора проекта: как ей сообщить, что ответ прежней панели отброшен. */
const panels = new Map<string, () => void>();
const panelKey = (projectId: string, run: SubRun) => `${projectId} ${run}`;

/** Панель подбора отрисована. Новая отрисовывается раньше, чем снимается прежняя, — и сменяет её здесь. */
export function enterPanel(projectId: string, run: SubRun, onInterrupted: () => void): void {
  panels.set(panelKey(projectId, run), onInterrupted);
}

/**
 * Панель снята. Её сменила новая, а подбор ещё шёл — его ответ отброшен, новая панель сообщает об этом (FR-6116).
 * Новой нет (открыт другой проект, сабвуферов не осталось) — сообщать некому.
 */
export function leavePanel(projectId: string, run: SubRun, own: () => void, pending: boolean): void {
  const k = panelKey(projectId, run), next = panels.get(k);
  if (next === own) panels.delete(k);
  else if (pending) next?.();
}
