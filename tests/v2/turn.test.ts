// «Колонки у другой стены» в v2 (V2-064, как legacy 037): поворот комнаты на 90° — новая передняя стена бывшая левая.
import { describe, expect, it } from 'vitest';
import { calcSetup } from '../../src/v2/adapters/calculations';
import { addTreatment, moveRef, newOpening, newTreatment, setDimensions, upsertOpening } from '../../src/v2/application/editing';
import { buildRoom, DEFAULT_NEW_ROOM } from '../../src/v2/application/rooms';
import { applyScan, scanChoice, scanDims, wallItems } from '../../src/v2/application/scan';
import { analyzeLayout } from '../../src/scan/layout';
import { detectRoom } from '../../src/scan/detect';
import { makeRoomScan } from '../fixtures/synthetic';
import { turnConfig, turnRoom } from '../../src/v2/application/turn';
import { experimentBehind } from '../../src/v2/application/experiment';
import type { Room, RoomConfiguration } from '../../src/v2/domain/model';
import { createExperiment } from '../../src/v2/domain/operations';

const NOW = '2026-11-30T12:00:00.000Z';
let n = 0;
const id = () => `t${++n}`;
const newRoom = (): Room => buildRoom({ ...DEFAULT_NEW_ROOM, depth: 5.2, width: 3.9, height: 2.6, layout: '2.1' }, id, NOW);

/** Комната с местами, проёмами, обработкой и заданным местом слушателя; места выбраны. */
function furnished(): RoomConfiguration {
  let c = newRoom().current;
  c = moveRef(c, { type: 'source', id: 'spkL' }, { x: 0.7, y: 1.0 });
  c = moveRef(c, { type: 'source', id: 'spkR' }, { x: 0.7, y: 2.9 });
  c = upsertOpening(c, { ...newOpening(c, 'door', 'left', 'door1'), a0: 3.5, a1: 4.4 });
  c = upsertOpening(c, { ...newOpening(c, 'window', 'front', 'win1'), a0: 0.5, a1: 1.5 });
  c = addTreatment(c, newTreatment(c, 'panel', 'panel1'));
  c = addTreatment(c, newTreatment(c, 'diffuser', 'diff1'));
  c = { ...c, surfaces: { ...c.surfaces, left: { material: 'brick' } }, audio: { ...c.audio, sources: c.audio.sources.map((s) => (s.id === 'spkL' ? { ...s, rotationDeg: 20 } : s)) } };
  c = { ...c, simulation: { ...c.simulation, placement: { ...c.simulation.placement, listenerFixed: { x: 3.1, y: 1.6 } } } };
  return c;
}

const rounded = (v: unknown) => JSON.parse(JSON.stringify(v, (_k, x) => (typeof x === 'number' ? Math.round(x * 1e6) / 1e6 : x)));

describe('V2-064 · поворот конфигурации', () => {
  it('один поворот: размеры меняются местами, бывшая левая стена — передняя', () => {
    const c = furnished();
    const t = turnConfig(c);
    expect(t.geometry).toMatchObject({ depth: 3.9, width: 5.2 });
    expect(t.surfaces.front.material).toBe('brick');
    const door = t.openings.find((o) => o.id === 'door1')!;
    expect(door.wall).toBe('front');
    expect([door.a0, door.a1].map((v) => Math.round(v * 100) / 100)).toEqual([0.8, 1.7]);
    expect(t.openings.find((o) => o.id === 'win1')!.wall).toBe('right');
    const L = t.audio.sources.find((s) => s.id === 'spkL')!;
    expect(L.position.x).toBeCloseTo(1.0);
    expect(L.position.y).toBeCloseTo(4.5);
    expect(L.rotationDeg).toBe(-70);
    expect(t.simulation.placement.listenerFixed).toEqual({ x: 1.6, y: expect.closeTo(2.1, 6) });
    expect(t.placed).toBe(true);
  });

  it('четыре поворота возвращают комнату как была', () => {
    const c = furnished();
    const back = turnConfig(turnConfig(turnConfig(turnConfig(c))));
    expect(rounded(back)).toEqual(rounded(c));
  });

  it('пока места не выбраны, колонки и слушатель встают на исходные места у новой передней стены', () => {
    const c = newRoom().current;
    expect(c.placed).toBe(false);
    const t = turnConfig(c);
    const fresh = setDimensions(c, { depth: 3.9, width: 5.2, height: 2.6 }).config;
    for (const s of t.audio.sources) expect(s.position).toEqual(fresh.audio.sources.find((x) => x.id === s.id)!.position);
  });

  it('АЧХ на месте слушателя после поворота та же: комната физически не изменилась', () => {
    const c = furnished();
    const a = calcSetup(c, NOW), b = calcSetup(turnConfig(c), NOW);
    if (!a.ok || !b.ok) throw new Error('расчёт');
    const ra = a.result.value.response, rb = b.result.value.response;
    expect(rb.f).toEqual(ra.f);
    rb.db.forEach((v, i) => expect(v).toBeCloseTo(ra.db[i], 6));
  });
});

describe('V2-065 · стена с колонками при создании (как legacy 061)', () => {
  it('ручное создание: выбранная стена становится передней, места — исходные для повёрнутой комнаты', () => {
    const plain = newRoom();
    const r = buildRoom({ ...DEFAULT_NEW_ROOM, depth: 5.2, width: 3.9, height: 2.6, layout: '2.1', speakersWall: 'left' }, id, NOW);
    expect(r.current.geometry).toMatchObject({ depth: 3.9, width: 5.2 });
    expect(r.current.revision).toBe(plain.current.revision);
    const fresh = buildRoom({ ...DEFAULT_NEW_ROOM, depth: 3.9, width: 5.2, height: 2.6, layout: '2.1' }, id, NOW).current;
    for (const s of fresh.audio.sources) expect(r.current.audio.sources.find((x) => x.id === s.id)!.position).toEqual(s.position);
    const back = buildRoom({ ...DEFAULT_NEW_ROOM, depth: 5.2, width: 3.9, height: 2.6, layout: '2.1', speakersWall: 'back' }, id, NOW);
    expect(back.current.geometry).toMatchObject({ depth: 5.2, width: 3.9 });
  });

  it('по скану: проёмы и мебель поворачиваются вместе с комнатой', () => {
    const tri = makeRoomScan({ depth: 5, width: 4, height: 2.5, openings: true, furniture: true });
    const det = detectRoom(tri);
    const layout = analyzeLayout(tri, det.transform, det);
    const items = wallItems(layout);
    const choice = scanChoice(det, layout, items.map((i) => i.guess), layout.furniture.map(() => ({ on: true, sit: true })), false);
    const info = { fileName: 'room.glb', format: 'glb', units: det.units, unitsGuessed: det.unitsGuessed, confidence: det.confidence, depth: det.depth, width: det.width, height: det.height, warnings: det.warnings };
    const input = { ...DEFAULT_NEW_ROOM, ...scanDims(choice) };
    const right = buildRoom({ ...input, speakersWall: 'right' }, id, NOW, { choice, info }).current;
    const plain = applyScan(buildRoom(input, id, NOW).current, choice, info, id, NOW).config;
    const turned = turnConfig(turnConfig(turnConfig(plain)));
    expect(rounded(right.openings.map(({ id: _i, ...o }) => o))).toEqual(rounded(turned.openings.map(({ id: _i, ...o }) => o)));
    expect(right.openings.length).toBe(items.length);
    expect(rounded(right.interior.obstacles.map(({ id: _i, ...z }) => z))).toEqual(rounded(turned.interior.obstacles.map(({ id: _i, ...z }) => z)));
    expect(right.geometry).toMatchObject({ depth: scanDims(choice).width, width: scanDims(choice).depth });
  });
});

describe('V2-064 · поворот комнаты', () => {
  it('поворачиваются текущая конфигурация, эксперимент и варианты архива; эксперимент не начинает отставать', () => {
    let r = newRoom();
    r = { ...r, current: furnished() };
    r = createExperiment(r, id, NOW);
    r = { ...r, archive: [{ id: 'a1', name: 'Вариант', savedAt: null, origin: 'manual', measurementIds: [], layout: { listener: { x: 3, y: 1.9, z: 1.1 }, positions: { spkL: { x: 0.7, y: 1, z: 1 } }, subSettings: {}, crossoverHz: null } }] };
    const t = turnRoom(r, NOW);
    expect(t.current.geometry).toMatchObject({ depth: 3.9, width: 5.2 });
    expect(t.experimental!.geometry).toMatchObject({ depth: 3.9, width: 5.2 });
    expect(t.current.revision).toBe(r.current.revision + 1);
    expect(experimentBehind(t)).toBe(false);
    expect(t.archive[0].layout.positions.spkL).toMatchObject({ x: 1, y: expect.closeTo(4.5, 6) });
    expect(t.archive[0].layout.listener).toMatchObject({ x: 1.9, y: expect.closeTo(2.2, 6) });
  });
});

describe('V2-067 · заданное место слушателя при повороте (как legacy 065)', () => {
  it('место у передней стены не сдвигается к пределам поиска; четыре поворота возвращают его', () => {
    const base = furnished();
    let c: RoomConfiguration = { ...base, simulation: { ...base.simulation, placement: { ...base.simulation.placement, listenerFixed: { x: 0.3, y: 1.2 } } } };
    c = turnConfig(c);
    const at = c.simulation.placement.listenerFixed!;
    // у боковой стены ближе 0,5 м: место прежнее, о пределе сообщит подбор
    expect(Math.min(at.y, (c.geometry as { width: number }).width - at.y)).toBeCloseTo(0.3, 9);
    for (let k = 0; k < 3; k++) c = turnConfig(c);
    expect(c.simulation.placement.listenerFixed!.x).toBeCloseTo(0.3, 9);
    expect(c.simulation.placement.listenerFixed!.y).toBeCloseTo(1.2, 9);
  });
});
