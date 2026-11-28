// Типы расчётного ядра. Все величины в СИ: метры, секунды, герцы, градусы Цельсия.
// Система координат комнаты: x — глубина от передней стены (у которой колонки) к задней,
// y — от левой стены к правой, z — вверх от пола. Начало — передний левый нижний угол.

export type SurfaceId = 'floor' | 'ceiling' | 'front' | 'back' | 'left' | 'right';
export const SURFACES: SurfaceId[] = ['floor', 'ceiling', 'front', 'back', 'left', 'right'];

export type Furnishing = 'empty' | 'typical' | 'heavy';

/** Герметичность комнаты: влияет на нулевую моду (отклик ниже первой моды). */
export type Leakage = 'sealed' | 'typical' | 'door' | 'open';

export type ZoneKind = 'door' | 'window' | 'furniture' | 'other';

/** Прямоугольная зона на плане, где нельзя ставить источники (и, если !canSit, сидеть). */
export interface Zone {
  id: string;
  kind: ZoneKind;
  x0: number;
  x1: number;
  y0: number;
  y1: number;
  canSit: boolean;
  /** Подпись (например, «Диван») и признак, что зона взята из скана. */
  name?: string;
  fromScan?: boolean;
  /** Тип мебели из каталога (src/core/furniture.ts); нет — «Другое». Только для kind = 'furniture'. */
  furniture?: FurnitureType;
  /** Высота предмета, м (развёртка стены, площадь фасада стеллажа). */
  height?: number;
}

export type FurnitureType =
  | 'sofa' | 'sofa-open' | 'armchair' | 'bed' | 'bookshelf'
  | 'wardrobe' | 'shelf' | 'table' | 'chair' | 'chest' | 'other';

/**
 * Ковёр или шторы на поверхности, в координатах участков (patches.ts): на стене u — вдоль стены
 * (для передней/задней — от левой стены, для левой/правой — от передней), v — высота над полом;
 * на полу u = x (от передней стены), v = y (от левой).
 */
export interface Covering {
  id: string;
  kind: 'carpet' | 'curtain';
  /** Ковёр: тонкий / толстый на подложке; шторы: лёгкие / плотные в складку. */
  grade: 'thin' | 'thick' | 'light' | 'heavy';
  surface: 'floor' | WallId;
  u0: number;
  u1: number;
  v0: number;
  v1: number;
}

export type WallId = 'front' | 'back' | 'left' | 'right';

/** Проём в стене наружу или в большой объём (поглощает звук полностью). */
export interface Opening {
  id: string;
  wall: WallId;
  /** Найден в скане (020): при поправке границ пересоздаётся, добавленное вручную остаётся. */
  fromScan?: boolean;
  /** Участок вдоль стены, м: для передней/задней — от левой стены, для левой/правой — от передней. */
  a0: number;
  a1: number;
  height: number;
}

/** Окно или закрытая дверь: участок стены, который поглощает бас как мембрана (стекло, дверное полотно). */
export interface WallFeature {
  id: string;
  kind: 'window' | 'door';
  wall: WallId;
  fromScan?: boolean;
  a0: number;
  a1: number;
  /** Низ и верх над полом, м. */
  bottom: number;
  top: number;
}

/** Смежное помещение (например, коридор), примыкающее к стене комнаты, с аркой между ними. */
export interface Extension {
  id: string;
  name: string;
  wall: WallId;
  fromScan?: boolean;
  a0: number;
  a1: number;
  depth: number;
  height: number;
  arch: { a0: number; a1: number; height: number };
  /** Концы вдоль стены (в сторону меньшей / большей координаты) и дальняя сторона открыты. */
  openStart: boolean;
  openEnd: boolean;
  openFar: boolean;
}

export type AcousticModel = 'auto' | 'modal' | 'wave';

/** Элемент обработки: угловая басовая ловушка, панель на стене, облако под потолком. */
export interface Treatment {
  id: string;
  kind: 'corner' | 'panel' | 'cloud';
  /** Толщина поглотителя и воздушный зазор за ним, м. */
  thickness: number;
  gap?: number;
  /** Ширина и высота (для облака — размеры в плане), м. */
  width: number;
  height: number;
  corner?: 'front-left' | 'front-right' | 'back-left' | 'back-right';
  wall?: WallId;
  /** Центр панели вдоль стены и по высоте, м. */
  at?: number;
  z?: number;
  /** Центр облака в плане, м. */
  x?: number;
  y?: number;
  enabled?: boolean;
}

export interface Calibration {
  /** Множитель затухания мод (подстройка по замеру). */
  dampingScale: number;
  /** Версия модели затухания, для которой подобран множитель (при смене модели подстройка сбрасывается). */
  model?: number;
  /** 022: по какому замеру подстроено (название) и герметичность до подстройки — её вернёт «Сбросить подстройку». */
  source?: string;
  leakageBefore?: Leakage;
}

/**
 * Текущая версия модели затухания: 2 — обстановка по замерам жилых комнат, окна и двери, участки по форме мод;
 * 3 — β по формуле Пари в обеих моделях (прямоугольной и волновой), обстановка — линейно, проёмы — проводимость
 * проёма, открытые стороны смежных помещений — β = 1, подстройка умножает β; 4 — открытая сторона смежного помещения — проводимость излучения проёма с массой воздуха
 * вместо β = 1 (041), остальное как в 3; 5 — в волновой модели утечка однородной составляющей по герметичности (042),
 * остальное как в 4.
 */
export const DAMPING_MODEL = 5;

export interface Room {
  depth: number;
  width: number;
  height: number;
  temperatureC: number;
  materials: Record<SurfaceId, string>;
  furnishing: Furnishing;
  source: 'manual' | 'scan';
  zones: Zone[];
  leakage: Leakage;
  calibration: Calibration | null;
  openings: Opening[];
  extensions: Extension[];
  model: AcousticModel;
  /** Окна и закрытые двери: на плане и в расчёте затухания. */
  features: WallFeature[];
  /** Скос потолка у стены wall: у стены высота low, на расстоянии run от неё — полная высота. */
  slope?: { wall: WallId; low: number; run: number } | null;
  /** План обработки и признак «учитывать в расчёте». */
  treatments?: Treatment[];
  treatmentsOn?: boolean;
  /** Ковры (пол, стены) и шторы. Поглощение учитывается только при furnitureList. */
  coverings?: Covering[];
  /** Обстановка на средних и высоких частотах — по списку мебели и покрытий (бас — по furnishing). */
  furnitureList?: boolean;
}

/** Коэффициенты поглощения по октавам 63, 125, 250, 500, 1000, 2000, 4000 Гц. */
export type OctaveValues = [number, number, number, number, number, number, number];

export interface Material {
  id: string;
  name: string;
  alpha: OctaveValues;
  extrapolated63: boolean;
  source: string;
}

export type ModeKind = 'axial' | 'tangential' | 'oblique';

export interface Mode {
  n: [number, number, number];
  f: number;
  kind: ModeKind;
  degenerate: boolean;
  clustered: boolean;
}

export interface ReverbResult {
  bands: number[];
  sabine: number[];
  eyring: number[];
  used: number[];
  formula: ('sabine' | 'eyring')[];
  meanAlpha: number[];
  /** Эквивалентная площадь поглощения по октавам, м² (включая мебель). */
  absorptionArea: number[];
  tMid: number;
  schroeder: number;
  volume: number;
  surfaceArea: number;
}

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export interface Complex {
  re: number;
  im: number;
}

export type SourceKind = 'speaker' | 'sub';

export type DelayMode = 'none' | 'adjustable';
export type PhaseMode = 'none' | 'polarity' | 'continuous' | 'full';

export interface SourceSpec {
  id: string;
  kind: SourceKind;
  fLow: number;
  fHigh: number;
  height: number;
  /** Только для сабвуферов: какие регулировки есть у устройства. */
  delayMode?: DelayMode;
  maxDelayMs?: number;
  phaseMode?: PhaseMode;
  levelAdjustable?: boolean;
  /** Сколько полос параметрического эквалайзера есть у канала сабвуфера (0 — нет) и есть ли all-pass. */
  peqBands?: number;
  allpass?: boolean;
  /**
   * Паспорт спада: у сабвуфера — для цели «Глубже низ» (044) и графика ниже полосы оценки, у колонок (одинаковый у
   * всех) — для графика в системе без сабвуфера (045). Другие расчёты его не читают.
   */
  passport?: Passport;
}

export type Enclosure = 'ported' | 'sealed';

/** Паспорт спада источника: частоты спада на −3 и −10 дБ (любая может быть не указана) и тип корпуса. */
export interface Passport {
  f3?: number;
  f10?: number;
  /** Нет — фазоинвертор. */
  box?: Enclosure;
}

/** Настройки сабвуфера: задержка, фаза, уровень. */
export interface SubSetting {
  delayMs: number;
  phaseDeg: number;
  gainDb: number;
  /** Свои фильтры канала сабвуфера: пиковые (PEQ) и фазовые (all-pass 2-го порядка). */
  peq?: { f: number; gainDb: number; q: number }[];
  allpass?: { f: number; q: number }[];
}

export interface Seats {
  count: number;
  spacing: number;
}

export interface CrossoverSpec {
  adjustable: boolean;
  min: number;
  max: number;
  /**
   * Необязательные пределы самой техники (026): ниже spkLimit колонки не играют, выше subLimit не играет сабвуфер.
   * Подбор частоты раздела не выходит за них. Диапазоны источников при этом могут быть любыми, в том числе условными.
   */
  spkLimit?: number;
  subLimit?: number;
}

export type SubZone = 'corners' | 'walls' | 'anywhere';

/**
 * Цель подбора мест для баса (порядок в списке — по пользе, см. OBJECTIVE_IDS):
 *  dips — меньше провалов (пики срежет эквалайзер, провалы — нет);
 *  wideLow — без широких провалов у нижней границы (сглаживание 1/3 октавы, две нижние октавы);
 *  flat — ровный бас (отклонение от цели вверх и вниз одинаково);
 *  complement — каналы дополняют друг друга: провалы и пики левой и правой колонок на разных частотах (060);
 *  match — каналы одинаковые: АЧХ левой и правой колонок совпадают (060);
 *  deep — глубже низ: недобор ниже паспортной границы сабвуфера до частоты цели и провалы выше (044);
 *  modes — без провалов на выбранных модах.
 * Цель «меньше провалов внизу» (lowDips) убрана в 060: в сохранённых проектах читается как wideLow.
 */
export type ObjectiveId = 'dips' | 'wideLow' | 'flat' | 'complement' | 'match' | 'deep' | 'modes';
/** Какие моды важнее: первые осевые, осевые до 150 Гц, шесть самых низких, выбранные вручную. */
export type ModePreset = 'first' | 'axial' | 'lowest' | 'custom';

export interface BassObjective {
  id: ObjectiveId;
  modePreset?: ModePreset;
  /** Номера мод для выбора вручную. */
  modes?: [number, number, number][];
  /** «Глубже низ»: до какой частоты продлевать бас, Гц (нет — по паспорту сабвуферов) и допустимый спад, дБ (нет — 6). */
  deepHz?: number;
  deepDrop?: DeepDrop;
}

export type DeepDrop = 3 | 6 | 10;

/**
 * Низ по цели «Глубже низ»: частота цели и допустимый спад, уровень на частоте цели относительно обычного уровня баса
 * и самая низкая частота ниже частоты среза сабвуфера, до которой уровень не ниже допустимого спада (null — уже ниже).
 */
export interface LowReach {
  fT: number;
  drop: number;
  atT: number;
  reach: number | null;
}

/**
 * Кривая графика АЧХ «Расстановки» (045): `response`, продолженная вниз ниже полосы оценки — до частоты, где спад
 * источника по модели достигает −20 дБ, не ниже 20 Гц; при цели «Глубже низ» — отклик и цель этой цели. Читают только
 * графики; ниже `scoredFrom` кривая не входит в оценку.
 */
export interface ChartCurve {
  f: number[];
  db: number[];
  target: number[];
  scoredFrom: number;
}

export interface Constraints {
  speakerMinFront: number;
  speakerMinSide: number;
  listenerMinX: number;
  listenerMaxX: number;
  earHeight: number;
  subZone: SubZone;
  subWallGap: number;
  seats: Seats;
  crossover: CrossoverSpec;
  /** Добавить к вариантам схему DBA (нужно ≥ 2 сабвуферов). */
  dba?: boolean;
  /** Цель подбора мест (авто и ручной режимы, карты). Нет — ровный бас. */
  objective?: BassObjective;
  /** Подъём низа целевой кривой, дБ (043): подбор, карты, настройка сабвуфера, эквалайзер. Нет — ровная цель. */
  houseCurve?: HouseRise;
  /**
   * Автоподбор не только по оси комнаты (060): система «колонки + слушатель» целиком сдвигается вбок, слушатель
   * остаётся на равном расстоянии от колонок. При цели complement поиск такой всегда.
   */
  asymmetric?: boolean;
  /** Автоподбор при заданном месте слушателя (060): ось системы проходит через него, зона слушателя не читается. */
  listenerFixed?: { x: number; y: number } | null;
  /** Автоподбор: расстояния от слушателя до колонок и сабвуферов различаются не больше чем на EQUAL_DIST_TOL (060). */
  equalDistance?: boolean;
}

export type HouseRise = 3 | 6 | 9;

export interface Measurement {
  name: string;
  importedAt: string;
  f: number[];
  db: number[];
  /** Сколько точек усреднено (замер свипом в приложении); у импорта из REW — одна. */
  points?: number;
  /** Сеанс записи в приложении: повторное сохранение того же сеанса уточняет замер, а не создаёт новый. */
  session?: string;
}

/** Вариант расстановки: положения, основное место слушателя, настройки сабвуферов. */
export interface Setup {
  id: string;
  name: string;
  listener: Vec3;
  positions: Record<string, Vec3>;
  subSettings: Record<string, SubSetting>;
  crossoverHz: number | null;
  measurement: Measurement | null;
  /** Прошлые замеры этой расстановки (свежие первыми) — для сравнения «до и после». */
  history?: Measurement[];
  /**
   * Места выбраны (022): подбором, вручную или кнопкой «Колонки стоят так». Пока не выбраны, это исходные
   * места по умолчанию — они пересчитываются под комнату, а расчёты, зависящие от мест, закрыты.
   */
  placed?: boolean;
}

export interface Penalty {
  name: string;
  value: number;
}

export interface Placement {
  listener: Vec3;
  /** Все места прослушивания (при одном месте — только основное). */
  seats: Vec3[];
  sources: { id: string; pos: Vec3 }[];
  score: number;
  /** Оценка по выбранной цели подбора (со штрафами); при цели «ровный бас» равна score. */
  objScore?: number;
  scoreCenter: number;
  scoreSeats: number;
  penalties: Penalty[];
  angleDeg: number | null;
  response: { f: number[]; db: number[]; target: number[] };
  /** Кривая графика с продолжением ниже полосы оценки (045); у результатов до 045 нет — график по `response`. */
  chart?: ChartCurve;
  /** Настройки сабвуферов варианта (например, для схемы DBA) и схема. */
  subSettings?: Record<string, SubSetting>;
  scheme?: 'dba';
  /** Устойчивость: на сколько дБ в среднем ухудшается оценка при сдвиге источников и слушателя на 10 см. */
  robust?: number;
  notes?: string[];
  /** Низ по цели «Глубже низ» (только у этой цели). */
  low?: LowReach;
}

export interface PlacementResult {
  best: Placement[];
  baseline: Placement;
  fLo: number;
  fHi: number;
  schroeder: number;
  evaluated: number;
  elapsedMs: number;
  notes: string[];
  /** Подъём низа цели, по которой посчитан результат (043); нет — ровная (и у результатов до 043). */
  houseCurve?: HouseRise;
}

export class PlacementError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PlacementError';
  }
}
