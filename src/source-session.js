import { connectDocument } from './document-channel.js';
import { dataSource } from './data-source.js';
import { textHits } from './search-text.js';

export function sourceSession(vscode, host, changed) {
    let editor;
    let value = '';
    let language;
    let mountedLanguage;
    let ready = false;
    let loading = false;
    let focus = false;
    const channel = connectDocument(vscode, {
        initialize(text) {
            loading = false;
            ready = true;
            value = text;
            mount();
            changed();
        },
        replace(text) {
            value = text;
            editor?.replace(text);
            changed();
        },
        busy: busy => { host.inert = busy; }
    }, 'source-');
    window.addEventListener('message', ({ data }) => {
        if (data.type === 'source-notice' && !ready) loading = false;
    });

    function mount() {
        if (!ready || host.hidden) return;
        if (mountedLanguage !== language || !editor) {
            editor?.destroy();
            mountedLanguage = language;
            editor = dataSource(host, value, language, text => {
                value = text;
                channel.edit(text);
                changed();
            });
        }
        if (focus) { focus = false; editor.focus(); }
    }

    return {
        get loaded() { return ready || loading; },
        show(id, moveFocus = false) {
            host.hidden = false;
            language = id;
            focus ||= moveFocus;
            if (!ready && !loading) {
                loading = true;
                vscode.postMessage({ type: 'source-load' });
            }
            mount();
        },
        hide() { host.hidden = true; focus = false; },
        find: query => textHits(value, query),
        reveal: hit => editor?.reveal(hit),
        save: channel.save
    };
}
