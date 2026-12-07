import { compareColumns, filterColumns } from './column-query.js';
import { dismissDialogOnBackdrop, t } from './ui.js';

let menu;
let current;

function node(tag, name, text) {
    const el = document.createElement(tag);
    if (name) el.className = name;
    if (text !== undefined) el.textContent = text;
    return el;
}

function columnMenu() {
    const dialog = node('dialog', 'column-menu');
    dismissDialogOnBackdrop(dialog);
    const form = node('form');
    form.method = 'dialog';
    const title = node('h3');
    const label = node('label', '', t.filterColumn);
    const filter = node('input');
    filter.type = 'search';
    label.append(filter);
    const actions = node('div', 'dialog-actions');
    for (const [text, value] of [[t.sortAscending, 'asc'], [t.sortDescending, 'desc'], [t.resetColumn, 'clear'], [t.apply, 'filter']]) {
        const button = node('button', '', text);
        button.value = value;
        actions.append(button);
    }
    form.append(title, label, actions);
    dialog.append(form);
    document.body.append(dialog);
    form.addEventListener('submit', event => {
        if (!current) return;
        const type = event.submitter?.value ?? 'filter';
        const { field, query, changed } = current;
        const filters = { ...query.filters };
        const value = filter.value.trim();
        if (type === 'clear' || !value) delete filters[field];
        else filters[field] = value;
        let sort = query.sort;
        if (type === 'asc' || type === 'desc') sort = { field, direction: type };
        if (type === 'clear' && sort?.field === field) sort = null;
        changed({ filters, sort });
    });
    filter.addEventListener('keydown', event => {
        if (event.key === 'Enter') { event.preventDefault(); form.requestSubmit(actions.lastElementChild); }
    });
    return { dialog, title, filter };
}

export function openColumn(name, field, query, changed) {
    menu ??= columnMenu();
    current = { field, query, changed };
    menu.title.textContent = name;
    menu.filter.value = query.filters[field] ?? '';
    if (!menu.dialog.open) menu.dialog.showModal();
    menu.filter.focus();
    menu.filter.select();
}

export function columnButton(name, field, query, changed) {
    const button = node('button', 'column-control', name);
    button.type = 'button';
    button.title = t.columnMenu + ' · ' + name;
    button.setAttribute('aria-label', button.title);
    button.setAttribute('aria-haspopup', 'dialog');
    if (query.sort?.field === field) button.dataset.sort = query.sort.direction;
    if (query.filters[field]) button.dataset.filtered = 'true';
    button.addEventListener('mousedown', event => event.preventDefault());
    button.addEventListener('click', event => {
        event.preventDefault();
        event.stopPropagation();
        openColumn(name, field, query, changed);
    });
    return button;
}

// For tables rendered by the browser, filtering is presentation-only.
export function filterTableRows(rows, query, accessor) {
    let changed = false;
    for (const row of rows) {
        const hidden = !filterColumns(query, field => accessor(row, field));
        if (row.hidden === hidden) continue;
        row.hidden = hidden;
        changed = true;
    }
    return changed;
}

export function sortTableRows(rows, sort, accessor) {
    if (sort) rows.sort((a, b) => compareColumns(accessor(a, sort.field), accessor(b, sort.field), sort.direction));
    return rows;
}
