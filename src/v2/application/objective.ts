// Цель подбора мест и границы «Поиска мест» (V2-061; в legacy — 009, 044, 060). Оценки считает ядро
// (core/objective): цель меняет порядок вариантов подбора, лучшие места и цвет карт мест слушателя и сабвуфера.
// Неровность (ev.score, Placement.score) от цели не зависит — её показывают обзор, качество баса и отчёт.
import { DEFAULT_OBJECTIVE, isChannelGoal, isFlat, normalizeObjective } from '../../core/objective';
import { placementInputError } from '../../core/placement';
import type { BassObjective, ModePreset, ObjectiveId } from '../../core/types';
import { toCore } from '../adapters/core';
import type { RoomConfiguration } from '../domain/model';

export const OBJECTIVE_LABEL: Record<ObjectiveId, string> = {
  dips: 'Меньше провалов',
  wideLow: 'Без широких провалов у нижней границы',
  flat: 'Ровный бас',
  complement: 'Каналы дополняют друг друга',
  match: 'Каналы одинаковые',
  deep: 'Глубже низ',
  modes: 'Без провалов на модах',
};

/** Название оценки по цели: подпись столбцов, карт и шкал. */
export const OBJECTIVE_SCORE: Record<ObjectiveId, string> = {
  dips: 'Провалы',
  wideLow: 'Широкие провалы внизу',
  flat: 'Неровность',
  complement: 'Общее у каналов',
  match: 'Различие каналов',
  deep: 'Глубже низ',
  modes: 'Провалы на модах',
};

export const OBJECTIVE_HINT: Record<ObjectiveId, string> = {
  dips: 'Считаются только провалы: пики потом срежет эквалайзер, а провал им не поднять — там звук гасится самой комнатой.',
  wideLow: 'Провалы шире трети октавы в двух нижних октавах — их слышно как пропавший низ. Узкие провалы и всё, что выше, почти не влияют.',
  flat: 'Отклонения вверх (гул) и вниз (провалы) весят одинаково. Для системы без эквалайзера.',
  complement: 'Провалы и пики левого и правого каналов приходятся на разные частоты: провал одного канала закрывает другой. Считаются общие провалы и пики обоих каналов и провалы их суммы — поровну. С парой колонок система встаёт со сдвигом вбок от оси комнаты; слушатель остаётся на равном расстоянии от колонок.',
  match: 'АЧХ левого и правого каналов у слушателя совпадают: обоим каналам подходит один эквалайзер, стереообраз устойчив. Считаются различие каналов и провалы их суммы — поровну. Полезно в комнате с проёмом, коридором или запретными зонами, где симметричная расстановка не даёт одинаковых каналов.',
  deep: 'Места, где комната помогает сабвуферу играть ниже его паспортной границы: до выбранной частоты бас не тише допустимого спада, а выше — без провалов. Чем ниже частота, тем она важнее. Обычно это стоит немного ровности.',
  modes: 'На выбранных модах у слушателя не должно быть провала (место не в «узле» моды). Осевые моды весят больше касательных, касательные — больше косых.',
};

export const CHANNELS_TEXT = 'Канал — своя колонка и сабвуферы своей стороны. Сабвуферы делятся между каналами, когда их чётное число: те, что ближе к левой стене, — в левом канале. При нечётном числе они общие для обоих каналов.';
export const NO_CHANNELS_TEXT = 'Каналы сравниваются у пары колонок или у чётного числа сабвуферов. Сейчас нет ни того, ни другого — подбор ищет просто меньше провалов.';

export const MODE_PRESET_LABEL: Record<ModePreset, string> = { first: 'Первые', axial: 'Осевые', lowest: 'Шесть низших', custom: 'Свои' };
export const MODE_PRESET_HINT: Record<ModePreset, string> = {
  first: 'Первые осевые: самые низкие моды по длине, ширине и высоте — самые мощные; провал на них — пропавшая нота в самом низу.',
  axial: 'Все осевые моды до 150 Гц; первые гармоники важнее следующих.',
  lowest: 'Шесть самых низких мод любого типа.',
  custom: 'Отметьте моды, на которых провал недопустим (начальный выбор — из предыдущего набора).',
};

/** Цель конфигурации; не записанная — «Ровный бас», как у проектов legacy до 060. */
export const objectiveOf = (c: RoomConfiguration): BassObjective => normalizeObjective(c.simulation.objective) ?? DEFAULT_OBJECTIVE;

export const scoreName = (o: BassObjective) => OBJECTIVE_SCORE[o.id];

export { isChannelGoal, isFlat };

/** Есть что сравнивать по каналам: пара колонок или чётное число сабвуферов. */
export function hasChannels(c: RoomConfiguration): boolean {
  const spk = c.audio.sources.filter((s) => s.kind === 'speaker').length;
  const subs = c.audio.sources.filter((s) => s.kind === 'sub').length;
  return spk === 2 || (subs >= 2 && subs % 2 === 0);
}

/** Цель «Каналы дополняют друг друга» с парой колонок всегда ищет и не по оси комнаты: на оси колонки звучат одинаково. */
export function offAxisForced(c: RoomConfiguration): boolean {
  return objectiveOf(c).id === 'complement' && c.audio.sources.filter((s) => s.kind === 'speaker').length === 2;
}

/** Ошибка границ поиска по тому же правилу, что у ядра при подборе; null — границы допустимы. */
export function searchBoundsError(c: RoomConfiguration): string | null {
  const r = toCore(c);
  return r.ok ? placementInputError({ room: r.inputs.room, sources: r.inputs.sources, constraints: r.inputs.constraints }) : null;
}
