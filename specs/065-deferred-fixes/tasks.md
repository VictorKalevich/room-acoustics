# 065 Задачи и прогоны

Задача владельца 04.12.2026 (D70). Ветка `legacy`; правка места слушателя — также в `redesign/v2` (V2-067).

## Группа 1

- [x] T6501 Тесты WebKit на CI: часы «Встать сюда», лимит длинного теста 049, отсчёт времени подбора (FR-6501…FR-6503) —
  `interaction-feedback.spec.ts`, `mobile-workspaces.spec.ts`, `app.spec.ts`.
- [x] T6502 Шумомер, хранение и экспорт — `noiseRecord.ts`, `noiseFile.ts`, `noiseTimeline.ts`, `noiseSession.ts`,
  `noiseRecords.ts`, `NoiseHistory.tsx`, `NoiseScreen.tsx`:
  - CSV (FR-6504);
  - тело более нового формата (FR-6505);
  - постоянное хранение (FR-6506);
  - предел 48 МиБ (FR-6507);
  - прежний JSON до выделения (FR-6508);
  - сведения вне массивов (FR-6509);
  - импорт до 128 МиБ (FR-6510);
  - внутренние суммы (FR-6511);
  - шкала без копии (FR-6512).
- [x] T6503 «Другая модель…» (FR-6513) — `MicCalibrationPanel.tsx`; устаревшие списки редактора не воспроизводятся (FR-6514).
- [x] T6504 Сообщение «Анализатора» при уходе (FR-6515) — `MeasureScreen.tsx`, `strings.ts`.
- [x] T6505 Перезапуск ждёт расчётов и разбора скана (FR-6516) — `compute.ts`, `ScanPanel.tsx`.
- [x] T6506 Тайм-аут IndexedDB (FR-6517) — `storage.ts`.
- [x] T6507 Освобождение предпросмотра скана (FR-6518) — `ScanPreview.tsx`.
- [x] T6508 Фокус после шторки и меню (FR-6519) — `focusReturn.ts`, `ConfirmSheet.tsx`, `Drawer.tsx`, `App.tsx`.
- [x] T6509 Поворот по шагам скана поворачивает места (FR-6520) — `roomSetup.ts`.
- [x] T6510 Фильтры сабвуфера после подбора настроек (FR-6521) — `SubPanel.tsx`.
- [x] T6511 История шагов конструктора и «Остаться» (FR-6522) — `navigation.ts`.
- [x] T6512 Минимальная iOS (FR-6523) — README; запасная проверка Tab — `DetailPanel.tsx`.
- [x] T6513 Порядок поправки в скрипте C2 (FR-6524) — `check-c2-sweep.mjs --order`, `make-c2-field-kit.ts`,
  `public/field-check/c2-comb-correction.txt`, протокол физической проверки.

## Группа 2

- [x] T6514 Заданное место слушателя при изменении комнаты и повороте (FR-6525) — `transitions.ts`; отдельный коммит с
  тестами. В v2 — `placementFor`, V2-067.
- [x] T6515 «Очистить» снимает заданное место (FR-6526) — `project.ts`.
- [x] T6516 Подэкран — запись в истории браузера (FR-6527) — `navigation.ts`, `DetailPanel.tsx`.
- [x] T6517 Таблицы в `.table-scroll` (FR-6528) — `ReportScreen.tsx`, `EqPanel.tsx`, `SubPanel.tsx`, `MeasureScreen.tsx`,
  `NoiseCompare.tsx`, `MeasureCompare.tsx`, `components.css`.
- [x] T6518 Колонка разделов нижней панели (FR-6529) — `components.css`, токен `--content-max`.
- [x] T6519 Строка показателей в панели карты (FR-6530) — `VoiceScreen.tsx`.
- [x] T6520 Без повтора заголовков (FR-6531) — `VoiceScreen.tsx`, `SystemSettings.tsx`.
- [x] T6521 Временной вес спектральных кадров описан в 052 (FR-6532).

## Spec Kit

- [x] T6522 Спецификация, D70, индекс, текущее состояние, README, дизайн-система и реестр, протокол физической проверки,
  отложенное.
- [ ] T6523 Проверка на физическом iPhone — не проводилась. Пункты добавлены в [единый протокол](../../docs/noise-final-iphone-field-check.md):
  1.4 (порядок C2), 5.5 (сообщение «Анализатора»), 5.8 («назад» на подэкране).

## Изменённые и новые тесты

- `tests/core/fixes065.test.ts` (новый): место слушателя при четырёх поворотах, вне комнаты и после «Очистить».
- `tests/e2e/fixes065.spec.ts` (новый):
  - «назад» закрывает подэкран, «вперёд» его не открывает, переход раздела заменяет запись;
  - «назад» на подэкране шумомера не останавливает измерение;
  - шаг, введённый в адрес, — без повтора записи;
  - «Остаться» сохраняет записи «вперёд».
- `tests/core/noiseRecord.test.ts`: внутренние суммы и пределы сведений.
- `tests/core/noiseFile.test.ts`: история длиннее 12 ч — код `size` и понятный текст вместо `invalid`.
- `tests/core/noiseFinalCheck.test.ts`: правленый файл собирается своим кодированием массивов — `exportRecord` такие
  записи больше не выпускает.
- `tests/core/c2FieldCheck.test.ts`: гребёнка отличает поправку до сглаживания от поправки после.
- `tests/core/uiFixes061.test.ts`, `tests/ui/roomSetup.test.ts`: поворот по шагам поворачивает и места.
- `tests/e2e/interaction-feedback.spec.ts`, `tests/e2e/mobile-workspaces.spec.ts`, `tests/e2e/app.spec.ts`: FR-6501…FR-6503.

## Прогоны 04.12.2026

Windows 11, локально; e2e — эмуляция iPhone в установленном Chrome и Playwright WebKit. Это автотесты, а не проверка на
устройстве.

| Проверка | Результат |
|---|---|
| `npx tsc --noEmit` | без ошибок |
| `npm run lint` (с `design:check`) | проходит |
| `npx vitest run` | 1097 тестов в 123 файлах, все проходят |
| `npm run e2e` (сборка + Chrome) | 157 тестов, все проходят |
| `npx playwright test --project=iphone-safari` (WebKit) | 157 тестов: 146 проходят, 11 пропущены (нет виртуального аудиовхода в этом движке), падений нет |

Публикация: `main`, `legacy` и `redesign/v2` продвинуты до `6c368bb` (fast-forward, вместе с V2-067). CI [запуск 47229293102](https://github.com/VictorKalevich/room-acoustics/actions/runs/47229293102) —
build, deploy и e2e-safari успешны. На сайте:

- в корне — сборка `6c368bb` (`assets/index-BvcUfviK.js`, в CSS `--content-max` и правило `.table-scroll`);
- по `/v2/` — `assets/index-D7LJOJAl.js`, как в локальной сборке;
- в эмуляции iPhone на сайте: строка показателей в панели карты, один заголовок «Микрофон и голос», «назад»
  закрывает подэкран, отчёт на 320 px не шире экрана, разделы нижней панели на 1280 px — в колонке 640 px.
