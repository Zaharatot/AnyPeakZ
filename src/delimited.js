export function parseDelimited(text, delimiter) {
    const rows = [];
    let fields = [];
    let cell = '';
    let quoted = false;
    let atStart = true;
    let ended = false;
    for (let index = 0; index < text.length; index += 1) {
        const char = text[index];
        ended = false;
        if (quoted) {
            if (char === '"' && text[index + 1] === '"') { cell += '"'; index += 1; }
            else if (char === '"') quoted = false;
            else cell += char;
        } else if (char === '"' && atStart) {
            quoted = true;
            atStart = false;
        } else if (char === delimiter || char === '\n' || char === '\r') {
            fields.push(cell);
            cell = '';
            atStart = true;
            if (char === delimiter) continue;
            if (char === '\r' && text[index + 1] === '\n') index += 1;
            rows.push(fields);
            fields = [];
            ended = true;
        } else {
            cell += char;
            atStart = false;
        }
    }
    if (text.length && !ended) rows.push([...fields, cell]);
    return { rows, ended };
}

export function detectDelimiter(text) {
    let delimiter = ',';
    let best = 0;
    const sample = text.slice(0, 100000);
    for (const candidate of [',', ';', '\t', '|']) {
        const rows = parseDelimited(sample, candidate).rows.slice(0, 30).filter(row => row.some(Boolean));
        const counts = new Map();
        rows.forEach(row => counts.set(row.length, (counts.get(row.length) || 0) + 1));
        const result = Math.max(0, ...[...counts].filter(([fields]) => fields > 1).map(([fields, count]) =>
            (count / Math.max(1, rows.length)) ** 2 * Math.min(fields, 35)));
        if (result > best) { best = result; delimiter = candidate; }
    }
    return delimiter;
}

export function writeDelimited(rows, delimiter, eol, ended) {
    const quote = value => {
        const text = value ?? '';
        return text.includes(delimiter) || /["\r\n]|^\s|\s$/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
    };
    return rows.map(row => Array.from(row, quote).join(delimiter)).join(eol) + (ended && rows.length ? eol : '');
}
