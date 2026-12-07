import { dataFormat, structuredModel } from './data-model.js';
import { dataSource } from './data-source.js';
import { connectDocument } from './document-channel.js';
import { colorPicker, hexColors } from './colors.js';
import { textHits } from './search-text.js';
import { searchPanel } from './search-panel.js';
import { dismissDialogOnBackdrop, followTheme, t } from './ui.js';
import { mountViewTools, toolbarButton } from './toolbar.js';
import { columnButton } from './column-controls.js';
import { orderRows } from './column-query.js';
import { graphCanvas, graphViewport, graphZoomControls } from './graph-viewport.js';

mountViewTools(document.querySelector('.toolbar'), {
    modes: [['visual', t.imagePreview], ['tree', t.dataTree], ['graph', t.dataGraph], ['table', t.dataTable], ['source', t.dataSource]],
    modeAttribute: 'data-data-mode', searchId: 'data-search'
});

const vscode = acquireVsCodeApi();
const main = document.getElementById('data-content');
const error = document.getElementById('data-error');
const formats = document.getElementById('data-format-tools');
formats.append(toolbarButton('beautify', 'Beautify', 'data-beautify'), toolbarButton('minify', 'Minify', 'data-minify'));
const buttons = [...document.querySelectorAll('[data-data-mode]')];
const dialog = document.getElementById('entry-dialog');
dismissDialogOnBackdrop(dialog);
const valueInput = document.getElementById('entry-value');
const valueLabel = document.getElementById('entry-label');
const kindInput = document.getElementById('entry-type');
const kindLabel = document.getElementById('entry-type-label');

let id;
let mode;
let text = '';
let model;
let source;
let activePath;
let openAction;
let positions = [];
let dataGraph;
const graphZoom = graphZoomControls(() => dataGraph);
graphZoom.group.hidden = true;
document.querySelector('.toolbar > .tools').append(graphZoom.group);
let envColumns = { sort: null, filters: {} };
const closed = new Set();
const labels = { object: t.objectValue, array: t.arrayValue, number: t.numberValue, boolean: t.booleanValue,
    null: t.nullValue, text: t.textValue, element: t.xmlElement, attribute: t.xmlAttribute };

const channel = connectDocument(vscode, {
    initialize(value, data, saved) {
        id = dataFormat(data.filename);
        text = value;
        const available = id === 'ini' ? ['source'] : id === 'env' ? ['table', 'source'] : ['tree', 'graph', 'source'];
        if (/\.svg$/i.test(data.filename)) available.unshift('visual');
        for (const button of buttons) button.hidden = !available.includes(button.dataset.dataMode);
        setMode(available.includes(saved.mode) ? saved.mode : available[0]);
    },
    replace(value) {
        text = value;
        if (mode === 'source') source.replace(value);
        else render();
        search.schedule();
    },
    busy(value) { main.inert = value; },
    state: () => ({ mode }),
    message(data) { if (data.type === 'requestSearch') search.open(); }
});

const search = searchPanel(document.getElementById('data-workspace'), {
    find: query => textHits(text, query),
    jump(hit) {
        if (mode === 'visual') { setMode('source'); return; }
        if (mode === 'source') { source.reveal(hit); return; }
        const target = positions.filter(node => (node.entry?.[0] ?? node.from) <= hit.from && (node.entry?.[1] ?? node.to) >= hit.to)
            .sort((a, b) => b.depth - a.depth)[0];
        activePath = target?.path;
        if (target && mode === 'tree') {
            for (const ancestor of target.parents) closed.delete(ancestor);
            render();
        }
        mark(true);
    },
    clear() {
        activePath = undefined;
        if (mode === 'source') source?.reveal(null);
        else mark(false);
    }
});

function showError(message = '') {
    error.hidden = !message;
    error.textContent = message;
}

function setMode(next) {
    if (mode === next) return;
    dataGraph?.destroy();
    dataGraph = undefined;
    source?.destroy();
    source = undefined;
    mode = next;
    main.dataset.mode = mode;
    graphZoom.group.hidden = mode !== 'graph';
    graphZoom.update();
    main.replaceChildren();
    showError();
    for (const button of buttons) button.setAttribute('aria-pressed', String(mode === button.dataset.dataMode));
    formats.hidden = mode !== 'source' || !['json', 'jsonc', 'json5', 'xml'].includes(id);
    if (mode === 'source') {
        source = dataSource(main, text, id, value => {
            text = value;
            channel.edit(text);
            showError();
            search.schedule();
        });
    } else render();
    channel.store();
    search.reselect();
}

function update(action) {
    try {
        const next = action();
        if (typeof next !== 'string' || next === text) return;
        structuredModel(next, id);
        text = next;
        if (mode === 'source') source.replace(next);
        else render();
        channel.edit(next);
        search.schedule();
        showError();
    } catch (reason) {
        showError(t.couldNotEdit + ' ' + reason.message);
        if (mode !== 'source') render(false);
    }
}

function revealDialog(node, name) {
    openAction = { node, name };
    const add = name === 'add';
    const rename = name === 'rename';
    const array = node.kind === 'array';
    valueLabel.textContent = add ? t.entryName : rename ? t.renameEntry : t.cellValue;
    valueInput.value = add ? '' : rename ? node.key : node.value;
    valueInput.hidden = valueLabel.hidden = add && array;
    valueInput.required = add && !array && id !== 'xml';
    const types = id === 'xml' ? ['element', 'attribute', 'text'] : id === 'env' ? ['text']
        : ['text', 'number', 'boolean', ...(id === 'toml' ? [] : ['null']), 'object', 'array'];
    kindInput.replaceChildren(...types.map(type => new Option(labels[type], type)));
    kindLabel.hidden = kindInput.hidden = !add || id === 'env';
    dialog.returnValue = '';
    dialog.showModal();
    (valueInput.hidden ? kindInput : valueInput).focus();
    if (!add) valueInput.select();
}

dialog.addEventListener('close', () => {
    const entry = openAction;
    openAction = undefined;
    if (!entry || dialog.returnValue !== 'apply') return;
    const { node, name } = entry;
    update(() => name === 'add' ? node.add({ key: valueInput.value, type: kindInput.value }) : node[name](valueInput.value));
});

function button(label, content, action) {
    const element = document.createElement('button');
    element.type = 'button';
    element.title = label;
    element.setAttribute('aria-label', label);
    element.textContent = content;
    element.addEventListener('click', event => { event.preventDefault(); event.stopPropagation(); action(); });
    return element;
}

function label(text, className) {
    const element = document.createElement('span');
    element.className = className;
    element.textContent = text;
    return element;
}

function mountEntry(node, options = {}) {
    const entry = document.createElement('div');
    entry.className = 'data-entry';
    entry.dataset.path = node.path;
    const key = node.rename ? button(t.renameEntry + ' · ' + node.key, node.key, () => revealDialog(node, 'rename')) : label(node.key, '');
    key.className = 'data-key';
    key.title = node.key;
    entry.append(key);
    if (node.children && !options.title) {
        const summary = String(node.children.length);
        const count = options.link ? button(t.openBlock + ' · ' + node.key, summary + ' ↗', options.link) : label(summary, 'data-count');
        if (options.link) count.className = 'data-card-link';
        entry.append(count);
    } else if (node.value !== undefined) {
        const display = document.createElement('span');
        display.className = 'data-value';
        if (node.set) display.classList.add('data-editable-value');
        display.dataset.kind = node.kind;
        const match = node.set && hexColors(node.value).next().value;
        if (match) display.append(colorPicker(match[0], replacement => update(() => node.set(
            node.value.slice(0, match.index) + replacement + node.value.slice(match.index + match[0].length))), t.chooseColor));
        if (node.set) {
            const value = button(t.editEntry + ' · ' + node.key, node.value, () => revealDialog(node, 'set'));
            value.className = 'data-value';
            value.dataset.kind = node.kind;
            display.append(value);
        } else display.append(node.value);
        entry.append(display);
    }
    const actions = document.createElement('span');
    actions.className = 'data-actions';
    if (node.add && !options.link) actions.append(button(t.addEntry + ' · ' + node.key, '+', () => revealDialog(node, 'add')));
    if (node.remove && !options.title) actions.append(button(t.removeEntry + ' · ' + node.key, '−', () => update(node.remove)));
    if (actions.childElementCount) entry.append(actions);
    return entry;
}

function index(node, depth = 0, path = 'root', parents = []) {
    node.path = path;
    node.parents = parents;
    node.depth = depth;
    positions.push(node);
    node.children?.forEach((child, offset) => index(child, depth + 1, path + '/' + offset, [...parents, path]));
}

function treeNode(node) {
    if (!node.children) return mountEntry(node);
    const details = document.createElement('details');
    details.open = !closed.has(node.path);
    const summary = document.createElement('summary');
    const branch = document.createElement('div');
    branch.className = 'data-branch';
    const renderChildren = () => {
        if (!branch.childNodes.length) branch.append(...node.children.map(treeNode));
    };
    if (details.open) renderChildren();
    details.addEventListener('toggle', () => {
        if (details.open) { closed.delete(node.path); renderChildren(); mark(false); }
        else closed.add(node.path);
    });
    summary.append(mountEntry(node));
    details.append(summary, branch);
    return details;
}

function table(root) {
    const wrapper = document.createElement('div');
    wrapper.className = 'env-grid';
    const header = document.createElement('div');
    header.className = 'data-entry';
    const change = query => { envColumns = query; render(); };
    header.append(columnButton(t.entryName, 'key', envColumns, change), columnButton(t.cellValue, 'value', envColumns, change),
        button(t.addEntry, '+', () => revealDialog(root, 'add')));
    const rows = orderRows(root.children, envColumns, (node, field) => node[field]);
    wrapper.append(header, ...rows.map(node => mountEntry(node)));
    return wrapper;
}

function createGraph() {
    const board = document.createElement('div');
    board.className = 'data-graph graph-board';
    const canvas = document.createElement('canvas');
    canvas.setAttribute('aria-hidden', 'true');
    const layer = document.createElement('div');
    layer.className = 'graph-cards';
    board.append(canvas, layer);
    const width = 288;
    const cards = new Map();
    const positions = new Map();
    let connectors = [];
    const camera = graphViewport(board, { draw, moveNode(path, dx, dy) {
        const card = cards.get(path);
        if (!card) return;
        card.x += dx;
        card.y += dy;
        positions.set(card.key, { x: card.x, y: card.y });
    } });
    board.addEventListener('graphzoom', graphZoom.update);

    function locate(path) {
        const card = cards.get(path);
        if (card) camera.center(card.x + width / 2, card.y + card.element.offsetHeight / 2);
    }

    function updateCards(root) {
        layer.replaceChildren();
        cards.clear();
        connectors = [];
        const columns = [];
        function addCard(node, key) {
            const element = document.createElement('article');
            element.className = 'data-card';
            element.dataset.graphNode = node.path;
            element.style.width = `${width}px`;
            const header = mountEntry(node, { title: true });
            element.append(header);
            const card = { element, key };
            cards.set(node.path, card);
            (columns[node.depth] ??= []).push(card);
            layer.append(element);
            const siblings = new Map();
            for (const child of node.children || []) {
                const entry = mountEntry(child, child.children ? { link: () => locate(child.path) } : {});
                element.append(entry);
                if (!child.children) continue;
                const occurrence = siblings.get(child.key) ?? 0;
                siblings.set(child.key, occurrence + 1);
                const next = addCard(child, key + '/' + JSON.stringify([child.key, occurrence]));
                connectors.push({ from: card, to: next, entry });
            }
            return card;
        }
        addCard(root, 'root');
        const keys = new Set([...cards.values()].map(card => card.key));
        for (const key of positions.keys()) if (!keys.has(key)) positions.delete(key);
        for (const [depth, column] of columns.entries()) {
            let top = 26;
            for (const card of column) {
                const position = positions.get(card.key);
                card.x = position?.x ?? 26 + depth * (width + 58);
                card.y = position?.y ?? top;
                top += card.element.offsetHeight + 20;
            }
        }
        camera.refresh();
    }

    function draw(view) {
        const { x, y, zoom } = view;
        for (const card of cards.values()) {
            card.element.style.left = `${x + card.x * zoom}px`;
            card.element.style.top = `${y + card.y * zoom}px`;
            card.element.style.transform = `scale(${zoom})`;
        }
        const context = graphCanvas(canvas, view);
        if (!context) return;
        context.strokeStyle = getComputedStyle(board).getPropertyValue('--h2').trim();
        context.globalAlpha = .63;
        context.lineWidth = 1.5;
        for (const { from, to, entry } of connectors) {
            const x1 = from.x + width;
            const backwards = to.x <= from.x;
            const x2 = to.x + (backwards ? width : 0);
            const middle = backwards ? Math.max(x1, x2) + 32 : (x1 + x2) / 2;
            const y1 = from.y + entry.offsetTop + entry.offsetHeight / 2;
            const y2 = to.y + to.element.firstElementChild.offsetHeight / 2;
            context.beginPath();
            context.moveTo(x1, y1);
            context.bezierCurveTo(middle, y1, middle, y2, x2, y2);
            context.stroke();
        }
    }
    main.replaceChildren(board);
    return { ...camera, get zoom() { return camera.zoom; }, locate, updateCards };
}

function mark(scroll) {
    main.querySelectorAll('.search-active-block').forEach(element => element.classList.remove('search-active-block'));
    if (activePath === undefined) return;
    const matches = [...main.querySelectorAll('[data-path]')].filter(element => element.dataset.path === activePath);
    for (const element of matches) element.classList.add('search-active-block');
    if (scroll && dataGraph) {
        const card = matches.at(-1)?.closest('[data-graph-node]');
        if (card) dataGraph.locate(card.dataset.graphNode);
    } else if (scroll) matches.at(-1)?.scrollIntoView({ block: 'center', inline: 'nearest' });
}

function render(clear = true) {
    positions = [];
    let node;
    try {
        if (mode === 'visual') {
            const preview = document.createElement('div');
            preview.className = 'svg-preview';
            const image = document.createElement('img');
            image.alt = t.imagePreview;
            image.addEventListener('error', () => { if (image.isConnected) showError(t.invalidDocument); });
            image.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(text.replace(/^\uFEFF/, ''));
            preview.append(image);
            main.replaceChildren(preview);
            if (clear) showError();
            return;
        }
        model = structuredModel(text, id);
        index(model.root);
        if (mode === 'table') node = table(model.root);
        else if (mode === 'graph') {
            dataGraph ??= createGraph();
            dataGraph.updateCards(model.root);
        }
        else {
            node = document.createElement('div');
            node.className = 'data-tree';
            node.append(treeNode(model.root));
        }
        if (node) main.replaceChildren(node);
        if (clear) showError();
        mark(false);
    } catch (reason) {
        dataGraph?.destroy();
        dataGraph = undefined;
        main.replaceChildren();
        showError(t.invalidDocument + ' ' + reason.message);
    }
}

for (const control of buttons) control.addEventListener('click', () => { if (id) setMode(control.dataset.dataMode); });
for (const [action, pretty] of [['data-beautify', true], ['data-minify', false]]) {
    document.getElementById(action).addEventListener('click', () => {
        if (mode === 'source') update(() => structuredModel(text, id).format(pretty));
    });
}
document.getElementById('data-search').addEventListener('click', search.open);
document.addEventListener('keydown', event => {
    if (!(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey || event.code !== 'KeyS') return;
    event.preventDefault();
    event.stopPropagation();
    channel.save();
}, true);

followTheme();
vscode.postMessage({ type: 'ready' });
