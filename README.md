# AnyPeakZ

[English](#english) · [Русский](#русский)

## English

**A VS Code editor for Markdown, spreadsheets and structured data, with dedicated views for APIs, logs and diagrams.**

### Supported formats

| Format | File extensions and names | Views |
| --- | --- | --- |
| Markdown | `.md`, `.markdown` | Visual editor and highlighted Markdown source |
| Delimited tables | `.csv`, `.tsv`, `.tab`, `.psv`, `.ssv`, `.dsv` | Editable grid and text source |
| Excel workbooks | `.xlsx`, `.xlsm`, `.xls`, `.xlsb` | Editable grid with sheet tabs and basic formulas |
| OpenDocument sheets | `.ods`, `.fods` | Editable spreadsheet grid |
| JSON and related formats | `.json`, `.jsonc`, `.json5`, `.geojson`, `.webmanifest` | Editable tree, editable graph and highlighted source |
| YAML and TOML | `.yaml`, `.yml`, `.toml`, `Cargo.lock`, `uv.lock` | Editable tree, editable graph and highlighted source |
| XML, schemas, stylesheets and feeds | `.xml`, `.xsd`, `.xsl`, `.xslt`, `.rss`, `.atom` | Editable tree, editable graph and highlighted XML source |
| SVG | `.svg` | Image preview by default, plus editable XML tree, graph and source |
| Environment variables | `.env`, `.env.*`, `*.env` | Editable key–value table and text source |
| Configuration files | `.ini`, `.cfg`, `.conf`, `.properties`, `.editorconfig`, `.npmrc` | Highlighted text with section folding |
| OpenAPI / Swagger | `.openapi`, `.swagger`, `.oas`, and specifications in `.json`, `.yaml` or `.yml` | Expandable API operations, relationship graph and highlighted source |
| Subtitles | `.srt`, `.vtt`, `.ass`, `.ssa` | Cue table with timing edits and highlighted source |
| Logs and JSON Lines | `.log`, `.log.*`, `.jsonl`, `.ndjson` | Log table with timestamp, level and message columns, plus text source |
| GraphQL | `.graphql`, `.graphqls`, `.gql`, `.gqls` | Definitions table, type relationship graph and highlighted source |
| SQL | `.sql`, `.psql`, `.pgsql`, `.ddl`, `.dml`, `.mysql` | Statements table, schema relationship graph and highlighted source |
| Network captures | `.har`, `.har.json`, `.netlog`, `.netlog.json` | HAR request table or Chrome NetLog event table, plus highlighted source |
| Scheduling | `crontab`, `.crontab`, `.cron`, `**/cron.d/*`, `.timer` | Editable cron or systemd timer table and highlighted source |
| Diagram definitions | `.mmd`, `.mermaid`, `.puml`, `.plantuml`, `.iuml`, `.uml`, `.dot`, `.gv` | Interactive graph for common Mermaid, PlantUML and Graphviz DOT constructs, plus highlighted source |

AnyPeakZ recognizes OpenAPI and Swagger by content in JSON and YAML, including files named `*openapi*.json`, `*openapi*.yaml`, `*openapi*.yml`, `*swagger*.json`, `*swagger*.yaml` and `*swagger*.yml`. The API view shows parameters, request bodies, responses, examples and security definitions.

### Working with files

- **Markdown** supports task lists, code highlighting, editable tables, a collapsible heading outline and line markers. Tables stay editable in both views.
- **Spreadsheets** support cross-sheet references and basic functions such as `SUM` and `IF`. Save `.xls` and `.xlsb` workbooks containing formulas as `.xlsx` or `.xlsm` to preserve the formulas.
- **Data trees and graphs** let you add, remove and edit entries. Graph views support zooming, panning and moving blocks. JSON-family and XML source views offer **Beautify** and **Minify**.
- **Technical files** include timed subtitle edits with automatic cue shifting and a schedule editor for cron and systemd timers. Large local files such as logs and API specs load in chunks. The **Edit Source** action opens the full text for editing.
- **Search** puts document matches in the left panel. The table views offer column sorting and filtering. In Markdown, structured data and spreadsheets, click a HEX color swatch to change the value.

AnyPeakZ registers its editors for the listed formats. If VS Code already uses another editor for a file type, choose **Reopen Editor With… → Configure Default Editor…** to change the association. The interface follows the Russian locale of VS Code and uses English for other locales.

AnyPeakZ is licensed under MIT. Third-party notices are included in the extension.

## Русский

**Редактор Markdown, таблиц и структурированных данных для VS Code с отдельными режимами для API, логов и диаграмм.**

### Поддерживаемые форматы

| Формат | Расширения и имена файлов | Режимы |
| --- | --- | --- |
| Markdown | `.md`, `.markdown` | Визуальный редактор и исходник Markdown с подсветкой |
| Таблицы с разделителями | `.csv`, `.tsv`, `.tab`, `.psv`, `.ssv`, `.dsv` | Редактируемая сетка и текстовый исходник |
| Книги Excel | `.xlsx`, `.xlsm`, `.xls`, `.xlsb` | Редактируемая сетка с листами и базовыми формулами |
| Таблицы OpenDocument | `.ods`, `.fods` | Редактируемая сетка |
| JSON и родственные форматы | `.json`, `.jsonc`, `.json5`, `.geojson`, `.webmanifest` | Редактируемые дерево и граф, исходник с подсветкой |
| YAML и TOML | `.yaml`, `.yml`, `.toml`, `Cargo.lock`, `uv.lock` | Редактируемые дерево и граф, исходник с подсветкой |
| XML, схемы, таблицы стилей и ленты | `.xml`, `.xsd`, `.xsl`, `.xslt`, `.rss`, `.atom` | Редактируемые дерево и граф, исходник XML с подсветкой |
| SVG | `.svg` | Предпросмотр изображения по умолчанию, редактируемые дерево и граф XML, исходник |
| Переменные окружения | `.env`, `.env.*`, `*.env` | Редактируемая таблица ключей и значений, текстовый исходник |
| Конфигурационные файлы | `.ini`, `.cfg`, `.conf`, `.properties`, `.editorconfig`, `.npmrc` | Текст с подсветкой и сворачиванием секций |
| OpenAPI / Swagger | `.openapi`, `.swagger`, `.oas`, а также спецификации в `.json`, `.yaml` и `.yml` | Раскрываемые карточки операций, граф связей и исходник с подсветкой |
| Субтитры | `.srt`, `.vtt`, `.ass`, `.ssa` | Таблица реплик с редактированием таймингов, исходник с подсветкой |
| Логи и JSON Lines | `.log`, `.log.*`, `.jsonl`, `.ndjson` | Таблица с временем, уровнем и сообщением, текстовый исходник |
| GraphQL | `.graphql`, `.graphqls`, `.gql`, `.gqls` | Таблица определений, граф связей между типами и исходник с подсветкой |
| SQL | `.sql`, `.psql`, `.pgsql`, `.ddl`, `.dml`, `.mysql` | Таблица операторов, граф связей в схеме и исходник с подсветкой |
| Сетевые трассировки | `.har`, `.har.json`, `.netlog`, `.netlog.json` | Таблица запросов HAR или событий Chrome NetLog, исходник с подсветкой |
| Расписания | `crontab`, `.crontab`, `.cron`, `**/cron.d/*`, `.timer` | Редактируемая таблица cron или таймеров systemd, исходник с подсветкой |
| Описания диаграмм | `.mmd`, `.mermaid`, `.puml`, `.plantuml`, `.iuml`, `.uml`, `.dot`, `.gv` | Интерактивный граф для распространённых конструкций Mermaid, PlantUML и Graphviz DOT, исходник с подсветкой |

AnyPeakZ распознаёт OpenAPI и Swagger по содержимому JSON и YAML, в том числе в файлах `*openapi*.json`, `*openapi*.yaml`, `*openapi*.yml`, `*swagger*.json`, `*swagger*.yaml` и `*swagger*.yml`. Карточки операций показывают параметры, тела запросов, ответы, примеры и способы авторизации.

### Работа с файлами

- **Markdown** поддерживает списки задач, подсветку кода, редактируемые таблицы, сворачиваемую структуру заголовков и отметки строк. Таблицы можно править в обоих режимах.
- **Электронные таблицы** поддерживают ссылки между листами и базовые функции вроде `SUM` и `IF`. Книги `.xls` и `.xlsb` с формулами сохраняйте как `.xlsx` или `.xlsm`, чтобы сохранить формулы.
- **Дерево и граф данных** позволяют добавлять, удалять и редактировать элементы. В графах можно менять масштаб, перетаскивать полотно и двигать блоки. В исходнике JSON и родственных форматов, а также XML доступны **Beautify** и **Minify**.
- **Технические файлы** можно просматривать и редактировать в исходнике. В таблице субтитров можно менять тайминги с автоматическим сдвигом реплик. В таблице расписаний можно править задания cron и таймеры systemd. Большие локальные файлы, например логи и спецификации API, загружаются порциями. Кнопка **Редактировать исходник** открывает полный текст.
- **Поиск** выводит совпадения в левой панели. В таблицах есть сортировка и фильтры по столбцам. В Markdown, структурированных данных и электронных таблицах HEX-цвет можно поменять по клику на образец.

AnyPeakZ регистрирует редакторы для перечисленных форматов. Если VS Code уже открывает формат в другом редакторе, назначение можно изменить через **Reopen Editor With… → Configure Default Editor…**. Интерфейс работает на русском при русской локали VS Code и на английском при других локалях.

AnyPeakZ распространяется по лицензии MIT. Уведомления о сторонних библиотеках входят в расширение.
