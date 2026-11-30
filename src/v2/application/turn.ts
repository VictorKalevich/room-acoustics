// «Колонки у другой стены» (как legacy 037, строка 15): комната поворачивается на 90°, передней становится бывшая левая
// стена. Комната физически та же — всё в ней поворачивается вместе со стенами, меняется только то, какая стена передняя.
// Поэтому поворот действует сразу на текущую конфигурацию, эксперимент и архив вариантов: иначе их координаты разошлись бы.
import { rotateExtension, rotateOpening } from '../../core/geometry';
import type { Room as CoreRoom, Vec3 } from '../../core/types';
import { rotateCovering, rotatePoint, rotateTreatment, rotateZone } from '../../state/project';
import type { Room, RoomConfiguration, TreatmentItem } from '../domain/model';
import { updateConfig } from '../domain/operations';
import { placementFor, rebaseline } from './editing';

const coreRoom = (c: RoomConfiguration): CoreRoom => {
  if (c.geometry.kind !== 'rect') throw new Error('Колонки переносятся к другой стене только в прямоугольной комнате.');
  const g = c.geometry;
  return { depth: g.depth, width: g.width, height: g.height } as CoreRoom;
};

/** Направление в плане после поворота: 0 — к задней стене, плюс — к правой; в пределах (−180°, 180°]. */
const turnDeg = (deg: number) => { const a = deg - 90; return a <= -180 ? a + 360 : a; };

/**
 * Конфигурация в повёрнутой комнате. Места, мебель, обработка, проёмы, материалы стен, место для записи и заданное место
 * слушателя поворачиваются вместе с комнатой. Зона поиска слушателя — по правилу новых размеров (`placementFor`). Пока
 * места не выбраны, колонки и слушатель встают на исходные места у новой передней стены, как в legacy (`fitSetup`).
 */
export function turnConfig(c: RoomConfiguration): RoomConfiguration {
  const room = coreRoom(c);
  const D = room.depth;
  const g = c.geometry as Extract<RoomConfiguration['geometry'], { kind: 'rect' }>;
  const pt = (p: Vec3): Vec3 => rotatePoint(room, p);
  const s = c.surfaces;
  const treatment = c.treatment.items.map((t): TreatmentItem => {
    if (t.kind !== 'diffuser' && t.kind !== 'resonator') return rotateTreatment(room, t) as TreatmentItem;
    const r = rotateOpening(room, { wall: t.wall, a0: t.at, a1: t.at });
    return { ...t, wall: r.wall, at: r.a0 };
  });
  const at = c.simulation.placement.listenerFixed;
  const spot = c.voice?.spot;
  let facing = spot ? spot.facing - Math.PI / 2 : 0;
  if (facing <= -Math.PI) facing += 2 * Math.PI;
  const next: RoomConfiguration = {
    ...c,
    geometry: { ...g, depth: g.width, width: g.depth, slope: g.slope ? { ...g.slope, wall: rotateOpening(room, { wall: g.slope.wall, a0: 0, a1: 0 }).wall } : null },
    ...(c.shape ? { shape: { ...c.shape, ...(c.shape.outline ? { outline: c.shape.outline.map((p) => ({ x: p.y, y: D - p.x })) } : {}) } } : {}),
    surfaces: { floor: s.floor, ceiling: s.ceiling, front: s.left, back: s.right, left: s.back, right: s.front },
    openings: c.openings.map((o) => rotateOpening(room, o)),
    zones: c.zones.map((z) => rotateExtension(room, z)),
    audio: { ...c.audio, sources: c.audio.sources.map((x) => ({ ...x, position: pt(x.position), rotationDeg: turnDeg(x.rotationDeg) })) },
    listening: { ...c.listening, listeners: c.listening.listeners.map((l) => ({ ...l, position: pt(l.position) })) },
    interior: { ...c.interior, obstacles: c.interior.obstacles.map((z) => rotateZone(room, z)), coverings: c.interior.coverings.map((cv) => rotateCovering(room, cv)) },
    treatment: { ...c.treatment, items: treatment },
    simulation: {
      ...c.simulation,
      placement: placementFor(c.simulation.placement, g, { depth: g.width, width: g.depth, height: g.height }, at ? { x: at.y, y: D - at.x } : at),
    },
    voice: c.voice && spot ? { ...c.voice, spot: { x: spot.y, y: D - spot.x, facing } } : c.voice,
  };
  return c.placed ? next : rebaseline(next);
}

/**
 * Поворот комнаты: текущая конфигурация, эксперимент и места вариантов архива. Эксперимент, не отстававший от текущей,
 * и после поворота не отстаёт. Снимки истории и точки микрофона в записях измерений остаются как были (R74).
 */
export function turnRoom(r: Room, now: string): Room {
  const room = coreRoom(r.current);
  if (r.experimental) coreRoom(r.experimental);
  const inSync = !!r.experimental?.basedOn && r.experimental.basedOn.revision === r.current.revision;
  let next = updateConfig(r, 'current', turnConfig, now);
  if (next.experimental) {
    next = updateConfig(next, 'experimental', turnConfig, now);
    if (inSync) next = { ...next, experimental: { ...next.experimental!, basedOn: { ...next.experimental!.basedOn!, revision: next.current.revision } } };
  }
  const archive = r.archive.map((v) => ({
    ...v,
    layout: { ...v.layout, listener: rotatePoint(room, v.layout.listener), positions: Object.fromEntries(Object.entries(v.layout.positions).map(([id, p]) => [id, rotatePoint(room, p)])) },
  }));
  return { ...next, archive };
}
