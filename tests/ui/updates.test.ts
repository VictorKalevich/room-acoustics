import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemStorage } from '../state/fakeIndexedDB';

// 062: перезапуск на новую версию (src/ui/updates.ts). Состояние модуля — своё у каждого теста: модуль загружается заново.
type Options = { onRegisteredSW: (url: string, r: unknown) => void; onNeedReload: () => void };
const sw = vi.hoisted(() => ({ options: null as Options | null }));
vi.mock('virtual:pwa-register', () => ({ registerSW: (o: Options) => { sw.options = o; } }));

type Updates = typeof import('../../src/ui/updates');
let up: Updates;
let win: EventTarget;
const reload = vi.fn();

/** Регистрация service worker: active — уже установленная версия (её нет при первой установке). */
const registration = (active: object | null) =>
  Object.assign(new EventTarget(), { active, installing: null as object | null, waiting: null, update: async () => undefined });

beforeEach(async () => {
  win = new EventTarget();
  sw.options = null;
  reload.mockReset();
  vi.useFakeTimers({ toFake: ['setInterval'] });
  vi.stubGlobal('addEventListener', win.addEventListener.bind(win));
  vi.stubGlobal('sessionStorage', new MemStorage());
  vi.stubGlobal('location', { reload });
  vi.stubGlobal('document', { addEventListener: () => undefined, visibilityState: 'visible' });
  vi.stubGlobal('navigator', { onLine: true });
  vi.resetModules();
  up = await import('../../src/ui/updates');
  up.startUpdates();
  await vi.waitFor(() => expect(sw.options).not.toBeNull());
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

describe('первая установка — не обновление (P.9)', () => {
  it('updatefound без установленной версии не показывает «устанавливаю новую версию»', () => {
    const r = registration(null);
    sw.options!.onRegisteredSW('sw.js', r);
    r.dispatchEvent(new Event('updatefound'));
    expect(up.getStatus()).toBe('idle');
  });

  it('updatefound при установленной версии — «устанавливаю новую версию»', () => {
    const r = registration({});
    sw.options!.onRegisteredSW('sw.js', r);
    r.dispatchEvent(new Event('updatefound'));
    expect(up.getStatus()).toBe('updating');
  });

  it('ручная проверка во время первой установки — последняя версия', async () => {
    const r = registration(null);
    r.installing = {};
    sw.options!.onRegisteredSW('sw.js', r);
    await up.checkForUpdate(true);
    expect(up.getStatus()).toBe('latest');
    r.active = {};
    await up.checkForUpdate(true);
    expect(up.getStatus()).toBe('updating');
  });
});

describe('модуль новой версии не загрузился (P.5)', () => {
  const preloadError = () => {
    const e = new Event('vite:preloadError', { cancelable: true });
    win.dispatchEvent(e);
    return e;
  };

  it('ничего не занято — ошибка подавлена, страница перезапускается', () => {
    expect(preloadError().defaultPrevented).toBe(true);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('идёт замер — ошибка не подавлена (import отклоняется), перезапуск — после освобождения', async () => {
    up.setBusy('sweep', true);
    expect(preloadError().defaultPrevented).toBe(false);
    expect(reload).not.toHaveBeenCalled();
    up.setBusy('sweep', false);
    await vi.waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
  });

  it('повтор в течение 30 с после перезапуска — без нового перезапуска', () => {
    preloadError();
    expect(preloadError().defaultPrevented).toBe(false);
    expect(reload).toHaveBeenCalledTimes(1);
  });
});
