// Замер REW: сравнение с расчётом и уточнение модели.
import { useRef, useState } from 'preact/hooks';
import type { Project } from '../../../state/project';
import type { Leakage, Room, Setup } from '../../../core/types';
import { DAMPING_MODEL } from '../../../core/types';
import { compareMeasurement, parseRew, type CalibrationResult } from '../../../core/measure';
import { useComputeAction, useComputed } from '../../useCompute';
import { ResponseChart } from '../../components/Charts';
import { ActionBar, CalculationStatus, Panel, Note } from '../../design-system';
import { S } from '../../strings';
import { fmt } from '../../format';
import { MeasureCompare } from '../../components/MeasureCompare';
import { withMeasurement } from '../../../state/variant';

// ---------- Замер REW ----------

export function MeasurePanel({ project, onRoom, onSetup }: { project: Project; onRoom: (r: Room) => void; onSetup: (s: Setup) => void }) {
  const { room, sources, constraints: c, current } = project;
  const m = current.measurement;
  const [error, setError] = useState<string | null>(null);
  const [cal, setCal] = useState<CalibrationResult | null>(null);
  const input = useRef<HTMLInputElement>(null);
  // сравнение: прямоугольная модель — сразу в основном потоке, волновая — в воркере (inMainThread); ошибка — вместо графика;
  // пока считается новое, видно прежнее — с названием своего замера
  const { value: cmp, input: cmpFor, busy: comparing } = useComputed('compare', m ? { room, sources, constraints: c, setup: current, measurement: m } : null, {
    deps: [m, room, sources, c, current],
    previous: 'keep',
    fallback: (e) => ({ error: e.message }),
    local: {
      room,
      compute: () => {
        try { return compareMeasurement(room, sources, c, current, m!); } catch (e) { return { error: (e as Error).message }; }
      },
    },
  });
  // смена проекта пересоздаёт экран: подстройка прежнего проекта снимается, а не записывается в новый
  const calibrate = useComputeAction({ cancelOnUnmount: true });
  const busy = calibrate.busy;

  const load = async (f: File) => {
    setError(null);
    setCal(null);
    try {
      onSetup(withMeasurement(current, parseRew(await f.text(), f.name)));
    } catch (e) {
      setError((e as Error).message);
    }
  };
  // подстройка считается секунды: к её концу комнату и ограничения могли изменить — правим последние, а не те, что были
  // при нажатии; сменились проект или замер — результат относится к прежним и не применяется
  const latest = useRef({ id: project.id, room, m, onRoom });
  latest.current = { id: project.id, room, m, onRoom };
  const runCal = () => {
    if (!m) return;
    setError(null);
    const id = project.id;
    const same = () => latest.current.id === id && latest.current.m === m;
    calibrate.run('calibrate', { room, sources, constraints: c, setup: current, measurement: m }, {
      done: (r) => {
        if (!same()) return;
        setCal(r);
        // 022: запоминаем, по какому замеру подстроено и какая герметичность была выбрана до подстройки
        const { room: now, onRoom: apply } = latest.current;
        const leakageBefore = now.calibration?.leakageBefore ?? now.leakage;
        apply({ ...now, leakage: r.leakage, calibration: { dampingScale: r.dampingScale, model: DAMPING_MODEL, source: m.name, leakageBefore } });
      },
      failed: (e) => { if (same()) setError(e.message); },
    });
  };
  const charted = !!m && !!cmp && !('error' in cmp);
  const reset = room.calibration && (
    <button type="button" class="btn btn--ghost" disabled={busy} onClick={() => { onRoom({ ...room, calibration: null, leakage: room.calibration?.leakageBefore ?? room.leakage }); setCal(null); }}>{S.tuning.resetCalibration}</button>
  );

  return (
    <Panel title={S.tuning.measureTitle}>
      <p class="small">{S.tuning.measureIntro}</p>
      <input
        ref={input}
        id="rew-file"
        type="file"
        accept=".txt,.csv,text/plain"
        class="visually-hidden"
        disabled={busy}
        onChange={(e) => {
          const f = (e.target as HTMLInputElement).files?.[0];
          if (f) load(f);
          (e.target as HTMLInputElement).value = '';
        }}
      />
      <div class="btn-row">
        <button type="button" class="btn" disabled={busy} onClick={() => input.current?.click()}>{S.tuning.measureLoad}</button>
        {m && <button type="button" class="btn btn--ghost" disabled={busy} onClick={() => { onSetup({ ...current, measurement: null }); setCal(null); }}>{S.tuning.measureRemove}</button>}
        {!charted && reset}
      </div>
      {error && <Note tone="warn">{error}</Note>}
      {m && <CalculationStatus busy={comparing} label={S.model.computing} />}
      {m && cmp && 'error' in cmp && <Note tone="warn">{cmp.error}</Note>}
      {m && cmp && !('error' in cmp) && (
        <>
          <p class="muted small">{cmpFor?.measurement.name ?? m.name}</p>
          <ResponseChart
            fLo={cmp.f[0]}
            fHi={cmp.f[cmp.f.length - 1]}
            lines={[
              { f: cmp.f, db: cmp.model, cls: 'is-baseline' },
              { f: cmp.f, db: cmp.measured, cls: 'is-measured' },
            ]}
          />
          <div class="legend">
            <span class="legend__item legend__item--measured">{S.tuning.legendMeasured}</span>
            <span class="legend__item legend__item--baseline">{cmp.averaged ? S.tuning.legendModelAvg : S.tuning.legendModel}</span>
          </div>
          <p class="small"><strong>{S.tuning.measureRms(fmt(cmp.rms, 1))}</strong></p>
          <p class="muted small">{S.tuning.measureHow}</p>
          <ActionBar label="Подстройка модели"><div class="btn-row">
            <button type="button" class="btn btn--primary" onClick={runCal} disabled={busy}>{busy ? S.tuning.calibrating : S.tuning.calibrate}</button>
            {reset}
          </div></ActionBar>
          {cal && (
            <Note tone="good">
              {S.tuning.calibrated(fmt(cal.dampingScale, 2), S.zones.leakages[cal.leakage as Leakage].toLowerCase(), fmt(cal.rmsBefore, 1), fmt(cal.rmsAfter, 1))}
            </Note>
          )}
        </>
      )}
      <MeasureCompare setup={current} onSetup={onSetup} rise={c.houseCurve} />
    </Panel>
  );
}
