// Выбор цели подбора мест для баса: провалы, широкие провалы внизу, ровность, каналы стереопары, глубже низ, провалы на модах.
import { useMemo } from 'preact/hooks';
import type { BassObjective, ModePreset, ObjectiveId, Room, SourceSpec } from '../../core/types';
import { computeModes, modeWhere } from '../../core/modes';
import { DEFAULT_OBJECTIVE, OBJECTIVE_IDS, SYS_MODES_FMAX, isChannelGoal, objectiveModes, shiftModesToSystem } from '../../core/objective';
import { isWave } from '../../core/geometry';
import { useComputed } from '../useCompute';
import { Segmented, SelectField, Note } from '../design-system';
import { S } from '../strings';
import { fmt } from '../format';

const PRESETS: ModePreset[] = ['first', 'axial', 'lowest', 'custom'];

const nKey = (n: readonly number[]) => n.join(' ');

/** Есть что сравнивать по каналам (060, как `channelPlan`): пара колонок или чётное число сабвуферов. */
export function channelPair(sources: SourceSpec[]): boolean {
  const spk = sources.filter((s) => s.kind === 'speaker').length, subs = sources.filter((s) => s.kind === 'sub').length;
  return spk === 2 || (subs >= 2 && subs % 2 === 0);
}

/** Цель, по которой модель считает оценку (как `makeScorer`): цель по каналам без пары — «Меньше провалов». */
export function countedObjective(o: BassObjective | undefined, sources: SourceSpec[]): BassObjective {
  const goal = o ?? DEFAULT_OBJECTIVE;
  return isChannelGoal(goal) && !channelPair(sources) ? { id: 'dips' } : goal;
}

/** Полоса, в которой оцениваются моды (как у расчёта: от нижней границы системы до 200 Гц). */
/** pair — в системе есть что сравнивать по каналам (060): пара колонок или чётное число сабвуферов; иначе цели по каналам считаются как «Меньше провалов». */
export function ObjectivePicker({ room, value, onChange, band, pair = true }: { room: Room; value: BassObjective | undefined; onChange: (o: BassObjective) => void; band: [number, number]; pair?: boolean }) {
  const o = value ?? DEFAULT_OBJECTIVE;
  const preset = o.modePreset ?? 'first';
  const wave = isWave(room);
  // комната с коридором: моды системы из волнового расчёта (тот же кэш, что у подбора); при ошибке — частоты
  // прямоугольной комнаты и сообщение
  const needSys = wave && o.id === 'modes';
  const sysJob = useComputed('modes', needSys ? { room, fMax: SYS_MODES_FMAX } : null, {
    deps: [needSys, room],
    previous: 'clear',
  });
  const sys = sysJob.value;
  const counted = useMemo(() => (o.id === 'modes' ? objectiveModes(room, o, band[0], band[1], sys ?? undefined) : []), [room, o, band, sys]);
  // кандидаты для выбора вручную: первые 16 мод в полосе
  const choices = useMemo(() => computeModes(room, Math.max(band[1], 40), 10).filter((m) => m.f >= band[0] && m.f <= band[1]).slice(0, 16), [room, band]);
  const choiceF = useMemo(() => shiftModesToSystem(choices, sys ?? undefined), [choices, sys]);
  const picked = new Set((o.modes ?? []).map(nKey));
  const toggle = (n: [number, number, number]) => {
    const k = nKey(n);
    const next = picked.has(k) ? (o.modes ?? []).filter((x) => nKey(x) !== k) : [...(o.modes ?? []), n];
    onChange({ ...o, modePreset: 'custom', modes: next });
  };

  return (
    <div class="objective">
      <SelectField
        label={S.objective.pick}
        value={o.id}
        options={OBJECTIVE_IDS.map((id) => ({ value: id, label: S.objective.names[id] }))}
        onChange={(v) => onChange({ ...o, id: v as ObjectiveId })}
      />
      <p class="muted small">{S.objective.hints[o.id]}</p>
      {isChannelGoal(o) && <p class="muted small">{S.objective.channelsOf}</p>}
      {isChannelGoal(o) && !pair && <Note tone="warn">{S.objective.noPair}</Note>}
      {o.id === 'modes' && (
        <>
          <Segmented
            label={S.objective.presetLabel}
            value={preset}
            options={PRESETS.map((p) => ({ value: p, label: S.objective.presets[p] }))}
            // «Свои» начинаются с текущего набора — его удобно поправить, а не набирать заново
            onChange={(p) => onChange({ ...o, modePreset: p, ...(p === 'custom' && !(o.modes ?? []).length ? { modes: counted.map((m) => m.n) } : {}) })}
          />
          <p class="muted small">{S.objective.presetHints[preset]}</p>
          {preset === 'custom' && (
            <div class="chips" role="group" aria-label={S.objective.presetLabel}>
              {choices.map((m, i) => (
                <button key={nKey(m.n)} type="button" class={`chip${picked.has(nKey(m.n)) ? ' is-on' : ''}`} aria-pressed={picked.has(nKey(m.n))} onClick={() => toggle(m.n)}>
                  {fmt(choiceF[i], 1)} Гц <small>{modeWhere(m.n, true)}</small>
                </button>
              ))}
            </div>
          )}
          {counted.length ? (
            <p class="small">
              {S.objective.counted}: {counted.map((m) => `${fmt(m.f, 0)} Гц (${modeWhere(m.n, true)})`).join(', ')}
            </p>
          ) : (
            <Note tone="warn">{preset === 'custom' && !(o.modes ?? []).length ? S.objective.pickSome : S.objective.none}</Note>
          )}
          {wave && (sysJob.error
            ? <Note tone="warn">{S.objective.waveFailed(sysJob.error)}</Note>
            : <p class="muted small">{sys ? S.objective.waveShifted : S.objective.waveComputing}</p>)}
        </>
      )}
    </div>
  );
}
