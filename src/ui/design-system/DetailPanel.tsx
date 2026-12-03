import type { ComponentChildren } from 'preact';
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { useSheetLock } from '../sheetLock';
import { useSectionVisible } from '../components/SectionVisibility';
import { holdDetail, openDetails, releaseDetail } from '../navigation';

/**
 * A retained presentation surface. Opening it never owns or restarts an acoustic task.
 * done — подэкран с настройками (061): внизу кнопка «Сохранить», она закрывает подэкран так же, как «← Назад»
 * (значения применяются сразу при вводе). doneDisabled — на подэкране есть ошибка ввода: «Сохранить» недоступна.
 * 065: открытый подэкран — запись в истории браузера: «назад» закрывает его, а не уходит из раздела.
 */
export function DetailPanel({ title, summary, children, open: controlled, onOpenChange, done, doneDisabled }: {
  title: string; summary?: string; children: ComponentChildren; open?: boolean; onOpenChange?: (open: boolean) => void;
  done?: boolean; doneDisabled?: boolean;
}) {
  const [local, setLocal] = useState(false);
  const open = controlled ?? local;
  // Свежий обработчик без перезапуска эффекта фокуса: иначе каждая перерисовка родителя возвращала бы фокус на «Назад».
  const change = useRef(onOpenChange);
  useLayoutEffect(() => { change.current = onOpenChange; });
  const setOpen = useCallback((value: boolean) => { setLocal(value); change.current?.(value); }, []);
  const visible = useSectionVisible();
  const active = open && visible;
  const id = useId();
  const shell = useRef<HTMLDivElement>(null), body = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null), back = useRef<HTMLButtonElement>(null);
  useSheetLock(shell, body, active);
  useEffect(() => { if (!visible) setOpen(false); }, [visible, setOpen]);
  useLayoutEffect(() => {
    if (!active) return;
    holdDetail(id);
    const pop = () => { if (!openDetails().includes(id)) setOpen(false); };
    addEventListener('popstate', pop);
    return () => { removeEventListener('popstate', pop); releaseDetail(id); };
  }, [active, id, setOpen]);

  useLayoutEffect(() => {
    if (!active) return;
    const opener = trigger.current;
    back.current?.focus({ preventScroll: true });
    const key = (e: KeyboardEvent) => {
      // Existing confirmations / glossary sheets stay above this surface.
      if (document.querySelector('.sheet-backdrop')) return;
      const panels = [...document.querySelectorAll('.detail-page:not([hidden])')];
      if (panels[panels.length - 1] !== shell.current) return;
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setOpen(false); }
      if (e.key === 'Tab') {
        // checkVisibility есть только с Safari 17.4; до неё — размеры и visibility (065)
        const items = [...shell.current!.querySelectorAll<HTMLElement>('button:not(:disabled),input:not(:disabled),select:not(:disabled),textarea:not(:disabled),summary,[href],[tabindex="0"]')]
          .filter(el => el.tabIndex >= 0 && (el.checkVisibility ? el.checkVisibility({ visibilityProperty: true }) : el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden'));
        const first = items[0], last = items[items.length - 1];
        if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last?.focus(); }
        if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first?.focus(); }
      }
    };
    document.addEventListener('keydown', key);
    return () => { document.removeEventListener('keydown', key); opener?.focus({ preventScroll: true }); };
  }, [active, setOpen]);
  return <div class="detail-entry">
    <button type="button" ref={trigger} class="setting-link" aria-expanded={active} aria-controls={id} onClick={() => setOpen(true)}>
      <span><strong>{title}</strong>{summary && <span class="small muted">{summary}</span>}</span><span aria-hidden="true">›</span>
    </button>
    <div ref={shell} id={id} class="detail-page" hidden={!active} role="dialog" aria-modal="true" aria-label={title}>
      <header class="detail-page__header"><button type="button" class="btn btn--ghost" ref={back} onClick={() => setOpen(false)}>← Назад</button><h2>{title}</h2></header>
      <div ref={body} class="detail-page__body"><div class="screen">
        {children}
        {done && <div class="detail-page__done"><button type="button" class="btn btn--primary btn--wide" disabled={doneDisabled} onClick={() => setOpen(false)}>Сохранить</button></div>}
      </div></div>
    </div>
  </div>;
}
