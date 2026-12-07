import { posix } from 'node:path';
import { DOMParser, XMLSerializer } from '@xmldom/xmldom';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { utils } from 'xlsx';

const XML_NS = 'http://www.w3.org/XML/1998/namespace';
const children = element => Array.from(element.childNodes).filter(node => node.nodeType === 1);
const child = (element, name) => children(element).find(node => node.localName === name);
const elements = (element, name) => Array.from(element.getElementsByTagNameNS('*', name));
const relationshipPart = file => posix.join(posix.dirname(file), '_rels', `${posix.basename(file)}.rels`);
const xmlPart = (parts, path) => new DOMParser().parseFromString(strFromU8(parts[path]), 'application/xml');

function partPath(owner, target) {
    const clean = decodeURIComponent(target).replaceAll('\\', '/');
    return clean.startsWith('/') ? clean.slice(1) : posix.normalize(posix.join(posix.dirname(owner), clean));
}

function element(parent, name, value) {
    const qualified = parent.prefix ? `${parent.prefix}:${name}` : name;
    const node = parent.ownerDocument.createElementNS(parent.namespaceURI, qualified);
    if (value !== undefined) node.textContent = String(value);
    return node;
}

function escapeCellText(value) {
    return value.replace(/_x[\da-f]{4}_|[\x00-\x08\x0b\x0c\x0e-\x1f\r]/gi, match => match.length === 1
        ? `_x${match.charCodeAt(0).toString(16).padStart(4, '0')}_` : `_x005f_${match.slice(1)}`);
}

function setFormulaCache(cell, value) {
    const previous = child(cell, 'v');
    previous?.parentNode.removeChild(previous);
    cell.removeAttribute('t');
    if (value.v === undefined) return;
    if (value.t !== 'n') cell.setAttribute('t', value.t === 's' ? 'str' : value.t);
    const cached = value.t === 'e' ? value.w : value.t === 's' ? escapeCellText(value.v) :
        value.t === 'b' ? Number(value.v) : value.v;
    cell.insertBefore(element(cell, 'v', cached), child(cell, 'extLst') || null);
}

function setValue(cell, value) {
    for (const before of children(cell)) {
        if (['v', 'f', 'is'].includes(before.localName)) cell.removeChild(before);
    }
    cell.removeAttribute('t');
    if (!value) return;
    const ext = child(cell, 'extLst') || null;
    if (value.f) {
        cell.insertBefore(element(cell, 'f', value.f), ext);
        setFormulaCache(cell, value);
    } else if (value.t === 's') {
        cell.setAttribute('t', 'inlineStr');
        const inline = element(cell, 'is');
        const text = element(inline, 't', escapeCellText(value.v));
        text.setAttributeNS(XML_NS, 'xml:space', 'preserve');
        inline.appendChild(text);
        cell.insertBefore(inline, ext);
    } else {
        if (value.t === 'b') cell.setAttribute('t', 'b');
        cell.insertBefore(element(cell, 'v', value.t === 'b' ? Number(value.v) : value.v), ext);
    }
}

function patchSheet(document, changes) {
    const root = document.documentElement;
    const data = child(root, 'sheetData');
    if (!data) throw new Error('Unsupported worksheet XML');
    const rows = new Map(children(data).filter(node => node.localName === 'row').map(row => [Number(row.getAttribute('r')), row]));
    const rowsByIndex = new Map();
    const dimension = child(root, 'dimension');
    const bounds = dimension?.getAttribute('ref') ? utils.decode_range(dimension.getAttribute('ref')) : null;
    let formulaChanged = false;
    for (const change of changes) {
        const rowNumber = change.row + 1;
        let row = rows.get(rowNumber);
        if (!row && !change.cell) continue;
        if (!row) {
            row = element(data, 'row');
            row.setAttribute('r', String(rowNumber));
            const after = children(data).find(candidate => Number(candidate.getAttribute('r')) > rowNumber);
            data.insertBefore(row, after || null);
            rows.set(rowNumber, row);
        }
        let cells = rowsByIndex.get(rowNumber);
        if (!cells) {
            cells = new Map(children(row).filter(node => node.localName === 'c').map(cell => [cell.getAttribute('r'), cell]));
            rowsByIndex.set(rowNumber, cells);
        }
        const address = utils.encode_cell({ r: change.row, c: change.column });
        let target = cells.get(address);
        if (change.cacheOnly) {
            if (target && child(target, 'f')) setFormulaCache(target, change.cell);
            continue;
        }
        if (!target && !change.cell) continue;
        if (change.cell?.f || (target && child(target, 'f'))) formulaChanged = true;
        if (!target) {
            target = element(row, 'c');
            target.setAttribute('r', address);
            const after = children(row).find(candidate => candidate.localName !== 'c'
                || utils.decode_cell(candidate.getAttribute('r')).c > change.column);
            row.insertBefore(target, after || null);
            cells.set(address, target);
        }
        setValue(target, change.cell);
        if (!change.cell && target.attributes.length === 1 && !target.firstChild) row.removeChild(target);
        if (change.cell && bounds) {
            bounds.s.r = Math.min(bounds.s.r, change.row);
            bounds.s.c = Math.min(bounds.s.c, change.column);
            bounds.e.r = Math.max(bounds.e.r, change.row);
            bounds.e.c = Math.max(bounds.e.c, change.column);
        }
        row.removeAttribute('spans');
    }
    if (bounds) dimension.setAttribute('ref', utils.encode_range(bounds));
    return formulaChanged;
}

export function patchXlsx(bytes, bySheet) {
    const parts = unzipSync(bytes);
    const rootRels = xmlPart(parts, '_rels/.rels');
    const office = elements(rootRels, 'Relationship').find(node => node.getAttribute('Type').endsWith('/officeDocument'));
    const workbookFile = partPath('', office.getAttribute('Target'));
    const relFile = relationshipPart(workbookFile);
    const workbook = xmlPart(parts, workbookFile);
    const rels = xmlPart(parts, relFile);
    const targets = new Map(elements(rels, 'Relationship').map(node => [node.getAttribute('Id'), node]));
    const sheets = new Map(elements(workbook, 'sheet').map(node => [node.getAttribute('name'), node]));
    const serialize = (file, doc) => { parts[file] = strToU8(new XMLSerializer().serializeToString(doc)); };
    let formulaChanged = false;
    for (const [name, changes] of bySheet) {
        const sheet = sheets.get(name);
        const relationId = Array.from(sheet.attributes).find(attr => attr.localName === 'id')?.value;
        const target = targets.get(relationId);
        if (!target?.getAttribute('Type').endsWith('/worksheet')) throw new Error(`Unsupported worksheet: ${name}`);
        const file = partPath(workbookFile, target.getAttribute('Target'));
        const doc = xmlPart(parts, file);
        formulaChanged = patchSheet(doc, changes) || formulaChanged;
        serialize(file, doc);
    }
    const metadata = workbook.documentElement;
    let calc = child(metadata, 'calcPr');
    if (!calc) {
        calc = element(metadata, 'calcPr');
        const following = children(metadata).find(node => ['oleSize', 'customWorkbookViews', 'pivotCaches', 'smartTagPr',
            'smartTagTypes', 'webPublishing', 'fileRecoveryPr', 'webPublishObjects', 'extLst'].includes(node.localName));
        metadata.insertBefore(calc, following || null);
    }
    calc.setAttribute('fullCalcOnLoad', '1');
    if (formulaChanged) {
        const chain = [...targets.values()].find(node => node.getAttribute('Type').endsWith('/calcChain'));
        if (chain) {
            const chainFile = partPath(workbookFile, chain.getAttribute('Target'));
            delete parts[chainFile];
            chain.parentNode.removeChild(chain);
            const contentTypes = xmlPart(parts, '[Content_Types].xml');
            const override = elements(contentTypes, 'Override').find(node => node.getAttribute('PartName') === `/${chainFile}`);
            if (override) override.parentNode.removeChild(override);
            serialize('[Content_Types].xml', contentTypes);
            serialize(relFile, rels);
        }
    }
    serialize(workbookFile, workbook);
    return zipSync(parts);
}
