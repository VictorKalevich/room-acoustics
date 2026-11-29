// V2-061, D66: вкладка «Расстановка» — цель подбора, «Колонки и сабвуферы под моё место» (заданное место слушателя),
// поиск не по оси комнаты; настройки сохраняются в конфигурации и действуют на «Поиск мест».
import { test, expect, type Page } from '@playwright/test';

async function start(page: Page) {
  await page.goto('./');
  await page.getByRole('radio', { name: /Простой/ }).check();
  await page.getByRole('button', { name: 'Продолжить' }).click();
  await page.goto('./#/rooms/new/manual');
  await page.getByLabel('Название').fill('Гостиная');
  await page.getByRole('button', { name: 'Создать', exact: true }).click();
  await expect(page.locator('.al-plan__object').first()).toBeVisible();
  await page.getByRole('tab', { name: 'Расстановка' }).click();
}

test('059 V2-061 · цель подбора, заданное место слушателя и поиск не по оси', async ({ page }) => {
  test.setTimeout(180_000);
  await start(page);
  const goal = page.getByLabel('Цель подбора');
  await expect(goal).toHaveValue('dips');
  const offAxis = page.getByRole('switch', { name: /Искать и не по оси комнаты/ });
  await expect(offAxis).toHaveAttribute('aria-checked', 'false');

  await goal.selectOption({ label: 'Каналы дополняют друг друга' });
  await expect(offAxis).toHaveAttribute('aria-checked', 'true');
  await expect(offAxis).toHaveAttribute('aria-disabled', 'true');
  await expect(page.getByText(/всегда ищет и не по оси комнаты/)).toBeVisible();

  await goal.selectOption({ label: 'Без провалов на модах' });
  await page.getByRole('radiogroup', { name: 'Какие моды важнее' }).getByRole('radio', { name: 'Свои' }).click();
  const modes = page.getByRole('group', { name: 'Моды без провала' }).getByRole('checkbox');
  await expect(modes.first()).toBeVisible();
  for (const label of await page.getByRole('group', { name: 'Моды без провала' }).locator('label').allTextContents()) expect(label).toMatch(/^\d+(,\d)? Гц(, \d+ мод(ы)?)?$/);

  await goal.selectOption({ label: 'Меньше провалов' });
  await offAxis.click();
  await expect(offAxis).toHaveAttribute('aria-checked', 'true');
  await page.getByRole('radio', { name: /Колонки и сабвуферы под моё место/ }).check();
  const y = page.getByLabel('Слушатель от левой стены');
  await y.fill('0,6');
  await y.press('Enter');
  await expect(page.getByText(/Проверьте границы поиска: .*слишком близко к боковой стене/)).toBeVisible();
  await y.fill('1,8');
  await y.press('Enter');
  await expect(page.getByText(/Проверьте границы поиска/)).toHaveCount(0);

  await page.reload();
  await expect(page.getByRole('radio', { name: /Колонки и сабвуферы под моё место/ })).toBeChecked();
  await expect(page.getByLabel('Цель подбора')).toHaveValue('dips');
  await expect(page.getByLabel('Слушатель от левой стены')).toHaveValue('1,8');

  const search = page.locator('.al-card').filter({ has: page.getByRole('heading', { name: 'Поиск мест' }) });
  await search.getByRole('button', { name: 'Рассчитать' }).click();
  const variants = page.getByRole('table', { name: 'Найденные варианты' });
  await expect(variants).toBeVisible({ timeout: 120_000 });
  await expect(variants.getByRole('columnheader', { name: 'Провалы' })).toBeVisible();
  await expect(variants.getByRole('columnheader', { name: 'Неровность' })).toBeVisible();
  await expect(search.getByText('Меньше провалов', { exact: true })).toBeVisible();
});
