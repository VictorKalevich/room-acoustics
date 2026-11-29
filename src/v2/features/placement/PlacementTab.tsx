// Вкладка «Расстановка» (D66): главный сценарий v2 — подобрать места колонок, сабвуферов и слушателя. Вверху выбор
// «Что подобрать»: всё сразу или колонки и сабвуферы при заданном месте слушателя («Поиск мест», V2-043, V2-061; выбор
// хранится в конфигурации — simulation.placement.listenerFixed), место сабвуфера или слушателя по карте (V2-032;
// подраздел адреса `#/rooms/<id>/placement/sub|listener`). Цель подбора общая. Найденное переносится только в
// эксперимент и только после подтверждения.
import { EmptyState, Icon, Notice, Section, buttonClass } from '../../design-system';
import { toCore } from '../../adapters/core';
import { effectiveComplexity } from '../../application/settings';
import { visibleAt } from '../../domain/complexity';
import { useApp } from '../../shared/context';
import { navigate, roomHref } from '../../shared/router';
import { useConfig } from '../model/useConfig';
import type { RoomHandle } from '../rooms/useRoom';
import { ListenerMapBlock, SubMapBlock } from './MapBlocks';
import { ParetoBlock, PlacementSearch, SubAlignment } from './SearchBlocks';
import { GoalBlock, WhereBlock, setListenerFixed } from './SearchSettings';
import { usePlacement } from './usePlacement';

export type PlacementTask = 'all' | 'seat' | 'sub' | 'listener';

export const PLACEMENT_TASKS: readonly { value: PlacementTask; title: string; text: string }[] = [
  { value: 'all', title: 'Всё сразу', text: 'Места колонок, сабвуферов и слушателя.' },
  { value: 'seat', title: 'Колонки и сабвуферы под моё место', text: 'Слушатель сидит там, где задано; подбираются места колонок и сабвуферов.' },
  { value: 'sub', title: 'Только сабвуфер', text: 'Колонки и слушатель на своих местах; карта показывает, куда поставить сабвуфер.' },
  { value: 'listener', title: 'Только место слушателя', text: 'Колонки и сабвуферы на своих местах; карта показывает, где лучше сидеть.' },
];

const TASK_SECTION: Record<PlacementTask, string> = { all: 'Подбор мест', seat: 'Подбор мест', sub: 'Место сабвуфера', listener: 'Место слушателя' };

export function PlacementTab({ h, section }: { h: RoomHandle; section?: string }) {
  const { settings } = useApp();
  const edit = useConfig(h);
  const d = usePlacement(h, edit);
  const c = edit.config;
  const roomId = h.room!.id;
  const fixed = !!c.simulation.placement.listenerFixed;
  const task: PlacementTask = section === 'sub' || section === 'listener' ? section : fixed ? 'seat' : 'all';
  const advanced = visibleAt('advanced', effectiveComplexity(settings, 'placement'));
  const subs = c.audio.sources.filter((s) => s.kind === 'sub');
  const choose = (t: PlacementTask) => {
    if (t === 'sub' || t === 'listener') { navigate(roomHref(roomId, 'placement', t)); return; }
    if (section) navigate(roomHref(roomId, 'placement'));
    if ((t === 'seat') !== fixed) void setListenerFixed(d, t === 'seat');
  };
  const conv = toCore(c);
  if (!conv.ok) {
    return <Notice tone="warning" action={<a class={buttonClass('secondary', true)} href={roomHref(roomId, 'model', 'geometry')}>Модель: помещение</a>}>{conv.reason}</Notice>;
  }
  const i = conv.inputs;
  return (
    <div class="al-stack al-stack--24">
      <p class="al-text-secondary">Найденное переносится в эксперимент после подтверждения; текущая конфигурация не меняется.</p>
      <Section title="Что подобрать">
        <fieldset class="al-choices al-choices--grid">
          <legend class="al-visually-hidden">Что подобрать</legend>
          {PLACEMENT_TASKS.map((t) => (
            <label key={t.value} class="al-choice">
              <input type="radio" name="placement-task" value={t.value} checked={task === t.value} onChange={() => choose(t.value)} />
              <span class="al-choice__body">
                <span class="al-choice__title">{t.title}</span>
                <span class="al-choice__text">{t.text}</span>
              </span>
              <Icon name="check" class="al-choice__mark" />
            </label>
          ))}
        </fieldset>
      </Section>
      <Section title={TASK_SECTION[task]}>
        <div class="al-stack al-stack--24">
          <GoalBlock d={d} i={i} />
          {(task === 'all' || task === 'seat') && (
            <>
              <WhereBlock d={d} i={i} />
              <PlacementSearch d={d} i={i} />
              {advanced && <ParetoBlock d={d} i={i} keep={{ listener: task === 'seat' }} />}
            </>
          )}
          {task === 'sub' && (subs.length ? (
            <>
              <SubMapBlock d={d} i={i} subs={subs} />
              {advanced && <ParetoBlock d={d} i={i} keep={{ listener: true, speakers: true }} />}
            </>
          ) : (
            <EmptyState icon="sub" title="Сабвуферов нет" text="Добавьте сабвуфер в модели, в разделе «Аудиосистема», — или выберите «Всё сразу», чтобы подобрать места колонок и слушателя."
              action={<a class={buttonClass('primary')} href={roomHref(roomId, 'model', 'audio')}>Аудиосистема</a>} />
          ))}
          {task === 'listener' && <ListenerMapBlock d={d} i={i} />}
        </div>
      </Section>
      {subs.length > 0 && task !== 'listener' && (
        <Section title="Настройка сабвуферов">
          <div class="al-stack al-stack--24">
            <SubAlignment d={d} i={i} kind="integrate" />
            <SubAlignment d={d} i={i} kind="subFilters" />
          </div>
        </Section>
      )}
    </div>
  );
}
