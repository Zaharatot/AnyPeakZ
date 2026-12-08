import { Schema } from 'prosemirror-model';
import { addListNodes } from 'prosemirror-schema-list';
import { tableNodes } from 'prosemirror-tables';
import { messagesFor } from './locale.cjs';

let assetBase = '';
let workspaceBase = '';

export function configureAssets(asset, root) {
    assetBase = asset;
    workspaceBase = root;
}

function imageSource(path) {
    if (/^https?:\/\//i.test(path) || /^data:image\/(?:png|jpeg|gif|webp);base64,/i.test(path)) return path;
    if (!assetBase || /^[\w+.-]+:|^[/\\]{2}/.test(path)) return undefined;
    try {
        return path.startsWith('/') ? new URL(path.slice(1), workspaceBase).href : new URL(path, assetBase).href;
    } catch {
        return undefined;
    }
}

export function safeLink(href) {
    return /^(https?:|mailto:)/i.test(href) || !/^[\w+.-]+:|^[/\\]{2}/.test(href) ? href : undefined;
}

const nodes = {
    doc: { content: 'block+' },
    paragraph: {
        content: 'inline*', group: 'block', attrs: { task: { default: null } },
        parseDOM: [{
            tag: 'p[data-task]', contentElement: '.task-text',
            getAttrs: element => ({ task: element.dataset.task === 'done' })
        }, { tag: 'p' }],
        toDOM(node) {
            if (node.attrs.task === null) return ['p', 0];
            return ['p', { class: 'task', 'data-task': node.attrs.task ? 'done' : 'open' },
                ['input', { type: 'checkbox', checked: node.attrs.task ? '' : null, contenteditable: 'false',
                    'aria-label': messagesFor(globalThis.document?.documentElement.lang).taskDone }],
                ['span', { class: 'task-text' }, 0]];
        }
    },
    heading: {
        content: 'inline*', group: 'block', defining: true, attrs: { level: { default: 1 } },
        parseDOM: Array.from({ length: 6 }, (_, index) => ({ tag: `h${index + 1}`, attrs: { level: index + 1 } })),
        toDOM: node => [`h${node.attrs.level}`, 0]
    },
    blockquote: { content: 'block+', group: 'block', defining: true, parseDOM: [{ tag: 'blockquote' }], toDOM: () => ['blockquote', 0] },
    code_block: {
        content: 'text*', marks: '', group: 'block', code: true, defining: true, attrs: { language: { default: '' } },
        parseDOM: [{ tag: 'pre', preserveWhitespace: 'full', getAttrs: el => ({ language: el.dataset.language || '' }) }],
        toDOM: node => ['pre', { 'data-language': node.attrs.language || null }, ['code', 0]]
    },
    divider: {
        content: 'text*', marks: '', group: 'block',
        attrs: { marker: { default: '-' }, markup: { default: null } },
        parseDOM: [{ tag: 'p[data-divider]', getAttrs: el => ({ marker: el.dataset.marker || '-', markup: el.dataset.divider || null }) },
            { tag: 'hr', getAttrs: el => ({ marker: el.dataset.marker || '-' }) }],
        toDOM: node => ['p', { class: 'divider', 'data-marker': node.attrs.marker, 'data-divider': node.attrs.markup || '' }, 0]
    },
    comment: {
        content: 'text*', marks: '', group: 'block', code: true, defining: true,
        parseDOM: [{ tag: 'pre.comment', preserveWhitespace: 'full' }], toDOM: () => ['pre', { class: 'comment' }, 0]
    },
    raw_block: {
        content: 'text*', marks: '', group: 'block', code: true, defining: true,
        parseDOM: [{ tag: 'pre.raw-block', preserveWhitespace: 'full' }], toDOM: () => ['pre', { class: 'raw-block' }, 0]
    },
    text: { group: 'inline' },
    break: { inline: true, group: 'inline', selectable: false, parseDOM: [{ tag: 'br' }], toDOM: () => ['br'] },
    soft_break: { inline: true, group: 'inline', selectable: false, parseDOM: [{ tag: 'br[data-soft-break]', priority: 60 }], toDOM: () => ['br', { 'data-soft-break': '' }] },
    raw_inline: {
        inline: true, group: 'inline', atom: true, attrs: { source: {} },
        parseDOM: [{ tag: 'span.raw-inline', getAttrs: el => ({ source: el.textContent }) }],
        toDOM: node => ['span', { class: 'raw-inline' }, node.attrs.source]
    },
    image: {
        inline: true, group: 'inline', draggable: true, attrs: { src: {}, alt: { default: '' }, title: { default: null } },
        parseDOM: [{ tag: 'img[src], img[data-src]', getAttrs: el => ({ src: el.dataset.src || el.getAttribute('src'), alt: el.alt, title: el.title || null }) }],
        toDOM: node => ['img', { ...node.attrs, 'data-src': node.attrs.src, src: imageSource(node.attrs.src), loading: 'lazy' }]
    },
    ...tableNodes({ tableGroup: 'block', cellContent: 'paragraph+', cellAttributes: {
        align: {
            default: null,
            getFromDOM: el => el.dataset.align || null,
            setDOMAttr: (value, attrs) => { if (value) attrs['data-align'] = value; }
        }
    } })
};

const marks = Object.fromEntries(Object.entries({ strong: 'strong', em: 'em', underline: 'u', strike: 's', code: 'code' })
    .map(([name, tag]) => [name, {
        code: name === 'code', parseDOM: [{ tag }], toDOM: () => [tag, 0]
    }]));
marks.link = {
    attrs: { href: {}, title: { default: null }, raw: { default: null }, label: { default: null } }, inclusive: false,
    parseDOM: [{ tag: 'a[href]', getAttrs: el => ({ href: el.getAttribute('href'), title: el.getAttribute('title') }) }],
    toDOM: mark => ['a', { href: safeLink(mark.attrs.href), title: mark.attrs.title || mark.attrs.href }, 0]
};
marks.inline_comment = {
    inclusive: false, parseDOM: [{ tag: 'span.inline-comment' }], toDOM: () => ['span', { class: 'inline-comment' }, 0]
};

const basic = new Schema({ nodes, marks });
export const schema = new Schema({ nodes: addListNodes(basic.spec.nodes, 'paragraph block*', 'block'), marks });
