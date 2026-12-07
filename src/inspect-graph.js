import { graphCanvas, graphViewport } from './graph-viewport.js';

export function graphView(stage, open) {
    const canvas = document.createElement('canvas');
    canvas.setAttribute('aria-hidden', 'true');
    const cards = document.createElement('div');
    cards.className = 'graph-cards';
    const labels = document.createElement('div');
    labels.className = 'graph-labels';
    stage.append(canvas, cards, labels);
    const measure = canvas.getContext('2d');
    let nodes = new Map();
    let links = [];
    let visibleKey = '';
    let isDiagram = false;
    const positions = new Map();
    let activeMatch;
    const width = 212;
    const cardHeight = () => isDiagram ? 58 : 100;
    const labelWidth = (text) => {
        if (!text) return 0;
        if (measure) measure.font = '11px system-ui';
        return Math.min(344, Math.ceil(measure?.measureText(text).width ?? text.length * 6) + 18);
    };
    function openNode(id) {
        const node = nodes.get(id);
        if (node) open({ ...node.row, name: node.name });
    }
    const board = graphViewport(stage, { draw: paint, openNode,
        moveNode(id, dx, dy) {
            const node = nodes.get(id);
            if (!node) return;
            node.x += dx;
            node.y += dy;
            positions.set(id, { x: node.x, y: node.y });
        }
    });

    function setRows(rows, diagram) {
        nodes = new Map();
        isDiagram = diagram;
        stage.classList.toggle('diagram-board', diagram);
        const namedLinks = new Map();
        function node(id, name, row) {
            if (!id) return;
            const existing = nodes.get(id);
            if (!existing) nodes.set(id, { id, name: name ?? id, row, depth: 0 });
            else if (name) {
                existing.name = name;
                existing.row = diagram ? row : {
                    ...existing.row,
                    fields: [...new Set([...(existing.row.fields ?? []), ...(row.fields ?? [])])].slice(0, 100),
                    edges: [...new Set([...(existing.row.edges ?? []), ...(row.edges ?? [])])].slice(0, 100)
                };
            }
        }
        for (const row of rows) {
            if (diagram) {
                node(row.from, row.name, row);
                node(row.to, row.target, row);
                if (row.from && row.to) namedLinks.set(JSON.stringify([row.from, row.to, row.label]), [row.from, row.to, row.label]);
            } else {
                const id = row.id ?? (row.name || row.kind);
                node(id, row.name, row);
                for (const target of new Set(row.edges)) namedLinks.set(JSON.stringify([id, target, '']), [id, target, '']);
                for (const { target, kind } of row.links ?? []) namedLinks.set(JSON.stringify([id, target, kind]), [id, target, kind]);
            }
        }
        links = [...namedLinks.values()].filter(([from, to]) => nodes.has(from) && nodes.has(to))
            .map(([from, to, label]) => ({ from, to, label, width: labelWidth(label) }));
        const incoming = new Set(links.map(({ to }) => to));
        const nextById = new Map();
        for (const { from, to } of links) {
            if (!nextById.has(from)) nextById.set(from, []);
            nextById.get(from).push(to);
        }
        const toured = new Set();
        function layOut(root) {
            if (toured.has(root)) return;
            toured.add(root);
            const queue = [root];
            for (let index = 0; index < queue.length; index++) {
                const parent = queue[index];
                for (const id of nextById.get(parent) ?? []) {
                    if (toured.has(id)) continue;
                    toured.add(id);
                    nodes.get(id).depth = Math.min(7, nodes.get(parent).depth + 1);
                    queue.push(id);
                }
            }
        }
        for (const id of nodes.keys()) if (!incoming.has(id)) layOut(id);
        for (const id of nodes.keys()) layOut(id);
        const gaps = Array(8).fill(78);
        for (const { from, to, width: captionWidth } of links) {
            const begin = nodes.get(from).depth;
            const end = nodes.get(to).depth;
            if (end > begin) gaps[begin] = Math.max(gaps[begin], captionWidth + 26);
        }
        const offsets = [24];
        for (let depth = 1; depth < gaps.length; depth++) offsets.push(offsets.at(-1) + width + gaps[depth - 1]);
        const counts = Array(8).fill(0);
        for (const node of nodes.values()) {
            const position = positions.get(node.id);
            const index = counts[node.depth]++;
            node.x = position?.x ?? offsets[node.depth];
            node.y = position?.y ?? 25 + index * (cardHeight() + 30);
        }
        visibleKey = undefined;
        board.refresh();
    }

    function paint(view) {
        const { x, y, zoom, width: w, height: h } = view;
        const selected = activeMatch?.row;
        const near = node => (node.x + width) * zoom + x >= -70 && node.x * zoom + x <= w + 70 &&
            (node.y + cardHeight()) * zoom + y >= -100 && node.y * zoom + y <= h + 100;
        const visible = [...nodes.values()].filter(near);
        const isSelected = row => selected && (selected.id ? selected.id === row.id : selected.location === row.location);
        const key = JSON.stringify([visible.map(node => node.id), selected?.id ?? selected?.location]);
        if (key !== visibleKey) {
            visibleKey = key;
            cards.replaceChildren(...visible.map(node => {
                const card = document.createElement('button');
                card.type = 'button';
                card.className = 'inspect-node';
                card.dataset.nodeId = node.id;
                card.dataset.graphNode = node.id;
                card.classList.toggle('is-match', Boolean(isSelected(node.row)));
                if (node.row.record) {
                    card.dataset.record = node.row.record;
                    card.dataset.method = (node.row.method ?? '').toLowerCase();
                }
                const title = document.createElement('strong');
                title.textContent = node.name;
                title.title = node.name;
                card.append(title);
                for (const field of (isDiagram ? [] : (node.row.fields?.length ? node.row.fields.slice(0, 3) : [node.row.kind || node.id])).filter(Boolean)) {
                    const caption = document.createElement('span');
                    caption.textContent = field;
                    card.append(caption);
                }
                card.addEventListener('click', event => { if (!event.detail) openNode(node.id); });
                return card;
            }));
        }
        for (const card of cards.children) {
            const item = nodes.get(card.dataset.nodeId);
            card.style.left = x + item.x * zoom + 'px';
            card.style.top = y + item.y * zoom + 'px';
            card.style.transform = `scale(${zoom})`;
        }
        const context = graphCanvas(canvas, view);
        if (!context) return;
        const colors = getComputedStyle(stage);
        context.strokeStyle = colors.getPropertyValue('--h1');
        context.globalAlpha = .68;
        context.lineWidth = 1.3;
        const captions = [];
        for (const { from, to, label, width: captionWidth } of links) {
            const a = nodes.get(from);
            const b = nodes.get(to);
            if (!near(a) && !near(b) &&
                ((Math.max(a.y, b.y) + 120) * zoom + y < 0 || Math.min(a.y, b.y) * zoom + y > h ||
                    (Math.max(a.x, b.x) + 240 + captionWidth) * zoom + x < 0 || Math.min(a.x, b.x) * zoom + x > w)) continue;
            const backwards = b.x <= a.x;
            const start = a.x + width;
            const end = backwards ? b.x + width : b.x;
            const lead = backwards ? Math.max(start, end) + Math.max(30, captionWidth * .66) : (start + end) / 2;
            const ay = a.y + cardHeight() / 2;
            const by = b.y + (a === b ? cardHeight() * .76 : cardHeight() / 2);
            context.beginPath();
            context.moveTo(start, ay);
            context.bezierCurveTo(lead, ay, lead, by, end, by);
            const wing = backwards ? 6 : -6;
            context.moveTo(end + wing, by - 3);
            context.lineTo(end, by);
            context.lineTo(end + wing, by + 3);
            context.stroke();
            if (label) {
                const text = document.createElement('span');
                text.className = 'graph-edge-label';
                text.textContent = label;
                text.style.left = x + (backwards ? .125 * (start + end) + .75 * lead : lead) * zoom + 'px';
                text.style.top = y + ((ay + by) / 2 - 6) * zoom + 'px';
                text.style.transform = `translate(-50%, -100%) scale(${zoom})`;
                captions.push(text);
            }
        }
        labels.replaceChildren(...captions);
    }

    return {
        setRows, setZoom: board.setZoom,
        get zoom() { return board.zoom; },
        draw(match) { activeMatch = match; board.refresh(); },
        nearEnd() {
            const view = board.bounds();
            let right = 0;
            let bottom = 0;
            for (const node of nodes.values()) {
                right = Math.max(right, node.x + width);
                bottom = Math.max(bottom, node.y + cardHeight());
            }
            return (view.x <= 0 && right * view.zoom + view.x <= view.width + 140) ||
                (view.y <= 0 && bottom * view.zoom + view.y <= view.height + 140);
        },
        locate(row) {
            const node = row.id ? nodes.get(row.id) : [...nodes.values()].find(node => node.row.location === row.location);
            if (!node) return false;
            board.center(node.x + width / 2, node.y + cardHeight() / 2);
            return true;
        }
    };
}
