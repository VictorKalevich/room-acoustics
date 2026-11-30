import { beforeAll, describe, expect, it } from 'vitest';
import { defaultRoom, rotateRoom } from '../../src/state/project';
import { normalizeRoom } from '../../src/state/storage';
import type { Room } from '../../src/core/types';

// хранилище браузера для node-окружения тестов
const store = new Map<string, string>();
beforeAll(() => {
  (globalThis as { localStorage?: unknown }).localStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => { store.set(k, v); },
    removeItem: (k: string) => { store.delete(k); },
  };
});
const draft = () => import('../../src/ui/roomDraft');

const sofa = { id: 'sofa', kind: 'furniture' as const, furniture: 'sofa' as const, name: 'Диван', x0: 3.5, x1: 4.4, y0: 1, y1: 3, canSit: true };

describe('черновик конструктора (021)', () => {
  it('поля вне конструктора берутся из проекта и не делают черновик изменённым', async () => {
    const { draftDiffers, withOutside } = await draft();
    const saved: Room = { ...defaultRoom(), treatmentsOn: false, treatments: [] };
    const d: Room = { ...saved, treatmentsOn: true, calibration: { dampingScale: 1.2 } };
    expect(withOutside(d, saved)).toMatchObject({ treatmentsOn: false, calibration: saved.calibration });
    expect(draftDiffers(d, saved)).toBe(false);
    // герметичность правится в конструкторе (022)
    expect(withOutside({ ...saved, leakage: 'sealed' }, saved).leakage).toBe('sealed');
    expect(draftDiffers({ ...saved, leakage: 'sealed' }, saved)).toBe(true);
    expect(draftDiffers({ ...d, depth: 6 }, saved)).toBe(true);
  });

  it('герметичность, выбранная вручную после подстройки, снимает «до подстройки»; сама подстройка остаётся', async () => {
    const { withOutside } = await draft();
    const saved: Room = { ...defaultRoom(), leakage: 'door', calibration: { dampingScale: 1.2, model: 2, source: 'Замер', leakageBefore: 'typical' } };
    const manual = withOutside({ ...saved, leakage: 'sealed' }, saved);
    expect(manual.leakage).toBe('sealed');
    expect(manual.calibration).toEqual({ dampingScale: 1.2, model: 2, source: 'Замер' });
    expect(manual.calibration).not.toHaveProperty('leakageBefore');
    // герметичность не меняли (или вернули прежнюю) — подстройка как в проекте
    expect(withOutside({ ...saved, depth: 6 }, saved).calibration).toBe(saved.calibration);
    expect(withOutside({ ...saved, leakage: 'sealed', calibration: null }, { ...saved, calibration: null }).calibration).toBeNull();
  });

  it('переживает перезапуск; мебель за стенами не обрезается молча — её покажет «Сохранить»', async () => {
    const { loadRoomDraft } = await draft();
    store.set('ra-room-draft-p1', JSON.stringify({ room: { ...defaultRoom(), depth: 3, zones: [sofa] }, reached: 'floor' }));
    const d = loadRoomDraft('p1')!;
    expect(d.reached).toBe('floor');
    expect(d.room.depth).toBe(3);
    expect(d.room.zones).toEqual([sofa]);
  });

  it('повреждённый черновик не открывается; «Сбросить» удаляет его', async () => {
    const { dropRoomDraft, loadRoomDraft, saveRoomDraft } = await draft();
    store.set('ra-room-draft-p2', JSON.stringify({ room: { ...defaultRoom(), depth: 80 }, reached: 'walls' }));
    expect(loadRoomDraft('p2')).toBeNull();
    saveRoomDraft('p3', { room: defaultRoom(), reached: 'walls' });
    expect(store.has('ra-room-draft-p3')).toBe(true);
    dropRoomDraft('p3');
    expect(store.has('ra-room-draft-p3')).toBe(false);
    expect(loadRoomDraft('p3')).toBeNull();
  });

  it('метка комнаты проекта — та же после перечитывания с устройства и при другом порядке ключей', async () => {
    const { roomStamp } = await draft();
    const room: Room = { ...defaultRoom(), zones: [sofa] };
    const reread = normalizeRoom(JSON.parse(JSON.stringify(room)));
    const reordered = Object.fromEntries(Object.entries(room).toReversed()) as unknown as Room;
    expect(roomStamp(reread)).toBe(roomStamp(room));
    expect(roomStamp(reordered)).toBe(roomStamp(room));
    // поля вне конструктора в метку не входят
    expect(roomStamp({ ...room, treatmentsOn: !room.treatmentsOn, calibration: { dampingScale: 1.3 } })).toBe(roomStamp(room));
    expect(roomStamp({ ...room, leakage: 'sealed' })).not.toBe(roomStamp(room));
    expect(roomStamp(rotateRoom(room))).not.toBe(roomStamp(room));
  });

  it('черновик, начатый с другой комнаты проекта, удаляется; черновик без основы открывается', async () => {
    const { loadRoomDraft, saveRoomDraft } = await draft();
    const room = defaultRoom();
    saveRoomDraft('p4', { room: { ...room, depth: 4.5 }, reached: 'walls', base: room });
    expect(loadRoomDraft('p4', room)?.room.depth).toBe(4.5);
    expect(loadRoomDraft('p4')?.reached).toBe('walls');
    // комнату проекта повернули на обзоре
    expect(loadRoomDraft('p4', rotateRoom(room))).toBeNull();
    expect(store.has('ra-room-draft-p4')).toBe(false);
    expect(loadRoomDraft('p4', room)).toBeNull();
    // основа переживает перезапуск
    store.set('ra-room-draft-p5', JSON.stringify({ room: { ...room, depth: 4.5 }, reached: 'floor', base: room }));
    expect(loadRoomDraft('p5', normalizeRoom(JSON.parse(JSON.stringify(room))))?.reached).toBe('floor');
    // и обновление приложения: основа записана, когда у комнаты ещё не было поля, — теперь оно по умолчанию у обеих
    const older: Partial<Room> = { ...room };
    delete older.temperatureC;
    store.set('ra-room-draft-p7', JSON.stringify({ room: { ...room, depth: 4.5 }, reached: 'floor', base: older }));
    expect(loadRoomDraft('p7', normalizeRoom(JSON.parse(JSON.stringify(room))))?.reached).toBe('floor');
    // записан до основы
    store.set('ra-room-draft-p6', JSON.stringify({ room: { ...room, depth: 4.5 }, reached: 'walls' }));
    expect(loadRoomDraft('p6', rotateRoom(room))?.room.depth).toBe(4.5);
  });
});
