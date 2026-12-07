import { jsonRows, lineReader } from './inspect-stream.js';
import { subtitleReader, cronReader } from './inspect-edits.js';
import { graphqlReader } from './inspect-graphql.js';
import { openApiReader } from './inspect-openapi.js';

function scalar(value) {
    const text = String(value ?? '').trim();
    if (text.startsWith('"') && text.endsWith('"')) {
        try { return JSON.parse(text); } catch { return text.slice(1, -1); }
    }
    if (text.startsWith("'") && text.endsWith("'")) return text.slice(1, -1).replaceAll("''", "'");
    return text;
}
const clip = (value, limit = 440) => String(value ?? '').slice(0, limit);
const display = (...parts) => parts.filter(part => part !== '' && part != null).join(' · ');

export function detectFormat(filename, prefix = '') {
    const path = filename.toLowerCase();
    const name = path.split('/').at(-1);
    const extension = name.split('.').at(-1);
    if (/\.(srt|vtt|ass|ssa)$/.test(name)) return { kind: 'subtitles', extension };
    if (/(?:\.log(?:\..+)?|\.(?:jsonl|ndjson))$/.test(name)) return { kind: 'log', extension };
    if (/\.(graphql|graphqls|gql|gqls)$/.test(name)) return { kind: 'graphql', extension };
    if (/\.(sql|psql|pgsql|ddl|dml|sqlite.sql|mysql)$/.test(name)) return { kind: 'sql', extension };
    if (/(?:^|\.)crontab$|\.cron$|\.timer$/.test(name) || /\/cron\.d\/[^/]+$/.test(path)) return { kind: 'cron', extension };
    if (/\.(mmd|mermaid|puml|plantuml|iuml|uml|dot|gv)$/.test(name)) return { kind: 'diagram', extension };
    if (/\.(har|netlog)(?:\.json)?$/.test(name)) return { kind: 'network', extension, netlog: /\.netlog/.test(name) };
    const json = /^\s*\{\s*(?:"|\})/.test(prefix) || /\.json$/.test(name);
    if (/(?:openapi|swagger)|\.(oas|openapi|swagger|json|yaml|yml)$/.test(name) ||
        /^(?:[\t ]*(?:openapi|swagger)[\t ]*:)|"(?:openapi|swagger)"\s*:/m.test(prefix)) return { kind: 'api', extension, json };
    return { kind: 'source', extension };
}

function networkReader(netlog, emit) {
    return jsonRows(([top, middle, index, ...rest], offset) => {
        const match = netlog ? top === 'events' && typeof middle === 'number' && index === undefined :
            top === 'log' && middle === 'entries' && typeof index === 'number';
        if (!match || rest.length) return null;
        const row = { location: String((netlog ? middle : index) + 1), offset, method: '', url: '', status: '', time: '', size: '', summary: '' };
        return { row, field([key, field], value) {
            if (netlog) {
                if (key === 'type' && field === undefined) row.method = clip(value);
                if (key === 'time' && field === undefined) row.summary = clip(value);
                if (key === 'source' && field === 'id') row.status = clip(value);
                if (key === 'params' && ['url', 'host', 'host_and_port', 'address'].includes(field)) row.url ||= clip(value, 1200);
                return;
            }
            if (key === 'startedDateTime' && field === undefined) row.summary = clip(value);
            if (key === 'time' && field === undefined && typeof value === 'number') row.time = Math.round(value * 10) / 10;
            if (key === 'request' && field === 'method') row.method = clip(value);
            if (key === 'request' && field === 'url') row.url = clip(value, 1200);
            if (key === 'response' && field === 'status') row.status = clip(value);
            if (key === 'response' && field === 'bodySize' && typeof value === 'number' && value >= 0) row.size = value;
        } };
    }, emit);
}

function logReader(emit) {
    return lineReader(({ text, line, column }) => {
        if (!text.trim()) return;
        let level = text.slice(0, 160).match(/\b(TRACE|DEBUG|INFO|NOTICE|WARN(?:ING)?|ERR(?:OR)?|FATAL|CRITICAL)\b/i)?.[0].toUpperCase() ?? '';
        let time = text.match(/^\s*\[?(\d{4}-\d\d-\d\d[T ]\d\d:\d\d:\d\d(?:[.,]\d+)?(?:Z|[+-]\d\d:?\d\d)?|[A-Z][a-z]{2}\s+\d{1,2}\s+\d\d:\d\d:\d\d|\d\d:\d\d:\d\d(?:[.,]\d+)?)/)?.[1] ?? '';
        const prefix = time ? text.slice(text.indexOf(time) + time.length).replace(/^\]?\s*(?:[-|]\s*)?/, '') : text;
        const messagePrefix = prefix.match(/^\s*\[?(?:TRACE|DEBUG|INFO|NOTICE|WARN(?:ING)?|ERR(?:OR)?|FATAL|CRITICAL)\b\]?[\t :|-]*/i);
        let message = (messagePrefix ? prefix.slice(messagePrefix[0].length) : prefix) || text;
        if (!column && /^\s*\{/.test(text) && text.length <= 12000) {
            try {
                const data = JSON.parse(text);
                const levels = { 10: 'TRACE', 20: 'DEBUG', 30: 'INFO', 40: 'WARN', 50: 'ERROR', 60: 'FATAL' };
                const found = data.level ?? data.severity ?? data.log?.level;
                level = levels[found] ?? clip(found || level, 26).toUpperCase();
                time = clip(data.timestamp ?? data.time ?? data['@timestamp'] ?? time, 70);
                message = clip(data.message ?? data.msg ?? text, 12000);
            } catch { /* Preserve unstructured and incomplete log lines. */ }
        }
        emit({ line, column, location: String(line), level, time, text: message, raw: text });
    });
}

function sqlReader(emit) {
    let current;
    let blockComment = false;
    let quote = '';
    const flush = () => { if (current) emit(current); current = null; };
    return lineReader(({text, line, column}) => {
        if (column) return;
        const sql = text;
        let segment = '';
        function consume(terminated) {
            const trimmed = segment.trim();
            segment = '';
            if (!trimmed) { if (terminated) flush(); return; }
            if (!current) {
                const statement = trimmed.match(/^(CREATE(?:\s+OR\s+REPLACE)?|ALTER|DROP|TRUNCATE|INSERT\s+INTO|UPDATE|DELETE\s+FROM|SELECT|WITH|MERGE\s+INTO|GRANT|REVOKE|BEGIN|COMMIT|ROLLBACK|SET|PRAGMA|USE|COPY|EXPLAIN)\b\s*(.*)/i);
                if (!statement) return;
                const object = statement[2].match(/^(?:(?:TEMP(?:ORARY)?|UNIQUE)\s+)?(TABLE|VIEW|INDEX|TYPE|SCHEMA|FUNCTION|PROCEDURE|TRIGGER)\s+(?:IF\s+(?:NOT\s+)?EXISTS\s+)?([^\s(;,]+)/i);
                const name = object?.[2] ?? statement[2].match(/\bFROM\s+([^\s(;,]+)/i)?.[1] ?? statement[2].split(/\s/)[0];
                current = { location: String(line), line, kind: display(statement[1], object?.[1]).replace(' · ', ' ').toUpperCase(),
                    name: clip(name, 100).replace(/["`\[\]]/g, ''), fields: [], edges: [], raw: text };
            }
            if (/CREATE.*TABLE/.test(current.kind)) {
                const inline = trimmed.includes('(') && /^CREATE/i.test(trimmed);
                const fields = inline ? trimmed.slice(trimmed.indexOf('(') + 1).replace(/\)\s*$/, '') : trimmed;
                const definition = fields.replace(/,\s*$/, '').trim();
                if (definition && definition !== ')' && current.fields.length < 100) current.fields.push(clip(definition, 240));
            }
            for (const ref of trimmed.matchAll(/\bREFERENCES\s+([^\s(;,]+)/gi)) {
                if (current.edges.length < 100) current.edges.push(ref[1].replace(/["`\[\]]/g, ''));
            }
            if (terminated) flush();
        }
        for (let index = 0; index < sql.length; index++) {
            const char = sql[index];
            const next = sql[index + 1];
            if (blockComment) {
                if (char === '*' && next === '/') { blockComment = false; index++; }
                continue;
            }
            if (quote) {
                if (sql.startsWith(quote, index)) {
                    if (quote.length === 1 && next === char) { segment += char + next; index++; continue; }
                    segment += quote;
                    index += quote.length - 1;
                    quote = '';
                    continue;
                }
            } else {
                if (char === '-' && next === '-') break;
                if (char === '/' && next === '*') { blockComment = true; segment += ' '; index++; continue; }
                if (char === '$') {
                    const tag = sql.slice(index).match(/^\$\w*\$/)?.[0];
                    if (tag) { quote = tag; segment += tag; index += tag.length - 1; continue; }
                }
                if (char === '"' || char === "'" || char === '`') quote = char;
                else if (char === ';') { consume(true); continue; }
            }
            segment += char;
        }
        consume(false);
    }, flush);
}

function diagramReader(emit) {
    const names = new Map();
    function splitOutside(value, delimiter) {
        const separator = new RegExp(delimiter.source, 'y');
        const parts = [];
        const blocks = [];
        let quote = '';
        let start = 0;
        for (let index = 0; index < value.length; index++) {
            const char = value[index];
            if (quote) {
                if (char === '\\') index++;
                else if (char === quote) quote = '';
                continue;
            }
            if (char === '"' || char === "'") { quote = char; continue; }
            if (!blocks.length) {
                separator.lastIndex = index;
                const match = separator.exec(value);
                if (match) {
                    parts.push(value.slice(start, index), match[1]);
                    start = separator.lastIndex;
                    index = start - 1;
                    continue;
                }
            }
            if ('[{('.includes(char)) blocks.push({ '[': ']', '{': '}', '(': ')' }[char]);
            else if (char === blocks.at(-1)) blocks.pop();
        }
        return [...parts, value.slice(start)];
    }
    return lineReader(({text, line, column}) => {
        if (column) return;
        const raw = text.trim().replace(/;$/, '');
        if (!raw || /^(%%|\/\/|'|@|[{}]|(?:flowchart|graph|digraph|strict|sequenceDiagram|classDiagram|stateDiagram(?:-v2)?|erDiagram|direction|skinparam|classDef|linkStyle)\b)/i.test(raw)) return;
        const node = token => {
            const trimmed = token.trim();
            const label = trimmed.match(/^(["'][^"']+["']|[\p{L}\p{M}\p{N}_.:-]+?)\s*(?:\[\[?|\(\(?|\{\{?)([\s\S]*?)[\])}]+$/u);
            const id = scalar(label?.[1] ?? trimmed);
            if (!id || id.length > 180) return null;
            if (label) names.set(id, scalar(label[2]));
            return id;
        };
        const relation = /\s*((?:[|o}{]{1,2}--[|o}{]{1,2})|(?:<\|?|\*|o)?(?:[-.=]{1,6}(?:\[[^\]]+\])?[-.=]*)(?:[<>*ox]+)|--|\.\.)\s*/;
        const parts = splitOutside(raw, relation);
        const graphLabel = /\s*\[\s*label\s*=\s*(?:"([^"]+)"|'([^']+)'|([^\]]+))[^\]]*\]$/;
        if (parts.length >= 3) {
            let from = node(parts[0]);
            for (let index = 1; index < parts.length - 1; index += 2) {
                const arrow = parts[index];
                let target = parts[index + 1];
                const attr = target.match(graphLabel);
                let label = attr ? (attr[1] ?? attr[2] ?? attr[3]) : '';
                if (attr) target = target.slice(0, attr.index);
                const pipe = target.match(/^\|([^|]+)\|/);
                if (pipe) { label = pipe[1]; target = target.slice(pipe[0].length); }
                const message = splitOutside(target, /\s*(:)\s*/);
                if (message.length > 1) { target = message[0]; label = message.slice(2).join(''); }
                const to = node(target);
                if (from && to) {
                    if (arrow.startsWith('<') && !arrow.endsWith('>')) emit({ location: String(line), line, from: to, to: from, name: names.get(to), target: names.get(from), label, raw: text });
                    else emit({ location: String(line), line, from, to, name: names.get(from), target: names.get(to), label, raw: text });
                }
                from = to;
            }
        } else {
            const declaration = raw.match(/^(participant|actor|class|component|state|database|entity|interface|rectangle|node)\s+(.+?)(?:\s*\{)?$/i);
            const subjects = declaration?.[2].match(/^(.+?)\s+as\s+(.+)$/i);
            const reverse = subjects && (subjects[1].startsWith('"') || subjects[1].startsWith('['));
            const id = node((subjects ? subjects[reverse ? 2 : 1] : declaration?.[2] ?? raw).replace(graphLabel, ''));
            if (id && (declaration || names.has(id) || graphLabel.test(raw))) {
                const name = subjects ? scalar(subjects[reverse ? 1 : 2]) : names.get(id) ?? raw.match(graphLabel)?.[1] ?? id;
                names.set(id, name);
                emit({ location: String(line), line, from: id, name, raw: text });
            }
        }
    });
}

export function createReader(format, mode, emit) {
    if (mode === 'source') return lineReader(row => emit({ ...row, location: String(row.line) }));
    switch (format.kind) {
        case 'log': return logReader(emit);
        case 'api': return openApiReader(format, mode, emit);
        case 'network': return networkReader(format.netlog, emit);
        case 'subtitles': return subtitleReader(format.extension, emit);
        case 'cron': return cronReader(format.extension, emit);
        case 'diagram': return diagramReader(emit);
        case 'graphql': return graphqlReader(mode, emit);
        default: return sqlReader(row => {
            if (mode !== 'graph' || /^(?:CREATE|ALTER).* (?:TABLE|VIEW)$/.test(row.kind)) emit(row);
        });
    }
}
