import { dismissDialogOnBackdrop, followTheme, t } from './ui.js';
import { mountViewTools } from './toolbar.js';
import { searchPanel } from './search-panel.js';
import { graphView } from './inspect-graph.js';
import { graphZoomControls } from './graph-viewport.js';
import { apiView } from './inspect-api-view.js';
import { sourceSession } from './source-session.js';
import { milliseconds, timecode } from './subtitle-time.js';
import { columnButton } from './column-controls.js';
import { inspectColumns } from './column-query.js';

const vscode = acquireVsCodeApi();
const get = id => document.getElementById('inspect-' + id);
const viewport = get('viewport');
const sheet = get('sheet');
const columns = get('columns');
const graphStage = get('graph');
const matchPane = get('match');
const load = get('load');
const next = get('next');
const dialog = get('dialog');
dismissDialogOnBackdrop(dialog);
const errorBox = get('error');
const graph = graphView(graphStage, openRow);
const zoomControls = graphZoomControls(() => graph);
const api = apiView(sheet, get('api-heading'), viewport, openRow);
const number = new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 });
let format;
let revision;
let mode;
let rows = [];
let serial = 0;
let pageId;
let busy = false;
let done = false;
let bytes = 0;
let total = 0;
let size = 36;
let match;
let query = '';
let wantedTop;
let renderKey = '';
let graphChanged = false;
let raf;
let dialogAction;
let pendingEdit;
let tableQuery = { sort: null, filters: {} };
let sorting = false;
const searches = new Map();
const rawHost = get('source-editor');
const rawSource = sourceSession(vscode, rawHost, () => { if (richSource) find.schedule(); });
let richSource = false;
const eagerSourceLimit = 1024 * 1024;

const names = { api: 'OpenAPI / Swagger', subtitles: t.inspectSubtitles, log: t.inspectLogs, graphql: 'GraphQL', sql: 'SQL',
    network: 'HAR / NetLog', cron: 'Cron / systemd', diagram: t.inspectDiagram, source: t.dataSource };
const visual = {
    api: [[], ''],
    network: [[t.line, t.inspectMethod, t.inspectURL, t.inspectStatus, t.inspectDuration, t.inspectSize], '48px 66px minmax(120px, 1fr) 68px 90px 80px'],
    log: [[t.line, t.inspectTime, t.inspectLevel, t.inspectMessage], '58px minmax(110px, .85fr) 76px minmax(160px, 3fr)'],
    subtitles: [[t.line, t.inspectStart, t.inspectEnd, t.inspectText], '53px minmax(90px, .55fr) minmax(90px, .55fr) minmax(130px, 2fr)'],
    cron: [[t.line, t.inspectSchedule, t.inspectCommand], '50px minmax(120px, .8fr) minmax(145px, 2fr)'],
    sql: [[t.line, t.inspectType, t.entryName, t.inspectSummary], '54px minmax(95px, .66fr) minmax(85px, .7fr) minmax(110px, 1.4fr)'],
    graphql: [[t.line, t.inspectType, t.entryName, t.inspectSummary], '54px minmax(85px, .65fr) minmax(90px, .7fr) minmax(120px, 1.4fr)']
};
const canGraph = () => ['api', 'graphql', 'sql', 'diagram'].includes(format.kind);
const canEdit = () => ['cron', 'subtitles'].includes(format.kind);
const cellText = value => String(value ?? '');
const present = (...values) => values.filter(Boolean).join(' · ');
const el = (tag, className, value) => {
    const element = document.createElement(tag);
    if (className) element.className = className;
    if (value !== undefined) element.textContent = value;
    return element;
};
const chip = (value, tone = cellText(value).toLowerCase()) => {
    if (value === '' || value == null) return '';
    const element = el('span', 'inspect-chip', value);
    element.dataset.tone = tone;
    return element;
};
const status = value => chip(value, cellText(value).charAt(0));
function rowKey(row) { return [row.location, row.column ?? 0, row.group, row.method, row.from, row.to, row.name, row.schedule].join('|'); }

function toolbar() {
    const bar = document.querySelector('.toolbar');
    bar.querySelector('.top-actions')?.remove();
    const views = [];
    if (visual[format.kind]) views.push([format.kind === 'network' ? 'table' : 'visual',
        format.kind === 'network' ? t.dataTable : t.inspectVisual]);
    if (canGraph()) views.push(['graph', t.dataGraph]);
    views.push(['source', t.dataSource]);
    mountViewTools(bar, { modes: views, modeAttribute: 'data-inspect-mode', searchId: 'inspect-search' });
    bar.querySelectorAll('[data-inspect-mode]').forEach(button => button.addEventListener('click', () => {
        setMode(button.dataset.inspectMode === 'table' ? 'visual' : button.dataset.inspectMode);
    }));
    get('search').addEventListener('click', () => find.open());
    const actions = get('actions');
    actions.replaceChildren();
    if (format.kind === 'cron') {
        const button = el('button', 'toolbar-icon-button', '+');
        button.type = 'button';
        button.title = t.inspectAddJob;
        button.setAttribute('aria-label', button.title);
        button.addEventListener('click', () => openRow(null));
        actions.append(button);
    }
    if (canGraph()) {
        actions.append(zoomControls.group);
        showZoom();
    }
    const edit = el('button', 'toolbar-icon-button', '✎');
    edit.id = 'inspect-edit-source';
    edit.type = 'button';
    edit.title = t.editSource;
    edit.setAttribute('aria-label', t.editSource);
    edit.hidden = mode !== 'source' || richSource || total <= eagerSourceLimit;
    edit.addEventListener('click', () => openSourceEditor(true));
    actions.append(edit);
}

function showZoom() {
    zoomControls.group.hidden = mode !== 'graph';
    zoomControls.update();
}
graphStage.addEventListener('graphzoom', showZoom);
graphStage.addEventListener('graphpan', () => { if (graph.nearEnd()) loadMore(); });

function sourceLanguage() {
    if (format.kind === 'api') return format.json ? 'json' : 'yaml';
    if (format.kind === 'network') return 'json';
    if (format.kind === 'cron' && format.extension === 'timer') return 'ini';
    return format.kind;
}

function openSourceEditor(focus = false) {
    richSource = true;
    pageId = undefined;
    viewport.hidden = true;
    document.querySelector('.inspect-footer').hidden = true;
    get('edit-source').hidden = true;
    matchPane.hidden = true;
    rawSource.show(sourceLanguage(), focus);
    find.schedule();
}

function setMode(value, retain = false) {
    if (!retain && mode === value) return;
    mode = value;
    showZoom();
    vscode.setState({ ...vscode.getState(), mode });
    richSource = false;
    rawSource.hide();
    viewport.hidden = false;
    document.querySelector('.inspect-footer').hidden = false;
    get('edit-source').hidden = mode !== 'source' || total <= eagerSourceLimit || rawSource.loaded;
    document.body.dataset.mode = mode;
    renderColumns();
    size = mode === 'source' ? 24 : format.kind === 'subtitles' ? 52 : 36;
    sheet.style.setProperty('--row-height', size + 'px');
    graphStage.hidden = mode !== 'graph';
    sheet.hidden = mode === 'graph';
    document.querySelectorAll('[data-inspect-mode]').forEach(button => {
        button.setAttribute('aria-pressed', String(mode === button.dataset.inspectMode ||
            (mode === 'visual' && button.dataset.inspectMode === 'table')));
    });
    const hint = format.kind === 'subtitles' ? t.inspectShiftHint :
        format.kind === 'cron' ? (format.extension === 'timer' ? t.inspectTimerHint : t.inspectCronHint) : '';
    get('hint').textContent = mode === 'source' ? '' : hint;
    get('hint').title = get('hint').textContent;
    rows = [];
    api.clear();
    get('api-heading').hidden = format.kind !== 'api' || mode === 'source';
    sheet.classList.toggle('api-sheet', format.kind === 'api' && mode === 'visual');
    viewport.dataset.kind = format.kind;
    if (!retain) { wantedTop = undefined; match = undefined; query = ''; matchPane.hidden = true; }
    if (mode === 'graph') { graph.setRows([], format.kind === 'diagram'); graphChanged = true; }
    sheet.replaceChildren();
    renderKey = '';
    sheet.style.height = '0px';
    viewport.scrollTo(0, 0);
    busy = false;
    done = false;
    sorting = false;
    bytes = 0;
    notice('');
    if (mode === 'source' && (rawSource.loaded || total <= eagerSourceLimit)) openSourceEditor();
    else loadMore(true);
    if (find.visible) find.schedule();
}

function renderColumns() {
    const shown = mode === 'visual' ? visual[format.kind] : null;
    document.body.style.setProperty('--inspect-grid', shown?.[1] ?? '66px minmax(0, 1fr)');
    const titles = shown?.[0].slice() ?? [];
    const keys = inspectColumns(format);
    if (mode === 'visual' && format.kind === 'network') {
        titles[0] = '#';
        if (format.netlog) {
            titles[1] = t.inspectType;
            titles[3] = t.inspectSourceId;
            titles[4] = t.inspectTime;
            titles[5] = '';
        }
    }
    columns.replaceChildren(...titles.map((title, index) => {
        const heading = el('span', 'inspect-cell');
        heading.setAttribute('role', 'columnheader');
        if (title && keys[index]) heading.append(columnButton(title, keys[index], tableQuery, next => {
            tableQuery = next;
            setMode(mode, true);
            wantedTop = undefined;
        }));
        else heading.textContent = title;
        return heading;
    }));
}

function loadMore(reset = false) {
    if (richSource || busy || done || revision === undefined) return;
    busy = true;
    footer();
    pageId = ++serial;
    vscode.postMessage({ type: 'page', id: pageId, mode, revision, reset, query: mode === 'visual' ? tableQuery : undefined });
}

function footer() {
    function measure(value) {
        if (value < 1024) return number.format(value) + ' B';
        if (value < 1048576) return number.format(value / 1024) + ' KiB';
        return number.format(value / 1048576) + ' MiB';
    }
    viewport.dataset.loadedBytes = bytes;
    viewport.dataset.totalBytes = total;
    const displayed = format.kind === 'api' && mode === 'visual' ? api.count : rows.length;
    viewport.dataset.loadedRows = displayed;
    next.disabled = busy;
    next.hidden = done;
    next.textContent = sorting ? t.sortingRows : busy ? t.inspectLoading : t.inspectLoad;
    get('empty').hidden = !done || Boolean(displayed);
    load.hidden = done && Boolean(displayed);
    get('progress').textContent = t.inspectLoaded + ' ' + measure(Math.min(bytes, total)) + ' / ' + measure(total);
}

function notice(message) {
    errorBox.hidden = !message;
    errorBox.textContent = message;
}

function syntax(target, value) {
    const pattern = /(?:"(?:\\.|[^"\\])*"|'(?:''|\\.|[^'\\])*')|(?:^\s*(?:#|\/\/|--|;).*$)|\b(?:SELECT|FROM|JOIN|WHERE|INSERT|CREATE|TABLE|ALTER|DROP|UPDATE|DELETE|VALUES|GROUP|BY|ORDER|WITH|RETURNING|TYPE|SCHEMA|INPUT|FRAGMENT|ENUM|QUERY|MUTATION|UNION|INTERFACE|GRAPH|FLOWCHART|PARTICIPANT|ONCALENDAR|TRUE|FALSE|NULL)\b|(?:-->|->|=>)|\b\d+(?:[.,:]\d+)*\b/gi;
    let position = 0;
    for (const token of value.slice(0, 2048).matchAll(pattern)) {
        target.append(value.slice(position, token.index));
        const term = token[0];
        const type = /^\s*(#|\/\/|--(?!>)|;)/.test(term) ? 'comment' : /^['"]/.test(term) ? 'string' :
            /^\d/.test(term) ? 'value' : /^[=<-]/.test(term) ? 'symbol' : 'keyword';
        target.append(el('span', 'inspect-syntax-' + type, term));
        position = token.index + term.length;
    }
    target.append(value.slice(position));
}

function highlight(target, value) {
    if (!query) { target.append(value); return; }
    const index = value.toLowerCase().indexOf(query.toLowerCase());
    if (index < 0) { target.append(value); return; }
    target.append(value.slice(0, index), el('mark', '', value.slice(index, index + query.length)), value.slice(index + query.length));
}

function cell(row, value, className, selected) {
    const element = el('span', 'inspect-cell' + (className ? ' ' + className : ''));
    element.setAttribute('role', 'cell');
    if (value instanceof Node) element.append(value);
    else if (className === 'syntax' && !selected) syntax(element, cellText(value));
    else if (selected) highlight(element, cellText(value));
    else element.textContent = value ?? '';
    row.append(element);
}

function rowElement(row, at) {
    const selected = match && match.mode === mode && rowKey(match.row) === rowKey(row);
    const element = el('div', 'inspect-row' + (selected ? ' is-match' : ''));
    element.style.top = `${at * size}px`;
    element.dataset.kind = format.kind;
    element.dataset.location = row.location;
    element.setAttribute('role', 'row');
    cell(element, row.column ? '↪' : row.location, 'numeric', false);
    if (mode === 'source') {
        cell(element, row.text, 'syntax', selected);
        return element;
    }
    element.tabIndex = 0;
    element.ariaLabel = t.inspectDetails + ' ' + row.location;
    element.addEventListener('click', () => { if (!window.getSelection()?.toString()) openRow(row); });
    element.addEventListener('keydown', event => { if (['Enter', ' '].includes(event.key)) { event.preventDefault(); openRow(row); } });
    const add = (value, classname) => cell(element, value, classname, selected);
    switch (format.kind) {
        case 'network': {
            add(chip(row.method));
            add(row.url || row.summary, 'inspect-path');
            add(format.netlog ? row.status : status(row.status));
            const duration = row.time === '' ? '' : el('span', 'inspect-duration', row.time + ' ms');
            if (duration) duration.style.setProperty('--duration', Math.min(100, Math.log2(Math.max(1, row.time) + 1) * 10) + '%');
            add(format.netlog ? row.summary : duration, 'numeric');
            add(row.size === '' ? '' : number.format(row.size) + ' B', 'numeric');
            break;
        }
        case 'log': {
            const tone = /ERROR|ERR|FATAL|CRITICAL/.test(row.level) ? 'error' : /^WARN/.test(row.level) ? 'warn' : row.level.toLowerCase();
            add(row.time, 'numeric');
            add(chip(row.level, tone));
            add(row.text);
            break;
        }
        case 'subtitles':
            add(row.start, 'inspect-path');
            add(row.end, 'inspect-path');
            add(row.text);
            break;
        case 'cron':
            add(row.schedule, 'inspect-path');
            add(row.command, 'inspect-code');
            break;
        default:
            add(chip(row.kind, 'post'));
            add(row.name, 'inspect-path');
            add(row.fields?.length ? row.fields.slice(0, 4).join(' · ') : row.raw);
    }
    return element;
}

function render() {
    if (richSource) return;
    if (mode === 'graph') {
        if (graphChanged) {
            graphChanged = false;
            graph.setRows(format.kind === 'api' ? api.graphRows() : rows, format.kind === 'diagram');
        }
        graph.draw(match);
    } else if (format?.kind === 'api' && mode === 'visual') {
        api.draw(match, query);
    } else {
        const start = Math.max(0, Math.floor(viewport.scrollTop / size) - 7);
        const end = Math.min(rows.length, start + Math.ceil(viewport.clientHeight / size) + 18);
        const key = [start, end, match ? rowKey(match.row) : '', query].join(':');
        if (key !== renderKey) {
            renderKey = key;
            sheet.replaceChildren(...rows.slice(start, end).map((row, index) => rowElement(row, start + index)));
        }
    }
}

function onScroll() {
    if (raf) return;
    raf = requestAnimationFrame(() => {
        raf = undefined;
        render();
        if (mode === 'graph') return;
        const content = sheet.offsetTop + sheet.offsetHeight;
        if (content > viewport.clientHeight && viewport.scrollTop + viewport.clientHeight + size * 9 >= content) loadMore();
    });
}

function showMatch(hit, value) {
    if (richSource) { rawSource.reveal(hit); return; }
    match = hit;
    query = value;
    let visible = false;
    if (hit.mode === mode) {
        if (mode === 'graph') visible = graph.locate(hit.row);
        else if (format.kind === 'api' && mode === 'visual') visible = api.locate(hit.row);
        else {
            const at = rows.findIndex(row => rowKey(row) === rowKey(hit.row));
            if (at >= 0) {
                viewport.scrollTop = Math.max(0, at * size - viewport.clientHeight / 3);
                visible = true;
            }
        }
    }
    matchPane.hidden = visible;
    if (!visible) {
        const text = el('code');
        highlight(text, hit.label);
        matchPane.replaceChildren(el('strong', '', hit.location), text);
    }
    render();
}

function stopSearch() {
    vscode.postMessage({ type: 'cancelSearch' });
    for (const resolve of searches.values()) resolve([]);
    searches.clear();
}

const find = searchPanel(get('workspace'), {
    find: query => new Promise(resolve => {
        stopSearch();
        if (richSource) { resolve(rawSource.find(query)); return; }
        const id = ++serial;
        searches.set(id, resolve);
        vscode.postMessage({ type: 'search', id, mode, query });
    }),
    jump: showMatch,
    visibility: shown => { if (!shown) stopSearch(); },
    clear: () => { match = undefined; query = ''; matchPane.hidden = true; if (richSource) rawSource.reveal(null); else render(); }
});
get('workspace').querySelector('.document-search-controls input').addEventListener('input', ({target}) => {
    if (!target.value) stopSearch();
});

function field(body, label, value, sample, onInput) {
    const wrapper = el('label', '', label);
    const input = el('input');
    input.value = value;
    input.placeholder = sample ?? '';
    input.spellcheck = false;
    if (onInput) input.addEventListener('input', () => onInput(input.value));
    wrapper.append(input);
    body.append(wrapper);
    return input;
}

function sendChange(change) {
    const id = ++serial;
    pendingEdit = id;
    notice('');
    vscode.postMessage({type: 'change', id, revision, change});
}

get('remove').addEventListener('click', () => {
    if (dialogAction?.remove) { dialogAction.remove(); dialog.close('delete'); }
});
dialog.querySelector('form').addEventListener('submit', event => {
    if (event.submitter?.value === 'apply') {
        event.preventDefault();
        if (dialogAction?.apply()) dialog.close('apply');
    }
});

function cronHelp(value, kind) {
    if (kind === 'timer') {
        if (/^OnCalendar$/.test(value)) return 'Mon..Fri *-*-* 09:00:00';
        if (/^(On.*Sec|AccuracySec|Randomized.*Sec)$/.test(value)) return '30s · 5min · 2h';
        if (/^(Persistent|WakeSystem|FixedRandomDelay|RemainAfterElapse|DeferReactivation|OnClockChange|OnTimezoneChange)$/.test(value)) return 'yes / no';
        if (value === 'Unit') return 'example.service';
        return t.inspectTimerHint;
    }
    if (/^@/.test(value.trim())) return '@reboot · @hourly · @daily · @weekly · @monthly';
    if (/^\*\/\d+\s+\*\s+\*\s+\*\s+\*$/.test(value.trim())) return t.inspectEveryMinutes.replace('{n}', value.match(/\d+/)[0]);
    return t.inspectCronHint;
}

function openRow(row) {
    const body = get('dialog-body');
    body.replaceChildren();
    dialogAction = null;
    get('remove').hidden = true;
    dialog.querySelector('[value="apply"]').hidden = !canEdit();
    dialog.querySelector('[value="cancel"]').textContent = canEdit() ? t.cancel : t.inspectClose;
    get('dialog-title').textContent = row ? present(row.group, row.name, row.url, row.schedule, row.start && t.inspectChangeTiming, !row.group && !row.name && !row.url && !row.schedule && !row.start ? t.inspectDetails + ' ' + row.location : '') : t.inspectAddJob;
    if (format.kind === 'api') {
        get('dialog-title').textContent = row.name ?? row.id;
        api.details(body, row);
    } else if (format.kind === 'subtitles') {
        let adjustedEnd = row.end;
        const originalStart = milliseconds(row.start, format.extension);
        const originalEnd = milliseconds(row.end, format.extension);
        const start = field(body, t.inspectStart, row.start, '', value => {
            const shifted = milliseconds(value.trim(), format.extension) + originalEnd - originalStart;
            if (!Number.isSafeInteger(shifted) || shifted < 0) return;
            adjustedEnd = timecode(shifted, format.extension, row.end);
            end.value = adjustedEnd;
        });
        const end = field(body, t.inspectEnd, row.end);
        body.append(el('small', '', t.inspectShiftHint), el('pre', '', row.text));
        dialogAction = { apply: () => {
            const startChanged = start.value.trim() !== row.start;
            const endChanged = end.value.trim() !== (startChanged ? adjustedEnd : row.end);
            if (startChanged && endChanged) {
                end.setCustomValidity(t.inspectOneTiming);
                end.reportValidity();
                end.setCustomValidity('');
                return false;
            }
            if (startChanged || endChanged) {
                const field = startChanged ? 'start' : 'end';
                sendChange({line: row.line, field, value: field === 'start' ? start.value : end.value});
            }
            return true;
        } };
    } else if (format.kind === 'cron') {
        const hint = el('small');
        const schedule = field(body, t.inspectSchedule, row?.schedule ?? '', format.extension === 'timer' ? 'OnCalendar' : '*/15 * * * *',
            value => { hint.textContent = cronHelp(value, format.extension); });
        const command = field(body, format.extension === 'timer' || row?.environment ? t.textValue : t.inspectCommand, row?.command ?? '',
            format.extension === 'timer' ? 'Mon..Fri *-*-* 09:00:00' : '');
        hint.textContent = cronHelp(schedule.value, format.extension);
        body.append(hint);
        get('remove').hidden = !row;
        const details = { line: row?.line, environment: Boolean(row?.environment) };
        dialogAction = {
            apply: () => { sendChange({ ...details, action: row ? 'change' : 'add', schedule: schedule.value, command: command.value }); return true; },
            remove: () => sendChange({ ...details, action: 'delete' })
        };
    } else {
        const lines = [
            present(row.method, row.status, row.time !== '' && row.time != null ? row.time + ' ms' : ''),
            row.summary, row.description, row.operationId, row.tags?.join(', '),
            row.start && present(row.start, row.end), row.fields?.join('\n'), row.edges?.join(' · '),
            row.label, row.raw || row.text
        ].filter(Boolean);
        body.append(el('pre', '', [...new Set(lines)].join('\n\n')));
    }
    if (!dialog.open) dialog.showModal();
}

next.addEventListener('click', () => loadMore());
viewport.addEventListener('scroll', onScroll, { passive: true });
viewport.addEventListener('wheel', event => {
    if (mode !== 'graph' && event.deltaY > 0 && viewport.scrollTop + viewport.clientHeight >= viewport.scrollHeight - 80) loadMore();
}, { passive: true });
new ResizeObserver(onScroll).observe(viewport);
document.addEventListener('keydown', event => {
    if (canSave(event)) {
        event.preventDefault();
        event.stopPropagation();
        if (richSource) rawSource.save();
        else vscode.postMessage({type: 'save'});
    } else if (mode === 'source' && !richSource && event.key === 'F2') {
        event.preventDefault();
        openSourceEditor(true);
    }
});

function canSave(event) {
    return format && (canEdit() || richSource) && (event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey && event.code === 'KeyS';
}

window.addEventListener('message', ({ data }) => {
    switch (data.type) {
        case 'refresh': {
            const previous = format;
            format = data.format;
            revision = data.revision;
            total = data.total;
            if (previous) wantedTop = viewport.scrollTop;
            get('title').textContent = names[format.kind];
            toolbar();
            const remembered = vscode.getState()?.mode;
            const initial = format.kind === 'source' ? 'source' : ['diagram', 'graphql'].includes(format.kind) ? 'graph' : 'visual';
            const valid = remembered === 'source' || (remembered === 'graph' && canGraph()) || (remembered === 'visual' && visual[format.kind]);
            if (previous && richSource && mode === 'source' && remembered === 'source') break;
            setMode(valid ? remembered : initial, Boolean(previous));
            break;
        }
        case 'page':
            if (data.id !== pageId) return;
            busy = false;
            done = data.done;
            sorting = Boolean(data.sorting);
            bytes = data.bytes ?? bytes;
            if (data.error) notice(t.invalidDocument + ' ' + data.error);
            rows.push(...data.rows);
            if (format.kind === 'api' && mode !== 'source') api.ingest(data.rows);
            sheet.style.height = `${rows.length * size}px`;
            graphChanged = true;
            render();
            footer();
            if (wantedTop !== undefined) {
                if (!done && viewport.scrollHeight - viewport.clientHeight < wantedTop) { loadMore(); break; }
                viewport.scrollTop = wantedTop;
                wantedTop = undefined;
            }
            if (!done && (sorting || (!rows.length && mode === 'visual' && Object.keys(tableQuery.filters).length) ||
                (mode !== 'graph' && data.rows.length && viewport.scrollHeight <= viewport.clientHeight))) loadMore();
            break;
        case 'matches':
            searches.get(data.id)?.(data.hits);
            searches.delete(data.id);
            break;
        case 'changed':
            if (data.id === pendingEdit) notice(data.error ?? '');
            break;
        case 'requestSearch': find.open(); break;
    }
});

followTheme();
vscode.postMessage({ type: 'ready' });
