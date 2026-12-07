const vscode = require('vscode');
const { randomBytes } = require('node:crypto');
const { readFile } = require('node:fs/promises');
const { posix } = require('node:path');
const { languageOf, messagesFor } = require('./locale.cjs');
const { mergeText } = require('./text-sync.cjs');

const language = languageOf(vscode.env.language);
const t = messagesFor(language);
const escape = text => String(text ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
const baseline = stat => stat && [stat.mtime, stat.size].join(':');
const normalize = text => text.replace(/\r\n?/g, '\n');

async function fileStat(uri) {
    try { return await vscode.workspace.fs.stat(uri); }
    catch (error) { if (error.code !== 'FileNotFound') throw error; return null; }
}

function registerInspector(context) {
    const provider = new Inspector(context.extensionUri);
    const options = { webviewOptions: { retainContextWhenHidden: true }, supportsMultipleEditorsPerDocument: true };
    context.subscriptions.push(provider,
        vscode.window.registerCustomEditorProvider('markdownStudio.inspect', provider, options),
        vscode.window.registerCustomEditorProvider('markdownStudio.inspectSpec', provider, options));
    return provider;
}

function diskChunks(uri, engine) {
    if (uri.scheme === 'file' || (uri.scheme === 'vscode-remote' && vscode.env.remoteName)) return engine.fileChunks(uri.fsPath);
    return (async function* () {
        const stat = await fileStat(uri);
        if (!stat || stat.size > 2 * 1024 * 1024) throw new Error(t.inspectProviderLimit);
        const bytes = await vscode.workspace.fs.readFile(uri);
        yield* engine.textChunks(new TextDecoder(engine.encodingOf(bytes)).decode(bytes));
    })();
}

function decodeFile(bytes, engine) {
    const encoding = engine.encodingOf(bytes);
    const bom = encoding !== 'utf-8' || (bytes[0] === 239 && bytes[1] === 187 && bytes[2] === 191);
    return { text: new TextDecoder(encoding).decode(bytes), encoding, bom };
}

function encodeFile({text, encoding, bom}) {
    if (encoding === 'utf-8') return Buffer.from((bom ? '\uFEFF' : '') + text, 'utf8');
    const bytes = Buffer.from((bom ? '\uFEFF' : '') + text, 'utf16le');
    return encoding === 'utf-16be' ? bytes.swap16() : bytes;
}

class InspectorDocument {
    revision = 0;
    queueTail = Promise.resolve();
    sessions = new Set();
    draft = null;
    constructor(uri, engine, format, stat) {
        this.uri = uri;
        this.engine = engine;
        this.format = format;
        this.stat = stat;
    }

    enqueue(operation) {
        const pending = this.queueTail.then(operation);
        this.queueTail = pending.catch(() => {});
        return pending;
    }

    pager(mode, query) {
        const chunks = this.draft ? this.engine.textChunks(this.draft.text) : diskChunks(this.uri, this.engine);
        return this.engine.inspectPager(chunks, this.format, mode, query);
    }

    setDraft(draft) {
        this.draft = draft;
        this.refresh();
    }

    refresh() {
        this.revision++;
        for (const session of this.sessions) session.reset();
    }

    snapshot() {
        return { text: normalize((this.draft ?? this.structured)?.text ?? ''), version: this.revision };
    }

    async readStructured(force = false) {
        if (force || this.structured || this.format.kind === 'structured') {
            this.structured = this.stat ? decodeFile(await vscode.workspace.fs.readFile(this.uri), this.engine) :
                { text: '', encoding: 'utf-8', bom: false };
        }
    }

    dispose() {
        this.watcher?.dispose();
        for (const session of this.sessions) session.dispose();
    }
}

class Session {
    request = 0;
    searchId = 0;
    ready = false;
    sourceReady = false;
    constructor(document, panel) {
        this.document = document;
        this.panel = panel;
    }

    post(message) { return this.panel.webview.postMessage(message); }

    reset() {
        this.request++;
        this.searchId++;
        void this.pager?.close().catch(() => {});
        this.pager = null;
        if (this.ready) void this.post({
            type: 'refresh', format: this.document.format, revision: this.document.revision,
            total: this.document.draft ? this.document.draft.text.length : this.document.stat?.size ?? 0
        });
        if (this.sourceReady) void this.post({ type: 'source-update', ...this.document.snapshot() });
    }

    async page({id, mode, reset, revision, query}) {
        if (revision !== this.document.revision || !['source', 'visual', 'graph'].includes(mode)) return;
        if (reset) {
            this.request++;
            void this.pager?.close().catch(() => {});
            this.pager = this.document.pager(mode, query);
            this.pagerMode = mode;
            this.paging = false;
        }
        if (!this.pager || mode !== this.pagerMode || this.paging) return;
        const request = this.request;
        this.paging = true;
        try {
            const page = await this.pager.next();
            if (request === this.request) await this.post({ type: 'page', id, ...page });
        } catch (error) {
            if (request === this.request) await this.post({ type: 'page', id, rows: [], done: true, error: error.message });
        } finally { if (request === this.request) this.paging = false; }
    }

    async search({ id, query, mode }) {
        const request = ++this.searchId;
        if (typeof query !== 'string' || !query) return;
        const needle = query.slice(0, 2048).toLowerCase();
        const hits = [];
        async function scan(session, view) {
            const pager = session.document.pager(view);
            try {
                for (let done = false; !done && request === session.searchId && hits.length < 400;) {
                    const page = await pager.next();
                    done = page.done;
                    for (const row of page.rows) {
                        const values = [row.text, row.group, row.method, row.summary, row.description, row.operationId, row.url, row.status, row.tags, row.level,
                            row.name, row.kind, row.from, row.to, row.label, row.schedule, row.command, row.start, row.end, row.time, row.fields, row.raw,
                            row.links?.map(link => link.target), row.data?.description];
                        if (row.record === 'operation') {
                            if (Array.isArray(row.data?.parameters)) values.push(row.data.parameters.flatMap(item => [item?.name, item?.description]));
                            values.push(Object.values(row.data?.responses ?? {}).map(item => item?.description));
                        }
                        for (const value of values.flat().filter(value => value != null)) {
                            const text = String(value);
                            const found = text.toLowerCase().indexOf(needle);
                            if (found >= 0) {
                                const target = row.record ? { id: row.id, location: row.location } : row;
                                hits.push({ location: row.location, label: text.slice(Math.max(0, found - 36), found + 105), from: (row.column ?? 0) + found, row: target, mode: view });
                                break;
                            }
                        }
                        if (hits.length >= 400) break;
                    }
                    await new Promise(resolve => setImmediate(resolve));
                }
            } finally { await pager.close(); }
        }
        try { await scan(this, mode); } catch { /* Invalid visual source can still be searched as text. */ }
        if (request === this.searchId && !hits.length && mode !== 'source') {
            try { await scan(this, 'source'); } catch { /* The reader reports file access errors on the main view. */ }
        }
        if (request === this.searchId) await this.post({ type: 'matches', id, hits });
    }

    dispose() {
        this.ready = false;
        this.sourceReady = false;
        this.reset();
    }
}

class Inspector {
    panels = new Set();
    edit = new vscode.EventEmitter();
    onDidChangeCustomDocument = this.edit.event;
    constructor(extensionUri) { this.extensionUri = extensionUri; }
    dispose() { this.edit.dispose(); }

    async openCustomDocument(uri, context) {
        const engine = require('../dist/inspect-file.cjs');
        const stat = await fileStat(uri);
        const name = posix.basename(uri.path);
        let format = engine.detectFormat(uri.path);
        if (format.kind === 'api' && stat) {
            const detected = await engine.sniffOpenApi(diskChunks(uri, engine), format.extension);
            if (detected) format = { ...format, ...detected };
            else if (/\.(?:json|ya?ml)$/i.test(name)) format = { kind: 'structured', extension: format.extension };
            else for await (const chunk of diskChunks(uri, engine)) { format = engine.detectFormat(uri.path, chunk.text); break; }
        }
        const document = new InspectorDocument(uri, engine, format, stat);
        if (context.backupId) {
            const bytes = await vscode.workspace.fs.readFile(vscode.Uri.parse(context.backupId));
            const backup = JSON.parse(Buffer.from(bytes).toString('utf8'));
            document.draft = backup.draft;
            document.stat = backup.stat;
            if (backup.format === 'structured') document.format = { kind: 'structured', extension: format.extension };
        }
        await document.readStructured();
        const relative = new vscode.RelativePattern(vscode.Uri.joinPath(uri, '..'), '*');
        document.watcher = vscode.workspace.createFileSystemWatcher(relative, false, false, false);
        const update = changed => {
            if (changed.toString() !== uri.toString()) return;
            void document.enqueue(async () => {
                if (document.draft) return;
                const next = await fileStat(uri);
                if (baseline(next) !== baseline(document.stat)) {
                    document.stat = next;
                    await document.readStructured();
                    document.refresh();
                }
            }).catch(() => {});
        };
        document.watcher.onDidCreate(update);
        document.watcher.onDidChange(update);
        document.watcher.onDidDelete(update);
        return document;
    }

    async resolveCustomEditor(document, panel) {
        if (document.format.kind === 'structured') return this.resolveStructured(document, panel);
        const { webview } = panel;
        const media = vscode.Uri.joinPath(this.extensionUri, 'media');
        const dist = vscode.Uri.joinPath(this.extensionUri, 'dist');
        webview.options = { enableScripts: true, localResourceRoots: [media, dist] };
        const session = new Session(document, panel);
        const inbound = webview.onDidReceiveMessage(message => {
            switch (message.type) {
                case 'ready': session.ready = true; session.reset(); break;
                case 'page': void session.page(message); break;
                case 'source-load': void this.loadSource(document, session); break;
                case 'source-edit': void this.editSource(document, session, message); break;
                case 'source-save': if (panel.active) this.saveSource(document, (type, options) => session.post({ ...options, type })); break;
                case 'search': void session.search(message); break;
                case 'cancelSearch': session.searchId++; break;
                case 'save': if (panel.active) void vscode.workspace.save(document.uri); break;
                case 'change': this.change(document, session, message); break;
            }
        });
        this.panels.add(panel);
        document.sessions.add(session);
        panel.onDidDispose(() => { inbound.dispose(); session.dispose(); document.sessions.delete(session); this.panels.delete(panel); });
        const resource = (root, path) => webview.asWebviewUri(vscode.Uri.joinPath(root, path)).toString();
        const variables = {
            language, nonce: randomBytes(18).toString('base64'), csp: webview.cspSource,
            stylesheet: resource(media, 'editor.css'), extraStylesheet: resource(media, 'inspect.css'), script: resource(dist, 'inspect-editor.js')
        };
        const template = await readFile(vscode.Uri.joinPath(media, 'inspect.html').fsPath, 'utf8');
        webview.html = template.replace(/\{\{(\w+)\}\}/g, (_, key) => escape(key.startsWith('t_') ? t[key.slice(2)] : variables[key]));
    }

    loadSource(document, session) {
        return document.enqueue(async () => {
            if (!document.draft && !document.structured) {
                document.stat = await fileStat(document.uri);
                await document.readStructured(true);
            }
            if (!session.ready) return;
            session.sourceReady = true;
            await session.post({ type: 'source-initialize', ...document.snapshot() });
        }).catch(error => session.post({ type: 'source-notice', text: error.message }));
    }

    editSource(document, session, message) {
        if (!session.sourceReady) return;
        return this.applyText(document, message, (type, options) => session.post({ ...options, type: 'source-' + type }));
    }

    applyText(document, message, post) {
        if (typeof message.text !== 'string' || typeof message.base !== 'string') return;
        return document.enqueue(async () => {
            const before = document.draft ?? document.structured;
            const base = document.snapshot().text;
            const text = mergeText(message.base, message.text, base);
            if (text === null) return post('result', { id: message.id, error: t.editConflict, ...document.snapshot() });
            if (text !== base) {
                const eol = before.text.match(/\r\n|\n|\r/)?.[0] ?? '\n';
                const after = { ...before, text: eol === '\n' ? text : text.replace(/\n/g, eol) };
                document.setDraft(after);
                this.edit.fire({ document, label: t.dataSource, undo: () => document.setDraft(before), redo: () => document.setDraft(after) });
            }
            return post('result', { id: message.id, ...document.snapshot() });
        }).catch(error => post('result', { id: message.id, error: error.message, ...document.snapshot() }));
    }

    saveSource(document, post) {
        void vscode.workspace.save(document.uri).then(saved => post(saved ? 'source-saved' : 'source-notice', { text: saved ? '' : t.saveFailed }),
            error => post('source-notice', { text: error.message }));
    }

    async resolveStructured(document, panel) {
        const { webview } = panel;
        const media = vscode.Uri.joinPath(this.extensionUri, 'media');
        const dist = vscode.Uri.joinPath(this.extensionUri, 'dist');
        webview.options = { enableScripts: true, localResourceRoots: [media, dist] };
        const post = (type, options = {}) => webview.postMessage({ type, ...options });
        const session = {
            ready: false,
            reset() { if (this.ready) void post('update', document.snapshot()); },
            dispose() { this.ready = false; }
        };
        const inbound = webview.onDidReceiveMessage(message => {
            if (message.type === 'ready') {
                session.ready = true;
                void post('initialize', { ...document.snapshot(), filename: posix.basename(document.uri.path) });
            } else if (message.type === 'edit' && typeof message.text === 'string' && typeof message.base === 'string') {
                void this.applyText(document, message, post);
            } else if (message.type === 'save' && panel.active) {
                void vscode.workspace.save(document.uri).then(saved => post(saved ? 'saved' : 'notice', { text: saved ? '' : t.saveFailed }),
                    error => post('notice', { text: error.message }));
            }
        });
        this.panels.add(panel);
        document.sessions.add(session);
        panel.onDidDispose(() => { inbound.dispose(); session.dispose(); document.sessions.delete(session); this.panels.delete(panel); });
        const variables = {
            language, nonce: randomBytes(18).toString('base64'), csp: webview.cspSource,
            stylesheet: webview.asWebviewUri(vscode.Uri.joinPath(media, 'editor.css')).toString(),
            extraStylesheet: webview.asWebviewUri(vscode.Uri.joinPath(media, 'data.css')).toString(),
            script: webview.asWebviewUri(vscode.Uri.joinPath(dist, 'data-editor.js')).toString()
        };
        const template = await readFile(vscode.Uri.joinPath(media, 'data.html').fsPath, 'utf8');
        webview.html = template.replace(/\{\{(\w+)\}\}/g, (_, key) => escape(key.startsWith('t_') ? t[key.slice(2)] : variables[key]));
    }

    change(document, session, message) {
        void document.enqueue(async () => {
            try {
                if (message.revision !== document.revision) throw new Error('conflict');
                const change = message.change;
                if (!change || (change.line !== undefined && !Number.isSafeInteger(change.line)) ||
                    [change.value, change.schedule, change.command].some(value => value !== undefined && (typeof value !== 'string' || value.length > 20000))) throw new Error('edit');
                let before = document.draft;
                if (!before) {
                    if (baseline(await fileStat(document.uri)) !== baseline(document.stat)) throw new Error('conflict');
                    before = decodeFile(await vscode.workspace.fs.readFile(document.uri), document.engine);
                    if (baseline(await fileStat(document.uri)) !== baseline(document.stat)) throw new Error('conflict');
                }
                const text = document.engine.changeDocument(before.text, document.format, change);
                if (text !== before.text) {
                    const after = { ...before, text };
                    document.setDraft(after);
                    this.edit.fire({
                        document, label: document.format.kind === 'cron' ? t.inspectChangeSchedule : t.inspectChangeTiming,
                        undo: () => document.setDraft(before), redo: () => document.setDraft(after)
                    });
                }
                await session.post({ type: 'changed', id: message.id });
            } catch (error) {
                const errors = { timecode: t.inspectBadTime, timeRange: t.inspectBadRange, schedule: t.inspectBadSchedule, conflict: t.editConflict, edit: t.couldNotEdit };
                await session.post({ type: 'changed', id: message.id, error: errors[error.message] ?? error.message });
            }
        });
    }

    saveCustomDocument(document, token) {
        return document.enqueue(async () => {
            if (!document.draft) return;
            const found = await fileStat(document.uri);
            if (baseline(found) !== baseline(document.stat)) {
                const choice = await vscode.window.showErrorMessage(t.saveConflict, { modal: true }, t.overwrite, ...(found ? [t.useFile] : []));
                if (choice === t.useFile) {
                    document.stat = await fileStat(document.uri);
                    await document.readStructured();
                    document.setDraft(null);
                    return;
                }
                if (choice !== t.overwrite || baseline(await fileStat(document.uri)) !== baseline(found)) throw new vscode.CancellationError();
            }
            if (token.isCancellationRequested) throw new vscode.CancellationError();
            await vscode.workspace.fs.writeFile(document.uri, encodeFile(document.draft));
            document.stat = await fileStat(document.uri);
            if (document.structured || document.format.kind === 'structured') document.structured = document.draft;
            document.draft = null;
        });
    }

    saveCustomDocumentAs(document, destination, token) {
        return document.enqueue(async () => {
            if (token.isCancellationRequested) throw new vscode.CancellationError();
            if (!document.draft) return vscode.workspace.fs.copy(document.uri, destination, { overwrite: true });
            await vscode.workspace.fs.writeFile(destination, encodeFile(document.draft));
        });
    }

    revertCustomDocument(document, token) {
        return document.enqueue(async () => {
            const stat = await fileStat(document.uri);
            if (token.isCancellationRequested) throw new vscode.CancellationError();
            document.stat = stat;
            await document.readStructured();
            document.setDraft(null);
        });
    }

    backupCustomDocument(document, context, token) {
        return document.enqueue(async () => {
            if (token.isCancellationRequested) throw new vscode.CancellationError();
            const { draft, stat } = document;
            await vscode.workspace.fs.writeFile(context.destination, Buffer.from(JSON.stringify({ draft, stat, format: document.format.kind })));
            return { id: context.destination.toString(), delete: () => { void vscode.workspace.fs.delete(context.destination).then(undefined, () => {}); } };
        });
    }
}

module.exports = { registerInspector };
