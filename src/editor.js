import { createVisual } from './visual.js';
import { createSource } from './source.js';
import { configureAssets } from './schema.js';
import { difference, mergeText } from './text-sync.cjs';
import { dismissDialogOnBackdrop, followTheme, headingMenu, t } from './ui.js';
import { textHits } from './search-text.js';
import { searchPanel } from './search-panel.js';
import { mountViewTools } from './toolbar.js';

mountViewTools(document.querySelector('.toolbar'), {
    modes: [['visual', t.visual], ['source', t.source]], modeAttribute: 'data-mode', outline: true, searchId: 'find-document'
});

const vscode = acquireVsCodeApi();
const prior = vscode.getState() || {};
const container = document.getElementById('editor');
const outline = document.getElementById('outline');
const outlineToggle = document.getElementById('outline-toggle');
const outlineResize = document.getElementById('outline-resize');
const search = searchPanel(document.querySelector('.workspace'), {
    find: query => textHits(current, query),
    jump: (hit, query, scroll) => editor?.reveal(hit, query, scroll),
    clear: () => editor?.reveal(null),
    visibility() { presentSidebar(); if (!outline.hidden && editor) refresh(true); }
});
const notice = document.getElementById('notice');
const keepLocal = document.getElementById('keep-local');
const useFile = document.getElementById('use-file');
const dialog = document.getElementById('link-dialog');
dismissDialogOnBackdrop(dialog);
const url = document.getElementById('link-url');
const imageDialog = document.getElementById('image-dialog');
dismissDialogOnBackdrop(imageDialog);
const imageForm = imageDialog.querySelector('form');
const imagePath = document.getElementById('image-path');
const imageAlt = document.getElementById('image-alt');
const imageError = document.getElementById('image-error');
const imageApply = imageForm.querySelector('button[value=apply]');
const imageRequests = new Map();
let imageSerial = 0;
let imageSubmission;
const nonce = document.querySelector('meta[name=editor-nonce]').content;
const modeButtons = [...document.querySelectorAll('[data-mode]')];
const actionButtons = [...document.querySelectorAll('[data-action]')];

let mode = prior.mode === 'source' ? 'source' : 'visual';
let editor;
let current = '';
let server = '';
let version = 0;
let serial = 0;
let flight;
let conflict = false;
let saveRequested = false;
let saveConflict = false;
let resolving = false;
let saveChoice;
let outlineStamp;
let linkTarget;
let outlineWidth = Number(prior.outlineWidth) || 0;
let dragOutline;
let showOutline = false;
const heading = headingMenu(level => editor?.command('heading', level));
const collapsed = new Set(prior.collapsed || []);
const markedLines = new Set(prior.lines || []);
const lines = { has: line => markedLines.has(line), all: () => [...markedLines], toggle(line) {
    if (!markedLines.delete(line)) markedLines.add(line);
    editor?.refreshLines();
    saveState();
} };

function saveState() {
    vscode.setState({ mode, outline: showOutline, outlineWidth, collapsed: [...collapsed], lines: [...markedLines],
        ...(current !== server ? { draft: current, base: server } : {}) });
}

function showNotice(text = '', choice = '') {
    notice.hidden = !text;
    notice.querySelector('span').textContent = text;
    notice.dataset.choice = choice;
    keepLocal.hidden = !choice;
    useFile.hidden = !choice;
    keepLocal.textContent = choice === 'disk' ? t.overwrite : t.keepDraft;
}

function refresh(documentChanged = false) {
    heading.select(editor.heading());
    for (const button of actionButtons) {
        if (button.dataset.action !== 'image') button.setAttribute('aria-pressed', String(editor.active(button.dataset.action)));
    }
    if (outline.hidden || (!documentChanged && outlineStamp)) return;
    const headings = editor.headings();
    const stamp = JSON.stringify(headings);
    if (stamp === outlineStamp) return;
    outlineStamp = stamp;
    outline.replaceChildren();
    if (!headings.length) {
        const empty = document.createElement('p');
        empty.textContent = t.outlineEmpty;
        outline.append(empty);
    }
    const hierarchy = [];
    const occurrences = new Map();
    for (const [index, item] of headings.entries()) {
        while (hierarchy.length && hierarchy.at(-1).level >= item.level) hierarchy.pop();
        const label = item.label || t.untitledHeading;
        const stem = `${hierarchy.at(-1)?.key || ''}/${item.level}:${label}`;
        const occurrence = (occurrences.get(stem) || 0) + 1;
        occurrences.set(stem, occurrence);
        const key = `${stem}:${occurrence}`;
        const hidden = hierarchy.some(parent => collapsed.has(parent.key));
        const hasChildren = headings[index + 1]?.level > item.level;
        const row = document.createElement('div');
        row.className = 'outline-row';
        row.dataset.level = item.level;
        row.hidden = hidden;
        const expanded = !collapsed.has(key);
        const disclosure = document.createElement(hasChildren ? 'button' : 'span');
        disclosure.className = 'outline-disclosure';
        if (hasChildren) {
            disclosure.type = 'button';
            disclosure.setAttribute('aria-expanded', String(expanded));
            disclosure.title = `${expanded ? t.collapse : t.expand} · ${label}`;
            disclosure.setAttribute('aria-label', disclosure.title);
            disclosure.addEventListener('click', () => {
                if (!collapsed.delete(key)) collapsed.add(key);
                outlineStamp = undefined;
                refresh(true);
                [...outline.querySelectorAll('button.outline-disclosure')].find(button => button.dataset.branch === key)?.focus();
                saveState();
            });
            disclosure.dataset.branch = key;
        }
        const button = document.createElement('button');
        button.type = 'button';
        button.className = `outline-item md-h${item.level}`;
        const name = document.createElement('span');
        name.className = 'outline-label heading-look';
        name.textContent = label;
        const number = document.createElement('span');
        number.className = 'outline-number';
        number.textContent = String(item.line);
        button.append(name, number);
        button.title = `${label} · ${t.line} ${item.line}`;
        button.addEventListener('click', () => editor.jump(item.at));
        row.append(disclosure, button);
        outline.append(row);
        hierarchy.push({ key, level: item.level });
    }
}

function setMode(next, focus = false) {
    if (editor && mode === next) return;
    const anchor = editor?.scrollAnchor();
    editor?.destroy();
    container.replaceChildren();
    container.dataset.mode = mode = next;
    editor = mode === 'source' ? createSource(container, current, onEdit, nonce, lines)
        : createVisual(container, current, onEdit, href => vscode.postMessage({ type: 'open', href }), lines,
            path => requestImage('preview', path).then(result => result.source));
    for (const button of modeButtons) button.setAttribute('aria-pressed', String(button.dataset.mode === mode));
    outlineStamp = undefined;
    refresh(true);
    if (anchor) editor.restoreScroll(anchor);
    if (focus) editor.focus();
    saveState();
    search.reselect(!anchor);
}

function onEdit(text, documentChanged) {
    if (documentChanged) {
        moveMarkers(current, text);
        current = text;
        editor.refreshLines();
        flush();
        search.schedule();
    }
    refresh(documentChanged);
}

function moveMarkers(before, after) {
    if (before === after || !markedLines.size) return;
    const change = difference(before, after);
    const first = before.slice(0, change.from).split('\n').length;
    const removed = before.slice(change.from, change.to).split('\n').length - 1;
    const added = change.insert.split('\n').length - 1;
    const atStart = change.from === 0 || before[change.from - 1] === '\n';
    if (added === removed) return;
    const previous = [...markedLines];
    markedLines.clear();
    for (const line of previous) {
        if (line < first || (line === first && !atStart)) markedLines.add(line);
        else if (line > first + removed || (line === first + removed && atStart)) markedLines.add(line + added - removed);
        else if (added) markedLines.add(first + Math.min(line - first, added - 1));
    }
}

function flush() {
    saveState();
    if (conflict || flight || resolving) return;
    if (current !== server) {
        flight = { id: ++serial, text: current };
        vscode.postMessage({ type: 'edit', id: flight.id, text: current, base: server });
    } else if (saveChoice) {
        const choice = saveChoice;
        saveChoice = undefined;
        resolving = true;
        container.inert = true;
        vscode.postMessage({ type: 'resolveSave', choice });
    } else if (saveRequested) {
        saveRequested = false;
        vscode.postMessage({ type: 'save' });
    }
}

function setCurrent(text) {
    moveMarkers(current, text);
    current = text;
    editor?.replace(text);
    editor?.refreshLines();
    if (editor) refresh(true);
    search.schedule();
}

let remoteUpdate;
window.addEventListener('message', ({ data }) => {
    if (data.type === 'image-result') {
        imageRequests.get(data.id)?.(data);
        imageRequests.delete(data.id);
    } else if (data.type === 'initialize') {
        server = current = data.text;
        version = data.version;
        configureAssets(data.asset, data.root);
        showOutline = Boolean(prior.outline);
        presentSidebar();
        if (typeof prior.draft === 'string' && typeof prior.base === 'string') {
            const merged = mergeText(prior.base, prior.draft, server);
            current = merged ?? prior.draft;
            conflict = merged === null;
            if (conflict) showNotice(t.restoreDraft, 'edit');
        }
        setMode(mode);
        flush();
    } else if (data.type === 'update' && data.version > version) {
        if (flight) {
            if (!remoteUpdate || remoteUpdate.version < data.version) remoteUpdate = data;
            return;
        }
        if (!conflict) setCurrent(data.text);
        server = data.text;
        version = data.version;
        saveState();
    } else if (data.type === 'result' && data.id === flight?.id) {
        const latest = remoteUpdate?.version > data.version ? remoteUpdate : data;
        const merged = data.error ? null : mergeText(flight.text, current, latest.text);
        flight = remoteUpdate = undefined;
        server = latest.text;
        version = latest.version;
        conflict = merged === null;
        if (conflict) showNotice(data.error || t.editConflict, 'edit');
        else {
            if (merged !== current) setCurrent(merged);
            if (saveConflict) showNotice(t.saveConflict, 'disk');
            else showNotice();
        }
        flush();
    } else if (data.type === 'heading' && !dialog.open && !imageDialog.open) {
        editor?.command('heading', data.level, document.activeElement);
    } else if (data.type === 'saveConflict') {
        saveConflict = true;
        resolving = false;
        container.inert = false;
        showNotice(data.text, conflict ? 'edit' : 'disk');
    } else if (data.type === 'saved') {
        saveConflict = false;
        if (resolving) container.inert = false;
        resolving = false;
        if (!conflict) showNotice();
    } else if (data.type === 'requestSave') {
        save();
    } else if (data.type === 'requestSearch') {
        search.open();
    } else if (data.type === 'notice') {
        showNotice(data.text, conflict ? 'edit' : saveConflict ? 'disk' : '');
    }
});

keepLocal.addEventListener('click', () => {
    if (notice.dataset.choice === 'disk') {
        saveChoice = 'overwrite';
        flush();
        return;
    }
    conflict = false;
    showNotice();
    flush();
});
useFile.addEventListener('click', () => {
    if (notice.dataset.choice === 'disk') {
        saveChoice = 'reload';
        flush();
        return;
    }
    conflict = false;
    showNotice();
    setCurrent(server);
    flush();
});

function save() {
    saveRequested = true;
    flush();
}

function requestImage(action, path) {
    const id = ++imageSerial;
    return new Promise(resolve => {
        imageRequests.set(id, resolve);
        vscode.postMessage({ type: 'image-request', id, action, path });
    });
}

function run(name, target = document.activeElement) {
    if (!editor) return;
    if (name === 'link') {
        linkTarget = target;
        url.value = '';
        dialog.returnValue = '';
        dialog.showModal();
        url.focus();
        return;
    }
    if (name === 'image') {
        imageForm.reset();
        imageSubmission = undefined;
        imageApply.disabled = false;
        imageError.hidden = true;
        imageDialog.showModal();
        imagePath.focus();
        return;
    }
    editor.command(name, undefined, target);
}

dialog.addEventListener('close', () => {
    if (dialog.returnValue === 'apply' && url.value.trim()) editor.command('link', url.value.trim(), linkTarget);
    else if (linkTarget?.isConnected) linkTarget.focus();
    linkTarget = undefined;
});

imageForm.addEventListener('submit', async event => {
    if (event.submitter?.value === 'cancel') return;
    event.preventDefault();
    if (imageApply.disabled) return;
    const activeEditor = editor;
    const alt = imageAlt.value.trim();
    imageError.hidden = true;
    imageApply.disabled = true;
    const submission = imageSubmission = requestImage('reference', imagePath.value);
    const { source, error } = await submission;
    if (!imageDialog.open || submission !== imageSubmission || activeEditor !== editor) return;
    imageApply.disabled = false;
    if (error) {
        imageError.textContent = error;
        imageError.hidden = false;
        imagePath.focus();
        return;
    }
    imageDialog.close();
    activeEditor.command('image', { src: source, alt });
});

for (const button of modeButtons) button.addEventListener('click', () => { if (editor) setMode(button.dataset.mode, true); });
for (const button of actionButtons) {
    button.setAttribute('aria-label', button.title);
    button.addEventListener('mousedown', event => event.preventDefault());
    button.addEventListener('click', () => run(button.dataset.action));
}
function presentSidebar() {
    outline.hidden = !showOutline || search.visible;
    outlineResize.hidden = outline.hidden;
    outlineToggle.setAttribute('aria-expanded', String(!outline.hidden));
    updateOutlineWidth(outlineWidth);
}

document.getElementById('find-document').addEventListener('click', search.open);
outlineToggle.addEventListener('click', () => {
    if (search.visible) {
        showOutline = true;
        search.close();
    } else {
        showOutline = !showOutline;
    }
    presentSidebar();
    if (editor) refresh();
    saveState();
});

function updateOutlineWidth(width) {
    outlineWidth = width ? Math.max(100, Math.min(640, width)) : 0;
    if (outlineWidth) outline.style.setProperty('--outline-width', `${outlineWidth}px`);
    else outline.style.removeProperty('--outline-width');
    outlineResize.setAttribute('aria-valuemin', '100');
    outlineResize.setAttribute('aria-valuemax', String(Math.max(100, Math.min(640, Math.round(innerWidth * .66)))));
    outlineResize.setAttribute('aria-valuenow', String(Math.round(outline.getBoundingClientRect().width)));
}

outlineResize.addEventListener('pointerdown', event => {
    if (event.button !== 0) return;
    dragOutline = { x: event.clientX, width: outline.getBoundingClientRect().width };
    outlineResize.setPointerCapture(event.pointerId);
    outlineResize.classList.add('resizing');
    event.preventDefault();
});
outlineResize.addEventListener('pointermove', event => {
    if (dragOutline) updateOutlineWidth(Math.min(innerWidth * .66, dragOutline.width + event.clientX - dragOutline.x));
});
outlineResize.addEventListener('lostpointercapture', () => {
    dragOutline = undefined;
    outlineResize.classList.remove('resizing');
    saveState();
});
outlineResize.addEventListener('keydown', event => {
    if (!['ArrowLeft', 'ArrowRight', 'Home'].includes(event.key)) return;
    event.preventDefault();
    updateOutlineWidth(event.key === 'Home' ? 0 : Math.min(innerWidth * .66,
        outline.getBoundingClientRect().width + (event.key === 'ArrowRight' ? 16 : -16)));
    saveState();
});

const shortcuts = {
    KeyB: 'bold', KeyI: 'italic', KeyU: 'underline', KeyK: 'link', Slash: 'comment', KeyZ: 'undo', KeyY: 'redo',
    'Shift-KeyX': 'strike', 'Shift-KeyK': 'code', 'Shift-KeyH': 'divider', 'Shift-KeyQ': 'quote',
    'Shift-Digit7': 'ordered', 'Shift-Digit8': 'bullet', 'Shift-Digit9': 'task', 'Shift-KeyZ': 'redo',
    'Alt-KeyK': 'codeBlock', 'Alt-KeyT': 'table'
};

document.addEventListener('keydown', event => {
    if (!editor || dialog.open || imageDialog.open || event.isComposing || event.getModifierState('AltGraph') || !(event.ctrlKey || event.metaKey)) return;
    if (!event.shiftKey && !event.altKey && event.code === 'KeyS') {
        event.preventDefault();
        event.stopPropagation();
        save();
        return;
    }
    if (!container.contains(event.target) || event.target.matches('button')) return;
    const digit = /^(?:Digit|Numpad)([0-6])$/.exec(event.code);
    if (digit && !event.shiftKey && !event.altKey) {
        event.preventDefault();
        event.stopPropagation();
        editor.command('heading', Number(digit[1]), event.target);
        return;
    }
    const shortcut = shortcuts[`${event.shiftKey ? 'Shift-' : ''}${event.altKey ? 'Alt-' : ''}${event.code}`];
    if (!shortcut) return;
    event.preventDefault();
    event.stopPropagation();
    run(shortcut, event.target);
}, true);

followTheme();
vscode.postMessage({ type: 'ready' });
