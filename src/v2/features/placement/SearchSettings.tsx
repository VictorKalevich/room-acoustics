// Чего добиться и где искать (V2-061, D66): цель подбора мест и границы «Поиска мест» — заданное место слушателя и
// поиск не по оси комнаты, как в legacy (060). Хранятся в конфигурации и меняются в выбранной: текущей или
// эксперименте. Подобрать место слушателя или задать его — выбор «Что подобрать» вкладки (setListenerFixed).
import { useMemo } from 'preact/hooks';
import { Checkbox, Notice, NumberField, SegmentedControl, SelectField, Switch } from '../../design-system';
import { DEEP_DROPS, DEEP_HZ_MAX, DEEP_HZ_MIN, DEFAULT_DROP, autoDeepHz } from '../../../core/deepBass';
import { isWave } from '../../../core/geometry';
import { computeModes } from '../../../core/modes';
import { MODE_PRESETS, OBJECTIVE_IDS, SYS_MODES_FMAX, objectiveModes, shiftModesToSystem } from '../../../core/objective';
import { evalBand } from '../../../core/system';
import type { BassObjective, DeepDrop } from '../../../core/types';
import type { CoreInputs } from '../../adapters/core';
import {
  CHANNELS_TEXT, MODE_PRESET_HINT, MODE_PRESET_LABEL, NO_CHANNELS_TEXT, OBJECTIVE_HINT, OBJECTIVE_LABEL, hasChannels, isChannelGoal, objectiveOf, offAxisForced, searchBoundsError,
} from '../../application/objective';
import { effectiveComplexity } from '../../application/settings';
import { visibleAt } from '../../domain/complexity';
import { hashInputs } from '../../domain/provenance';
import type { PlacementRules, RoomConfiguration } from '../../domain/model';
import { useApp } from '../../shared/context';
import { roomHref } from '../../shared/router';
import { Block, hz, metres } from '../analysis/common';
import { useJob } from '../analysis/useJob';
import type { PlacementData } from './usePlacement';

const r05 = (v: number) => Math.round(v * 20) / 20;

const setPlacement = (d: PlacementData, patch: Partial<PlacementRules>, label: string) =>
  d.edit.apply((x) => ({ ...x, simulation: { ...x.simulation, placement: { ...x.simulation.placement, ...patch } } }), label);

/** Задать место слушателя для «Поиска мест» (нынешнее основное место, с шагом 5 см) или снова подбирать его. */
export function setListenerFixed(d: PlacementData, fixed: boolean) {
  const c: RoomConfiguration = d.edit.config;
  const listener = c.listening.listeners.find((l) => l.primary);
  const next = fixed && listener ? { x: r05(listener.position.x), y: r05(listener.position.y) } : null;
  return setPlacement(d, { listenerFixed: next }, 'Место слушателя для подбора');
}

export function GoalBlock({ d, i }: { d: PlacementData; i: CoreInputs }) {
  const c = d.edit.config;
  const o = objectiveOf(c);
  const setObjective = (next: BassObjective) => void d.edit.apply((x) => ({ ...x, simulation: { ...x.simulation, objective: next } }), 'Цель подбора мест');
  return (
    <Block title="Чего добиться" subtitle="По какому признаку выбирать места. От цели зависят порядок вариантов подбора, лучшие места и цвет карт места сабвуфера и слушателя; неровность баса в обзоре анализа от неё не зависит.">
      <SelectField label="Цель подбора" value={o.id} options={OBJECTIVE_IDS.map((id) => ({ value: id, label: OBJECTIVE_LABEL[id] }))} onChange={(id) => setObjective({ ...o, id })} hint={OBJECTIVE_HINT[o.id]} />
      {isChannelGoal(o) && <p class="al-text-small al-text-secondary">{CHANNELS_TEXT}</p>}
      {isChannelGoal(o) && !hasChannels(c) && <Notice tone="warning">{NO_CHANNELS_TEXT}</Notice>}
      {o.id === 'deep' && <DeepOptions i={i} o={o} set={setObjective} />}
      {o.id === 'modes' && <ModeOptions i={i} o={o} set={setObjective} />}
    </Block>
  );
}

export function WhereBlock({ d, i }: { d: PlacementData; i: CoreInputs }) {
  const { settings } = useApp();
  const c = d.edit.config;
  const pl = c.simulation.placement;
  const at = pl.listenerFixed ?? null;
  const forced = offAxisForced(c);
  const error = searchBoundsError(c);
  const advanced = visibleAt('advanced', effectiveComplexity(settings, 'placement'));
  const setAt = (next: { x: number; y: number }) => void setPlacement(d, { listenerFixed: next }, 'Место слушателя для подбора');
  return (
    <Block title={at ? 'Где вы сидите' : 'Где искать'} subtitle={advanced
      ? 'Для «Поиска мест». «Поиск с учётом закреплений» идёт от нынешней расстановки; место слушателя в нём не меняется при выборе «Колонки и сабвуферы под моё место» или если закрепить его на плане.'
      : 'Для «Поиска мест» ниже.'}>
      {at ? (
        <>
          <div class="al-grid">
            <NumberField label="Слушатель от стены с колонками" unit="м" value={at.x} min={0.3} max={i.room.depth - 0.2} onCommit={(x) => setAt({ ...at, x })} />
            <NumberField label="Слушатель от левой стены" unit="м" value={at.y} min={0.5} max={i.room.width - 0.5} onCommit={(y) => setAt({ ...at, y })} />
          </div>
          <p class="al-text-small al-text-secondary">Кресло не двигается: подбираются только места колонок и сабвуферов. Колонки встают по обе стороны от слушателя, на равном расстоянии от него.</p>
        </>
      ) : (
        <>
          <p class="al-text-small al-text-secondary">
            {`Слушатель ищется в ${metres(pl.listenerMinX)}–${metres(pl.listenerMaxX)} от стены с колонками.`}
            {advanced && <> Границы — в модели, <a href={roomHref(d.h.room!.id, 'model', 'listening')}>«Слушатели»</a> → «Область поиска места».</>}
          </p>
          <Switch label="Искать и не по оси комнаты" checked={forced || !!pl.asymmetric} disabled={forced} onChange={(v) => void setPlacement(d, { asymmetric: v || undefined }, 'Поиск не по оси комнаты')}
            hint={forced
              ? 'Цель «Каналы дополняют друг друга» с парой колонок всегда ищет и не по оси комнаты: на оси колонки звучат одинаково.'
              : 'Вся система — колонки и слушатель — может встать со сдвигом вбок от оси комнаты; слушатель остаётся на равном расстоянии от колонок. Подбор идёт в несколько раз дольше.'} />
        </>
      )}
      {error && <Notice tone="warning">{`Проверьте границы поиска: ${error}`}</Notice>}
    </Block>
  );
}

function DeepOptions({ i, o, set }: { i: CoreInputs; o: BassObjective; set: (o: BassObjective) => void }) {
  const auto = autoDeepHz(i.sources);
  if (auto === null) return <Notice tone="warning">Нужен сабвуфер: без него цель ищет просто меньше провалов внизу.</Notice>;
  return (
    <div class="al-stack al-stack--12">
      <NumberField label="Продлевать бас до" unit="Гц" optional decimals={0} min={DEEP_HZ_MIN} max={DEEP_HZ_MAX} value={o.deepHz ?? null} placeholder={`по паспорту: ${hz(auto)}`}
        onCommit={(v) => { const { deepHz: _hz, ...rest } = o; void _hz; set(Number.isFinite(v) ? { ...o, deepHz: v } : rest); }}
        hint="Пусто — по паспорту сабвуфера, частота его спада −10 дБ." />
      <SegmentedControl label="Допустимый спад" value={String(o.deepDrop ?? DEFAULT_DROP)} options={DEEP_DROPS.map((v) => ({ value: String(v), label: `−${v} дБ` }))}
        onChange={(v) => set({ ...o, deepDrop: Number(v) as DeepDrop })} />
      <p class="al-text-small al-text-secondary">Допустимый спад — насколько тише обычного уровня баса может быть самый низ: −6 дБ — заметно тише, но ещё слышно как бас; −3 дБ — почти без спада, такое место находится реже. Спад сабвуфера цель берёт из паспорта (модель, «Аудиосистема»), без паспорта — по нижней частоте сабвуфера. Результат стоит проверить замером.</p>
    </div>
  );
}

function ModeOptions({ i, o, set }: { i: CoreInputs; o: BassObjective; set: (o: BassObjective) => void }) {
  const { compute } = useApp();
  const room = i.room;
  const preset = o.modePreset ?? 'first';
  const band = useMemo(() => { const b = evalBand(room, i.sources); return [b.fLo, b.fHi] as const; }, [room, i.sources]);
  // в комнате с коридором частоты мод уточняет волновой расчёт — тот же, что у подбора
  const wave = isWave(room);
  const [sysJob] = useJob(wave ? hashInputs({ method: 'systemModes', room }) : null, () => compute().run('modes', { room, fMax: SYS_MODES_FMAX }), true);
  const sys = sysJob.status === 'ready' ? sysJob.value : undefined;
  const counted = useMemo(() => objectiveModes(room, o, band[0], band[1], sys), [room, o, band, sys]);
  const choices = useMemo(() => computeModes(room, Math.max(band[1], 40), 10).filter((m) => m.f >= band[0] && m.f <= band[1]).slice(0, 16), [room, band]);
  const choiceF = useMemo(() => shiftModesToSystem(choices, sys), [choices, sys]);
  const key = (n: readonly number[]) => n.join(' ');
  const picked = new Set((o.modes ?? []).map(key));
  // совпадающие по частоте моды выбираются вместе: в списке только частоты
  const groups = useMemo(() => {
    const out = new Map<string, [number, number, number][]>();
    choices.forEach((m, k) => out.set(hz(choiceF[k]), [...(out.get(hz(choiceF[k])) ?? []), m.n]));
    return [...out];
  }, [choices, choiceF]);
  const toggle = (ns: [number, number, number][], on: boolean) => {
    const rest = (o.modes ?? []).filter((x) => !ns.some((n) => key(n) === key(x)));
    set({ ...o, modePreset: 'custom', modes: on ? [...rest, ...ns] : rest });
  };
  return (
    <div class="al-stack al-stack--12">
      <SegmentedControl label="Какие моды важнее" value={preset} options={MODE_PRESETS.map((p) => ({ value: p, label: MODE_PRESET_LABEL[p] }))}
        onChange={(p) => set({ ...o, modePreset: p, ...(p === 'custom' && !(o.modes ?? []).length ? { modes: counted.map((m) => m.n) } : {}) })} />
      <p class="al-text-small al-text-secondary">{MODE_PRESET_HINT[preset]}</p>
      {preset === 'custom' && (
        <div class="al-stack al-stack--8" role="group" aria-label="Моды без провала">
          {groups.map(([f, ns]) => <Checkbox key={f} label={ns.length > 1 ? `${f}, ${ns.length} ${ns.length < 5 ? 'моды' : 'мод'}` : f} checked={ns.every((n) => picked.has(key(n)))} onChange={(on) => toggle(ns, on)} />)}
        </div>
      )}
      {counted.length
        ? <p class="al-text-small">{`Учитываются: ${[...new Set(counted.map((m) => hz(m.f)))].join(', ')}.`}</p>
        : <Notice tone="warning">{preset === 'custom' && !(o.modes ?? []).length ? 'Отметьте хотя бы одну моду — пока подбор ищет просто меньше провалов внизу.' : 'В полосе расчёта нет выбранных мод — подбор ищет просто меньше провалов внизу.'}</Notice>}
      {wave && <p class="al-text-small al-text-secondary">{sys ? 'Комната со смежной зоной: частоты мод уточнены волновым расчётом вместе с ней — проём сдвигает их, бывает на несколько полутонов.' : 'Уточняются частоты мод с учётом смежной зоны…'}</p>}
    </div>
  );
}
