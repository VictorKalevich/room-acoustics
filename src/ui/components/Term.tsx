// Термин с пунктирным подчёркиванием: касание открывает короткое объяснение снизу экрана.
import type { ComponentChildren } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { useSheetLock } from '../sheetLock';
import { TERM } from '../glossary';

let open: string | null = null;
const subs = new Set<(id: string | null) => void>();
export function showTerm(id: string | null) { open = id; subs.forEach((s) => s(open)); }

/**
 * Строчный элемент, а не <button>: кнопка всегда строчно-блочная, и длинный термин вставал бы отдельным блоком посреди
 * абзаца. preventDefault — термин внутри <label> не переключает флажок.
 */
export function Term({ id, children }: { id: string; children: ComponentChildren }) {
  const show = (e: Event) => { e.preventDefault(); e.stopPropagation(); showTerm(id); };
  return (
    <span role="button" tabIndex={0} class="term" aria-haspopup="dialog" onClick={show}
      onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') show(e); }}>
      {children}
    </span>
  );
}

/** Нижняя шторка с объяснением (одна на приложение). */
export function TermSheet() {
  const [id, setId] = useState<string | null>(open);
  useEffect(() => { subs.add(setId); return () => { subs.delete(setId); }; }, []);
  useEffect(() => {
    if (!id) return;
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') showTerm(null); };
    addEventListener('keydown', k);
    return () => removeEventListener('keydown', k);
  }, [id]);
  const t = id ? TERM[id] : null;
  const bd = useRef<HTMLDivElement>(null), sh = useRef<HTMLDivElement>(null);
  useSheetLock(bd, sh, !!t);
  if (!t) return null;
  return (
    <div class="sheet-backdrop" ref={bd} onClick={() => showTerm(null)}>
      <div class="sheet" ref={sh} role="dialog" aria-modal="true" aria-label={t.title} onClick={(e) => e.stopPropagation()}>
        <div class="sheet__head">
          <strong>{t.title}</strong>
          <button type="button" class="sheet__close" aria-label="Закрыть" onClick={() => showTerm(null)}>×</button>
        </div>
        <p class="small">{t.text}</p>
      </div>
    </div>
  );
}
