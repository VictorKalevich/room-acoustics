import { test, expect, type Page } from '@playwright/test';
import { EMPTY_STATE, menuReady } from './helpers';

// 062: оболочка — переходы при открытых меню и шторках, история браузера, возврат фокуса, числовые поля, «Проекты».
const bar = (page: Page) => page.getByRole('navigation', { name: 'Разделы', exact: true });
const title = (page: Page) => page.locator('.topbar__title');
const position = (page: Page) => page.evaluate(() => document.body.style.position);
const scrolled = (page: Page) => page.evaluate(() => scrollY);

test('062: переход из меню и «назад» при открытой шторке — раздел на своей прокрутке, шторка и меню закрыты, фокус возвращается', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 480 });
  await page.goto('/#placement');
  await bar(page).getByRole('button', { name: 'Комната' }).click();
  await expect(title(page)).toHaveText('Комната');
  // «Комната» прокручена вниз; пункт меню открывает свой раздел сверху, «Комната» потом — на прежнем месте
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  const y = await scrolled(page);
  expect(y).toBeGreaterThan(50);
  await page.getByRole('button', { name: 'Открыть меню' }).click();
  await menuReady(page);
  await page.locator('.drawer__item', { hasText: 'Помощник и словарь' }).click();
  await expect(title(page)).toHaveText('Помощник и словарь');
  await expect.poll(() => position(page)).toBe('');
  await expect.poll(() => scrolled(page)).toBeLessThan(2);
  await bar(page).getByRole('button', { name: 'Комната' }).click();
  await expect(title(page)).toHaveText('Комната');
  await expect.poll(async () => Math.abs((await scrolled(page)) - y)).toBeLessThan(60);

  // шторка подтверждения: Escape закрывает её, фокус — на кнопке, которая её открыла
  const clear = page.getByRole('button', { name: 'Очистить' });
  const dialog = page.getByRole('alertdialog');
  await clear.focus();
  await page.keyboard.press('Enter');
  await expect(dialog.getByRole('button', { name: 'Отмена' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(clear).toBeFocused();

  // «назад» браузера при открытой шторке: шторка закрыта, страница не заблокирована, прежний раздел — сверху
  await clear.click();
  await expect(dialog).toBeVisible();
  await expect.poll(() => position(page)).toBe('fixed');
  const roomY = await page.evaluate(() => -parseFloat(document.body.style.top));
  await page.goBack();
  await expect(title(page)).toHaveText('Помощник и словарь');
  await expect(dialog).toHaveCount(0);
  await expect.poll(() => position(page)).toBe('');
  await expect.poll(() => scrolled(page)).toBeLessThan(2);
  // «вперёд» — «Комната» на том месте, где открывали шторку, вопроса нет
  await page.goForward();
  await expect(title(page)).toHaveText('Комната');
  await expect(dialog).toHaveCount(0);
  await expect.poll(async () => Math.abs((await scrolled(page)) - roomY)).toBeLessThan(60);

  // «назад» при открытом меню закрывает его
  await page.getByRole('button', { name: 'Открыть меню' }).click();
  await expect(page.locator('.drawer')).toHaveClass(/is-open/);
  await page.goBack();
  await expect(title(page)).toHaveText('Помощник и словарь');
  await expect(page.locator('.drawer')).not.toHaveClass(/is-open/);
  await expect.poll(() => position(page)).toBe('');

  // меню, открытое с клавиатуры: Escape возвращает фокус на кнопку меню
  const menu = page.getByRole('button', { name: 'Открыть меню' });
  await menu.focus();
  await page.keyboard.press('Enter');
  await menuReady(page);
  await page.keyboard.press('Escape');
  await expect(page.locator('.drawer')).not.toHaveClass(/is-open/);
  await expect(menu).toBeFocused();
});

test('062: «назад» при открытом пояснении термина — пояснение закрыто, страница не заблокирована', async ({ page }) => {
  await page.goto('/#placement');
  await bar(page).getByRole('button', { name: 'Анализ' }).click();
  await page.locator('.term:visible').first().click();
  await expect(page.locator('.sheet')).toBeVisible();
  await page.goBack();
  await expect(title(page)).toHaveText('Расстановка');
  await expect(page.locator('.sheet')).toHaveCount(0);
  await expect.poll(() => position(page)).toBe('');
});

test('062: «назад» из конструктора с вопросом — после «Не сохранять» лишней записи в истории нет', async ({ page }) => {
  await page.goto('/#placement');
  await bar(page).getByRole('button', { name: 'Комната' }).click();
  await page.getByRole('button', { name: 'Конструктор комнаты' }).click();
  await expect(page).toHaveURL(/#room\/size$/);
  const width = page.getByLabel('Ширина', { exact: true });
  await width.fill('3,5');
  await width.blur();
  await page.goBack();
  const dialog = page.getByRole('alertdialog');
  await dialog.getByRole('button', { name: 'Не сохранять' }).click();
  await expect(page).toHaveURL(/#room$/);
  await expect(title(page)).toHaveText('Комната');
  // следующий «назад» — к экрану до обзора, а не снова в конструктор
  await page.goBack();
  await expect(page).toHaveURL(/#placement$/);
  await expect(dialog).toHaveCount(0);
});

test('062: адрес сменили сразу после запуска — открывается раздел нового адреса (033)', async ({ page }) => {
  await page.goto('/#tuning/eq');
  await page.evaluate(() => { location.hash = '#placement'; });
  await expect(title(page)).toHaveText('Расстановка');
});

test('062: числовое поле — неверный ввод при уходе возвращает значение до фокуса; отрицательные значения и знак «−»', async ({ page }) => {
  await page.goto('/#room/size');
  const width = page.getByLabel('Ширина', { exact: true });
  const before = await width.inputValue();
  await expect(width).toHaveAttribute('inputmode', 'decimal');
  // «6» по пути к «60» допустимо и уходит в комнату конструктора; «60» — вне 1–50 м
  await width.selectText();
  await width.pressSequentially('60');
  await expect(width).toHaveAttribute('aria-invalid', 'true');
  await width.blur();
  await expect(width).toHaveValue(before);
  await expect(width).toHaveAttribute('aria-invalid', 'false');
  // в конструкторе тоже прежняя ширина: уходим без вопроса о несохранённом
  await page.getByRole('button', { name: /Обзор комнаты/ }).click();
  await expect(page).toHaveURL(/#room$/);
  await expect(page.getByRole('alertdialog')).toHaveCount(0);
  // температура −10…40 °C: клавиатура с минусом, знак «−» (U+2212) принимается
  await page.getByRole('button', { name: 'Конструктор комнаты' }).click();
  await page.getByText('Дополнительно: температура и модель расчёта').click();
  const temp = page.getByLabel('Температура воздуха', { exact: true });
  await expect(temp).toHaveAttribute('inputmode', 'text');
  await temp.fill('−5');
  await expect(temp).toHaveAttribute('aria-invalid', 'false');
  await temp.blur();
  await expect(temp).toHaveValue('-5');
});

test('062: «Готово» в полоске помощника отмечает шаг и в списке на экране «Помощник и словарь»', async ({ page }) => {
  await page.goto('/#help');
  await page.getByText('Показывать подсказку текущего шага сверху экрана').click();
  const strip = page.locator('.wizard-strip');
  await expect(strip).toContainText('Материалы.');
  const step = page.locator('.wizard-list li').filter({ hasText: 'Материалы.' }).getByRole('checkbox');
  await expect(step).not.toBeChecked();
  await strip.getByRole('button', { name: 'Готово' }).click();
  await expect(step).toBeChecked();
  await expect(strip).not.toContainText('Материалы.');
});

test('062: после импорта проекта — сообщение «Проект импортирован»', async ({ page }) => {
  await page.goto('/#projects');
  const file = JSON.stringify({ format: 'room-acoustics-project', version: 4, project: { id: 'dacha-062', name: 'Дача', updatedAt: '2026-11-01T10:00:00.000Z', room: { depth: 6, width: 4.5, height: 2.7 } } });
  await page.locator('input[accept=".json,application/json"]').setInputFiles({ name: 'dacha.roomacoustics.json', mimeType: 'application/json', buffer: Buffer.from(file) });
  await page.getByRole('alertdialog').getByRole('button', { name: 'Открыть проект' }).click();
  await expect(page.locator('.toast__message')).toHaveText('Проект импортирован');
  await expect(page.locator('.topbar__room')).toContainText('Дача, 6,00 × 4,50 × 2,70');
});

test('062: повреждённый сохранённый проект — в списке с причиной и без «Открыть»; удаление — после подтверждения (029)', async ({ page }) => {
  await page.goto('/#room');
  await expect(title(page)).toHaveText('Комната');
  // копия рабочего проекта с глубиной комнаты вне 1–50 м: проверку при чтении списка она не проходит
  await page.evaluate(() => new Promise<void>((resolve, reject) => {
    const req = indexedDB.open('room-acoustics');
    req.onerror = () => reject(req.error);
    req.onsuccess = () => {
      const db = req.result;
      const t = db.transaction(['meta', 'projects'], 'readwrite');
      const draft = t.objectStore('meta').get('draft');
      draft.onsuccess = () => {
        const p = draft.result;
        t.objectStore('projects').put({ ...p, id: 'broken-062', name: 'Повреждённый', room: { ...p.room, depth: 500 } });
      };
      t.oncomplete = () => { db.close(); resolve(); };
      t.onabort = () => { db.close(); reject(t.error); };
    };
  }));
  await page.goto('/#projects');
  const item = page.locator('.project-list li').filter({ hasText: 'Повреждённый' });
  await expect(item).toContainText('Повреждён, не открывается. Причина: Неверные данные комнаты: Глубина: от 1 до 50 м');
  await expect(item.getByRole('button', { name: 'Открыть', exact: true })).toHaveCount(0);
  await item.getByRole('button', { name: /^Удалить/ }).click();
  const dialog = page.getByRole('alertdialog');
  await expect(dialog).toContainText('Удалить проект «Повреждённый»?');
  await expect(dialog).toContainText('Повреждённый проект и его скан будут удалены с этого устройства');
  await dialog.getByRole('button', { name: 'Удалить', exact: true }).click();
  await expect(item).toHaveCount(0);
});

test.describe('062: комнаты ещё нет', () => {
  test.use({ storageState: EMPTY_STATE });

  test('062: шаг конструктора дальше достигнутого — перенаправление без записи в истории, «назад» не зацикливается', async ({ page }) => {
    await page.goto('/#room');
    await expect(page.locator('.start-card')).toBeVisible();
    await page.goto('/#room/walls');
    await expect(page).toHaveURL(/#room\/size$/);
    await expect(page.getByLabel('Глубина', { exact: true })).toBeVisible();
    await page.goBack();
    await expect(page).toHaveURL(/#room$/);
    await expect(page.locator('.start-card')).toBeVisible();
  });
});
