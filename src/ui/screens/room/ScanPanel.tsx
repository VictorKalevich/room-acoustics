// Скан комнаты (020). Выбор файла → разбор и распознавание → сразу применение к комнате, как если бы
// нажали «Применить размеры». Исходный скан хранится на устройстве и виден только в «Поправить границы
// комнаты»; в остальное время здесь показывается модель комнаты проекта — та же, по которой идут расчёты.
// 021: пока комната не создана, блок появляется только на время разбора файла (выбор — в «С чего начать»);
// у комнаты, настроенной вручную, это просто «3D-модель» без упоминаний скана.
// 022: применённый скан ведёт в те же шаги, что и ручной ввод («Сохранить» в конце создаёт комнату);
// при уверенности ниже 50 % сначала открывается «Поправить границы комнаты»; сама кнопка поправки —
// в группе «Изменить комнату» и на шаге «Размеры», здесь — блок поправки (по просьбе requestScanFix).
// 037: применение и поправка — операции roomSetup: проект, черновик конструктора и скан на устройстве.
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import type { FunctionComponent } from 'preact';
import type { Object3D } from 'three';
import type { Project } from '../../../state/project';
import type { Room, WallId } from '../../../core/types';
import type { DetectResult, Units } from '../../../scan/detect';
import type { LayoutResult } from '../../../scan/layout';
import type { WallItemKind } from '../../../core/wallItems';
import { SIT_DEFAULT, defaultChoice, foundWallItems, scanProblem, type ScanChoice } from '../../../scan/apply';
import { loadStoredScan } from '../../../state/storage';
import type { DetectDone, LayoutDone, RunScanWorker, ScanMessage, ScanReply, ScanRequest } from '../../../workers/detectJobs';
import { LayoutEditor, sameRect, type Rect } from '../../components/LayoutEditor';
import { useSectionVisible } from '../../components/SectionVisibility';
import { Panel, SelectField, Note, Segmented } from '../../design-system';
import { S } from '../../strings';
import { fmt, fmtInt } from '../../format';
import { logError } from '../../../state/errlog';
import { onScanFixRequest } from '../../scanFix';
import type { Destination } from '../../navigation';
import { applyScan, applyScanFix, scanFits, type ScanFile } from '../../roomSetup';
import { setBusy } from '../../updates';

type ScanState =
  | { phase: 'idle' }
  | { phase: 'loading' | 'detecting'; fileName: string }
  | { phase: 'error'; message: string }
  | { phase: 'done'; fileName: string };

/** Исходный скан в памяти: из выбранного файла (preview — его сцена) или из хранилища (preview нет). */
interface Loaded extends ScanFile {
  preview: Object3D | null;
}

/** 048: размеры границ — как у комнаты при применении (scanRoom), иначе разметка выходит за её стены на доли миллиметра. */
const mm = (v: number) => Math.round(v * 1000) / 1000;

/** Модуль разбора не загрузился (новая версия, перезапуск отложен до конца измерения; нет сети) — понятный текст вместо адреса модуля. */
const part = <T,>(load: Promise<T>) => load.catch((e: unknown) => { throw new Error(S.scan.partFailed, { cause: e }); });

/** Выбор, применённый к комнате, и распознавание, из которого он получен: к ним возвращают «Отмена» и новое открытие поправки. */
interface Applied {
  choice: ScanChoice;
  units: Units;
  file: Loaded;
  det: DetectResult;
  initial: { layout: LayoutResult; rect: Rect };
  /** Выбор единиц, с которым получено распознавание. */
  pick: Units | 'auto';
}

export function ScanPanel({ project, onRoom, onGo, onBusy }: {
  project: Project;
  onRoom: (room: Room, extra?: Partial<Project>) => void;
  onGo?: (t: Destination) => void;
  /** Идёт разбор файла или распознавание. */
  onBusy?: (busy: boolean) => void;
}) {
  const [state, setState] = useState<ScanState>({ phase: 'idle' });
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [det, setDet] = useState<DetectResult | null>(null);
  const [units, setUnits] = useState<Units | 'auto'>('auto');
  const [Preview, setPreview] = useState<FunctionComponent<any> | null>(null);
  const [layout, setLayout] = useState<LayoutResult | null>(null);
  const [rect, setRect] = useState<Rect | null>(null);
  const [takeLayout, setTakeLayout] = useState(true);
  const [initial, setInitial] = useState<{ layout: LayoutResult; rect: Rect } | null>(null);
  const [kinds, setKinds] = useState<WallItemKind[]>([]);
  const [furnUse, setFurnUse] = useState<{ on: boolean; sit: boolean }[]>([]);
  /** Открыта «Поправить границы комнаты»; problem — новый скан распознан с ошибкой и не применён. */
  const [editing, setEditing] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [justApplied, setJustApplied] = useState(false);
  const [missing, setMissing] = useState(false);
  /** Выбор, применённый к комнате сейчас: от его границ считается сдвиг при поправке. */
  const applied = useRef<Applied | null>(null);
  const relaySeq = useRef(0);
  const [relaying, setRelaying] = useState(false);
  /** Границы, для которых найдены проёмы и мебель на экране; с другими «Применить» закрыто до нового поиска. */
  const [layoutFor, setLayoutFor] = useState<Rect | null>(null);
  const [relayFailed, setRelayFailed] = useState(false);
  /** Разбор файла или чтение скана с устройства: начатое позже отменяет прежнее. */
  const scanRun = useRef(0);
  /** Распознавание (новый файл, другие единицы): ответ на прежний запрос отбрасывается. */
  const detectSeq = useRef(0);
  /** Выбор единиц, с которым получено распознавание на экране. */
  const detPick = useRef<Units | 'auto'>('auto');
  // экран мог смениться (другой проект), пока файл разбирался: результат к новому проекту не применяем
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  // разбор долгий: к его концу проект мог измениться, а раздел — уйти с экрана (тогда без перехода к шагам)
  const latest = useRef(project);
  latest.current = project;
  const visible = useSectionVisible();
  const onScreen = useRef(visible);
  onScreen.current = visible;
  const found = useMemo(() => (layout ? foundWallItems(layout) : []), [layout]);
  const furn = useMemo(() => layout?.furniture ?? [], [layout]);
  const input = useRef<HTMLInputElement>(null);
  const hasScan = !!project.scanInfo;

  // модель комнаты проекта; three.js грузится, когда блок близко к экрану
  const [RoomModel, setRoomModel] = useState<FunctionComponent<{ room: Room }> | null>(null);
  const modelSlot = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = modelSlot.current;
    if (RoomModel || !el) return;
    const load = () => import('../../components/RoomPreview').then((m) => setRoomModel(() => m.default)).catch(() => undefined);
    if (typeof IntersectionObserver === 'undefined') { void load(); return; }
    const io = new IntersectionObserver((es) => {
      if (es.some((e) => e.isIntersecting)) { io.disconnect(); void load(); }
    }, { rootMargin: '300px' });
    io.observe(el);
    return () => io.disconnect();
    // место под модель появляется и после поправки, и когда комната создана (021)
  }, [editing, RoomModel, project.roomReady]);

  // 030: запросы и ответы воркера — в detectJobs.ts; тип ответа выводится из вида запроса (RunScanWorker).
  // На каждый запрос воркер отвечает одним ответом того же вида — это и закрепляет приведение.
  const runWorker = ((msg: ScanRequest, tri: Float32Array) =>
    new Promise<DetectDone | LayoutDone>((resolve, reject) => {
      const w = new Worker(new URL('../../../workers/detect.worker.ts', import.meta.url), { type: 'module' });
      w.addEventListener('message', (e: MessageEvent<ScanReply>) => {
        w.terminate();
        if (e.data.ok) resolve(e.data);
        else reject(new Error(e.data.error));
      });
      w.addEventListener('error', (e) => { w.terminate(); reject(new Error(e.message || 'Ошибка анализа скана')); });
      const copy = tri.slice();
      const m: ScanMessage = { ...msg, triangles: copy };
      w.postMessage(m, [copy.buffer]);
    })) as RunScanWorker;
  const detect = (l: Loaded, u: Units | 'auto') =>
    runWorker({ units: u === 'auto' ? undefined : u, labels: l.labels }, l.triangles);

  /** Показать выбор в блоке поправки; поиск для прежних границ, если шёл, больше не нужен. */
  const showChoice = (c: ScanChoice) => {
    relaySeq.current++;
    setRelaying(false);
    setRelayFailed(false);
    setLayout(c.layout);
    setRect(c.rect);
    setLayoutFor(c.rect);
    setKinds(c.kinds);
    setFurnUse(c.furniture);
    setTakeLayout(c.takeCorridor);
  };
  /** Вернуть на экран применённое: файл, распознавание и выбор. */
  const showApplied = (a: Applied) => {
    setLoaded(a.file);
    setDet(a.det);
    setInitial(a.initial);
    setUnits(a.pick);
    detPick.current = a.pick;
    showChoice(a.choice);
  };
  const defaultsFor = (l: LayoutResult) => {
    setKinds(foundWallItems(l).map((f) => f.guess));
    setFurnUse(l.furniture.map((f) => ({ on: true, sit: SIT_DEFAULT.has(f.name) })));
  };
  /** Распознавание с нуля (новый файл или другие единицы): границы — вся найденная комната. null — запрос устарел. */
  const detectAll = async (l: Loaded, u: Units | 'auto') => {
    const seq = ++detectSeq.current;
    const r = await detect(l, u).catch((e: unknown) => { if (seq === detectSeq.current) throw e; return null; });
    if (!r || seq !== detectSeq.current) return null;
    const rc0 = { x0: 0, x1: r.result.depth, y0: 0, y1: r.result.width };
    setDet(r.result);
    detPick.current = u;
    setInitial({ layout: r.layout, rect: rc0 });
    const c = defaultChoice(r.layout, r.result.height, rc0);
    showChoice(c);
    return { det: r.result, initial: { layout: r.layout, rect: rc0 }, choice: c };
  };

  /** Повторный поиск проёмов и коридора для выбранного прямоугольника (контур скана сохраняется). */
  const relayout = async (rc: Rect, from: { loaded: Loaded | null; det: DetectResult | null; layout: LayoutResult | null } = { loaded, det, layout }) => {
    const { loaded: scan, det: found0, layout: base } = from;
    if (!scan || !found0 || !base) return;
    const t = found0.transform.slice();
    t[12] -= rc.x0;
    t[13] -= rc.y0;
    // пока идёт поиск для новых границ, «Применить» закрыто: иначе новые границы применились бы с проёмами прежних;
    // ответ на устаревший запрос (границы уже другие, «Сбросить») отбрасывается
    const seq = ++relaySeq.current;
    setRelaying(true);
    setRelayFailed(false);
    try {
      const r = await runWorker({ type: 'layout', labels: scan.labels, transform: t, dims: { depth: mm(rc.x1 - rc.x0), width: mm(rc.y1 - rc.y0), height: found0.height } }, scan.triangles);
      if (seq !== relaySeq.current) return;
      const next = { ...base, openings: r.layout.openings, windows: r.layout.windows, furniture: r.layout.furniture, extension: r.layout.extension };
      setLayout(next);
      setLayoutFor(rc);
      defaultsFor(next);
    } catch {
      // на экране остаются проёмы прежних границ: с новыми их не применить
      if (seq === relaySeq.current) setRelayFailed(true);
    } finally {
      if (seq === relaySeq.current) setRelaying(false);
    }
  };
  const resetToInitial = () => {
    if (!initial) return;
    relaySeq.current++;
    setRelaying(false);
    setRelayFailed(false);
    setRect(initial.rect);
    setLayout(initial.layout);
    setLayoutFor(initial.rect);
    defaultsFor(initial.layout);
  };

  /** Первое применение скана или новый скан поверх применённого (037, строки 1–2). */
  const applyFirst = (l: Loaded, d: DetectResult, init: { layout: LayoutResult; rect: Rect }, c: ScanChoice, u: Units | 'auto') => {
    applyScan(latest.current, { file: l, det: d, initial: init, choice: c, units: u }, { onRoom, onGo: onScreen.current ? onGo : undefined });
    applied.current = { choice: c, units: d.units, file: l, det: d, initial: init, pick: u };
  };

  /** Поправка границ того же скана: найденное пересоздаётся, ручное остаётся на своих местах (037, строка 3). */
  const applyFix = (l: Loaded, d: DetectResult, init: { layout: LayoutResult; rect: Rect }, c: ScanChoice, u: Units | 'auto') => {
    applyScanFix(project, { file: l, det: d, initial: init, choice: c, units: u }, applied.current, { onRoom, onGo });
    applied.current = { choice: c, units: d.units, file: l, det: d, initial: init, pick: u };
  };

  const onFile = async (file: File) => {
    const run = ++scanRun.current;
    const stale = () => !alive.current || run !== scanRun.current;
    setEditing(false);
    setProblem(null);
    setJustApplied(false);
    setMissing(false);
    setDet(null);
    setLoaded(null);
    setLayout(null);
    setRect(null);
    setInitial(null);
    setUnits('auto');
    setState({ phase: 'loading', fileName: file.name });
    // файл могли выбрать с карточки «С чего начать» вверху — показываем, где идёт разбор
    requestAnimationFrame(() => document.getElementById('scan-panel')?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
    try {
      const [{ loadScan }, preview] = await Promise.all([
        part(import('../../../scan/load')),
        part(import('../../components/ScanPreview')),
      ]);
      if (stale()) return;
      setPreview(() => preview.default);
      const s = await loadScan(file);
      if (stale()) return;
      const l: Loaded = { preview: s.preview, triangles: s.triangles, labels: s.labels, format: s.format, count: s.triangleCount, decimated: s.decimated, dropped: s.dropped, fileName: file.name };
      setLoaded(l);
      setState({ phase: 'detecting', fileName: file.name });
      const r = await detectAll(l, 'auto');
      if (!r || stale()) return;
      setState({ phase: 'done', fileName: file.name });
      if (scanProblem(r.det)) {
        // явно неверное распознавание: комнату не трогаем, сразу открываем поправку
        setProblem(S.scan.problem);
        setEditing(true);
        return;
      }
      if (r.det.confidence < 0.5) {
        // 022: неуверенное распознавание — сначала проверить границы, потом применить
        setProblem(S.scan.lowFirst(Math.round(r.det.confidence * 100)));
        setEditing(true);
        return;
      }
      applyFirst(l, r.det, r.initial, r.choice, 'auto');
    } catch (e) {
      if (stale()) return;
      logError('scan', e, `${file.name}, ${Math.round(file.size / 1024)} КБ`);
      setState({ phase: 'error', message: (e as Error).message || S.errors.generic });
    }
  };

  const changeUnits = async (u: Units | 'auto') => {
    if (!loaded) return;
    setUnits(u);
    setState({ phase: 'detecting', fileName: loaded.fileName });
    try {
      if (await detectAll(loaded, u)) setState({ phase: 'done', fileName: loaded.fileName });
    } catch (e) {
      // на экране прежнее распознавание — и его единицы
      setUnits(detPick.current);
      setState({ phase: 'error', message: (e as Error).message });
    }
  };

  /**
   * Проект мог вернуться к версии с другими границами (сохранённая копия, файл): поправка открывается с границами,
   * по которым построена комната проекта, а проёмы и мебель для них ищутся заново.
   */
  const showProjectRect = (c: ScanChoice, from: { loaded: Loaded; det: DetectResult; layout: LayoutResult }) => {
    const pr = project.scanInfo?.applied;
    if (!pr || pr.units !== from.det.units) return;
    const same = (['x0', 'x1', 'y0', 'y1'] as const).every((k) => Math.abs(pr.rect[k] - c.rect[k]) < 1e-6);
    if (same) return;
    setRect(pr.rect);
    void relayout(pr.rect, from);
  };

  /**
   * «Поправить границы комнаты»: скан из памяти (этот сеанс) или из хранилища устройства — если это скан, из которого
   * построена комната проекта (037: сохранённая копия могла получить скан, применённый после «Очистить»).
   */
  const openEditor = async () => {
    const run = ++scanRun.current;
    detectSeq.current++;
    setMissing(false);
    setJustApplied(false);
    const a = applied.current;
    if (a && scanFits(project.scanInfo, { fileName: a.file.fileName, format: a.file.format, det: a.det })) {
      if (busy) setState({ phase: 'idle' });
      showApplied(a);
      showProjectRect(a.choice, { loaded: a.file, det: a.det, layout: a.choice.layout });
      setEditing(true);
      return;
    }
    setState({ phase: 'loading', fileName: project.scanInfo?.fileName ?? '' });
    try {
      const [stored, preview] = await Promise.all([
        loadStoredScan(project.id).catch(() => undefined),
        part(import('../../components/ScanPreview')),
      ]);
      if (!alive.current || run !== scanRun.current) return;
      setPreview(() => preview.default);
      setState({ phase: 'idle' });
      if (!stored || !scanFits(project.scanInfo, stored)) { setMissing(true); return; }
      const l: Loaded = { preview: null, triangles: stored.triangles, labels: stored.labels, format: stored.format, count: stored.count, decimated: stored.decimated, dropped: stored.dropped, thinned: stored.thinned, fileName: stored.fileName };
      applied.current = { choice: stored.applied, units: stored.det.units, file: l, det: stored.det, initial: stored.initial, pick: stored.units };
      showApplied(applied.current);
      showProjectRect(stored.applied, { loaded: l, det: stored.det, layout: stored.applied.layout });
      setEditing(true);
    } catch (e) {
      if (!alive.current || run !== scanRun.current) return;
      setState({ phase: 'error', message: (e as Error).message || S.errors.generic });
    }
  };

  const choice = (): ScanChoice | null => (det && layout && rect
    ? { height: det.height, rect, layout, kinds, furniture: furnUse, takeCorridor: takeLayout }
    : null);
  const rectProblem = det && rect ? scanProblem({ depth: rect.x1 - rect.x0, width: rect.y1 - rect.y0, height: det.height }) : null;
  const fresh = !!rect && !!layoutFor && sameRect(rect, layoutFor);

  const apply = () => {
    const c = choice();
    if (!c || !loaded || !det || !initial || rectProblem || !fresh) return;
    const first = !!problem || !hasScan;
    if (first) applyFirst(loaded, det, initial, c, units);
    else applyFix(loaded, det, initial, c, units);
    setProblem(null);
    setEditing(false);
    setJustApplied(!first && project.roomReady);
  };

  /**
   * «Отмена»: новый скан с ошибкой — забыть; поправка — закрыть без изменений (применённое не трогается, на экране —
   * снова его распознавание, даже если меняли единицы).
   */
  const cancel = () => {
    setEditing(false);
    detectSeq.current++;
    if (problem) {
      setProblem(null);
      setLoaded(null);
      setDet(null);
      setLayout(null);
      setState({ phase: 'idle' });
      return;
    }
    if (applied.current) showApplied(applied.current);
    if (busy || state.phase === 'error') setState({ phase: 'idle' });
  };

  // просьба открыть поправку (группа «Изменить комнату», шаг «Размеры»)
  useEffect(() => onScanFixRequest(() => {
    void openEditor();
    requestAnimationFrame(() => document.getElementById('scan-panel')?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
  }));

  const busy = state.phase === 'loading' || state.phase === 'detecting';
  useEffect(() => { onBusy?.(busy); }, [busy]); // eslint-disable-line react-hooks/exhaustive-deps
  // 065: разбор файла — как замер: перезапуск на новую версию ждёт его окончания.
  useEffect(() => { setBusy('scan', busy); return () => setBusy('scan', false); }, [busy]);
  const model = project.room;
  const count = (kind: 'window' | 'door') => (model.features ?? []).filter((f) => f.kind === kind).length;
  const ready = project.roomReady;
  const fileInput = (
      <input
        ref={input}
        type="file"
        accept=".obj,.glb,.gltf,.ply,.stl,model/gltf-binary,model/obj,model/stl"
        class="visually-hidden"
        id="scan-file"
        onChange={(e) => {
          const f = (e.target as HTMLInputElement).files?.[0];
          if (f) onFile(f);
          (e.target as HTMLInputElement).value = '';
        }}
      />
  );
  // комнаты ещё нет и файл не разбирается — выбор файла в «С чего начать», здесь только поле выбора
  if (!ready && !busy && !editing && !missing && state.phase !== 'error') return fileInput;
  return (
    <Panel title={hasScan || !ready ? S.room.scan : S.room.model3d} id="scan-panel">
      {fileInput}

      {busy && (
        <p class="progress-text" role="status">
          <span class="spinner" aria-hidden="true" /> {state.phase === 'loading' ? S.room.loading : S.room.detecting}
        </p>
      )}
      {state.phase === 'error' && <Note tone="warn">{state.message}</Note>}
      {missing && <Note>{S.scan.missing}</Note>}

      {ready && !editing && (
        <div class="scan-result" ref={modelSlot}>
          {RoomModel ? <RoomModel room={project.room} /> : <div class="scan-preview" aria-hidden="true" />}
          <p class="muted small">{hasScan ? S.scan.modelNote : S.room.modelNote}</p>
        </div>
      )}

      {hasScan && !editing && (
        <>
          <p class="small" data-testid="scan-summary">
            {S.scan.summary(project.scanInfo!.fileName, `${fmt(model.depth, 2)} × ${fmt(model.width, 2)} × ${fmt(model.height, 2)}`,
              count('window'), count('door'), (model.openings ?? []).length, (model.zones ?? []).filter((z) => z.kind === 'furniture').length, (model.extensions ?? []).length)}
          </p>
          {project.scanInfo!.confidence < 0.5 && <Note tone="warn">{S.scan.lowConfidence}</Note>}
          {/* 022: после первого скана — шаги проверки и «Что дальше» на обзоре; здесь — только итог поправки */}
          {justApplied && <Note tone="good">{S.room.applied}</Note>}
        </>
      )}

      {editing && det && loaded && layout && rect && (
        <div class="scan-found">
          <h3 class="subhead">{S.scan.fixTitle}</h3>
          {problem && <Note tone="warn">{problem}</Note>}
          <p class="small">{S.scan.fixIntro}</p>
          <div class="scan-result">
            <span><span class="tag">{S.scan.rawTag}</span></span>
            {Preview && (
              <Preview object={loaded.preview} triangles={loaded.triangles} transform={det.transform}
                box={{ x0: rect.x0, y0: rect.y0, depth: rect.x1 - rect.x0, width: rect.y1 - rect.y0, height: det.height }} />
            )}
            <p class="muted small">
              {loaded.fileName} — {S.room.triangles(fmtInt(loaded.count))}{loaded.thinned ? S.scan.thinned : ''}
            </p>
            {loaded.decimated && <Note>{S.room.decimated}</Note>}
            {loaded.dropped > 0 && <Note tone="warn">{S.room.dropped(loaded.dropped)}</Note>}
          </div>
          <h3 class="subhead">{S.room.found}</h3>
          <p class="scan-dims">
            {fmt(rect ? rect.x1 - rect.x0 : det.depth, 2)} × {fmt(rect ? rect.y1 - rect.y0 : det.width, 2)} × {fmt(det.height, 2)} <small>м</small>
          </p>
          {layout && rect && (
            <>
              <LayoutEditor
                layout={layout}
                marks={found.map((f, i) => ({ wall: f.wall, a0: f.a0, a1: f.a1, kind: kinds[i] ?? f.guess }))}
                rect={rect}
                height={det.height}
                onRect={(r) => { setRect(r); }}
                onRectDone={relayout}
              />
              <div class="btn-row">
                <button
                  type="button"
                  class="btn btn--small btn--ghost"
                  disabled={!initial || (sameRect(rect, initial.rect) && fresh)}
                  onClick={resetToInitial}
                >
                  {S.layout.reset}
                </button>
              </div>
              <p class="muted small">{S.layout.hint}</p>
              {relayFailed && <Note tone="warn">{S.layout.relayFailed}</Note>}
              {layout.extension && (
                <>
                  <p class="small">
                    {S.layout.corridorFound(
                      S.openings.wallsShort[layout.extension.wall],
                      fmt(layout.extension.depth, 2),
                      fmt(layout.extension.a1 - layout.extension.a0, 2),
                      fmt(layout.extension.arch.a1 - layout.extension.arch.a0, 2),
                    )}
                  </p>
                  <label class="check">
                    <input type="checkbox" checked={takeLayout} onChange={(e) => setTakeLayout((e.target as HTMLInputElement).checked)} />
                    <span>{S.layout.takeFound}</span>
                  </label>
                </>
              )}
              {found.length > 0 && (
                <div class="found-openings">
                  <h4 class="subhead">{S.layout.foundTitle}</h4>
                  {found.map((f, i) => {
                    const wall = S.openings.wallsShort[f.wall];
                    return (
                      <div key={i} class="found-opening">
                        <span class="small">
                          {S.layout.foundItem(S.layout.guess[f.guess], wall, fmt(f.a1 - f.a0, 2), fmt(f.top, 2), f.bottom > 0.05 ? fmt(f.bottom, 2) : null)}
                        </span>
                        <SelectField
                          label={S.layout.whatIsIt}
                          value={kinds[i] ?? f.guess}
                          options={(['arch', 'door', 'window'] as WallItemKind[]).map((k) => ({ value: k, label: S.layout.kinds[k] }))}
                          onChange={(v) => { setKinds((ks) => ks.map((x, j) => (j === i ? (v as WallItemKind) : x))); }}
                        />
                      </div>
                    );
                  })}
                  <p class="muted small">{S.layout.kindsNote}</p>
                </div>
              )}
              {furn.length > 0 && (
                <div class="found-openings">
                  <h4 class="subhead">{S.layout.furnitureTitle}</h4>
                  {furn.map((f, i) => (
                    <div key={i} class="found-opening">
                      <span class="small">{S.layout.furnitureItem(S.layout.furnitureNames[f.name] ?? S.layout.furnitureOther, fmt(f.x1 - f.x0, 2), fmt(f.y1 - f.y0, 2), fmt(f.top, 2))}</span>
                      <label class="check">
                        <input type="checkbox" checked={furnUse[i]?.on ?? true} onChange={(e) => { const v = (e.target as HTMLInputElement).checked; setFurnUse((u) => u.map((x, j) => (j === i ? { ...x, on: v } : x))); }} />
                        <span>{S.layout.furnitureUse}</span>
                      </label>
                      <label class="check">
                        <input type="checkbox" checked={furnUse[i]?.sit ?? false} disabled={!(furnUse[i]?.on ?? true)} onChange={(e) => { const v = (e.target as HTMLInputElement).checked; setFurnUse((u) => u.map((x, j) => (j === i ? { ...x, sit: v } : x))); }} />
                        <span>{S.zones.canSit}</span>
                      </label>
                    </div>
                  ))}
                  <p class="muted small">{S.layout.furnitureNote}</p>
                </div>
              )}
            </>
          )}
          <div class="meter" aria-label={`${S.room.confidence} ${Math.round(det.confidence * 100)} %`}>
            <span class="meter__label">{S.room.confidence}</span>
            <span class="meter__track">
              <span class={`meter__fill ${det.confidence < 0.5 ? 'is-low' : ''}`} style={{ width: `${Math.round(det.confidence * 100)}%` }} />
            </span>
            <span class="meter__value">{Math.round(det.confidence * 100)} %</span>
          </div>
          {det.warnings.map((w, ki) => <Note key={ki} tone="warn">{w}</Note>)}
          {layout && !layout.labeled && <Note>{S.scanGuide.noLabels}</Note>}
          {layout && (Object.entries(layout.coverage ?? {}) as [WallId, number][])
            .filter(([, v]) => v < 0.45)
            .map(([w, v], ki) => <Note key={ki} tone="warn">{S.scanGuide.lowCoverage(S.openings.walls[w], Math.round(v * 100))}</Note>)}
          {loaded && loaded.count < 300 && !layout?.labeled && <Note tone="warn">{S.scanGuide.coarse}</Note>}
          <Segmented
            label={S.room.unitsLabel}
            value={units}
            options={[
              { value: 'auto', label: `Авто (${det.units === 'm' ? 'м' : det.units === 'cm' ? 'см' : 'мм'})` },
              { value: 'm', label: 'м' },
              { value: 'cm', label: 'см' },
              { value: 'mm', label: 'мм' },
            ]}
            onChange={changeUnits}
          />
          {!problem && <Note>{S.scan.recreateNote}</Note>}
          {rectProblem && <Note tone="warn">{S.scan.rectProblem}</Note>}
          <div class="btn-row">
            <button type="button" class="btn btn--primary" onClick={apply} disabled={!!rectProblem || busy || relaying || !fresh}>{S.room.apply}</button>
            <button type="button" class="btn" onClick={cancel}>{S.scan.cancel}</button>
          </div>
        </div>
      )}
    </Panel>
  );
}
