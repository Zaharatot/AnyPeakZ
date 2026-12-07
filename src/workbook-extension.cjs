const vscode = require('vscode');
const { createHash, randomBytes } = require('node:crypto');
const { readFile } = require('node:fs/promises');
const { posix } = require('node:path');
const { languageOf, messagesFor } = require('./locale.cjs');
const { mergeText } = require('./text-sync.cjs');

const sheetViewType = 'markdownStudio.sheet';
const language = languageOf(vscode.env.language);
const t = messagesFor(language);
const fingerprint = bytes => createHash('sha256').update(bytes).digest('hex');
const extensionOf = uri => posix.extname(uri.path).slice(1).toLowerCase();
const escape = text => text.replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);

function registerWorkbook(context) {
    const provider = new WorkbookEditor(context.extensionUri);
    context.subscriptions.push(provider, vscode.window.registerCustomEditorProvider(sheetViewType, provider, {
        webviewOptions: { retainContextWhenHidden: true }, supportsMultipleEditorsPerDocument: true
    }));
    return provider;
}

function serialize(document, extension) {
    try { return document.file.serialize(extension); }
    catch (error) {
        if (error.code === 'legacyFormulas') throw new Error(t.legacyFormulas);
        throw error;
    }
}

class WorkbookDocument {
    panels = new Set();
    sourcePanels = new Set();
    revision = 0;
    io = Promise.resolve();

    constructor(uri, bytes, baseline) {
        this.uri = uri;
        this.load(bytes, baseline);
    }

    load(bytes, baseline) {
        const { WorkbookFile } = require('../dist/workbook-file.cjs');
        this.file = new WorkbookFile(bytes, extensionOf(this.uri), posix.basename(this.uri.path), language);
        this.baseline = baseline;
        this.revision += 1;
    }

    metadata(type = 'refresh') {
        return { type, revision: this.revision, sheets: this.file.sheets(), rowLimit: this.file.rowLimit, columnLimit: this.file.columnLimit,
            delimited: Boolean(this.file.text) };
    }

    queue(operation) {
        const pending = this.io.then(operation);
        this.io = pending.catch(() => {});
        return pending;
    }

    broadcast() {
        for (const panel of this.panels) void panel.webview.postMessage(this.metadata());
        if (this.sourcePanels.size && this.file.text) {
            const data = { type: 'source-update', ...this.sourceSnapshot() };
            for (const panel of this.sourcePanels) void panel.webview.postMessage(data);
        }
    }

    sourceSnapshot() { return { text: this.file.sourceText().replace(/\r\n?/g, '\n'), version: this.revision }; }

    dispose() { this.panels.clear(); this.sourcePanels.clear(); }
}

async function readResource(uri) {
    try { return await vscode.workspace.fs.readFile(uri); }
    catch (error) { if (error.code !== 'FileNotFound') throw error; return null; }
}

class WorkbookEditor {
    panels = new Set();
    edit = new vscode.EventEmitter();
    onDidChangeCustomDocument = this.edit.event;

    constructor(extensionUri) { this.extensionUri = extensionUri; }

    dispose() { this.edit.dispose(); }

    async openCustomDocument(uri, context) {
        try {
            if (context.backupId) {
                const backup = JSON.parse(Buffer.from(await vscode.workspace.fs.readFile(vscode.Uri.parse(context.backupId))).toString());
                const document = new WorkbookDocument(uri, Buffer.from(backup.content, 'base64'), backup.baseline);
                if (typeof backup.source === 'string' && document.file.text) document.file = document.file.withSource(backup.source);
                for (const [sheet, cells] of backup.changes ?? []) for (const { row, column, value } of cells) {
                    if (document.file.contains(sheet, row, column) && typeof value === 'string') document.file.set(sheet, row, column, value);
                }
                return document;
            }
            const bytes = context.untitledDocumentData ?? await vscode.workspace.fs.readFile(uri);
            return new WorkbookDocument(uri, bytes, uri.scheme === 'untitled' ? null : fingerprint(bytes));
        } catch (error) {
            throw new Error(t.spreadsheetError + ' ' + error.message);
        }
    }

    async resolveCustomEditor(document, panel) {
        const { webview } = panel;
        const media = vscode.Uri.joinPath(this.extensionUri, 'media');
        const dist = vscode.Uri.joinPath(this.extensionUri, 'dist');
        webview.options = { enableScripts: true, localResourceRoots: [media, dist] };
        const messages = webview.onDidReceiveMessage(message => {
            if (message.type === 'ready') void webview.postMessage(document.metadata('initialize'));
            else if (message.type === 'range') this.range(document, webview, message);
            else if (message.type === 'row-order' && document.file.sheetNames.includes(message.sheet) && message.revision === document.revision) {
                const result = document.file.rowOrder(message.sheet, message.query);
                void webview.postMessage({ type: 'row-order', id: message.id, sheet: message.sheet, revision: document.revision, ...result });
            }
            else if (message.type === 'source-load' && document.file.text) {
                document.sourcePanels.add(panel);
                void webview.postMessage({ type: 'source-initialize', ...document.sourceSnapshot() });
            }
            else if (message.type === 'source-edit' && document.sourcePanels.has(panel)) this.applySource(document, webview, message);
            else if (message.type === 'source-save' && panel.active) {
                void vscode.workspace.save(document.uri).then(saved => webview.postMessage({ type: saved ? 'source-saved' : 'source-notice', text: saved ? '' : t.saveFailed }),
                    error => webview.postMessage({ type: 'source-notice', text: error.message }));
            }
            else if (message.type === 'edit') this.applyEdits(document, webview, message);
            else if (message.type === 'search' && typeof message.query === 'string') {
                void webview.postMessage({ type: 'searchResult', id: message.id, hits: document.file.search(message.query) });
            }
            else if (message.type === 'save' && panel.active) void vscode.workspace.save(document.uri);
        });
        this.panels.add(panel);
        document.panels.add(panel);
        panel.onDidDispose(() => { messages.dispose(); document.panels.delete(panel); document.sourcePanels.delete(panel); this.panels.delete(panel); });
        const variables = {
            language, nonce: randomBytes(18).toString('base64'), csp: webview.cspSource,
            theme: webview.asWebviewUri(vscode.Uri.joinPath(media, 'editor.css')).toString(),
            stylesheet: webview.asWebviewUri(vscode.Uri.joinPath(media, 'workbook.css')).toString(),
            script: webview.asWebviewUri(vscode.Uri.joinPath(dist, 'workbook-editor.js')).toString()
        };
        const template = await readFile(vscode.Uri.joinPath(media, 'workbook.html').fsPath, 'utf8');
        webview.html = template.replace(/\{\{(\w+)\}\}/g, (_, key) => key.startsWith('t_') ? escape(t[key.slice(2)]) : variables[key]);
    }

    range(document, webview, message) {
        const { file } = document;
        const { sheet, row, column } = message;
        if (!file.contains(sheet, row, column) || !Number.isInteger(message.rows) || !Number.isInteger(message.columns)) return;
        const rows = Math.max(0, Math.min(message.rows, 200, file.rowLimit - row));
        const columns = Math.max(0, Math.min(message.columns, 120, file.columnLimit - column));
        const cells = Array.isArray(message.rowNumbers) ? message.rowNumbers.slice(0, 200)
            .filter(number => file.contains(sheet, number, column)).flatMap(number => file.range(sheet, number, column, 1, columns)) :
            file.range(sheet, row, column, rows, columns);
        void webview.postMessage({ type: 'range', id: message.id, sheet, revision: document.revision, cells });
    }

    applyEdits(document, webview, message) {
        if (!Array.isArray(message.edits)) return;
        try {
            const { file } = document;
            const { sheet } = message;
            const edits = new Map();
            for (const { row, column, value } of message.edits) {
                if (!file.contains(sheet, row, column) || typeof value !== 'string') continue;
                const before = file.value(sheet, row, column);
                if (before !== value) edits.set(row + ',' + column, { row, column, before, value });
            }
            const apply = field => {
                if (file !== document.file) return;
                for (const cell of edits.values()) file.set(sheet, cell.row, cell.column, cell[field]);
                document.revision += 1;
                document.broadcast();
            };
            if (edits.size) {
                apply('value');
                this.edit.fire({ document, label: t.changeCells, undo: () => apply('before'), redo: () => apply('value') });
            }
            void webview.postMessage({ type: 'edited', id: message.id, revision: document.revision });
        } catch (error) {
            void webview.postMessage({ type: 'edited', id: message.id, error: t.editCellsFailed + ' ' + error.message });
        }
    }

    applySource(document, webview, message) {
        if (!document.file.text || typeof message.text !== 'string' || typeof message.base !== 'string') return;
        const report = error => webview.postMessage({ type: 'source-result', id: message.id, error, ...document.sourceSnapshot() });
        void document.queue(async () => {
            const current = document.sourceSnapshot().text;
            const text = mergeText(message.base, message.text, current);
            if (text === null) return report(t.editConflict);
            if (text !== current) {
                const before = document.file;
                const after = before.withSource(text);
                const apply = file => {
                    document.file = file;
                    document.revision++;
                    document.broadcast();
                };
                apply(after);
                this.edit.fire({ document, label: t.dataSource, undo: () => apply(before), redo: () => apply(after) });
            }
            return report();
        }).catch(error => report(error.message));
    }

    saveCustomDocument(document, token) {
        return document.queue(async () => {
            const disk = await readResource(document.uri);
            const found = disk ? fingerprint(disk) : null;
            if (found !== document.baseline) {
                const reload = disk ? t.useFile : undefined;
                const choice = await vscode.window.showErrorMessage(t.saveConflict, { modal: true }, t.overwrite, ...[reload].filter(Boolean));
                if (choice && choice === reload) {
                    const latest = await vscode.workspace.fs.readFile(document.uri);
                    if (token.isCancellationRequested) throw new vscode.CancellationError();
                    document.load(latest, fingerprint(latest));
                    document.broadcast();
                    return;
                }
                if (choice !== t.overwrite) throw new vscode.CancellationError();
                const latest = await readResource(document.uri);
                if ((latest ? fingerprint(latest) : null) !== found) throw new Error(t.saveConflict);
            }
            if (token.isCancellationRequested) throw new vscode.CancellationError();
            const bytes = serialize(document);
            await vscode.workspace.fs.writeFile(document.uri, bytes);
            document.baseline = fingerprint(bytes);
        });
    }

    saveCustomDocumentAs(document, destination, token) {
        return document.queue(async () => {
            const extension = extensionOf(destination);
            const original = document.file.extension;
            if (extension !== original && !(['xls', 'xlsb'].includes(original) && ['xlsx', 'xlsm'].includes(extension))) {
                throw new Error(t.sameFormat);
            }
            if (token.isCancellationRequested) throw new vscode.CancellationError();
            await vscode.workspace.fs.writeFile(destination, serialize(document, extension));
        });
    }

    revertCustomDocument(document, token) {
        return document.queue(async () => {
            const bytes = await vscode.workspace.fs.readFile(document.uri);
            if (token.isCancellationRequested) throw new vscode.CancellationError();
            document.load(bytes, fingerprint(bytes));
            document.broadcast();
        });
    }

    backupCustomDocument(document, context, token) {
        return document.queue(async () => {
            const backup = { baseline: document.baseline, content: Buffer.from(document.file.bytes).toString('base64'),
                ...(document.file.textRewritten ? { source: document.file.text.source.replace(/\r\n?/g, '\n') } : {}),
                changes: [...document.file.changes].map(([sheet, cells]) => [sheet, [...cells.values()]]) };
            if (token.isCancellationRequested) throw new vscode.CancellationError();
            await vscode.workspace.fs.writeFile(context.destination, Buffer.from(JSON.stringify(backup)));
            return { id: context.destination.toString(), delete: () => { void vscode.workspace.fs.delete(context.destination).then(undefined, () => {}); } };
        });
    }
}

module.exports = { registerWorkbook };
