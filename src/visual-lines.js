import { parser, GFM } from '@lezer/markdown';
import { lineButton } from './ui.js';

const markdown = parser.configure(GFM);

function locations(section) {
    const { node, body, line, height } = section;
    const candidates = [];
    const outputs = [];
    const first = offset => line + body.slice(0, offset).split('\n').length - 1;
    const last = line + height - 1;
    let next = line;
    markdown.parse(body).iterate({ enter(reference) {
        const name = reference.name;
        if (name === 'Table') {
            const rows = [];
            for (let child = reference.node.firstChild; child; child = child.nextSibling) {
                if (child.name === 'TableHeader' || child.name === 'TableRow') rows.push(first(child.from));
            }
            candidates.push({ kind: 'table', begin: first(reference.from), end: first(reference.to), rows });
            return false;
        }
        const kind = /Heading[1-6]$/.test(name) ? 'heading' : ({ FencedCode: 'code_block', CodeBlock: 'code_block', Paragraph: 'paragraph', HorizontalRule: 'divider' })[name];
        if (!kind) return;
        const begin = first(reference.from);
        const end = first(reference.to);
        const content = kind === 'code_block' ? first(reference.node.getChild('CodeText')?.from ?? reference.from) : begin;
        candidates.push({ kind, begin, end, content });
        return false;
    } });

    function record(block, pos) {
        const kind = block.type.name;
        if (['blockquote', 'bullet_list', 'ordered_list', 'list_item'].includes(kind)) {
            block.forEach((child, offset) => record(child, pos + 1 + offset));
            return;
        }
        const syntax = candidates.find(candidate => candidate.kind === kind && (candidate.begin >= next || (kind === 'paragraph' && candidate.end >= next)));
        const begin = Math.min(last, syntax ? Math.max(next, syntax.begin) : next);
        const push = (number, at, coordinate = false, heading, from, to) => outputs.push({ line: number, at, coordinate, heading, from, to });
        let end = begin;
        if (kind === 'table') {
            block.forEach((_row, offset, index) => {
                end = syntax?.rows[index] ?? Math.min(last, begin + index + (index ? 1 : 0));
                push(end, pos + offset + 1);
            });
            end = syntax?.end ?? end;
        } else if (['code_block', 'comment', 'raw_block'].includes(kind)) {
            let offset = pos + 1;
            const lines = block.textContent.split('\n');
            const start = syntax?.content ?? begin;
            for (const [index, content] of lines.entries()) {
                const number = start + index;
                if (number <= last) push(number, offset, true, undefined, offset, offset + content.length);
                offset += content.length + 1;
            }
            end = syntax?.end ?? Math.min(last, start + lines.length - 1);
        } else {
            const heading = kind === 'heading' ? { at: pos + 1, line: begin, level: block.attrs.level, label: block.textContent } : undefined;
            if (block.isTextblock) {
                let start = pos + 1;
                let first = true;
                const add = to => {
                    push(end, first ? pos : start, !first, heading, start, to);
                    first = false;
                };
                block.forEach((child, offset) => {
                    if (['break', 'soft_break'].includes(child.type.name) && end < Math.min(last, syntax?.end ?? last)) {
                        add(pos + offset + 1);
                        start = pos + offset + 2;
                        end += 1;
                    }
                });
                add(pos + block.nodeSize - 1);
            } else push(begin, pos, false, heading);
            if (kind === 'heading') end = syntax?.end ?? end;
        }
        next = end + 1;
    }
    record(node, section.at);
    return outputs;
}

export function visualLocations(layout) {
    return layout.sections.flatMap(locations);
}

export function visualLineBox(view, { at, coordinate }, dom = !coordinate && view.nodeDOM(at)) {
    if (dom instanceof HTMLElement) return dom.getBoundingClientRect();
    const rect = view.coordsAtPos(at, 1);
    return { top: rect.top, bottom: rect.bottom, height: rect.bottom - rect.top };
}

export function visualRuler(shell, view, readLocations, lines) {
    const layer = document.createElement('div');
    layer.className = 'visual-lines';
    shell.append(layer);
    let frame;
    function refresh() {
        if (frame) return;
        frame = requestAnimationFrame(() => {
            frame = undefined;
            const items = [];
            const bounds = shell.getBoundingClientRect();
            const area = view.dom.getBoundingClientRect();
            const padding = getComputedStyle(view.dom);
            layer.style.setProperty('--visual-content-start', `${area.left - bounds.left + parseFloat(padding.paddingLeft) - 5}px`);
            layer.style.setProperty('--visual-content-end', `${bounds.right - area.right + parseFloat(padding.paddingRight) - 5}px`);
            const top = bounds.top;
            const seen = new Set();
            for (const { line, at, coordinate, from, to } of readLocations()) {
                if (seen.has(line)) continue;
                seen.add(line);
                const dom = !coordinate && view.nodeDOM(at);
                const box = visualLineBox(view, { at, coordinate }, dom);
                if (!box || box.bottom <= box.top) continue;
                const height = Math.min(24, box.bottom - box.top);
                const y = box.top - top + (dom?.nodeName === 'TR' ? box.height : height) / 2;
                const button = lineButton(line, lines);
                button.style.top = `${y}px`;
                if (lines.has(line)) {
                    const mark = document.createElement('div');
                    mark.className = 'visual-line-mark';
                    const start = from === undefined ? box.top : view.coordsAtPos(from, 1).top;
                    const end = to === undefined ? box.bottom : view.coordsAtPos(to, -1).bottom;
                    mark.style.top = `${Math.min(start, end - height) - top}px`;
                    mark.style.height = `${Math.max(height, end - start)}px`;
                    items.push(mark);
                }
                items.push(button);
            }
            layer.replaceChildren(...items);
        });
    }
    const observer = new ResizeObserver(refresh);
    observer.observe(view.dom);
    refresh();
    return { refresh, destroy() { observer.disconnect(); cancelAnimationFrame(frame); } };
}
