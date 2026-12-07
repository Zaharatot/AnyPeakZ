import { mergeText } from './text-sync.cjs';
import { t } from './ui.js';

export function connectDocument(vscode, hooks, prefix = '') {
    const stored = (prefix ? vscode.getState()?.[prefix] : vscode.getState()) || {};
    let text = '';
    let server = '';
    let version = 0;
    let currentEdit;
    let queuedUpdate;
    let request = 0;
    let editConflict = false;
    let diskConflict = '';
    let saving = false;
    let choice;
    let resolving = false;
    const notice = document.getElementById(prefix + 'notice');
    const first = document.getElementById(prefix + 'keep-local');
    const second = document.getElementById(prefix + 'use-file');
    const post = (type, options = {}) => vscode.postMessage({ ...options, type: prefix + type });

    function store() {
        const state = { ...hooks.state?.(), ...(text !== server ? { draft: text, base: server } : {}) };
        vscode.setState(prefix ? { ...vscode.getState(), [prefix]: state } : state);
    }

    function message(content, mode = '') {
        notice.hidden = !content;
        notice.dataset.choice = mode;
        notice.querySelector('span').textContent = content;
        first.hidden = second.hidden = !mode;
        first.textContent = mode === 'disk' ? t.overwrite : t.keepDraft;
    }

    function replace(value) {
        text = value;
        hooks.replace(value);
    }

    function flush() {
        store();
        if (currentEdit || editConflict || resolving) return;
        if (text !== server) {
            currentEdit = { text, id: ++request };
            post('edit', { ...currentEdit, base: server });
        } else if (choice) {
            resolving = true;
            hooks.busy?.(true);
            post('resolveSave', { choice });
            choice = undefined;
        } else if (saving) {
            saving = false;
            post('save');
        }
    }

    function save() { saving = true; flush(); }

    window.addEventListener('message', ({ data }) => {
        if (typeof data.type !== 'string' || !data.type.startsWith(prefix)) return;
        const type = data.type.slice(prefix.length);
        if (type === 'initialize') {
            server = text = data.text;
            version = data.version;
            if (typeof stored.draft === 'string' && typeof stored.base === 'string') {
                const merged = mergeText(stored.base, stored.draft, server);
                editConflict = merged === null;
                text = merged ?? stored.draft;
                if (editConflict) message(t.restoreDraft, 'edit');
            }
            hooks.initialize(text, data, stored);
            flush();
        } else if (type === 'update' && data.version > version) {
            if (currentEdit) {
                if (!queuedUpdate || queuedUpdate.version < data.version) queuedUpdate = data;
                return;
            }
            server = data.text;
            version = data.version;
            if (!editConflict) replace(server);
            store();
        } else if (type === 'result' && data.id === currentEdit?.id) {
            const latest = queuedUpdate?.version > data.version ? queuedUpdate : data;
            const merged = data.error ? null : mergeText(currentEdit.text, text, latest.text);
            currentEdit = queuedUpdate = undefined;
            editConflict = merged === null;
            server = latest.text;
            version = latest.version;
            if (editConflict) message(data.error || t.editConflict, 'edit');
            else {
                if (merged !== text) replace(merged);
                message(diskConflict, diskConflict ? 'disk' : '');
            }
            flush();
        } else if (type === 'saved' || type === 'saveConflict') {
            diskConflict = type === 'saved' ? '' : data.text;
            resolving = false;
            hooks.busy?.(false);
            if (!editConflict) message(diskConflict, diskConflict ? 'disk' : '');
        } else if (type === 'notice') message(data.text, editConflict ? 'edit' : diskConflict ? 'disk' : '');
        else if (type === 'requestSave') save();
        else hooks.message?.(data);
    });

    for (const [button, action] of [[first, 'overwrite'], [second, 'reload']]) {
        button.addEventListener('click', () => {
            if (notice.dataset.choice === 'disk') choice = action;
            else {
                editConflict = false;
                if (action === 'reload') replace(server);
                message(diskConflict, diskConflict ? 'disk' : '');
            }
            flush();
        });
    }
    return { edit(value) { text = value; flush(); }, save, store };
}
