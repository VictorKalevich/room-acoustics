// D66: вкладка «Расстановка» — вторая вкладка комнаты, выбор «Что подобрать» из четырёх задач, прежний адрес подбора
// из «Советов» ведёт сюда; карты места сабвуфера и слушателя с номерами лучших мест, «Поставить сюда» и «Сесть сюда»
// переносят место в эксперимент после подтверждения; переходы из модели и анализа.
import { test, expect, type Page } from '@playwright/test';

async function start(page: Page) {
  await page.goto('./');
  await page.getByRole('radio', { name: /Простой/ }).check();
  await page.getByRole('button', { name: 'Продолжить' }).click();
  await page.goto('./#/rooms/new/manual');
  await page.getByLabel('Название').fill('Гостиная');
  await page.getByRole('button', { name: 'Создать', exact: true }).click();
  await expect(page.locator('.al-plan__object').first()).toBeVisible();
}

const go = (page: Page, s: string) => page.goto(page.url().replace(/#\/rooms\/([^/]+)\/.*$/, `#/rooms/$1/${s}`));
const applied = 'Перенесено в эксперимент; текущая конфигурация не изменилась';

test('059 D66 · расстановка: вкладка, выбор задачи, карты с «Поставить сюда» и «Сесть сюда»', async ({ page }) => {
  test.setTimeout(180_000);
  await start(page);
  await expect(page.getByRole('tablist', { name: 'Разделы комнаты' }).getByRole('tab')).toHaveText(['Модель', 'Расстановка', 'Анализ', 'Советы']);
  await page.getByRole('link', { name: 'Подобрать расстановку' }).click();
  await expect(page.getByRole('tab', { name: 'Расстановка' })).toHaveAttribute('aria-selected', 'true');
  const tasks = page.getByRole('group', { name: 'Что подобрать' });
  await expect(tasks.getByRole('radio')).toHaveCount(4);
  await expect(tasks.getByRole('radio', { name: /Всё сразу/ })).toBeChecked();
  await expect(page.getByRole('heading', { name: 'Поиск мест' })).toBeVisible();

  await go(page, 'advice/optimize');
  await expect(page.getByRole('tab', { name: 'Расстановка' })).toHaveAttribute('aria-selected', 'true');
  await expect(page).toHaveURL(/\/placement$/);
  await expect(tasks.getByRole('radio', { name: /Всё сразу/ })).toBeChecked();

  await tasks.getByRole('radio', { name: /Только сабвуфер/ }).check();
  await expect(page).toHaveURL(/\/placement\/sub$/);
  await expect(page.getByRole('heading', { name: 'Поиск мест' })).toHaveCount(0);
  const subMap = page.locator('.al-card').filter({ has: page.getByRole('heading', { name: 'Карта места сабвуфера' }) });
  await subMap.getByRole('button', { name: 'Рассчитать' }).click();
  const best = page.getByRole('list', { name: 'Лучшие места: карта места сабвуфера' });
  await expect(best).toBeVisible({ timeout: 60_000 });
  expect(await subMap.locator('.al-plan__mark').count()).toBeGreaterThan(0);
  await best.getByRole('button', { name: 'Поставить сюда: место 1' }).click();
  const dialog = page.getByRole('alertdialog');
  await expect(dialog).toContainText('Будет создан эксперимент');
  await dialog.getByRole('button', { name: 'В эксперимент' }).click();
  await expect(page.getByText(applied).first()).toBeVisible();
  await expect(page.locator('.al-topbar__context')).toHaveText('Эксперимент');

  await tasks.getByRole('radio', { name: /Только место слушателя/ }).check();
  await expect(page).toHaveURL(/\/placement\/listener$/);
  const seatMap = page.locator('.al-card').filter({ has: page.getByRole('heading', { name: 'Карта места слушателя' }) });
  await seatMap.getByRole('button', { name: 'Рассчитать' }).click();
  const seats = page.getByRole('list', { name: 'Лучшие места: карта места слушателя' });
  await expect(seats).toBeVisible({ timeout: 60_000 });
  await seats.getByRole('button', { name: 'Сесть сюда: место 1' }).click();
  await expect(dialog).toContainText('Изменения перенесутся в существующий эксперимент');
  await dialog.getByRole('button', { name: 'В эксперимент' }).click();
  await expect(dialog).toHaveCount(0);

  await tasks.getByRole('radio', { name: /Колонки и сабвуферы под моё место/ }).check();
  await expect(page).toHaveURL(/\/placement$/);
  await expect(tasks.getByRole('radio', { name: /Колонки и сабвуферы под моё место/ })).toBeChecked();
  await expect(page.getByRole('heading', { name: 'Где вы сидите' })).toBeVisible();
  await expect(page.getByLabel('Слушатель от стены с колонками')).toBeVisible();
  await tasks.getByRole('radio', { name: /Всё сразу/ }).check();
  await expect(page.getByRole('switch', { name: /Искать и не по оси комнаты/ })).toBeVisible();

  await go(page, 'analysis/subwoofers');
  await page.getByRole('link', { name: 'Карта места сабвуфера' }).click();
  await expect(page).toHaveURL(/\/placement\/sub$/);
  await expect(page.getByRole('heading', { name: 'Карта места сабвуфера' })).toBeVisible();
});
