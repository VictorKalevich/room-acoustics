import { test, expect, type Page } from '@playwright/test';
import { EMPTY_STATE, installInput, openDetail, startManualRoom } from './helpers';

// 065: подэкран — запись в истории браузера; перенаправление и «Остаться» не плодят записей.

const steps = (page: Page) => page.getByRole('navigation', { name: 'Шаги конструктора' });
const at = (page: Page) => page.evaluate(() => (history.state as { i: number }).i);

test('065: «назад» закрывает подэкран, а не уходит из раздела; «вперёд» его не открывает', async ({ page }) => {
  await page.goto('/#room');
  await page.evaluate(() => { location.hash = 'voice'; });
  await expect(page.locator('.workspace-plan .workspace-status')).toContainText('RT60');
  const setup = await openDetail(page, 'Микрофон и голос');
  await expect(setup.getByRole('heading', { name: 'Микрофон и голос' })).toHaveCount(1);
  await page.goBack();
  await expect(setup).toBeHidden();
  await expect(page).toHaveURL(/#voice$/);
  await page.goBack();
  await expect(page).toHaveURL(/#room$/);
  await page.goForward();
  await expect(page).toHaveURL(/#voice$/);
  await page.goForward();
  await expect(setup).toBeHidden();
  // переход раздела заменяет запись закрытого подэкрана: «назад» ведёт в раздел, следующий — дальше, без повтора
  await page.getByRole('button', { name: 'Открыть меню' }).click();
  await page.getByRole('button', { name: /Шумомер/ }).click();
  await expect(page).toHaveURL(/#noise$/);
  await page.goBack();
  await expect(page).toHaveURL(/#voice$/);
  await expect(setup).toBeHidden();
  await page.goBack();
  await expect(page).toHaveURL(/#room$/);
});

test('065: «назад» на подэкране шумомера не останавливает измерение', async ({ page }) => {
  await page.goto('/#noise');
  if (!await installInput(page, 'tone')) test.skip(true, 'Нет виртуального входа в этом движке.');
  await page.getByRole('button', { name: 'Начать', exact: true }).click();
  const time = page.getByText(/Время принятого сигнала · \d+\.\d с/);
  await expect(time).toBeVisible({ timeout: 20000 });
  const seconds = async () => Number((await time.textContent())!.match(/(\d+\.\d) с/)![1]);
  const library = await openDetail(page, 'Сохранённые измерения');
  await page.goBack();
  await expect(library).toBeHidden();
  await expect(page).toHaveURL(/#noise$/);
  const then = await seconds();
  await expect.poll(seconds, { timeout: 10000 }).toBeGreaterThan(then + 1);
  await expect(page.getByRole('button', { name: 'Остановить', exact: true })).toBeVisible();
});

test.describe('ручная настройка комнаты', () => {
  test.use({ storageState: EMPTY_STATE });
  test('065: шаг дальше достигнутого, введённый в адрес, возвращает на прежнюю запись без повтора', async ({ page }) => {
    await page.goto('/#room');
    await startManualRoom(page);
    await expect(page).toHaveURL(/#room\/size$/);
    const before = await at(page);
    await page.evaluate(() => { location.hash = 'room/furniture'; });
    await expect(page).toHaveURL(/#room\/size$/);
    await expect(page.getByRole('heading', { name: 'Шаг 1 из 4: Размеры' })).toBeVisible();
    await expect.poll(() => at(page)).toBe(before);
  });
});

test('065: «Остаться» после «назад» браузера сохраняет записи «вперёд»', async ({ page }) => {
  await page.goto('/#room');
  await page.evaluate(() => { location.hash = 'room/size'; });
  await page.getByLabel('Ширина', { exact: true }).fill('3,5');
  await page.getByLabel('Ширина', { exact: true }).blur();
  await steps(page).getByRole('button', { name: /Стены/ }).click();
  await expect(page).toHaveURL(/#room\/walls$/);
  await page.goBack();
  await expect(page).toHaveURL(/#room\/size$/);
  const dialog = page.getByRole('alertdialog');
  await page.goBack();
  await expect(dialog).toContainText('Сохранить изменения комнаты?');
  await dialog.getByRole('button', { name: 'Остаться' }).click();
  await expect(page).toHaveURL(/#room\/size$/);
  await expect(page.getByLabel('Ширина', { exact: true })).toHaveValue('3,5');
  await page.goForward();
  await expect(page).toHaveURL(/#room\/walls$/);
});
