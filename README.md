# Page to Markdown

Лёгкое расширение для Chrome, Edge, Brave и других Chromium-браузеров. Оно превращает открытую веб-страницу в читаемый Markdown-файл, сохраняя основной контент и SEO-метаданные.

Разработчик: **JajaGens**  
Лицензия: **PolyForm Noncommercial License 1.0.0**  
Коммерческое использование запрещено без письменного разрешения автора.

Контакты разработчика: [Telegram @JajaGens](https://t.me/JajaGens) · [jajagens.io@gmail.com](mailto:jajagens.io@gmail.com)

> Это публичный исходный проект, но не OSI-approved open-source проект: лицензия разрешает только некоммерческое использование.

## Возможности

- извлечение основного контента в стиле Reader View через Mozilla Readability;
- универсальный fallback для `article`, `main` и сложных CMS-макетов;
- сохранение основного H1 без дублирования;
- очистка навигационного шума: breadcrumbs, CTA, декоративные SVG и дубли ссылок в карточках;
- сохранение содержательных товарных карточек внутри основной semantic boundary;
- Markdown с заголовками, списками, таблицами, цитатами, изображениями и fenced code blocks;
- GitHub Flavored Markdown: таблицы, task lists и strikethrough;
- YAML frontmatter в фиксированном порядке:

```yaml
---
url: "https://example.com/articles/my-page?ref=home"
meta_title: "Заголовок страницы"
meta_description: "Описание страницы"
meta_keywords: "markdown, article, browser"
canonical: "https://example.com/articles/my-page"
---
```

- статистика Markdown: количество символов и заголовков;
- preview первых 24 строк;
- скачивание всей страницы или только выделенного текста;
- копирование готового Markdown вместе с frontmatter;
- шаблоны имени файла: `{slug}`, `{title}`, `{domain}`, `{date}`;
- относительная подпапка внутри Downloads;
- контекстное меню и пользовательская горячая клавиша;
- полностью локальная обработка без backend, telemetry и отправки содержимого страницы в сеть.

## Поддерживаемые браузеры

- Chrome 110+;
- Microsoft Edge на Chromium;
- Brave;
- другие Chromium-браузеры с поддержкой Manifest V3.

Страницы `chrome://`, `edge://`, `about://`, страницы магазина расширений, встроенный PDF viewer и другие privileged pages могут быть недоступны для браузерного API `scripting`.

## Установка из исходников

Требуется Node.js 20 или новее.

```sh
git clone https://github.com/JajaGens/html-page-to-md.git
cd html-page-to-md
npm ci
npm run build
```

Затем в браузере:

1. Откройте `chrome://extensions` или страницу расширений вашего браузера.
2. Включите **Developer mode**.
3. Нажмите **Load unpacked**.
4. Выберите созданную папку `dist/`.

После изменения исходников выполните `npm run build` и нажмите **Reload** у расширения.

## Использование

1. Откройте страницу статьи, рецепта, документа или другой страницы с содержательным текстом.
2. Нажмите на иконку расширения.
3. Проверьте preview, статистику и при необходимости настройки имени файла.
4. Нажмите **Скачать** или **Скопировать Markdown**.

Для экспорта фрагмента выделите текст на странице и нажмите **Скачать выделенный текст в .md**. В выделенный экспорт не добавляется H1 всей страницы.

В контекстном меню доступны команды:

- **Скачать страницу как Markdown**;
- **Скачать выделение как Markdown**.

Горячая клавиша назначается через кнопку **Настроить горячую клавишу** в popup или через `chrome://extensions/shortcuts`.

## Имя файла и папка

Шаблон по умолчанию:

```text
{slug}.md
```

Доступные токены:

- `{slug}` — slug последнего сегмента URL;
- `{title}` — meta title или title страницы;
- `{domain}` — hostname без `www`;
- `{date}` — локальная дата браузера в формате `YYYY-MM-DD`.

Примеры:

```text
{slug}.md
{date}-{slug}.md
{domain}/{slug}.md
```

Подпапка задаётся относительно стандартной папки Downloads, например `articles/2026`. Она сохраняется локально и повторно используется для следующих страниц. Абсолютные пути, URL и `..` запрещены.

## Архитектура

Расширение построено на Manifest V3 и не использует постоянный content script.

Основной поток:

1. popup или service worker проверяет активную вкладку;
2. `chrome.scripting.executeScript` однократно запускает processor;
3. processor клонирует DOM, не изменяя видимую страницу;
4. Readability выбирает основной контент;
5. структурные эвристики удаляют технический и навигационный шум;
6. Turndown и GFM преобразуют очищенный HTML в Markdown;
7. popup или offscreen-документ формирует Blob и запускает скачивание.

Ключевые зависимости:

- `@mozilla/readability` — extraction в стиле Reader View;
- `turndown` — HTML → Markdown;
- `turndown-plugin-gfm` — GitHub Flavored Markdown.

В проекте нет backend-сервера и сетевых запросов для обработки страниц.

## Разработка

```sh
npm ci
npm run typecheck
npm test
npm run test:e2e
npm run build
npm audit --omit=dev --audit-level=high
```

Доступные команды:

```sh
npm run build       # production-сборка в dist/
npm run build:watch # пересборка при изменениях
npm run typecheck   # проверка TypeScript
npm test            # unit-тесты Vitest
npm run test:e2e    # Playwright E2E + production build
npm run clean       # удалить dist/
```

Processor имеет ограничение размера production bundle. Сборка завершится ошибкой, если bundle превысит установленный budget.

## Разрешения и приватность

Расширение запрашивает только разрешения, необходимые для функций:

- `activeTab` и `scripting` — однократная обработка активной вкладки;
- `downloads` — сохранение Markdown в Downloads;
- `storage` — локальное хранение настроек;
- `contextMenus` — пункты контекстного меню;
- `notifications` — сообщения быстрых действий;
- `offscreen` — скачивание из service worker;
- `clipboardWrite` — копирование Markdown.

Содержимое страницы не отправляется на сервер. Настройки сохраняются локально через `chrome.storage.local`.

## Лицензия и авторство

Исходный код принадлежит **JajaGens** и распространяется по [PolyForm Noncommercial License 1.0.0](./LICENSE), с обязательным уведомлением `Copyright (c) 2026 JajaGens`.

Разрешены изучение, изменение и использование проекта в некоммерческих целях при сохранении лицензии и уведомления об авторстве. Продажа, коммерческое предоставление как сервиса, включение в коммерческий продукт и иное коммерческое использование запрещены без письменного разрешения JajaGens.

Сторонние библиотеки имеют собственные лицензии. Их список находится в [THIRD_PARTY_LICENSES.md](./THIRD_PARTY_LICENSES.md).

## Репозиторий

<https://github.com/JajaGens/html-page-to-md>
