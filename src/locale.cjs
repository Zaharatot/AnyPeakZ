const en = {
    toolbar: 'Markdown formatting', mode: 'Editor mode', visual: 'Visual editor', source: 'Markdown source',
    outline: 'Document outline', outlineResize: 'Resize document outline', editor: 'Markdown editor', visualText: 'Visual text', sourceText: 'Markdown source',
    heading: 'Heading level (Ctrl+0–6)', paragraph: 'Paragraph', headingLevel: 'Heading',
    emphasis: 'Inline formatting', blocks: 'Block formatting', bold: 'Bold (Ctrl+B)', italic: 'Italic (Ctrl+I)',
    underline: 'Underline (Ctrl+U)', strike: 'Strikethrough (Ctrl+Shift+X)', code: 'Inline code (Ctrl+Shift+K)', link: 'Link (Ctrl+K)',
    bullet: 'Bullet list (Ctrl+Shift+8)', ordered: 'Numbered list (Ctrl+Shift+7)', task: 'Task (Ctrl+Shift+9)',
    quote: 'Block quote (Ctrl+Shift+Q)', codeBlock: 'Code block (Ctrl+Alt+K)', divider: 'Divider (Ctrl+Shift+H)',
    comment: 'Comment (Ctrl+/)', table: 'Insert table (Ctrl+Alt+T)', tableLabel: 'Markdown table',
    insertRow: 'Insert row after', insertColumn: 'Insert column after', column: 'Column', row: 'Row', header: 'Header',
    taskDone: 'Task complete', line: 'Line', markLine: 'Toggle line marker', language: 'Code language', plainText: 'Plain text',
    outlineEmpty: 'No headings yet', untitledHeading: 'Untitled heading', collapse: 'Collapse section', expand: 'Expand section',
    url: 'Link address', urlHint: 'https://… or a file path', cancel: 'Cancel', apply: 'Apply',
    keepDraft: 'Apply draft', useFile: 'Reload from disk', overwrite: 'Overwrite on disk',
    saveConflict: 'Save failed. The file changed on disk while you had unsaved edits.',
    restoreDraft: 'The file changed. Your draft was restored in this tab.',
    editConflict: 'The file changed in another editor. Your draft is still in this tab.',
    editRejected: 'VS Code rejected the edit.', editFailed: 'Could not update the document.',
    saveFailed: 'Could not save the file.', reloadFailed: 'Could not reload the file from disk.',
    openFailed: 'Could not open the link.',
    insertImage: 'Insert image', imagePath: 'Image URL or file path', imagePathHint: 'https://example.com/image.png or images/file.png',
    imageAlt: 'Alternative text (optional)', imageOpenFailed: 'Could not open the image. Check the URL or file path.',
    imageTooLarge: 'This image is too large to preview from outside the workspace (32 MiB).',
    spreadsheet: 'Spreadsheet', worksheet: 'Worksheet', worksheets: 'Worksheets', cell: 'Cell', cellValue: 'Cell value or formula',
    changeCells: 'Edit spreadsheet cells', spreadsheetError: 'Could not open the spreadsheet.', editCellsFailed: 'Could not update the cells.',
    imagePreview: 'Image preview', editSource: 'Edit source', savedFormulaResult: 'Result saved in the file', formulaUnavailable: 'This formula is unavailable in AnyPeakZ',
    legacyFormulas: 'To keep formulas in this workbook, choose Save As and use .xlsx or .xlsm.',
    rowFormulaBounds: 'The result exceeds the last column of the sheet.',
    rowFormulaReference: 'A row formula refers to a missing sheet or an out-of-range cell.',
    rowFormulaWidth: 'Use row ranges of the same width, or a single cell.',
    rowFormulaOccupied: 'The row formula needs empty cells to the right of the starting cell.',
    columnMenu: 'Sort or filter column', filterColumn: 'Filter by value', sortAscending: 'Sort ascending', sortDescending: 'Sort descending', resetColumn: 'Clear column',
    sortingRows: 'Sorting rows…',
    zoomOut: 'Zoom out', resetZoom: 'Reset zoom', zoomIn: 'Zoom in',
    sameFormat: 'Choose a name with the original file extension.',
    chooseColor: 'Choose color', findDocument: 'Find in document', previousMatch: 'Previous match', nextMatch: 'Next match',
    closeSearch: 'Close search', noMatches: 'No matches', dataSource: 'Source', dataTree: 'Tree', dataGraph: 'Graph', dataTable: 'Table',
    structuredEditor: 'Structured data editor', valueType: 'Value type', documentRoot: 'Document', requiredKey: 'Enter a valid entry name.',
    duplicateKey: 'That name already exists.', invalidDocument: 'The source cannot be displayed. Check the syntax in Source.',
    couldNotEdit: 'Could not apply the edit.', invalidName: 'Enter a valid XML name.', objectValue: 'Object', arrayValue: 'Array',
    numberValue: 'Number', booleanValue: 'Boolean', nullValue: 'Null', textValue: 'Text', xmlElement: 'Element', xmlAttribute: 'Attribute',
    entryName: 'Name', renameEntry: 'Rename entry', addEntry: 'Add entry', removeEntry: 'Remove entry', editEntry: 'Edit value', openBlock: 'Go to block'
};

const ru = {
    toolbar: 'Форматирование Markdown', mode: 'Режим редактирования', visual: 'Визуальный редактор', source: 'Исходный Markdown',
    outline: 'Структура документа', outlineResize: 'Изменить ширину структуры', editor: 'Редактор Markdown', visualText: 'Визуальный текст', sourceText: 'Исходный Markdown',
    heading: 'Уровень заголовка (Ctrl+0–6)', paragraph: 'Абзац', headingLevel: 'Заголовок',
    emphasis: 'Начертание', blocks: 'Форматирование блоков', bold: 'Полужирный (Ctrl+B)', italic: 'Курсив (Ctrl+I)',
    underline: 'Подчёркнутый (Ctrl+U)', strike: 'Зачёркнутый (Ctrl+Shift+X)', code: 'Встроенный код (Ctrl+Shift+K)', link: 'Ссылка (Ctrl+K)',
    bullet: 'Маркированный список (Ctrl+Shift+8)', ordered: 'Нумерованный список (Ctrl+Shift+7)', task: 'Задача (Ctrl+Shift+9)',
    quote: 'Цитата (Ctrl+Shift+Q)', codeBlock: 'Блок кода (Ctrl+Alt+K)', divider: 'Разделитель (Ctrl+Shift+H)',
    comment: 'Комментарий (Ctrl+/)', table: 'Вставить таблицу (Ctrl+Alt+T)', tableLabel: 'Таблица Markdown',
    insertRow: 'Вставить строку после', insertColumn: 'Вставить столбец после', column: 'Столбец', row: 'Строка', header: 'Заголовок',
    taskDone: 'Задача выполнена', line: 'Строка', markLine: 'Поставить или снять отметку строки', language: 'Язык кода', plainText: 'Обычный текст',
    outlineEmpty: 'Заголовков пока нет', untitledHeading: 'Заголовок без текста', collapse: 'Свернуть раздел', expand: 'Развернуть раздел',
    url: 'Адрес ссылки', urlHint: 'https://… или путь к файлу', cancel: 'Отмена', apply: 'Применить',
    keepDraft: 'Применить черновик', useFile: 'Загрузить с диска', overwrite: 'Перезаписать файл',
    saveConflict: 'Не удалось сохранить. Файл на диске изменился, пока у вас были несохранённые правки.',
    restoreDraft: 'Файл изменился. Черновик восстановлен в этой вкладке.',
    editConflict: 'Файл изменился в другом редакторе. Черновик остался в этой вкладке.',
    editRejected: 'VS Code отклонил изменение.', editFailed: 'Не удалось обновить документ.',
    saveFailed: 'Не удалось сохранить файл.', reloadFailed: 'Не удалось загрузить файл с диска.',
    openFailed: 'Не удалось открыть ссылку.',
    insertImage: 'Вставить изображение', imagePath: 'URL изображения или путь к файлу', imagePathHint: 'https://example.com/image.png или images/file.png',
    imageAlt: 'Описание изображения (необязательно)', imageOpenFailed: 'Не удалось открыть изображение. Проверьте URL или путь к файлу.',
    imageTooLarge: 'Изображение вне рабочего каталога превышает предел предпросмотра в 32 МиБ.',
    spreadsheet: 'Таблица', worksheet: 'Лист', worksheets: 'Листы книги', cell: 'Ячейка', cellValue: 'Значение или формула ячейки',
    changeCells: 'Редактирование ячеек', spreadsheetError: 'Не удалось открыть таблицу.', editCellsFailed: 'Не удалось обновить ячейки.',
    imagePreview: 'Предпросмотр изображения', editSource: 'Редактировать исходник', savedFormulaResult: 'Результат из сохранённого файла', formulaUnavailable: 'Эта формула недоступна для расчёта в AnyPeakZ',
    legacyFormulas: 'Чтобы сохранить формулы, выберите «Сохранить как» и укажите расширение .xlsx или .xlsm.',
    rowFormulaBounds: 'Результат выходит за последний столбец листа.',
    rowFormulaReference: 'Формула строки ссылается на отсутствующий лист или ячейку за пределами листа.',
    rowFormulaWidth: 'Укажите диапазоны строк одинаковой ширины или одну ячейку.',
    rowFormulaOccupied: 'Для результата формулы нужны пустые ячейки справа от начальной.',
    columnMenu: 'Сортировка и фильтр', filterColumn: 'Фильтр по значению', sortAscending: 'По возрастанию', sortDescending: 'По убыванию', resetColumn: 'Сбросить столбец',
    sortingRows: 'Сортировка строк…',
    zoomOut: 'Уменьшить', resetZoom: 'Сбросить масштаб', zoomIn: 'Увеличить',
    sameFormat: 'Укажите имя с исходным расширением файла.',
    chooseColor: 'Выбрать цвет', findDocument: 'Найти в документе', previousMatch: 'Предыдущее совпадение', nextMatch: 'Следующее совпадение',
    closeSearch: 'Закрыть поиск', noMatches: 'Совпадений нет', dataSource: 'Исходник', dataTree: 'Дерево', dataGraph: 'Граф', dataTable: 'Таблица',
    structuredEditor: 'Редактор структурированных данных', valueType: 'Тип значения', documentRoot: 'Документ', requiredKey: 'Введите допустимое имя.',
    duplicateKey: 'Такое имя уже существует.', invalidDocument: 'Не удалось отобразить документ. Проверьте синтаксис в исходнике.',
    couldNotEdit: 'Не удалось применить правку.', invalidName: 'Введите допустимое имя XML.', objectValue: 'Объект', arrayValue: 'Массив',
    numberValue: 'Число', booleanValue: 'Логическое', nullValue: 'Null', textValue: 'Текст', xmlElement: 'Элемент', xmlAttribute: 'Атрибут',
    entryName: 'Имя', renameEntry: 'Переименовать', addEntry: 'Добавить элемент', removeEntry: 'Удалить элемент', editEntry: 'Изменить значение', openBlock: 'Перейти к блоку'
};

Object.assign(en, {
    inspectVisual: 'Visual view',
    inspectMethod: 'Method', inspectPath: 'Path', inspectSummary: 'Summary', inspectStatus: 'Status', inspectURL: 'URL / Host',
    inspectDuration: 'Duration', inspectSize: 'Size', inspectTime: 'Time', inspectLevel: 'Level', inspectMessage: 'Message',
    inspectPosition: 'Position', inspectSourceId: 'Source ID',
    inspectStart: 'Start', inspectEnd: 'End', inspectText: 'Caption', inspectSchedule: 'Schedule', inspectType: 'Type', inspectCommand: 'Command',
    inspectLoad: 'Load more', inspectLoading: 'Loading…', inspectLoaded: 'Read', inspectEmpty: 'No entries to display.', inspectDetails: 'Details',
    inspectClose: 'Close', inspectShiftHint: 'Changing a timestamp shifts all following cues by the same amount.',
    inspectOneTiming: 'Change one timestamp at a time.', inspectBadTime: 'Enter a timestamp in the format shown.',
    inspectBadRange: 'The shift would make a cue start before zero or end before its start.',
    inspectChangeTiming: 'Change subtitle timing', inspectChangeSchedule: 'Change schedule', inspectAddJob: 'Add scheduled job',
    inspectBadSchedule: 'Enter a valid schedule and command or timer value.', inspectEveryMinutes: 'Every {n} minutes',
    inspectCronHint: 'Minute · hour · day of month · month · day of week. Use * for any value, */5 for a step, and 1-5 for a range.',
    inspectTimerHint: 'Calendar or monotonic timer. Examples: OnCalendar, OnBootSec, OnUnitActiveSec.',
    inspectProviderLimit: 'This file provider does not support loading large files in chunks.'
});
Object.assign(ru, {
    inspectVisual: 'Визуальный просмотр',
    inspectMethod: 'Метод', inspectPath: 'Путь', inspectSummary: 'Описание', inspectStatus: 'Статус', inspectURL: 'URL / Хост',
    inspectDuration: 'Длительность', inspectSize: 'Размер', inspectTime: 'Время', inspectLevel: 'Уровень', inspectMessage: 'Сообщение',
    inspectPosition: 'Смещение', inspectSourceId: 'ID источника',
    inspectStart: 'Начало', inspectEnd: 'Конец', inspectText: 'Реплика', inspectSchedule: 'Расписание', inspectType: 'Тип', inspectCommand: 'Команда',
    inspectLoad: 'Загрузить ещё', inspectLoading: 'Загрузка…', inspectLoaded: 'Прочитано', inspectEmpty: 'Нет записей для отображения.', inspectDetails: 'Подробности',
    inspectClose: 'Закрыть', inspectShiftHint: 'Изменение тайминга сдвигает все следующие реплики на ту же величину.',
    inspectOneTiming: 'Изменяйте по одному таймингу за раз.', inspectBadTime: 'Введите тайминг в показанном формате.',
    inspectBadRange: 'Из-за сдвига реплика начнётся раньше нуля или закончится раньше начала.',
    inspectChangeTiming: 'Изменить тайминг субтитров', inspectChangeSchedule: 'Изменить расписание', inspectAddJob: 'Добавить задание',
    inspectBadSchedule: 'Введите допустимое расписание и команду или значение таймера.', inspectEveryMinutes: 'Каждые {n} мин',
    inspectCronHint: 'Минута · час · день месяца · месяц · день недели. * — любое значение, */5 — шаг, 1-5 — диапазон.',
    inspectTimerHint: 'Календарный или монотонный таймер. Примеры: OnCalendar, OnBootSec, OnUnitActiveSec.',
    inspectProviderLimit: 'Этот источник файлов не поддерживает чтение больших файлов по частям.'
});

Object.assign(en, {
    apiOperations: 'Operations', apiRelations: 'Relationships', apiNodes: 'nodes', apiPathItem: 'Path item', apiReference: 'Reference',
    apiServers: 'Servers', apiTags: 'Filter by tag', apiAllTags: 'All tags', apiParameters: 'Parameters', apiIn: 'Location',
    apiRequestBody: 'Request body', apiResponses: 'Responses', apiExample: 'Example', apiDefault: 'Default', apiAllowedValues: 'Allowed values',
    apiRequired: 'Required', apiDeprecated: 'Deprecated', apiWebhooks: 'Webhooks', apiSecurity: 'Security', apiCallbacks: 'Callbacks',
    apiOverflow: 'Some fields in this large block can be viewed in the source.'
});
Object.assign(ru, {
    apiOperations: 'Операции', apiRelations: 'Связи', apiNodes: 'узл.', apiPathItem: 'Маршрут', apiReference: 'Ссылка',
    apiServers: 'Серверы', apiTags: 'Фильтр по тегу', apiAllTags: 'Все теги', apiParameters: 'Параметры', apiIn: 'Расположение',
    apiRequestBody: 'Тело запроса', apiResponses: 'Ответы', apiExample: 'Пример', apiDefault: 'По умолчанию', apiAllowedValues: 'Допустимые значения',
    apiRequired: 'Обязательный', apiDeprecated: 'Устаревший', apiWebhooks: 'Вебхуки', apiSecurity: 'Авторизация', apiCallbacks: 'Обратные вызовы',
    apiOverflow: 'Часть полей этого большого блока доступна в исходнике.'
});

Object.assign(en, {
    modelViewer: '3D preview', modelFit: 'Fit model', modelWire: 'Wireframe', modelGrid: 'Show grid', modelObjects: 'Scene objects',
    modelAnimation: 'Animation', modelPlay: 'Play animation', modelPause: 'Pause animation',
    modelLoading: 'Loading model…', modelBuilding: 'Preparing geometry…',
    modelLoadFailed: 'Could not preview this model.', modelNoGeometry: 'This file contains no displayable geometry.',
    modelNoWebGL: '3D preview needs WebGL 2. Check hardware acceleration in VS Code.',
    modelMissingAssets: 'Some referenced materials or textures could not be loaded.',
    modelExternalAsset: 'Model resources must be local files in the model folder or workspace.',
    modelObject: 'Object', modelTriangles: 'triangles', modelPoints: 'points', modelMeshes: 'meshes',
    modelControls: 'Drag to orbit · Wheel to zoom · Right-drag to pan'
});
Object.assign(ru, {
    modelViewer: 'Предпросмотр 3D', modelFit: 'Вписать модель', modelWire: 'Каркас', modelGrid: 'Показать сетку', modelObjects: 'Объекты сцены',
    modelAnimation: 'Анимация', modelPlay: 'Воспроизвести анимацию', modelPause: 'Приостановить анимацию',
    modelLoading: 'Загрузка модели…', modelBuilding: 'Подготовка геометрии…',
    modelLoadFailed: 'Не удалось открыть предпросмотр модели.', modelNoGeometry: 'В файле нет геометрии для просмотра.',
    modelNoWebGL: 'Для 3D-предпросмотра нужен WebGL 2. Проверьте аппаратное ускорение в VS Code.',
    modelMissingAssets: 'Часть материалов или текстур модели не загрузилась.',
    modelExternalAsset: 'Ресурсы модели должны быть локальными файлами в папке модели или рабочей области.',
    modelObject: 'Объект', modelTriangles: 'треугольников', modelPoints: 'точек', modelMeshes: 'мешей',
    modelControls: 'Перетаскивание — вращение · Колесо — масштаб · Правая кнопка — сдвиг'
});

const languageOf = language => language?.toLowerCase().split(/[-_]/)[0] === 'ru' ? 'ru' : 'en';
const messagesFor = language => languageOf(language) === 'ru' ? ru : en;
module.exports = { languageOf, messagesFor };
