import { createReader } from './inspect-formats.js';
import { InspectorPager } from './inspect-stream.js';
import { columnQuery, compareColumns, filterColumns, inspectColumns, inspectValue } from './column-query.js';

export { detectFormat, createReader } from './inspect-formats.js';
export { encodingOf, fileChunks, textChunks, InspectorPager } from './inspect-stream.js';
export { changeDocument } from './inspect-edits.js';
export { sniffOpenApi } from './inspect-openapi.js';

export function inspectPager(chunks, format, mode, selection) {
    const query = columnQuery(selection, mode === 'visual' ? inspectColumns(format) : []);
    const pager = new InspectorPager(chunks, emit => createReader(format, mode, row => {
        if (filterColumns(query, field => inspectValue(row, field))) emit(row);
    }));
    return query.sort ? new SortedPager(pager, query.sort) : pager;
}

class SortedPager {
    runs = [];
    bytes = 0;
    sorted = false;
    closed = false;

    constructor(pager, sort) {
        this.pager = pager;
        this.sort = sort;
    }

    async next() {
        const { field, direction } = this.sort;
        const compare = (a, b) => compareColumns(a.value, b.value, direction) || a.sequence - b.sequence;
        if (!this.sorted && !this.closed) {
            const batch = [];
            for (let step = 0; step < 8 && !this.closed; step++) {
                const page = await this.pager.next();
                this.bytes = page.bytes;
                for (const row of page.rows) batch.push({ row, value: inspectValue(row, field), sequence: (this.sequence ?? 0) + batch.length });
                if (page.done) { this.sorted = true; break; }
            }
            this.sequence = (this.sequence ?? 0) + batch.length;
            if (batch.length) this.runs.push({ items: batch.sort(compare), cursor: 0 });
            if (!this.sorted) return { rows: [], bytes: this.bytes, done: this.closed, sorting: !this.closed };
        }
        const rows = [];
        while (this.runs.length && rows.length < 96 && !this.closed) {
            let first = 0;
            for (let index = 1; index < this.runs.length; index++) {
                if (compare(this.runs[index].items[this.runs[index].cursor], this.runs[first].items[this.runs[first].cursor]) < 0) first = index;
            }
            const run = this.runs[first];
            rows.push(run.items[run.cursor++].row);
            if (run.cursor >= run.items.length) this.runs.splice(first, 1);
        }
        return { rows, bytes: this.bytes, done: this.closed || !this.runs.length };
    }

    close() {
        this.closed = true;
        this.runs = [];
        return this.pager.close();
    }
}
