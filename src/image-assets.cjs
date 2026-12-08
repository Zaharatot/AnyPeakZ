const vscode = require('vscode');
const { posix, win32 } = require('node:path');

const imageTypes = new Map(Object.entries({
    '.avif': 'image/avif', '.bmp': 'image/bmp', '.gif': 'image/gif', '.ico': 'image/x-icon',
    '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.apng': 'image/apng',
    '.svg': 'image/svg+xml', '.webp': 'image/webp'
}));
const externalPreviewLimit = 32 * 1024 * 1024;
const windowsAbsolute = /^[a-z]:[\\/]/i;
const inlineImage = /^data:image\/(?:png|jpeg|gif|webp);base64,/i;

function relativePath(folder, target) {
    if (!folder || folder.scheme !== target.scheme || folder.authority !== target.authority) return undefined;
    const relative = folder.scheme === 'file' && process.platform === 'win32'
        ? win32.relative(folder.fsPath, target.fsPath).replaceAll('\\', '/')
        : posix.relative(folder.path, target.path);
    return windowsAbsolute.test(relative) || relative.startsWith('/') ? undefined : relative;
}

function isWithin(folder, target) {
    const path = relativePath(folder, target);
    return path !== undefined && path !== '..' && !path.startsWith('../');
}

function imageFile(value, folder, workspace, fromMarkdown) {
    const base = folder ?? workspace;
    if (/^file:\/\//i.test(value)) {
        const file = vscode.Uri.parse(value, true);
        if (file.authority && file.authority.toLowerCase() !== 'localhost' || file.path.startsWith('//')) return undefined;
        return file.with({ authority: '', query: '', fragment: '' });
    }
    if (/^vscode-remote:\/\//i.test(value)) {
        const remote = vscode.Uri.parse(value, true);
        return base?.scheme === remote.scheme && base.authority === remote.authority ? remote.with({ query: '', fragment: '' }) : undefined;
    }
    if (windowsAbsolute.test(value)) {
        const file = vscode.Uri.file(win32.normalize(value));
        return base?.scheme === 'vscode-remote' ? base.with({ path: file.path, query: '', fragment: '' }) : file;
    }
    if (/^[\w+.-]+:|^[/\\]{2}/.test(value)) return undefined;
    const path = (fromMarkdown ? decodeURIComponent(value.split(/[?#]/, 1)[0]) : value).replaceAll('\\', '/');
    if (!path || path.startsWith('//')) return undefined;
    if (path.startsWith('/')) {
        if (fromMarkdown && workspace) return vscode.Uri.joinPath(workspace, path.slice(1));
        return base && base.scheme !== 'file' ? base.with({ path: posix.normalize(path), query: '', fragment: '' }) : vscode.Uri.file(path);
    }
    return base && vscode.Uri.joinPath(base, path);
}

async function imageAsset(webview, action, input, folder, workspace, messages) {
    const fromMarkdown = action === 'preview';
    const value = input.trim().replace(/^"([^"]+)"$/, '$1');
    if (!fromMarkdown && /^https?:\/\//i.test(value)) return new URL(value).href;
    if (!fromMarkdown && inlineImage.test(value)) return value;

    const target = imageFile(value, folder, workspace, fromMarkdown);
    const mime = target && imageTypes.get(posix.extname(target.path).toLowerCase());
    if (!mime) throw new Error(messages.imageOpenFailed);
    const stat = await vscode.workspace.fs.stat(target);
    if (!(stat.type & vscode.FileType.File)) throw new Error(messages.imageOpenFailed);
    const available = isWithin(folder, target) || isWithin(workspace, target);
    if (!available && stat.size > externalPreviewLimit) throw new Error(messages.imageTooLarge);
    if (!fromMarkdown) {
        const relative = available && relativePath(folder, target);
        return relative ? relative.split('/').map(encodeURIComponent).join('/') : target.toString();
    }
    if (available) return webview.asWebviewUri(target).toString();
    const bytes = await vscode.workspace.fs.readFile(target);
    if (bytes.length > externalPreviewLimit) throw new Error(messages.imageTooLarge);
    return 'data:' + mime + ';base64,' + Buffer.from(bytes).toString('base64');
}

module.exports = { imageAsset };
