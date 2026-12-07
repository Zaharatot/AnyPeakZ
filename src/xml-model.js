import { DOMParser, XMLSerializer } from '@xmldom/xmldom';
import { t } from './ui.js';

const xmlName = /^[\p{L}_][\p{L}\p{N}\p{M}_.:-]*$/u;
const allowedTypes = new Set([1, 3, 4, 8]);

function namespace(element, name) {
    const prefix = name.includes(':') ? name.split(':')[0] : null;
    return prefix === 'xmlns' || name === 'xmlns' ? 'http://www.w3.org/2000/xmlns/' : element.lookupNamespaceURI(prefix);
}

function children(element) { return Array.from(element.childNodes || []); }

function transformWhitespace(doc, element, level, pretty, preserve = false) {
    const mode = element.getAttribute('xml:space');
    const keep = mode === 'preserve' || (preserve && mode !== 'default');
    const nodes = children(element);
    const mixed = nodes.some(node => node.nodeType === 4 || (node.nodeType === 3 && node.data.trim()));
    const hasBlocks = nodes.some(node => node.nodeType === 1);
    if (!keep && !mixed && hasBlocks) {
        for (const node of nodes) {
            if (node.nodeType === 3 && !node.data.trim()) element.removeChild(node);
            else if (pretty) element.insertBefore(doc.createTextNode('\n' + '  '.repeat(level + 1)), node);
        }
        if (pretty) element.appendChild(doc.createTextNode('\n' + '  '.repeat(level)));
    }
    for (const node of nodes) if (node.nodeType === 1) transformWhitespace(doc, node, level + 1, pretty, keep);
}

export function xmlModel(source) {
    const initial = source.trim() ? source : '<root />';
    const parser = new DOMParser({ onError(level, message) { if (level !== 'warning') throw new Error(message); } });
    const doc = parser.parseFromString(initial, 'application/xml');
    if (!doc.documentElement) throw new Error(t.invalidDocument);
    const serializer = new XMLSerializer();
    const lines = [0];
    for (const match of initial.matchAll(/\n/g)) lines.push(match.index + 1);
    function at(node, fallback = 0) {
        return node.lineNumber ? Math.max(0, (lines[node.lineNumber - 1] ?? fallback) + (node.columnNumber || 1) - 1) : fallback;
    }
    function apply(action) {
        action();
        return serializer.serializeToString(doc);
    }
    function checkedName(name) {
        if (!xmlName.test(name)) throw new Error(t.invalidName);
        return name;
    }
    function visit(element, isRoot = false) {
        const from = at(element);
        const open = initial.indexOf('>', from);
        const node = { kind: 'element', key: element.tagName, from, to: open === -1 ? from : open + 1 };
        const body = children(element);
        const attrs = Array.from(element.attributes);
        node.children = attrs.map((attr, index) => {
            const start = initial.indexOf(attr.name, from + element.tagName.length + 1);
            const item = { kind: 'text', attribute: true, key: '@' + attr.name, value: attr.value, from: start < 0 ? from : start,
                to: start < 0 ? node.to : Math.min(node.to, start + attr.name.length + attr.value.length + 3) };
            item.set = value => apply(() => { attr.value = value; });
            item.rename = key => apply(() => {
                const name = checkedName(key.replace(/^@/, ''));
                if (element.hasAttribute(name) && name !== attr.name) throw new Error(t.duplicateKey);
                const value = attr.value;
                element.removeAttributeNode(attr);
                element.setAttributeNS(name.includes(':') || name === 'xmlns' ? namespace(element, name) : null, name, value);
            });
            item.remove = () => apply(() => element.removeAttributeNode(attr));
            item.index = index;
            return item;
        });
        for (const child of body) {
            if (!allowedTypes.has(child.nodeType) || (child.nodeType === 3 && !child.data.trim() && body.length > 1)) continue;
            if (child.nodeType === 1) { node.children.push(visit(child)); continue; }
            const label = child.nodeType === 4 ? '#cdata' : child.nodeType === 8 ? '#comment' : '#text';
            const start = at(child, node.to);
            node.children.push({ key: label, kind: 'text', value: child.data, from: start, to: start + child.data.length,
                set: value => apply(() => { child.data = value; }), remove: () => apply(() => element.removeChild(child)) });
        }
        node.add = ({ key, type }) => apply(() => {
            if (type === 'text') { element.appendChild(doc.createTextNode('text')); return; }
            const name = checkedName(key.replace(/^@/, ''));
            if (type === 'attribute') {
                if (element.hasAttribute(name)) throw new Error(t.duplicateKey);
                element.setAttributeNS(name.includes(':') || name === 'xmlns' ? namespace(element, name) : null, name, '');
            } else {
                element.appendChild(doc.createElementNS(namespace(element, name), name));
            }
        });
        node.rename = key => apply(() => {
            const name = checkedName(key);
            const replacement = doc.createElementNS(namespace(element, name), name);
            for (const attr of attrs) replacement.setAttributeNS(attr.namespaceURI, attr.name, attr.value);
            for (const child of body) replacement.appendChild(child);
            element.parentNode.replaceChild(replacement, element);
        });
        if (!isRoot) node.remove = () => apply(() => element.parentNode.removeChild(element));
        if (node.children.length) node.to = Math.max(node.to, ...node.children.map(child => child.to));
        return node;
    }
    return { root: visit(doc.documentElement, true), format(pretty) {
        transformWhitespace(doc, doc.documentElement, 0, pretty);
        return serializer.serializeToString(doc);
    } };
}
