// Сабвуфер: задержка, фаза, частота раздела; свои фильтры PEQ и all-pass.
import { evalPpo } from '../../../core/precision';
import { useEffect, useRef, useState } from 'preact/hooks';
import type { Project } from '../../../state/project';
import { syncSetup } from '../../../state/project';
import type { Setup, SubSetting } from '../../../core/types';
import { hasAdjustments, optionsFor, type IntegrationResult } from '../../../core/integration';
import { biquad } from '../../../core/eq';
import { allpassBiquad, type SubFilterResult } from '../../../core/subfilters';
import { useComputeAction } from '../../useCompute';
import { ResponseChart } from '../../components/Charts';
import { ActionBar, DetailPanel, NumberField, Panel, Segmented, Note } from '../../design-system';
import { S } from '../../strings';
import { Term } from '../../components/Term';
import { fmt } from '../../format';
import { ExportBlock } from './shared';
import { currentUndo, enterPanel, forgetUndo, leavePanel, rememberUndo, type SubRun } from './subState';

/** Изменились ли места или настройки с момента запуска подбора: тогда его результат относится к другой расстановке. */
const changedSince = (from: Setup, now: Setup) => {
  const key = (s: Setup) => JSON.stringify([s.subSettings, s.crossoverHz, s.positions, s.listener]);
  return from !== now && key(from) !== key(now);
};

/**
 * Подбор снимается вместе с панелью: она перемонтируется при смене мест и входов расчёта, а при смене проекта
 * размонтируется весь экран — найденное не применяется к другой расстановке. Панель, сменившая прежнюю, показывает,
 * что найденное не применено (FR-6116).
 */
function useSubRun(projectId: string, run: SubRun, onInterrupted: () => void) {
  const action = useComputeAction({ cancelOnUnmount: true });
  // подбор идёт — или прерван у прежней панели, а новый не запускали: сообщит и панель, которая сменит эту
  const pending = useRef(false);
  // в отрисовке, а не в эффекте: прежняя панель снимается до эффектов новой
  const [own] = useState(() => {
    const told = () => { pending.current = true; onInterrupted(); };
    enterPanel(projectId, run, told);
    return told;
  });
  useEffect(() => () => leavePanel(projectId, run, own, pending.current), []); // eslint-disable-line react-hooks/exhaustive-deps
  return { action, pending };
}

// ---------- Сабвуфер ----------

export function SubPanel({ project, onSetup }: { project: Project; onSetup: (s: Setup) => void }) {
  const { room, sources, constraints: c, current } = project;
  const subs = sources.filter((s) => s.kind === 'sub' && current.positions[s.id]);
  const [res, setRes] = useState<IntegrationResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { action: integrate, pending } = useSubRun(project.id, 'settings', () => setError(S.tuning.changed));
  const busy = integrate.busy;
  // 061: найденное применяется сразу. Вернуть прежние можно, пока настройки и места не меняли: возврат один на проект
  // (у подбора настроек и подбора фильтров общий) и переживает уход с экрана
  const undo = currentUndo(project.id, current);
  const [undone, setUndone] = useState(false);
  // подбор идёт секунды: применяется к расстановке, какой она стала к его концу
  const latest = useRef(current);
  latest.current = current;

  const run = () => {
    setError(null);
    setUndone(false);
    forgetUndo(project.id);
    const from = current;
    pending.current = true;
    integrate.run('integrate', { room, sources, constraints: c, setup: current, ppo: evalPpo(project.precision) }, {
      done: (r) => {
        pending.current = false;
        const cur = latest.current;
        // подбор считался для расстановки на момент запуска: если её с тех пор меняли, чужой результат не применяется
        if (changedSince(from, cur)) { setRes(null); setError(S.tuning.changed); return; }
        const hasFilters = (set: Record<string, SubSetting>) => Object.values(set).some((v) => (v.peq?.length ?? 0) + (v.allpass?.length ?? 0) > 0);
        // возврат сверяется с тем, что запишет проект: настройки в пределах регулировок (syncSetup)
        const next = syncSetup({ ...cur, subSettings: r.settings, crossoverHz: r.crossoverHz }, room, sources, c);
        setRes(r);
        rememberUndo(project.id, {
          run: 'settings', before: { subSettings: cur.subSettings, crossoverHz: cur.crossoverHz },
          filtersReset: hasFilters(cur.subSettings) && !hasFilters(r.settings),
        }, next);
        onSetup(next);
      },
      failed: (e) => { pending.current = false; setError(e.message); },
    });
  };
  const revert = () => {
    if (!undo) return;
    onSetup({ ...latest.current, ...undo.before });
    forgetUndo(project.id);
    setUndone(true);
  };
  const setOne = (id: string, patch: Partial<SubSetting>) => {
    const prev = current.subSettings[id] ?? { delayMs: 0, phaseDeg: 0, gainDb: 0 };
    onSetup({ ...current, subSettings: { ...current.subSettings, [id]: { ...prev, ...patch } } });
    setUndone(false);
  };
  const setXo = (crossoverHz: number) => {
    onSetup({ ...current, crossoverHz });
    setUndone(false);
  };
  const xoAdj = c.crossover.adjustable && sources.some((s) => s.kind === 'speaker');

  return (
    <Panel title={S.tuning.subTitle}>
      <p class="small">{S.tuning.subIntro}</p>
      {c.houseCurve && <p class="muted small">{S.house.inTuning(c.houseCurve)}</p>}
      {!hasAdjustments(sources, c) && <Note tone="warn">{S.sub.caps}: нет ни задержки, ни фазы, ни уровня. Укажите регулировки в «Расстановка → Система».</Note>}
      <ActionBar><button type="button" class="btn btn--primary" onClick={run} disabled={busy}>{busy ? S.tuning.running : S.tuning.run}</button></ActionBar>
      {error && <Note tone="warn">{error}</Note>}
      {undo?.run === 'settings' && !busy && (
        <p class="small" role="status">
          {S.tuning.applied}{' '}
          <button type="button" class="btn btn--small btn--ghost" onClick={revert}>{S.tuning.undo}</button>
        </p>
      )}
      {undone && !busy && <p class="small" role="status">{S.tuning.undone}</p>}
      {res && (
        <div class="tuning-result">
          <div class="stat-row">
            <div class="stat"><span class="stat__value">{fmt(res.before, 1)} <small>дБ</small></span><span class="stat__label">{S.tuning.before}</span></div>
            <div class="stat"><span class="stat__value">{fmt(res.after, 1)} <small>дБ</small></span><span class="stat__label">{S.tuning.after}</span></div>
          </div>
          <div class="table-scroll">
            <table class="pos-table">
              <thead><tr><th /><th>{S.tuning.delay}</th><th>{S.tuning.phase}</th><th>{S.tuning.gain}</th></tr></thead>
              <tbody>
                {subs.map((s) => {
                  const v = res.settings[s.id];
                  return (
                    <tr key={s.id}>
                      <th scope="row">{S.placement.sourceName(s.id)}</th>
                      <td class="num">{s.delayMode === 'adjustable' ? `${fmt(v.delayMs, 1)} мс` : '—'}</td>
                      <td class="num">{s.phaseMode && s.phaseMode !== 'none' ? `${fmt(v.phaseDeg, 0)}°` : '—'}</td>
                      <td class="num">{s.levelAdjustable ? `${v.gainDb > 0 ? '+' : ''}${fmt(v.gainDb, 1)} дБ` : '—'}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {xoAdj && res.crossoverHz && <p class="small"><strong>{S.tuning.xo}:</strong> {fmt(res.crossoverHz, 0)} Гц</p>}
          <ResponseChart
            fLo={res.responseAfter.f[0]}
            fHi={res.responseAfter.f[res.responseAfter.f.length - 1]}
            lines={[
              { f: res.responseAfter.f, db: res.responseAfter.target, cls: 'is-target', dash: true },
              { f: res.responseBefore.f, db: res.responseBefore.db, cls: 'is-baseline' },
              { f: res.responseAfter.f, db: res.responseAfter.db, cls: 'is-room' },
            ]}
          />
          <div class="legend">
            <span class="legend__item legend__item--room">{S.tuning.after}</span>
            <span class="legend__item legend__item--baseline">{S.tuning.before}</span>
          </div>
          {res.notes.map((n, ki) => <Note key={ki}>{n}</Note>)}
          {undo?.run === 'settings' && undo.filtersReset && <Note tone="warn">{S.subf.resetNote}</Note>}
        </div>
      )}
      <DetailPanel done title={S.tuning.manualSettings}>
        {subs.map((s) => {
          const v = current.subSettings[s.id] ?? { delayMs: 0, phaseDeg: 0, gainDb: 0 };
          const o = optionsFor(s);
          return (
            <div key={s.id} class="sub-settings">
              <span class="range-row__label">{S.placement.sourceName(s.id)}</span>
              <div class="grid-3">
                {o.delays.length > 1 && <NumberField compact id={`${s.id}-d`} label={S.tuning.delay} unit="мс" value={v.delayMs} min={0} max={s.maxDelayMs ?? 20} digits={1} onChange={(x) => setOne(s.id, { delayMs: x })} />}
                {s.phaseMode === 'polarity' && (
                  <Segmented label={S.tuning.phase} value={v.phaseDeg >= 90 ? 180 : 0} options={[{ value: 0, label: '0°' }, { value: 180, label: '180°' }]} onChange={(x) => setOne(s.id, { phaseDeg: x })} />
                )}
                {(s.phaseMode === 'continuous' || s.phaseMode === 'full') && (
                  <NumberField compact id={`${s.id}-p`} label={S.tuning.phase} unit="°" value={v.phaseDeg} min={0} max={s.phaseMode === 'full' ? 359 : 180} digits={0} onChange={(x) => setOne(s.id, { phaseDeg: x })} />
                )}
                {s.levelAdjustable && <NumberField compact id={`${s.id}-g`} label={S.tuning.gain} unit="дБ" value={v.gainDb} min={-6} max={6} digits={1} onChange={(x) => setOne(s.id, { gainDb: x })} />}
              </div>
            </div>
          );
        })}
        {xoAdj && (
          <NumberField id="xo" label={S.tuning.xo} unit="Гц" value={current.crossoverHz ?? Math.max(...sources.filter((s) => s.kind === 'sub').map((s) => s.fHigh))} min={c.crossover.min} max={c.crossover.max} digits={0} onChange={setXo} />
        )}
        {xoAdj && current.crossoverHz != null && (current.crossoverHz < (c.crossover.spkLimit ?? -Infinity) || current.crossoverHz > (c.crossover.subLimit ?? Infinity)) && (
          <Note tone="warn">{S.sub.xoOutside(c.crossover.spkLimit != null ? fmt(c.crossover.spkLimit, 0) : '…', c.crossover.subLimit != null ? fmt(c.crossover.subLimit, 0) : '…')}</Note>
        )}
      </DetailPanel>
      <DetailPanel done title={S.subf.title}>
        <SubFiltersBlock project={project} onSetup={onSetup} />
      </DetailPanel>
    </Panel>
  );
}
// ---------- Свои фильтры сабвуферов (PEQ и all-pass) ----------

const sameFilters = (a?: SubSetting, b?: SubSetting) =>
  JSON.stringify([a?.peq ?? [], a?.allpass ?? []]) === JSON.stringify([b?.peq ?? [], b?.allpass ?? []]);

function SubFiltersBlock({ project, onSetup }: { project: Project; onSetup: (s: Setup) => void }) {
  const { room, sources, constraints: c, current } = project;
  const subs = sources.filter((s) => s.kind === 'sub' && current.positions[s.id]);
  const capable = subs.filter((s) => (s.peqBands ?? 0) > 0 || s.allpass);
  const [res, setRes] = useState<SubFilterResult | null>(null);
  const [changed, setChanged] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { action: subFilters, pending } = useSubRun(project.id, 'filters', () => setChanged(true));
  const busy = subFilters.busy;
  // возврат общий с подбором настроек: после него блок не пишет, что фильтры применены
  const undo = currentUndo(project.id, current);
  const [undone, setUndone] = useState(false);
  const [fs, setFs] = useState(48000);
  const latest = useRef(current);
  latest.current = current;
  // 065: найденное показывается, пока эти фильтры стоят в расстановке: подбор настроек или возврат могли их снять
  const shown = res && Object.entries(res.settings).every(([id, v]) => sameFilters(current.subSettings?.[id], v)) ? res : null;
  const run = () => {
    setUndone(false);
    setChanged(false);
    setError(null);
    forgetUndo(project.id);
    const from = current;
    pending.current = true;
    subFilters.run('subFilters', { room, sources, constraints: c, setup: current, ppo: evalPpo(project.precision) }, {
      done: (r) => {
        pending.current = false;
        // 061: найденные фильтры применяются сразу. Только фильтры: задержка, фаза и уровень остаются текущими
        const cur = latest.current;
        if (changedSince(from, cur)) { setRes(null); setChanged(true); return; }
        const merged = { ...cur.subSettings };
        for (const [id, v] of Object.entries(r.settings)) merged[id] = { ...(merged[id] ?? { delayMs: v.delayMs, phaseDeg: v.phaseDeg, gainDb: v.gainDb }), peq: v.peq, allpass: v.allpass };
        const next = syncSetup({ ...cur, subSettings: merged }, room, sources, c);
        setRes(r);
        rememberUndo(project.id, { run: 'filters', before: { subSettings: cur.subSettings, crossoverHz: cur.crossoverHz } }, next);
        onSetup(next);
      },
      failed: (e) => { pending.current = false; setError(e.message); },
    });
  };
  const revert = () => {
    if (!undo) return;
    onSetup({ ...latest.current, ...undo.before });
    forgetUndo(project.id);
    setUndone(true);
  };
  const textFor = (id: string, set?: SubSetting) => {
    const lines = [`# ${S.placement.sourceName(id)}`];
    (set?.peq ?? []).forEach((p) => lines.push(`Filter: ON PK Fc ${p.f.toFixed(1)} Hz Gain ${p.gainDb.toFixed(1)} dB Q ${p.q.toFixed(2)}`));
    (set?.allpass ?? []).forEach((p) => lines.push(`Filter: ON AP Fc ${p.f.toFixed(1)} Hz Q ${p.q.toFixed(2)}`));
    return lines.join('\n');
  };
  const dspFor = (set?: SubSetting) => {
    const out: string[] = [];
    let i = 1;
    for (const p of set?.peq ?? []) {
      const b = biquad(p, fs);
      out.push(`biquad${i++},`, `b0=${b.b0.toFixed(15)},`, `b1=${b.b1.toFixed(15)},`, `b2=${b.b2.toFixed(15)},`, `a1=${(-b.a1).toFixed(15)},`, `a2=${(-b.a2).toFixed(15)},`);
    }
    for (const p of set?.allpass ?? []) {
      const b = allpassBiquad(p, fs);
      out.push(`biquad${i++},`, `b0=${b.b0.toFixed(15)},`, `b1=${b.b1.toFixed(15)},`, `b2=${b.b2.toFixed(15)},`, `a1=${(-b.a1).toFixed(15)},`, `a2=${(-b.a2).toFixed(15)},`);
    }
    return out.join('\n');
  };
  return (
    <div class="subf">
      <p class="small">{S.subf.intro} <Term id="peq">PEQ</Term>, <Term id="allpass">all-pass</Term>.</p>
      {capable.length === 0 ? <Note>{S.subf.noCaps}</Note> : (
        <button type="button" class="btn btn--primary" disabled={busy} onClick={run}>{busy ? S.tuning.running : S.subf.run}</button>
      )}
      {changed && !busy && <Note tone="warn">{S.tuning.changed}</Note>}
      {error && !busy && <Note tone="warn">{error}</Note>}
      {undo?.run === 'filters' && !busy && (
        <p class="small" role="status">
          {S.tuning.applied}{' '}
          <button type="button" class="btn btn--small btn--ghost" onClick={revert}>{S.tuning.undo}</button>
        </p>
      )}
      {undone && !busy && <p class="small" role="status">{S.tuning.undone}</p>}
      {shown && (
        <>
          <div class="stat-row">
            <div class="stat"><span class="stat__value">{fmt(shown.before, 1)} <small>дБ</small></span><span class="stat__label">{S.tuning.before}</span></div>
            <div class="stat"><span class="stat__value">{fmt(shown.after, 1)} <small>дБ</small></span><span class="stat__label">{S.tuning.after}</span></div>
          </div>
          {subs.map((s) => {
            const set = shown.settings[s.id];
            const n = (set?.peq?.length ?? 0) + (set?.allpass?.length ?? 0);
            return (
              <div key={s.id} class="sub-settings">
                <span class="range-row__label">{S.placement.sourceName(s.id)}</span>
                {n === 0 ? <p class="muted small">{S.subf.none}</p> : (
                  <ul class="plain-list small">
                    {(set?.peq ?? []).map((p, ki) => <li key={ki}>PEQ {fmt(p.f, 1)} Гц, {p.gainDb > 0 ? '+' : ''}{fmt(p.gainDb, 1)} дБ, Q {fmt(p.q, 1)}</li>)}
                    {(set?.allpass ?? []).map((p, ki) => <li key={ki}>All-pass {fmt(p.f, 1)} Гц, Q {fmt(p.q, 2)}</li>)}
                  </ul>
                )}
              </div>
            );
          })}
          <ResponseChart
            fLo={shown.responseAfter.f[0]}
            fHi={shown.responseAfter.f[shown.responseAfter.f.length - 1]}
            lines={[
              { f: shown.responseAfter.f, db: shown.responseAfter.target, cls: 'is-target', dash: true },
              { f: shown.responseBefore.f, db: shown.responseBefore.db, cls: 'is-baseline' },
              { f: shown.responseAfter.f, db: shown.responseAfter.db, cls: 'is-room' },
            ]}
          />
          {shown.notes.map((t, ki) => <Note key={ki}>{t}</Note>)}
          <h4 class="subhead">{S.tuning.eqExport}</h4>
          <ExportBlock id="subf-apo" title="Equalizer APO" text={subs.map((s) => textFor(s.id, shown.settings[s.id])).join('\n\n')} file="sub-filters-apo.txt" />
          <Segmented label="miniDSP, частота дискретизации" value={fs} options={[{ value: 48000, label: '48 кГц' }, { value: 96000, label: '96 кГц' }]} onChange={setFs} />
          {subs.map((s) => (
            <ExportBlock key={s.id} id={`subf-${s.id}`} title={`miniDSP: ${S.placement.sourceName(s.id)}`} text={dspFor(shown.settings[s.id])} file={`sub-filters-${s.id}-${fs / 1000}k.txt`} />
          ))}
        </>
      )}
    </div>
  );
}
