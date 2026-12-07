import { t } from './ui.js';
import { columnButton, filterTableRows } from './column-controls.js';

export function tableEdges(holder, table, onRow, onColumn, rowLines, lines, tableView) {
    const edgeLayer = document.createElement('div');
    edgeLayer.className = 'table-edges';
    edgeLayer.contentEditable = 'false';
    const numberLayer = document.createElement('div');
    numberLayer.className = 'table-row-numbers';
    numberLayer.contentEditable = 'false';
    holder.append(edgeLayer);
    holder.append(numberLayer);
    const controls = document.createElement('div');
    controls.className = 'table-column-controls';
    controls.contentEditable = 'false';
    if (tableView) holder.append(controls);
    let rows = [];
    let columns = [];
    let hot;
    let query = { sort: null, filters: {} };
    let columnState = '';

    function show(button) {
        if (hot === button) return;
        hot?.classList.remove('edge-hot');
        button?.classList.add('edge-hot');
        hot = button;
    }

    function makeEdge(label, index, action) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'table-edge';
        button.textContent = '+';
        button.title = `${label} ${index + 1}`;
        button.setAttribute('aria-label', button.title);
        button.addEventListener('mousedown', event => event.preventDefault());
        button.addEventListener('click', event => {
            event.preventDefault();
            show(undefined);
            action(index);
        });
        edgeLayer.append(button);
        return button;
    }

    function refresh() {
        const bounds = holder.getBoundingClientRect();
        const tableBounds = table.getBoundingClientRect();
        const trs = [...table.rows];
        const cells = [...(trs[0]?.cells || [])];
        if (!bounds.width || !trs.length) return;
        if (tableView) {
            const visibilityChanged = filterTableRows(trs.slice(1), query, (row, field) =>
                tableView.valueAt?.(row.rowIndex, Number(field)) ?? row.cells[Number(field)]?.textContent);
            if (visibilityChanged) holder.dispatchEvent(new Event('table-row-visibility', { bubbles: true }));
            const names = cells.map((cell, index) => (tableView.valueAt?.(0, index) ?? cell.textContent).trim() || `${t.column} ${index + 1}`);
            const state = JSON.stringify([names, query]);
            if (state !== columnState) {
                columnState = state;
                controls.replaceChildren(...names.map((name, index) => {
                    const button = columnButton(name, String(index), query, next => {
                        const changed = next.sort && (next.sort.field !== query.sort?.field || next.sort.direction !== query.sort?.direction);
                        query = next;
                        if (changed) tableView.sort(Number(next.sort.field), next.sort.direction);
                        refresh();
                    });
                    button.textContent = '⋯';
                    return button;
                }));
            }
        }
        if (rows.length !== trs.length || columns.length !== cells.length) {
            show(undefined);
            edgeLayer.replaceChildren();
            rows = trs.map((_, index) => makeEdge(t.insertRow, index, onRow));
            columns = cells.map((_, index) => makeEdge(t.insertColumn, index, onColumn));
        }
        const left = point => point - bounds.left + holder.scrollLeft;
        const top = point => point - bounds.top + holder.scrollTop;
        const setPoint = (button, x, y) => {
            button.style.left = `${left(x)}px`;
            button.style.top = `${top(y)}px`;
        };
        rows.forEach((button, index) => {
            button.hidden = trs[index].hidden;
            if (!button.hidden) setPoint(button, tableBounds.left - 4, trs[index].getBoundingClientRect().bottom);
        });
        columns.forEach((button, index) => setPoint(button, cells[index].getBoundingClientRect().right, tableBounds.top - 3));
        [...controls.children].forEach((button, index) => {
            const rect = cells[index].getBoundingClientRect();
            setPoint(button, rect.right - 15, rect.top + rect.height / 2);
        });
        const documentLines = rowLines?.();
        numberLayer.replaceChildren();
        trs.forEach((row, index) => {
            if (documentLines) row.classList.toggle('marked-table-row', lines.has(documentLines[index]));
            if (!index || row.hidden) return;
            const rect = row.getBoundingClientRect();
            const number = document.createElement('span');
            number.className = 'table-row-ordinal';
            number.textContent = String(index);
            number.title = `${t.row} ${index}`;
            number.style.top = `${top(rect.top + rect.height / 2)}px`;
            numberLayer.append(number);
        });
    }

    function hover(event) {
        if (event.target.closest('.table-edge, .column-control')) return;
        const bounds = table.getBoundingClientRect();
        const { clientX: x, clientY: y } = event;
        let closest;
        let distance = 8;
        if (x >= bounds.left - 12 && x <= bounds.right + 5) {
            [...table.rows].forEach((row, index) => {
                if (row.hidden) return;
                const gap = Math.abs(row.getBoundingClientRect().bottom - y);
                if (gap < distance) { distance = gap; closest = rows[index]; }
            });
        }
        if (y >= bounds.top - 12 && y <= bounds.bottom + 5) {
            [...(table.rows[0]?.cells || [])].forEach((cell, index) => {
                const gap = Math.abs(cell.getBoundingClientRect().right - x);
                if (gap < distance) { distance = gap; closest = columns[index]; }
            });
        }
        show(closest);
    }

    const observer = new ResizeObserver(refresh);
    const clear = () => show(undefined);
    observer.observe(table);
    observer.observe(holder);
    holder.addEventListener('pointermove', hover);
    holder.addEventListener('pointerleave', clear);
    return { refresh, contains: element => edgeLayer.contains(element) || numberLayer.contains(element) || controls.contains(element), destroy() {
        observer.disconnect();
        holder.removeEventListener('pointermove', hover);
        holder.removeEventListener('pointerleave', clear);
    } };
}
