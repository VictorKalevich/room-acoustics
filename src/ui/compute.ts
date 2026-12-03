// Расчёты в постоянном воркере (очередь, отмена ещё не начатых задач, кэш волновой модели).
// 030: вид задачи определяет тип входных данных и результата (таблица ComputeJobs, общая с воркером).
import { isWave } from '../core/geometry';
import type { Room } from '../core/types';
import { logError } from '../state/errlog';
import { setBusy } from './updates';
import type { ComputeMessage, ComputePayload, ComputeReply, ComputeResult, ComputeType } from '../workers/computeJobs';

export type { ComputePayload, ComputeResult, ComputeType } from '../workers/computeJobs';

export interface ComputeJob<T> {
  promise: Promise<T>;
  cancel: () => void;
  /** 035: раздел задачи стал скрытым или видимым — задача, ещё ждущая в очереди, меняет приоритет. */
  setHidden: (hidden: boolean) => void;
}

interface Pending {
  type: ComputeType;
  resolve: (v: ComputeResult<ComputeType>) => void;
  reject: (e: Error) => void;
  progress?: (v: number) => void;
}

let worker: Worker | null = null;
let seq = 0;
const pending = new Map<number, Pending>();
/** 065: пока в очереди есть расчёт, перезапуск на новую версию ждёт его окончания. */
const track = () => setBusy('compute', pending.size > 0);

/** Сообщение воркеру: состав проверяет компилятор. */
const send = (w: Worker, m: ComputeMessage) => w.postMessage(m);

function getWorker(): Worker {
  if (worker) return worker;
  const w = new Worker(new URL('../workers/compute.worker.ts', import.meta.url), { type: 'module' });
  w.onmessage = (e: MessageEvent<ComputeReply>) => {
    const m = e.data;
    const p = pending.get(m.id);
    if (!p) return;
    if (m.kind === 'progress') { p.progress?.(m.value); return; }
    pending.delete(m.id);
    track();
    if (m.kind === 'done') { p.resolve(m.result); return; }
    const err = new Error(m.error);
    if (m.stack) err.stack = m.stack;
    logError('worker', err, p.type);
    p.reject(err);
  };
  w.onerror = (e) => {
    // воркер упал: отклоняем все задачи и создаём новый при следующем вызове
    const types = [...new Set([...pending.values()].map((p) => p.type))].join(', ');
    logError('worker', `${e.message || 'Воркер расчётов упал'}${e.filename ? ` (${e.filename.split('/').pop()}:${e.lineno})` : ''}`, types || undefined);
    for (const p of pending.values()) p.reject(new Error(e.message || 'Ошибка расчёта'));
    pending.clear();
    track();
    w.terminate();
    worker = null;
  };
  worker = w;
  return w;
}

/** Данные проекта — обычные объекты; JSON-копия отбрасывает всё лишнее (что до воркера доходит — см. JsonSafe). */
function jsonCopy<T>(v: T): T {
  return JSON.parse(JSON.stringify(v)) as T;
}

/** `hidden` — задачу ставит скрытый раздел (035): она ждёт задачи видимых; у видимых сообщение прежнее, без поля. */
export function compute<K extends ComputeType>(type: K, payload: ComputePayload<K>, onProgress?: (v: number) => void, hidden = false): ComputeJob<ComputeResult<K>> {
  const w = getWorker();
  const id = ++seq;
  let settled = false;
  const promise = new Promise<ComputeResult<K>>((resolve, reject) => {
    pending.set(id, {
      type,
      // ответ с этим id — результат этой задачи, то есть вида K
      resolve: (v) => { settled = true; resolve(v as ComputeResult<K>); },
      reject: (e) => { settled = true; reject(e); },
      progress: onProgress,
    });
  });
  track();
  send(w, hidden ? { id, type, payload: jsonCopy(payload), hidden } : { id, type, payload: jsonCopy(payload) });
  let isHidden = hidden;
  return {
    promise,
    cancel: () => {
      if (settled) return;
      settled = true;
      pending.delete(id);
      track();
      send(w, { cancel: id });
    },
    setHidden: (h) => {
      if (settled || h === isHidden) return;
      isHidden = h;
      send(w, { priority: id, hidden: h });
    },
  };
}

/**
 * Где считать (034, единственное место выбора): прямоугольная модель — сразу в основном потоке (3–6 мс на оценку),
 * волновая — в воркере. Используют `local` хуков useCompute.ts и оценки сохранённых вариантов «Вручную».
 */
export const inMainThread = (room: Room): boolean => !isWave(room);
