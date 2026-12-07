const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

export function columnQuery(input, fields) {
    const filters = Object.create(null);
    for (const [field, value] of Object.entries(input?.filters ?? {})) {
        if (fields.includes(field) && typeof value === 'string' && value.trim()) filters[field] = value.slice(0, 1024).trim();
    }
    const sort = fields.includes(input?.sort?.field) && ['asc', 'desc'].includes(input.sort.direction) ? input.sort : null;
    return { filters, sort };
}

export function filterColumns(query, valueAt) {
    for (const [field, filter] of Object.entries(query.filters)) {
        if (!String(valueAt(field) ?? '').toLocaleLowerCase().includes(filter.toLocaleLowerCase())) return false;
    }
    return true;
}

export function compareColumns(first, second, direction) {
    const a = first ?? '';
    const b = second ?? '';
    if (a === '' || b === '') return a === b ? 0 : a === '' ? 1 : -1;
    const order = typeof a === 'number' && typeof b === 'number' ? a - b : collator.compare(String(a), String(b));
    return direction === 'desc' ? -order : order;
}

export function orderRows(rows, query, valueAt) {
    const visible = rows.filter(row => filterColumns(query, key => valueAt(row, key)));
    if (query.sort) {
        const { field, direction } = query.sort;
        const keyed = visible.map(row => ({ row, value: valueAt(row, field) }));
        keyed.sort((a, b) => compareColumns(a.value, b.value, direction));
        return keyed.map(item => item.row);
    }
    return visible;
}

export function inspectColumns(format) {
    switch (format.kind) {
        case 'log': return ['location', 'time', 'level', 'text'];
        case 'network': return format.netlog ? ['location', 'method', 'url', 'status', 'summary'] : ['location', 'method', 'url', 'status', 'time', 'size'];
        case 'sql': case 'graphql': return ['location', 'kind', 'name', 'fields'];
        case 'subtitles': return ['location', 'start', 'end', 'text'];
        case 'cron': return ['location', 'schedule', 'command'];
        default: return [];
    }
}

export function inspectValue(row, field) {
    if (field === 'url') return row.url || row.summary;
    if (field === 'fields') return row.fields?.length ? row.fields.slice(0, 4).join(' · ') : row.raw;
    if (field === 'location') return row.line ?? Number(row.location);
    return row[field];
}
