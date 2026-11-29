// Данные вкладки «Расстановка» (D66): выбранная конфигурация, сохранённые прогоны поиска мест комнаты и перенос
// найденного в эксперимент (applyProposal) — только после подтверждения, текущая конфигурация не меняется.
import { useEffect, useState } from 'preact/hooks';
import { useToast } from '../../design-system';
import { applyProposal } from '../../application/experiment';
import type { RoomConfiguration } from '../../domain/model';
import { useApp } from '../../shared/context';
import { roomRecords, type RoomRecords } from '../../storage/history';
import type { ConfigEdit } from '../model/useConfig';
import type { RoomHandle } from '../rooms/useRoom';

export interface PlacementData {
  h: RoomHandle;
  edit: ConfigEdit;
  /** «Текущая» или «Эксперимент» — подпись выбранной конфигурации. */
  label: string;
  records: RoomRecords | null;
  reloadRecords: () => void;
}

export function usePlacement(h: RoomHandle, edit: ConfigEdit): PlacementData {
  const { db } = useApp();
  const roomId = h.room!.id;
  const [records, setRecords] = useState<RoomRecords | null>(null);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let alive = true;
    void roomRecords(db, roomId).then((r) => alive && setRecords(r), () => alive && setRecords({ measurements: [], optimizations: [] }));
    return () => { alive = false; };
  }, [db, roomId, tick]);
  return { h, edit, label: edit.role === 'experimental' ? 'Эксперимент' : 'Текущая', records, reloadRecords: () => setTick((t) => t + 1) };
}

/** Перенести операцию в эксперимент и открыть его; текущая конфигурация не меняется. */
export function useApply(d: PlacementData) {
  const { clock } = useApp();
  const toast = useToast();
  return async (op: (c: RoomConfiguration) => RoomConfiguration, label: string) => {
    const ok = await d.h.edit((r) => applyProposal(r, op, clock.newId, clock.now()), label);
    if (ok) { d.h.setRole('experimental'); toast.show('Перенесено в эксперимент; текущая конфигурация не изменилась'); }
    return ok;
  };
}

export const confirmText = (d: PlacementData) => `${d.h.room!.experimental ? 'Изменения перенесутся в существующий эксперимент.' : 'Будет создан эксперимент — копия текущей конфигурации.'} Текущая конфигурация не изменится.`;
