import { parseTree, printParseErrorCode, format, createScanner, applyEdits } from 'jsonc-parser';
import JSON5 from 'json5';
import { javascriptLanguage } from '@codemirror/lang-javascript';
import { yamlLanguage } from '@codemirror/lang-yaml';
import { parseTOML } from 'toml-eslint-parser';
import { xmlModel } from './xml-model.js';
import { t } from './ui.js';

export function dataFormat(filename) {
    const name = filename.toLowerCase();
    if (name === 'cargo.lock' || name === 'uv.lock') return 'toml';
    if (/^(?:\.env(?:\..*)?|.*\.env)$/.test(name)) return 'env';
    if (/^(?:[jt]sconfig(?:\.[^.]+)?|settings|launch|tasks)\.json$/.test(name)) return 'jsonc';
    if (/\.(json5|jsonc|toml)$/.test(name)) return name.split('.').at(-1);
    if (/\.(json|geojson|webmanifest)$/.test(name)) return 'json';
    if (/\.(xml|xsd|xsl|xslt|svg|rss|atom)$/.test(name)) return 'xml';
    if (/\.ya?ml$/.test(name)) return 'yaml';
    return 'ini';
}

const splice = (source, from, to, change) => source.slice(0, from) + change + source.slice(to);
const children = node => { const result = []; for (let child = node?.firstChild; child; child = child.nextSibling) result.push(child); return result; };
const lineStart = (source, position) => source.lastIndexOf('\n', position - 1) + 1;
const lineEnd = (source, position) => { const end = source.indexOf('\n', position); return end === -1 ? source.length : end; };
const afterLine = (source, position) => Math.min(source.length, lineEnd(source, position) + 1);
const spanAt = (source, from, to) => source.slice(from, to);
const string = value => JSON.stringify(String(value));

function defaultValue(type) {
    return ({ object: '{}', array: '[]', boolean: 'false', number: '0', null: 'null', text: '""' })[type] ?? '""';
}

function kind(value) {
    if (/^(?:true|false)$/i.test(value)) return 'boolean';
    if (/^(?:null|~)$/i.test(value)) return 'null';
    if (/^[+-]?(?:\d|\.\d)|^(?:[+-]?Infinity|NaN)$/.test(value) && !/[\t ]/.test(value)) return 'number';
    return 'text';
}

function quoted(value, parser = JSON5.parse) {
    try { return String(parser(value)); }
    catch { return value.slice(1, -1); }
}

function setValue(source, from, to, type, value) {
    return splice(source, from, to, type === 'text' ? string(value) : value.trim());
}

function nextKey(name, list) {
    if (!name.trim()) throw new Error(t.requiredKey);
    if (list.some(node => node.key === name)) throw new Error(t.duplicateKey);
    return name;
}

function removeLine(source, from, to) {
    return splice(source, lineStart(source, from), afterLine(source, Math.max(from, to - 1)), '');
}

function appendLine(source, after, content) {
    const end = lineEnd(source, Math.max(0, after - 1));
    return splice(source, end, end, (end ? '\n' : '') + content);
}

function comma(source, from, to) {
    const matcher = /\/\*[\s\S]*?\*\/|\/\/[^\n]*|#[^\n]*|,/g;
    for (const match of source.slice(from, to).matchAll(matcher)) if (match[0] === ',') return match.index + from;
    return -1;
}

function removeFlow(source, bounds, entries, index) {
    const [from, to] = entries[index].entry;
    const following = comma(source, to, entries[index + 1]?.entry[0] ?? bounds[1] - 1);
    const before = index > 0 ? comma(source, entries[index - 1].entry[1], from) : -1;
    if (following >= 0) return splice(source, from, following + 1, source.slice(to, following));
    if (before >= 0) return splice(source, before, to, source.slice(before + 1, from));
    return splice(source, from, to, '');
}

function flow(source, node, entries, valueOf) {
    const bounds = [node.from, node.to];
    node.children = entries;
    for (const [index, item] of entries.entries()) item.remove = () => removeFlow(source, bounds, entries, index);
    node.add = ({ key, type }) => {
        const content = valueOf(node.kind === 'object' ? nextKey(key, entries) : '', type);
        const separator = entries.length ? ', ' : '';
        return splice(source, node.from + 1, node.from + 1, content + separator);
    };
    return node;
}

function formatJson5(source, pretty) {
    const tokens = [...source.matchAll(/\/\/[^\r\n]*|\/\*[\s\S]*?\*\/|"(?:\\[\s\S]|[^"\\])*"|'(?:\\[\s\S]|[^'\\])*'|[{}\[\]:,]|[^\s{}\[\]:,/'"]+/g)].map(match => match[0]);
    if (!pretty) return tokens.map(token => token.startsWith('//') ? token + '\n' : token).join('').trimEnd();
    let output = '';
    let depth = 0;
    const newline = () => { output = output.trimEnd() + '\n' + '  '.repeat(depth); };
    for (const [index, token] of tokens.entries()) {
        const next = tokens[index + 1];
        const before = tokens[index - 1];
        if (token === '{' || token === '[') {
            output += token;
            depth += 1;
            if (next !== '}' && next !== ']') newline();
        } else if (token === '}' || token === ']') {
            depth -= 1;
            if (before !== '{' && before !== '[') newline();
            output += token;
        } else if (token === ',') {
            output += ',';
            if (next !== '}' && next !== ']') newline();
        } else if (token === ':') {
            output += ': ';
        } else {
            output += token;
            if (token.startsWith('//') || token.startsWith('/*')) newline();
        }
    }
    return output.trimEnd() + '\n';
}

function jsonModel(source, formatId) {
    const options = { allowTrailingComma: formatId === 'jsonc', disallowComments: formatId === 'json', allowEmptyContent: false };
    const errors = [];
    const initial = source.trim() ? source : '{}';
    if (formatId === 'json5') JSON5.parse(initial);
    const tree = formatId === 'json5'
        ? children(javascriptLanguage.parser.parse('(' + initial + '\n)').topNode.firstChild?.firstChild).find(node => !/^(?:[()]|.*Comment)$/.test(node.name))
        : parseTree(initial, errors, options);
    if (errors.length) throw new Error(printParseErrorCode(errors[0].error) + ' · ' + (initial.slice(0, errors[0].offset).split('\n').length));
    if (!tree) throw new Error(t.invalidDocument);
    const json5 = formatId === 'json5';
    const range = token => json5 ? [token.from - 1, token.to - 1] : [token.offset, token.offset + token.length];
    const json5Type = token => ({ ObjectExpression: 'object', ArrayExpression: 'array', String: 'string', BooleanLiteral: 'boolean', Null: 'null' })[token.name];
    function visit(token, key = t.documentRoot) {
        const [from, to] = range(token);
        const raw = initial.slice(from, to);
        const type = json5 ? json5Type(token) || kind(raw) : token.type;
        const node = { from, to, key, kind: type === 'string' ? 'text' : type };
        if (type !== 'object' && type !== 'array') {
            node.value = type === 'string' ? quoted(raw) : raw;
            node.set = value => setValue(initial, from, to, node.kind, value);
            return node;
        }
        const rawChildren = json5 ? children(token).filter(child => !/^(?:[{}\[\],]|.*Comment)$/.test(child.name)) : token.children || [];
        return flow(initial, node, rawChildren.map((child, index) => {
            let item;
            if (type === 'object') {
                const [name, value] = json5 ? [child.firstChild, child.lastChild] : child.children;
                const [keyFrom, keyTo] = range(name);
                const keyText = initial.slice(keyFrom, keyTo);
                const label = /^["']/.test(keyText) ? quoted(keyText) : keyText;
                item = visit(value, label);
                item.entry = range(child);
                item.rename = key => splice(initial, keyFrom, keyTo, string(nextKey(key, node.children.filter(candidate => candidate !== item))));
            } else {
                item = visit(child, String(index));
                item.entry = range(child);
            }
            return item;
        }), (name, childType) => (type === 'object' ? string(name) + ': ' : '') + defaultValue(childType));
    }

    return { root: visit(tree), format(pretty) {
        if (json5) return formatJson5(initial, pretty);
        if (pretty) return applyEdits(initial, format(initial, undefined, { tabSize: 2, insertSpaces: true, eol: '\n' }));
        const scanner = createScanner(initial);
        let output = '';
        for (let token = scanner.scan(); token !== 17; token = scanner.scan()) {
            if (token === 14 || token === 15) continue;
            output += initial.slice(scanner.getTokenOffset(), scanner.getTokenOffset() + scanner.getTokenLength()) + (token === 12 ? '\n' : '');
        }
        return output;
    } };
}

function yamlModel(source) {
    const text = source.trim() ? source : '{}';
    const tree = yamlLanguage.parser.parse(text);
    let invalid = false;
    tree.iterate({ enter(node) { if (node.type.isError) invalid = true; } });
    if (invalid) throw new Error(t.invalidDocument);
    function visit(token, key = t.documentRoot) {
        if (!token) return { key, kind: 'null', value: 'null', from: 0, to: 0 };
        const { from, to, name } = token;
        const mapping = name === 'BlockMapping' || name === 'FlowMapping';
        const sequence = name === 'BlockSequence' || name === 'FlowSequence';
        const node = { key, from, to, kind: mapping ? 'object' : sequence ? 'array' : 'text' };
        if (!mapping && !sequence) {
            const raw = text.slice(from, to);
            node.kind = name === 'Literal' ? kind(raw) : 'text';
            node.value = name === 'QuotedLiteral' ? (raw.startsWith("'") ? raw.slice(1, -1).replaceAll("''", "'") : quoted(raw)) : raw;
            node.set = value => setValue(text, from, to, node.kind, value);
            return node;
        }
        const intrinsic = children(token).filter(child => child.name === (mapping ? 'Pair' : 'Item'));
        const parts = intrinsic.map((member, index) => {
            if (mapping) {
                const keyNode = member.getChild('Key');
                const keySource = text.slice(keyNode.from, keyNode.to);
                const label = /^['"]/.test(keySource) ? quoted(keySource) : keySource;
                const value = children(member).find(child => !['Key', ':', 'Comment', 'Anchor', 'Tag'].includes(child.name));
                const item = visit(value, label);
                if (!value) {
                    item.from = item.to = member.to;
                    item.set = valueText => splice(text, member.to, member.to, ' ' + string(valueText));
                }
                item.entry = [member.from, member.to];
                item.rename = name => splice(text, keyNode.from, keyNode.to, string(nextKey(name, node.children.filter(other => other !== item))));
                return item;
            }
            const value = children(member).find(child => !['Comment', 'Anchor', 'Tag'].includes(child.name));
            const item = visit(value, String(index));
            item.entry = [name === 'BlockSequence' ? member.prevSibling?.from ?? member.from : member.from, member.to];
            return item;
        });
        const newEntry = (key, type) => (mapping ? string(key) + ': ' : '') + defaultValue(type);
        if (name.startsWith('Flow')) return flow(text, node, parts, newEntry);
        node.children = parts;
        const sample = parts[0]?.entry[0] ?? from;
        const indent = ' '.repeat(sample - lineStart(text, sample));
        for (const part of parts) part.remove = () => {
            if (parts.length === 1) return splice(text, sample, to, mapping ? '{}' : '[]');
            return removeLine(text, ...part.entry);
        };
        node.add = ({ key, type }) => appendLine(text, to, indent + (sequence ? '- ' : '') + newEntry(mapping ? nextKey(key, parts) : '', type));
        return node;
    }
    const docs = children(tree.topNode).filter(node => node.name === 'Document').map((doc, index) => visit(
        children(doc).find(child => !['Directive', 'DirectiveEnd', 'DocumentEnd', 'Comment'].includes(child.name)),
        t.documentRoot + (index ? ' ' + (index + 1) : '')));
    return { root: docs.length === 1 ? docs[0] : { key: t.documentRoot, kind: 'object', from: 0, to: source.length, children: docs } };
}

function tomlModel(source) {
    const tokens = parseTOML(source).body[0]?.body || [];
    const labelOf = key => key.keys.map(part => part.name ?? part.value).join('.');
    const tomlValue = type => type === 'null' ? '""' : defaultValue(type);
    const entryValue = (name, type) => string(name) + ' = ' + tomlValue(type);
    function visit(token, key) {
        const [from, to] = token.range;
        const node = { key, from, to };
        if (token.type === 'TOMLArray') {
            node.kind = 'array';
            return flow(source, node, token.elements.map((child, index) => ({ ...visit(child, String(index)), entry: child.range })), (_key, type) => tomlValue(type));
        }
        if (token.type === 'TOMLInlineTable') {
            node.kind = 'object';
            return flow(source, node, token.body.map(entry => pair(entry, node)), entryValue);
        }
        node.kind = token.kind === 'string' ? 'text' : token.kind === 'boolean' ? 'boolean' : token.kind === 'integer' || token.kind === 'float' ? 'number' : 'literal';
        node.value = token.kind === 'string' ? token.value : source.slice(from, to);
        node.set = value => setValue(source, from, to, node.kind, value);
        return node;
    }
    function pair(token, parent) {
        const node = visit(token.value, labelOf(token.key));
        node.entry = token.range;
        node.rename = name => splice(source, ...token.key.range, string(nextKey(name, parent.children.filter(other => other !== node))));
        node.remove = () => removeLine(source, ...token.range);
        return node;
    }
    const root = { key: t.documentRoot, from: 0, to: source.length, kind: 'object', children: [] };
    const tables = new Map();
    for (const token of tokens) {
        if (token.type !== 'TOMLTable') { root.children.push(pair(token, root)); continue; }
        const path = token.key.keys.map(part => part.name ?? part.value);
        const name = path.join('.');
        const parent = path.length > 1 ? tables.get(path.slice(0, -1).join('.')) || root : root;
        const node = { key: parent === root ? name : path.at(-1), from: token.range[0], to: token.range[1], kind: 'object' };
        node.children = token.body.map(entry => pair(entry, node));
        node.add = ({ key, type }) => appendLine(source, node.to, entryValue(nextKey(key, node.children), type));
        node.remove = () => removeLine(source, ...token.range);
        tables.set(name, node);
        parent.children.push(node);
    }
    root.add = ({ key, type }) => {
        const firstTable = tokens.find(token => token.type === 'TOMLTable');
        const entry = entryValue(nextKey(key, root.children), type);
        return firstTable ? splice(source, lineStart(source, firstTable.range[0]), lineStart(source, firstTable.range[0]), entry + '\n')
            : appendLine(source, source.length, entry);
    };
    return { root };
}

function envModel(source) {
    const root = { key: t.documentRoot, kind: 'object', from: 0, to: source.length, children: [] };
    const matcher = /^(?:[ \t]*export[ \t]+|[ \t]*)([\w.-]+)[ \t]*=[ \t]*("(?:\\[\s\S]|[^"\\])*"|'[^']*'|`[^`]*`|[^\r\n#]*)/gm;
    const name = value => {
        if (!/^[\w.-]+$/.test(value)) throw new Error(t.requiredKey);
        return value;
    };
    for (const match of source.matchAll(matcher)) {
        const raw = match[2].trimEnd();
        const from = match.index + match[0].length - match[2].length;
        const to = from + raw.length;
        const keyFrom = match.index + match[0].indexOf(match[1], /^\s*export\s+/.exec(match[0])?.[0].length || 0);
        const quotedValue = /^["'`]/.test(raw);
        const node = { key: match[1], kind: 'text', from: keyFrom, to,
            value: quotedValue ? (raw.startsWith('"') ? quoted(raw) : raw.slice(1, -1)) : raw };
        // Keep plain values plain so variable expansion in consuming applications behaves the same.
        const writeValue = value => /^[^\s#"'\x60]*$/.test(value) && !quotedValue ? value : string(value);
        node.set = value => splice(source, from, to, writeValue(value));
        node.rename = key => splice(source, keyFrom, keyFrom + node.key.length, name(nextKey(key, root.children.filter(other => other !== node))));
        node.remove = () => removeLine(source, node.from, to);
        root.children.push(node);
    }
    root.add = ({ key }) => appendLine(source, source.length, name(nextKey(key, root.children)) + '=');
    return { root };
}

export function structuredModel(source, id) {
    if (id === 'xml') return xmlModel(source);
    if (id === 'yaml') return yamlModel(source);
    if (id === 'toml') return tomlModel(source);
    if (id === 'env') return envModel(source);
    return jsonModel(source, id);
}
