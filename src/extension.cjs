const vscode = require('vscode');
const { createHash, randomBytes } = require('node:crypto');
const { readFile } = require('node:fs/promises');
const { difference, mergeText } = require('./text-sync.cjs');
const { languageOf, messagesFor } = require('./locale.cjs');
const { registerWorkbook } = require('./workbook-extension.cjs');
const { registerInspector } = require('./inspect-extension.cjs');
const { registerModelViewer } = require('./model-extension.cjs');
const { imageAsset } = require('./image-assets.cjs');

const viewType = 'markdownStudio.editor';
const dataViewType = 'markdownStudio.data';
const normalize = text => text.replace(/\r\n?/g, '\n');
const language = languageOf(vscode.env.language);
const messages = messagesFor(language);

function activate(context) {
    const provider = new MarkdownEditor(context.extensionUri);
    const dataProvider = new MarkdownEditor(context.extensionUri, { viewType: dataViewType, page: 'data', bundle: 'data-editor' });
    const workbookProvider = registerWorkbook(context);
    const inspectorProvider = registerInspector(context);
    registerModelViewer(context);
    context.subscriptions.push(vscode.window.registerCustomEditorProvider(viewType, provider, {
        webviewOptions: { retainContextWhenHidden: true },
        supportsMultipleEditorsPerDocument: true
    }));
    context.subscriptions.push(vscode.window.registerCustomEditorProvider(dataViewType, dataProvider, {
        webviewOptions: { retainContextWhenHidden: true }, supportsMultipleEditorsPerDocument: true
    }));
    context.subscriptions.push(vscode.commands.registerCommand('markdownStudio.save', () => {
        const panel = [...provider.panels, ...dataProvider.panels, ...inspectorProvider.panels].find(candidate => candidate.active);
        return panel?.webview.postMessage({ type: 'requestSave' });
    }));
    context.subscriptions.push(vscode.commands.registerCommand('markdownStudio.search', () => {
        const panel = [...provider.panels, ...dataProvider.panels, ...workbookProvider.panels, ...inspectorProvider.panels].find(candidate => candidate.active);
        return panel?.webview.postMessage({ type: 'requestSearch' });
    }));
    for (let level = 0; level <= 6; level += 1) {
        const command = level ? `heading${level}` : 'paragraph';
        context.subscriptions.push(vscode.commands.registerCommand(`markdownStudio.${command}`, () => {
            const panel = [...provider.panels].find(candidate => candidate.active);
            return panel?.webview.postMessage({ type: 'heading', level });
        }));
    }
}

class MarkdownEditor {
    panels = new Set();
    documents = new WeakMap();

    constructor(extensionUri, options = {}) {
        this.extensionUri = extensionUri;
        this.options = { viewType, page: 'editor', bundle: 'editor', ...options };
    }

    async resolveCustomTextEditor(document, panel) {
        const { webview } = panel;
        const media = vscode.Uri.joinPath(this.extensionUri, 'media');
        const dist = vscode.Uri.joinPath(this.extensionUri, 'dist');
        const folder = document.isUntitled ? undefined : vscode.Uri.joinPath(document.uri, '..');
        const workspace = vscode.workspace.getWorkspaceFolder(document.uri);
        const state = this.watchDocument(document);
        this.panels.add(panel);
        webview.options = { enableScripts: true, localResourceRoots: [media, dist, folder, workspace?.uri].filter(Boolean) };
        const snapshot = () => ({ text: normalize(document.getText()), version: document.version });
        const update = vscode.workspace.onDidChangeTextDocument(event => {
            if (event.document === document && event.contentChanges.length && !state.resolving) {
                void webview.postMessage({ type: 'update', ...snapshot() });
            }
        });
        const inbound = webview.onDidReceiveMessage(message => {
            if (message.type === 'ready') {
                const asset = folder ? webview.asWebviewUri(folder).toString().replace(/\/$/, '') + '/' : '';
                const root = workspace ? webview.asWebviewUri(workspace.uri).toString().replace(/\/$/, '') + '/' : asset;
                void webview.postMessage({ type: 'initialize', ...snapshot(), asset, root, filename: document.uri.path.split('/').at(-1) });
            } else if (message.type === 'edit' && typeof message.text === 'string' && typeof message.base === 'string') {
                this.enqueue(document, async () => {
                    let error;
                    try {
                        const before = snapshot().text;
                        const after = mergeText(message.base, message.text, before);
                        if (after === null) error = messages.editConflict;
                        else if (after !== before && !await applyTextEdit(document, before, after)) error = messages.editRejected;
                    } catch (reason) {
                        error = `${messages.editFailed} ${reason.message}`;
                    }
                    await webview.postMessage({ type: 'result', id: message.id, error, ...snapshot() });
                });
            } else if (message.type === 'save' || message.type === 'resolveSave') {
                this.enqueue(document, () => this.save(document, panel, message.choice));
            } else if (this.options.viewType === viewType && message.type === 'image-request' &&
                Number.isInteger(message.id) && typeof message.path === 'string' && ['reference', 'preview'].includes(message.action)) {
                const reply = result => webview.postMessage({ type: 'image-result', id: message.id, ...result });
                void imageAsset(webview, message.action, message.path, folder, workspace?.uri, messages).then(
                    source => reply({ source }), error => reply({ error: error.message === messages.imageTooLarge ? error.message : messages.imageOpenFailed }));
            } else if (message.type === 'open' && typeof message.href === 'string') {
                void openLink(document, message.href).catch(() => {
                    void webview.postMessage({ type: 'notice', text: messages.openFailed });
                });
            }
        });
        panel.onDidDispose(() => {
            this.panels.delete(panel);
            update.dispose();
            inbound.dispose();
            state.panels.delete(panel);
            if (!state.panels.size) {
                for (const listener of state.listeners) listener.dispose();
                this.documents.delete(document);
            }
        });
        state.panels.add(panel);
        const variables = {
            language,
            nonce: randomBytes(18).toString('base64'),
            csp: webview.cspSource,
            stylesheet: webview.asWebviewUri(vscode.Uri.joinPath(media, 'editor.css')).toString(),
            extraStylesheet: webview.asWebviewUri(vscode.Uri.joinPath(media, 'data.css')).toString(),
            script: webview.asWebviewUri(vscode.Uri.joinPath(dist, this.options.bundle + '.js')).toString()
        };
        const template = await readFile(vscode.Uri.joinPath(media, this.options.page + '.html').fsPath, 'utf8');
        webview.html = template.replace(/\{\{(\w+)\}\}/g, (_, key) =>
            key.startsWith('t_') ? escapeHtml(messages[key.slice(2)]) : variables[key]);
    }

    watchDocument(document) {
        let state = this.documents.get(document);
        if (state) return state;
        state = { queue: Promise.resolve(), panels: new Set(), listeners: [], hasConflict: false };
        this.documents.set(document, state);
        const refresh = () => {
            const version = document.version;
            const prior = state.baseline;
            state.baseline = diskFingerprint(document).then(hash => version === document.version && !document.isDirty ? hash : prior);
        };
        state.baseline = diskFingerprint(document);
        state.listeners = [
            vscode.workspace.onDidSaveTextDocument(saved => { if (saved === document) refresh(); }),
            vscode.workspace.onDidChangeTextDocument(event => {
                if (event.document === document && !document.isDirty && !state.resolving) refresh();
            })
        ];
        return state;
    }

    enqueue(document, operation) {
        const state = this.documents.get(document);
        state.queue = state.queue.then(operation).catch(error => console.error('[AnyPeakZ]', error));
    }

    async save(document, panel, choice) {
        const state = this.documents.get(document);
        if (!state) return;
        const send = (type, options = {}) => panel.webview.postMessage({ type, ...options });
        const conflict = (fingerprint, text = messages.saveConflict) => {
            state.hasConflict = true;
            state.conflictDisk = fingerprint;
            return send('saveConflict', { text });
        };
        const draft = normalize(document.getText());
        let reverting = false;
        try {
            const baseline = await state.baseline;
            const disk = await diskFingerprint(document);
            if (choice === 'overwrite' || choice === 'reload') {
                if (!state.hasConflict || !isActiveDocument(panel, document, this.options.viewType)) return conflict(disk);
                if (choice === 'overwrite' && disk !== state.conflictDisk) return conflict(disk);
                if (choice === 'reload' && !disk) return conflict(disk, messages.reloadFailed);
                state.resolving = reverting = true;
                await vscode.commands.executeCommand('workbench.action.files.revert');
                if (document.isDirty && disk !== null) return conflict(disk, messages.reloadFailed);
                const loaded = normalize(document.getText());
                const reloadedDisk = await diskFingerprint(document);
                state.baseline = Promise.resolve(reloadedDisk);
                if (choice === 'overwrite') {
                    if (draft !== loaded && !await applyTextEdit(document, loaded, draft)) return conflict(reloadedDisk, messages.editRejected);
                    if (reloadedDisk !== disk) return conflict(reloadedDisk);
                    if (!await vscode.workspace.save(document.uri)) return conflict(await diskFingerprint(document), messages.saveFailed);
                }
            } else {
                if (document.isDirty && (state.hasConflict || (baseline !== undefined && disk !== undefined && disk !== baseline))) return conflict(disk);
                if (!await vscode.workspace.save(document.uri)) {
                    const latest = await diskFingerprint(document);
                    if (document.isDirty && latest !== undefined && latest !== baseline) return conflict(latest);
                    return send('notice', { text: messages.saveFailed });
                }
            }
            state.hasConflict = false;
            state.baseline = diskFingerprint(document);
            await send('saved');
        } catch (error) {
            const text = `${choice === 'reload' ? messages.reloadFailed : messages.saveFailed} ${error.message}`;
            if (choice) await conflict(await diskFingerprint(document), text);
            else await send('notice', { text });
        } finally {
            if (reverting) {
                state.resolving = false;
                const snapshot = { text: normalize(document.getText()), version: document.version };
                for (const target of state.panels) void target.webview.postMessage({ type: 'update', ...snapshot });
            }
        }
    }
}

const escapeHtml = text => text.replace(/[&<>"']/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]);

function isActiveDocument(panel, document, editorType) {
    const active = vscode.window.tabGroups.activeTabGroup.activeTab?.input;
    return panel.active && active instanceof vscode.TabInputCustom && active.viewType === editorType && active.uri.toString() === document.uri.toString();
}

async function diskFingerprint(document) {
    if (document.isUntitled) return undefined;
    try {
        return createHash('sha256').update(await vscode.workspace.fs.readFile(document.uri)).digest('hex');
    } catch (error) {
        return error.code === 'FileNotFound' ? null : undefined;
    }
}

function applyTextEdit(document, before, after) {
    const { from, to, insert } = difference(before, after);
    const original = document.getText();
    const crlf = document.eol === vscode.EndOfLine.CRLF;
    const offset = position => crlf ? position + (before.slice(0, position).match(/\n/g)?.length ?? 0) : position;
    const start = offset(from);
    const end = offset(to);
    const edit = new vscode.WorkspaceEdit();
    const range = original.length === offset(before.length)
        ? new vscode.Range(document.positionAt(start), document.positionAt(end))
        : new vscode.Range(document.positionAt(0), document.positionAt(original.length));
    const replacement = original.length === offset(before.length) ? insert : after;
    edit.replace(document.uri, range, crlf ? replacement.replace(/\n/g, '\r\n') : replacement);
    return vscode.workspace.applyEdit(edit);
}

async function openLink(document, href) {
    if (/^(https?:|mailto:)/i.test(href)) return vscode.env.openExternal(vscode.Uri.parse(href));
    if (/^[\w+.-]+:|^[/\\]{2}/.test(href) || document.isUntitled) return;
    const [path] = href.split(/[?#]/, 1);
    if (!path) return;
    const workspace = vscode.workspace.getWorkspaceFolder(document.uri);
    const folder = path.startsWith('/') && workspace ? workspace.uri : vscode.Uri.joinPath(document.uri, '..');
    const target = vscode.Uri.joinPath(folder, decodeURIComponent(path).replace(/^\//, ''));
    await vscode.commands.executeCommand('vscode.open', target);
}

module.exports = { activate };
