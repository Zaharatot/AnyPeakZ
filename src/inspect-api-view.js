import { t } from './ui.js';
import { columnButton, filterTableRows, sortTableRows } from './column-controls.js';

const rowHeight = 58;
const escapePart = key => String(key).replace(/~/g, '~0').replace(/\//g, '~1');
const pointer = (...parts) => '#/' + parts.map(escapePart).join('/');
const tail = value => String(value).split('/').at(-1).replace(/~1/g, '/').replace(/~0/g, '~');
const asArray = value => Array.isArray(value) ? value : [];
const entries = value => value && typeof value === 'object' ? Object.entries(value) : [];
const object = value => value && typeof value === 'object' && !Array.isArray(value) ? value : {};
const present = (...values) => values.filter(Boolean).join(' · ');
const statusPattern = /^(?:[1-5][0-9X]{2}|default)$/i;
const methods = ['get', 'put', 'post', 'delete', 'options', 'head', 'patch', 'trace', 'query'];

function el(tag, name, text) {
    const node = document.createElement(tag);
    if (name) node.className = name;
    if (text !== undefined) node.textContent = text;
    return node;
}

function methodChip(method) {
    const chip = el('span', 'api-method', method);
    chip.dataset.method = method.toLowerCase();
    return chip;
}

function schemaType(value, level = 0) {
    const schema = object(value);
    if (level > 4) return '…';
    const ref = schema.$ref ?? schema.$dynamicRef;
    if (typeof ref === 'string') return tail(ref);
    const combo = schema.oneOf ?? schema.anyOf ?? schema.allOf;
    if (Array.isArray(combo)) {
        return combo.slice(0, 8).map(item => schemaType(item, level + 1)).filter(Boolean).join(schema.allOf ? ' & ' : ' | ');
    }
    if (schema.type === 'array' || schema.items) return (schemaType(schema.items, level + 1) || 'any') + '[]';
    const type = Array.isArray(schema.type) ? schema.type.join(' | ') : schema.type;
    return present(schema.title || type || (schema.properties ? 'object' : ''), schema.format);
}

function exampleText(value) {
    if (value === undefined) return '';
    return typeof value === 'string' ? value : JSON.stringify(value);
}

function section(parent, title) {
    const node = el('section', 'api-section');
    node.append(el('h3', '', title));
    parent.append(node);
    return node;
}

function description(parent, value) {
    if (typeof value === 'string' && value.trim()) parent.append(el('p', 'api-description', value));
}

export function apiView(sheet, heading, viewport, openDetails) {
    let rows = [];
    let filtered = [];
    let records = new Map();
    let pathDetails = new Map();
    let pathAliases = new Map();
    let operationsByName = new Map();
    let metadata = {};
    let tags = new Set();
    let selectedTag = '';
    let expanded;
    let extra = 0;
    let fingerprint = '';
    let changes = 0;
    let expandedBody;
    let headingMode;
    const resize = new ResizeObserver(items => {
        if (!items.some(item => item.target === expandedBody)) return;
        const height = Math.ceil(expandedBody.getBoundingClientRect().height);
        if (height === extra) return;
        extra = height;
        for (const card of sheet.children) card.style.top = topOf(Number(card.dataset.index)) + 'px';
        sheet.style.height = (filtered.length * rowHeight + extra) + 'px';
    });

    function decode(ref) {
        try { return decodeURIComponent(ref); } catch { return ref; }
    }

    function reference(value) {
        if (typeof value !== 'string') return undefined;
        if (value.startsWith('@operation:')) return operationsByName.get(value.slice(11));
        if (!value.startsWith('#/')) return undefined;
        const id = decode(value);
        if (records.has(id)) return records.get(id);
        for (let at = id.lastIndexOf('/'); at > 1; at = id.lastIndexOf('/', at - 1)) {
            const candidate = records.get(id.slice(0, at));
            if (candidate) return candidate;
        }
    }

    function resolve(value) {
        let current = object(value);
        const visited = new Set();
        while (typeof current.$ref === 'string' && !visited.has(current.$ref)) {
            visited.add(current.$ref);
            const target = reference(current.$ref);
            if (!target) break;
            const fragment = decode(current.$ref).slice(target.id.length).split('/').slice(1);
            const resolved = fragment.reduce((node, key) => node && Object.hasOwn(node, tail(key)) ? node[tail(key)] : undefined, target.data);
            const { $ref, ...overrides } = current;
            current = { ...object(resolved), ...overrides };
        }
        return current;
    }

    function clear() {
        resize.disconnect();
        expandedBody = undefined;
        rows = [];
        filtered = [];
        records = new Map();
        pathDetails = new Map();
        pathAliases = new Map();
        operationsByName = new Map();
        metadata = {};
        tags = new Set();
        selectedTag = '';
        expanded = undefined;
        extra = 0;
        fingerprint = '';
        changes++;
        headingMode = undefined;
        heading.replaceChildren();
    }

    function addOperation(row) {
        const prior = records.get(row.id);
        records.set(row.id, row);
        if (row.operationId && !row.alias) operationsByName.set(row.operationId, row);
        if (row.hiddenOperation) return;
        if (prior?.alias) {
            const index = rows.indexOf(prior);
            if (index >= 0) rows[index] = row;
            filtered = selectedTag ? rows.filter(item => item.tags.includes(selectedTag)) : rows.slice();
        } else {
            rows.push(row);
            if (!selectedTag || row.tags.includes(selectedTag)) filtered.push(row);
        }
        row.tags.forEach(tag => tags.add(tag));
    }

    function ingest(items) {
        for (const row of items) {
            if (row.record === 'metadata') metadata[row.key] = row.data;
            else if (row.record === 'pathDetails') {
                const id = pointer(row.section, row.group);
                const prior = pathDetails.get(id) ?? { section: row.section, group: row.group, links: [] };
                prior[row.key] = row.data;
                prior.links.push(...row.links);
                pathDetails.set(id, prior);
                if (row.key === '$ref' && typeof row.data === 'string') pathAliases.set(id, prior);
            } else if (row.record) {
                if (row.record === 'operation') addOperation(row);
                else records.set(row.id, row);
            }
        }
        for (const [id, path] of pathAliases) {
            for (const method of methods) {
                const source = records.get(decode(path.$ref) + '/' + method);
                const operationId = id + '/' + method;
                if (!source || records.has(operationId)) continue;
                addOperation({ ...source, id: operationId, alias: true, hiddenOperation: false,
                    section: path.section, group: path.group, name: `${source.method} ${path.group}`,
                    links: [...source.links, { target: source.id, kind: '$ref' }] });
            }
        }
        if (items.length) changes++;
    }

    function pathFor(row) {
        const own = pathDetails.get(pointer(row.section, row.group)) ?? {};
        const reused = resolve(reference(own.$ref)?.data ?? (typeof own.$ref === 'string' ? pathDetails.get(decode(own.$ref)) : undefined));
        return { ...reused, ...own };
    }

    function headingView(mode) {
        const needsUpdate = headingMode !== mode || heading.dataset.revision !== String(changes);
        heading.hidden = mode === 'source';
        if (!needsUpdate || heading.hidden) return;
        headingMode = mode;
        heading.dataset.revision = String(changes);
        const info = object(metadata.info);
        const version = present(metadata.openapi ? 'OpenAPI ' + metadata.openapi : metadata.swagger ? 'Swagger ' + metadata.swagger : '', info.version);
        const serverList = asArray(metadata.servers).map(item => item?.url).filter(Boolean);
        if (metadata.host) serverList.push((asArray(metadata.schemes)[0] ? metadata.schemes[0] + '://' : '//') + metadata.host + (metadata.basePath ?? ''));
        const title = el('div', 'api-overview-title');
        title.append(el('h1', '', info.title || t.apiOperations));
        if (version) title.append(el('span', 'api-version', version));
        const summary = el('div', 'api-overview-text');
        description(summary, info.summary || info.description);
        if (serverList.length) {
            const servers = el('div', 'api-servers');
            servers.append(el('span', '', t.apiServers));
            for (const url of serverList.slice(0, 8)) servers.append(el('code', '', url));
            summary.append(servers);
        }
        const toolbar = el('div', 'api-filters');
        if (mode === 'visual') {
            const select = el('select', 'api-tag-filter');
            select.setAttribute('aria-label', t.apiTags);
            for (const tag of ['', ...[...tags].sort((a, b) => a.localeCompare(b))]) {
                const option = el('option', '', tag || t.apiAllTags);
                option.value = tag;
                select.append(option);
            }
            select.value = selectedTag;
            select.disabled = !tags.size;
            select.addEventListener('change', () => {
                selectedTag = select.value;
                filtered = selectedTag ? rows.filter(row => row.tags.includes(selectedTag)) : rows.slice();
                expanded = undefined;
                extra = 0;
                fingerprint = '';
                changes++;
                viewport.scrollTop = 0;
                viewport.dispatchEvent(new Event('scroll'));
            });
            toolbar.append(el('strong', '', t.apiOperations), select);
        } else toolbar.append(el('strong', '', t.apiRelations), el('span', '', `${records.size} ${t.apiNodes}`));
        heading.replaceChildren(title, summary, toolbar);
    }

    function schemaBox(parent, schema) {
        const data = object(schema);
        if (!Object.keys(data).length) return;
        const type = schemaType(data);
        if (type) parent.append(el('code', 'api-schema-type', type));
        const resolved = resolve(data);
        const properties = entries(resolved.properties).slice(0, 35);
        if (properties.length) {
            const list = el('dl', 'api-properties');
            for (const [name, field] of properties) {
                const required = asArray(resolved.required).includes(name);
                list.append(el('dt', '', name + (required ? ' *' : '')),
                    el('dd', '', present(schemaType(field), field?.description)));
            }
            parent.append(list);
        }
    }

    function representations(parent, content) {
        for (const [mime, entry] of entries(content).slice(0, 20)) {
            const box = el('div', 'api-media');
            box.append(el('code', 'api-media-type', mime));
            schemaBox(box, entry?.schema);
            const defined = entry?.example ?? entry?.schema?.example ??
                entries(entry?.examples)[0]?.[1]?.value ?? asArray(entry?.schema?.examples)[0];
            if (defined !== undefined) {
                const sample = el('details', 'api-example');
                sample.append(el('summary', '', t.apiExample), el('pre', '', exampleText(defined).slice(0, 5000)));
                box.append(sample);
            }
            parent.append(box);
        }
    }

    function parameterTable(container, parameters) {
        const frame = el('div', 'api-parameter-frame');
        const table = el('table', 'api-parameters');
        const head = table.createTHead().insertRow();
        const body = table.createTBody();
        for (const value of parameters.slice(0, 200)) {
            const item = resolve(value);
            const tr = body.insertRow();
            const name = tr.insertCell();
            name.append(el('code', '', item.name || (item.$ref && tail(item.$ref)) || '—'));
            if (item.required) {
                const required = el('span', 'api-required', ' *');
                required.title = t.apiRequired;
                name.append(required);
            }
            tr.insertCell().textContent = item.in ?? '';
            const schema = item.schema ?? entries(item.content)[0]?.[1]?.schema ?? item;
            tr.insertCell().append(el('code', '', schemaType(schema)));
            const details = tr.insertCell();
            description(details, item.description);
            const samples = [
                [t.apiDefault, schema.default],
                [t.apiExample, item.example ?? schema.example ?? asArray(schema.examples)[0] ?? entries(item.examples)[0]?.[1]?.value],
                [t.apiAllowedValues, schema.enum]
            ];
            for (const [title, value] of samples) if (value !== undefined) details.append(el('small', '', title + ' · ' + exampleText(value).slice(0, 400)));
        }
        const rows = [...body.rows];
        const headers = [t.entryName, t.apiIn, t.inspectType, t.inspectSummary];
        const cellValue = (row, column) => row.cells[Number(column)]?.textContent ?? '';
        function columns(query = { sort: null, filters: {} }) {
            head.replaceChildren(...headers.map((title, index) => {
                const th = el('th');
                th.scope = 'col';
                th.append(columnButton(title, String(index), query, next => {
                    filterTableRows(rows, next, cellValue);
                    body.append(...sortTableRows(rows.slice(), next.sort, cellValue));
                    columns(next);
                }));
                return th;
            }));
        }
        columns();
        frame.append(table);
        container.append(frame);
    }

    function linksList(parent, links) {
        if (!links?.length) return;
        const container = section(parent, t.apiRelations);
        const list = el('div', 'api-reference-list');
        for (const link of [...new Map(links.map(link => [`${link.kind}|${link.target}`, link])).values()].slice(0, 120)) {
            const target = reference(link.target);
            const button = el(target ? 'button' : 'span', 'api-reference', present(link.kind, target?.name || link.target.replace(/^@operation:/, '')));
            button.title = link.target;
            if (target) { button.type = 'button'; button.addEventListener('click', () => openDetails(target)); }
            list.append(button);
        }
        container.append(list);
    }

    function details(parent, row) {
        const data = object(row.data);
        if (row.record !== 'operation') {
            description(parent, data.description);
            schemaBox(parent, data);
            if (row.fields?.length && !data.properties) parent.append(el('pre', '', row.fields.join('\n')));
            if (row.record === 'external') parent.append(el('code', '', row.id));
            if (row.record === 'component' && !data.properties && entries(data).length) {
                const source = el('details', 'api-example');
                source.append(el('summary', '', t.dataSource), el('pre', '', JSON.stringify(data, null, 2).slice(0, 9000)));
                parent.append(source);
            }
            linksList(parent, row.links);
            return;
        }
        if (data.description && data.description !== data.summary) description(parent, data.description);
        if (row.operationId || row.tags.length || data.deprecated) {
            parent.append(el('div', 'api-operation-meta', present(row.operationId, row.tags.join(', '), data.deprecated && t.apiDeprecated)));
        }
        const path = pathFor(row);
        const params = new Map();
        for (const item of [...asArray(path.parameters), ...asArray(data.parameters)]) {
            const value = resolve(item);
            params.set(value.name !== undefined ? `${value.in}:${value.name}` : value.$ref || params.size, item);
        }
        if (params.size) parameterTable(section(parent, t.apiParameters), [...params.values()]);
        const body = resolve(data.requestBody);
        const legacyBody = [...params.values()].map(resolve).find(item => item.in === 'body');
        if (data.requestBody || legacyBody) {
            const bodySection = section(parent, t.apiRequestBody + (body.required || legacyBody?.required ? ' · ' + t.apiRequired : ''));
            description(bodySection, body.description ?? legacyBody?.description);
            if (body.$ref) bodySection.append(el('code', 'api-schema-type', body.$ref));
            if (legacyBody) {
                const mime = asArray(data.consumes ?? metadata.consumes);
                if (mime.length) representations(bodySection, Object.fromEntries(mime.map(type => [type, { schema: legacyBody.schema }])));
                else schemaBox(bodySection, legacyBody.schema);
            } else representations(bodySection, body.content);
        }
        const responses = entries(data.responses).filter(([code]) => statusPattern.test(code));
        if (responses.length) {
            const responseSection = section(parent, t.apiResponses);
            for (const [code, response] of responses.slice(0, 100)) {
                const entry = resolve(response);
                const block = el('div', 'api-response');
                const title = el('div', 'api-response-title');
                const status = el('code', 'api-status', code);
                status.dataset.code = code.charAt(0);
                title.append(status, el('strong', '', entry.description || entry.$ref || ''));
                block.append(title);
                if (entry.content) representations(block, entry.content);
                else if (entry.schema) {
                    const mime = asArray(data.produces ?? metadata.produces);
                    if (mime.length) representations(block, Object.fromEntries(mime.map(type => [type, { schema: entry.schema }])));
                    else schemaBox(block, entry.schema);
                }
                for (const [key, header] of entries(entry.headers).slice(0, 30)) {
                    const value = resolve(header);
                    block.append(el('div', 'api-response-header', present(key, schemaType(value.schema ?? value), value.description)));
                }
                if (entries(entry.links).length) block.append(el('div', 'api-response-header', t.apiRelations + ' · ' + Object.keys(entry.links).join(', ')));
                responseSection.append(block);
            }
        }
        const servers = asArray(data.servers ?? path.servers);
        if (servers.length) section(parent, t.apiServers).append(el('p', '', servers.map(item => item?.url).filter(Boolean).join(' · ')));
        const security = asArray(data.security ?? metadata.security);
        if (security.length) {
            const auth = section(parent, t.apiSecurity);
            for (const option of security.slice(0, 25)) {
                auth.append(el('p', '', entries(option).map(([name, scopes]) => present(name, asArray(scopes).join(', '))).join(' + ')));
            }
        }
        if (entries(data.callbacks).length) section(parent, t.apiCallbacks).append(el('p', '', Object.keys(data.callbacks).join(', ')));
        linksList(parent, [...row.links, ...(path.links ?? [])]);
        if (row.overflow) parent.append(el('p', 'api-overflow', t.apiOverflow));
    }

    function topOf(index) {
        return index * rowHeight + (expanded && index > expanded.index ? extra : 0);
    }

    function indexAt(position) {
        const split = expanded?.index ?? Number.MAX_SAFE_INTEGER;
        if (position < (split + 1) * rowHeight) return Math.floor(position / rowHeight);
        return extra && position < (split + 1) * rowHeight + extra ? split : Math.floor((position - extra) / rowHeight);
    }

    function draw(match, query) {
        headingView('visual');
        const top = viewport.scrollTop - sheet.offsetTop;
        const first = Math.max(0, indexAt(top) - 5);
        const last = Math.min(filtered.length, indexAt(top + viewport.clientHeight) + 7);
        const key = [first, last, expanded?.id, changes, match?.row?.id, query].join('|');
        if (key === fingerprint) return;
        fingerprint = key;
        resize.disconnect();
        expandedBody = undefined;
        const focusId = sheet.contains(document.activeElement) ? document.activeElement?.closest('.api-card')?.dataset.id : null;
        const cards = filtered.slice(first, last).map((row, index) => {
            index += first;
            const card = el('article', 'api-card');
            card.dataset.id = row.id;
            card.dataset.index = index;
            card.dataset.method = row.method.toLowerCase();
            card.style.top = topOf(index) + 'px';
            const selected = row.id === match?.row?.id;
            card.classList.toggle('is-match', selected);
            const summary = el('button', 'api-card-toggle');
            summary.type = 'button';
            const show = expanded?.id === row.id;
            summary.setAttribute('aria-expanded', String(show));
            summary.append(methodChip(row.method), el('code', 'api-card-path', row.group), el('span', 'api-card-summary', row.summary || row.operationId),
                el('span', 'api-card-tag', row.tags[0] || (row.section === 'webhooks' ? t.apiWebhooks : '')), el('span', 'api-chevron', show ? '⌃' : '⌄'));
            summary.addEventListener('click', () => {
                expanded = show ? undefined : { id: row.id, index };
                extra = 0;
                fingerprint = '';
                draw(match, query);
            });
            card.append(summary);
            if (show) {
                expandedBody = el('div', 'api-card-body');
                details(expandedBody, row);
                card.append(expandedBody);
            }
            return card;
        });
        sheet.replaceChildren(...cards);
        if (focusId) cards.find(card => card.dataset.id === focusId)?.querySelector('button').focus({ preventScroll: true });
        if (expandedBody) {
            extra = Math.ceil(expandedBody.getBoundingClientRect().height);
            resize.observe(expandedBody);
            for (const card of cards) card.style.top = topOf(Number(card.dataset.index)) + 'px';
        }
        sheet.style.height = (filtered.length * rowHeight + extra) + 'px';
    }

    function locate(row) {
        let index = filtered.findIndex(candidate => candidate.id === row.id);
        if (index < 0 && selectedTag) {
            selectedTag = '';
            filtered = rows.slice();
            index = filtered.findIndex(candidate => candidate.id === row.id);
            changes++;
        }
        if (index < 0) return false;
        expanded = { id: row.id, index };
        extra = 0;
        viewport.scrollTop = Math.max(0, sheet.offsetTop + index * rowHeight - viewport.clientHeight / 4);
        return true;
    }

    function graphRows() {
        headingView('graph');
        const nodes = new Map(records);
        const make = (id, name, kind, links = [], record = 'component') => ({ id, record, name, kind, links, data: {}, fields: [kind], location: id });
        for (const [id, path] of pathAliases) {
            nodes.set(id, make(id, path.group, t.apiPathItem, [{ target: path.$ref, kind: '$ref' }]));
            const source = decode(path.$ref);
            if (source.startsWith('#/paths/') && !nodes.has(source)) {
                const operations = methods.filter(method => nodes.has(source + '/' + method));
                if (operations.length) nodes.set(source, make(source, tail(source), t.apiPathItem,
                    operations.map(method => ({ target: source + '/' + method, kind: 'operation' }))));
            }
        }
        const mapped = [];
        for (const row of nodes.values()) {
            const path = row.record === 'operation' ? pathFor(row) : {};
            const references = [...row.links, ...(path.links ?? [])];
            if (row.record === 'operation' && row.data.security === undefined) {
                for (const option of asArray(metadata.security)) for (const name of Object.keys(option ?? {})) {
                    references.push({ target: pointer(metadata.swagger ? 'securityDefinitions' : 'components', ...(metadata.swagger ? [name] : ['securitySchemes', name])), kind: 'security' });
                }
            }
            const links = [];
            for (const link of references) {
                const raw = metadata.swagger && link.target.startsWith('#/components/securitySchemes/') ?
                    link.target.replace('#/components/securitySchemes/', '#/securityDefinitions/') : link.target;
                const target = reference(raw)?.id ?? decode(raw);
                if (!nodes.has(target)) nodes.set(target, make(target, tail(target.replace(/^@operation:/, '')), t.apiReference, [], 'external'));
                links.push({ target, kind: link.kind });
            }
            mapped.push({ ...row, links, fields: [row.kind, ...row.fields].filter(Boolean) });
        }
        return mapped;
    }

    return { clear, ingest, draw, locate, details, graphRows, get count() { return filtered.length; } };
}
