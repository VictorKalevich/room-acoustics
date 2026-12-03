import { showDetail, closeDetails } from './helpers';
import { test, expect } from '@playwright/test';
import { EMPTY_STATE, draftSaved, errlog, finishRoomSteps, roomOnlyState, scanToSteps } from './helpers';

// Сквозные сценарии quickstart.md в эмуляции iPhone.
// Перед запуском: npm run fixtures (создаёт tests/fixtures/out/sample-room.obj).

test('US1: моды по ручным размерам', async ({ page }) => {
  await page.goto('/#room/size');
  // размеры отличаются от сохранённых 5 × 4 × 2,5 м: моды — по введённым
  await page.getByLabel('Глубина', { exact: true }).fill('6');
  await page.getByLabel('Ширина', { exact: true }).fill('4,5');
  await page.getByLabel('Высота', { exact: true }).fill('3');
  await page.getByRole('button', { name: 'Анализ', exact: true }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Сохранить', exact: true }).click();
  await page.getByRole('navigation', { name: 'Раздел анализа' }).getByRole('button', { name: 'Моды', exact: true }).click();
  const rows = page.locator('.modes-table tbody tr');
  await expect(rows.nth(0)).toContainText('28,6');
  await expect(rows.nth(1)).toContainText('38,1');
  await expect(rows.nth(2)).toContainText('47,7');
  await showDetail(page, 'Пропорции');
  await expect(page.getByText('Глубина ≈ 2 × высота')).toBeVisible();
});

test('US2: подбор расстановки за ≤ 10 с, лучший не хуже базового', async ({ page }) => {
  await page.goto('/#placement');
  await closeDetails(page);
  // 065: время подбора — от нажатия, без подготовки страницы (WebKit на CI)
  const t0 = Date.now();
  await page.getByRole('button', { name: 'Подобрать расстановку' }).click();
  await showDetail(page, 'Оценка варианта');
  await expect(page.locator('.score__value')).toBeVisible({ timeout: 10_000 });
  expect(Date.now() - t0).toBeLessThan(10_000);
  await expect(page.getByRole('tab')).toHaveCount(4);
  // 060: цель нового проекта — «Меньше провалов»: сравнение с базовой — по этой цели
  await expect(page.locator('.score__delta')).toContainText(/лучше базовой|как базовая/);
});

test.describe('скан с нового проекта', () => {
  test.use({ storageState: EMPTY_STATE });

  test('US3: загрузка скана и распознавание размеров', async ({ page }) => {
    await page.goto('/#room');
    // 022: скан ведёт в те же шаги, что и ручной ввод; размеры — из скана
    await scanToSteps(page, 'tests/fixtures/out/sample-room.obj');
    await expect(page.getByLabel('Глубина', { exact: true })).toHaveValue('5');
    await expect(page.getByLabel('Ширина', { exact: true })).toHaveValue('4');
    await expect(page.getByLabel('Высота', { exact: true })).toHaveValue('2,5');
    await finishRoomSteps(page);
    await expect(page.locator('.topbar__room')).toContainText('5,00 × 4,00 × 2,50');
    await expect(page.getByTestId('scan-summary')).toContainText('sample-room.obj');
  });

  test('003: скан с коридором — найдены арка и коридор', async ({ page }) => {
    await page.goto('/#room');
    await scanToSteps(page, 'tests/fixtures/out/sample-corridor.obj');
    await finishRoomSteps(page);
    await expect(page.locator('.topbar__room')).toContainText(/5,00 × (3,99|4,00)/);
    await expect(page.getByTestId('scan-summary')).toContainText('коридоров и ниш — 1');
    // 022: «Поправить границы комнаты» — в группе «Изменить комнату»
    await page.getByRole('button', { name: 'Поправить границы комнаты' }).click();
    await expect(page.locator('.layout-editor')).toBeVisible();
    await expect(page.getByText(/Коридор за .* стеной/)).toBeVisible();
    await page.getByRole('button', { name: 'Применить размеры' }).click();
    await expect(page.locator('.topbar__room')).toContainText(/5,00 × (3,99|4,00)/);
    await expect(page.getByTestId('scan-summary')).toContainText('коридоров и ниш — 1');
  });
});

test('US3: неподдерживаемый файл — понятная ошибка', async ({ page }) => {
  await page.goto('/#room');
  await showDetail(page, 'Скан и 3D-модель');
  await page.setInputFiles('#scan-file', { name: 'scan.txt', mimeType: 'text/plain', buffer: Buffer.from('hello') });
  await expect(page.locator('.note--warn')).toContainText(/OBJ|поверхност/);
});

test('US4: толстый ковёр уменьшает RT60', async ({ page }) => {
  await page.goto('/#room');
  await showDetail(page, 'Реверберация');
  const rt = page.locator('.stat__value:visible').first();
  const before = Number((await rt.textContent())!.replace(',', '.').replace(/[^\d.]/g, ''));
  await closeDetails(page);
  // материал пола — в конструкторе, шаг «Пол и потолок» (019)
  await page.getByRole('button', { name: 'Конструктор комнаты' }).click();
  await page.getByRole('navigation', { name: 'Шаги конструктора' }).getByRole('button', { name: /Пол и потолок/ }).click();
  await page.getByLabel('Материал пола', { exact: true }).selectOption('carpet-thick');
  // 021: в расчёты правка попадает после «Сохранить»
  await page.getByRole('button', { name: 'Сохранить', exact: true }).click();
  await page.getByRole('button', { name: /Обзор комнаты/ }).click();
  await showDetail(page, 'Реверберация');
  await expect(async () => {
    const after = Number((await rt.textContent())!.replace(',', '.').replace(/[^\d.]/g, ''));
    expect(after).toBeLessThan(before);
  }).toPass();
});

test('002 US1: ручной режим — карта мест слушателя и «Сесть сюда»', async ({ page }) => {
  await page.goto('/#manual');
  await showDetail(page, 'Лучшие места');
  await expect(page.locator('.best-list li')).toHaveCount(3, { timeout: 15_000 });
  const first = page.locator('.best-list li').first();
  const [x, y] = /([\d,]+) м от передней, ([\d,]+) м от левой/.exec((await first.textContent())!)!.slice(1).map((v) => Number(v.replace(',', '.')));
  const at = (d: { current: { listener: { x: number; y: number } } }) => Math.abs(d.current.listener.x - x) < 0.006 && Math.abs(d.current.listener.y - y) < 0.006;
  await draftSaved(page, 'место слушателя до выбора', (d) => !at(d));
  await first.getByRole('button', { name: 'Сесть сюда' }).click();
  // слушатель пересел в выбранную точку карты, и это записано в проект
  await draftSaved(page, `слушатель в точке ${x}; ${y}`, at);
});

test('002 US2: карта мест сабвуфера', async ({ page }) => {
  await page.goto('/#manual');
  await page.getByRole('radio', { name: 'Место сабвуфера' }).click();
  await showDetail(page, 'Лучшие места');
  await expect(page.locator('.best-list li').first().getByRole('button', { name: 'Поставить сюда' })).toBeVisible({ timeout: 15_000 });
});

test('002 US3/US5: настройка сабвуфера и эквалайзер', async ({ page }) => {
  await page.goto('/#tuning/sub');
  await page.getByRole('button', { name: 'Подобрать и применить' }).click();
  await expect(page.locator('.tuning-result')).toBeVisible({ timeout: 15_000 });
  // подобранные задержка, фаза и уровень (из тех, что регулируются) — как в таблице результата
  const cells = (await page.locator('.tuning-result tbody tr').first().locator('td').allTextContents())
    .map((t) => (t.trim() === '—' ? null : Number(t.replace(',', '.').replace(/[^\d.+-]/g, ''))));
  expect(cells.some((v) => v != null)).toBe(true);
  const tuned = (d: { current: { subSettings: Record<string, { delayMs: number; phaseDeg: number; gainDb: number }> } }) => {
    const v = d.current.subSettings.sub1;
    return !!v && [v.delayMs, v.phaseDeg, v.gainDb].every((x, i) => cells[i] == null || Math.abs(x - cells[i]!) <= (i === 1 ? 0.5 : 0.05));
  };
  // 061: найденное применяется сразу, второй кнопки нет
  await expect(page.getByText('Найденные настройки применены.')).toBeVisible();
  await draftSaved(page, 'подобранные настройки сабвуфера', tuned);
  await page.getByRole('navigation', { name: 'Раздел настройки' }).getByRole('button', { name: /Эквалайзер/ }).click();
  await page.getByRole('button', { name: 'Рассчитать фильтры' }).click();
  await expect(page.locator('#eq-apo')).toHaveValue(/Filter 1: ON PK/);
  // экспорт в CamillaDSP: микшер на сабвуфер, эквалайзер, настройки сабвуфера
  await showDetail(page, 'Экспорт');
  await page.getByRole('radio', { name: 'Camilla' }).click();
  const yml = page.locator('#eq-camilla');
  await expect(yml).toHaveValue(/mixers:\n {2}room_acoustics_2to3:/);
  await expect(yml).toHaveValue(/type: Peaking/);
  await expect(yml).toHaveValue(/pipeline:\n {2}- type: Mixer/);
});

test('002 US8: импорт замера REW', async ({ page }) => {
  await page.goto('/#measure/compare');
  const lines = ['* REW export', ...Array.from({ length: 300 }, (_, i) => { const f = 10 * Math.pow(2, i / 48); return `${f.toFixed(3)} ${(80 + 6 * Math.sin(f / 7)).toFixed(2)} 0`; })];
  await page.setInputFiles('#rew-file', { name: 'rew.txt', mimeType: 'text/plain', buffer: Buffer.from(lines.join('\n')) });
  await expect(page.getByText(/Расхождение модели и замера/)).toBeVisible();
  await page.getByRole('button', { name: 'Подстроить модель' }).click();
  await expect(page.getByText(/Затухание мод ×/)).toBeVisible({ timeout: 20_000 });
});

test('003: коридор за аркой — моды системы и волновая модель', async ({ page }) => {
  await page.goto('/#room/size');
  await page.getByRole('button', { name: 'Добавить коридор' }).click();
  await expect(page.locator('svg.plan:visible .plan__ext').first()).toBeVisible();
  // 021: уход из конструктора с несохранённым коридором — вопрос; «Сохранить» сохраняет и переходит
  await page.getByRole('button', { name: 'Анализ', exact: true }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Сохранить', exact: true }).click();
  await page.getByRole('navigation', { name: 'Раздел анализа' }).getByRole('button', { name: 'Моды', exact: true }).click();
  await expect(page.locator('.sysmodes-table tbody tr').first()).toBeVisible({ timeout: 30_000 });
  await page.getByRole('button', { name: 'Расстановка' }).click();
  await closeDetails(page);
  await page.getByRole('radio', { name: 'Вручную' }).click();
  await showDetail(page, 'Лучшие места');
  await expect(page.locator('.best-list li').first()).toBeVisible({ timeout: 40_000 });
  await expect(page.locator('.model-tag').first()).toContainText('волновая');
});

test('версия приложения видна в «О приложении» (024: больше не повторяется на «Проектах»)', async ({ page }) => {
  await page.goto('/#about');
  await expect(page.locator('.app-version')).toContainText(/Версия от .*\(\w+\)/);
});

test('004: экран 3D — поле, способы показа, порог и срез', async ({ page }) => {
  await page.goto('/#field');
  await expect(page.locator('.field3d')).toBeVisible();
  await page.getByText('Частота и отображение', { exact: true }).click();
  const picks = page.locator('.freq-picks [role="radio"]');
  await expect(picks.and(page.locator('[aria-checked="true"]'))).toHaveCount(1, { timeout: 15_000 });
  // поле самой низкой моды посчитано и показано (а не просто ещё не начат расчёт)
  const f1 = (await picks.first().textContent())!.match(/\d+,\d/)![0];
  await expect(page.locator('.field-shown')).toHaveText(`Показано: ${f1} Гц`, { timeout: 30_000 });
  // одна частота: кнопка выбирает её (выбрана ровно одна), подпись — что показано
  const second = picks.nth(1);
  const f2 = (await second.textContent())!.match(/\d+,\d/)![0];
  await second.click();
  await expect(picks.and(page.locator('[aria-checked="true"]'))).toHaveCount(1);
  await expect(page.locator('.field-shown')).toContainText(`Показано: ${f2} Гц`, { timeout: 30_000 });
  // вернуться к первой — уже посчитана: показывается сразу, раньше задержки запуска расчёта (300 мс)
  await picks.first().click();
  await expect(page.locator('.field-shown')).toHaveText(`Показано: ${f1} Гц`, { timeout: 250 });
  await expect(page.locator('.field3d__busy')).toHaveCount(0);
  // ползунок: любая частота, между модами
  await page.locator('#field-slider').fill('500');
  await expect(page.locator('.field-shown')).not.toContainText(f2, { timeout: 30_000 });
  await page.getByRole('radio', { name: 'Полоса' }).click();
  await expect(page.locator('.field-shown')).toHaveText('Показано: полоса 40–60 Гц', { timeout: 30_000 });
  // порог: при ±3 без цвета остаётся меньше клеток среза, чем при ±6 по умолчанию; шкала — до ±15 дБ вместо ±18
  const cells = page.locator('.plan__field rect');
  await showDetail(page, 'Срез сверху');
  await expect(cells.first()).toBeVisible();
  await closeDetails(page);
  const at6 = await cells.count();
  await expect(page.locator('.field-legend')).toContainText('+18 дБ');
  await page.getByRole('radio', { name: '±3' }).click();
  await expect(page.getByRole('radio', { name: '±3' })).toHaveAttribute('aria-checked', 'true');
  await expect(page.locator('.field-legend')).toContainText('−15');
  await expect(page.locator('.field-legend')).toContainText('+15 дБ');
  await expect.poll(() => cells.count()).toBeGreaterThan(at6);
  await page.getByRole('navigation', { name: 'Раздел анализа' }).getByRole('button', { name: 'Моды', exact: true }).click();
  await showDetail(page, 'Все моды');
  await expect(page.locator('.modes-table')).toBeVisible();
  await closeDetails(page);
  await page.getByRole('button', { name: 'Открыть меню' }).click();
  await page.locator('.drawer__item', { hasText: 'Проекты' }).click();
  await expect(page.locator('#pname')).toBeVisible();
});

test('005: меню слева открывает новые разделы', async ({ page }) => {
  await page.goto('/#room');
  for (const [item, check] of [
    ['Измерения', '.screen >> text=Замер свипом'],
    ['Отчёт', '.report__title'],
    ['Проекты', '#pname'],
    ['Помощник и словарь', 'text=Словарь терминов'],
    ['О приложении', '.app-version'],
  ] as const) {
    await page.getByRole('button', { name: 'Открыть меню' }).click();
    await page.locator('.drawer__item', { has: page.locator('.drawer__label', { hasText: new RegExp(`^${item}$`) }) }).click();
    await expect(page.locator(check).first()).toBeVisible({ timeout: 15_000 });
  }
});

test('005: обзор — оценка, проблемы, затухание мод', async ({ page }) => {
  await page.goto('/#overview');
  const ring = page.getByRole('img', { name: /^Оценка \d+ из 100$/ });
  await expect(ring).toBeVisible();
  const score = Number(/Оценка (\d+)/.exec((await ring.getAttribute('aria-label'))!)![1]);
  expect(score).toBeLessThanOrEqual(100);
  await expect(page.locator('.score-ring__num')).toHaveText(String(score));
  // подоценки — числа 0–100; проблемы — с важностью и названием
  const subs = (await page.locator('.subscores__val').allTextContents()).map(Number);
  expect(subs).toHaveLength(5);
  expect(subs.every((v) => v >= 0 && v <= 100)).toBe(true);
  const problems = page.locator('.problems li');
  await expect(problems.first()).toBeVisible();
  for (const p of await problems.all()) {
    await expect(p.locator('.sev')).toHaveText(/\S/);
    await expect(p.locator('.problem__head strong')).toHaveText(/\S/);
  }
  await expect(page.locator('.decay-chart__pt').first()).toBeAttached();
});

test('005: тон моды и мини-плеер', async ({ page }) => {
  await page.goto('/#analysis');
  test.skip(!await page.evaluate(() => typeof AudioContext !== 'undefined'), 'Web Audio unavailable in this browser build (Windows WebKit).');
  await page.getByRole('navigation', { name: 'Раздел анализа' }).getByRole('button', { name: 'Моды', exact: true }).click();
  await showDetail(page, 'Все моды');
  await page.locator('.modes-table .play-btn').first().click();
  await expect(page.locator('.miniplayer')).toBeVisible();
  await page.locator('.miniplayer').getByRole('button', { name: 'Стоп' }).click();
  await expect(page.locator('.miniplayer')).toHaveCount(0);
});

test('005: план обработки, скос потолка и помощник', async ({ page }) => {
  await page.goto('/#tuning/treatment');
  await page.getByRole('button', { name: 'Предложить план' }).click();
  await expect(page.locator('.treat-compare')).toBeVisible();
  await expect(page.locator('.plan__treat').first()).toBeAttached();
  await page.goto('/#room/floor');
  await page.getByText('Есть скос потолка (мансарда)').click();
  await expect(page.locator('.plan__slope').first()).toBeAttached();
  await page.getByRole('button', { name: 'Сохранить', exact: true }).click();
  await page.goto('/#help');
  await page.getByText('Показывать подсказку текущего шага сверху экрана').click();
  await expect(page.locator('.wizard-strip')).toBeVisible();
});

test('аудит: свои фильтры сабвуфера — возможности, подбор, применение', async ({ page }) => {
  await page.goto('/#placement');
  await showDetail(page, 'Система и цель подбора', 'Оборудование');
  await page.getByText('Регулировки сабвуфера').click();
  // 045: выше — блок «Спад по паспорту» с той же разметкой
  const caps = page.locator('details', { has: page.locator(':scope > summary', { hasText: 'Регулировки сабвуфера' }) });
  await caps.locator('.sub-caps').first().getByRole('radio', { name: '4' }).click();
  await page.getByText('Есть all-pass (фазовый) фильтр').first().click();
  await page.goto('/#tuning/sub');
  await showDetail(page, 'Дополнительно: свои PEQ и all-pass для каждого сабвуфера');
  await page.getByRole('button', { name: 'Подобрать и применить фильтры' }).click();
  await expect(page.locator('.subf .stat-row')).toBeVisible({ timeout: 30_000 });
  // подобранные PEQ первого сабвуфера (не больше четырёх) — в проекте после «Применить», а до него — нет
  const peq = (await page.locator('.subf .sub-settings').first().locator('li').allTextContents())
    .filter((t) => t.startsWith('PEQ')).map((t) => Number(/PEQ ([\d,]+) Гц/.exec(t)![1].replace(',', '.')));
  expect(peq.length).toBeGreaterThanOrEqual(1);
  expect(peq.length).toBeLessThanOrEqual(4);
  const applied = (d: { current: { subSettings: Record<string, { peq?: { f: number }[] }> } }) => {
    const got = d.current.subSettings.sub1?.peq ?? [];
    return got.length === peq.length && got.every((b, i) => Math.abs(b.f - peq[i]) <= 0.05);
  };
  // 061: найденные фильтры применяются сразу
  await expect(page.locator('.subf').getByText('Найденные настройки применены.')).toBeVisible();
  await draftSaved(page, 'PEQ сабвуфера применены', applied);
});

test('аудит: синхронизация — открыть файл другого проекта (старый адрес #sync ведёт в «Проекты»)', async ({ page }) => {
  await page.goto('/#sync');
  // файл с другим проектом (минимальный корректный)
  const file = JSON.stringify({ format: 'room-acoustics-project', version: 4, project: { id: 'other', name: 'Дача', updatedAt: '2026-11-01T10:00:00.000Z', room: { depth: 6, width: 4.5, height: 2.7 } } });
  await page.locator('input[accept=".json,application/json"]').setInputFiles({ name: 'dacha.roomacoustics.json', mimeType: 'application/json', buffer: Buffer.from(file) });
  // 024: несохранённый текущий проект — предупреждение перед заменой
  const dialog = page.getByRole('alertdialog');
  await expect(dialog).toContainText('Открыть проект «Дача» из файла?');
  await dialog.getByRole('button', { name: 'Открыть проект' }).click();
  await expect(page.locator('.topbar__room')).toContainText('Дача, 6,00 × 4,50 × 2,70');
});

test.describe('места ещё не выбраны', () => {
  test.use({ storageState: roomOnlyState });

  test('UX: найденный вариант становится текущей расстановкой, другой — по кнопке', async ({ page }) => {
  await page.goto('/#placement');

  await closeDetails(page);
await page.getByRole('button', { name: 'Подобрать расстановку' }).click();
  await showDetail(page, 'Оценка варианта');
  await closeDetails(page);
  await expect(page.getByText('Это текущая расстановка')).toBeVisible({ timeout: 15_000 });
  await closeDetails(page);
  await page.getByRole('tab', { name: 'Вариант 2' }).click();
  await page.getByRole('button', { name: 'Использовать этот вариант' }).click();
  await closeDetails(page);
  await expect(page.getByText('Это текущая расстановка')).toBeVisible();
  await page.getByRole('button', { name: 'Дальше: «Настройка»' }).click();
  await expect(page.locator('.topbar__title')).toHaveText('Настройка');
  });
});

test('UX: предложенный план обработки не меняет расчёты, пока не включён; включённый — виден на всех экранах', async ({ page }) => {
  await page.goto('/#tuning/treatment');
  await page.getByRole('button', { name: 'Предложить план' }).click();
  await expect(page.locator('.treat-compare')).toBeVisible();
  await expect(page.locator('.whatif-strip')).toHaveCount(0);
  await page.getByText('Учесть обработку в расчёте (что если)').click();
  await page.getByRole('button', { name: 'Анализ', exact: true }).click();
  await page.getByRole('navigation', { name: 'Раздел анализа' }).getByRole('button', { name: 'Моды', exact: true }).click();
  await expect(page.locator('.whatif-strip')).toBeVisible();
  await page.locator('.whatif-strip').getByRole('button', { name: 'Без обработки' }).click();
  await expect(page.locator('.whatif-strip')).toHaveCount(0);
});

test('UX: поля выбора не мельче 16 px (иначе Safari увеличивает страницу при касании)', async ({ page }) => {
  const sizes: number[] = [];
  for (const step of ['size', 'walls', 'floor', 'furniture']) {
    await page.goto(`/#room/${step}`);
    await expect(page.locator('.section-nav button.is-on')).toBeVisible();
    sizes.push(...await page.locator('select:visible').evaluateAll((els) => els.map((e) => parseFloat(getComputedStyle(e).fontSize))));
  }
  expect(sizes.length).toBeGreaterThan(3);
  for (const s of sizes) expect(s).toBeGreaterThanOrEqual(16);
});

test('Сообщить о проблеме: ошибка попадает в журнал, отчёт сохраняется с версией, ошибками и проектом', async ({ page }) => {
  await page.goto('/#room');
  await showDetail(page, 'Скан и 3D-модель');
  // неподдерживаемый файл скана — запись в журнале с именем файла
  await showDetail(page, 'Скан и 3D-модель');
  await page.setInputFiles('#scan-file', { name: 'scan.txt', mimeType: 'text/plain', buffer: Buffer.from('hello') });
  await expect(page.getByText(/Неизвестный формат/)).toBeVisible();
  // необработанное исключение страницы
  await page.evaluate(() => { setTimeout(() => { throw new Error('проверка журнала'); }); });
  await expect.poll(async () => (await errlog(page)).some((e) => e.msg.includes('проверка журнала')), { message: 'исключение в журнале' }).toBe(true);
  await closeDetails(page);
  await page.getByRole('button', { name: 'Открыть меню' }).click();
  await page.getByRole('button', { name: /О приложении/ }).click();
  await expect(page.getByTestId('errlog-count')).toHaveText('Записано ошибок: 2.');
  await page.getByText('Последние ошибки', { exact: true }).click();
  await expect(page.locator('.errlog__list li').first()).toContainText('проверка журнала');
  await expect(page.locator('.errlog__list li').nth(1)).toContainText('scan.txt');
  await page.getByLabel('Что случилось (необязательно)').fill('Странный бас');
  const dl = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Сохранить отчёт' }).click();
  const file = await dl;
  expect(file.suggestedFilename()).toMatch(/^room-acoustics-report-\d{4}-\d{2}-\d{2}-\d{4}\.json$/);
  const rep = JSON.parse(await (await import('node:fs/promises')).readFile((await file.path())!, 'utf8'));
  expect(rep.kind).toBe('room-acoustics-report');
  expect(rep.note).toBe('Странный бас');
  expect(rep.errors.length).toBe(2);
  expect(rep.device.userAgent).toContain('iPhone');
  expect(rep.project.project.room.depth).toBeGreaterThan(0);
  await page.getByRole('button', { name: 'Очистить журнал' }).click();
  await expect(page.getByTestId('errlog-count')).toHaveText('Ошибок пока не записано.');
});

test('До и после: второй замер сравнивается с первым, история переживает перезапуск', async ({ page }) => {
  const rew = (peak: number) => Buffer.from(['* REW export', ...Array.from({ length: 300 }, (_, i) => {
    const f = 10 * Math.pow(2, i / 48);
    const db = 80 + peak * Math.exp(-0.5 * (Math.log2(f / 45) / 0.08) ** 2) - 10 * Math.exp(-0.5 * (Math.log2(f / 90) / 0.06) ** 2);
    return `${f.toFixed(3)} ${db.toFixed(2)} 0`;
  })].join('\n'));
  await page.goto('/#measure/compare');
  await page.setInputFiles('#rew-file', { name: 'do.txt', mimeType: 'text/plain', buffer: rew(12) });
  await expect(page.getByText('do.txt')).toBeVisible();
  await expect(page.getByTestId('measure-compare')).toHaveCount(0);
  await page.setInputFiles('#rew-file', { name: 'posle.txt', mimeType: 'text/plain', buffer: rew(3) });
  const cmp = page.getByTestId('measure-compare');
  await expect(cmp).toBeVisible();
  await expect(cmp).toContainText('Сравнение с прошлым замером: do.txt');
  await expect(cmp).toContainText(/Стало ровнее на \d+,\d дБ/);
  await expect(cmp.locator('tbody tr')).toHaveCount(3);
  await draftSaved(page, 'второй замер и первый в истории', (d) => d.current.measurement?.name === 'posle.txt' && !!d.current.history?.some((m) => m.name === 'do.txt'));
  await page.reload();
  await expect(page.getByTestId('measure-compare')).toContainText(/Стало ровнее/);
  await page.getByRole('button', { name: 'Забыть прошлые замеры' }).click();
  // историю удаляет только подтверждение
  const sheet = page.getByRole('alertdialog');
  await expect(sheet).toContainText('Прошлые замеры этой расстановки (1) будут удалены');
  await sheet.getByRole('button', { name: 'Забыть', exact: true }).click();
  await expect(page.getByTestId('measure-compare')).toHaveCount(0);
});

test('009: карта звука в автоподборе обновляется при смене варианта, слои карты и осей включаются над планом', async ({ page }) => {
  await page.goto('/#placement');

  await closeDetails(page);
await page.getByRole('button', { name: 'Подобрать расстановку' }).click();
  await showDetail(page, 'Оценка варианта');
  await expect(page.locator('.score__value').first()).toBeVisible({ timeout: 30_000 });
  const heat = page.locator('.panel--hero .plan__heat rect');
  await expect.poll(() => heat.count(), { timeout: 20_000 }).toBeGreaterThan(100);
  const fillsOf = () => heat.evaluateAll((els) => els.slice(0, 400).map((e) => e.getAttribute('fill')).join());
  const v1 = await fillsOf();
  await closeDetails(page);
  await page.getByRole('tab', { name: 'Вариант 2' }).click();
  await expect.poll(fillsOf, { timeout: 20_000 }).not.toBe(v1);
  // карта места сабвуфера для этого варианта
  await closeDetails(page);
  await page.getByText('Отображение карты', { exact: true }).click();
  await page.getByRole('radio', { name: 'Место сабвуфера' }).click();
  await expect.poll(() => heat.count(), { timeout: 20_000 }).toBeGreaterThan(100);
  // выключить карту, включить оси: 3 линии по длине и 3 по ширине
  await closeDetails(page);
  await page.getByRole('button', { name: 'Карта звука' }).click();
  await expect(page.getByRole('button', { name: 'Карта звука' })).toHaveAttribute('aria-pressed', 'false');
  await expect(heat).toHaveCount(0);
  // выключена только окраска и её шкала: «Карта для» и пояснение под ним остаются и работают
  const hero = page.locator('.panel--hero');
  await expect(hero.locator('.heat-legend')).toHaveCount(0);
  await expect(hero.getByRole('radiogroup', { name: 'Карта для' })).toBeVisible();
  await expect(hero.getByRole('radio', { name: 'Место сабвуфера' })).toHaveAttribute('aria-checked', 'true');
  await expect(hero.locator('.map-help__line')).toContainText('Ищем место для сабвуфера');
  await expect(hero.getByText('Что показывает карта')).toBeVisible();
  await hero.getByRole('radio', { name: 'Место слушателя' }).click();
  await expect(hero.locator('.map-help__line')).toContainText('куда сесть');
  await expect(heat).toHaveCount(0);
  await page.getByRole('button', { name: 'Оси комнаты' }).click();
  await expect(page.locator('.panel--hero svg.plan .plan__axis')).toHaveCount(6);
  await expect(page.locator('.panel--hero svg.plan .plan__axis.is-mid')).toHaveCount(2);
  // выбор запоминается: в ручном режиме оси включены, карта выключена
  await closeDetails(page);
  await page.getByRole('radio', { name: 'Вручную' }).click();
  await page.getByText('Отображение карты', { exact: true }).click();
  // (вертикальная линия нулевой ширины для Playwright «невидима» — проверяем количество)
  await expect(page.locator('svg.plan .plan__axis')).toHaveCount(6);
  await expect(page.locator('svg.plan .plan__heat rect')).toHaveCount(0);
  // в ручном режиме при выключенной окраске выбор места, слой карты и пояснения тоже видны
  await expect(page.locator('.heat-legend')).toHaveCount(0);
  await expect(page.getByRole('radiogroup', { name: 'Что ищем' })).toBeVisible();
  await expect(page.locator('.map-help__line')).toBeVisible();
  await expect(page.getByRole('radiogroup', { name: 'Слой карты' })).toBeVisible();
  await page.getByRole('radio', { name: 'Устойчивость' }).click();
  await expect(page.getByText(/Устойчивость: насколько меняется оценка/)).toBeVisible();
  await expect(page.locator('svg.plan .plan__heat rect')).toHaveCount(0);
  await page.getByRole('radio', { name: 'Ровность' }).click();
  await page.getByRole('button', { name: 'Карта звука' }).click();
  await expect.poll(() => page.locator('svg.plan .plan__heat rect').count(), { timeout: 20_000 }).toBeGreaterThan(100);
});

test('046: в режиме «Вручную» карта варианта автоподбора не считается — на правку одна задача карты', async ({ page }) => {
  await page.addInitScript(() => {
    const w = window as unknown as { jobs: string[] };
    w.jobs = [];
    const post = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function (message: unknown, options?: StructuredSerializeOptions | Transferable[]) {
      const type = (message as { type?: string } | null)?.type;
      if (type) w.jobs.push(type);
      return Reflect.apply(post, this, [message, options]);
    };
  });
  const jobs = () => page.evaluate(() => (window as unknown as { jobs: string[] }).jobs.slice());
  await page.goto('/#placement');

  await closeDetails(page);
await page.getByRole('button', { name: 'Подобрать расстановку' }).click();
  await showDetail(page, 'Оценка варианта');
  await expect(page.locator('.score__value').first()).toBeVisible({ timeout: 30_000 });
  await expect.poll(() => page.locator('.panel--hero .plan__heat rect').count(), { timeout: 20_000 }).toBeGreaterThan(100);
  await closeDetails(page);
  await page.getByRole('radio', { name: 'Вручную' }).click();
  await expect.poll(() => page.locator('svg.plan .plan__heat rect').count(), { timeout: 20_000 }).toBeGreaterThan(100);
  await showDetail(page, 'Система и цель подбора', 'Оборудование');
  const from = (await jobs()).length;
  const speakers = page.getByRole('radiogroup', { name: 'Фронтальные колонки' });
  const other = (await speakers.getByRole('radio', { name: 'Одна' }).getAttribute('aria-checked')) === 'true' ? 'Пара' : 'Одна';
  await speakers.getByRole('radio', { name: other }).click();
  // задачи карт уходят после паузы (120 мс и больше): ждём, пока за секунду не уйдёт новых
  let last = -1;
  await expect.poll(async () => {
    const n = (await jobs()).length;
    const quiet = n === last && n > from;
    last = n;
    return quiet;
  }, { intervals: [1000], timeout: 20_000 }).toBe(true);
  expect((await jobs()).slice(from).filter((t) => t === 'listenerMap')).toEqual(['listenerMap']);
});

test('060: цели по каналам, заданное место слушателя, расстояния до источников', async ({ page }) => {
  await page.goto('/#placement');
  await showDetail(page, 'Система и цель подбора', 'Цель и точность');
  const goal = page.getByRole('combobox', { name: 'Что искать' });
  // цель нового проекта — «Меньше провалов», она первая; «Меньше провалов внизу» в списке нет
  await expect(goal).toHaveValue('dips');
  await expect(goal.locator('option')).toHaveText([
    'Меньше провалов', 'Без широких провалов у нижней границы', 'Ровный бас', 'Каналы дополняют друг друга', 'Каналы одинаковые',
    'Глубже низ', 'Без провалов на модах',
  ]);
  await goal.selectOption('complement');
  await closeDetails(page);
  await showDetail(page, 'Границы поиска');
  // «каналы дополняют друг друга» всегда ищет и не по оси комнаты
  const asym = page.getByRole('checkbox', { name: 'Искать и не по оси комнаты' });
  await expect(asym).toBeChecked();
  await expect(asym).toBeDisabled();
  await page.getByRole('radio', { name: 'Задано' }).click();
  await expect(asym).toHaveCount(0);
  await page.getByLabel('Слушатель от стены с колонками').fill('3');
  await page.getByLabel('Слушатель от левой стены').fill('1,5');
  await page.getByLabel('Слушатель от левой стены').blur();
  await draftSaved(page, 'заданное место слушателя и цель', (d) =>
    d.constraints.objective?.id === 'complement' && d.constraints.listenerFixed?.x === 3 && d.constraints.listenerFixed.y === 1.5);
  await closeDetails(page);
  await page.getByRole('button', { name: 'Подобрать расстановку' }).click();
  await showDetail(page, 'Оценка варианта');
  await expect(page.locator('.score__label').first()).toHaveText('Общее у каналов', { timeout: 30_000 });
  await closeDetails(page);
  await showDetail(page, 'Координаты');
  // слушатель — на заданном месте; под таблицей — расстояния до источников и их разница как задержка
  await expect(page.getByText(/До слушателя: левая колонка — \d,\d\d м, правая колонка — \d,\d\d м, сабвуфер 1 — \d,\d\d м\./)).toBeVisible();
  const listener = page.locator('.pos-table tbody tr').last();
  await expect(listener.locator('td').nth(0)).toHaveText('3,00');
  await expect(listener.locator('td').nth(1)).toHaveText('1,50');
  await expect(page.getByText(/Расстояния до источников различаются на \d+ см — это \d+,\d мс задержки/)).toBeVisible();
  await closeDetails(page);
  // «равное расстояние» — флажок в границах поиска, сохраняется в проекте
  await showDetail(page, 'Границы поиска');
  await page.getByRole('checkbox', { name: 'Равное расстояние до колонок и сабвуферов' }).check();
  await draftSaved(page, 'равное расстояние', (d) => d.constraints.equalDistance === true);
});

test('009: цель подбора — без широких провалов внизу и провалы на своих модах', async ({ page }) => {
  await page.goto('/#placement');
  await showDetail(page, 'Система и цель подбора', 'Цель и точность');
  await page.getByRole('combobox', { name: 'Что искать' }).selectOption('wideLow');

  await closeDetails(page);
await page.getByRole('button', { name: 'Подобрать расстановку' }).click();
  await showDetail(page, 'Оценка варианта');
  await expect(page.locator('.score__label').first()).toHaveText('Широкие провалы внизу', { timeout: 30_000 });
  await expect(page.locator('.score').first()).toContainText(/Неровность всей АЧХ \(с пиками\): \d+,\d дБ/);
  // моды: «Свои» начинаются с первых осевых, одну можно снять
  await showDetail(page, 'Система и цель подбора', 'Цель и точность');
  await page.getByRole('combobox', { name: 'Что искать' }).selectOption('modes');
  await expect(page.getByText(/Учитываются: .*\(по глубине\).*\(по ширине\).*\(по высоте\)/)).toBeVisible();
  await page.getByRole('radio', { name: 'Свои' }).click();
  const on = page.locator('.objective .chip.is-on');
  await expect(on).toHaveCount(3);
  await on.first().click();
  await expect(on).toHaveCount(2);
  await expect(page.getByText(/Учитываются: .*\(по ширине\).*\(по высоте\)/)).toBeVisible();
  await expect(page.getByText(/Учитываются: .*по глубине/)).toHaveCount(0);
  await closeDetails(page);
  // результат устарел после смены цели
  await expect(page.getByText(/устарел|изменились/i).first()).toBeVisible();
  // цель — в общем блоке над переключателем: в ручном режиме та же
  await closeDetails(page);
  await page.getByRole('radio', { name: 'Вручную' }).click();
  await expect(page.locator('.setting-link').filter({ has: page.getByText('Система и цель подбора', { exact: true }) })).toContainText('цель: без провалов на модах');
  await showDetail(page, 'Система и цель подбора', 'Цель и точность');
  await expect(page.getByRole('combobox', { name: 'Что искать' })).toHaveValue('modes');
});

test('043: подъём низа — цель подбора, настройки и эквалайзера, хранится в проекте', async ({ page }) => {
  await page.goto('/#placement');
  await showDetail(page, 'Система и цель подбора', 'Цель и точность');
  const rise = page.getByRole('radiogroup', { name: 'Подъём низа' });
  await expect(rise.getByRole('radio', { name: 'Ровно' })).toBeChecked();

  await closeDetails(page);
await page.getByRole('button', { name: 'Подобрать расстановку' }).click();
  await showDetail(page, 'Оценка варианта');
  const legend = page.locator('.legend__item--target').first();
  await expect(legend).toHaveText('без комнаты', { timeout: 30_000 });
  await showDetail(page, 'Система и цель подбора', 'Цель и точность');
  await rise.getByRole('radio', { name: '+6 дБ' }).click();
  await expect(page.locator('.setting-link').filter({ has: page.getByText('Система и цель подбора', { exact: true }) })).toContainText('цель: меньше провалов, подъём низа +6 дБ');
  await closeDetails(page);
  // прежний результат посчитан по ровной цели: устарел, подпись пунктира — прежняя
  await expect(page.getByText('Параметры изменились — результат устарел.').first()).toBeVisible();
  await expect(legend).toHaveText('без комнаты');

  await closeDetails(page);
await page.getByRole('button', { name: 'Пересчитать' }).click();
  await showDetail(page, 'Оценка варианта');
  await expect(legend).toHaveText('цель: подъём низа +6 дБ', { timeout: 30_000 });
  await expect(page.getByText('Параметры изменились — результат устарел.')).toHaveCount(0);
  await draftSaved(page, 'подъём низа +6 дБ', (d) => d.constraints.houseCurve === 6);
  for (const view of ['sub', 'eq']) {
    await page.goto(`/#tuning/${view}`);
    await expect(page.getByText('Цель — подъём низа +6 дБ (меняется в «Расстановка → Система и цель подбора»).').locator('visible=true')).toBeVisible();
  }
  await page.reload();
  // After loading the saved project, use the same navigation as the user.
  // An immediate hash change can precede bootstrap's listener (known 033 limitation).
  await page.getByRole('navigation', { name: 'Разделы', exact: true }).getByRole('button', { name: 'Расстановка', exact: true }).click();
  await showDetail(page, 'Система и цель подбора', 'Цель и точность');
  await expect(page.getByRole('radiogroup', { name: 'Подъём низа' }).getByRole('radio', { name: '+6 дБ' })).toBeChecked();
  await page.getByRole('radiogroup', { name: 'Подъём низа' }).getByRole('radio', { name: 'Ровно' }).click();
  await draftSaved(page, 'ровная цель — без поля', (d) => d.constraints.houseCurve === undefined);
});

test('044: глубже низ — паспорт сабвуфера, строка о низе, устаревший результат, хранится в проекте', async ({ page }) => {
  await page.goto('/#placement');
  await showDetail(page, 'Система и цель подбора', 'Цель и точность');
  await page.getByLabel('Что искать').selectOption('deep');
  await expect(page.getByText('Места, где комната помогает сабвуферу играть ниже')).toBeVisible();
  await expect(page.locator('.setting-link').filter({ has: page.getByText('Система и цель подбора', { exact: true }) })).toContainText('глубже низ');
  // 045: паспорт — в «Системе», под «Диапазоном»
  await expect(page.getByText('Спад сабвуфера цель берёт из паспорта')).toBeVisible();
  await showDetail(page, 'Система и цель подбора', 'Оборудование');
  await page.getByText('Спад по паспорту · опционально', { exact: true }).click();
  const f3 = page.locator('#sub1-f3');
  const f10 = page.locator('#sub1-f10');
  const curve = page.locator('.sub-caps p.muted').filter({ hasText: 'Спад:' });
  await expect(f3).toHaveValue('');
  await expect(curve).toContainText('паспорт не указан');
  await f3.fill('30');
  await f10.fill('27');
  await expect(curve).toContainText('(по двум точкам)');
  await expect(page.locator('#deep-hz')).toHaveValue('27');
  // необязательная точка: пустой ввод — «не указано», без ошибки
  await f3.fill('');
  await expect(page.getByText('Введите число')).toHaveCount(0);
  await expect(curve).toContainText('крутизна — по корпусу');
  await page.getByRole('radiogroup', { name: 'Корпус (сабвуфер 1)' }).getByRole('radio', { name: 'Закрытый' }).click();
  await expect(curve).toContainText('12 дБ на октаву');
  await f3.fill('30');
  await expect(curve).toContainText('(по двум точкам)');

  await closeDetails(page);
await page.getByRole('button', { name: 'Подобрать расстановку' }).click();
  await showDetail(page, 'Оценка варианта');
  const low = page.locator('.score__second').locator('visible=true').filter({ hasText: 'Самый низ:' }).first();
  await expect(low).toContainText('на 27 Гц', { timeout: 30_000 });
  await expect(page.locator('.score__label').locator('visible=true').first()).toHaveText('Глубже низ');
  await showDetail(page, 'Система и цель подбора', 'Цель и точность');
  await page.locator('#deep-hz').fill('25');
  await closeDetails(page);
  await expect(page.getByText('Параметры изменились — результат устарел.').first()).toBeVisible();

  await closeDetails(page);
await page.getByRole('button', { name: 'Пересчитать' }).click();
  await showDetail(page, 'Оценка варианта');
  await expect(low).toContainText('на 25 Гц', { timeout: 30_000 });
  await draftSaved(page, 'паспорт и частота цели', (d) => {
    const p = d.sources.find((s) => s.id === 'sub1')?.passport;
    return d.constraints.objective?.deepHz === 25 && p?.f3 === 30 && p.f10 === 27 && p.box === 'sealed';
  });
  await page.reload();
  await page.goto('/#placement');
  await expect(page.getByLabel('Что искать')).toHaveValue('deep');
  await expect(f10).toHaveValue('27');
  await expect(page.locator('#deep-hz')).toHaveValue('25');
  // пустая частота цели — снова по паспорту
  await showDetail(page, 'Система и цель подбора', 'Цель и точность');
  await page.locator('#deep-hz').fill('');
  await draftSaved(page, 'частота цели по паспорту', (d) => d.constraints.objective?.id === 'deep' && d.constraints.objective.deepHz === undefined);
  await page.locator('#deep-hz').blur();
  await expect(page.locator('#deep-hz')).toHaveValue('27');
});

test('045: график ниже полосы оценки — паспорт колонок без сабвуфера, затенение, паспорт сабвуфера в «Системе», «Глубже низ», хранится в проекте', async ({ page }) => {
  await page.goto('/#placement');
  const shade = page.locator('svg.chart:visible .chart__unscored');
  const unscored = page.locator('.legend__item--unscored').locator('visible=true');
  // колонки без сабвуфера: паспорт колонок — один на все
  await showDetail(page, 'Система и цель подбора', 'Оборудование');
  await page.getByRole('radiogroup', { name: 'Сабвуферы' }).getByRole('radio', { name: 'Нет' }).click();
  await page.getByText('Спад по паспорту · опционально', { exact: true }).click();
  const curve = page.locator('.sub-caps p.muted').filter({ hasText: 'Спад:' });
  await expect(curve).toHaveCount(1);
  await expect(curve).toContainText('паспорт не указан');
  await page.locator('#spk-f3').fill('55');
  await page.locator('#spk-f10').fill('40');
  await expect(curve).toContainText('(по двум точкам)');
  await page.getByRole('radiogroup', { name: 'Корпус (колонки)' }).getByRole('radio', { name: 'Закрытый' }).click();
  await draftSaved(page, 'паспорт колонок', (d) => d.sources.length === 2 && d.sources.every((s) => s.passport?.f3 === 55 && s.passport.f10 === 40 && s.passport.box === 'sealed'));

  await closeDetails(page);
await page.getByRole('button', { name: 'Подобрать расстановку' }).click();
  await showDetail(page, 'Оценка варианта');
  await expect(page.locator('.score__value').first()).toBeVisible({ timeout: 30_000 });
  await showDetail(page, 'АЧХ и сравнение');
  await expect(shade).toHaveCount(1);
  await expect(unscored).toHaveText('не входит в оценку');
  // с сабвуфером блок колонок скрыт, их паспорт хранится; паспорт сабвуфера — там же, в «Системе»
  await showDetail(page, 'Система и цель подбора', 'Оборудование');
  await page.getByRole('radiogroup', { name: 'Сабвуферы' }).getByRole('radio', { name: '1' }).click();
  await expect(page.locator('#spk-f3')).toHaveCount(0);
  await expect(page.locator('#sub1-f3')).toBeVisible();
  await page.locator('[id="Сабвуфер 1-lo"]').fill('30');
  await page.locator('#sub1-f3').fill('30');
  await page.locator('#sub1-f10').fill('27');
  await draftSaved(page, 'паспорт сабвуфера, паспорт колонок хранится', (d) => d.sources.some((s) => s.kind === 'sub' && s.fLow === 30 && s.passport?.f10 === 27)
    && d.sources.filter((s) => s.kind === 'speaker').every((s) => s.passport?.f3 === 55));

  await closeDetails(page);
await page.getByRole('button', { name: /Подобрать расстановку|Пересчитать/ }).click();
  await showDetail(page, 'Оценка варианта');
  await expect(page.getByText('Параметры изменились — результат устарел.')).toHaveCount(0, { timeout: 30_000 });
  await showDetail(page, 'АЧХ и сравнение');
  await expect(shade).toHaveCount(1);
  await expect(page.getByText('График — по цели «Глубже низ»')).toHaveCount(0);
  // «Глубже низ»: график по модели цели, затенение ниже частоты цели
  await showDetail(page, 'Система и цель подбора', 'Цель и точность');
  await page.getByLabel('Что искать').selectOption('deep');

  await closeDetails(page);
await page.getByRole('button', { name: 'Пересчитать' }).click();
  await showDetail(page, 'Оценка варианта');
  await expect(page.locator('.score__second').locator('visible=true').filter({ hasText: 'Самый низ:' }).first()).toContainText('на 27 Гц', { timeout: 30_000 });
  await showDetail(page, 'АЧХ и сравнение');
  await expect(page.getByText('График — по цели «Глубже низ»').locator('visible=true')).toHaveCount(1);
  await showDetail(page, 'АЧХ и сравнение');
  await expect(shade).toHaveCount(1);
  // ручной режим: тот же график текущей расстановки
  await closeDetails(page);
  await page.getByRole('radiogroup', { name: 'Режим расстановки' }).getByRole('radio', { name: 'Вручную' }).click();
  await showDetail(page, 'АЧХ и сравнение');
  await expect(shade).toHaveCount(1);
  await expect(unscored).toHaveText('не входит в оценку');
  await page.reload();
  await page.goto('/#placement');
  await expect(page.locator('#sub1-f10')).toHaveValue('27');
  await showDetail(page, 'АЧХ и сравнение');
  await expect(shade).toHaveCount(1);
  await closeDetails(page);
  await page.getByRole('radiogroup', { name: 'Режим расстановки' }).getByRole('radio', { name: 'Автоподбор' }).click();
  await showDetail(page, 'АЧХ и сравнение');
  await expect(shade).toHaveCount(1);
});

test('011: обработка на планах — только когда учтена; оценка под галочкой; «Удалить все» с подтверждением', async ({ page }) => {
  await page.goto('/#tuning/treatment');
  // блока «Текущая расстановка» больше нет, оценка — в плане обработки и без элементов
  await expect(page.getByRole('heading', { name: 'Текущая расстановка' })).toHaveCount(0);
  await expect(page.locator('.treat-score .score__value')).not.toHaveText('…', { timeout: 20_000 });
  await page.getByRole('button', { name: 'Предложить план' }).click();
  await expect(page.locator('.treat-score')).toContainText('не учтена');
  // галочка выключена: на «Расстановке» элементов обработки нет, в «Настройке» — есть
  expect(await page.locator('svg.plan:visible .plan__treat').count()).toBeGreaterThan(0);
  await page.getByRole('button', { name: 'Расстановка' }).click();
  await closeDetails(page);
  await page.getByRole('radio', { name: 'Вручную' }).click();
  await expect(page.locator('svg.plan:visible .plan__treat')).toHaveCount(0);
  await page.getByRole('button', { name: 'Настройка' }).click();
  await page.getByLabel('Учесть обработку в расчёте').check();
  await expect(page.locator('.treat-score')).toContainText('С обработкой');
  await page.getByRole('button', { name: 'Расстановка' }).click();
  await expect.poll(() => page.locator('svg.plan:visible .plan__treat').count()).toBeGreaterThan(0);
  // удалить всё: сначала отмена, потом подтверждение
  await page.getByRole('button', { name: 'Настройка' }).click();
  await page.getByRole('button', { name: 'Удалить все' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Отмена' }).click();
  await expect(page.getByRole('alertdialog')).toHaveCount(0);
  await expect(page.getByLabel('Учесть обработку в расчёте')).toBeVisible();
  await page.getByRole('button', { name: 'Удалить все' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Удалить все' }).click();
  await expect(page.getByRole('button', { name: 'Предложить план' })).toBeVisible();
  await expect(page.locator('.treat-score')).toContainText('Без акустической обработки');
});

test('012: подсказка к карте «Место слушателя / сабвуфера»; шторка не пропускает касания на страницу', async ({ page, browserName }) => {
  await page.goto('/#placement');
  await closeDetails(page);
  await page.getByRole('radio', { name: 'Вручную' }).click();
  await page.getByText('Отображение карты', { exact: true }).click();
  await expect(page.locator('.map-help__line')).toContainText('куда сесть');
  await expect(page.locator('.map-help__line')).toContainText('Двигайте ⊙');
  await page.getByRole('radio', { name: 'Место сабвуфера' }).click();
  await expect(page.locator('.map-help__line')).toContainText('Двигайте С1');
  await page.getByText('Что показывает карта').click();
  await expect(page.locator('.map-help__mode.is-on')).toContainText('Место сабвуфера');
  // шторка: страница под ней заблокирована, после закрытия — на прежнем месте
  await closeDetails(page);
  await page.getByRole('radio', { name: 'Автоподбор' }).click();

  await closeDetails(page);
await page.getByRole('button', { name: 'Подобрать расстановку' }).click();
  await showDetail(page, 'Оценка варианта');
  await expect(page.locator('.score__value').first()).toBeVisible({ timeout: 20_000 });
  await closeDetails(page);
  // строка сразу под закреплённой шапкой, а не за ней: иначе касание сначала прокрутило бы страницу
  await page.locator('.setting-link:visible').filter({ hasText: 'Оценка варианта' }).evaluate((el) => {
    const header = document.querySelector('.topbar')?.getBoundingClientRect().height ?? 0;
    window.scrollTo(0, el.getBoundingClientRect().top + window.scrollY - header - 24);
  });
  await showDetail(page, 'Оценка варианта');
  // место страницы на момент открытия подэкрана — к нему она должна вернуться
  await expect.poll(() => page.evaluate(() => document.body.style.position)).toBe('fixed');
  const y0 = await page.evaluate(() => -parseFloat(document.body.style.top));
  expect(y0).toBeGreaterThan(0);
  await page.locator('.term:visible').first().click();
  await expect(page.locator('.sheet')).toBeVisible();
  await expect.poll(() => page.evaluate(() => document.body.style.position)).toBe('fixed');
  // Playwright does not implement mouse.wheel for mobile WebKit; both engines still verify lock and restoration.
  if (browserName !== 'webkit') await page.mouse.wheel(0, 800);
  await page.getByRole('button', { name: 'Закрыть', exact: true }).click();
  await expect(page.locator('.sheet')).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => document.body.style.position)).toBe('fixed');
  await closeDetails(page);
  await expect.poll(() => page.evaluate(() => document.body.style.position)).toBe('');
  // страница не прокрутилась колесом (800 px); небольшой сдвиг возможен, если ниже дорисовалась карта
  expect(Math.abs((await page.evaluate(() => window.scrollY)) - y0)).toBeLessThan(60);
});

test('049: общая система сохраняет настройки между режимами; границы поиска только в автоподборе', async ({ page }) => {
  await page.goto('/#placement');
  const card = page.locator('.setting-link').filter({ has: page.getByText('Система и цель подбора', { exact: true }) });
  await expect(card).toContainText('Система и цель подбора');
  const sw = page.getByRole('radiogroup', { name: 'Режим расстановки' });
  expect((await sw.boundingBox())!.y).toBeGreaterThan((await card.boundingBox())!.y);
  await showDetail(page, 'Границы поиска');
  await expect(page.getByText('Только для автоподбора')).toBeVisible();
  await showDetail(page, 'Система и цель подбора', 'Оборудование');
  await page.getByRole('radio', { name: 'Одна', exact: true }).click();
  await closeDetails(page);
  await page.getByRole('radio', { name: 'Вручную' }).click();
  await expect(page.getByText('Только для автоподбора')).toHaveCount(0);
  await expect(page.getByRole('radiogroup', { name: 'Что ищем' })).toBeVisible();
  await showDetail(page, 'Система и цель подбора', 'Оборудование');
  await expect(page.getByRole('radio', { name: 'Одна', exact: true })).toBeChecked();
  await closeDetails(page);
  await draftSaved(page, 'одна колонка', d => d.sources.filter(s => s.kind === 'speaker').length === 1);
  await page.reload();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await showDetail(page, 'Система и цель подбора', 'Оборудование');
  await expect(page.getByRole('radio', { name: 'Одна', exact: true })).toBeChecked();
});

test('014: «Очистить» на экране комнаты; модель комнаты без скана; окно — отступ и ширина; стрелка списков с отступом', async ({ page }) => {
  await page.goto('/#room');
  // без скана — 3D-модель по введённым размерам там, где показывается скан; 021: без упоминаний скана и LiDAR
  await showDetail(page, 'Скан и 3D-модель');
  const model = page.locator('#scan-panel .scan-result');
  await model.scrollIntoViewIfNeeded();
  await expect(model.locator('canvas')).toBeVisible();
  await expect(page.locator('#scan-panel .panel__title')).toHaveText('3D-модель');
  await expect(page.locator('#scan-panel')).not.toContainText(/LiDAR|скан/i);
  // окно: отступ и ширина; при сдвиге ширина сохраняется (019: окна — на шаге «Стены», левая стена)
  await page.goto('/#room/walls');
  await page.getByRole('radio', { name: 'Левая', exact: true }).click();
  await page.getByRole('button', { name: 'Добавить проём', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Окно', exact: true }).click();
  const win = page.locator('.zone-card').filter({ hasText: 'Окно 1' });
  await expect(win).toContainText('от угла у стены с колонками до ближнего края окна');
  await win.getByLabel('Ширина', { exact: true }).fill('1,5');
  await win.getByLabel('Отступ', { exact: true }).fill('0,5');
  await win.getByLabel('Отступ', { exact: true }).blur();
  await expect(win.getByLabel('Ширина', { exact: true })).toHaveValue('1,5');
  // стрелка выпадающего списка: справа такой же отступ, как у текста слева
  const pad = await win.locator('.field__box--select').first().evaluate((el) => { const s = getComputedStyle(el); return [s.paddingLeft, s.paddingRight]; });
  expect(pad[1]).toBe(pad[0]);
  // скос: поля одно под другим (шаг «Пол и потолок»)
  await page.goto('/#room/floor');
  await page.getByText('Есть скос потолка (мансарда)').click();
  const low = await page.getByLabel('Высота у стены').boundingBox();
  const run = await page.getByLabel('Ширина скоса от стены').boundingBox();
  expect(run!.y).toBeGreaterThan(low!.y + low!.height);
  expect(Math.abs(run!.x - low!.x)).toBeLessThan(2);
  await page.goto('/#room/size');
  await page.getByLabel('Глубина', { exact: true }).fill('6');
  await page.getByLabel('Глубина', { exact: true }).blur();
  // 021: до «Сохранить» в расчётах прежняя комната
  await expect(page.locator('.topbar__room')).toContainText('5,00 × 4,00');
  await page.getByRole('button', { name: 'Сохранить', exact: true }).click();
  await expect(page.locator('.topbar__room')).toContainText('6,00 × 4,00');
  // очистить на обзоре: сначала отмена, потом подтверждение
  await page.getByRole('button', { name: /Обзор комнаты/ }).click();
  await page.getByRole('button', { name: 'Очистить' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Отмена' }).click();
  await expect(page.locator('.topbar__room')).toContainText('6,00 × 4,00');
  await page.getByRole('button', { name: 'Очистить' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Очистить' }).click();
  // 021: комнаты снова нет — только «С чего начать», размеры в заголовке не показываются
  await expect(page.locator('.start-card')).toBeVisible();
  await expect(page.locator('.topbar__room')).not.toContainText('×');
  await expect(page.locator('svg.plan:visible')).toHaveCount(0);
  // ручная настройка идёт по шагам: по адресу «Стены» открывается первый шаг
  await page.goto('/#room/walls');
  await expect(page.getByRole('heading', { name: 'Шаг 1 из 4: Размеры' })).toBeVisible();
  // 022: при ручном вводе размеры пустые, «Далее» — после всех трёх
  await expect(page.getByLabel('Глубина', { exact: true })).toHaveValue('');
  await expect(page.getByRole('button', { name: /Далее/ })).toBeDisabled();
  await page.getByLabel('Глубина', { exact: true }).fill('4');
  await page.getByLabel('Ширина', { exact: true }).fill('3');
  await page.getByLabel('Высота', { exact: true }).fill('2,7');
  await page.getByRole('button', { name: /Далее/ }).click();
  await page.getByRole('radio', { name: 'Левая', exact: true }).click();
  await expect(page.locator('.zone-card:visible')).toHaveCount(0);
  await page.getByRole('button', { name: /Далее/ }).click();
  await expect(page.getByLabel('Есть скос потолка (мансарда)')).not.toBeChecked();
});

test('015: отражения от передней и задней стен; экран «Запись голоса» из меню — карта, место, направление, полоса частот, пересчёт при изменении комнаты', async ({ page }) => {
  // «Настройка»: точки отражений теперь и на передней, и на задней стене
  await page.goto('/#tuning/treatment');
  const list = page.locator('.plain-list').first();
  await expect(list).toContainText('передняя стена');
  await expect(list).toContainText('задняя стена');
  // «Запись голоса» — пункт меню слева
  // 022: «Место для записи» — вкладка «Голос» нижней панели
  await page.getByRole('navigation', { name: 'Разделы', exact: true }).getByRole('button', { name: 'Голос' }).click();
  await expect(page.locator('.topbar__title')).toHaveText('Место для записи');
  const plan = page.locator('svg.plan:visible');
  await expect(plan.locator('.plan__heat rect').first()).toBeAttached({ timeout: 20_000 });
  await expect(plan.locator('.plan__singer')).toHaveCount(1);
  await showDetail(page, 'Показатели и спектр');
  await expect(page.locator('.score__value:visible').first()).not.toHaveText('…');
  await closeDetails(page);
  await expect(page.getByText(/^Лицом /)).toBeVisible();
  // поворот меняет направление
  const before = await page.getByText(/^Лицом /).textContent();
  await page.getByRole('button', { name: 'Правее ↻' }).click();
  await page.getByRole('button', { name: 'Правее ↻' }).click();
  await expect(page.getByText(/^Лицом /)).not.toHaveText(before!);
  // своя полоса частот, сброс к 80–12 000
  await showDetail(page, 'Микрофон и голос');
  await page.getByLabel('Нижняя частота').fill('300');
  await page.getByLabel('Верхняя частота').fill('3000');
  await showDetail(page, 'Показатели и спектр');
  await expect(page.getByText(/300–3.?000 Гц, полосы 1\/6 октавы/)).toBeVisible();
  await showDetail(page, 'Микрофон и голос');
  await page.getByRole('button', { name: 'Вернуть 80–12 000 Гц' }).click();
  await expect(page.getByLabel('Нижняя частота')).toHaveValue('80');
  // суперкардиоида — другое описание
  await page.getByRole('radio', { name: 'Суперкардиоида' }).click();
  await expect(page.getByText(/задний лепесток/)).toBeVisible();
  // встать в лучшее место № 2
  await showDetail(page, 'Лучшие места');
  await page.locator('.best-list li').nth(1).getByRole('button', { name: 'Встать сюда' }).click();
  // комната меняется — экран считает заново: окно на стене напротив появляется в списке отражений
  await closeDetails(page);
  await page.getByRole('button', { name: 'Комната' }).click();
  await page.getByRole('button', { name: 'Конструктор комнаты' }).click();
  await page.getByLabel('Глубина', { exact: true }).fill('4');
  await page.getByLabel('Ширина', { exact: true }).fill('3');
  await page.getByRole('navigation', { name: 'Шаги конструктора' }).getByRole('button', { name: /Стены/ }).click();
  await page.getByRole('radio', { name: 'Левая', exact: true }).click();
  await page.getByRole('button', { name: 'Добавить проём', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Окно', exact: true }).click();
  const win = page.locator('.zone-card').filter({ hasText: 'Окно 1' });
  await win.getByLabel('Отступ', { exact: true }).fill('0');
  await win.getByLabel('Ширина', { exact: true }).fill('4');
  // 022: «Место для записи» — вкладка «Голос» нижней панели
  await page.getByRole('navigation', { name: 'Разделы', exact: true }).getByRole('button', { name: 'Голос' }).click();
  // 021: изменения конструктора сохраняются по вопросу при уходе
  await page.getByRole('alertdialog').getByRole('button', { name: 'Сохранить', exact: true }).click();
  await expect(page.locator('.topbar__room')).toContainText('4,00 × 3,00');
  await expect(page.locator('.voice-refl')).toContainText('на окне');
});
