# Third-party licenses

Проект использует следующие open source-библиотеки. Их код встраивается production-сборщиком локально; runtime-запросов к CDN нет.

## `@mozilla/readability`

- Source: <https://github.com/mozilla/readability>
- Version range: `^0.6.0`
- License: Apache License 2.0

Readability — standalone-версия алгоритма, используемого Firefox Reader View.

## `turndown`

- Source: <https://github.com/mixmark-io/turndown>
- Version range: `^7.2.4`
- License: MIT

Turndown преобразует очищенный HTML/DOM в Markdown.

## `turndown-plugin-gfm`

- Source: <https://github.com/mixmark-io/turndown-plugin-gfm>
- Version range: `^1.0.2`
- License: MIT

Плагин добавляет таблицы, task lists и strikethrough из GitHub Flavored Markdown.

## `fflate`

- Source: <https://github.com/101arrowz/fflate>
- Version range: `^0.8.3`
- License: MIT

Быстрая библиотека сжатия; используется в offscreen-документе для сборки ZIP-архива пакетного экспорта.

При публикации расширения необходимо сохранить соответствующие тексты лицензий и copyright notices согласно условиям лицензий зависимостей.
