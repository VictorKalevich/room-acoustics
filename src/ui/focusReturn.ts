const AREAS = '.panel, .detail-page, .screen';
const usable = (el: HTMLElement) => el.isConnected && !el.matches(':disabled') && el.getClientRects().length > 0;

/**
 * 065: возврат фокуса к элементу, который открыл шторку. Вызывается при открытии, возвращённая функция — при закрытии.
 * Если элемент исчез или стал недоступен (удалённая строка списка, «Начать» во время измерения) — при закрытии или пока
 * применяется действие шторки, — фокус получает ближайшая оставшаяся на экране панель, а не body.
 */
export function focusReturn(opener: HTMLElement | null): () => void {
  if (!opener || opener === document.body) return () => {};
  const areas: HTMLElement[] = [];
  for (let el = opener.parentElement?.closest<HTMLElement>(AREAS); el; el = el.parentElement?.closest<HTMLElement>(AREAS)) areas.push(el);
  const rescue = () => {
    const area = areas.find(usable);
    if (!area) return;
    if (!area.hasAttribute('tabindex')) area.tabIndex = -1;
    area.focus({ preventScroll: true });
  };
  return () => {
    if (!usable(opener)) { rescue(); return; }
    opener.focus({ preventScroll: true });
    // Действие шторки (запись в базу, запуск измерения) может убрать или заблокировать элемент уже после закрытия.
    const watch = new MutationObserver(() => {
      const now = document.activeElement;
      if (now && now !== document.body && now !== opener) stop();
      else if (!usable(opener)) { rescue(); stop(); }
    });
    const timer = setTimeout(stop, 5000);
    function stop() { watch.disconnect(); clearTimeout(timer); }
    watch.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['disabled', 'hidden', 'class'] });
  };
}
