// Данные вкладки «Советы» (V2-041–V2-045): расчёт выбранной конфигурации (общий кэш анализа), замеры и прогоны
// комнаты, последний замер АЧХ этой конфигурации на сетке расчёта, рекомендации правил и план работ комнаты.
import { useEffect, useState } from 'preact/hooks';
import { measurementAt } from '../../../core/measure';
import { evalPpo } from '../../../core/precision';
import type { SetupEval } from '../../../core/system';
import { setupKey } from '../../adapters/calculations';
import { toCore } from '../../adapters/core';
import { buildAdvice, measuredOnGrid } from '../../application/advice';
import type { ActionPlan, Recommendation } from '../../domain/advice';
import type { MeasurementData, MeasurementRecord } from '../../domain/measurement';
import { hashInputs } from '../../domain/provenance';
import { useApp } from '../../shared/context';
import { measurementData, roomRecords, type RoomRecords } from '../../storage/history';
import { getPlan, planId, putPlan } from '../../storage/plans';
import { useAnalysis, type AnalysisState } from '../analysis/useAnalysis';
import { useJob, type JobState } from '../analysis/useJob';
import type { ConfigEdit } from '../model/useConfig';
import type { RoomHandle } from '../rooms/useRoom';

export interface AdviceData {
  h: RoomHandle;
  edit: ConfigEdit;
  label: string;
  state: AnalysisState;
  records: RoomRecords | null;
  reloadRecords: () => void;
  /** Последний замер АЧХ этой конфигурации и его данные; null — нет. */
  latest: { m: MeasurementRecord; data: MeasurementData } | null;
  measured: { name: string; response: SetupEval['response'] } | null;
  /**
   * Оценка для эквалайзера и отчётов на сетке не реже 48 точек на октаву, как в legacy (эквалайзер «Настройки», «Отчёт»),
   * и последний замер на её сетке; null — ещё считается.
   */
  fine: { ev: SetupEval; measured: { name: string; response: SetupEval['response'] } | null } | null;
  /** Ход этой оценки, если она считается отдельно от анализа (стандартная точность). */
  fineJob: JobState<SetupEval>;
  /** null — расчёт ещё идёт (правила модели ждут его). */
  recs: Recommendation[] | null;
  plan: ActionPlan;
  /** Изменить план и сохранить; ошибка сообщается вызывающему. */
  savePlan: (fn: (p: ActionPlan) => ActionPlan) => Promise<void>;
}

export function useAdvice(h: RoomHandle, edit: ConfigEdit): AdviceData {
  const { db, compute } = useApp();
  const room = h.room!;
  const c = edit.config;
  const state = useAnalysis(c);
  const conv = toCore(c);
  const finePpo = conv.ok ? evalPpo(conv.inputs.precision, 48) : 0;
  const ownFine = conv.ok && finePpo !== evalPpo(conv.inputs.precision);
  const [fineJob] = useJob<SetupEval>(ownFine ? hashInputs({ method: 'evaluate', ppo: finePpo, input: setupKey(conv.inputs) }) : null, (onProgress) => {
    if (!conv.ok) throw new Error(conv.reason);
    const i = conv.inputs;
    return compute().run('evaluate', { room: i.room, sources: i.sources, constraints: i.constraints, setup: i.setup, ppo: finePpo, chart: true }, { onProgress });
  }, true);
  const [records, setRecords] = useState<RoomRecords | null>(null);
  const [tick, setTick] = useState(0);
  const [latest, setLatest] = useState<AdviceData['latest']>(null);
  const [plan, setPlan] = useState<ActionPlan>({ id: planId(room.id), roomId: room.id, updatedAt: '', items: [] });

  useEffect(() => {
    let alive = true;
    void roomRecords(db, room.id).then((r) => alive && setRecords(r), () => alive && setRecords({ measurements: [], optimizations: [] }));
    void getPlan(db, room.id).then((p) => alive && setPlan(p), () => undefined);
    return () => { alive = false; };
  }, [db, room.id, tick]);

  const last = records?.measurements.find((m) => m.configId === c.id && m.kind === 'frequency-response') ?? null;
  useEffect(() => {
    let alive = true;
    if (!last) { setLatest(null); return; }
    void measurementData(db, last.id).then((d) => alive && setLatest(d && d.f.length ? { m: last, data: d } : null), () => alive && setLatest(null));
    return () => { alive = false; };
  }, [db, last]);

  const ev = state.status === 'ready' ? state.value.ev : null;
  const grid = ev && latest ? measuredOnGrid(ev.response, measurementAt({ name: latest.m.name, importedAt: '', f: latest.data.f, db: latest.data.db }, ev.response.f)) : null;
  const measured = grid && latest ? { name: latest.m.name, response: grid } : null;
  const fineEv = ownFine ? (fineJob.status === 'ready' ? fineJob.value : null) : ev;
  const fineGrid = fineEv && latest ? measuredOnGrid(fineEv.response, measurementAt({ name: latest.m.name, importedAt: '', f: latest.data.f, db: latest.data.db }, fineEv.response.f)) : null;
  const fine = fineEv ? { ev: fineEv, measured: fineGrid && latest ? { name: latest.m.name, response: fineGrid } : null } : null;
  const ready = !conv.ok || state.status === 'ready' || state.status === 'error' || state.status === 'unavailable';
  const recs = records && ready ? buildAdvice({
    config: c, goals: room.goals, measurements: records.measurements, measured, warnings: conv.ok ? conv.warnings : [],
    analysis: state.status === 'ready' ? { ev: state.value.ev, overview: state.value.overview, reverb: state.value.reverb } : null,
  }) : null;

  return {
    h, edit, label: edit.role === 'experimental' ? 'Эксперимент' : 'Текущая', state, records, reloadRecords: () => setTick((t) => t + 1), latest, measured, fine, fineJob, recs, plan,
    savePlan: async (fn) => {
      const fresh = await getPlan(db, room.id);
      const next = fn(fresh);
      await putPlan(db, next);
      setPlan(next);
    },
  };
}
