// Карты мест (V2-032, D66): оценка по цели подбора (V2-061), если поставить сабвуфер или перенести основное место
// слушателя в точку плана; остальные объекты — на своих местах. Лучшие места отмечены на плане номерами и ставятся
// в эксперимент кнопкой «Поставить сюда» / «Сесть сюда» после подтверждения. Карты считаются по запросу.
import { useMemo, useState } from 'preact/hooks';
import { Button, ConfirmDialog, HeatLegend, KeyValue, Notice, PlanHeat, PlanMarks, SelectField, Switch } from '../../design-system';
import { robustnessMap, type Heatmap } from '../../../core/field';
import { ROBUST_LISTENER_SHIFT } from '../../../core/metric';
import { gridPpo } from '../../../core/precision';
import { setupKey } from '../../adapters/calculations';
import type { CoreInputs } from '../../adapters/core';
import { OBJECTIVE_LABEL, isFlat, objectiveOf, scoreName } from '../../application/objective';
import { placeConflicts, placeOp, type MapTarget } from '../../application/optimize';
import { hashInputs } from '../../domain/provenance';
import type { RoomConfiguration } from '../../domain/model';
import { useApp } from '../../shared/context';
import { AnalysisPlan, Block, analysisStatus, heatGrid, metres, n1 } from '../analysis/common';
import { useJob } from '../analysis/useJob';
import { confirmText, useApply, type PlacementData } from './usePlacement';

/** Место на полу словами: от стены с колонками (x) и от левой стены (y). */
export const placeText = (p: { x: number; y: number }) => `${metres(p.x)} от стены с колонками, ${metres(p.y)} от левой стены`;

/** Что показывает карта: неровность или оценка по цели подбора, меньше — лучше. */
function mapScore(c: RoomConfiguration): string {
  const o = objectiveOf(c);
  return isFlat(o) ? 'Неровность баса' : `Оценка по цели «${OBJECTIVE_LABEL[o.id]}»`;
}

export function SubMapBlock({ d, i, subs }: { d: PlacementData; i: CoreInputs; subs: RoomConfiguration['audio']['sources'] }) {
  const { compute } = useApp();
  const c = d.edit.config;
  const [subId, setSubId] = useState(subs[0].id);
  const sub = subs.find((s) => s.id === subId) ?? subs[0];
  const key = hashInputs({ method: 'subMap', subId: sub.id, input: setupKey(i) });
  const [job, start] = useJob<Heatmap>(key, (onProgress) => compute().run('subMap', { room: i.room, sources: i.sources, constraints: i.constraints, setup: i.setup, subId: sub.id, ppo: gridPpo(i.precision, i.constraints.objective) }, { onProgress }));
  return (
    <Block title="Карта места сабвуфера" subtitle={`${mapScore(c)} в местах слушателей, если поставить сабвуфер в точку плана; колонки, слушатель и другие сабвуферы — на своих местах. Меньше — лучше.`}>
      <div class="al-stack al-stack--16">
        {subs.length > 1 && <SelectField label="Сабвуфер" value={sub.id} onChange={setSubId} options={subs.map((s) => ({ value: s.id, label: s.name }))} />}
        {subs.length > 1 && <p class="al-text-small al-text-secondary">Карта — для выбранного сабвуфера при нынешних местах остальных. Поставьте один, затем посмотрите карту следующего.</p>}
        {job.status !== 'ready' ? analysisStatus(job, start, 'Карта считается по запросу: это несколько секунд.')
          : <MapView d={d} map={job.value} title="Карта места сабвуфера" target={{ type: 'source', id: sub.id }} name={sub.name} action="Поставить сюда" />}
      </div>
    </Block>
  );
}

export function ListenerMapBlock({ d, i }: { d: PlacementData; i: CoreInputs }) {
  const { compute } = useApp();
  const c = d.edit.config;
  const [robust, setRobust] = useState(false);
  const listener = c.listening.listeners.find((l) => l.primary) ?? c.listening.listeners[0];
  const key = hashInputs({ method: 'listenerMap', input: setupKey(i) });
  const [job, start] = useJob<Heatmap>(key, (onProgress) => compute().run('listenerMap', { room: i.room, sources: i.sources, constraints: i.constraints, setup: i.setup, ppo: gridPpo(i.precision, i.constraints.objective) }, { onProgress }));
  return (
    <Block title="Карта места слушателя" subtitle={`${mapScore(c)}, если перенести основное место в точку плана; колонки и сабвуферы — на своих местах. Меньше — лучше. Устойчивость — насколько меняется оценка, если сдвинуть голову на 25 см.`}>
      {job.status !== 'ready' ? analysisStatus(job, start, 'Карта считается по запросу: это несколько секунд.') : (
        <div class="al-stack al-stack--16">
          <Switch checked={robust} onChange={setRobust} label="Показать устойчивость к смещению головы" />
          <MapView d={d} map={job.value} title={robust ? 'Карта устойчивости места' : 'Карта места слушателя'} robust={robust}
            target={listener ? { type: 'listener', id: listener.id } : null} name={listener?.name ?? 'Слушатель'} action="Сесть сюда" />
        </div>
      )}
    </Block>
  );
}

function MapView({ d, map, title, robust = false, target, name, action }: {
  d: PlacementData; map: Heatmap; title: string; robust?: boolean; target: MapTarget | null; name: string; action: string;
}) {
  const c = d.edit.config;
  const room = d.h.room!;
  const shown = useMemo(() => (robust ? robustnessMap(map, ROBUST_LISTENER_SHIFT) : map), [map, robust]);
  const grid = heatGrid(shown);
  const score = scoreName(objectiveOf(c));
  const apply = useApply(d);
  const [ask, setAsk] = useState<{ x: number; y: number } | null>(null);
  const conflicts = target ? placeConflicts(c, target, room.goals) : [];
  const marks = shown.best.map((b, k) => ({ x: b.pos.x, y: b.pos.y, label: String(k + 1), title: `Место ${k + 1}: ${n1(b.score)} дБ` }));
  // карта посчитана для просматриваемой конфигурации, а ставит объект в эксперимент, где другие объекты могут стоять иначе
  const elsewhere = d.edit.role === 'current' && room.experimental ? ' Карта посчитана для текущей конфигурации: если в эксперименте другие объекты стоят иначе, пересчитайте карту в нём.' : '';
  return (
    <div class="al-stack al-stack--12">
      <AnalysisPlan config={c} title={title} renderOverlay={(m) => [<PlanHeat key="h" map={m} grid={grid} />, <PlanMarks key="m" map={m} points={marks} />]} />
      <HeatLegend title={`Шкала: ${title.toLowerCase()}`} min={grid.min} max={grid.max} unit="дБ" />
      <KeyValue items={[['На текущем месте', `${n1(shown.current)} дБ`], ...(shown.best[0] ? [['На лучшем найденном', `${n1(shown.best[0].score)} дБ`] as [string, string]] : [])]} />
      {conflicts.map((x) => <Notice key={x} tone="warning">{`${x} Переставить нельзя: снимите закрепление в модели или ограничение в целях.`}</Notice>)}
      {shown.best.length ? (
        <ul class="al-list" aria-label={`Лучшие места: ${title.toLowerCase()}`}>
          {shown.best.map((b, k) => (
            <li key={`${b.pos.x}-${b.pos.y}`} class="al-list__item al-list__item--wrap">
              <span class="al-list__text">
                <span class="al-list__title">{`Место ${k + 1}: ${score.toLowerCase()} ${n1(b.score)} дБ`}</span>
                <span class="al-list__meta">{placeText(b.pos)}</span>
              </span>
              {target && <Button small variant="secondary" disabled={!!conflicts.length} aria-label={`${action}: место ${k + 1}`} onClick={() => setAsk(b.pos)}>{action}</Button>}
            </li>
          ))}
        </ul>
      ) : <p class="al-text-secondary">Допустимых мест на карте нет.</p>}
      <p class="al-text-small al-text-secondary">Номера на плане — лучшие места по карте, 1 — лучшее. Высота объекта не меняется.</p>
      {ask && target && (
        <ConfirmDialog title={`${action}?`} confirmLabel="В эксперимент" onCancel={() => setAsk(null)}
          onConfirm={() => { const to = ask; setAsk(null); void apply(placeOp(target, to), `Расстановка: ${name.toLowerCase()} по карте`); }}
          text={<><p>{`${name}: ${placeText(ask)}.`}</p><p>{`${confirmText(d)}${elsewhere}`}</p></>} />
      )}
    </div>
  );
}
