// Черновик конструктора комнаты (021): изменения копятся здесь и попадают в проект только по «Сохранить».
// Хранится на устройстве отдельно от проекта (не попадает в файл проекта и синхронизацию) и переживает
// перезапуск приложения: прерванный ручной ввод продолжается с того шага, где остановились.
import type { Room } from '../core/types';
import { normalizeRoom } from '../state/storage';
import { ROOM_STEPS, type RoomStep } from './navigation';

export type DimKey = 'depth' | 'width' | 'height';
export const DIMS: DimKey[] = ['depth', 'width', 'height'];

export interface RoomDraft {
  room: Room;
  /** Дальний шаг, до которого дошли по «Далее» (ручной ввод идёт по порядку). */
  reached: RoomStep;
  /** 022: размеры, введённые при ручной настройке (до ввода поля пустые). */
  entered?: DimKey[];
  /** 022: что меняли в ручной настройке (материалы «mat.<поверхность>», «furnishing») — без пометки «по умолчанию». */
  touched?: string[];
  /** Комната проекта, с которой начат черновик: комната проекта с тех пор другая — черновик устарел. */
  base?: Room;
}

const key = (id: string) => `ra-room-draft-${id}`;
const cache = new Map<string, RoomDraft | null>();

/**
 * Поля комнаты, которые меняются вне конструктора (обработка — в «Настройке», подстройка — по замеру).
 * В черновике они всегда берутся из проекта: черновик не возвращает их прежние значения при сохранении.
 * Герметичность правится в конструкторе (шаг «Стены»), поэтому берётся из черновика (022; в 021 её правка
 * в конструкторе ошибочно заменялась значением проекта).
 */
const OUTSIDE: (keyof Room)[] = ['treatments', 'treatmentsOn', 'calibration'];
export function withOutside(draft: Room, saved: Room): Room {
  const out = { ...draft } as Record<string, unknown>;
  for (const k of OUTSIDE) out[k] = saved[k];
  // герметичность выбрана вручную после подстройки: «Сбросить подстройку» не вернёт вместо неё прежнюю, а следующая
  // подстройка запомнит её как выбор до подстройки
  const cal = saved.calibration;
  if (cal?.leakageBefore && draft.leakage !== saved.leakage) {
    const { leakageBefore: _b, ...rest } = cal;
    void _b;
    out.calibration = rest;
  }
  return out as unknown as Room;
}

const stamps = new WeakMap<Room, string>();
/**
 * Метка комнаты для сравнения с основой черновика: без полей вне конструктора, после той же проверки, что при открытии
 * проекта, ключи — по порядку. Метка та же после перезапуска (проект прочитан с устройства заново) и после обновления
 * приложения, добавившего комнате поля со значениями по умолчанию.
 */
export function roomStamp(room: Room): string {
  let s = stamps.get(room);
  if (s === undefined) {
    let r = room;
    try { r = normalizeRoom(JSON.parse(JSON.stringify(room))); } catch { /* не прошла проверку — как есть */ }
    const out = { ...r } as Record<string, unknown>;
    for (const k of OUTSIDE) delete out[k];
    s = JSON.stringify(out, (_k, v: unknown) => (v && typeof v === 'object' && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1)))
      : v));
    stamps.set(room, s);
  }
  return s;
}

/**
 * Черновик проекта. room — комната проекта: черновик, начатый с другой (её повернули на обзоре, подстроили по замеру,
 * открыта другая версия проекта), удаляется — иначе «Сохранить» вернуло бы прежнюю комнату. Черновик без основы
 * (записан до неё) не проверяется.
 */
export function loadRoomDraft(projectId: string, room?: Room): RoomDraft | null {
  const d = readRoomDraft(projectId);
  if (d?.base && room && roomStamp(d.base) !== roomStamp(room)) {
    dropRoomDraft(projectId);
    return null;
  }
  return d;
}

function readRoomDraft(projectId: string): RoomDraft | null {
  if (cache.has(projectId)) return cache.get(projectId)!;
  let d: RoomDraft | null = null;
  try {
    const raw = JSON.parse(localStorage.getItem(key(projectId)) ?? 'null');
    if (raw && ROOM_STEPS.includes(raw.reached)) {
      // те же проверки, что и у проекта; объекты за стенами остаются — их покажет подтверждение «Сохранить»
      const strings = (a: unknown) => (Array.isArray(a) ? a.filter((x): x is string => typeof x === 'string') : []);
      d = {
        room: normalizeRoom(raw.room, false), reached: raw.reached,
        entered: strings(raw.entered).filter((k): k is DimKey => (DIMS as string[]).includes(k)),
        touched: strings(raw.touched),
        ...(raw.base && typeof raw.base === 'object' ? { base: raw.base as Room } : {}),
      };
    }
  } catch { d = null; }
  cache.set(projectId, d);
  return d;
}

export function saveRoomDraft(projectId: string, d: RoomDraft) {
  cache.set(projectId, d);
  try { localStorage.setItem(key(projectId), JSON.stringify(d)); } catch { /* без хранилища — только до перезапуска */ }
}

/**
 * После «Сохранить», «Не сохранять», «Сбросить черновик», применения скана, «Очистить», поворота созданной комнаты и
 * ухода из её конструктора без отличий.
 */
export function dropRoomDraft(projectId: string) {
  cache.set(projectId, null);
  try { localStorage.removeItem(key(projectId)); } catch { /* без хранилища */ }
}

/** Комната черновика отличается от сохранённой (поля вне конструктора не считаются). */
export function draftDiffers(draft: Room, saved: Room): boolean {
  return JSON.stringify(withOutside(draft, saved)) !== JSON.stringify(saved);
}
