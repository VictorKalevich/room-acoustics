// Поиск мест (V2-043) во вкладке «Расстановка» (D66): поиск ядра и согласование сабвуферов в фоновом воркере по
// запросу. Результат — лучший найденный вариант; он временный, по желанию сохраняется отчётом прогона и переносится
// только в эксперимент после подтверждения. Варианты, которые двигают закреплённое или запрещённое ограничениями,
// не применяются (R44). Выбранный вариант показан на плане (контур — нынешние места) и списком «Куда поставить».
// V2-050 (продвинутый уровень): поиск с учётом закреплений, фронт Парето «оценка — перестановка», чувствительность.
// V2-054 (экспертный уровень): неопределённость варианта и совместный подбор (JointBlocks.tsx).
// V2-061: цель подбора и границы «Поиска мест» (SearchSettings.tsx); варианты упорядочены по оценке цели.
import { useState } from 'preact/hooks';
import { Badge, Button, ConfirmDialog, DataTable, FrequencyChart, KeyValue, Notice, PlanView, useToast, type Series } from '../../design-system';
import { evalPpo } from '../../../core/precision';
import type { IntegrationResult } from '../../../core/integration';
import type { SubFilterResult } from '../../../core/subfilters';
import type { SetupEval } from '../../../core/system';
import type { Placement, PlacementResult } from '../../../core/types';
import type { CoreInputs } from '../../adapters/core';
import { OBJECTIVE_LABEL, isFlat, objectiveOf, scoreName } from '../../application/objective';
import { placementOp, runRecord, runStale, searchKey, subSettingsOp, subsKey, variantConflicts, variantMoves, variantNotes, variantPlaces } from '../../application/optimize';
import { paretoOp, paretoSearch, searchSpace, sensitivity, thinFront, type Keep, type Layout, type ParetoPoint, type ParetoResult, type Sensitivity } from '../../application/pareto';
import { effectiveComplexity } from '../../application/settings';
import { visibleAt } from '../../domain/complexity';
import { hashInputs } from '../../domain/provenance';
import { setupKey } from '../../adapters/calculations';
import type { RoomConfiguration } from '../../domain/model';
import { useApp } from '../../shared/context';
import { dateTime } from '../../shared/format';
import { addOptimizationRun } from '../../storage/history';
import { Block, analysisStatus, cm, hz, n0, n1, n2 } from '../analysis/common';
import { useJob } from '../analysis/useJob';
import { LAYERS, comparedItems } from '../model/planItems';
import { JointBlock, UncertaintyBlock } from './JointBlocks';
import { placeText } from './MapBlocks';
import { confirmText, useApply, type PlacementData } from './usePlacement';

const PLAN_LAYERS = new Set(LAYERS);

export function PlacementSearch({ d, i }: { d: PlacementData; i: CoreInputs }) {
  const { compute, db, clock } = useApp();
  const toast = useToast();
  const c = d.edit.config;
  const room = d.h.room!;
  const key = searchKey(i);
  const [job, start] = useJob<PlacementResult>(key, (onProgress) => compute().run('optimize', { room: i.room, sources: i.sources, constraints: i.constraints, precision: i.precision }, { onProgress }));
  const saved = (d.records?.optimizations ?? []).filter((r) => r.configId === c.id);
  const [shownRun, setShownRun] = useState<string | null>(null);
  const run = saved.find((r) => r.id === shownRun) ?? null;
  const result = job.status === 'ready' ? job.value : run?.result ?? null;
  const [sel, setSel] = useState(0);
  const [ask, setAsk] = useState<Placement | null>(null);
  const apply = useApply(d);
  const [savedKey, setSavedKey] = useState<string | null>(null);
  const variants = result ? result.best.slice(0, 5) : [];
  const chosen = variants[Math.min(sel, variants.length - 1)] ?? null;
  const o = objectiveOf(c);
  const flat = isFlat(o);
  const obj = (p: Placement) => p.objScore ?? p.score;
  const save = () => {
    if (job.status !== 'ready') return;
    void addOptimizationRun(db, runRecord(c, room.id, job.value, clock.newId(), clock.now())).then(
      () => { setSavedKey(key); d.reloadRecords(); toast.show('Отчёт прогона сохранён в истории комнаты'); },
      () => toast.show('Не удалось сохранить отчёт', { tone: 'error' }),
    );
  };
  const series: Series[] = result && chosen ? [
    { id: 'base', label: 'Базовая расстановка', kind: 'predicted', x: result.baseline.response.f, y: result.baseline.response.db },
    { id: 'var', label: `Вариант ${sel + 1}`, kind: 'calculated', x: chosen.response.f, y: chosen.response.db },
    { id: 'target', label: 'Цель', kind: 'target', x: chosen.response.f, y: chosen.response.target },
  ] : [];
  return (
    <Block title="Поиск мест" subtitle={`Перебор с уточнением (ядро): ${c.simulation.placement.listenerFixed ? 'места колонок и сабвуферов при заданном месте слушателя' : 'места колонок, сабвуферов и основного слушателя'} по правилам расстановки модели. Глобальная оптимальность не доказана — это лучший найденный вариант.`}>
      {job.status !== 'ready' && analysisStatus(job, start, run ? 'Показан сохранённый прогон.' : 'Поиск запускается по запросу: от нескольких секунд до минуты.')}
      {run && job.status !== 'ready' && (
        <Notice tone={runStale(run, c) ? 'warning' : 'info'}>{`Сохранённый прогон от ${run.createdAt ? dateTime(run.createdAt) : 'неизвестной даты'}${runStale(run, c) ? ': входы поиска с тех пор изменились, результат устарел — пересчитайте.' : '.'}`}</Notice>
      )}
      {result && (
        <>
          <KeyValue items={[
            ['Проверено вариантов', n0(result.evaluated)], ['Полоса оценки', `${hz(result.fLo)}–${hz(result.fHi)}`], ['Цель подбора', OBJECTIVE_LABEL[o.id]],
            [`${scoreName(o)} у базовой расстановки`, `${n1(obj(result.baseline))} дБ`], ['Лучший найденный', result.best[0] ? `${n1(obj(result.best[0]))} дБ` : '—'],
            ...(flat || !result.best[0] ? [] : [['Неровность: у базовой и у лучшего', `${n1(result.baseline.score)} и ${n1(result.best[0].score)} дБ`] as [string, string]]),
          ]} />
          {result.notes.map((x) => <p key={x} class="al-text-small al-text-secondary">{x}</p>)}
          <DataTable caption="Найденные варианты" rowKey={(p) => String(variants.indexOf(p))} rows={variants} columns={[
            { key: 'n', title: 'Вариант', render: (p) => <Button small variant={variants.indexOf(p) === sel ? 'secondary' : 'ghost'} aria-pressed={variants.indexOf(p) === sel} onClick={() => setSel(variants.indexOf(p))}>{`Вариант ${variants.indexOf(p) + 1}`}</Button> },
            ...(flat ? [] : [{ key: 'o', title: scoreName(o), numeric: true, render: (p: Placement) => `${n1(obj(p))} дБ` }]),
            { key: 's', title: 'Неровность', numeric: true, render: (p) => `${n1(p.score)} дБ` },
            { key: 'r', title: 'Устойчивость', numeric: true, render: (p) => (p.robust === undefined ? '—' : `+${n1(p.robust)} дБ`) },
            { key: 'a', title: 'Стереоугол', numeric: true, render: (p) => (p.angleDeg === null ? '—' : `${n0(p.angleDeg)}°`) },
            { key: 'm', title: 'Что меняет', render: (p) => movesText(c, p) },
          ]} />
          <p class="al-text-small al-text-secondary">{`${flat ? '' : `Варианты упорядочены по цели «${OBJECTIVE_LABEL[o.id]}»: «${scoreName(o)}» — оценка по ней со штрафами расстановки, меньше — лучше. `}Неровность — разброс АЧХ баса в местах слушателей, меньше — ровнее. Устойчивость — насколько хуже при сдвиге колонок и сабвуферов на 10 см и слушателя на 25 см. Базовая расстановка — исходные места по правилам расстановки без настроек сабвуферов, с ней ядро сравнивает варианты; это не текущая конфигурация.`}</p>
          {chosen && <VariantPlan c={c} p={chosen} title={`Вариант ${sel + 1}`} />}
          {chosen && <FrequencyChart title={`АЧХ: базовая расстановка и вариант ${sel + 1}`} fMin={result.fLo} fMax={result.fHi} series={series} />}
          {chosen && <VariantActions d={d} p={chosen} onApply={() => setAsk(chosen)} />}
          <div class="al-row">
            {job.status === 'ready' && <Button small icon="download" disabled={savedKey === key} onClick={save}>{savedKey === key ? 'Отчёт сохранён' : 'Сохранить отчёт прогона'}</Button>}
            {job.status === 'ready' && <Button small variant="ghost" onClick={start}>Искать заново</Button>}
          </div>
        </>
      )}
      {saved.length > 0 && (
        <DataTable caption="Сохранённые прогоны" rowKey={(r) => r.id} rows={saved} columns={[
          { key: 'at', title: 'Когда', render: (r) => (r.createdAt ? dateTime(r.createdAt) : 'время неизвестно') },
          { key: 'b', title: 'Лучший', numeric: true, render: (r) => (r.result.best[0] ? `${n1(obj(r.result.best[0]))} дБ` : '—') },
          { key: 'st', title: 'Состояние', render: (r) => (runStale(r, c) ? <Badge tone="warning">Устарел</Badge> : <Badge tone="success" icon={false}>Актуален</Badge>) },
          { key: 'o', title: 'Открыть', render: (r) => <Button small variant={r.id === shownRun ? 'secondary' : 'ghost'} aria-label={`Открыть прогон ${r.createdAt ? dateTime(r.createdAt) : ''}`} onClick={() => setShownRun(r.id === shownRun ? null : r.id)}>{r.id === shownRun ? 'Открыт' : 'Открыть'}</Button> },
        ]} />
      )}
      {ask && (
        <ConfirmDialog title="Перенести вариант в эксперимент?" confirmLabel="В эксперимент" onCancel={() => setAsk(null)}
          onConfirm={() => { const p = ask; setAsk(null); void apply(placementOp(p), 'Подбор: вариант мест'); }}
          text={<><p>{`Места: ${movesText(c, ask)}.`}</p><p>{confirmText(d)}</p></>} />
      )}
    </Block>
  );
}

function movesText(c: RoomConfiguration, p: Placement): string {
  const m = variantMoves(c, p);
  const names = m.sources.map((id) => c.audio.sources.find((s) => s.id === id)?.name ?? id);
  const parts = [...(m.listener ? ['слушатель'] : []), ...names.map((x) => x.toLowerCase())];
  return parts.length ? parts.join(', ') : 'ничего — места те же';
}

/** Выбранный вариант на плане (контур — где объекты стоят сейчас) и куда поставить каждый сдвинутый объект. */
function VariantPlan({ c, p, title }: { c: RoomConfiguration; p: Placement; title: string }) {
  if (c.geometry.kind !== 'rect') return null;
  const g = c.geometry;
  const places = variantPlaces(c, p);
  const plan = comparedItems(c, placementOp(p)(c), PLAN_LAYERS);
  return (
    <div class="al-stack al-stack--12">
      <PlanView title={`План: ${title.toLowerCase()}`} depth={g.depth} width={g.width} height={g.height} items={plan.items} openings={plan.openings} annexes={plan.annexes} />
      <p class="al-text-small al-text-secondary">Объекты — на местах варианта, контур — где они стоят сейчас.</p>
      {places.length ? (
        <ul class="al-list" aria-label={`Куда поставить: ${title.toLowerCase()}`}>
          {places.map((x) => (
            <li key={x.id} class="al-list__item al-list__item--wrap">
              <span class="al-list__text">
                <span class="al-list__title">{x.name}</span>
                <span class="al-list__meta">{`${placeText(x.to)}; сдвиг ${cm(Math.hypot(x.to.x - x.from.x, x.to.y - x.from.y))}`}</span>
              </span>
            </li>
          ))}
        </ul>
      ) : <p class="al-text-secondary">Места те же, что сейчас.</p>}
    </div>
  );
}

function VariantActions({ d, p, onApply }: { d: PlacementData; p: Placement; onApply: () => void }) {
  const c = d.edit.config;
  const room = d.h.room!;
  const conflicts = variantConflicts(c, p, room.goals);
  const notes = [...variantNotes(c, p, room.goals), ...(p.notes ?? []), ...p.penalties.map((x) => `Правило расстановки: ${x.name}`)];
  const same = movesText(c, p) === 'ничего — места те же';
  return (
    <div class="al-stack al-stack--8">
      {conflicts.map((x) => <Notice key={x} tone="warning">{`${x} Вариант не переносится: снимите закрепление или ограничение в целях.`}</Notice>)}
      {notes.map((x) => <p key={x} class="al-text-small al-text-secondary">{x}</p>)}
      <div class="al-row"><Button variant="primary" small icon="flask" disabled={!!conflicts.length || same} onClick={onApply}>Перенести в эксперимент</Button></div>
    </div>
  );
}

type SubsKind = 'integrate' | 'subFilters';
const SUBS_TEXT: Record<SubsKind, { title: string; text: string; method: 'optimizeSubs' | 'optimizeSubFilters' }> = {
  integrate: { title: 'Согласование сабвуферов с колонками', text: 'Задержка, фаза, уровень сабвуферов и частота раздела (ядро). Места не меняются.', method: 'optimizeSubs' },
  subFilters: { title: 'Свои фильтры сабвуферов', text: 'PEQ и фазовые фильтры каждого сабвуфера уменьшают разницу баса между местами (ядро). Задержка, фаза и уровень не меняются.', method: 'optimizeSubFilters' },
};

export function SubAlignment({ d, i, kind }: { d: PlacementData; i: CoreInputs; kind: SubsKind }) {
  const { compute } = useApp();
  const c = d.edit.config;
  const t = SUBS_TEXT[kind];
  const key = subsKey(t.method, i);
  const [job, start] = useJob<IntegrationResult | SubFilterResult>(key, (onProgress) => (kind === 'integrate'
    ? compute().run('integrate', { room: i.room, sources: i.sources, constraints: i.constraints, setup: i.setup, ppo: evalPpo(i.precision) }, { onProgress })
    : compute().run('subFilters', { room: i.room, sources: i.sources, constraints: i.constraints, setup: i.setup, ppo: evalPpo(i.precision) }, { onProgress })));
  const [ask, setAsk] = useState(false);
  const apply = useApply(d);
  const filterable = c.audio.sources.some((s) => s.kind === 'sub' && ((s.capabilities.peqBands ?? 0) > 0 || s.capabilities.allpass));
  if (kind === 'subFilters' && !filterable) {
    return <Block title={t.title} subtitle={t.text}><p class="al-text-small al-text-secondary">Нужен сабвуфер со своими PEQ или фазовыми фильтрами: в модели выберите сабвуфер на плане и укажите «Полосы PEQ».</p></Block>;
  }
  if (job.status !== 'ready') return <Block title={t.title} subtitle={t.text}>{analysisStatus(job, start, 'Расчёт по запросу.')}</Block>;
  const r = job.value;
  const xo = 'crossoverHz' in r ? r.crossoverHz : undefined;
  const ids = Object.keys(r.settings);
  const better = r.after < r.before - 0.05;
  return (
    <Block title={t.title} subtitle={t.text}>
      <KeyValue items={[['Неровность до', `${n1(r.before)} дБ`], ['Неровность после', `${n1(r.after)} дБ`], ...(xo !== undefined && xo !== null ? [['Частота раздела', hz(xo)] as [string, string]] : [])]} />
      <DataTable caption={`${t.title}: настройки`} rowKey={(id) => id} rows={ids} columns={[
        { key: 'n', title: 'Сабвуфер', render: (id) => c.audio.sources.find((s) => s.id === id)?.name ?? id },
        { key: 'd', title: 'Задержка', numeric: true, render: (id) => `${n2(r.settings[id].delayMs)} мс` },
        { key: 'p', title: 'Фаза', numeric: true, render: (id) => `${n0(r.settings[id].phaseDeg)}°` },
        { key: 'g', title: 'Уровень', numeric: true, render: (id) => `${n1(r.settings[id].gainDb)} дБ` },
        { key: 'f', title: 'Фильтры', numeric: true, render: (id) => String((r.settings[id].peq?.length ?? 0) + (r.settings[id].allpass?.length ?? 0)) },
      ]} />
      {r.notes.map((x) => <p key={x} class="al-text-small al-text-secondary">{x}</p>)}
      <FrequencyChart title={`${t.title}: АЧХ до и после`} fMin={r.responseBefore.f[0]} fMax={r.responseBefore.f[r.responseBefore.f.length - 1]} series={[
        { id: 'b', label: 'До', kind: 'current', x: r.responseBefore.f, y: r.responseBefore.db },
        { id: 'a', label: 'После', kind: 'calculated', x: r.responseAfter.f, y: r.responseAfter.db },
      ]} />
      <div class="al-row"><Button variant="primary" small icon="flask" disabled={!better || !ids.length} onClick={() => setAsk(true)}>Перенести в эксперимент</Button></div>
      {!better && <p class="al-text-small al-text-secondary">Улучшения не найдено: переносить нечего.</p>}
      {ask && (
        <ConfirmDialog title="Перенести настройки в эксперимент?" confirmLabel="В эксперимент" onCancel={() => setAsk(false)}
          onConfirm={() => { setAsk(false); void apply(subSettingsOp({ settings: r.settings, crossoverHz: xo }), `Подбор: ${t.title.toLowerCase()}`); }}
          text={<><p>{`Настройки ${ids.length} сабвуфер${ids.length === 1 ? 'а' : 'ов'}${xo !== undefined ? ' и частота раздела' : ''}.`}</p><p>{confirmText(d)}</p></>} />
      )}
    </Block>
  );
}

/** Поиск с учётом закреплений и фронт Парето (V2-050); keep — что не двигать по выбору «Что подобрать» (D66). */
export function ParetoBlock({ d, i, keep = {} }: { d: PlacementData; i: CoreInputs; keep?: Keep }) {
  const { compute, settings } = useApp();
  const expert = visibleAt('expert', effectiveComplexity(settings, 'placement'));
  const c = d.edit.config;
  const room = d.h.room!;
  const space = searchSpace(c, room.goals, i, keep);
  const free = space.listener.length + space.speakerX.length + space.speakerHalf.length + space.subs.length > 0;
  const evaluate = (l: Layout) => compute().run('evaluate', { room: i.room, sources: i.sources, constraints: i.constraints, setup: { ...i.setup, ...l }, ppo: evalPpo(i.precision) });
  const key = free ? hashInputs({ method: 'pareto', input: setupKey(i), space }) : null;
  const [job, start] = useJob<ParetoResult>(key, (onProgress) => paretoSearch(space, { listener: i.setup.listener, positions: i.setup.positions }, evaluate, { onProgress }));
  const [sel, setSel] = useState(0);
  const [ask, setAsk] = useState<ParetoPoint | null>(null);
  const apply = useApply(d);
  const r = job.status === 'ready' ? job.value : null;
  const front = r ? thinFront(r.front) : [];
  const chosen = front[Math.min(sel, front.length - 1)] ?? null;
  const name = (id: string) => (id === 'listener' ? 'слушатель' : (c.audio.sources.find((s) => s.id === id)?.name ?? id).toLowerCase());
  const what = (p: ParetoPoint) => (p.moved.length ? p.moved.map(name).join(', ') : 'ничего — как сейчас');
  const label = (p: ParetoPoint) => (p.shift === 0 ? 'Как сейчас' : `Вариант ${front.indexOf(p)}`);
  return (
    <Block title={keep.speakers ? 'Поиск мест сабвуферов' : 'Поиск с учётом закреплений'} subtitle={`Перебор от нынешней расстановки по одной координате за шаг; каждый вариант оценивает ядро в фоне. ${keep.speakers ? 'Двигаются только сабвуферы, все вместе; закреплённые остаются на месте.' : 'Закреплённое и запрещённое целями не двигается.'} Показаны варианты, где больше перестановки даёт заметно лучший бас (фронт Парето) — выберите, сколько готовы переставлять.`}>
      {space.fixed.map((x) => <p key={x} class="al-text-small al-text-secondary">{x}</p>)}
      {!free ? <Notice>Двигать нечего: все объекты закреплены или запрещены целями. Снимите закрепление или ограничение в разделе «Цели и ограничения».</Notice>
        : job.status !== 'ready' ? analysisStatus(job, start, 'Поиск запускается по запросу: несколько секунд, в волновой модели — дольше.') : r && chosen && (
          <>
            <KeyValue items={[
              ['Проверено вариантов', n0(r.evaluated)], ['Оценка сейчас', `${n1(r.baseline.score)} дБ`],
              ['Лучшая найденная', `${n1(r.front[r.front.length - 1].score)} дБ`], ['Вариантов на фронте', n0(r.front.length)],
            ]} />
            {r.stopped === 'budget' && <p class="al-text-small al-text-secondary">Поиск остановлен по числу оценок: лучше может найтись при меньшем числе подвижных объектов.</p>}
            <DataTable caption="Фронт Парето: оценка и перестановка" rowKey={(p) => p.key} rows={front} columns={[
              { key: 'n', title: 'Вариант', render: (p) => <Button small variant={p === chosen ? 'secondary' : 'ghost'} aria-pressed={p === chosen} onClick={() => setSel(front.indexOf(p))}>{label(p)}</Button> },
              { key: 's', title: 'Оценка', numeric: true, render: (p) => `${n1(p.score)} дБ` },
              { key: 'g', title: 'Лучше на', numeric: true, render: (p) => (p.shift === 0 ? '—' : `${n1(r.baseline.score - p.score)} дБ`) },
              { key: 'm', title: 'Перестановка', numeric: true, render: (p) => (p.shift === 0 ? '—' : `${n2(p.shift)} м`) },
              { key: 'w', title: 'Что меняет', render: what },
            ]} />
            <p class="al-text-small al-text-secondary">Оценка — по цели подбора со штрафами расстановки, меньше — лучше. Перестановка — сумма сдвигов по полу. Лучший найденный вариант не обязательно лучший возможный.</p>
            <FrequencyChart title={`АЧХ: сейчас и ${label(chosen).toLowerCase()}`} fMin={r.baseline.response.f[0]} fMax={r.baseline.response.f[r.baseline.response.f.length - 1]} series={[
              { id: 'base', label: 'Сейчас', kind: 'current', x: r.baseline.response.f, y: r.baseline.response.db },
              ...(chosen.shift > 0 ? [{ id: 'var', label: label(chosen), kind: 'calculated' as const, x: chosen.response.f, y: chosen.response.db }] : []),
              { id: 'target', label: 'Цель', kind: 'target', x: chosen.response.f, y: chosen.response.target },
            ]} />
            {chosen.penalties.map((x) => <p key={x} class="al-text-small al-text-secondary">{`Правило расстановки: ${x}`}</p>)}
            <SensitivityBlock key={chosen.key} p={chosen} i={i} evaluate={evaluate} name={name} title={label(chosen)} />
            {expert && <UncertaintyBlock key={chosen.key} i={i} a={r.baseline} b={chosen} title={label(chosen)} />}
            <div class="al-row"><Button variant="primary" small icon="flask" disabled={chosen.shift === 0} onClick={() => setAsk(chosen)}>Перенести в эксперимент</Button></div>
            {expert && <JointBlock i={i} c={c} points={front} label={label} apply={apply} confirm={confirmText(d)} />}
          </>
        )}
      {ask && (
        <ConfirmDialog title="Перенести вариант в эксперимент?" confirmLabel="В эксперимент" onCancel={() => setAsk(null)}
          onConfirm={() => { const p = ask; setAsk(null); void apply(paretoOp(p.layout), 'Подбор с учётом закреплений'); }}
          text={<><p>{`Меняет: ${what(ask)}; перестановка ${n2(ask.shift)} м.`}</p><p>{confirmText(d)}</p></>} />
      )}
    </Block>
  );
}

function SensitivityBlock({ p, i, evaluate, name, title }: { p: ParetoPoint; i: CoreInputs; evaluate: (l: Layout) => Promise<SetupEval>; name: (id: string) => string; title: string }) {
  const [job, start] = useJob<Sensitivity[]>(hashInputs({ method: 'sensitivity', input: setupKey(i), layout: p.layout }), () => sensitivity(i, p.layout, p.score, evaluate));
  if (job.status !== 'ready') return analysisStatus(job, start, `Чувствительность «${title}» к неточной установке — по запросу.`);
  const top = job.value[0];
  return (
    <div class="al-stack al-stack--8">
      <DataTable caption={`Чувствительность: ${title.toLowerCase()}`} rowKey={(s) => s.id} rows={job.value} columns={[
        { key: 'o', title: 'Объект', render: (s) => name(s.id) },
        { key: 'd', title: 'Сдвиг', numeric: true, render: (s) => `${n0(s.shift * 100)} см` },
        { key: 'w', title: 'Хуже в среднем', numeric: true, render: (s) => `${n2(s.worse)} дБ` },
      ]} />
      <p class="al-text-small al-text-secondary">{top && top.worse >= 0.5 ? `Точнее всего ставьте: ${name(top.id)} — при сдвиге на ${n0(top.shift * 100)} см оценка хуже на ${n1(top.worse)} дБ.` : 'Вариант нечувствителен к неточной установке: при сдвигах оценка меняется меньше чем на 0,5 дБ.'}</p>
    </div>
  );
}
