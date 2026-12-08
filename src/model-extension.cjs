const vscode = require('vscode');
const { randomBytes } = require('node:crypto');
const { posix } = require('node:path');
const { languageOf, messagesFor } = require('./locale.cjs');

function registerModelViewer(context) {
    const language = languageOf(vscode.env.language);
    const messages = messagesFor(language);
    const media = vscode.Uri.joinPath(context.extensionUri, 'media');
    const dist = vscode.Uri.joinPath(context.extensionUri, 'dist');
    const html = vscode.Uri.joinPath(media, 'model.html');
    context.subscriptions.push(vscode.window.registerCustomEditorProvider('markdownStudio.model', {
        openCustomDocument(uri) { return { uri, dispose() {} }; },
        async resolveCustomEditor({ uri }, panel) {
            const { webview } = panel;
            const folder = vscode.Uri.joinPath(uri, '..');
            const workspace = vscode.workspace.getWorkspaceFolder(uri)?.uri;
            webview.options = { enableScripts: true, localResourceRoots: [media, dist, folder, workspace].filter(Boolean) };
            const resource = target => webview.asWebviewUri(target).toString();
            const directory = target => resource(target).replace(/\/$/, '') + '/';
            const listener = webview.onDidReceiveMessage(message => {
                if (message.type !== 'ready') return;
                void webview.postMessage({
                    type: 'initialize', format: posix.extname(uri.path).slice(1).toLowerCase(),
                    url: resource(uri), folder: directory(folder), root: workspace && directory(workspace),
                    decoder: directory(vscode.Uri.joinPath(dist, 'model-draco'))
                });
            });
            panel.onDidDispose(() => listener.dispose());
            const variables = {
                language, nonce: randomBytes(18).toString('base64'), csp: webview.cspSource,
                stylesheet: resource(vscode.Uri.joinPath(media, 'editor.css')),
                extraStylesheet: resource(vscode.Uri.joinPath(media, 'model.css')),
                script: resource(vscode.Uri.joinPath(dist, 'model-editor.js'))
            };
            const template = Buffer.from(await vscode.workspace.fs.readFile(html)).toString('utf8');
            webview.html = template.replace(/\{\{(\w+)\}\}/g, (_, key) => {
                const value = key.startsWith('t_') ? messages[key.slice(2)] : variables[key];
                return value.replace(/[&<>"']/g, character => ({
                    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
                })[character]);
            });
        }
    }, { supportsMultipleEditorsPerDocument: true }));
}

module.exports = { registerModelViewer };
