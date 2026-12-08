import { Marked } from 'marked';
import { schema } from './schema.js';

const { nodes, marks } = schema;
const taskPrefix = /^[ \t]{0,3}\[([ +xX])\](?:[ \t]+|(?=\n|$))([^\n]*)/;
const lineComment = /^[ \t]{0,3}\/\/[^\n]*/;
const blockComment = /^\/\*[\s\S]*?(?:\*\/|$)/;
const underline = /^<u>([\s\S]*?)<\/u>/i;
const lexer = new Marked({ gfm: true });

const customBlock = (name, pattern, start, data = () => ({})) => ({
    name, level: 'block', start,
    tokenizer(source, tokens) {
        if (name === 'frontMatter' && (tokens.length || !this.lexer.state.top)) return;
        const match = pattern.exec(source);
        if (match) return { type: name, raw: match[0], ...data.call(this, match) };
    }
});

lexer.use({ extensions: [
    customBlock('frontMatter', /^(---|\+\+\+)\n[\s\S]*?\n\1(?=\n|$)/, () => undefined),
    customBlock('lineComment', lineComment, source => source.search(/\n[ \t]{0,3}\/\//)),
    customBlock('blockComment', /^[ \t]{0,3}\/\*(?:[^*]|\*(?!\/))*(?:\*\/(?=[ \t]*(?:\n|$))|$)/,
        source => source.search(/\n[ \t]{0,3}\/\*/), match => ({ text: match[0] })),
    customBlock('writerDivider', /^[ \t]{0,3}(?:=[ \t]*){3,}(?=\n|$)/, () => undefined),
    customBlock('writerTask', taskPrefix, source => source.search(/\n[ \t]{0,3}\[[ +xX]\](?:[ \t]|\n|$)/), function (match) {
        return { checked: match[1] !== ' ', tokens: this.lexer.inline(match[2]) };
    }),
    {
        name: 'studioInline', level: 'inline',
        start(source) { return source.search(/\/\*|<u>/i); },
        tokenizer(source) {
            const underlined = underline.exec(source);
            if (underlined) return { type: 'studioInline', style: 'underline', raw: underlined[0], tokens: this.lexer.inlineTokens(underlined[1]) };
            const comment = blockComment.exec(source);
            if (comment) return { type: 'studioInline', style: 'comment', raw: comment[0] };
        }
    }
] });

function decoded(text) {
    return text.replace(/&(?:#[xX][\da-fA-F]+|#\d+|[A-Za-z][A-Za-z0-9]+);/g, entity => {
        if (typeof document === 'undefined') return entity;
        const element = document.createElement('textarea');
        element.innerHTML = entity;
        return element.value;
    });
}

function text(value, styles = []) {
    return value ? schema.text(value, styles) : null;
}

function inline(tokens = [], styles = []) {
    return tokens.flatMap(token => {
        switch (token.type) {
            case 'strong': case 'em': case 'del':
                return inline(token.tokens, [...styles, marks[token.type === 'del' ? 'strike' : token.type].create()]);
            case 'link': {
                const raw = /^\[/.test(token.raw) && !token.raw.includes('](') ? token.raw : null;
                const link = marks.link.create({ href: decoded(token.href), title: token.title ? decoded(token.title) : null, raw, label: token.text });
                return inline(token.tokens, [...styles, link]);
            }
            case 'image': return nodes.image.create({ src: decoded(token.href), alt: decoded(token.text), title: token.title }, null, styles);
            case 'codespan': return text(token.text, [...styles, marks.code.create()]) || [];
            case 'br': return nodes.break.create(null, null, styles);
            case 'studioInline': return token.style === 'underline'
                ? inline(token.tokens, [...styles, marks.underline.create()])
                : text(token.raw, [...styles, marks.inline_comment.create()]);
            case 'html': {
                if (/^<br\s*\/?>$/i.test(token.raw)) return nodes.break.create(null, null, styles);
                if (token.raw.startsWith('<!--')) return text(token.raw, [...styles, marks.inline_comment.create()]);
                return nodes.raw_inline.create({ source: token.raw }, null, styles);
            }
            default: {
                if (token.tokens) return inline(token.tokens, styles);
                const value = token.type === 'escape' ? token.text : decoded(token.text ?? token.raw);
                return value.split('\n').flatMap((line, index) => [
                    ...(index ? [nodes.soft_break.create(null, null, styles)] : []), ...(line ? [text(line, styles)] : [])
                ]);
            }
        }
    }).filter(Boolean);
}

function paragraph(tokens, task = null) {
    return nodes.paragraph.create({ task }, inline(tokens));
}

function block(token) {
    switch (token.type) {
        case 'space': return null;
        case 'paragraph': case 'text': return paragraph(token.tokens);
        case 'heading': return nodes.heading.create({ level: token.depth }, inline(token.tokens));
        case 'writerTask': return paragraph(token.tokens, token.checked);
        case 'blockquote': return nodes.blockquote.createAndFill(null, token.tokens.map(block).filter(Boolean));
        case 'list': {
            const items = token.items.map(item => {
                const content = item.tokens.filter(child => child.type !== 'checkbox').map(block).filter(Boolean);
                if (content[0]?.type !== nodes.paragraph) content.unshift(nodes.paragraph.create());
                if (item.task) content[0] = nodes.paragraph.create({ task: item.checked }, content[0].content);
                return nodes.list_item.create(null, content);
            });
            return (token.ordered ? nodes.ordered_list : nodes.bullet_list).create({ order: token.start || 1 }, items);
        }
        case 'table': {
            const rows = [token.header, ...token.rows].map((row, index) => nodes.table_row.create(null, row.map(cell =>
                (index ? nodes.table_cell : nodes.table_header).create({ align: cell.align }, paragraph(cell.tokens))
            )));
            return nodes.table.create(null, rows);
        }
        case 'code': return nodes.code_block.create({ language: token.lang || '' }, text(token.text));
        case 'hr': case 'writerDivider': {
            const markup = token.raw.trim();
            return nodes.divider.create({ marker: markup[0], markup });
        }
        case 'lineComment': case 'blockComment': return nodes.comment.create(null, text(token.raw));
        default: {
            const type = token.raw.trimStart().startsWith('<!--') ? nodes.comment : nodes.raw_block;
            return type.create(null, text(trimBoundary(token.raw)));
        }
    }
}

const trimBoundary = value => value.replace(/\n[\t \n]*$/, '');

export function parseMarkdown(source) {
    let offset = 0;
    let end = 0;
    const records = [];
    let tokens = lexer.lexer(source);
    if (tokens.map(token => token.raw).join('') !== source) tokens = [{ type: 'raw', raw: source }];
    for (const token of tokens) {
        const body = trimBoundary(token.raw);
        const node = block({ ...token, raw: body });
        if (node) {
            if (node.type === nodes.divider) {
                const gap = source.slice(end, offset);
                const breaks = [...gap.matchAll(/\n/g)];
                const normal = records.length ? 2 : 0;
                const start = end;
                for (let index = normal; index < breaks.length; index += 1) {
                    const blank = index ? start + breaks[index - 1].index + 1 : start;
                    records.push({ node: nodes.paragraph.create(), body: '', before: source.slice(end, blank), offset: blank, index: records.length });
                    end = blank;
                }
            }
            records.push({ node, body, before: source.slice(end, offset), offset, index: records.length });
            end = offset + body.length;
        }
        offset += token.raw.length;
    }
    const doc = nodes.doc.createAndFill(null, records.map(record => record.node));
    return { doc, source, records, trailing: source.slice(end) };
}

function escapeText(value) {
    return value.replace(/&(?=(?:#\w+|\w+);)/g, '&amp;').replace(/([\\`*_~[\]<>])/g, '\\$1');
}

function destination(value) {
    return `<${value.replace(/[<>\s\\]/g, character => encodeURIComponent(character))}>`;
}

function linkTitle(value) {
    return value ? ` "${value.replace(/["\\]/g, '\\$&')}"` : '';
}

export function markdownImage({ src, alt = '', title }) {
    return `![${escapeText(alt)}](${destination(src)}${linkTitle(title)})`;
}

function longestRun(value, marker) {
    return Math.max(0, ...Array.from(value.matchAll(new RegExp(`${marker}+`, 'g')), match => match[0].length));
}

function writeMark(mark, value, plain) {
    if (mark.type === marks.link) {
        const { raw, label, href, title } = mark.attrs;
        return raw && plain === label ? raw : `[${value}](${destination(href)}${linkTitle(title)})`;
    }
    if (mark.type === marks.underline) return `<u>${value}</u>`;
    if (mark.type === marks.inline_comment) return plain;
    if (mark.type === marks.code) {
        const fence = '`'.repeat(longestRun(plain, '`') + 1);
        const pad = /^`|`$|^ .* $/.test(plain) && /\S/.test(plain) ? ' ' : '';
        return `${fence}${pad}${plain}${pad}${fence}`;
    }
    const marker = mark.type === marks.strong ? '**' : mark.type === marks.em ? '*' : '~~';
    return value.replace(/^(\s*)(\S[\s\S]*?)(\s*)$/, (_, before, middle, after) => `${before}${marker}${middle}${marker}${after}`);
}

function writeInline(parent, inTable = false) {
    const children = [];
    parent.forEach(node => children.push(node));
    function render(from, to, depth) {
        let output = '';
        while (from < to) {
            const child = children[from];
            const mark = child.marks[depth];
            if (mark) {
                let end = from + 1;
                while (end < to && mark.eq(children[end].marks[depth] ?? {})) end += 1;
                const plain = children.slice(from, end).map(node => node.textContent).join('');
                output += writeMark(mark, render(from, end, depth + 1), plain);
                from = end;
                continue;
            }
            if (child.isText) output += escapeText(child.text);
            else if (child.type === nodes.raw_inline) output += child.attrs.source;
            else if (child.type === nodes.image) output += markdownImage(child.attrs);
            else if (child.type === nodes.break) output += inTable ? '<br>' : '  \n';
            else if (child.type === nodes.soft_break) output += inTable ? ' ' : '\n';
            from += 1;
        }
        return output;
    }
    return render(0, children.length, 0);
}

export const escapePipes = value => value.replace(/(\\*)\|/g, (_, slashes) => `${slashes}${slashes.length % 2 ? '' : '\\'}|`);

export function markdownTable(rows, alignments) {
    const line = cells => `| ${cells.map(escapePipes).join(' | ')} |`;
    const codes = { left: ':---', center: ':---:', right: '---:' };
    return [line(rows[0]), line(alignments.map(align => codes[align] || '---')), ...rows.slice(1).map(line)].join('\n');
}

function blockText(node, inList = false) {
    const childBlocks = (separator = '\n\n') => node.content.content.map(child => blockText(child)).join(separator);
    switch (node.type) {
        case nodes.paragraph: {
            const body = writeInline(node).replace(/^( {0,3})(#{1,6}(?=\s)|>|[-+](?=\s)|\d+[.)](?=\s)|\/{2}|={3,}$)/gm,
                (_, indent, marker) => `${indent}${marker.replace(/[.)]$|^\D/, '\\$&')}`);
            return node.attrs.task === null ? body : `${node.attrs.task ? (inList ? '[x] ' : '[+] ') : '[ ] '}${body}`;
        }
        case nodes.heading: return `${'#'.repeat(node.attrs.level)} ${writeInline(node)}`;
        case nodes.blockquote: return childBlocks().split('\n').map(line => line ? `> ${line}` : '>').join('\n');
        case nodes.code_block: {
            const fence = '`'.repeat(Math.max(3, longestRun(node.textContent, '`') + 1));
            return `${fence}${node.attrs.language.replace(/[\n`]/g, '')}\n${node.textContent}\n${fence}`;
        }
        case nodes.divider: return node.attrs.markup || node.attrs.marker.repeat(3);
        case nodes.comment: case nodes.raw_block: return node.textContent;
        case nodes.ordered_list: case nodes.bullet_list: {
            return node.content.content.map((item, index) => {
                const marker = node.type === nodes.ordered_list ? `${node.attrs.order + index}. ` : '- ';
                const [first, ...rest] = item.content.content;
                const body = [blockText(first, true), ...rest.map(child => blockText(child))].join('\n\n');
                return marker + body.replace(/\n(?=.)/g, `\n${' '.repeat(marker.length)}`);
            }).join('\n');
        }
        case nodes.table: {
            const rows = node.content.content.map(row => row.content.content.map(cell => cell.content.content.map(child => writeInline(child, true)).join('<br>')));
            const align = node.firstChild.content.content.map(cell => cell.attrs.align);
            return markdownTable(rows, align);
        }
        default: return childBlocks();
    }
}

export function writeMarkdown(doc, baseline) {
    return markdownLayout(doc, baseline).text;
}

export function markdownLayout(doc, baseline) {
    const { records } = baseline;
    const indexed = new Map(records.map(record => [record.node, record]));
    const children = doc.content.content;
    const sameLayout = children.length === records.length && children.every((node, index) => !indexed.has(node) || indexed.get(node).index === index);
    const equal = doc.eq(baseline.doc);
    const countNewlines = value => value.split('\n').length - 1;
    const sections = [];
    const empty = node => node?.type === nodes.paragraph && node.attrs.task === null && !node.content.size;
    const beforeDivider = new Map();
    for (let index = children.length - 2; index >= 0; index -= 1) {
        if (!empty(children[index])) continue;
        const next = children[index + 1];
        const divider = next.type === nodes.divider ? next : beforeDivider.get(index + 1);
        if (divider) beforeDivider.set(index, divider);
    }
    let previous;
    let output = records[0]?.before ?? '';
    let line = countNewlines(output) + 1;
    let at = 0;
    for (const [index, node] of children.entries()) {
        const unchanged = indexed.get(node) || (equal ? records[index] : undefined);
        const record = unchanged ?? (sameLayout ? records[index] : undefined);
        if (index) {
            const divider = beforeDivider.get(index);
            const followingRecord = divider && indexed.get(divider);
            let gap = '\n\n';
            if (record && previous && record.index === previous.index + 1) gap = record.before || '\n\n';
            else if ((divider || node.type === nodes.divider) && empty(children[index - 1])) gap = '\n';
            else if (followingRecord && previous && followingRecord.index === previous.index + 1) gap = followingRecord.before || '\n\n';
            output += gap;
            line += countNewlines(gap);
        }
        const body = unchanged ? unchanged.body : blockText(node);
        const height = countNewlines(body) + 1;
        sections.push({ node, at, line, body, height });
        output += body;
        at += node.nodeSize;
        line += height - 1;
        previous = record;
    }
    return { text: equal ? baseline.source : output + (records.length ? baseline.trailing : ''), sections };
}
