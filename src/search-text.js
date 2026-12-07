export function searchPattern(query) {
    return new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'giu');
}

export function textHits(text, query, limit = 1000) {
    if (!query) return [];
    const hits = [];
    const pattern = searchPattern(query);
    let line = 1;
    let lineStart = 0;
    let lineEnd = text.indexOf('\n');
    for (const match of text.matchAll(pattern)) {
        while (lineEnd >= 0 && lineEnd < match.index) {
            lineStart = lineEnd + 1;
            lineEnd = text.indexOf('\n', lineStart);
            line += 1;
        }
        hits.push({ from: match.index, to: match.index + match[0].length, memory: text.slice(lineStart, match.index),
            label: text.slice(Math.max(lineStart, match.index - 45), Math.min(lineEnd === -1 ? text.length : lineEnd, match.index + match[0].length + 55)).trim(),
            location: String(line), line, lineStart, value: match[0] });
        if (hits.length >= limit) break;
    }
    return hits;
}
