import { useRef, useState } from 'preact/hooks';
import { shownTreatments } from '../../core/treatments';
import { MapModeHelp } from '../components/MapModeHelp';
import { ScoreBlock } from '../components/ScoreBlock';
import { channelPair, countedObjective } from '../components/ObjectivePicker';
import type { Project } from '../../state/project';
import { validateSources } from '../../state/project';
import type { BassObjective, Constraints, SourceSpec, Placement, Setup } from '../../core/types';
import { ActionBar, DetailPanel, NumberField, Panel, Segmented, Note, Details } from '../design-system';
import { SystemSettings } from './placement/SystemSettings';
import { useComputeAction, useComputed } from '../useCompute';
import { ManualScreen } from './ManualScreen';
import { PlanView, HeatLegend } from '../components/PlanView';
import { PlanLayers, usePlanLayers } from '../components/PlanLayers';
import type { Heatmap } from '../../core/field';
import { isFlat, normalizeObjective } from '../../core/objective';
import { EQUAL_DIST_TOL, placementInputError } from '../../core/placement';
import { speedOfSound } from '../../core/physics';
import { normalizeHouseRise } from '../../core/houseCurve';
import { SmoothedResponseChart } from '../components/SmoothedResponseChart';
import { chartCurve } from '../components/Charts';
import { S } from '../strings';
import { Term } from '../components/Term';
import { fmt, fmtInt } from '../format';
import { ROBUST_GOOD, ROBUST_MID } from '../../core/metric';
import { placementLayout, sameLayout, setupFromPlacement, shouldAdoptBest } from '../../state/variant';
import { CalculationStatus } from '../design-system';
import { gridPpo, type Precision } from '../../core/precision';

interface Props {
  project: Project;
  onSources: (s: SourceSpec[]) => void;
  onConstraints: (c: Constraints) => void;
  onPrecision: (p: Precision) => void;
  onResult: (r: NonNullable<Project['result']>, selected: number) => void;
  onSelect: (i: number) => void;
  mode: 'auto' | 'manual';
  onMode: (m: 'auto' | 'manual') => void;
  onSetup: (s: Setup) => void;
  /** Переход на другой раздел (после выбора варианта — «Настройка»). */
  onGo?: (t: 'tuning') => void;
  onSetups: (list: Setup[]) => void;
}

const r05 = (v: number) => Math.round(v * 20) / 20;
const r2 = (v: number) => Math.round(v * 100) / 100;

export function PlacementScreen({ project, onSources, onConstraints, onPrecision, onResult, onSelect, mode, onMode, onSetup, onSetups, onGo }: Props) {
  const { room, sources, constraints: c, result, precision } = project;
  const [error, setError] = useState<string | null>(null);
  // подбор снимается и при уходе с экрана (размонтировании)
  const optimize = useComputeAction({ progress: true, cancelOnUnmount: true });
  const running = optimize.busy;
  const progress = optimize.progress;
  const resultRef = useRef<HTMLDivElement>(null);

  // подбор идёт секунды: к его концу проект мог измениться — решения принимаются по последнему состоянию
  const latest = useRef(project);
  latest.current = project;
  const layers = usePlanLayers();

  const subs = sources.filter((s) => s.kind === 'sub');
  const srcErrors = validateSources(sources);

  const setC = (patch: Partial<Constraints>) => onConstraints({ ...c, ...patch });
  // 060: место слушателя задано; цель «каналы дополняют друг друга» с парой колонок всегда ищет и не по оси комнаты
  const at = c.listenerFixed ?? null;
  const forcedAsym = c.objective?.id === 'complement' && sources.filter((s) => s.kind === 'speaker').length === 2;
  // 061: границы поиска проверяются на своём экране, тем же правилом, что при подборе, а не после запуска расчёта
  const boundsError = srcErrors.length ? null : placementInputError({ room, sources, constraints: c });

  const run = () => {
    setError(null);
    optimize.run('optimize', { room, sources, constraints: c, precision }, {
      done: (r) => {
        const now = latest.current;
        // комнату, систему, цель или точность изменили, пока шёл подбор — результат сразу помечается устаревшим
        const changed = now.room !== room || now.sources !== sources || now.constraints !== c || now.precision !== precision;
        // цель — та, по которой считали: по ней подписаны оценки и после смены цели или системы
        const counted = { ...r, objective: countedObjective(c.objective, sources) };
        onResult(changed ? { ...counted, stale: true } : counted, 0);
        // своей расстановки ещё нет (стоит исходная) — лучший вариант сразу становится текущим:
        // по нему считаются «Настройка», «Обзор», 3D и замер
        if (!changed && shouldAdoptBest(now.current, r.best[0])) onSetup(setupFromPlacement(now.current, r.best[0]));
        requestAnimationFrame(() => {
          const target = resultRef.current;
          // подбор закончился, когда виден другой раздел или режим: прокручивать нечего
          if (!target || !target.getClientRects().length) return;
          const header = document.querySelector('.topbar')?.getBoundingClientRect().height ?? 0;
          const gap = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--space-12'));
          scrollTo({ top: target.getBoundingClientRect().top + scrollY - header - gap, behavior: 'smooth' });
        });
      },
      failed: (e) => setError(e.message || S.errors.generic),
    });
  };

  /** Вариант становится текущей расстановкой (её используют настройка, обзор, 3D и замер). */
  const applyVariant = (p: Placement) => {
    onSetup(setupFromPlacement(latest.current.current, p));
  };
  const openManual = (p: Placement) => {
    applyVariant(p);
    onMode('manual');
    // после восстановления прокрутки раздела навигацией (она — в отрисовке нового адреса)
    requestAnimationFrame(() => scrollTo({ top: 0 }));
  };

  const isCurrent = (p: Placement) => sameLayout(project.current, placementLayout(p));
  const variants: Placement[] = result ? [...result.best, result.baseline] : [];
  const sel = Math.min(project.selectedIndex, Math.max(0, variants.length - 1));
  const current = variants[sel] ?? null;
  // 045: график с продолжением ниже полосы оценки; у результатов до 045 — по `response`
  const curve = result && current ? chartCurve(current, result.fLo) : null;
  // оценки варианта подписаны по цели, с которой посчитан результат (она записана уже с поправкой на пару каналов);
  // у результатов, записанных раньше, — по текущей
  const stored = normalizeObjective(result?.objective);
  const scored = stored ?? c.objective;
  const pair = !!stored || channelPair(sources);
  const baseCurve = result && sel !== variants.length - 1 ? chartCurve(result.baseline, result.fLo) : null;

  // карта звука для выбранного варианта (как в ручном режиме): место слушателя или сабвуфера
  const [mapKind, setMapKind] = useState<'listener' | 'sub'>('listener');
  const [mapSub, setMapSub] = useState(subs[0]?.id ?? '');
  const effKind = mapKind === 'sub' && subs.length ? 'sub' : 'listener';
  const effSub = subs.some((s) => s.id === mapSub) ? mapSub : subs[0]?.id ?? '';
  const heatCache = useRef<{ owner: unknown; map: Map<string, Heatmap> }>({ owner: null, map: new Map() });
  // прежний расчёт (другой вариант или входы) больше не нужен: его карта не должна появиться под новым ключом,
  // поэтому задача снимается сразу, а карта скрыта, пока не посчитана новая.
  // Хук вызывается и в режиме «Вручную» (экран выбирается ниже): там карта варианта не нужна
  const heatJob = useComputed(effKind === 'sub' ? 'subMap' : 'listenerMap', mode === 'auto' && layers.map && current ? {
    room, sources, constraints: c, setup: { ...placementLayout(current), subSettings: current.subSettings ?? {}, crossoverHz: null }, subId: effSub, ppo: gridPpo(precision, c.objective),
  } : null, {
    deps: [mode, layers.map, current, sel, effKind, effSub, result, room, sources, c, precision],
    delay: 120,
    previous: 'clear',
    // выключенная карта хранится: при включении с теми же входами видна с первого кадра
    idle: 'keep',
    // кэш карт на результат подбора и ограничения: переключение туда-обратно — мгновенно
    cache: () => {
      const owner = [result, room, sources, c, precision];
      const cache = heatCache.current;
      if (cache.owner === null || (cache.owner as unknown[]).some((v, i) => v !== owner[i])) { cache.owner = owner; cache.map.clear(); }
      const key = `${sel}|${effKind}|${effSub}`;
      return { get: () => cache.map.get(key), set: (h) => { cache.map.set(key, h); } };
    },
  });
  const heat = heatJob.value;
  const heatBusy = heatJob.busy;
  const heatError = heatJob.error;

  const sharedCard = <SystemSettings project={project} onSources={onSources} onConstraints={onConstraints} onPrecision={onPrecision} />;
  // переключатель режима — как остальные переключатели, в карточке вместе с настройками своего режима
  const modeSwitch = (
    <Segmented
      label={S.setup.mode}
      value={mode}
      options={[{ value: 'auto', label: S.manual.modeAuto }, { value: 'manual', label: S.manual.modeManual }]}
      onChange={onMode}
    />
  );
  // только для автоподбора: где искать кресло, отступы колонок, схема DBA
  const autoOnly = (
    <>
      <h3 class="subhead">{S.setup.autoOnly}</h3>
      <p class="muted small">{S.setup.autoOnlyHint}</p>
        <Segmented
          label={S.placement.listenerMode}
          value={at ? 'given' : 'search'}
          options={[{ value: 'search' as const, label: S.placement.listenerSearch }, { value: 'given' as const, label: S.placement.listenerGiven }]}
          // «Задано» начинается с места слушателя текущей расстановки
          onChange={(v) => setC({ listenerFixed: v === 'given' ? { x: r05(project.current.listener.x), y: r05(project.current.listener.y) } : null })}
        />
        {at ? (
          <>
            <div class="grid-2">
              <NumberField label={S.placement.listenerGivenX} value={at.x} unit="м" min={0.3} max={room.depth - 0.2} onChange={(v) => setC({ listenerFixed: { ...at, x: v } })} />
              <NumberField label={S.placement.listenerGivenY} value={at.y} unit="м" min={0.5} max={room.width - 0.5} onChange={(v) => setC({ listenerFixed: { ...at, y: v } })} />
            </div>
            <p class="muted small">{S.placement.listenerGivenHint}</p>
          </>
        ) : (
          <>
            {/* 061: вторая граница — от задней стены; в проекте по-прежнему хранится расстояние от передней */}
            <NumberField label={S.placement.listenerFront} value={c.listenerMinX} unit="м" min={0.3} max={room.depth - 0.2} onChange={(v) => setC({ listenerMinX: v })} />
            <NumberField label={S.placement.listenerBack} value={r2(room.depth - c.listenerMaxX)} unit="м" min={0.1} max={room.depth - 0.4} onChange={(v) => setC({ listenerMaxX: r2(room.depth - v) })} />
            <p class="muted small">{S.placement.listenerBetween}</p>
            <label class="check">
              <input type="checkbox" checked={forcedAsym || !!c.asymmetric} disabled={forcedAsym} onChange={(e) => setC({ asymmetric: (e.target as HTMLInputElement).checked })} />
              <span>{S.placement.asymmetric}</span>
            </label>
            <p class="muted small">{forcedAsym ? S.placement.asymmetricForced : S.placement.asymmetricHint}</p>
          </>
        )}
        <div class="grid-2">
          <NumberField label={S.placement.speakerFront} value={c.speakerMinFront} unit="м" min={0.05} max={room.depth / 2} onChange={(v) => setC({ speakerMinFront: v })} />
          <NumberField label={S.placement.speakerSide} value={c.speakerMinSide} unit="м" min={0.05} max={room.width / 2 - 0.2} onChange={(v) => setC({ speakerMinSide: v })} />
        </div>
      {boundsError && <Note tone="warn">{boundsError}</Note>}
      {subs.length > 0 && sources.length > 1 && (
        <>
          <label class="check">
            <input type="checkbox" checked={!!c.equalDistance} onChange={(e) => setC({ equalDistance: (e.target as HTMLInputElement).checked })} />
            <span>{S.placement.equalDistance}</span>
          </label>
          <p class="muted small">{S.placement.equalDistanceHint(fmt(EQUAL_DIST_TOL * 100, 0))}</p>
        </>
      )}
      {subs.length >= 2 && (
        <label class="check">
          <input type="checkbox" checked={!!c.dba} onChange={(e) => setC({ dba: (e.target as HTMLInputElement).checked })} />
          <span>{S.robust.dbaToggle} <Term id="dba">DBA</Term></span>
        </label>
      )}
    </>
  );

  if (mode === 'manual') {
    return (
      <div class="screen">
        {sharedCard}
        <ManualScreen project={project} onSetup={onSetup} onSetups={onSetups} header={modeSwitch} />
      </div>
    );
  }

  return (
    <div class="screen">
      {sharedCard}
      <Panel class="mode-panel">
        {modeSwitch}
        <DetailPanel done doneDisabled={!!boundsError} title="Границы поиска" summary="Место прослушивания и отступы колонок">{autoOnly}</DetailPanel>
      </Panel>
      {/* главное действие видно, пока заполняются настройки выше */}


      <div ref={resultRef}>
        {!result && !running && (
          <Panel class="workspace-plan">
            <PlanView depth={room.depth} width={room.width} zones={room.zones} extensions={room.extensions} openings={room.openings} features={room.features} treatments={shownTreatments(room)} slope={room.slope} listenerZone={at ? null : [c.listenerMinX, c.listenerMaxX]} />
            <p class="small">{S.placement.empty}</p>
          </Panel>
        )}
        {result && current && curve && (
          <Panel class="panel--hero workspace-plan">
            <div class="tabs" role="tablist">
              {variants.map((_, i) => (
                <button key={i}
                  type="button"
                  role="tab"
                  aria-selected={i === sel}
                  class={i === sel ? 'is-on' : ''}
                  onClick={() => onSelect(i)}
                >
                  {i < result.best.length ? (variants[i].scheme === 'dba' ? 'DBA' : S.placement.variant(i + 1)) : S.placement.baseline}
                </button>
              ))}
            </div>
            <div class="workspace-status"><strong>{fmt(isFlat(scored) ? current.score : current.objScore ?? current.score, 1)} дБ</strong><span class="small">{isCurrent(current) ? "Текущая расстановка" : "Выбранный вариант"}</span></div>
            <DetailPanel title="Оценка варианта"><ScoreLine p={current} baseline={result.baseline} isBaseline={sel === variants.length - 1} objective={scored} pair={pair} />
            {current.robust != null && (
              <p class="small">
                <span class={`robust-tag ${current.robust <= ROBUST_GOOD ? 'is-good' : current.robust <= ROBUST_MID ? 'is-mid' : 'is-bad'}`}>
                  {current.robust <= ROBUST_GOOD ? S.robust.good : current.robust <= ROBUST_MID ? S.robust.mid : S.robust.bad}
                </span>{' '}
                <span class="muted">{S.robust.detail(fmt(current.robust, 1))} <Term id="robust">?</Term></span>
              </p>
            )}
            {current.scheme === 'dba' && <Note>{S.robust.dbaNote}</Note>}
            </DetailPanel>
            <Details summary="Отображение карты">
            <PlanLayers {...layers} />
            {/* «Карта звука» прячет только окраску плана и её шкалу; выбор и пояснение остаются (009) */}
            {subs.length > 0 && (
              <Segmented label={S.layers.mapFor} value={effKind} options={[{ value: 'listener' as const, label: S.manual.findListener }, { value: 'sub' as const, label: S.manual.findSub }]} onChange={setMapKind} />
            )}
            {effKind === 'sub' && subs.length > 1 && (
              <Segmented label={S.manual.whichSub} value={effSub} options={subs.map((s) => ({ value: s.id, label: `С${s.id.slice(3)}` }))} onChange={setMapSub} />
            )}
            <MapModeHelp mode={effKind} where="auto" />
            </Details>
            <PlanView
              depth={room.depth} width={room.width} placement={current}
              zones={room.zones} extensions={room.extensions} openings={room.openings} features={room.features} treatments={shownTreatments(room)} slope={room.slope}
              heatmap={layers.map ? heat : null}
              axes={layers.axes}
              keyNotes={effKind === 'sub' ? { heat: S.manual.keyHeatSub } : undefined}
              label="План комнаты: выбранный вариант и карта звука"
            />
            {layers.map && heat && <HeatLegend hm={heat} />}
            <CalculationStatus busy={layers.map && heatBusy} error={layers.map ? heatError : null} label={S.layers.computing} />
            <p class="small muted">{isCurrent(current) ? S.placement.inUse : S.placement.notInUse}</p>
            <button type="button" class="btn" onClick={() => openManual(current)}>{S.manual.openManual}</button>
            <DetailPanel title="Координаты"><Positions p={current} c={speedOfSound(room.temperatureC)} /></DetailPanel>
            <DetailPanel title="АЧХ и сравнение">
            <h3 class="subhead">{S.placement.response}</h3>
            <SmoothedResponseChart screen="placement-auto"
              fLo={Math.min(curve.f[0], ...(baseCurve ? [baseCurve.f[0]] : []))}
              fHi={result.fHi}
              scoredFrom={curve.scoredFrom}
              lines={[
                { f: curve.f, db: curve.target, cls: 'is-target', dash: true },
                ...(baseCurve ? [{ f: baseCurve.f, db: baseCurve.db, cls: 'is-baseline' }] : []),
                { f: curve.f, db: curve.db, cls: 'is-room' },
              ]}
            />
            <div class="legend">
              <span class="legend__item legend__item--room">{S.placement.legendRoom}</span>
              <span class="legend__item legend__item--target">{normalizeHouseRise(result.houseCurve) ? S.house.legend(result.houseCurve!) : S.placement.legendTarget}</span>
              {baseCurve && <span class="legend__item legend__item--baseline">{S.placement.legendBaseline}</span>}
              {curve.f[0] < curve.scoredFrom && <span class="legend__item legend__item--unscored">{S.placement.legendUnscored}</span>}
            </div>
            {current.low && current.chart && <p class="muted small">{S.placement.chartDeep}</p>}
            </DetailPanel>
            <Details summary="Подробности подбора">
            <button type="button" class="btn" onClick={run} disabled={running || srcErrors.length > 0 || !!boundsError}>{S.placement.rerun}</button>
            {current.penalties.length > 0 && (
              <>
                <h3 class="subhead">{S.placement.penalties}</h3>
                <ul class="plain-list small">{current.penalties.map((p, ki) => <li key={ki}>{p.name}</li>)}</ul>
              </>
            )}
            {result.notes.map((n, ki) => <Note key={ki}>{n}</Note>)}
            <p class="muted small">
              {S.placement.evaluated(fmtInt(result.evaluated), fmt(result.elapsedMs / 1000, 1))} Оценка по полосе {fmt(result.fLo, 0)}–{fmt(result.fHi, 0)} Гц.
            </p>
            <Details summary="Как считается">
              <p class="small">{S.placement.assumptions}</p>
            </Details>
            </Details>
          </Panel>
        )}
      </div>
      <ActionBar>
        {running || !result || result.stale || error || !current ? (
          <button type="button" class="btn btn--primary btn--wide" onClick={run} disabled={running || srcErrors.length > 0 || !!boundsError}>
            {running ? S.placement.running : error ? 'Повторить расчёт' : result ? S.placement.rerun : S.placement.run}
          </button>
        ) : !isCurrent(current) ? (
          <button type="button" class="btn btn--primary btn--wide" onClick={() => applyVariant(current)}>{S.placement.use}</button>
        ) : onGo ? (
          <button type="button" class="btn btn--primary btn--wide" onClick={() => onGo('tuning')}>{S.placement.toTuning}</button>
        ) : <p class="small" role="status">{S.placement.inUse}</p>}
        {running && (
          <div class="progress" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(progress * 100)}>
            <span style={{ width: `${Math.round(progress * 100)}%` }} />
          </div>
        )}
        {srcErrors.length > 0 && <p class="small" role="alert">Проверьте систему: {srcErrors[0].message}</p>}
        {boundsError && <p class="small" role="alert">Проверьте «Границы поиска»: {boundsError}</p>}
        <CalculationStatus error={error} stale={result?.stale ? S.placement.stale : undefined} />
      </ActionBar>
    </div>
  );
}

function ScoreLine({ p, baseline, isBaseline, objective, pair }: { p: Placement; baseline: Placement; isBaseline: boolean; objective?: BassObjective; pair: boolean }) {
  // главное число — оценка по цели подбора (по ней и упорядочены варианты)
  const val = (q: Placement) => (isFlat(objective) ? q.score : q.objScore ?? q.score);
  const detail = `${fmt(p.scoreCenter, 1)} дБ ${S.placement.center}, ${fmt(p.scoreSeats, 1)} дБ ${S.placement.seats}${p.angleDeg != null ? `; ${S.placement.angle.toLowerCase()} ${fmt(p.angleDeg, 0)}°` : ''}.`;
  return (
    <ScoreBlock
      objective={objective}
      pair={pair}
      objScore={val(p)}
      flatScore={p.score}
      delta={isBaseline ? null : val(baseline) - val(p)}
      flatDetail={detail}
      low={p.low}
    />
  );
}

/** c — скорость звука, м/с: разница расстояний до источников показана и как задержка (060). */
function Positions({ p, c }: { p: Placement; c: number }) {
  const dist = (q: { x: number; y: number; z: number }) => Math.hypot(q.x - p.listener.x, q.y - p.listener.y, q.z - p.listener.z);
  const rows = [
    ...p.sources.map((s) => ({ name: S.placement.sourceName(s.id), pos: s.pos })),
    { name: S.placement.listener, pos: p.listener },
  ];
  // расстояния — строкой под таблицей: пятый столбец не помещается по ширине телефона
  const ds = p.sources.map((s) => ({ name: S.placement.sourceName(s.id).toLowerCase(), d: dist(s.pos) }));
  const spread = ds.length > 1 ? Math.max(...ds.map((x) => x.d)) - Math.min(...ds.map((x) => x.d)) : null;
  return (
    <>
    <div class="table-scroll">
      <table class="pos-table">
        <caption class="muted small">{S.placement.positions}, м</caption>
        <thead>
          <tr>
            <th />
            <th>от передней стены</th>
            <th>от левой стены</th>
            <th>высота</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r, ki) => (
            <tr key={ki}>
              <th scope="row">{r.name}</th>
              <td class="num">{fmt(r.pos.x, 2)}</td>
              <td class="num">{fmt(r.pos.y, 2)}</td>
              <td class="num">{fmt(r.pos.z, 2)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
    {ds.length > 0 && (
      <p class="muted small">
        {S.placement.distance(ds.map((x) => `${x.name} — ${fmt(x.d, 2)} м`).join(', '))}
        {spread != null && ` ${S.placement.distanceSpread(fmt(spread * 100, 0), fmt((spread / c) * 1000, 1))}`}
      </p>
    )}
    </>
  );
}
