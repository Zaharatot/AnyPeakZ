import * as codepages from 'xlsx/dist/cpexcel';
import { read, set_cptable, utils, write } from 'xlsx';
import { detectDelimiter, parseDelimited, writeDelimited } from './delimited.js';
import { patchXlsx } from './xlsx-patch.js';
import { searchPattern } from './search-text.js';
import { FormulaCalculator, canonicalFormula, expandRowFormula, formulaErrors } from './workbook-formulas.js';
import { columnQuery, orderRows } from './column-query.js';

set_cptable(codepages);

const textTypes = new Map([['csv', null], ['dsv', null], ['tsv', '\t'], ['tab', '\t'], ['psv', '|'], ['ssv', ';']]);
const zipTypes = new Set(['xlsx', 'xlsm']);
const otherTypes = { xls: 'biff8', xlsb: 'xlsb', ods: 'ods', fods: 'fods' };
const legacyTypes = new Set(['xls', 'xlsb']);

function readText(bytes, preferredEncoding) {
    const data = Buffer.from(bytes);
    if (data[0] === 0xef && data[1] === 0xbb && data[2] === 0xbf) return { text: data.subarray(3).toString(), encoding: 65001, bom: data.subarray(0, 3) };
    if (data[0] === 0xff && data[1] === 0xfe) return { text: data.subarray(2).toString('utf16le'), encoding: 1200, bom: data.subarray(0, 2) };
    if (data[0] === 0xfe && data[1] === 0xff) return { text: Buffer.from(data.subarray(2)).swap16().toString('utf16le'), encoding: 1201, bom: data.subarray(0, 2) };
    try { return { text: new TextDecoder('utf-8', { fatal: true }).decode(data), encoding: 65001, bom: Buffer.alloc(0) }; }
    catch { return { text: codepages.utils.decode(preferredEncoding, data), encoding: preferredEncoding, bom: Buffer.alloc(0) }; }
}

function encodeText(text, encoding, bom) {
    if (encoding === 65001) return Buffer.concat([bom, Buffer.from(text)]);
    if (encoding === 1200 || encoding === 1201) {
        const data = Buffer.from(text, 'utf16le');
        return Buffer.concat([bom, encoding === 1201 ? data.swap16() : data]);
    }
    const data = codepages.utils.encode(encoding, text);
    if (codepages.utils.decode(encoding, data) !== text) throw new Error(`The current text encoding (Windows-${encoding}) cannot represent all edited characters.`);
    return Buffer.concat([bom, Buffer.from(data)]);
}

function openDelimited(bytes, ext, encoding, decoded) {
    const file = decoded ?? readText(bytes, encoding);
    const match = /^sep=(.)[\t ]*(\r\n|\n|\r)/i.exec(file.text);
    const source = file.text.slice(match?.[0].length || 0);
    const delimiter = match?.[1] ?? textTypes.get(ext) ?? detectDelimiter(source);
    const { rows, ended } = parseDelimited(source, delimiter);
    let columns = 0;
    for (const row of rows) columns = Math.max(columns, row.length);
    return { source: file.text, encoding: file.encoding, bom: file.bom, directive: match?.[0] || '',
        delimiter, ended, rows, columns, eol: /\r\n|\n|\r/.exec(source)?.[0] || '\r\n' };
}

function inputCell(text, source) {
    if (!text) return undefined;
    if (text.startsWith('=') && text.length > 1) return { t: 'n', f: canonicalFormula(text.slice(1)), ...(source?.z ? { z: source.z } : {}) };
    if (text.startsWith("'")) return { t: 's', v: text.slice(1) };
    if (/^(true|false)$/i.test(text)) return { t: 'b', v: /^true$/i.test(text) };
    if (/^[+-]?(?:0|[1-9]\d*)(?:\.\d+)?(?:e[+-]?\d+)?$/i.test(text) && Number.isFinite(Number(text)) && text.replace(/\D/g, '').length <= 15) {
        return { t: 'n', v: Number(text), ...(source?.z ? { z: source.z } : {}) };
    }
    return { t: 's', v: text };
}

function originalText(cell) {
    if (!cell) return '';
    if (cell.f !== undefined) return `=${cell.f}`;
    if (cell.t === 'z') return '';
    if (cell.t === 'b') return cell.v ? 'TRUE' : 'FALSE';
    if (cell.t === 'e') return cell.w || '';
    return cell.v === undefined ? '' : String(cell.v);
}

function displayText(cell) {
    if (!cell) return '';
    if (cell.f && (cell.v === undefined || cell.pending || cell.t === 'z')) return `=${cell.f}`;
    if (cell.w !== undefined) return String(cell.w);
    return cell.z && cell.t === 'n' ? utils.format_cell(cell) : originalText({ ...cell, f: undefined });
}

const addressOf = (row, column) => utils.encode_cell({ r: row, c: column });
const coordinateKey = (row, column) => `${row},${column}`;
const invalidRowFormula = code => { throw Object.assign(new Error(code), { code }); };

export class WorkbookFile {
    changes = new Map();

    constructor(bytes, ext, name, language, decoded) {
        this.bytes = bytes;
        this.extension = ext;
        this.rowLimit = ext === 'xls' ? 65536 : 1048576;
        this.columnLimit = ext === 'xls' ? 256 : 16384;
        if (textTypes.has(ext)) {
            this.text = openDelimited(bytes, ext, language === 'ru' ? 1251 : 1252, decoded);
            this.textRewritten = Boolean(decoded);
            this.sheetNames = [name];
        } else {
            if (!zipTypes.has(ext) && !Object.hasOwn(otherTypes, ext)) throw new Error(`Unsupported spreadsheet extension: ${ext}`);
            this.workbook = read(bytes, { type: 'array', cellStyles: true, cellNF: true, sheetStubs: true,
                cellFormula: true, bookVBA: ext === 'xls' || ext === 'xlsb' });
            this.sheetNames = this.workbook.SheetNames;
            if (!this.sheetNames.length) throw new Error('Empty workbook');
        }
        this.names = new Map(this.sheetNames.map(name => [name.toLowerCase(), name]));
        this.calculator = new FormulaCalculator(this);
        this.populated = new Map();
    }

    contains(sheet, row, column) {
        return this.sheetNames.includes(sheet) && Number.isInteger(row) && row >= 0 && row < this.rowLimit
            && Number.isInteger(column) && column >= 0 && column < this.columnLimit;
    }

    baseCell(sheet, row, column) { return this.workbook?.Sheets[sheet]?.[addressOf(row, column)]; }
    resolveSheet(name) { return this.names.get(name.toLowerCase()); }
    changed(sheet, row, column) { return this.changes.get(sheet)?.has(`${row},${column}`) ?? false; }

    rawCell(sheet, row, column) {
        const change = this.changes.get(sheet)?.get(`${row},${column}`);
        if (this.text) return inputCell(change?.value ?? this.text.rows[row]?.[column] ?? '');
        const original = this.baseCell(sheet, row, column);
        return change ? inputCell(change.value, original) : original;
    }

    *rangeCoordinates({ target, firstRow, lastRow, firstCol, lastCol }) {
        if ((lastRow - firstRow + 1) * (lastCol - firstCol + 1) <= 4096) {
            for (let row = firstRow; row <= lastRow; row++) {
                for (let column = firstCol; column <= lastCol; column++) yield [row, column];
            }
            return;
        }
        // Large ranges, including whole columns, visit populated cells and pending edits only.
        let coordinates = this.populated.get(target);
        if (!coordinates) {
            const unique = new Map();
            const add = (row, column) => unique.set(`${row},${column}`, [row, column]);
            if (this.text) {
                for (let row = 0; row < this.text.rows.length; row++) {
                    for (const [column, value] of this.text.rows[row].entries()) if (value) add(row, column);
                }
            } else {
                for (const address of Object.keys(this.workbook.Sheets[target])) {
                    if (address.startsWith('!')) continue;
                    const { r, c } = utils.decode_cell(address);
                    add(r, c);
                }
            }
            for (const { row, column } of this.changes.get(target)?.values() ?? []) add(row, column);
            coordinates = [...unique.values()];
            this.populated.set(target, coordinates);
        }
        for (const [row, column] of coordinates) {
            if (row >= firstRow && row <= lastRow && column >= firstCol && column <= lastCol) yield [row, column];
        }
    }

    baseText(sheet, row, column) {
        return this.text ? this.text.rows[row]?.[column] ?? '' : originalText(this.baseCell(sheet, row, column));
    }

    value(sheet, row, column) {
        const change = this.changes.get(sheet)?.get(`${row},${column}`);
        if (change) return change.value;
        return this.baseText(sheet, row, column);
    }

    prepareEdits(sheet, inputs) {
        const explicit = new Map();
        for (const { row, column, value } of inputs) {
            if (!this.contains(sheet, row, column) || typeof value !== 'string') continue;
            const before = this.value(sheet, row, column);
            if (before !== value) explicit.set(coordinateKey(row, column), { row, column, before, value });
        }
        const planned = new Map(explicit);
        const widths = new Map();
        const describeRow = ({ sheet: sourceName, start, end }) => {
            const target = sourceName === undefined ? sheet : this.resolveSheet(sourceName);
            const row = start.row;
            const whole = start.column === undefined;
            const first = whole ? 0 : Math.min(start.column, end.column);
            const last = whole ? this.columnLimit - 1 : Math.max(start.column, end.column);
            if (!this.contains(target, row, first) || !this.contains(target, row, last)) invalidRowFormula('rowFormulaReference');
            if (!whole) return { first, whole, width: last - first + 1 };
            const key = JSON.stringify([target, row]);
            if (!widths.has(key)) {
                let width = 0;
                for (const [, column] of this.rangeCoordinates({ target, firstRow: row, lastRow: row, firstCol: first, lastCol: last })) {
                    const edit = target === sheet ? explicit.get(coordinateKey(row, column)) : undefined;
                    if (edit?.value ?? this.value(target, row, column)) width = Math.max(width, column + 1);
                }
                if (target === sheet) for (const edit of explicit.values()) {
                    if (edit.row === row && edit.value) width = Math.max(width, edit.column + 1);
                }
                widths.set(key, width);
            }
            return { first, whole, width: widths.get(key) };
        };
        for (const [key, { row, column, before, value }] of explicit) {
            if (!value.startsWith('=') || !value.includes(':')) continue;
            const result = expandRowFormula(value, describeRow, utils.encode_col, this.columnLimit - column);
            if (!result) continue;
            if (result.error) invalidRowFormula(result.error);
            const [anchor, ...rest] = result.formulas;
            if (anchor === before) planned.delete(key);
            else planned.set(key, { row, column, before, value: anchor });
            for (const [index, formula] of rest.entries()) {
                const nextColumn = column + index + 1;
                const nextKey = coordinateKey(row, nextColumn);
                if (explicit.has(nextKey) || planned.has(nextKey) || this.value(sheet, row, nextColumn) || this.baseCell(sheet, row, nextColumn)?.F) {
                    invalidRowFormula('rowFormulaOccupied');
                }
                planned.set(nextKey, { row, column: nextColumn, before: '', value: formula });
            }
        }
        return [...planned.values()];
    }

    set(sheet, row, column, value) {
        if (value === this.baseText(sheet, row, column)) {
            const cells = this.changes.get(sheet);
            cells?.delete(`${row},${column}`);
            if (cells?.size === 0) this.changes.delete(sheet);
        } else {
            if (!this.changes.has(sheet)) this.changes.set(sheet, new Map());
            this.changes.get(sheet).set(`${row},${column}`, { row, column, value });
        }
        this.calculator.reset();
        this.populated.delete(sheet);
    }

    sheets() {
        return this.sheetNames.map((name, index) => {
            const ref = this.workbook?.Sheets[name]?.['!ref'];
            const last = ref ? utils.decode_range(ref).e : { r: -1, c: -1 };
            let rows = this.text?.rows.length ?? last.r + 1;
            let columns = this.text?.columns ?? last.c + 1;
            for (const { row, column, value } of this.changes.get(name)?.values() ?? []) {
                if (!value) continue;
                rows = Math.max(rows, row + 1);
                columns = Math.max(columns, column + 1);
            }
            return { name, rows: Math.min(this.rowLimit, rows), columns: Math.min(this.columnLimit, columns), hidden: this.workbook?.Workbook?.Sheets?.[index]?.Hidden || 0 };
        });
    }

    cellData(sheet, row, column, original) {
        const value = this.value(sheet, row, column);
        const changed = this.changed(sheet, row, column);
        const cell = original === undefined || changed || this.text ? this.rawCell(sheet, row, column) : original;
        if (!cell?.f) return { value, display: this.text ? value : displayText(cell),
            literalFormula: !this.text && cell?.t === 's' && String(cell.v).startsWith('=') };
        const outcome = this.calculator.result(sheet, row, column);
        if (outcome.unavailable) {
            const saved = !changed && cell.t !== 'z' && cell.v !== undefined;
            return { value, display: saved ? displayText(cell) : value, formula: saved ? 'cached' : 'unavailable' };
        }
        if (outcome.error) return { value, display: outcome.error, formula: 'error' };
        const result = resultCell(cell, outcome);
        return { value, display: displayText(result), formula: 'calculated' };
    }

    range(sheet, firstRow, firstColumn, rows, columns) {
        const result = [];
        for (let row = firstRow; row < firstRow + rows; row += 1) {
            for (let column = firstColumn; column < firstColumn + columns; column += 1) {
                const cell = this.cellData(sheet, row, column);
                if (cell.value || cell.display) result.push({ row, column, ...cell });
            }
        }
        return result;
    }

    rowOrder(sheet, selection) {
        const { rows, columns } = this.sheets().find(item => item.name === sheet);
        const fields = [...Object.keys(selection?.filters ?? {}), selection?.sort?.field].filter(field =>
            typeof field === 'string' && /^\d+$/.test(field) && Number(field) < this.columnLimit);
        const query = columnQuery(selection, fields);
        if (!query.sort && !Object.keys(query.filters).length) return { order: null, used: rows };
        const populated = new Set();
        if (rows && columns) for (const [row, column] of this.rangeCoordinates({
            target: sheet, firstRow: 0, lastRow: rows - 1, firstCol: 0, lastCol: columns - 1
        })) if (this.value(sheet, row, column)) populated.add(row);
        const candidates = [...populated].sort((a, b) => a - b);
        const order = orderRows(candidates, query, (row, field) => {
            const column = Number(field);
            const cell = this.rawCell(sheet, row, column);
            if (cell?.f) return this.calculator.result(sheet, row, column).value ?? this.cellData(sheet, row, column).display;
            return cell?.v;
        });
        return { order, used: rows };
    }

    search(query, limit = 1000) {
        if (!query) return [];
        const pattern = searchPattern(query);
        const hits = [];
        const match = value => { pattern.lastIndex = 0; return pattern.test(value); };
        for (const { name, hidden } of this.sheets()) {
            if (hidden) continue;
            const changes = this.changes.get(name);
            const visit = (row, column, cell) => {
                const { value, display: shown } = this.cellData(name, row, column, cell);
                const found = match(value) ? value : match(shown) ? shown : '';
                if (found) hits.push({ sheet: name, row, column, location: name + ' · ' + addressOf(row, column), label: found.slice(0, 130) });
            };
            const known = new Set();
            if (this.text) {
                for (const [row, cells] of this.text.rows.entries()) {
                    for (const [column, value] of cells.entries()) {
                        visit(row, column, value);
                        if (hits.length >= limit) return hits;
                    }
                }
            } else {
                for (const [address, cell] of Object.entries(this.workbook.Sheets[name])) {
                    if (address.startsWith('!')) continue;
                    const { r, c } = utils.decode_cell(address);
                    if (changes?.has(`${r},${c}`)) known.add(`${r},${c}`);
                    visit(r, c, cell);
                    if (hits.length >= limit) return hits;
                }
            }
            for (const [key, edit] of changes?.entries() ?? []) {
                if (known.has(key) || (this.text && edit.column < (this.text.rows[edit.row]?.length ?? 0))) continue;
                visit(edit.row, edit.column);
                if (hits.length >= limit) return hits;
            }
        }
        return hits;
    }

    serialize(extension = this.extension) {
        const converting = extension !== this.extension;
        if (!this.changes.size && !converting && !this.textRewritten) return this.bytes;
        if (this.text) return this.serializeText();
        const changes = new Map([...this.changes].map(([sheet, edits]) => [sheet, [...edits.values()].map(change => {
            const cell = this.rawCell(sheet, change.row, change.column);
            const outcome = cell?.f ? this.calculator.result(sheet, change.row, change.column) : null;
            return { ...change, cell: outcome ? resultCell(cell, outcome) : cell };
        })]));
        let hasFormula = [...changes.values()].some(edits => edits.some(change => change.cell?.f));
        for (const sheet of this.sheetNames) {
            for (const [address, base] of Object.entries(this.workbook.Sheets[sheet])) {
                if (!base?.f) continue;
                const { r: row, c: column } = utils.decode_cell(address);
                if (this.changed(sheet, row, column)) continue;
                hasFormula = true;
                if (base.F || base.D) continue;
                const outcome = this.calculator.result(sheet, row, column);
                if (outcome.unavailable || !outcome.affected) continue;
                const cell = resultCell(base, outcome);
                if (cell.t === base.t && cell.v === base.v) continue;
                if (!changes.has(sheet)) changes.set(sheet, []);
                changes.get(sheet).push({ row, column, cell, cacheOnly: true });
            }
        }
        if (legacyTypes.has(extension) && hasFormula) {
            const error = new Error('Legacy spreadsheet formulas');
            error.code = 'legacyFormulas';
            throw error;
        }
        if (!converting && zipTypes.has(extension)) return patchXlsx(this.bytes, changes);
        const workbook = { ...this.workbook, Sheets: { ...this.workbook.Sheets } };
        for (const [name, edits] of changes) {
            const source = workbook.Sheets[name];
            const sheet = workbook.Sheets[name] = { ...source };
            const bounds = sheet['!ref'] ? utils.decode_range(sheet['!ref']) : null;
            let range = bounds;
            for (const { row, column, cell } of edits) {
                const address = addressOf(row, column);
                if (!cell) { delete sheet[address]; continue; }
                const style = source[address];
                sheet[address] = { ...cell, ...(style?.s ? { s: style.s } : {}) };
                if (!range) range = { s: { r: row, c: column }, e: { r: row, c: column } };
                range.s.r = Math.min(row, range.s.r);
                range.s.c = Math.min(column, range.s.c);
                range.e.r = Math.max(row, range.e.r);
                range.e.c = Math.max(column, range.e.c);
            }
            if (range) sheet['!ref'] = utils.encode_range(range);
        }
        return write(workbook, { type: 'buffer', bookType: otherTypes[extension] ?? extension, cellStyles: true, bookVBA: true, compression: true });
    }

    sourceText() {
        const { rows, ended, delimiter, eol, directive } = this.text;
        if (!this.changes.size) return this.text.source;
        const result = rows.map(row => [...row]);
        for (const { row, column, value } of this.changes.get(this.sheetNames[0]).values()) {
            result[row] ??= [];
            result[row][column] = value;
        }
        return directive + writeDelimited(Array.from(result, row => row || []), delimiter, eol, ended);
    }

    withSource(source) {
        const { encoding, bom, eol } = this.text;
        const text = eol === '\n' ? source : source.replace(/\n/g, eol);
        return new WorkbookFile(this.bytes, this.extension, this.sheetNames[0], undefined, { text, encoding, bom });
    }

    serializeText() { return encodeText(this.sourceText(), this.text.encoding, this.text.bom); }
}

function resultCell(cell, outcome) {
    const { z, f } = cell;
    if (outcome.unavailable || outcome.error === '#CYCLE!') return { f, z, t: 'n' };
    if (outcome.error) return { f, z, t: 'e', v: formulaErrors.get(outcome.error) ?? formulaErrors.get('#VALUE!'), w: outcome.error };
    const v = outcome.value;
    return { f, z, t: typeof v === 'string' ? 's' : typeof v === 'boolean' ? 'b' : 'n', v };
}
