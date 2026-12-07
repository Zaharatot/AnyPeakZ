import { messagesFor } from './locale.cjs';

export const t = messagesFor(globalThis.document?.documentElement.lang);

export function dismissDialogOnBackdrop(dialog) {
    let press;
    function outside(event) {
        const bounds = dialog.getBoundingClientRect();
        return event.target === dialog && (event.clientX < bounds.left || event.clientX >= bounds.right ||
            event.clientY < bounds.top || event.clientY >= bounds.bottom);
    }
    dialog.addEventListener('pointerdown', event => { press = event.button === 0 && outside(event) ? event.pointerId : undefined; });
    dialog.addEventListener('pointercancel', () => { press = undefined; });
    dialog.addEventListener('pointerup', event => {
        const dismiss = press === event.pointerId && outside(event);
        press = undefined;
        if (dismiss) dialog.close('cancel');
    });
    dialog.addEventListener('close', () => { press = undefined; });
}

export function numberChip(line, marked) {
    const chip = document.createElement('span');
    chip.className = 'line-number-chip';
    chip.dataset.marked = String(marked);
    chip.textContent = String(line);
    return chip;
}

export function lineButton(line, lines) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'line-number';
    button.append(numberChip(line, lines.has(line)));
    button.title = `${t.markLine} (${t.line.toLowerCase()} ${line})`;
    button.setAttribute('aria-label', button.title);
    button.setAttribute('aria-pressed', String(lines.has(line)));
    button.contentEditable = 'false';
    button.addEventListener('mousedown', event => event.preventDefault());
    button.addEventListener('click', () => lines.toggle(line));
    return button;
}

export function headingMenu(change) {
    const trigger = document.getElementById('heading');
    const label = trigger.firstElementChild;
    const popup = document.getElementById('heading-options');
    const labels = [t.paragraph, ...Array.from({ length: 6 }, (_, index) => `${t.headingLevel} ${index + 1}`)];
    let active = 0;
    const options = labels.map((text, value) => {
        const option = document.createElement('button');
        option.type = 'button';
        option.tabIndex = -1;
        option.setAttribute('role', 'option');
        option.dataset.level = value;
        if (value) option.className = `heading-look md-h${value}`;
        option.textContent = text;
        option.addEventListener('click', () => { close(); change(value); });
        popup.append(option);
        return option;
    });

    function select(level) {
        active = Number(level) || 0;
        label.textContent = labels[active];
        label.className = active ? `md-h${active}` : '';
        options.forEach((option, value) => option.setAttribute('aria-selected', String(value === active)));
    }

    function close(refocus = false) {
        popup.hidden = true;
        trigger.setAttribute('aria-expanded', 'false');
        if (refocus) trigger.focus();
    }

    function open() {
        const bounds = trigger.getBoundingClientRect();
        popup.style.left = `${Math.max(4, Math.min(bounds.left, innerWidth - 207))}px`;
        popup.style.top = `${bounds.bottom + 5}px`;
        popup.style.maxHeight = `${Math.max(100, innerHeight - bounds.bottom - 12)}px`;
        popup.hidden = false;
        trigger.setAttribute('aria-expanded', 'true');
        options[active].focus();
    }

    trigger.addEventListener('click', () => popup.hidden ? open() : close());
    trigger.addEventListener('keydown', event => {
        if (!['ArrowDown', 'ArrowUp'].includes(event.key)) return;
        event.preventDefault();
        open();
    });
    popup.addEventListener('keydown', event => {
        if (event.key === 'Escape') { event.preventDefault(); close(true); return; }
        if (event.key === 'Tab') { close(true); return; }
        const index = options.indexOf(document.activeElement);
        const target = { Home: 0, End: 6, ArrowUp: Math.max(0, index - 1), ArrowDown: Math.min(6, index + 1) }[event.key];
        if (target === undefined) return;
        event.preventDefault();
        options[target].focus();
    });
    document.addEventListener('pointerdown', event => {
        if (!popup.hidden && !popup.contains(event.target) && !trigger.contains(event.target)) close();
    });
    select(0);
    return { select };
}

export function followTheme() {
    function matchTheme() {
        const rgb = getComputedStyle(document.body).backgroundColor.match(/[\d.]+/g)?.slice(0, 3).map(Number);
        const linear = channel => (channel /= 255) <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
        const luminance = rgb?.reduce((total, channel, index) => total + linear(channel) * [0.2126, 0.7152, 0.0722][index], 0);
        document.documentElement.dataset.palette = luminance > 0.32 ? 'light' : 'dark';
    }
    const observer = new MutationObserver(matchTheme);
    observer.observe(document.body, { attributeFilter: ['class', 'style'] });
    observer.observe(document.documentElement, { attributeFilter: ['class', 'style'] });
    matchTheme();
}
