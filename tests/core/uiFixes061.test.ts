// 061: материалы по поверхностям, поворот комнаты к выбранной стене, проверка границ поиска до расчёта.
import { describe, expect, it } from 'vitest';
import { MATERIALS, materialsFor } from '../../src/core/materials';
import { optimizePlacement, placementInputError } from '../../src/core/placement';
import { defaultConstraints, defaultRoom, defaultSources, newProject, rotatePoint, rotateRoom, rotateSetup } from '../../src/state/project';
import { TURNS_TO_FRONT, rotateTimes, stepsTurnChange } from '../../src/ui/roomSetup';
import type { Room, WallId } from '../../src/core/types';

const ids = (place: 'wall' | 'floor' | 'ceiling', current?: string) => materialsFor(place, current).map((m) => m.id);

describe('материалы по поверхностям', () => {
  it('стена — без окна, штор, потолков и полов; пол — только полы; потолок — без полов', () => {
    const wall = ids('wall'), floor = ids('floor'), ceiling = ids('ceiling');
    for (const no of ['glass', 'curtains', 'stretch-ceiling', 'acoustic-ceiling', 'parquet', 'wood-floor', 'linoleum', 'carpet-thin', 'carpet-thick']) expect(wall).not.toContain(no);
    for (const yes of ['plaster', 'brick', 'gypsum', 'concrete-painted', 'wood-panel', 'acoustic-panel']) expect(wall).toContain(yes);
    expect(floor).toEqual(['concrete-painted', 'parquet', 'wood-floor', 'linoleum', 'tile', 'carpet-thin', 'carpet-thick']);
    for (const no of ['parquet', 'wood-floor', 'linoleum', 'tile', 'carpet-thin', 'carpet-thick', 'brick', 'glass']) expect(ceiling).not.toContain(no);
    for (const yes of ['stretch-ceiling', 'acoustic-ceiling', 'plaster', 'concrete-painted']) expect(ceiling).toContain(yes);
  });

  it('каждый материал справочника подходит хотя бы одной поверхности или остаётся для покрытий; списки — из справочника', () => {
    const known = new Set(MATERIALS.map((m) => m.id));
    for (const place of ['wall', 'floor', 'ceiling'] as const) for (const id of ids(place)) expect(known.has(id)).toBe(true);
    const placed = new Set([...ids('wall'), ...ids('floor'), ...ids('ceiling')]);
    // окно и шторы — не отделка поверхности: окна отмечают на стене, шторы — в «Коврах и шторах»
    expect(MATERIALS.map((m) => m.id).filter((id) => !placed.has(id))).toEqual(['glass', 'curtains']);
  });

  it('уже выбранный неподходящий материал остаётся в списке, на своём месте справочника', () => {
    expect(ids('wall', 'glass')).toContain('glass');
    expect(ids('ceiling', 'parquet')).toContain('parquet');
    expect(ids('wall', 'plaster')).toEqual(ids('wall'));
    expect(ids('wall', 'glass').indexOf('glass')).toBe(ids('wall').indexOf('wood-panel'));
  });

  it('материалы комнаты по умолчанию есть в списках своих поверхностей', () => {
    const r = defaultRoom();
    for (const w of ['front', 'back', 'left', 'right'] as const) expect(ids('wall')).toContain(r.materials[w]);
    expect(ids('floor')).toContain(r.materials.floor);
    expect(ids('ceiling')).toContain(r.materials.ceiling);
  });
});

describe('«На этой стене колонки»: поворот комнаты к выбранной стене', () => {
  const room: Room = { ...defaultRoom(), depth: 5, width: 4, materials: { floor: 'parquet', ceiling: 'plaster', front: 'plaster', back: 'brick', left: 'gypsum', right: 'tile' } };

  it('выбранная стена становится передней; нечётное число поворотов меняет глубину и ширину местами', () => {
    for (const w of ['front', 'left', 'back', 'right'] as WallId[]) {
      const turned = rotateTimes(room, TURNS_TO_FRONT[w]);
      expect(turned.materials.front).toBe(room.materials[w]);
      const swapped = TURNS_TO_FRONT[w] % 2 === 1;
      expect([turned.depth, turned.width]).toEqual(swapped ? [4, 5] : [5, 4]);
    }
    expect(rotateTimes(room, 0)).toBe(room);
    expect(rotateTimes(room, 1)).toEqual(rotateRoom(room));
    // четыре поворота возвращают материалы стен на место
    expect(rotateTimes(room, 4).materials).toEqual(room.materials);
  });

  it('у скана счётчик поворотов растёт на число поворотов', () => {
    const p = { ...newProject(), scanInfo: { rotation: 3 } as never };
    const c = stepsTurnChange(p, room, 2);
    expect(c.room.materials.front).toBe('brick');
    expect((c.extra.scanInfo as { rotation: number }).rotation).toBe(1);
    // 065: места поворачиваются вместе с комнатой конструктора, как на обзоре; без скана — без счётчика
    const q = { ...newProject(), constraints: { ...newProject().constraints, listenerFixed: { x: 1, y: 0.6 } } };
    const one = stepsTurnChange(q, room, 1);
    expect(one.extra.scanInfo).toBeUndefined();
    expect(one.extra.current).toEqual(rotateSetup(room, q.current));
    expect(one.extra.setups).toEqual(q.setups.map(x => rotateSetup(room, x)));
    const at = rotatePoint(room, { x: 1, y: 0.6, z: 0 });
    expect(one.extra.constraints?.listenerFixed).toEqual({ x: at.x, y: at.y });
    // четыре поворота возвращают места на место
    const four = stepsTurnChange(q, room, 4);
    expect(four.extra.constraints?.listenerFixed?.x).toBeCloseTo(1, 9);
    expect(four.extra.constraints?.listenerFixed?.y).toBeCloseTo(0.6, 9);
  });
});

describe('проверка границ поиска до расчёта', () => {
  const room = defaultRoom();
  const sources = defaultSources(2, 1);
  const c = defaultConstraints(room);

  it('верные границы — без ошибки; ошибка — тот же текст, с которым остановился бы подбор', () => {
    expect(placementInputError({ room, sources, constraints: c })).toBeNull();
    const cases = [
      { ...c, listenerMinX: 1, listenerMaxX: 1 },
      { ...c, listenerMinX: 3, listenerMaxX: 2 },
      { ...c, listenerMinX: 0.4, listenerMaxX: 0.9 },
      { ...c, listenerFixed: { x: 3, y: 0.6 } },
      { ...c, speakerMinSide: 1.9 },
    ];
    for (const bad of cases) {
      const msg = placementInputError({ room, sources, constraints: bad });
      expect(msg).toBeTruthy();
      expect(() => optimizePlacement({ room, sources, constraints: bad })).toThrow(msg!);
    }
    expect(placementInputError({ room, sources, constraints: cases[0] })).toMatch(/Между границами не остаётся места для слушателя/);
  });

  it('1 м от передней и 1 м от задней стены в комнате 5 м — допустимо', () => {
    expect(placementInputError({ room, sources, constraints: { ...c, listenerMinX: 1, listenerMaxX: room.depth - 1 } })).toBeNull();
  });
});
