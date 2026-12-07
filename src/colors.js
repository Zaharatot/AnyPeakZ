export function hexColors(text) {
    return text.matchAll(/(?<![\p{L}\p{N}_])#(?:[\da-f]{8}|[\da-f]{6}|[\da-f]{4}|[\da-f]{3})(?![\p{L}\p{N}_])/giu);
}

export function colorPicker(value, change, label) {
    const raw = value.slice(1);
    const compact = raw.length < 5;
    const expanded = compact ? [...raw].map(char => char + char).join('') : raw;
    const picker = document.createElement('input');
    picker.type = 'color';
    picker.className = 'hex-picker';
    picker.value = '#' + expanded.slice(0, 6);
    picker.contentEditable = 'false';
    picker.setAttribute('aria-label', label + ' ' + value);
    picker.title = label + ' ' + value;
    picker.addEventListener('change', () => {
        let next = picker.value.slice(1) + expanded.slice(6);
        if (compact && /^(?:([\da-f])\1)+$/i.test(next)) next = next.replace(/(.)./g, '$1');
        change('#' + (/[A-F]/.test(value) && !/[a-f]/.test(value) ? next.toUpperCase() : next));
    });
    return picker;
}
