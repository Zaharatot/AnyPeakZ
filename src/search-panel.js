import { t } from './ui.js';

export function searchPanel(workspace, { find, jump, visibility, clear }) {
    const pane = document.createElement('aside');
    pane.className = 'document-search';
    pane.hidden = true;
    pane.setAttribute('aria-label', t.findDocument);
    const bar = document.createElement('div');
    bar.className = 'document-search-controls';
    const query = document.createElement('input');
    query.type = 'search';
    query.placeholder = t.findDocument;
    query.setAttribute('aria-label', t.findDocument);
    const control = (label, glyph, action) => {
        const button = document.createElement('button');
        button.type = 'button';
        button.textContent = glyph;
        button.title = label;
        button.setAttribute('aria-label', label);
        button.addEventListener('click', action);
        return button;
    };
    const status = document.createElement('div');
    status.className = 'document-search-status';
    status.setAttribute('aria-live', 'polite');
    const results = document.createElement('div');
    results.className = 'document-search-results';
    bar.append(query, control(t.previousMatch, '↑', () => move(-1)), control(t.nextMatch, '↓', () => move(1)), control(t.closeSearch, '×', close));
    pane.append(bar, status, results);
    workspace.prepend(pane);

    let hits = [];
    let active = -1;
    let request = 0;
    let timer;
    let returnFocus;
    const present = (hit, scroll = true) => hit ? jump(hit, query.value, scroll) : clear?.();

    function select(index, scroll = true) {
        active = index;
        for (const [at, item] of [...results.children].entries()) item.setAttribute('aria-current', at === active ? 'true' : 'false');
        if (scroll) results.children[active]?.scrollIntoView({ block: 'nearest' });
        status.textContent = hits.length ? `${active + 1} / ${hits.length}` : query.value ? t.noMatches : '';
        present(hits[active]);
    }

    function move(step) {
        if (hits.length) select((Math.max(0, active) + step + hits.length) % hits.length);
    }

    async function update() {
        if (pane.hidden) return;
        const version = ++request;
        const value = query.value;
        const prior = hits[active];
        let next;
        try { next = value ? await find(value) : []; }
        catch { next = []; }
        if (version !== request || pane.hidden) return;
        hits = next;
        results.replaceChildren(...hits.map((hit, index) => {
            const button = document.createElement('button');
            button.type = 'button';
            const position = document.createElement('span');
            position.className = 'search-result-location';
            position.textContent = hit.location;
            const label = document.createElement('span');
            label.textContent = hit.label;
            button.title = hit.location + ' · ' + hit.label;
            button.append(position, label);
            button.addEventListener('click', () => select(index));
            return button;
        }));
        const saved = prior ? hits.findIndex(hit => hit.location === prior.location && hit.from === prior.from) : -1;
        select(hits.length ? Math.max(0, saved) : -1, false);
    }

    function schedule() {
        if (pane.hidden) return;
        clearTimeout(timer);
        timer = setTimeout(update, 100);
    }

    function open() {
        if (pane.hidden) {
            returnFocus = document.activeElement;
            pane.hidden = false;
            visibility?.(true);
            void update();
        }
        query.focus();
        query.select();
    }

    function close() {
        if (pane.hidden) return;
        const restore = pane.contains(document.activeElement);
        pane.hidden = true;
        request += 1;
        clearTimeout(timer);
        visibility?.(false);
        clear?.();
        if (restore) {
            const target = returnFocus?.isConnected && !pane.contains(returnFocus)
                ? returnFocus : workspace.querySelector('.cm-content, .ProseMirror, .sheet-viewport');
            target?.focus({ preventScroll: true });
        }
    }

    query.addEventListener('input', schedule);
    query.addEventListener('keydown', event => {
        if (event.key === 'Enter') { event.preventDefault(); move(event.shiftKey ? -1 : 1); }
    });
    document.addEventListener('keydown', event => {
        if ((event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey && event.code === 'KeyF' && !document.querySelector('dialog[open]')) {
            event.preventDefault();
            event.stopImmediatePropagation();
            open();
        } else if (!pane.hidden && (event.key === 'F3' || (event.key === 'Escape' && pane.contains(event.target)))) {
            event.preventDefault();
            event.stopImmediatePropagation();
            if (event.key === 'Escape') close();
            else move(event.shiftKey ? -1 : 1);
        }
    }, true);
    return { open, close, schedule, update, reselect: scroll => { if (!pane.hidden) present(hits[active], scroll); }, get visible() { return !pane.hidden; } };
}
