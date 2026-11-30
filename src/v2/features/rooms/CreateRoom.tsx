// Создание комнаты (V2-018, D61). Первый шаг — способ, оба на одном уровне: по скану или вручную. По скану размеры,
// проёмы и мебель берутся из файла, поэтому размеры не запрашиваются. Начальная аудиосистема выбирается на любом
// уровне (D66): от неё зависит, что подбирает «Расстановка»; по умолчанию — стерео 2.1, как у нового проекта legacy (R14).
// Стена с колонками выбирается сразу, как в legacy 061 (R76): комната поворачивается, и эта стена становится передней.
// Созданная комната открывается на модели.
import { useEffect, useState } from 'preact/hooks';
import { Button, Card, Icon, Notice, NumberField, SegmentedControl, TextField, useToast } from '../../design-system';
import type { WallId } from '../../../core/types';
import { WALL_LABEL } from '../../application/editing';
import { DEFAULT_NEW_ROOM, STARTER_LAYOUTS, TURNS_TO_FRONT, newRoomIssues, type NewRoomInput, type StarterLayout } from '../../application/rooms';
import { scanDims } from '../../application/scan';
import { DIM_LIMITS } from '../../domain/validation';
import { useApp } from '../../shared/context';
import { LAYOUT_LABEL, meters, nextRoomName, num } from '../../shared/format';
import { href, navigate, roomHref, type NewRoomMode } from '../../shared/router';
import { Screen } from '../../shared/Screen';
import { ScanPicker, ScanReview, useScanImport } from '../scan/ScanImport';

const MODES: { value: NewRoomMode; title: string; text: string }[] = [
  { value: 'scan', title: 'По скану', text: 'Файл из приложения сканирования: OBJ, GLB, glTF, PLY или STL. Размеры, двери, окна и мебель берутся из скана.' },
  { value: 'manual', title: 'Вручную', text: 'Длина, ширина и высота прямоугольной комнаты. Проёмы, мебель и форму можно добавить позже в модели.' },
];

const SPEAKER_WALLS = (['front', 'left', 'right', 'back'] as const).map((w) => ({ value: w, label: `${WALL_LABEL[w][0].toUpperCase()}${WALL_LABEL[w].slice(1)}` }));

function wallHint(wall: WallId, mode: NewRoomMode): string {
  if (wall === 'front') {
    return mode === 'scan'
      ? 'Стеной с колонками считается передняя стена скана. Если колонки у другой стены, выберите её: комната повернётся вместе с проёмами и мебелью, и эта стена станет передней.'
      : 'Длина отсчитывается от стены с колонками. Если размеры введены от другой стены, выберите стену с колонками: комната повернётся, и она станет передней.';
  }
  const swap = TURNS_TO_FRONT[wall] % 2 ? ', длина и ширина поменяются местами' : '';
  return `Комната повернётся: ${WALL_LABEL[wall]} стена станет передней${swap}.${mode === 'scan' ? ' Проёмы и мебель повернутся вместе с ней.' : ''}`;
}

export function CreateRoom({ mode }: { mode?: NewRoomMode }) {
  const { rooms } = useApp();
  const toast = useToast();
  const scan = useScanImport();
  const [name, setName] = useState('');
  const [fallbackName, setFallbackName] = useState('Комната 1');
  const [depth, setDepth] = useState<number | null>(DEFAULT_NEW_ROOM.depth);
  const [width, setWidth] = useState<number | null>(DEFAULT_NEW_ROOM.width);
  const [height, setHeight] = useState<number | null>(DEFAULT_NEW_ROOM.height);
  const [layout, setLayout] = useState<StarterLayout>(DEFAULT_NEW_ROOM.layout);
  const [wall, setWall] = useState<WallId>('front');
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const [invalid, setInvalid] = useState<Record<string, boolean>>({});

  useEffect(() => { rooms.list().then((l) => setFallbackName(nextRoomName(l.rooms.map((r) => r.name))), () => undefined); }, [rooms]);

  const fromScan = mode === 'scan' ? scan.ready : null;
  const dims = mode === 'manual' ? { depth: depth ?? NaN, width: width ?? NaN, height: height ?? NaN } : fromScan ? scanDims(fromScan.choice) : null;
  const input: NewRoomInput | null = dims ? { name: name.trim() || fallbackName, ...dims, layout, speakersWall: wall } : null;
  const shown = dims && TURNS_TO_FRONT[wall] % 2 ? { ...dims, depth: dims.width, width: dims.depth } : dims;
  const issues = input ? newRoomIssues(input) : [];
  const blocked = !input || issues.length > 0 || (mode === 'manual' && Object.values(invalid).some(Boolean));
  const issueFor = (path: string) => issues.find((i) => i.path === path)?.message;

  const submit = async (e: Event) => {
    e.preventDefault();
    if (blocked || !input) return;
    setBusy(true);
    try {
      const room = await rooms.create(input, fromScan ?? undefined);
      toast.show(fromScan ? `Комната «${room.name}» создана по скану «${fromScan.info.fileName}»` : `Комната «${room.name}» создана`);
      navigate(roomHref(room.id), true);
    } catch (err) {
      setFailed(err instanceof Error ? err.message : String(err));
      setBusy(false);
    }
  };

  const dimField = (label: string, key: 'depth' | 'width' | 'height', value: number | null, set: (v: number | null) => void, hint: string) => (
    <NumberField label={label} unit="м" value={value} min={DIM_LIMITS[key][0]} max={DIM_LIMITS[key][1]} decimals={2} onCommit={set}
      onValidity={(ok) => setInvalid((m) => ({ ...m, [key]: !ok }))}
      hint={`${hint} От ${num(DIM_LIMITS[key][0])} до ${num(DIM_LIMITS[key][1])} м.`} error={value === null ? 'Введите размер в метрах.' : issueFor(key)} />
  );

  return (
    <Screen title="Новая комната" backHref={href({ name: 'rooms' })} reading>
      <form class="al-stack al-stack--24" onSubmit={submit} noValidate>
        <div class="al-stack al-stack--8">
          <h1 class="al-text-headline">Новая комната</h1>
          <p class="al-text-secondary">Выберите, как задать помещение. Аудиосистему, слушателей, материалы и обработку можно уточнить позже в модели.</p>
        </div>
        <fieldset class="al-choices">
          <legend class="al-visually-hidden">Как задать комнату</legend>
          {MODES.map((m) => (
            <label key={m.value} class="al-choice">
              <input type="radio" name="room-source" value={m.value} checked={mode === m.value} onChange={() => navigate({ name: 'room-new', mode: m.value }, true)} />
              <span class="al-choice__body">
                <span class="al-choice__title">{m.title}</span>
                <span class="al-choice__text">{m.text}</span>
              </span>
              <Icon name="check" class="al-choice__mark" />
            </label>
          ))}
        </fieldset>
        {mode === 'scan' && (
          <Card title="Файл скана" subtitle="Распознаются размеры, двери, окна, мебель и коридор. Материалы по скану не определяются — их задают в модели.">
            <div class="al-stack al-stack--16">
              <ScanPicker scan={scan} />
              <ScanReview scan={scan} />
            </div>
          </Card>
        )}
        {mode && (
          <Card>
            <div class="al-stack al-stack--16">
              <TextField label="Название" value={name} onInput={setName} placeholder={fallbackName} maxLength={80} hint={`Необязательно. Без названия — «${fallbackName}».`} />
              {mode === 'manual' && dimField('Длина', 'depth', depth, setDepth, wall === 'front' ? 'От передней стены (где колонки) до задней.' : 'От передней стены до задней.')}
              {mode === 'manual' && dimField('Ширина', 'width', width, setWidth, 'От левой стены до правой.')}
              {mode === 'manual' && dimField('Высота', 'height', height, setHeight, 'От пола до потолка.')}
              <div class="al-stack al-stack--8">
                <span class="al-text-lead">Стена с колонками</span>
                <SegmentedControl label="Стена с колонками" value={wall} onChange={setWall} block options={SPEAKER_WALLS} />
                <p class="al-text-small al-text-secondary">{wallHint(wall, mode)}</p>
              </div>
              <div class="al-stack al-stack--8">
                <span class="al-text-lead">Аудиосистема</span>
                <SegmentedControl label="Начальная аудиосистема" value={layout} onChange={setLayout} block options={STARTER_LAYOUTS.map((l) => ({ value: l, label: LAYOUT_LABEL[l] }))} />
                <p class="al-text-small al-text-secondary">Вторая цифра — число сабвуферов: 2.1 — две колонки и сабвуфер. Модели колонок и сабвуферов можно указать позже, в модели.</p>
              </div>
            </div>
          </Card>
        )}
        {dims && !blocked && (
          <p class="al-text-small al-text-secondary">{fromScan ? 'По скану: объём' : 'Объём'} {num(dims.depth * dims.width * dims.height, 1)} м³, площадь пола {num(dims.depth * dims.width, 1)} м². Колонки, сабвуферы и слушатель расставляются по умолчанию; лучшие места подберёт вкладка «Расстановка». Размеры {meters(shown!.depth)} × {meters(shown!.width)} × {meters(shown!.height)}.</p>
        )}
        {mode === 'scan' && !fromScan && !scan.busy && <p class="al-text-small al-text-secondary">Комната создаётся после распознавания скана.</p>}
        {failed && <Notice tone="danger" title="Комната не создана">{failed}</Notice>}
        {mode && (
          <div class="al-row al-row--end al-row--12">
            <a class="al-btn al-btn--ghost" href={href({ name: 'rooms' })}>Отмена</a>
            <Button type="submit" variant="primary" icon="check" busy={busy} disabled={blocked}>Создать</Button>
          </div>
        )}
      </form>
    </Screen>
  );
}
