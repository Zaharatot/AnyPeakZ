import { getLocation, Kind, parse, print } from 'graphql/language';
import { lineReader } from './inspect-stream.js';

const startOfDefinition = /^\s*(?:extend\s+)?(type|input|interface|enum|union|scalar|directive|schema|query|mutation|subscription|fragment)\b\s*(@?[_\w]+)?/;

function namedType(type) {
    while (type?.type) type = type.type;
    return type?.name?.value;
}

function emitDefinition(definition, firstLine, mode, emit) {
    const position = node => firstLine + getLocation(node.loc.source, node.loc.start).line - 1;
    const line = position(definition);
    const kind = definition.operation ?? definition.kind.replace(/(Definition|Extension)$/, '').replace(/^Object/, '').replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase();
    const name = definition.name?.value ?? (definition.operation ? `${definition.operation} · ${line}` : kind);
    const row = { line, location: String(line), name, kind, fields: [], edges: [], raw: definition.description?.value.slice(0, 1000) ?? '' };
    for (const field of (definition.fields ?? definition.values ?? definition.operationTypes ?? []).slice(0, 100)) {
        row.fields.push(field.type ? `${field.name?.value ?? field.operation} · ${print(field.type)}` : field.name.value);
        const target = namedType(field.type);
        if (target) row.edges.push(target);
    }
    for (const type of (definition.interfaces ?? definition.types ?? [])) {
        if (row.edges.length < 100) row.edges.push(type.name.value);
    }
    if (definition.typeCondition) row.edges.push(definition.typeCondition.name.value);
    if (!definition.selectionSet) { emit(row); return; }
    const children = [];
    function selections(node, set, depth) {
        for (const selection of set.selections.slice(0, 100)) {
            if (selection.kind === Kind.FRAGMENT_SPREAD) {
                node.edges.push(selection.name.value);
                node.fields.push('… ' + selection.name.value);
                continue;
            }
            const label = selection.alias?.value ?? selection.name?.value ?? selection.typeCondition?.name.value ?? '…';
            node.fields.push(label);
            if (selection.selectionSet && depth < 8 && children.length < 120 && mode === 'graph') {
                const line = position(selection);
                const id = `${node.id ?? node.name}.${label}@${selection.loc.start}`;
                const child = { id, name: label, location: String(line), line, kind: 'selection', fields: [], edges: [] };
                node.edges.push(id);
                children.push(child);
                selections(child, selection.selectionSet, depth + 1);
            }
        }
    }
    selections(row, definition.selectionSet, 0);
    emit(row);
    for (const child of children) emit(child);
}

export function graphqlReader(mode, emit) {
    let active;
    let braceDepth = 0;
    let blockString = false;
    function flush(final) {
        if (!active) return;
        try {
            const definitions = parse(active.text, { maxTokens: 20000 }).definitions;
            for (const definition of definitions) emitDefinition(definition, active.line, mode, emit);
        } catch {
            if (!final) return;
            const kind = active.signature?.[1] ?? 'query';
            emit({ line: active.line, location: String(active.line), kind, name: active.signature?.[2] ?? kind,
                raw: active.text.slice(0, 1000), fields: [], edges: [] });
        }
        active = undefined;
        braceDepth = 0;
    }
    return lineReader(({text, line, column}) => {
        const signature = !column && !blockString && braceDepth === 0 && text.match(startOfDefinition);
        if (signature) flush(true);
        if (!active && !blockString && (signature || /^\s*\{/.test(text))) active = { text: '', signature, line };
        if (active && active.text.length < 192 * 1024) active.text += text + '\n';
        let closed = false;
        for (const token of text.matchAll(/\\"""|"""|"(?:\\.|[^"\\])*"|#|[{}]/g)) {
            if (token[0] === '"""') { blockString = !blockString; continue; }
            if (blockString) continue;
            if (token[0] === '#') break;
            if (token[0] === '{') braceDepth++;
            if (token[0] === '}') { braceDepth = Math.max(0, braceDepth - 1); closed = true; }
        }
        if (closed && !blockString && !braceDepth) flush(false);
    }, () => flush(true));
}
