// Возврат прежних настроек сабвуфера и подбор, прерванный перемонтированием панели «Настройки» (061, FR-6116).
import { describe, expect, it } from 'vitest';
import { newProject, syncSetup } from '../../src/state/project';
import { changeSetup, changeSources } from '../../src/state/transitions';
import type { Setup } from '../../src/core/types';
import { currentUndo, enterPanel, forgetUndo, leavePanel, rememberUndo, setupPrint } from '../../src/ui/screens/tuning/subState';

const p = newProject();
const before: Setup = { ...p.current, subSettings: { sub1: { delayMs: 0, phaseDeg: 0, gainDb: 0 } }, crossoverHz: null };
const applied: Setup = { ...before, subSettings: { sub1: { delayMs: 2.5, phaseDeg: 180, gainDb: -2 } }, crossoverHz: 90 };
const remember = (id: string, run: 'settings' | 'filters' = 'settings') =>
  rememberUndo(id, { run, before: { subSettings: before.subSettings, crossoverHz: before.crossoverHz } }, applied);

describe('возврат прежних настроек сабвуфера', () => {
  it('действует, пока настройки и места те же, что после применения; порядок полей не важен', () => {
    remember('a');
    expect(currentUndo('a', applied)?.before.crossoverHz).toBeNull();
    const reordered: Setup = { ...applied, subSettings: { sub1: { gainDb: -2, phaseDeg: 180, delayMs: 2.5 } } };
    expect(setupPrint(reordered)).toBe(setupPrint(applied));
    expect(currentUndo('a', reordered)?.run).toBe('settings');
    // у другого проекта — свой возврат
    expect(currentUndo('b', applied)).toBeNull();
  });

  it('любая правка настроек, частоты раздела или мест снимает возврат — и он не возвращается вместе с правкой', () => {
    const edits: Setup[] = [
      { ...applied, subSettings: { sub1: { ...applied.subSettings.sub1, gainDb: -1 } } },
      { ...applied, crossoverHz: 80 },
      { ...applied, listener: { ...applied.listener, x: applied.listener.x + 0.1 } },
      { ...applied, positions: { ...applied.positions, sub1: { ...applied.positions.sub1, y: applied.positions.sub1.y + 0.1 } } },
    ];
    for (const e of edits) {
      remember('a');
      expect(currentUndo('a', e)).toBeNull();
      expect(currentUndo('a', applied)).toBeNull();
    }
  });

  it('сверяется с тем, что записал проект: найденное приводится к регулировкам до запоминания', () => {
    const now = '2026-11-30T10:00:00.000Z';
    // PEQ есть, all-pass нет: подбор фильтров возвращает пустой all-pass, проект его не хранит
    const q = changeSources(p.sources.map((s) => (s.kind === 'sub' ? { ...s, peqBands: 2, allpass: false } : s)))(p, now);
    const found: Setup = { ...q.current, subSettings: { sub1: { delayMs: 0, phaseDeg: 0, gainDb: 0, peq: [{ f: 45, gainDb: -3, q: 4 }], allpass: [] } } };
    const next = syncSetup(found, q.room, q.sources, q.constraints);
    rememberUndo('c', { run: 'filters', before: { subSettings: q.current.subSettings, crossoverHz: q.current.crossoverHz } }, next);
    const stored = changeSetup(next)(q, now).current;
    expect(stored.subSettings.sub1).toEqual({ delayMs: 0, phaseDeg: 0, gainDb: 0, peq: [{ f: 45, gainDb: -3, q: 4 }] });
    expect(currentUndo('c', stored)?.run).toBe('filters');
    // без приведения отпечаток не совпал бы с записанным — возврат пропал бы сразу после применения
    expect(setupPrint(found)).not.toBe(setupPrint(stored));
  });

  it('новый подбор заменяет возврат: он один на проект, у настроек и фильтров общий', () => {
    remember('a', 'filters');
    expect(currentUndo('a', applied)?.run).toBe('filters');
    remember('a', 'settings');
    expect(currentUndo('a', applied)?.run).toBe('settings');
    forgetUndo('a');
    expect(currentUndo('a', applied)).toBeNull();
  });
});

describe('подбор, прерванный перемонтированием панели', () => {
  /** Панель: сколько раз ей сообщили, что ответ прежней панели отброшен. */
  const panel = () => {
    const x = { told: 0, on: () => { x.told++; } };
    return x;
  };

  it('новая панель отрисована раньше, чем снята прежняя с идущим подбором, — ей и сообщается', () => {
    const old = panel(), next = panel();
    enterPanel('p1', 'settings', old.on);
    enterPanel('p1', 'settings', next.on);
    leavePanel('p1', 'settings', old.on, true);
    expect([old.told, next.told]).toEqual([0, 1]);
    // новая снята без подбора и без смены — больше никому не сообщается
    leavePanel('p1', 'settings', next.on, false);
    expect(next.told).toBe(1);
  });

  it('панель, которой сообщили, передаёт сообщение и следующей (места двигают — панель перемонтируется много раз)', () => {
    const a = panel(), b = panel(), c = panel();
    enterPanel('p6', 'filters', a.on);
    enterPanel('p6', 'filters', b.on);
    leavePanel('p6', 'filters', a.on, true);
    // хук панели после сообщения считает подбор незакрытым, пока не запущен новый
    enterPanel('p6', 'filters', c.on);
    leavePanel('p6', 'filters', b.on, true);
    expect([a.told, b.told, c.told]).toEqual([0, 1, 1]);
  });

  it('подбор не шёл — сообщать нечего', () => {
    const old = panel(), next = panel();
    enterPanel('p2', 'settings', old.on);
    enterPanel('p2', 'settings', next.on);
    leavePanel('p2', 'settings', old.on, false);
    expect(next.told).toBe(0);
  });

  it('панель снята без смены (другой проект, сабвуферов не осталось) — следующая панель ничего не узнаёт', () => {
    const old = panel();
    enterPanel('p3', 'settings', old.on);
    leavePanel('p3', 'settings', old.on, true);
    const later = panel(), after = panel();
    enterPanel('p3', 'settings', later.on);
    enterPanel('p3', 'settings', after.on);
    leavePanel('p3', 'settings', later.on, false);
    expect([old.told, later.told, after.told]).toEqual([0, 0, 0]);
  });

  it('подборы настроек и фильтров и разные проекты не смешиваются', () => {
    const settings = panel(), filters = panel(), other = panel(), next = panel();
    enterPanel('p4', 'settings', settings.on);
    enterPanel('p4', 'filters', filters.on);
    enterPanel('p5', 'settings', other.on);
    enterPanel('p4', 'settings', next.on);
    leavePanel('p4', 'settings', settings.on, true);
    expect([next.told, filters.told, other.told]).toEqual([1, 0, 0]);
  });
});
