// Звук инструментов v2 (V2-036, V2-037, R32): собственный модуль, звуковая часть legacy не подключается. Запуск —
// только по нажатию; одновременно работает одна запись или одно воспроизведение; при уходе со страницы или
// скрытии вкладки звук останавливается и сам не возобновляется.
import { useEffect, useRef } from 'preact/hooks';

const BLOCK = 4096;
const WORKLET = `
class V2Capture extends AudioWorkletProcessor {
  constructor() {
    super();
    this.buffer = new Float32Array(${BLOCK});
    this.offset = 0;
    this.sequence = 0;
    this.on = true;
    this.port.onmessage = ({ data }) => { if (data === 'stop') this.on = false; };
  }
  process(inputs) {
    if (!this.on) return false;
    const ch = inputs[0] && inputs[0][0];
    if (!ch) return true;
    let pos = 0;
    while (pos < ch.length) {
      const count = Math.min(ch.length - pos, this.buffer.length - this.offset);
      this.buffer.set(ch.subarray(pos, pos + count), this.offset);
      this.offset += count;
      pos += count;
      if (this.offset === this.buffer.length) {
        this.port.postMessage({ pcm: this.buffer.slice(), sequence: this.sequence++ });
        this.offset = 0;
      }
    }
    return true;
  }
}
registerProcessor('v2-capture', V2Capture);
`;

type Ctor = typeof AudioContext;
type SinkContext = AudioContext & { setSinkId?: (id: string) => Promise<void> };
let ctx: AudioContext | null = null;
/** Выбранные устройства (V2-049) на время сеанса; null — устройство системы по умолчанию. */
let inputId: string | null = null;
let outputId: string | null = null;
let worklet: Promise<void> | null = null;
let active: (() => void) | null = null;
/** Открывается вход: о смене устройств в это время WebKit может сообщить сам (как legacy 058) — такие смены не считаются. */
let opening = 0;
let changes = 0;
let watching = false;

/** Сколько раз менялся список аудиоустройств вне открытия входа: серия дублей сверяет его между дублями (как legacy 057). */
export function deviceChanges(): number {
  const media = globalThis.navigator?.mediaDevices;
  if (!watching && media?.addEventListener) {
    watching = true;
    media.addEventListener('devicechange', () => { if (!opening) changes++; });
  }
  return changes;
}

/** Почему вход перестал давать звук (как legacy): дорожка, приостановленный звук, смена устройств, нет данных. */
export type InputLoss = 'track' | 'context' | 'device' | 'noData';

export const INPUT_LOSS: Record<InputLoss, string> = {
  track: 'Сигнал микрофона прерван (звонок, другое приложение или отключённый вход). Проверьте вход и начните снова.',
  context: 'Браузер приостановил звук. Начните снова.',
  device: 'Список аудиоустройств изменился. Проверьте вход и начните снова.',
  noData: 'Микрофон открылся, но браузер не передал звук. Проверьте вход и начните снова.',
};

/** Дубль серии не принят: тексты legacy. */
export const TAKE_LOST = 'Во время записи микрофон перестал передавать звук (звонок, другое приложение или отключённый вход): этот дубль не принят, прежние сохранены.';
export const TAKE_DEVICE = 'Во время записи изменился список аудиоустройств: этот дубль не принят, прежние сохранены.';

/** Нет данных от входа после открытия, мс: у legacy — 2 с до запасного способа записи и ещё 4 с. */
const NO_DATA_MS = 6000;

export function audioSupport(): { input: boolean; output: boolean } {
  const C = (globalThis as { AudioContext?: Ctor; webkitAudioContext?: Ctor }).AudioContext ?? (globalThis as { webkitAudioContext?: Ctor }).webkitAudioContext;
  return { output: !!C, input: !!C && !!globalThis.navigator?.mediaDevices?.getUserMedia && typeof AudioWorkletNode !== 'undefined' };
}

function context(): AudioContext {
  if (!ctx || ctx.state === 'closed') {
    const C = (globalThis as { AudioContext?: Ctor }).AudioContext ?? (globalThis as unknown as { webkitAudioContext: Ctor }).webkitAudioContext;
    ctx = new C({ latencyHint: 'interactive' });
    worklet = null;
  }
  return ctx;
}

export interface AudioDevice { id: string; label: string }
export interface AudioDevices { inputs: AudioDevice[]; outputs: AudioDevice[]; canChooseOutput: boolean }

/** Устройства ввода и вывода. Названия браузер показывает после разрешения микрофона. */
export async function listDevices(): Promise<AudioDevices> {
  const all = (await globalThis.navigator?.mediaDevices?.enumerateDevices?.()) ?? [];
  const pick = (kind: MediaDeviceKind, what: string) => all.filter((d) => d.kind === kind && d.deviceId && d.deviceId !== 'default' && d.deviceId !== 'communications')
    .map((d, i) => ({ id: d.deviceId, label: d.label || `${what} ${i + 1}` }));
  const C = (globalThis as { AudioContext?: Ctor }).AudioContext;
  return { inputs: pick('audioinput', 'Микрофон'), outputs: pick('audiooutput', 'Выход'), canChooseOutput: !!C && typeof (C.prototype as SinkContext).setSinkId === 'function' };
}

export const chosenDevices = () => ({ input: inputId, output: outputId });

/** Выбрать устройства записи и воспроизведения; выход меняется, только если браузер это умеет. */
export async function chooseDevices(input: string | null, output: string | null): Promise<void> {
  inputId = input;
  outputId = output;
  if (ctx && ctx.state !== 'closed') await applyOutput(ctx);
}

async function applyOutput(c: AudioContext): Promise<void> {
  const s = c as SinkContext;
  if (typeof s.setSinkId === 'function') await s.setSinkId(outputId ?? '');
}

/** Частота дискретизации, с которой будут играться и записываться сигналы. */
export const outputRate = () => context().sampleRate;

/** Остановить то, что сейчас звучит или пишет. */
export function stopAudio(): void {
  const stop = active;
  active = null;
  stop?.();
}

function claim(stop: () => void) {
  stopAudio();
  active = stop;
  return () => { if (active === stop) active = null; };
}

export interface Playback { stop: () => void; ended: Promise<void> }

/** Воспроизвести каналы [левый, правый]; loop — по кругу до «Стоп». */
export async function play(channels: readonly Float32Array[], fs: number, loop: boolean): Promise<Playback> {
  const c = context();
  await applyOutput(c);
  await c.resume();
  const buf = c.createBuffer(channels.length, channels[0].length, fs);
  channels.forEach((ch, i) => buf.copyToChannel(ch as Float32Array<ArrayBuffer>, i));
  const src = c.createBufferSource();
  src.buffer = buf;
  src.loop = loop;
  src.connect(c.destination);
  let done!: () => void;
  const ended = new Promise<void>((r) => { done = r; });
  let release = () => undefined as void;
  const stop = () => { try { src.stop(); } catch { /* уже остановлен */ } src.disconnect(); release(); done(); };
  src.onended = () => { src.disconnect(); release(); done(); };
  release = claim(stop);
  src.start();
  return { stop, ended };
}

export interface Capture {
  sampleRate: number;
  device: string;
  /** Идентификатор входа у браузера; пусто — неизвестен. */
  deviceId: string;
  /** Обработка речи (эхо, шумоподавление, автоусиление), которую браузер не дал выключить. */
  processing: string[];
  stop: () => void;
}

const SPEECH: [keyof MediaTrackSettings, string][] = [['echoCancellation', 'эхоподавление'], ['noiseSuppression', 'шумоподавление'], ['autoGainControl', 'автоусиление']];

/**
 * Открыть микрофон без обработки речи; блоки по 4096 отсчётов с номером (пропуски видны по номеру). Как в legacy: блоки,
 * пришедшие при заглушённой дорожке или приостановленном звуке, не передаются; `onInterrupt` сообщает, что вход перестал
 * давать звук (дорожка заглушена после первых данных или завершилась, звук приостановлен, сменился список устройств,
 * нет данных после открытия). Вход после этого сам не закрывается.
 */
export async function openCapture(onBlock: (pcm: Float32Array, sequence: number) => void, onInterrupt?: (reason: InputLoss) => void): Promise<Capture> {
  if (!audioSupport().input) throw new Error('Браузер не даёт доступ к микрофону. Откройте приложение по HTTPS в Safari или Chrome.');
  const c = context();
  deviceChanges();
  opening++;
  let stream: MediaStream;
  try {
    // один канал, как legacy: иначе у многоканального входа Web Audio сводит каналы в среднее
    stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 1, ...(inputId ? { deviceId: { exact: inputId } } : {}) } });
    try {
      await applyOutput(c);
      await c.resume();
      if (!worklet) {
        const url = URL.createObjectURL(new Blob([WORKLET], { type: 'application/javascript' }));
        worklet = c.audioWorklet.addModule(url).finally(() => URL.revokeObjectURL(url));
        worklet.catch(() => { worklet = null; });
      }
      await worklet;
    } catch (e) {
      stream.getTracks().forEach((t) => t.stop());
      throw e;
    }
  } finally {
    opening--;
  }
  const source = c.createMediaStreamSource(stream);
  const node = new AudioWorkletNode(c, 'v2-capture', { numberOfInputs: 1, numberOfOutputs: 0, channelCount: 1, channelCountMode: 'explicit' });
  const track = stream.getAudioTracks()[0];
  const settings = track?.getSettings?.() ?? {};
  const listeners = new AbortController();
  let received = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  node.port.onmessage = ({ data }: MessageEvent<{ pcm: Float32Array; sequence: number }>) => {
    if (track?.muted || c.state !== 'running') return;
    if (!received) { received = true; clearTimeout(timer); }
    onBlock(data.pcm, data.sequence);
  };
  source.connect(node);
  let release = () => undefined as void;
  let closed = false;
  const stop = () => {
    if (closed) return;
    closed = true;
    listeners.abort();
    clearTimeout(timer);
    node.port.postMessage('stop');
    node.port.onmessage = null;
    source.disconnect();
    stream.getTracks().forEach((t) => t.stop());
    release();
  };
  if (onInterrupt) {
    const lost = (reason: InputLoss) => { if (!closed) onInterrupt(reason); };
    const on = { signal: listeners.signal };
    track?.addEventListener('mute', () => { if (received) lost('track'); }, on);
    track?.addEventListener('ended', () => lost('track'), on);
    navigator.mediaDevices.addEventListener?.('devicechange', () => lost('device'), on);
    c.addEventListener('statechange', () => { if (received && c.state !== 'running') lost('context'); }, on);
    timer = setTimeout(() => { if (!received) lost('noData'); }, NO_DATA_MS);
  }
  release = claim(stop);
  return {
    sampleRate: c.sampleRate, device: track?.label || 'Микрофон', deviceId: settings.deviceId ?? '',
    processing: SPEECH.filter(([k]) => settings[k] === true).map(([, v]) => v), stop,
  };
}

/** Запись — цифровая тишина: у живого микрофона всегда есть шум (как legacy 058). Запись короче `min` не судится. */
export const silentRecord = (x: Float32Array, min: number) => x.length >= min && !x.some((v) => v !== 0);

/** Воспроизвести сигнал и одновременно записать микрофон; запись идёт ещё `tail` секунд после конца сигнала. */
export async function playAndRecord(channels: readonly Float32Array[], tail: number, signal: AbortSignal): Promise<{ rec: Float32Array; fs: number; device: string; deviceId: string; processing: string[] }> {
  const local = new AbortController();
  const abort = () => local.abort();
  signal.addEventListener('abort', abort, { once: true });
  const blocks: Float32Array[] = [];
  // вход перестал давать звук — дубль не принимается (как legacy 058, 063)
  let lost: InputLoss | null = null;
  const cap = await openCapture((pcm) => blocks.push(pcm), (reason) => { lost = reason; local.abort(); });
  // остановка (кнопкой, уходом со страницы или новым звуком) прерывает и воспроизведение, и запись
  active = abort;
  const stopped = () => new DOMException('Остановлено', 'AbortError');
  try {
    if (local.signal.aborted) throw stopped();
    const c = context(), fs = cap.sampleRate;
    const buf = c.createBuffer(channels.length, channels[0].length, fs);
    channels.forEach((ch, i) => buf.copyToChannel(ch as Float32Array<ArrayBuffer>, i));
    const src = c.createBufferSource();
    src.buffer = buf;
    src.connect(c.destination);
    const ended = new Promise<void>((resolve, reject) => {
      src.onended = () => resolve();
      local.signal.addEventListener('abort', () => { try { src.stop(); } catch { /* уже остановлен */ } reject(stopped()); }, { once: true });
    });
    src.start(c.currentTime + 0.3);
    try { await ended; } finally { src.disconnect(); }
    await new Promise<void>((resolve, reject) => {
      const t = setTimeout(resolve, tail * 1000);
      local.signal.addEventListener('abort', () => { clearTimeout(t); reject(stopped()); }, { once: true });
    });
    const rec = new Float32Array(blocks.length * BLOCK);
    blocks.forEach((b, i) => rec.set(b, i * BLOCK));
    if (silentRecord(rec, fs)) throw new Error(TAKE_LOST);
    return { rec, fs, device: cap.device, deviceId: cap.deviceId, processing: cap.processing };
  } catch (e) {
    if (lost) throw new Error(lost === 'device' ? TAKE_DEVICE : TAKE_LOST, { cause: e });
    throw e;
  } finally {
    signal.removeEventListener('abort', abort);
    if (active === abort) active = null;
    cap.stop();
  }
}

/** Остановить звук при уходе с экрана, скрытии вкладки и закрытии страницы. */
export function useStopOnLeave(stop: () => void): void {
  const ref = useRef(stop);
  useEffect(() => { ref.current = stop; });
  useEffect(() => {
    const onHide = () => { if (document.visibilityState === 'hidden') ref.current(); };
    const onPageHide = () => ref.current();
    document.addEventListener('visibilitychange', onHide);
    window.addEventListener('pagehide', onPageHide);
    return () => {
      document.removeEventListener('visibilitychange', onHide);
      window.removeEventListener('pagehide', onPageHide);
      ref.current();
    };
  }, []);
}
