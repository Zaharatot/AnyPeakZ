# AnyPeakZ

[English](#english) · [Русский](#русский) · [GitHub](https://github.com/Zaharatot/AnyPeakZ)

## English

AnyPeakZ is an all-in-one file editor and viewer for VS Code. Work with Markdown, Excel and CSV, structured data, APIs, logs, diagrams, and 3D models in one extension. Depending on the format, switch between **text**, **visual**, **interactive graph**, and **3D preview** views.

![AnyPeakZ walkthrough showing text, visual, graph, and 3D views in VS Code](https://raw.githubusercontent.com/Zaharatot/AnyPeakZ/refs/heads/master/docs/media/anypeakz-tour.webp)

### Highlights

- **Visual Markdown editor.** Format text and task lists, insert images by URL or file path, and edit tables in a grid or as Markdown source. Navigate with a collapsible heading outline and click a line number to mark it.
- **Spreadsheets with formulas.** Edit delimited files, Excel workbooks, and OpenDocument sheets in a grid. Use basic functions such as `SUM` and `IF` and reference other sheets in a workbook. Enter `=A1:C1+A2:C2` in an empty row to fill three cells with formulas. Save `.xls` and `.xlsb` files as `.xlsx` or `.xlsm` to preserve formulas.
- **Graphs for JSON, XML, and OpenAPI.** Add, remove, and edit entries in structured data trees and graphs. JSON-family and XML source views offer **Beautify** and **Minify**. OpenAPI graphs show links between API operations and schemas.
- **SQL relationship graphs.** See how tables and views defined in SQL scripts relate to one another.
- **Mermaid and UML previews.** View supported Mermaid, PlantUML, and Graphviz diagrams with zoom, panning, and draggable nodes.
- **Interactive 3D preview.** Orbit and inspect models and point clouds, pick objects from the scene outline, switch to wireframe, and play embedded animations.
- **Subtitle timing.** Adjust a cue's start or end and automatically shift the following cues by the same amount.
- **Visual cron editor.** Add and edit cron jobs and systemd timers with syntax hints and schedule examples.
- **Search, filters, and color swatches.** Find matches in the left panel and sort or filter table columns. Click a HEX swatch to change the color in Markdown, structured data, or spreadsheets.
- **Incremental loading for large files.** Browse long logs and API specifications as they load in chunks. Use **Edit Source** to open the full text for editing.
- **Adaptive themes.** The interface automatically follows your active VS Code color theme.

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
| 3D models and point clouds | `.glb`, `.gltf`, `.obj`, `.stl`, `.ply`, `.fbx`, `.3mf`, `.drc`, `.usd`, `.usda`, `.usdc`, `.usdz` | Interactive 3D preview with an object outline, wireframe, and animation playback when available |

AnyPeakZ recognizes OpenAPI and Swagger by content in JSON and YAML, including files named `*openapi*.json`, `*openapi*.yaml`, `*openapi*.yml`, `*swagger*.json`, `*swagger*.yaml` and `*swagger*.yml`. The API view shows parameters, request bodies, responses, examples and security definitions.

AnyPeakZ registers its editors for the listed formats. If VS Code already uses another editor for a file type, choose **Reopen Editor With… → Configure Default Editor…** to change the association. The interface follows the Russian locale of VS Code and uses English for other locales.

AnyPeakZ is licensed under MIT. Third-party notices are included in the extension.

## Русский

AnyPeakZ — универсальный редактор и просмотрщик файлов для VS Code. Одно расширение для Markdown, Excel и CSV, структурированных данных, API, логов, диаграмм и 3D-моделей. В зависимости от формата доступны **текстовый**, **визуальный** и **графовый** режимы, а также **интерактивный 3D-предпросмотр**.

### Основные возможности

- **Визуальный редактор Markdown.** Форматируйте текст и списки задач, вставляйте изображения по URL или пути к файлу, редактируйте таблицы в сетке или прямо в исходнике. Переходите по заголовкам в сворачиваемой структуре и нажимайте на номера строк, чтобы отмечать их.
- **Электронные таблицы с формулами.** Редактируйте файлы с разделителями, книги Excel и таблицы OpenDocument. Используйте базовые функции вроде `SUM` и `IF` и ссылки на другие листы книги. Формула `=A1:C1+A2:C2` заполнит три ячейки формулами для сложения столбцов двух строк. Чтобы сохранить формулы из `.xls` и `.xlsb`, выберите формат `.xlsx` или `.xlsm`.
- **Графы JSON, XML и OpenAPI.** Добавляйте, удаляйте и редактируйте элементы в деревьях и графах структурированных данных. В исходнике JSON, родственных ему форматов и XML доступны **Beautify** и **Minify**. Граф OpenAPI показывает связи между операциями и схемами API.
- **Графы связей из SQL.** Смотрите, как связаны таблицы и представления, описанные в SQL-скриптах.
- **Просмотр Mermaid и UML.** Открывайте поддерживаемые диаграммы Mermaid, PlantUML и Graphviz, меняйте масштаб и перетаскивайте узлы.
- **Интерактивный 3D-предпросмотр.** Вращайте модели и облака точек, выбирайте объекты в дереве сцены, включайте каркас и воспроизводите встроенные анимации.
- **Сдвиг таймингов субтитров.** Измените начало или конец реплики, и следующие реплики автоматически сдвинутся на ту же величину.
- **Визуальный редактор cron.** Добавляйте и редактируйте задания cron и таймеры systemd с подсказками по синтаксису и примерами расписаний.
- **Поиск, фильтры и выбор цвета.** Совпадения видны в левой панели, а таблицы можно сортировать и фильтровать по столбцам. Нажмите на образец HEX-цвета, чтобы поменять его в Markdown, структурированных данных или электронной таблице.
- **Подгрузка больших файлов.** Длинные логи и спецификации API загружаются порциями по мере просмотра. Кнопка **Редактировать исходник** открывает полный текст для правок.
- **Адаптивные темы.** Интерфейс автоматически подстраивается под активную цветовую тему VS Code.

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
| 3D-модели и облака точек | `.glb`, `.gltf`, `.obj`, `.stl`, `.ply`, `.fbx`, `.3mf`, `.drc`, `.usd`, `.usda`, `.usdc`, `.usdz` | Интерактивный 3D-предпросмотр с деревом объектов, каркасом и воспроизведением анимаций при их наличии |

AnyPeakZ распознаёт OpenAPI и Swagger по содержимому JSON и YAML, в том числе в файлах `*openapi*.json`, `*openapi*.yaml`, `*openapi*.yml`, `*swagger*.json`, `*swagger*.yaml` и `*swagger*.yml`. Карточки операций показывают параметры, тела запросов, ответы, примеры и способы авторизации.

AnyPeakZ регистрирует редакторы для перечисленных форматов. Если VS Code уже открывает формат в другом редакторе, назначение можно изменить через **Reopen Editor With… → Configure Default Editor…**. Интерфейс работает на русском при русской локали VS Code и на английском при других локалях.

AnyPeakZ распространяется по лицензии MIT. Уведомления о сторонних библиотеках входят в расширение.
