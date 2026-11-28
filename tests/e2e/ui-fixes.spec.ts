// 061: правки интерфейса по списку владельца — стена с колонками при создании комнаты, материалы по поверхностям,
// регулировки сабвуфера, «Сохранить» в подэкранах, границы поиска, свёрнутые блоки, одна кнопка в «Настройке».
import { test, expect, type Page } from '@playwright/test';
import { EMPTY_STATE, closeDetails, draftSaved, showDetail, startManualRoom } from './helpers';

test.describe('создание комнаты вручную', () => {
  test.use({ storageState: EMPTY_STATE });

  test('061: стена с колонками не выделена, пока её не предложили выбрать; «На этой стене колонки» поворачивает комнату', async ({ page }) => {
    await page.goto('/#room');
    await startManualRoom(page);
    await page.getByLabel('Глубина', { exact: true }).fill('5');
    await page.getByLabel('Ширина', { exact: true }).fill('4');
    await page.getByLabel('Высота', { exact: true }).fill('2,5');
    await page.getByLabel('Высота', { exact: true }).blur();
    // шаг «Размеры»: план есть, стены с колонками на нём нет — ни полосы, ни подписи, ни строки в «Что на плане»
    const plan = page.locator('svg.plan:visible');
    await expect(plan).toBeVisible();
    await expect(plan.locator('.plan__front')).toHaveCount(0);
    await expect(plan).not.toContainText('стена с колонками');
    // подсказки размеров на узком экране скрыты стилем `.dims`, поэтому проверяется их текст, а не видимость
    await expect(page.locator('#room-depth-hint')).toHaveText('на плане — сверху вниз');
    await page.getByRole('button', { name: /Далее/ }).click();

    // шаг «Стены»: у передней стены флажок стоит и недоступен; у другой стены — отмечается
    const here = page.getByRole('checkbox', { name: 'На этой стене колонки' });
    await expect(here).toBeChecked();
    await expect(here).toBeDisabled();
    // материалы стен различаются — видно, какая стена стала передней
    await page.getByRole('radio', { name: 'Левая' }).click();
    await page.getByLabel('Материал стены', { exact: true }).selectOption('brick');
    await expect(here).not.toBeChecked();
    await here.check();
    await expect(page.getByRole('radio', { name: 'Передняя' })).toHaveAttribute('aria-checked', 'true');
    await expect(here).toBeChecked();
    await expect(page.getByLabel('Материал стены', { exact: true })).toHaveValue('brick');
    // комната повернулась: глубина и ширина поменялись местами
    await page.getByRole('button', { name: /Назад/ }).last().click();
    await expect(page.getByLabel('Глубина', { exact: true })).toHaveValue('4');
    await expect(page.getByLabel('Ширина', { exact: true })).toHaveValue('5');
    // стену с колонками уже предлагали выбрать — теперь она выделена и на шаге «Размеры»
    await expect(page.locator('svg.plan:visible .plan__front')).toHaveCount(1);
    await expect(page.locator('#room-depth-hint')).toHaveText('от стены с колонками до противоположной');
  });

  test('061: в списках материалов — только подходящие поверхности', async ({ page }) => {
    await page.goto('/#room');
    await startManualRoom(page);
    await page.getByLabel('Глубина', { exact: true }).fill('5');
    await page.getByLabel('Ширина', { exact: true }).fill('4');
    await page.getByLabel('Высота', { exact: true }).fill('2,5');
    await page.getByRole('button', { name: /Далее/ }).click();
    const names = (label: string) => page.getByLabel(label, { exact: true }).locator('option').allTextContents();
    const walls = await names('Материал стены');
    for (const no of ['Окно (стекло)', 'Натяжной потолок (ПВХ)', 'Подвесной акустический потолок', 'Паркет/ламинат на бетоне', 'Ковёр тонкий на бетоне', 'Плотные шторы в складку']) expect(walls).not.toContain(no);
    for (const yes of ['Штукатурка по бетону/кирпичу', 'Кирпич без отделки', 'Гипсокартон на каркасе']) expect(walls).toContain(yes);
    await page.getByRole('button', { name: /Далее/ }).click();
    const floor = await names('Материал пола');
    const ceiling = await names('Материал потолка');
    for (const no of ['Натяжной потолок (ПВХ)', 'Кирпич без отделки', 'Окно (стекло)']) expect(floor).not.toContain(no);
    for (const yes of ['Паркет/ламинат на бетоне', 'Линолеум на бетоне', 'Ковёр толстый на подложке']) expect(floor).toContain(yes);
    for (const no of ['Паркет/ламинат на бетоне', 'Деревянный пол на лагах', 'Линолеум на бетоне', 'Ковёр тонкий на бетоне', 'Керамическая плитка']) expect(ceiling).not.toContain(no);
    for (const yes of ['Натяжной потолок (ПВХ)', 'Подвесной акустический потолок', 'Бетон окрашенный']) expect(ceiling).toContain(yes);
  });
});

const before = (page: Page, text: string) =>
  page.locator('summary:visible').filter({ hasText: text }).first().evaluate((el) => getComputedStyle(el, '::before').content);

test('061: границы поиска — полные подписи, проверка на этом же экране, «Сохранить» закрывает подэкран', async ({ page }) => {
  await page.goto('/#placement');
  await showDetail(page, 'Границы поиска');
  const dialog = page.getByRole('dialog', { name: 'Границы поиска', exact: true });
  await expect(dialog.getByText('Место прослушивания всей системы')).toBeVisible();
  const front = dialog.getByLabel('Расстояние от передней стены с колонками до слушателя', { exact: true });
  const back = dialog.getByLabel('Расстояние от задней стены до слушателя', { exact: true });
  // комната 5 м: в проекте хранится расстояние от передней стены, показано — от задней
  await expect(front).toHaveValue('1,5');
  await expect(back).toHaveValue('0,6');
  const save = dialog.getByRole('button', { name: 'Сохранить', exact: true });
  await expect(save).toBeEnabled();
  // 1 м от передней и 1 м от задней — допустимо: между границами три метра
  await front.fill('1');
  await back.fill('1');
  await back.blur();
  await draftSaved(page, 'зона слушателя 1…4 м', (d) => d.constraints.listenerMinX === 1 && d.constraints.listenerMaxX === 4);
  await expect(dialog.locator('.note--warn')).toHaveCount(0);
  // границы сходятся — ошибка сразу здесь, «Сохранить» и подбор недоступны
  await back.fill('4');
  await back.blur();
  await expect(dialog.locator('.note--warn')).toContainText('Между границами не остаётся места для слушателя');
  await expect(save).toBeDisabled();
  await closeDetails(page);
  const run = page.getByRole('button', { name: 'Подобрать расстановку' });
  await expect(run).toBeDisabled();
  await expect(page.getByRole('alert').filter({ hasText: 'Проверьте «Границы поиска»' })).toBeVisible();
  // исправили — «Сохранить» возвращает на экран, подбор доступен
  await showDetail(page, 'Границы поиска');
  await back.fill('0,6');
  await back.blur();
  await expect(save).toBeEnabled();
  await save.click();
  await expect(dialog).toBeHidden();
  await expect(run).toBeEnabled();
});

test('061: цель и оборудование — «Сохранить» внизу; фаза сабвуфера переключается; пометки «опционально» и про уровень', async ({ page }) => {
  await page.goto('/#placement');
  await showDetail(page, 'Система и цель подбора', 'Цель и точность');
  const goal = page.getByRole('dialog', { name: 'Цель и точность', exact: true });
  await page.getByRole('combobox', { name: 'Что искать' }).selectOption('flat');
  await goal.getByRole('button', { name: 'Сохранить', exact: true }).click();
  await expect(goal).toBeHidden();
  // вернулись на «Система и цель подбора»: выбор цели сохранён
  await expect(page.locator('.setting-link:visible').filter({ hasText: 'Цель и точность' })).toContainText('Ровный бас');
  await draftSaved(page, 'цель «Ровный бас»', (d) => d.constraints.objective?.id === 'flat');

  await page.locator('.setting-link:visible').filter({ hasText: 'Оборудование' }).click();
  const gear = page.getByRole('dialog', { name: 'Оборудование', exact: true });
  await expect(gear.locator('summary').filter({ hasText: 'Спад по паспорту' })).toHaveText('Спад по паспорту · опционально');
  await gear.locator('summary').filter({ hasText: 'Регулировки сабвуфера' }).click();
  const phase = gear.getByRole('radiogroup', { name: 'Фаза (сабвуфер 1)' });
  for (const [label, mode] of [['Плавно 0–180°', 'continuous'], ['Нет', 'none'], ['0–360° (DSP)', 'full'], ['0 / 180°', 'polarity']] as const) {
    await phase.getByRole('radio', { name: label, exact: true }).click();
    await expect(phase.getByRole('radio', { name: label, exact: true })).toHaveAttribute('aria-checked', 'true');
    await draftSaved(page, `фаза сабвуфера: ${mode}`, (d) => d.sources.find((s) => s.id === 'sub1')?.phaseMode === mode);
  }
  await expect(gear.getByText('Уровень (громкость) сабвуфера регулируется')).toBeVisible();
  await expect(gear.getByText(/в пределах ±6 дБ/)).toBeVisible();
  await gear.getByRole('button', { name: 'Сохранить', exact: true }).click();
  await expect(gear).toBeHidden();
});

test('061: у свёрнутого блока — «+», у раскрытого — «−», и у блока внутри раскрытого тоже', async ({ page }) => {
  await page.goto('/#placement');
  await page.getByRole('button', { name: 'Подобрать расстановку' }).click();
  const outer = page.locator('summary:visible').filter({ hasText: 'Подробности подбора' }).first();
  await expect(outer).toBeVisible({ timeout: 30_000 });
  expect(await before(page, 'Подробности подбора')).toBe('"+"');
  await outer.click();
  expect(await before(page, 'Подробности подбора')).toBe('"−"');
  // вложенный блок свёрнут внутри раскрытого: у него «+», а не «−»
  expect(await before(page, 'Как считается')).toBe('"+"');
  await page.locator('summary:visible').filter({ hasText: 'Как считается' }).click();
  expect(await before(page, 'Как считается')).toBe('"−"');
});

test('061: «Настройка» — одна кнопка подбирает и применяет; прежние настройки можно вернуть', async ({ page }) => {
  await page.goto('/#tuning/sub');
  await expect(page.getByRole('button', { name: 'Применить', exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: 'Подобрать и применить' }).click();
  await expect(page.locator('.tuning-result')).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText('Найденные настройки применены.')).toBeVisible();
  const cells = (await page.locator('.tuning-result tbody tr').first().locator('td').allTextContents())
    .map((t) => (t.trim() === '—' ? null : Number(t.replace(',', '.').replace(/[^\d.+-]/g, ''))));
  const tuned = (d: { current: { subSettings: Record<string, { delayMs: number; phaseDeg: number; gainDb: number }> } }) => {
    const v = d.current.subSettings.sub1;
    return !!v && [v.delayMs, v.phaseDeg, v.gainDb].every((x, i) => cells[i] == null || Math.abs(x - cells[i]!) <= (i === 1 ? 0.5 : 0.05));
  };
  await draftSaved(page, 'подобранные настройки применены без второй кнопки', tuned);
  await page.getByRole('button', { name: 'Вернуть прежние' }).click();
  await expect(page.getByText('Прежние настройки возвращены.')).toBeVisible();
  await draftSaved(page, 'прежние настройки сабвуфера возвращены', (d) => !tuned(d));
});
