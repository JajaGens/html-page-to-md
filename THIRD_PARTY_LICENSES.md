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

### Runtime dependency: `@mixmark-io/domino`

- Source: <https://github.com/mixmark-io/domino>
- Version: `2.2.0` (transitive dependency of `turndown`)
- License: BSD 2-Clause License

Domino is bundled by Turndown as its runtime DOM fallback. Its license text:

```text
Copyright (c) 2011 The Mozilla Foundation.
All rights reserved.

Redistribution and use in source and binary forms, with or without
modification, are permitted provided that the following conditions are met:

1. Redistributions of source code must retain the above copyright notice, this
   list of conditions and the following disclaimer.

2. Redistributions in binary form must reproduce the above copyright notice,
   this list of conditions and the following disclaimer in the documentation
   and/or other materials provided with the distribution.

THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS"
AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE
IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE
ARE DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT HOLDER OR CONTRIBUTORS BE
LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR
CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF
SUBSTITUTE GOODS OR SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS
INTERRUPTION) HOWEVER CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN
CONTRACT, STRICT LIABILITY, OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE)
ARISING IN ANY WAY OUT OF THE USE OF THIS SOFTWARE, EVEN IF ADVISED OF THE
POSSIBILITY OF SUCH DAMAGE.
```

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
