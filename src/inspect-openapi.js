import { parser as yaml } from '@lezer/yaml';
import { jsonStructure, lineReader } from './inspect-stream.js';

const sections = new Set(['paths', 'webhooks', 'components']);
const verbs = /^(get|put|post|delete|options|head|patch|trace|query)$/i;
const meta = new Set(['info', 'servers', 'host', 'basePath', 'schemes', 'tags', 'security', 'consumes', 'produces', 'openapi', 'swagger']);
const swaggerComponents = new Set(['definitions', 'parameters', 'responses', 'securityDefinitions']);
const captureLimit = 192 * 1024;
const pairPattern = /^((?:"(?:\\.|[^"])*"|'(?:''|[^'])*'|[^:])+?):(?:\s+(.*)|$)/;
const pointer = path => '#/' + path.map(key => String(key).replace(/~/g, '~0').replace(/\//g, '~1')).join('/');
const clip = (value, limit = 1000) => String(value ?? '').slice(0, limit);
const children = function* (node) { for (let child = node?.firstChild; child; child = child.nextSibling) yield child; };

function scalar(raw, type) {
    if (raw.startsWith('"') && raw.endsWith('"')) {
        try { return JSON.parse(raw); } catch { return raw.slice(1, -1); }
    }
    if (raw.startsWith("'") && raw.endsWith("'")) return raw.slice(1, -1).replaceAll("''", "'");
    if (type !== 'Literal') return raw;
    if (/^(?:true|false)$/i.test(raw)) return raw.toLowerCase() === 'true';
    if (/^(?:null|~)$/i.test(raw)) return null;
    if (/^-?\d+(?:\.\d+)?(?:e[+-]?\d+)?$/i.test(raw)) return Number(raw);
    return raw;
}

function yamlMap(node, text) {
    return [...children(node)].filter(child => child.name === 'Pair' && child.getChild('Key')).map(pair => {
        const key = pair.getChild('Key');
        const value = [...children(pair)].find(child => !['Key', ':', 'Tag', 'Anchor', 'Comment'].includes(child.name));
        return [String(scalar(text.slice(key.from, key.to), key.name)), value];
    });
}

function yamlValue(node, text, level = 0) {
    if (!node || level > 75) return null;
    if (node.name.endsWith('Mapping')) {
        return Object.fromEntries(yamlMap(node, text).map(([key, value]) => [key, yamlValue(value, text, level + 1)]));
    }
    if (node.name.endsWith('Sequence')) {
        return [...children(node)].filter(child => child.name === 'Item').map(item =>
            yamlValue([...children(item)].find(child => !['Tag', 'Anchor', 'Comment'].includes(child.name)), text, level + 1));
    }
    const raw = text.slice(node.from, node.to);
    if (node.name === 'BlockLiteral') {
        const lines = raw.split(/\r?\n/).slice(1);
        const indent = Math.min(...lines.filter(line => line.trim()).map(line => line.search(/\S/)));
        const body = lines.map(line => line.slice(indent));
        return body.join(raw.startsWith('>') ? ' ' : '\n').trimEnd();
    }
    return scalar(raw, node.name);
}

function yamlRoot(text) {
    return [...children(yaml.parse(text).topNode.getChild('Document'))].find(node => node.name.endsWith('Mapping') || node.name.endsWith('Sequence'));
}

function yamlRootKeys(prefix, read) {
    let indent;
    let pending;
    for (const text of prefix.split(/\r?\n/)) {
        const line = text.trim();
        if (!line || /^(?:#|%|---(?:\s|$)|\.\.\.)/.test(line)) continue;
        const depth = text.search(/\S/);
        indent ??= depth;
        if (depth !== indent) {
            if (pending && depth > indent && pairPattern.test(line)) read(pending, 'object');
            pending = undefined;
            continue;
        }
        pending = undefined;
        if (line.startsWith('{')) {
            for (const [key, node] of yamlMap(yamlRoot(prefix), prefix)) {
                read(key, node?.name.endsWith('Mapping') ? 'object' : 'value', node ? scalar(prefix.slice(node.from, node.to)) : undefined);
            }
            return;
        }
        const pair = line.match(pairPattern);
        if (!pair) continue;
        const key = String(scalar(pair[1].trim()));
        const value = pair[2]?.trim() ?? '';
        if (value.startsWith('{')) read(key, 'object');
        else if (!value || /^(?:#|&[^\s]+(?:\s*#|$))/.test(value)) pending = key;
        else if (['openapi', 'swagger'].includes(key)) {
            const literal = value.match(/^(?:"(?:\\.|[^"])*"|'(?:''|[^'])*'|[^\s#]+)/)?.[0] ?? '';
            read(key, 'value', scalar(literal));
        }
    }
}

export async function sniffOpenApi(chunks, extension) {
    let prefix = '';
    let read = 0;
    let walker;
    let json;
    let version = '';
    let info = false;
    let section = false;
    const root = (key, kind, value) => {
        if (kind === 'value' && ((key === 'openapi' && /^3\.\d+\.\d+(?:[-+][\w.-]+)?$/.test(String(value))) || (key === 'swagger' && String(value) === '2.0'))) version = key;
        if (kind === 'object') {
            if (key === 'info') info = true;
            if (sections.has(key)) section = true;
        }
    };
    const found = () => version && info && section;
    try {
        for await (const chunk of chunks) {
            read++;
            if (json !== false && !walker) {
                prefix += chunk.text;
                if (!prefix.trim()) { if (read >= 4) break; continue; }
                json = extension === 'json' || /^\s*\{\s*(?:"|\})/.test(prefix);
                if (json) {
                    walker = jsonStructure((path, kind, value) => {
                        if (path.length === 1) root(path[0].key, kind, value);
                    });
                    walker.write(prefix);
                    prefix = '';
                }
            } else if (json) walker.write(chunk.text);
            else prefix += chunk.text;
            if (!json) yamlRootKeys(prefix, root);
            if (found()) return { json, version };
            // A large unrelated document stays in the normal data editor.
            if (read >= 4 && (!version || read >= 16)) break;
        }
    } catch { /* Invalid or unrelated documents still open in the structured editor. */ }
    return null;
}

function identify(path, kind) {
    const [root, key, member] = path;
    if (path.length === 1 && meta.has(root)) return { record: 'metadata', key: root };
    if (path.length === 3 && ['paths', 'webhooks'].includes(root) && kind !== 'value') {
        if (verbs.test(member)) return { record: 'operation', name: `${member.toUpperCase()} ${key}`, method: member.toUpperCase(), group: key, section: root };
        if (member === 'parameters' || member === 'servers') return { record: 'pathDetails', key: member, group: key, section: root };
    }
    if (path.length === 3 && ['paths', 'webhooks'].includes(root) && member === '$ref' && kind === 'value') {
        return { record: 'pathDetails', key: member, group: key, section: root };
    }
    if ((path.length === 3 && root === 'components') || (path.length === 2 && swaggerComponents.has(root))) {
        return { record: 'component', category: root === 'components' ? key : root, name: String(path.at(-1)) };
    }
    return null;
}

export function normalizeReference(value) {
    if (!value.startsWith('#/')) return value;
    try { return decodeURIComponent(value); } catch { return value; }
}

function relations(data, initial = '') {
    const links = new Map();
    const add = (target, key) => {
        if (typeof target !== 'string' || !target || links.size >= 300) return;
        target = normalizeReference(target);
        if (!links.has(target)) links.set(target, key);
        else if (!links.get(target).split(' / ').includes(key)) links.set(target, links.get(target) + ' / ' + key);
    };
    const stack = [{ data, context: initial }];
    while (stack.length) {
        const { data, context } = stack.pop();
        if (!data || typeof data !== 'object') continue;
        for (const [key, child] of Object.entries(data)) {
            if (key === '$ref' || key === '$dynamicRef' || key === 'operationRef') add(child, context || key);
            else if (key === 'operationId' && context.includes('links')) add('@operation:' + child, 'links');
            else if (key === 'security' && Array.isArray(child)) {
                for (const item of child) for (const name of Object.keys(item ?? {})) add(pointer(['components', 'securitySchemes', name]), 'security');
            } else if (key === 'mapping' && context === 'discriminator') {
                for (const name of Object.values(child ?? {})) if (typeof name === 'string') add(name.startsWith('#') || name.includes('/') ? name : pointer(['components', 'schemas', name]), 'discriminator');
            } else stack.push({ data: child, context: !context || ['links', 'callbacks', 'discriminator'].includes(key) ? key : context });
        }
    }
    return [...links].map(([target, kind]) => ({ target, kind }));
}

function emitRecord(emit, mode, type, path, data, position, overflow = false, depth = 0) {
    if (!type) return;
    const id = pointer(path);
    const fields = type.record === 'operation' ? [clip(data?.summary), clip(data?.description)] :
        Object.entries(data?.properties ?? {}).slice(0, 60).map(([name, schema]) => `${name} · ${schema?.type ?? schema?.$ref ?? ''}`);
    const related = ['operation', 'component', 'callback'].includes(type.record);
    const links = related ? relations(data) : type.record === 'pathDetails' ?
        (type.key === '$ref' && typeof data === 'string' ? [{ target: data, kind: '$ref' }] : relations(data, type.key)) : [];
    const result = {
        ...type, id, ...position, overflow, data,
        ...(type.record === 'operation' ? {
            kind: type.method, summary: clip(data?.summary), description: clip(data?.description, 3500), operationId: clip(data?.operationId),
            tags: Array.isArray(data?.tags) ? data.tags.filter(tag => typeof tag === 'string').slice(0, 30) : [],
            status: Object.keys(data?.responses ?? {}).filter(key => /^(?:[1-5][0-9X]{2}|default)$/i.test(key))
        } : { kind: type.category }),
        fields: fields.filter(Boolean),
        links
    };
    if (mode === 'graph' && type.record === 'component' && !['pathItems', 'parameters', 'responses', 'requestBodies'].includes(type.category)) {
        result.data = { type: data?.type, description: clip(data?.description), title: clip(data?.title) };
    }
    const nested = [];
    function addOperations(group, item, base, section, label) {
        for (const [method, operation] of Object.entries(item ?? {})) {
            if (!verbs.test(method) || !operation || typeof operation !== 'object') continue;
            const upper = method.toUpperCase();
            const subPath = [...base, method];
            links.push({ target: pointer(subPath), kind: label });
            nested.push([{ record: 'operation', name: `${upper} ${group}`, method: upper, group, section, hiddenOperation: true }, subPath, operation]);
        }
    }
    function addCallback(name, callback, base) {
        if (!callback || typeof callback !== 'object' || callback.$ref) return;
        links.push({ target: pointer(base), kind: 'callbacks' });
        nested.push([{ record: 'callback', name, category: 'callbacks' }, base, callback]);
    }
    if (depth < 8 && type.record === 'operation') {
        for (const [name, callback] of Object.entries(data?.callbacks ?? {})) addCallback(name, callback, [...path, 'callbacks', name]);
    } else if (depth < 8 && (type.record === 'callback' || type.category === 'callbacks')) {
        for (const [expression, item] of Object.entries(data ?? {})) addOperations(expression, item, [...path, expression], 'callbacks', 'operation');
    } else if (depth < 8 && type.category === 'pathItems') {
        addOperations(type.name, data, path, 'pathItems', 'operation');
    }
    emit(result);
    for (const [child, childPath, value] of nested) emitRecord(emit, mode, child, childPath, value, position, false, depth + 1);
}

function jsonApi(mode, emit) {
    let capture;
    const frames = [];
    return jsonStructure((stack, kind, value, offset) => {
        const depth = stack.length;
        if (!capture) {
            if (kind === 'end' || depth > 3) return;
            const path = stack.map(frame => frame.key);
            const type = identify(path, kind);
            if (!type) return;
            const position = { location: '@' + (offset + 1) };
            if (kind === 'value') emitRecord(emit, mode, type, path, value, position);
            else {
                const data = kind === 'array' ? [] : Object.create(null);
                capture = { depth, type, path, position, data, size: 0 };
                frames[0] = data;
            }
            return;
        }
        const level = depth - capture.depth;
        if (kind === 'end') {
            if (level === 0) {
                emitRecord(emit, mode, capture.type, capture.path, capture.data, capture.position, capture.size > captureLimit);
                capture = null;
                frames.length = 0;
            } else if (frames.length > level) frames.length = level;
            return;
        }
        const key = stack.at(-1)?.key;
        const parent = frames[level - 1];
        if (!parent || level > 75 || capture.size > captureLimit) return;
        const next = kind === 'value' ? (typeof value === 'string' ? clip(value, 12000) : value) : kind === 'array' ? [] : Object.create(null);
        capture.size += String(key).length + (typeof next === 'string' ? next.length : 12);
        parent[key] = next;
        if (kind !== 'value') frames[level] = next;
    });
}

function yamlApi(mode, emit) {
    const stack = [];
    let capture;
    let rootIndent;
    function parse(part) {
        const node = yamlRoot(part.lines.join('\n'));
        const text = part.lines.join('\n');
        const value = part.rootFlow ? node : yamlMap(node, text)[0]?.[1];
        function visit(path, node) {
            const kind = node?.name.endsWith('Mapping') ? 'object' : node?.name.endsWith('Sequence') ? 'array' : 'value';
            const type = identify(path, kind);
            const position = { line: part.line, location: String(part.line) };
            if (type) emitRecord(emit, mode, type, path, yamlValue(node, text), position, part.overflow);
            else if (path.length < 3) for (const [key, child] of yamlMap(node, text)) visit([...path, key], child);
        }
        visit(part.path, value);
    }
    function flush() { if (capture) parse(capture); capture = null; }
    function append(text, column) {
        if (capture.length < captureLimit) {
            const line = text.slice(column ? 0 : capture.indent);
            if (column) capture.lines[capture.lines.length - 1] += line;
            else capture.lines.push(line);
            capture.length += line.length + 1;
        } else capture.overflow = true;
        if (capture.flow) {
            for (const match of text.matchAll(/"(?:\\.|[^"\\])*"|'(?:''|[^'])*'|(?:^|\s)#.*$|[{}\[\]]/g)) {
                if (match[0] === '{' || match[0] === '[') capture.balance++;
                if (match[0] === '}' || match[0] === ']') capture.balance--;
            }
        }
    }
    return lineReader(({text, line, column}) => {
        const trimmed = text.trim();
        const indent = trimmed ? text.search(/\S/) : Infinity;
        if (capture && (capture.rootFlow || capture.balance > 0 || column || indent > capture.indent ||
            (indent === capture.indent && /^-\s/.test(trimmed)))) {
            append(text, column);
            return;
        }
        flush();
        if (column || !trimmed || /^(?:#|%|---(?:\s|$)|\.\.\.)/.test(trimmed)) return;
        rootIndent ??= indent;
        while (stack.length && stack.at(-1).indent >= indent) stack.pop();
        const pair = trimmed.match(pairPattern);
        const rootFlow = indent === rootIndent && trimmed.startsWith('{') && !stack.length;
        if (!pair && !rootFlow) return;
        const path = rootFlow ? [] : [...stack.map(item => item.key), String(scalar(pair[1].trim()))];
        const value = pair?.[2]?.trimStart() ?? '';
        const flow = rootFlow || /^[{\[]/.test(value);
        const kind = !value || /^\{/.test(value) ? 'object' : /^\[/.test(value) ? 'array' : 'value';
        const type = identify(path, kind);
        if (type || (flow && path.length < 3 && (!path.length || sections.has(path[0]) || swaggerComponents.has(path[0])))) {
            capture = { path, line, indent, rootFlow, flow, balance: 0, lines: [], length: 0 };
            append(text, 0);
        } else if (pair) stack.push({ key: path.at(-1), indent });
    }, flush);
}

export function openApiReader(format, mode, emit) {
    return format.json ? jsonApi(mode, emit) : yamlApi(mode, emit);
}
