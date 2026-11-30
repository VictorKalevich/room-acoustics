/** Отбор одного максимума на колонку логарифмической оси сохраняет узкие
 * пики. Сглаживаем только ординату графика, в линейных единицах PSD. */
export function noisePlot(density: Float64Array, step: number, upper: number, octaveDivisor: number) {
  const f: number[] = [], db: number[] = [];
  const first = Math.ceil(20 / step);
  const last = Math.min(density.length - 1, Math.floor(upper / step));
  const scale = 480 / Math.log(upper / 20);
  const ratio = octaveDivisor ? 2 ** (0.5 / octaveDivisor) : 1;
  let peak = first;
  for (let k = first; k <= last;) {
    const column = Math.floor(scale * Math.log(k * step / 20));
    let best = k++;
    while (k <= last && Math.floor(scale * Math.log(k * step / 20)) === column) {
      if (density[k] > density[best]) best = k;
      k++;
    }
    if (density[best] > density[peak]) peak = best;
    let value = density[best];
    if (octaveDivisor) {
      const lo = Math.ceil(best / ratio), hi = Math.min(density.length - 1, Math.floor(best * ratio));
      let sum = 0;
      for (let j = lo; j <= hi; j++) sum += density[j];
      value = sum / (hi - lo + 1);
    }
    f.push(best * step);
    db.push(10 * Math.log10(Math.max(1e-30, value)));
  }
  return { f, db, peakHz: density[peak] > 0 ? peak * step : null };
}

/** Знаков после запятой у частоты на сетке бинов: не точнее шага (1,465 Гц при 48 кГц — целые герцы). */
export const binDigits = (binHz: number) => Math.max(0, -Math.floor(Math.log10(binHz)));

/** Полоса [b0, b1) с наибольшей средней PSD (мощность / ширина) — той величиной, которой она подписана (058). */
export function strongestBand(power: ArrayLike<number>, edges: readonly number[], b0: number, b1: number) {
  let pick: number | null = null, best = 0;
  for (let b = b0; b < b1; b++) {
    const psd = power[b] / (edges[b + 1] - edges[b]);
    if (psd > best) { best = psd; pick = b; }
  }
  return pick;
}

/** Интервал подэкрана истории, с. Своё начало — не позже последней секунды записи: в интервале есть хотя бы она (058). */
export function timelineSpan(span: string, from: number, to: number, total: number, levelCount: number, busy: boolean) {
  let start: number, end: number;
  if (span === 'custom') { start = Math.min(from, to, Math.max(0, levelCount - 1)); end = Math.max(start + 1, from, to); }
  else if (span === 'all' || (span === 'auto' && !busy)) { start = 0; end = Math.max(total, 1); }
  else { end = Math.max(total, 1); start = Math.max(0, end - (span === 'auto' ? 60 : Number(span))); }
  return { start, end, n0: Math.floor(start), n1: Math.min(levelCount, Math.ceil(end)) };
}
