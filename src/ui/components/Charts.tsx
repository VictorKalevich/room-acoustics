import type { ChartCurve, Mode, ModeKind } from '../../core/types';
import { fmt } from '../format';
import { S } from '../strings';
import { modeWhere } from '../../core/modes';

const TICKS = [20, 30, 40, 50, 60, 80, 100, 150, 200, 300, 400, 500];
/** Для широкой полосы (голос): реже и до 20 кГц, подписи «1к», «10к». */
const WIDE_TICKS = [50, 100, 200, 500, 1000, 2000, 5000, 10000, 20000];
const hz = (f: number) => (f >= 1000 ? `${f / 1000}к` : String(f));
/** Доли высоты линии моды по типу — те же, что на ModeChart. */
const MARK_HEIGHT: Record<ModeKind, number> = { axial: 1, tangential: 0.62, oblique: 0.36 };

function logScale(f0: number, f1: number, x0: number, x1: number) {
  const a = Math.log(f0);
  const b = Math.log(f1);
  return (f: number) => x0 + ((Math.log(f) - a) / (b - a)) * (x1 - x0);
}

interface Line {
  f: number[];
  db: number[];
  cls: string;
  dash?: boolean;
}

/**
 * Окно шкалы по умолчанию (без yRange): −18…+15 дБ от среднего оцениваемой части, округлённого до 5 дБ. Продолжение ниже
 * полосы оценки (045) опускает низ окна настолько, чтобы поместиться, но не ниже −30 дБ от центра.
 */
export function chartWindow(lines: { f: number[]; db: number[] }[], from: number | null): { ref: number; yMin: number; yMax: number } {
  const all = lines.flatMap((ln) => (from != null ? ln.db.filter((_, i) => ln.f[i] >= from) : ln.db)).filter((v) => Number.isFinite(v));
  const mean = all.reduce((a, v) => a + v, 0) / Math.max(1, all.length);
  const ref = Math.round(mean / 5) * 5;
  const tail = from == null ? [] : lines.flatMap((ln) => ln.db.filter((v, i) => ln.f[i] < from && Number.isFinite(v)));
  const low = tail.reduce((a, v) => Math.min(a, v), Infinity);
  return { ref, yMin: Math.max(ref - 30, Math.min(ref - 18, Math.floor(low - 1))), yMax: ref + 15 };
}

/** Кривая графика «Расстановки» (045): с продолжением ниже полосы оценки, если оно посчитано; иначе — `response` от fLo. */
export function chartCurve(e: { response: { f: number[]; db: number[]; target: number[] }; chart?: ChartCurve }, fLo: number): ChartCurve {
  return e.chart ?? { ...e.response, scoredFrom: fLo };
}

/**
 * АЧХ в точке прослушивания: комната, цель (без комнаты), базовая для сравнения.
 * yRange — своя шкала с нулём на 0 дБ (например, голос относительно прямого звука), иначе — по среднему, 33 дБ.
 * scoredFrom — граница оценки (045): ниже неё полоса затенена, шкала центрируется только по оцениваемой части.
 */
/** Расчётная мода поверх графика (057): вертикальная линия от оси, высота и цвет — по типу, как на ModeChart. */
export interface ChartMark { f: number; kind: ModeKind; title: string; selected?: boolean }

export function ResponseChart({ lines, referenceLines, fLo, fHi, yRange, yTicks: yt, scoredFrom, label = 'График АЧХ', marks }: { lines: Line[]; referenceLines?: Line[]; fLo: number; fHi: number; yRange?: [number, number]; yTicks?: number[]; scoredFrom?: number; label?: string; marks?: ChartMark[] }) {
  const W = 340, H = 210, l = 34, r = 10, t = 12, b = 26;
  const x = logScale(fLo, fHi, l, W - r);
  const from = scoredFrom != null && scoredFrom > fLo ? Math.min(scoredFrom, fHi) : null;
  // центрируем по цели
  const win = yRange ? { ref: 0, yMin: yRange[0], yMax: yRange[1] } : chartWindow(referenceLines ?? lines, from);
  const { ref, yMin, yMax } = win;
  const y = (v: number) => t + ((yMax - Math.max(yMin, Math.min(yMax, Number.isFinite(v) ? v : yMin))) / (yMax - yMin)) * (H - t - b);
  const ticks = (fHi / fLo > 40 ? WIDE_TICKS : TICKS).filter((f) => f >= fLo && f <= fHi);
  const yTicks = yt ?? (yMin <= ref - 20 ? [-20, -10, 0, 10] : [-10, 0, 10]);
  return (
    <svg class="chart" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={label}>
      {from != null && <rect class="chart__unscored" x={l} y={t} width={x(from) - l} height={H - t - b} />}
      {ticks.map((f, ki) => (
        <g key={ki} class="chart__grid">
          <line x1={x(f)} x2={x(f)} y1={t} y2={H - b} />
          {/* у правого края подпись частоты наезжала бы на «Гц» */}
          {x(f) < W - r - 26 && <text x={x(f)} y={H - 8} text-anchor="middle">{hz(f)}</text>}
        </g>
      ))}
      {yTicks.map((v, ki) => (
        <g key={ki} class="chart__grid">
          <line x1={l} x2={W - r} y1={y(ref + v)} y2={y(ref + v)} />
          <text x={l - 5} y={y(ref + v) + 4} text-anchor="end">{v > 0 ? `+${v}` : v === 0 ? '0' : `−${-v}`}</text>
        </g>
      ))}
      <text x={W - r} y={H - 8} class="chart__unit" text-anchor="end">Гц</text>
      {marks?.filter(m => m.f >= fLo && m.f <= fHi).map((m, ki) => (
        <line key={'m' + ki} class={`chart__mode chart__mode--${m.kind} is-overlay${m.selected ? ' is-selected' : ''}`}
          x1={x(m.f)} x2={x(m.f)} y1={H - b} y2={H - b - (H - t - b) * MARK_HEIGHT[m.kind]}>
          <title>{m.title}</title>
        </line>
      ))}
      {lines.map((ln, ki) => (
        <polyline key={ki}
          class={`chart__line ${ln.cls}`}
          stroke-dasharray={ln.dash ? '5 4' : undefined}
          points={ln.f.map((f, i) => `${x(f).toFixed(1)},${y(ln.db[i]).toFixed(1)}`).join(' ')}
        />
      ))}
    </svg>
  );
}

/** Распределение мод: линия на частоте моды, высота — по типу. */
export function ModeChart({ modes, fMax, schroeder }: { modes: Mode[]; fMax: number; schroeder: number }) {
  const W = 340, H = 150, l = 10, r = 10, t = 10, b = 26;
  const x = logScale(15, fMax, l, W - r);
  const base = H - b;
  const hOf = { axial: (base - t) * MARK_HEIGHT.axial, tangential: (base - t) * MARK_HEIGHT.tangential, oblique: (base - t) * MARK_HEIGHT.oblique };
  const ticks = TICKS.filter((f) => f >= 20 && f <= fMax);
  return (
    <svg class="chart" viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Распределение мод по частоте">
      {ticks.map((f, ki) => (
        <g key={ki} class="chart__grid">
          <line x1={x(f)} x2={x(f)} y1={t} y2={base} />
          <text x={x(f)} y={H - 8} text-anchor="middle">{f}</text>
        </g>
      ))}
      <line x1={l} x2={W - r} y1={base} y2={base} class="chart__axis" />
      {schroeder < fMax && (
        <g class="chart__schroeder">
          <line x1={x(schroeder)} x2={x(schroeder)} y1={t} y2={base} />
          <text x={x(schroeder) - 4} y={t + 10} text-anchor="end">{`fШ ${fmt(schroeder, 0)}`}</text>
        </g>
      )}
      {modes.map((m, ki) => (
        <line key={ki}
          class={`chart__mode chart__mode--${m.kind}`}
          x1={x(m.f)}
          x2={x(m.f)}
          y1={base}
          y2={base - hOf[m.kind]}
        >
          <title>{`${fmt(m.f, 1)} Гц, ${S.modes.kinds[m.kind]}${m.kind === 'oblique' ? '' : `, ${modeWhere(m.n)}`}`}</title>
        </line>
      ))}
      {/* совпадающие сильные моды (осевые) отмечены точкой */}
      {modes
        .filter((m) => m.degenerate && m.kind === 'axial')
        .map((m, ki) => <circle key={ki} class="chart__degenerate" cx={x(m.f)} cy={base - hOf.axial - 4} r="3.5" />)}
    </svg>
  );
}
