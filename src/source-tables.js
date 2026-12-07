import { StateField, Transaction } from '@codemirror/state';
import { Decoration, EditorView, GutterMarker, WidgetType, lineNumberWidgetMarker } from '@codemirror/view';
import { highlightTree } from '@lezer/highlight';
import { escapePipes, markdownTable } from './markdown.js';
import { tableEdges } from './table-controls.js';
import { lineButton, t } from './ui.js';
import { colorPicker, hexColors } from './colors.js';
import { sortTableRows } from './column-controls.js';

function cellRanges(value, offset) {
    const separators = [...value.matchAll(/(\\*)\|/g)]
        .filter(match => match[1].length % 2 === 0).map(match => match.index + match[1].length);
    const startsWithPipe = separators[0] === value.search(/\S/);
    const right = value.trimEnd().length;
    const endsWithPipe = separators.at(-1) === right - 1;
    const boundaries = [startsWithPipe ? separators.shift() : -1, ...separators];
    if (!endsWithPipe || boundaries.length < 2) boundaries.push(right);
    return boundaries.slice(1).map((end, index) => {
        const start = boundaries[index] + 1;
        const raw = value.slice(start, end);
        const left = raw.length - raw.trimStart().length;
        const content = raw.trim();
        return { from: start + left + offset, to: start + left + content.length + offset, value: content.replace(/\\\|/g, '|') };
    });
}

function readTable(node, doc) {
    const columns = [];
    const rows = [];
    const rowLines = [];
    const start = doc.lineAt(node.from);
    let continuedPrefix = '';
    for (let child = node.firstChild; child; child = child.nextSibling) {
        if (!['TableHeader', 'TableRow', 'TableDelimiter'].includes(child.name)) continue;
        const line = doc.lineAt(child.from);
        const cells = cellRanges(doc.sliceString(child.from, child.to), child.from);
        if (child.name === 'TableDelimiter') {
            continuedPrefix = doc.sliceString(line.from, child.from);
            columns.push(...cells.map(({ value }) => {
                if (value.startsWith(':')) return value.endsWith(':') ? 'center' : 'left';
                return value.endsWith(':') ? 'right' : null;
            }));
        } else {
            rows.push(cells);
            rowLines.push(line.number);
        }
    }
    const count = Math.max(columns.length, ...rows.map(row => row.length));
    if (!count || !rows.length) return null;
    while (columns.length < count) columns.push(null);
    return {
        from: start.from, to: doc.lineAt(node.to).to, rows, rowLines, columns, continuedPrefix,
        firstPrefix: doc.sliceString(start.from, node.from)
    };
}

function gridText(spec, rows, columns) {
    return markdownTable(rows, columns).split('\n').map((line, index) =>
        `${index ? spec.continuedPrefix : spec.firstPrefix}${line}`
    ).join('\n');
}

function setMirror(mirror, value, parser, highlighter, change) {
    mirror.replaceChildren();
    const text = value || ' ';
    const swatches = [...hexColors(value)];
    let offset = 0;
    function append(from, to, classes) {
        const element = classes ? document.createElement('span') : mirror;
        let start = from;
        for (const match of swatches) {
            if (match.index < from || match.index >= to) continue;
            element.append(text.slice(start, match.index), colorPicker(match[0], replacement => change(match, replacement), t.chooseColor));
            start = match.index;
        }
        element.append(text.slice(start, to));
        if (classes) { element.className = classes; mirror.append(element); }
    }
    highlightTree(parser.parse(text.length ? `x ${text}` : text), highlighter, (from, to, classes) => {
        const start = Math.max(0, from - 2);
        const end = Math.max(0, to - 2);
        if (start > offset) append(offset, start);
        if (end > start) append(start, end, classes);
        offset = end;
    });
    if (offset < text.length) append(offset, text.length);
}

class MarkdownTableWidget extends WidgetType {
    constructor(spec, parser, highlighter, lines) {
        super();
        this.spec = spec;
        this.parser = parser;
        this.highlighter = highlighter;
        this.lines = lines;
    }

    get estimatedHeight() { return this.spec.rows.length * 38 + 54; }

    toDOM(view) {
        const holder = document.createElement('div');
        holder.className = 'table-card source-table';
        holder.contentEditable = 'false';
        const table = document.createElement('table');
        table.setAttribute('aria-label', t.tableLabel);
        const header = table.createTHead().insertRow();
        const body = table.createTBody();
        const model = { spec: this.spec, inputs: [] };
        holder.tableModel = model;
        const commit = (insert, focusRow, focusColumn, focusCell = false) => {
            const { from, to } = model.spec;
            view.dispatch({ changes: { from, to, insert }, annotations: Transaction.userEvent.of('input.table') });
            if (focusCell) requestAnimationFrame(() => {
                view.dom.querySelector(`.source-table[data-start="${from}"]`)?.tableModel.inputs[focusRow]?.[focusColumn]?.input.focus();
            });
        };
        const rowsAsText = () => model.spec.rows.map(row => model.spec.columns.map((_, column) => row[column]?.value || ''));
        const changeShape = (axis, index) => {
            const rows = rowsAsText();
            const columns = [...model.spec.columns];
            if (axis === 'row') rows.splice(index + 1, 0, columns.map(() => ''));
            else {
                columns.splice(index + 1, 0, null);
                rows.forEach(row => row.splice(index + 1, 0, ''));
            }
            commit(gridText(model.spec, rows, columns), axis === 'row' ? index + 1 : 0, axis === 'column' ? index + 1 : 0, true);
        };
        for (let row = 0; row < this.spec.rows.length; row += 1) {
            const tableRow = row ? body.insertRow() : header;
            model.inputs[row] = this.spec.columns.map((_, column) => {
                const cell = document.createElement(row ? 'td' : 'th');
                const input = document.createElement('input');
                input.className = 'source-cell';
                input.type = 'text';
                input.setAttribute('aria-label', `${row ? `${t.row} ${row}` : t.header}, ${t.column.toLowerCase()} ${column + 1}`);
                const mirror = document.createElement('span');
                mirror.className = 'cell-mirror';
                mirror.setAttribute('aria-hidden', 'true');
                cell.append(mirror, input);
                tableRow.append(cell);
                const writeCell = () => {
                    const value = input.value.trim();
                    const range = model.spec.rows[row]?.[column];
                    if (range?.value === value) return;
                    if (range) {
                        view.dispatch({ changes: { from: range.from, to: range.to, insert: escapePipes(value) }, annotations: Transaction.userEvent.of('input.table') });
                    } else {
                        const rows = rowsAsText();
                        rows[row][column] = value;
                        commit(gridText(model.spec, rows, model.spec.columns), row, column, true);
                    }
                };
                input.addEventListener('input', event => { if (!event.isComposing) writeCell(); });
                input.addEventListener('compositionend', writeCell);
                input.addEventListener('blur', () => { input.value = model.spec.rows[row]?.[column]?.value ?? ''; });
                input.addEventListener('keydown', event => {
                    if (event.key === 'Escape') {
                        view.dispatch({ selection: { anchor: model.spec.to }, scrollIntoView: true });
                        view.focus();
                    } else if (event.key === 'Tab' || event.key === 'Enter') {
                        const width = model.spec.columns.length;
                        const next = event.key === 'Enter' ? (row + (event.shiftKey ? -1 : 1)) * width + column
                            : row * width + column + (event.shiftKey ? -1 : 1);
                        const target = model.inputs[Math.floor(next / width)]?.[next % width]?.input;
                        if (!target) return;
                        target.focus();
                        target.select();
                    } else return;
                    event.preventDefault();
                });
                return { cell, input, mirror };
            });
        }
        const scroller = document.createElement('div');
        scroller.className = 'table-scroll';
        scroller.append(table);
        holder.append(scroller);
        model.edges = tableEdges(holder, table, index => changeShape('row', index), index => changeShape('column', index),
            () => model.spec.rowLines, this.lines, {
                valueAt: (row, column) => model.spec.rows[row]?.[column]?.value ?? '',
                sort(column, direction) {
                    const [header, ...body] = rowsAsText();
                    const ordered = sortTableRows(body, { field: column, direction }, (row, key) => row[key]);
                    commit(gridText(model.spec, [header, ...ordered], model.spec.columns));
                }
            });
        this.updateDOM(holder);
        return holder;
    }

    updateDOM(holder) {
        const model = holder.tableModel;
        const { spec } = this;
        if (model.inputs.length !== spec.rows.length || model.inputs[0].length !== spec.columns.length) return false;
        model.spec = spec;
        holder.dataset.start = spec.from;
        for (const [row, inputs] of model.inputs.entries()) {
            for (const [column, { cell, input, mirror }] of inputs.entries()) {
                cell.dataset.align = spec.columns[column] || '';
                const value = spec.rows[row][column]?.value || '';
                if (input.value.trim() !== value) {
                    const start = input.selectionStart;
                    const end = input.selectionEnd;
                    input.value = value;
                    if (document.activeElement === input) input.setSelectionRange(start, end);
                }
                if (mirror.dataset.value !== value) {
                    mirror.dataset.value = value;
                    setMirror(mirror, value, this.parser, this.highlighter, (match, replacement) => {
                        if (input.value.slice(match.index, match.index + match[0].length) !== match[0]) return;
                        input.setRangeText(replacement, match.index, match.index + match[0].length);
                        input.dispatchEvent(new Event('input'));
                    });
                }
            }
        }
        model.edges.refresh();
        return true;
    }

    destroy(holder) { holder.tableModel.edges.destroy(); }
}

class TableLineNumbers extends GutterMarker {
    constructor(widget, refresh) {
        super();
        this.widget = widget;
        this.marked = widget.spec.rowLines.map(line => Number(widget.lines.has(line))).join('');
        this.refresh = refresh;
    }

    eq(other) {
        return this.widget.spec.from === other.widget.spec.from && this.marked === other.marked
            && this.widget.spec.rowLines.join() === other.widget.spec.rowLines.join();
    }

    toDOM(view) {
        const gutter = document.createElement('div');
        gutter.className = 'table-gutter';
        const { from, rowLines } = this.widget.spec;
        const buttons = rowLines.map(line => lineButton(line, this.widget.lines));
        gutter.append(...buttons);
        const update = () => {
            const table = view.dom.querySelector(`.source-table[data-start="${from}"] table`);
            if (!table || !gutter.isConnected) return;
            observer.observe(table);
            const top = gutter.getBoundingClientRect().top;
            [...table.rows].forEach((row, index) => {
                const button = buttons[index];
                if (!button) return;
                button.hidden = row.hidden;
                if (row.hidden) return;
                const rect = row.getBoundingClientRect();
                button.style.top = `${rect.top + rect.height / 2 - top}px`;
            });
        };
        const observer = new ResizeObserver(update);
        observer.observe(gutter);
        this.refresh.set(gutter, update);
        this.observer = observer;
        requestAnimationFrame(update);
        return gutter;
    }

    destroy(dom) {
        this.observer?.disconnect();
        this.refresh.delete(dom);
    }
}

export function tableField(parser, highlighter, lines, measureGutters) {
    function decorations(doc) {
        const ranges = [];
        parser.parse(doc.toString()).iterate({ enter(reference) {
            if (reference.name !== 'Table') return;
            const table = readTable(reference.node, doc);
            if (table) ranges.push(Decoration.replace({ widget: new MarkdownTableWidget(table, parser, highlighter, lines), block: true }).range(table.from, table.to));
            return false;
        } });
        return Decoration.set(ranges, true);
    }
    const field = StateField.define({
        create: state => decorations(state.doc),
        update: (previous, transaction) => transaction.docChanged ? decorations(transaction.newDoc) : previous,
        provide: value => [EditorView.decorations.from(value), EditorView.atomicRanges.of(view => view.state.field(value))]
    });
    return [field, lineNumberWidgetMarker.of((_view, widget) => widget instanceof MarkdownTableWidget ? new TableLineNumbers(widget, measureGutters) : null)];
}
