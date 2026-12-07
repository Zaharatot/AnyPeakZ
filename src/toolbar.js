import { t } from './ui.js';

const icons = {
    visual: 'visual-icon', source: 'source-icon', tree: 'tree-icon', graph: 'graph-icon', table: 'table-icon',
    outline: 'outline-icon', find: 'find-icon', beautify: 'beautify-icon', minify: 'minify-icon'
};

export function toolbarButton(icon, label, id) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'toolbar-icon-button';
    if (id) button.id = id;
    button.title = label;
    button.setAttribute('aria-label', label);
    const picture = document.createElement('span');
    picture.className = icons[icon];
    picture.setAttribute('aria-hidden', 'true');
    if (icon === 'source') picture.textContent = '</>';
    button.append(picture);
    return button;
}

export function mountViewTools(toolbar, { modes = [], modeAttribute, outline = false, searchId }) {
    const actions = document.createElement('div');
    actions.className = 'top-actions';
    if (modes.length) {
        const group = document.createElement('div');
        group.className = 'modes';
        group.setAttribute('role', 'group');
        group.setAttribute('aria-label', t.mode);
        for (const [mode, label] of modes) {
            const button = toolbarButton(mode, label);
            button.setAttribute(modeAttribute, mode);
            button.setAttribute('aria-pressed', 'false');
            group.append(button);
        }
        actions.append(group);
    }
    const navigation = document.createElement('div');
    navigation.className = 'sidebar-actions';
    if (outline) {
        const button = toolbarButton('outline', t.outline, 'outline-toggle');
        button.setAttribute('aria-controls', 'outline');
        button.setAttribute('aria-expanded', 'false');
        navigation.append(button);
    }
    navigation.append(toolbarButton('find', t.findDocument, searchId));
    actions.append(navigation);
    toolbar.append(actions);
}
