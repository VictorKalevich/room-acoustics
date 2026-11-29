// V2-061: цель подбора и границы «Поиска мест» в v2 (как в legacy, 060) и частоты мод без индексов.
import { describe, expect, it } from 'vitest';
import { optimizePlacement } from '../../src/core/placement';
import { newProject } from '../../src/state/project';
import { coreInputs, fromCore, toCore } from '../../src/v2/adapters/core';
import { calcModes, calcReverb, calcSetup, CORE_VERSION } from '../../src/v2/adapters/calculations';
import { setDimensions } from '../../src/v2/application/editing';
import { hasChannels, objectiveOf, offAxisForced, searchBoundsError } from '../../src/v2/application/objective';
import { buildRoom, DEFAULT_NEW_ROOM } from '../../src/v2/application/rooms';
import { technicalHtml } from '../../src/v2/application/techReport';
import { hiddenOverrides } from '../../src/v2/domain/complexity';
import type { PlacementRules, RoomConfiguration } from '../../src/v2/domain/model';

const NOW = '2026-11-29T10:00:00.000Z';
let n = 0;
const id = () => `id${++n}`;

const room = (layout: '2.0' | '2.1' | '2.2' = '2.1') => buildRoom({ ...DEFAULT_NEW_ROOM, depth: 5, width: 4, height: 2.5, layout }, id, NOW).current;
const withPlacement = (c: RoomConfiguration, patch: Partial<PlacementRules>): RoomConfiguration =>
  ({ ...c, simulation: { ...c.simulation, placement: { ...c.simulation.placement, ...patch } } });

describe('V2-061 · цель подбора и границы поиска', () => {
  it('новая комната ищет «Меньше провалов»; конфигурация без записанной цели — «Ровный бас»', () => {
    const c = room();
    expect(objectiveOf(c).id).toBe('dips');
    expect(objectiveOf({ ...c, simulation: { ...c.simulation, objective: undefined } }).id).toBe('flat');
    expect(hiddenOverrides(c, 'simple').map((p) => p.id)).not.toContain('objective');
  });

  it('адаптер передаёт ядру поиск не по оси и заданное место; выключенный флажок не передаётся', () => {
    const c = withPlacement(room(), { asymmetric: true, listenerFixed: { x: 3.2, y: 1.6 } });
    const k = coreInputs(c).constraints;
    expect(k.asymmetric).toBe(true);
    expect(k.listenerFixed).toEqual({ x: 3.2, y: 1.6 });
    const off = coreInputs(withPlacement(room(), { asymmetric: false, listenerFixed: null })).constraints;
    expect('asymmetric' in off).toBe(false);
    expect('listenerFixed' in off).toBe(false);
  });

  it('проект legacy с поиском не по оси и заданным местом переносится без потерь', () => {
    const p = newProject();
    const inputs = { room: p.room, sources: p.sources, constraints: { ...p.constraints, asymmetric: true, listenerFixed: { x: 2.5, y: 1.5 } }, setup: p.current };
    const back = toCore(fromCore(inputs, { id: 'c', role: 'current', revision: 1 }));
    expect(back.ok && back.inputs.constraints).toEqual(inputs.constraints);
  });

  it('убранная в 060 цель «Меньше провалов внизу» считается как «Без широких провалов у нижней границы»', () => {
    const c = room();
    const old = { ...c, simulation: { ...c.simulation, objective: { id: 'lowDips' } as never } };
    expect(coreInputs(old).constraints.objective).toEqual({ id: 'wideLow' });
    expect(objectiveOf(old).id).toBe('wideLow');
  });

  it('заданное место слушателя: все варианты «Поиска мест» — с ним', () => {
    const at = { x: 3.2, y: 1.6 };
    const i = coreInputs(withPlacement(room(), { listenerFixed: at }));
    const r = optimizePlacement({ room: i.room, sources: i.sources, constraints: i.constraints, precision: i.precision });
    for (const p of [...r.best, r.baseline]) expect([p.listener.x, p.listener.y]).toEqual([at.x, at.y]);
  });

  it('границы проверяются правилом ядра; при смене размеров заданное место остаётся в комнате', () => {
    const c = room();
    expect(searchBoundsError(c)).toBeNull();
    expect(searchBoundsError(withPlacement(c, { listenerFixed: { x: 3, y: 0.6 } }))).toMatch(/слишком близко к боковой стене/);
    const small = setDimensions(withPlacement(c, { listenerFixed: { x: 4.5, y: 3.4 } }), { depth: 3.5, width: 3, height: 2.5 }).config;
    expect(small.simulation.placement.listenerFixed).toEqual({ x: 3.3, y: 2.5 });
  });

  it('каналы: пара колонок или чётное число сабвуферов; «дополняют» с парой всегда ищет и не по оси', () => {
    const c = room('2.1');
    expect(hasChannels(c)).toBe(true);
    const subsOnly = { ...c, audio: { ...c.audio, sources: c.audio.sources.filter((s) => s.kind === 'sub') } };
    expect(hasChannels(subsOnly)).toBe(false);
    const complement = { ...c, simulation: { ...c.simulation, objective: { id: 'complement' as const } } };
    expect(offAxisForced(complement)).toBe(true);
    expect(offAxisForced(c)).toBe(false);
  });

  it('технический отчёт показывает моды частотой, без индексов', () => {
    const r = buildRoom({ ...DEFAULT_NEW_ROOM, depth: 5, width: 4, height: 2.5, layout: '2.1' }, id, NOW);
    const c = r.current;
    const ev = calcSetup(c, NOW), rev = calcReverb(c, NOW), md = calcModes(c, NOW);
    if (!ev.ok || !rev.ok || !md.ok) throw new Error('расчёт недоступен');
    const html = technicalHtml({
      room: r, config: c, label: 'Текущая', now: NOW, recs: [], plan: { id: 'p', roomId: r.id, updatedAt: '', items: [] }, runs: [], eq: null,
      measurements: [], measured: null, coreVersion: CORE_VERSION,
      analysis: { ev: ev.result.value, reverb: rev.result.value, modes: md.result.value.modes, provenance: ev.result.provenance, problems: [] },
    });
    expect(html).toContain('Моды комнаты (первые');
    expect(html).not.toMatch(/nx, ny, nz|\(1, 0, 0\)/);
  });
});
