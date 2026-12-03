import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { pageScrollY, scrollPage } from './sheetLock';

export type Tab = 'room' | 'modes' | 'placement' | 'tuning' | 'projects' | 'measure' | 'noise' | 'voice' | 'report' | 'help' | 'about';
export type AnalysisView = 'overview' | 'list' | 'field';
export type TuningView = 'sub' | 'eq' | 'treatment';
export type MeasureView = 'sweep' | 'clap' | 'rta' | 'compare';
/** «Комната»: обзор или шаг конструктора (019). */
export type RoomStep = 'size' | 'walls' | 'floor' | 'furniture';
export type RoomView = 'overview' | RoomStep;
export const ROOM_STEPS: RoomStep[] = ['size', 'walls', 'floor', 'furniture'];
export type Destination = Tab | 'analysis' | 'analysis/list' | 'placement/auto' | 'field' | 'overview' | 'manual' | 'room/overview' | `room/${RoomStep}` | `tuning/${TuningView}` | `measure/${MeasureView}`;
export interface Route { tab: Tab; analysis: AnalysisView; placement: 'auto' | 'manual'; tuning: TuningView; measure: MeasureView; room: RoomView }
const INITIAL: Route = { tab: 'room', analysis: 'overview', placement: 'auto', tuning: 'sub', measure: 'sweep', room: 'overview' };
const TABS: Tab[] = ['room', 'modes', 'placement', 'tuning', 'projects', 'measure', 'noise', 'voice', 'report', 'help', 'about'];

/** Old bookmarks remain valid; view selection is UI state, never project data. */
export function resolveRoute(hash: string, previous: Route = INITIAL): Route {
  const path = hash.replace(/^#/, '');
  if (path === 'analysis' || path === 'overview') return { ...previous, tab: 'modes', analysis: 'overview' };
  if (path === 'modes' || path === 'analysis/list') return { ...previous, tab: 'modes', analysis: 'list' };
  if (path === 'field') return { ...previous, tab: 'modes', analysis: 'field' };
  if (path === 'manual') return { ...previous, tab: 'placement', placement: 'manual' };
  // 024: «Импорт и экспорт» объединён с «Проектами»
  if (path === 'sync') return { ...previous, tab: 'projects' };
  if (path === 'placement' || path === 'placement/auto') return { ...previous, tab: 'placement', placement: 'auto' };
  const [tab, section] = path.split('/');
  if (tab === 'room') return { ...previous, tab, room: ROOM_STEPS.includes(section as RoomStep) ? section as RoomStep : 'overview' };
  if (tab === 'tuning' && ['sub', 'eq', 'treatment'].includes(section)) return { ...previous, tab, tuning: section as TuningView };
  if (tab === 'measure' && ['sweep', 'clap', 'rta', 'compare'].includes(section)) return { ...previous, tab, measure: section as MeasureView };
  return { ...previous, tab: TABS.includes(path as Tab) ? path as Tab : 'room' };
}

export function routePath(route: Route): string {
  if (route.tab === 'modes') return { overview: 'analysis', list: 'modes', field: 'field' }[route.analysis];
  if (route.tab === 'placement') return route.placement === 'manual' ? 'manual' : 'placement';
  if (route.tab === 'tuning') return `tuning/${route.tuning}`;
  if (route.tab === 'measure') return `measure/${route.measure}`;
  if (route.tab === 'room') return route.room === 'overview' ? 'room' : `room/${route.room}`;
  return route.tab;
}

/**
 * Уход с экрана с несохранёнными данными (021): страж получает следующий адрес и решает, уходить ли сразу.
 * Вернул true — переход отложен; страж сам вызовет proceed, когда пользователь выберет «Сохранить» или «Не сохранять».
 */
export type LeaveGuard = (next: Route, proceed: () => void) => boolean;
let leaveGuard: LeaveGuard | null = null;
export function setLeaveGuard(g: LeaveGuard | null) { leaveGuard = g; }

/**
 * 065: номер записи истории — в state.i, открытые подэкраны — в state.details. По номеру «Остаться» возвращает на ту
 * запись, с которой ушли, а перенаправление на адрес предыдущей записи не оставляет двух одинаковых записей подряд.
 */
type Entry = { i?: number; details?: string[] } | null;
const entry = () => history.state as Entry;
let index = 0;
const paths = new Map<number, string>();
export const openDetails = (): string[] => entry()?.details ?? [];
/**
 * Открытые подэкраны по порядку открытия. История сверяется с ними один раз за такт: закрытие одного и открытие другого
 * в одном действии («Встать сюда») переписывает запись, а не уходит назад и вперёд асинхронными переходами.
 */
const wanted: string[] = [];
let scheduled = false;
function reconcile() {
  scheduled = false;
  const now = openDetails();
  let k = 0;
  while (k < now.length && k < wanted.length && now[k] === wanted[k]) k++;
  if (k === now.length) {
    for (const id of wanted.slice(k)) {
      const path = paths.get(index);
      index += 1;
      if (path !== undefined) paths.set(index, path);
      history.pushState({ i: index, details: [...openDetails(), id] }, '', location.href);
    }
  } else if (k === wanted.length) history.go(k - now.length);
  else history.replaceState({ i: index, details: [...wanted] }, '', location.href);
}
const later = () => { if (!scheduled) { scheduled = true; queueMicrotask(reconcile); } };
/** Подэкран открыт: своя запись с тем же адресом, «назад» закрывает его, а не уходит из раздела. */
export function holdDetail(id: string) { if (!wanted.includes(id)) { wanted.push(id); later(); } }
export function releaseDetail(id: string) {
  const at = wanted.indexOf(id);
  if (at >= 0) { wanted.splice(at, 1); later(); }
}

export function useNavigation() {
  const [route, setRoute] = useState(() => {
    // после перезапуска подэкраны закрыты: отметки открытых в текущей записи не нужны
    const s = entry();
    if (typeof s?.i === 'number') index = s.i;
    history.replaceState({ i: index }, '');
    const first = resolveRoute(location.hash);
    paths.set(index, routePath(first));
    return first;
  });
  const current = useRef(route);
  const positions = useRef(new Map<string, number>());
  const previousPath = useRef(routePath(route));
  /** Адрес, на который пользователь согласился уйти «назад» браузера: страж его больше не спрашивает. */
  const agreed = useRef<string | null>(null);
  /** «Остаться»: номер записи, на которую возвращаемся; события до возврата не обрабатываются. */
  const restoring = useRef<number | null>(null);
  /** replace — без новой записи в истории: «назад» не вернёт на адрес, с которого перенаправили. */
  const apply = (next: Route, replace = false) => {
    const prev = current.current;
    positions.current.set(routePath(prev), pageScrollY());
    const path = routePath(next);
    if (path !== routePath(prev)) {
      // Перенаправление на адрес предыдущей записи (например, с шага, введённого вручную) — шагом назад
      if (replace && paths.get(index - 1) === path) history.back();
      else {
        // запись открытого подэкрана переход заменяет: «назад» потом ведёт в раздел, а не в закрытый подэкран
        const push = !replace && !openDetails().length;
        if (push) index += 1;
        history[push ? 'pushState' : 'replaceState']({ i: index }, '', `#${path}`);
        paths.set(index, path);
      }
    }
    current.current = next;
    setRoute(next);
  };
  const go = (destination: Destination, replace = false) => {
    const prev = current.current;
    // Main tabs restore their last subsection; explicit destinations select a subsection.
    const next = TABS.includes(destination as Tab)
      ? { ...prev, tab: destination as Tab }
      : resolveRoute(destination, prev);
    if (routePath(next) !== routePath(prev) && leaveGuard?.(next, () => apply(next, replace))) return;
    apply(next, replace);
  };
  useEffect(() => {
    const previousRestoration = history.scrollRestoration;
    history.scrollRestoration = 'manual';
    const sync = () => {
      const s = entry(), from = index;
      // запись без номера — новая (адрес введён вручную, ссылка): она встала сразу за текущей
      const at = typeof s?.i === 'number' ? s.i : from + 1;
      if (typeof s?.i !== 'number') history.replaceState({ ...s, i: at }, '');
      index = at;
      if (restoring.current !== null) { if (at === restoring.current) restoring.current = null; return; }
      const next = resolveRoute(location.hash, current.current);
      paths.set(at, routePath(next));
      if (routePath(next) === routePath(current.current)) return;
      const confirmed = agreed.current === routePath(next);
      agreed.current = null;
      // «Назад» браузера с несохранёнными данными: адрес возвращается, переход — после ответа пользователя.
      // Согласие — тот же шаг по истории, без лишней записи
      if (!confirmed && leaveGuard?.(next, () => { agreed.current = routePath(next); if (at !== from) history.go(at - from); else apply(next); })) {
        // «Остаться» — обратно на запись, с которой ушли: записи «вперёд» сохраняются
        if (at !== from) { restoring.current = from; history.go(from - at); }
        else { index += 1; history.pushState({ i: index }, '', `#${routePath(current.current)}`); paths.set(index, routePath(current.current)); }
        return;
      }
      positions.current.set(routePath(current.current), pageScrollY());
      current.current = next;
      setRoute(next);
    };
    addEventListener('popstate', sync);
    addEventListener('hashchange', sync);
    // адрес мог смениться до подключения обработчиков: эффект идёт после первой отрисовки (033)
    sync();
    return () => {
      history.scrollRestoration = previousRestoration;
      removeEventListener('popstate', sync);
      removeEventListener('hashchange', sync);
    };
  }, []);
  useLayoutEffect(() => {
    const path = routePath(route);
    if (path === previousPath.current) return;
    previousPath.current = path;
    scrollPage(positions.current.get(path) ?? 0);
  }, [route]);
  return { route, go };
}
