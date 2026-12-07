import { parseDelimited } from './delimited.js';
import { colorPicker, hexColors } from './colors.js';
import { sourceSession } from './source-session.js';
import { followTheme, t } from './ui.js';
import { searchPanel } from './search-panel.js';
import { mountViewTools } from './toolbar.js';
import { columnButton } from './column-controls.js';

const vscode = acquireVsCodeApi();
const prior = vscode.getState() || {};
const viewport = document.getElementById('sheet-viewport');
const surface = document.getElementById('sheet-surface');
const cellsLayer = document.getElementById('sheet-cells');
const headersLayer = document.getElementById('sheet-headers');
const tabs = document.getElementById('sheet-tabs');
const notice = document.getElementById('sheet-notice');
const address = document.getElementById('cell-address');
const field = document.getElementById('cell-value');
const inline = document.getElementById('sheet-edit');
const source = sourceSession(vscode, document.getElementById('sheet-source'), () => { if (mode === 'source') search.schedule(); });
const toolbar = document.querySelector('.toolbar');
const dimensions = getComputedStyle(document.body);
const rowHeight = parseFloat(dimensions.getPropertyValue('--sheet-row'));
const colWidth = parseFloat(dimensions.getPropertyValue('--sheet-column'));
const head = parseFloat(dimensions.getPropertyValue('--sheet-head'));
const gutter = parseFloat(dimensions.getPropertyValue('--sheet-index'));

let sheets = [];
let current;
let revision;
let delimited;
let mode = 'table';
let rowLimit = 1;
let columnLimit = 1;
let rowCount = 1;
let colCount = 1;
let active = { row: 0, column: 0 };
let cache = new Map();
const pending = new Map();
let sequence = 0;
let request;
let frame;
let draft;
let pendingSearch;
let searchCell;
let tableQuery = { sort: null, filters: {} };
let rowOrder;
let orderedRows = new Map();
let orderRequest;

const search = searchPanel(document.getElementById('sheet-workspace'), {
    find: query => new Promise(resolve => {
        pendingSearch?.resolve([]);
        if (mode === 'source') {
            pendingSearch = undefined;
            resolve(source.find(query));
            return;
        }
        pendingSearch = { id: ++sequence, resolve };
        vscode.postMessage({ type: 'search', query, id: pendingSearch.id });
    }),
    jump(hit) {
        if (mode === 'source') {
            source.reveal(hit);
            return;
        }
        navigateSheet(hit.sheet);
        if (rowOrder && !orderedRows.has(hit.row)) changeColumns({ sort: null, filters: {} });
        searchCell = hit;
        select(hit.row, hit.column, true, false);
    },
    clear() {
        if (mode === 'source') source.reveal(null);
        searchCell = undefined;
        schedule();
    }
});

function configureToolbar(available) {
    if (delimited === available) return;
    delimited = available;
    toolbar.querySelector('.top-actions')?.remove();
    mountViewTools(toolbar, { modes: available ? [['table', t.dataTable], ['source', t.dataSource]] : [],
        modeAttribute: 'data-sheet-mode', searchId: 'sheet-search' });
    document.getElementById('sheet-search').addEventListener('click', search.open);
    for (const button of toolbar.querySelectorAll('[data-sheet-mode]')) {
        button.addEventListener('click', () => setMode(button.dataset.sheetMode, true));
    }
    setMode(available && prior.mode === 'source' ? 'source' : 'table');
}

function setMode(next, focus = false) {
    finishEdit();
    mode = next;
    document.body.dataset.sheetMode = mode;
    viewport.hidden = mode === 'source';
    for (const button of toolbar.querySelectorAll('[data-sheet-mode]')) {
        button.setAttribute('aria-pressed', String(mode === button.dataset.sheetMode));
    }
    if (mode === 'source') source.show('delimited', focus);
    else {
        source.hide();
        request = undefined;
        schedule();
        if (focus) viewport.focus();
    }
    store();
    search.schedule();
}

function store() { vscode.setState({ ...vscode.getState(), mode, sheet: current, row: active.row, column: active.column }); }

const hasColumns = () => tableQuery.sort || Object.keys(tableQuery.filters).length;
function positionOf(row) {
    if (!rowOrder) return row;
    return orderedRows.get(row) ?? rowOrder.order.length + Math.max(0, row - rowOrder.used);
}
function rowAt(position) {
    if (!rowOrder) return position;
    return rowOrder.order[position] ?? rowOrder.used + position - rowOrder.order.length;
}

function requestOrder() {
    if (!hasColumns() || !current) return;
    orderRequest = ++sequence;
    vscode.postMessage({ type: 'row-order', id: orderRequest, sheet: current, revision, query: tableQuery });
}

function changeColumns(value) {
    tableQuery = value;
    orderRequest = undefined;
    if (!hasColumns()) { rowOrder = undefined; orderedRows = new Map(); request = undefined; }
    requestOrder();
    viewport.scrollTop = 0;
    schedule();
}

const key = (row, column) => row + ',' + column;
function letter(column) {
    let result = '';
    for (let number = column + 1; number; number = Math.floor((number - 1) / 26)) {
        result = String.fromCharCode(65 + (number - 1) % 26) + result;
    }
    return result;
}

function cellData(row, column) {
    for (const edit of [...pending.values()].reverse()) {
        if (edit.sheet !== current) continue;
        const change = edit.cells.get(key(row, column));
        if (change) return { value: change.value, display: change.value };
    }
    return cache.get(key(row, column));
}

function select(row, column, focus = false, focusGrid = true) {
    active = { row: Math.max(0, Math.min(rowLimit - 1, row)), column: Math.max(0, Math.min(columnLimit - 1, column)) };
    address.textContent = letter(active.column) + (active.row + 1);
    if (focus) {
        fit();
        const left = gutter + active.column * colWidth;
        const top = head + positionOf(active.row) * rowHeight;
        if (left < viewport.scrollLeft + gutter) viewport.scrollLeft = left - gutter;
        else if (left + colWidth > viewport.scrollLeft + viewport.clientWidth) viewport.scrollLeft = left + colWidth - viewport.clientWidth;
        if (top < viewport.scrollTop + head) viewport.scrollTop = top - head;
        else if (top + rowHeight > viewport.scrollTop + viewport.clientHeight) viewport.scrollTop = top + rowHeight - viewport.clientHeight;
        if (focusGrid) viewport.focus({ preventScroll: true });
    }
    if (!draft) field.value = cellData(active.row, active.column)?.value ?? '';
    store();
    schedule();
}

function fit() {
    const sheet = sheets.find(item => item.name === current);
    if (!sheet) return;
    const visibleRows = Math.ceil(Math.max(0, viewport.clientHeight - head) / rowHeight);
    const visibleCols = Math.ceil(Math.max(0, viewport.clientWidth - gutter) / colWidth);
    const dataRows = rowOrder ? rowOrder.order.length : sheet.rows;
    const availableRows = rowOrder ? Math.min(rowLimit, dataRows + rowLimit - rowOrder.used) : rowLimit;
    rowCount = Math.min(availableRows, Math.max(visibleRows, dataRows + 1, positionOf(active.row) + 2));
    colCount = Math.min(columnLimit, Math.max(visibleCols, sheet.columns + 1, active.column + 2));
    surface.style.height = (head + rowHeight * rowCount) + 'px';
    surface.style.width = (gutter + colWidth * colCount) + 'px';
    viewport.setAttribute('aria-rowcount', String(rowCount));
    viewport.setAttribute('aria-colcount', String(colCount));
}

function at(parent, className, x, y, role, content) {
    const element = document.createElement('div');
    element.className = className;
    element.style.left = x + 'px';
    element.style.top = y + 'px';
    if (role) element.setAttribute('role', role);
    if (content !== undefined) element.textContent = content;
    parent.append(element);
    return element;
}

function schedule() {
    if (frame) return;
    frame = requestAnimationFrame(() => { frame = undefined; render(); });
}

function render() {
    if (!current || mode === 'source') return;
    fit();
    const { scrollLeft: x, scrollTop: y, clientWidth: width, clientHeight: height } = viewport;
    const firstColumn = Math.max(0, Math.floor(x / colWidth) - 1);
    const firstRow = Math.max(0, Math.floor(y / rowHeight) - 1);
    const endColumn = Math.min(colCount, Math.ceil((x + width - gutter) / colWidth) + 2);
    const endRow = Math.min(rowCount, Math.ceil((y + height - head) / rowHeight) + 2);
    const output = document.createDocumentFragment();
    const headers = document.createDocumentFragment();
    at(headers, 'sheet-header sheet-corner', x, y);
    for (let column = firstColumn; column < endColumn; column += 1) {
        const header = at(headers, 'sheet-header sheet-column-header' + (active.column === column ? ' active' : ''), gutter + column * colWidth,
            y, 'columnheader');
        header.append(columnButton(letter(column), String(column), tableQuery, changeColumns));
    }
    for (let position = firstRow; position < endRow; position += 1) {
        const row = rowAt(position);
        const top = head + position * rowHeight;
        const container = at(output, 'sheet-row', 0, top, 'row');
        container.setAttribute('aria-rowindex', String(position + 1));
        at(headers, 'sheet-header sheet-row-header' + (active.row === row ? ' active' : ''), x, top, 'rowheader', row + 1);
        for (let column = firstColumn; column < endColumn; column += 1) {
            const data = cellData(row, column);
            const cell = at(container, 'sheet-cell', gutter + column * colWidth, 0, 'gridcell');
            paintCell(cell, data, row, column);
            cell.dataset.row = row;
            cell.dataset.column = column;
            cell.id = 'workbook-cell-' + row + '-' + column;
            cell.setAttribute('aria-colindex', String(column + 1));
            if (searchCell?.sheet === current && searchCell.row === row && searchCell.column === column) cell.classList.add('search-active-cell');
            if (active.row === row && active.column === column) cell.setAttribute('aria-selected', 'true');
        }
    }
    cellsLayer.replaceChildren(output);
    headersLayer.replaceChildren(headers);
    const activeId = 'workbook-cell-' + active.row + '-' + active.column;
    if (document.getElementById(activeId)) viewport.setAttribute('aria-activedescendant', activeId);
    else viewport.removeAttribute('aria-activedescendant');
    if (!draft && document.activeElement !== field) field.value = cellData(active.row, active.column)?.value ?? '';
    const cols = endColumn - firstColumn;
    const rows = endRow - firstRow;
    const stamp = [current, revision, firstRow, firstColumn, rows, cols].join('|');
    if (rows > 0 && cols > 0 && request?.stamp !== stamp) {
        request = { id: ++sequence, stamp };
        const rowNumbers = rowOrder ? Array.from({ length: rows }, (_, index) => rowAt(firstRow + index)) : undefined;
        vscode.postMessage({ type: 'range', id: request.id, sheet: current, row: firstRow, column: firstColumn, rows, columns: cols, rowNumbers });
    }
}

function paintCell(cell, data, row, column) {
    if (!data) return;
    const { display, value, formula } = data;
    if (formula) {
        const detail = formula === 'cached' ? t.savedFormulaResult : formula === 'unavailable' ? t.formulaUnavailable : '';
        cell.title = detail ? value + '\n' + detail : value;
    }
    let start = 0;
    const sheet = current;
    const offset = value.startsWith("'") && display === value.slice(1) ? 1 : 0;
    for (const match of hexColors(display)) {
        const at = match.index + offset;
        const picker = colorPicker(match[0], color => {
            const latest = cellData(row, column);
            if (current !== sheet || latest?.formula || latest?.value.slice(at, at + match[0].length) !== match[0]) return;
            const changed = latest.value.slice(0, at) + color + latest.value.slice(at + match[0].length);
            applyEdits([{ row, column, value: latest.literalFormula ? "'" + changed : changed }]);
        }, t.chooseColor);
        picker.disabled = Boolean(formula) || display !== value.slice(offset);
        cell.append(display.slice(start, match.index), picker);
        start = match.index;
    }
    cell.append(display.slice(start));
}

function applyEdits(edits) {
    if (!edits.length) return;
    const id = ++sequence;
    pending.set(id, { sheet: current, cells: new Map(edits.map(edit => [key(edit.row, edit.column), edit])) });
    notice.hidden = true;
    vscode.postMessage({ type: 'edit', id, sheet: current, edits });
    schedule();
}

function beginEdit(input, seed) {
    if (draft) finishEdit();
    const before = cellData(active.row, active.column)?.value ?? '';
    draft = { input, before, row: active.row, column: active.column };
    input.value = seed ?? before;
    if (input === inline) {
        inline.style.left = (gutter + active.column * colWidth) + 'px';
        inline.style.top = (head + positionOf(active.row) * rowHeight) + 'px';
        inline.hidden = false;
        inline.focus({ preventScroll: true });
    }
    if (seed !== undefined || input === inline) input.setSelectionRange(input.value.length, input.value.length);
}

function finishEdit(cancel = false) {
    if (!draft) return;
    const { input, row, column, before } = draft;
    const value = input.value;
    draft = undefined;
    if (input === inline) inline.hidden = true;
    if (!cancel && before !== value) applyEdits([{ row, column, value }]);
    field.value = cancel ? before : value;
}

function navigateSheet(name) {
    if (current === name) return;
    finishEdit();
    current = name;
    changeColumns({ sort: null, filters: {} });
    cache.clear();
    request = undefined;
    viewport.scrollTop = viewport.scrollLeft = 0;
    select(0, 0);
    renderTabs();
}

function renderTabs() {
    tabs.hidden = sheets.length <= 1;
    const buttons = sheets.map(sheet => {
        const button = document.createElement('button');
        button.type = 'button';
        button.setAttribute('role', 'tab');
        button.setAttribute('aria-selected', String(sheet.name === current));
        button.textContent = sheet.name;
        button.addEventListener('click', () => navigateSheet(sheet.name));
        return button;
    });
    tabs.replaceChildren(...buttons);
}

viewport.addEventListener('scroll', schedule, { passive: true });
new ResizeObserver(schedule).observe(viewport);
cellsLayer.addEventListener('click', event => {
    if (event.target.closest('.hex-picker')) return;
    const cell = event.target.closest('.sheet-cell');
    if (!cell) return;
    if (draft) finishEdit();
    select(Number(cell.dataset.row), Number(cell.dataset.column), true);
});
cellsLayer.addEventListener('dblclick', event => {
    if (event.target.closest('.hex-picker')) return;
    if (event.target.closest('.sheet-cell')) beginEdit(inline);
});
field.addEventListener('focus', () => beginEdit(field));
for (const input of [field, inline]) {
    input.addEventListener('blur', () => { if (draft?.input === input) finishEdit(); });
    input.addEventListener('keydown', event => {
        if (event.isComposing || (event.altKey && event.key === 'Enter')) return;
        if (event.key === 'Escape') { event.preventDefault(); finishEdit(true); viewport.focus(); }
        else if (event.key === 'Enter' || event.key === 'Tab') {
            event.preventDefault();
            finishEdit();
            const step = event.shiftKey ? -1 : 1;
            const next = Math.max(0, Math.min(rowCount - 1, positionOf(active.row) + (event.key === 'Enter' ? step : 0)));
            select(rowAt(next), active.column + (event.key === 'Tab' ? step : 0), true);
        }
    });
}
viewport.addEventListener('keydown', event => {
    if (event.target !== viewport || event.isComposing || event.ctrlKey || event.metaKey || event.altKey || !current) return;
    const { row, column } = active;
    const movement = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1],
        Tab: [0, event.shiftKey ? -1 : 1], PageUp: [-Math.max(1, Math.floor(viewport.clientHeight / rowHeight) - 2), 0],
        PageDown: [Math.max(1, Math.floor(viewport.clientHeight / rowHeight) - 2), 0], Home: [0, -column] }[event.key];
    if (movement) {
        const position = positionOf(row) + movement[0];
        select(rowAt(Math.max(0, rowOrder ? Math.min(rowCount - 1, position) : position)), column + movement[1], true);
    }
    else if (event.key === 'Enter' || event.key === 'F2') beginEdit(inline);
    else if (event.key === 'Delete' || event.key === 'Backspace') applyEdits([{ row, column, value: '' }]);
    else if (event.key.length === 1) beginEdit(inline, event.key);
    else return;
    event.preventDefault();
});
viewport.addEventListener('copy', event => {
    if (draft || !event.clipboardData) return;
    event.clipboardData.setData('text/plain', cellData(active.row, active.column)?.value ?? '');
    event.preventDefault();
});
viewport.addEventListener('paste', event => {
    if (draft || !current || !event.clipboardData) return;
    const text = event.clipboardData.getData('text/plain');
    if (!text) return;
    const { rows } = parseDelimited(text, '\t');
    const position = positionOf(active.row);
    const edits = rows.flatMap((values, row) => values.slice(0, columnLimit - active.column)
        .map((value, column) => ({ row: rowAt(position + row), column: active.column + column, value })))
        .filter(edit => edit.row < rowLimit);
    applyEdits(edits);
    event.preventDefault();
});
document.addEventListener('keydown', event => {
    if (event.code !== 'KeyS' || !(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey || !current) return;
    event.preventDefault();
    event.stopPropagation();
    finishEdit();
    if (mode === 'source') source.save();
    else vscode.postMessage({ type: 'save' });
}, true);

window.addEventListener('message', ({ data }) => {
    if (data.type === 'initialize' || data.type === 'refresh') {
        const visible = data.sheets.filter(sheet => !sheet.hidden);
        sheets = visible.length ? visible : data.sheets;
        rowLimit = data.rowLimit;
        columnLimit = data.columnLimit;
        revision = data.revision;
        if (!sheets.some(sheet => sheet.name === current)) {
            current = sheets.find(sheet => sheet.name === prior.sheet)?.name ?? sheets[0]?.name;
            select(Number(prior.row) || 0, Number(prior.column) || 0);
        }
        configureToolbar(data.delimited);
        requestOrder();
        renderTabs();
        if (mode !== 'source') schedule();
        search.schedule();
    } else if (data.type === 'row-order' && data.id === orderRequest && data.sheet === current && data.revision === revision) {
        rowOrder = data.order ? data : undefined;
        orderedRows = new Map((rowOrder?.order ?? []).map((row, position) => [row, position]));
        request = undefined;
        if (rowOrder && !orderedRows.has(active.row) && active.row < rowOrder.used) select(rowOrder.order[0] ?? rowOrder.used, active.column);
        schedule();
    } else if (data.type === 'requestSearch') {
        search.open();
    } else if (data.type === 'searchResult' && pendingSearch?.id === data.id) {
        pendingSearch.resolve(data.hits);
        pendingSearch = undefined;
    } else if (data.type === 'range' && data.id === request?.id && data.sheet === current && data.revision === revision) {
        cache = new Map(data.cells.map(cell => [key(cell.row, cell.column), cell]));
        for (const [id, edit] of pending) {
            if (edit.sheet === current && edit.revision !== undefined && edit.revision <= revision) pending.delete(id);
        }
        schedule();
    } else if (data.type === 'edited') {
        if (data.error) {
            pending.delete(data.id);
            notice.hidden = false;
            notice.textContent = data.error;
        } else {
            const edit = pending.get(data.id);
            if (edit) edit.revision = data.revision;
            request = undefined;
        }
        schedule();
    }
});

followTheme();
vscode.postMessage({ type: 'ready' });
