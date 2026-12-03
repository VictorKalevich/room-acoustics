// 065: отложенные пункты 058, 063, 064 — место слушателя при повороте и после «Очистить».
import { describe, expect, it } from 'vitest';
import { clearedRoom, newProject, type Project } from '../../src/state/project';
import { changeRoom, fitConstraints } from '../../src/state/transitions';
import { turnChange } from '../../src/ui/roomSetup';

const withFixed = (x: number, y: number): Project => {
  const p = newProject();
  return { ...p, constraints: { ...p.constraints, listenerFixed: { x, y } } };
};

describe('заданное место слушателя (065)', () => {
  it('поворот не сдвигает место у передней стены; четыре поворота возвращают его', () => {
    let p = withFixed(0.3, 1.2);
    for (let k = 0; k < 4; k++) {
      const c = turnChange(p);
      p = changeRoom(c.room, c.extra, p.constraints)(p, '2026-12-04T00:00:00.000Z');
      // после первого поворота место у боковой стены, ближе 0,5 м: не сдвигается, подбор сообщит о пределе
      const { y } = p.constraints.listenerFixed!;
      if (k === 0) expect(Math.min(y, p.room.width - y)).toBeCloseTo(0.3, 9);
    }
    expect(p.constraints.listenerFixed!.x).toBeCloseTo(0.3, 9);
    expect(p.constraints.listenerFixed!.y).toBeCloseTo(1.2, 9);
  });

  it('место вне комнаты после смены размеров — внутрь пределов поиска; внутри комнаты — на месте', () => {
    const p = withFixed(0.3, 0.2);
    expect(fitConstraints(p.constraints, p.room)).toBe(p.constraints);
    const out = withFixed(p.room.depth + 1, -1).constraints;
    expect(fitConstraints(out, p.room).listenerFixed).toEqual({ x: p.room.depth - 0.2, y: 0.5 });
  });

  it('«Очистить» снимает заданное место прежней комнаты', () => {
    expect(clearedRoom(withFixed(2, 1.5)).constraints!.listenerFixed).toBeNull();
  });
});
