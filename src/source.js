import { EditorState, Prec, RangeSet, StateEffect, StateField, Transaction } from '@codemirror/state';
import { Decoration, EditorView, GutterMarker, ViewPlugin, drawSelection, highlightActiveLine, keymap, lineNumberMarkers, lineNumbers } from '@codemirror/view';
import { defaultKeymap, history, historyKeymap, redo, undo } from '@codemirror/commands';
import { HighlightStyle, bracketMatching, indentOnInput, syntaxHighlighting } from '@codemirror/language';
import { search, searchKeymap } from '@codemirror/search';
import { markdown } from '@codemirror/lang-markdown';
import { parser as commonmark, GFM } from '@lezer/markdown';
import { tags } from '@lezer/highlight';
import { difference } from './text-sync.cjs';
import { markdownTable } from './markdown.js';
import { tableField } from './source-tables.js';
import { numberChip, t } from './ui.js';
import { codeHighlight, codeLanguage } from './code-languages.js';
import { colorWidgets, revealSourceHit, sourceSearchMark } from './source-tools.js';

const parser = commonmark.configure(GFM);
const highlighter = HighlightStyle.define([
    ...[tags.heading1, tags.heading2, tags.heading3, tags.heading4, tags.heading5, tags.heading6]
        .map((tag, index) => ({ tag, class: `md-h${index + 1}` })),
    { tag: tags.strong, class: 'md-strong' }, { tag: tags.emphasis, class: 'md-em' },
    { tag: tags.strikethrough, class: 'md-strike' }, { tag: [tags.link, tags.url], class: 'md-link' },
    { tag: [tags.monospace, tags.literal], class: 'md-code' }, { tag: tags.comment, class: 'md-comment' },
    { tag: [tags.processingInstruction, tags.meta], class: 'md-punctuation' },
    { tag: tags.quote, class: 'md-quote' }
]);

function extraHighlights(doc) {
    const text = doc.toString();
    const excluded = [];
    const ranges = [];
    parser.parse(text).iterate({ enter(node) {
        if (node.name === 'ListMark') ranges.push(Decoration.mark({ class: 'md-list-marker' }).range(node.from, node.to));
        if (!/^(FencedCode|CodeBlock|InlineCode|Link|Autolink|URL)$/.test(node.name)) return;
        excluded.push({ from: node.from, to: node.to });
        return false;
    } });
    const matcher = /(?:^[ \t]*(?:>[ \t]*)*\/\/[^\n]*|\/\*|<u>)/gim;
    let excludedIndex = 0;
    for (let match = matcher.exec(text); match; match = matcher.exec(text)) {
        while (excluded[excludedIndex]?.to <= match.index) excludedIndex += 1;
        if (excluded[excludedIndex]?.from <= match.index) continue;
        let to = matcher.lastIndex;
        const start = match[0];
        const underline = start.toLowerCase() === '<u>';
        if (start === '/*' || underline) {
            const close = underline ? text.toLowerCase().indexOf('</u>', to) : text.indexOf('*/', to);
            if (close < 0 && underline) continue;
            to = close < 0 ? text.length : close + (underline ? 4 : 2);
            matcher.lastIndex = to;
        }
        ranges.push(Decoration.mark({ class: underline ? 'md-underline' : 'md-comment' }).range(match.index, to));
    }
    return Decoration.set(ranges, true);
}

const studioHighlight = ViewPlugin.fromClass(class {
    constructor(view) { this.decorations = extraHighlights(view.state.doc); }
    update(update) { if (update.docChanged) this.decorations = extraHighlights(update.state.doc); }
}, { decorations: instance => instance.decorations });

const refreshMarkers = StateEffect.define();
const russianSearch = {
    Find: 'Найти', Replace: 'Заменить', next: 'Далее', previous: 'Назад', all: 'Все', 'match case': 'С учётом регистра',
    regexp: 'Регулярное выражение', 'by word': 'Слово целиком', replace: 'Заменить', 'replace all': 'Заменить всё',
    close: 'Закрыть', 'Go to line': 'Перейти к строке', go: 'Перейти', 'replaced match on line $': 'Совпадение заменено в строке $',
    'replaced $ matches': 'Заменено совпадений: $', 'current match': 'Текущее совпадение', 'on line': 'в строке',
    'Control character': 'Управляющий символ'
};
class MarkedNumber extends GutterMarker {
    constructor(line) { super(); this.line = line; }
    eq(other) { return this.line === other.line; }
    toDOM() { return numberChip(this.line, true); }
}
const markedLine = Decoration.line({ class: 'marked-source-line' });

function lineMarkers(lines) {
    function decorations(doc) {
        const positions = lines.all().filter(number => number > 0 && number <= doc.lines).sort((a, b) => a - b).map(number => doc.line(number));
        return { numbers: RangeSet.of(positions.map(line => new MarkedNumber(line.number).range(line.from))),
            backgrounds: Decoration.set(positions.map(line => markedLine.range(line.from))) };
    }
    return StateField.define({
        create: state => decorations(state.doc),
        update: (previous, transaction) => transaction.docChanged || transaction.effects.some(effect => effect.is(refreshMarkers)) ? decorations(transaction.newDoc) : previous,
        provide: field => [lineNumberMarkers.from(field, value => value.numbers), EditorView.decorations.from(field, value => value.backgrounds)]
    });
}


function listItemAt(doc, position) {
    let item = parser.parse(doc.toString()).resolveInner(position, 1);
    while (item && item.name !== 'ListItem') item = item.parent;
    return item;
}

function taskLine(view, remove) {
    const { state } = view;
    const { from, to } = state.selection.main;
    const line = state.doc.lineAt(from);
    const match = /^((?:[ \t]*>[ \t]*)*[ \t]*)([-+*]|\d+[.)])([ \t]+)(\[[ +xX]\])([ \t]*)(.*)$/.exec(line.text);
    if (!match || to > line.to) return false;
    const [, indent, marker, space, checkbox, gap, text] = match;
    const markerStart = line.from + indent.length;
    const markerEnd = line.from + indent.length + marker.length + space.length;
    const content = markerEnd + checkbox.length + gap.length;
    if (remove) {
        if (from !== to || from < markerStart || from > content || !listItemAt(state.doc, markerStart)) return false;
        view.dispatch({ changes: { from: markerEnd, to: content }, selection: { anchor: Math.min(from, markerEnd) }, userEvent: 'delete.backward' });
        return true;
    }
    if (from < content || !text.trim()) return false;
    const next = marker.replace(/^\d+/, number => String(Number(number) + 1));
    const insert = `\n${indent}${next}${space}[ ] `;
    view.dispatch({ changes: { from, to, insert }, selection: { anchor: from + insert.length }, scrollIntoView: true, userEvent: 'input' });
    return true;
}

function leaveListLine(view) {
    const { state } = view;
    const { from, to } = state.selection.main;
    const line = state.doc.lineAt(from);
    const prefix = /^((?:[ \t]*>[ \t]*)*[ \t]*)([-+*]|\d+[.)])([ \t]+)/.exec(line.text);
    if (!prefix || from !== to || from < line.from + prefix[1].length || from > line.from + prefix[0].length) return false;
    const item = listItemAt(state.doc, line.from + prefix[1].length);
    if (!item || item.getChild('ListMark')?.from !== line.from + prefix[1].length) return false;
    if (item.parent.parent?.name === 'ListItem') return indentList(view, true);

    const end = state.doc.lineAt(Math.max(line.from, item.to - 1));
    const indent = prefix[1];
    const markerWidth = prefix[2].length + prefix[3].length;
    const blankQuote = indent.match(/^(?:[ \t]*>[ \t]*)*/)[0].trimEnd();
    const blank = source => /^(?:[ \t]*>[ \t]*)*[ \t]*$/.test(source);
    const before = line.number > 1 && !blank(state.doc.line(line.number - 1).text) ? blankQuote + '\n' : '';
    const after = end.number < state.doc.lines && !blank(state.doc.line(end.number + 1).text) ? '\n' + blankQuote : '';
    let body = indent + line.text.slice(prefix[0].length);
    for (let number = line.number + 1; number <= end.number; number += 1) {
        const continuation = state.doc.line(number).text;
        body += '\n' + (continuation.startsWith(indent)
            ? indent + continuation.slice(indent.length).replace(/^[ \t]+/, value => value.slice(markerWidth)) : continuation);
    }
    view.dispatch({ changes: { from: line.from, to: end.to, insert: before + body + after },
        selection: { anchor: line.from + before.length + indent.length }, userEvent: 'delete.backward' });
    return true;
}

function indentList(view, outdent) {
    const { state } = view;
    const selected = selectionLines(state);
    if (!selected.every(line => /^\s*(?:\d+[.)]|[-+*])\s/.test(line.text))) return false;
    const line = selected[0];
    const item = listItemAt(state.doc, line.from + line.text.search(/\S/));
    const relative = item?.prevSibling?.name === 'ListItem' ? item.prevSibling : null;
    const parentItem = item?.parent?.parent?.name === 'ListItem' ? item.parent.parent : null;
    if ((!outdent && !relative) || (outdent && !parentItem)) return false;
    const ownIndent = line.text.match(/^\s*/)[0].length;
    const marker = (outdent ? parentItem : relative).getChild('ListMark');
    const insertion = marker ? Math.max(2, marker.to - marker.from + 1) : 2;
    const start = selected[0].number;
    const end = selected.at(-1).number;
    if (item && start === end) {
        const last = state.doc.lineAt(item.to).number;
        for (let number = end + 1; number <= last; number += 1) selected.push(state.doc.line(number));
    }
    const ancestorNumber = marker ? /^\d+/.exec(state.sliceDoc(marker.from, marker.to))?.[0] : undefined;
    const changes = selected.map((current, index) => {
        const whitespace = current.text.match(/^\s*/)[0];
        const trimmed = Math.min(insertion, ownIndent, whitespace.length);
        const prefix = outdent ? whitespace.slice(trimmed) : ' '.repeat(insertion) + whitespace;
        const digits = current.number <= end ? /^\d+(?=[.)]\s)/.exec(current.text.slice(whitespace.length))?.[0] : undefined;
        const number = digits && (!outdent || ancestorNumber !== undefined)
            ? String(index + 1 + (outdent ? Number(ancestorNumber) : 0)) : digits || '';
        return { from: current.from, to: current.from + whitespace.length + (digits?.length ?? 0), insert: prefix + number };
    });
    view.dispatch({ changes, userEvent: 'input' });
    return true;
}

const wrappers = {
    bold: ['**', '**'], italic: ['*', '*'], underline: ['<u>', '</u>'], strike: ['~~', '~~'], code: ['`', '`']
};

function surround(text, from, to, start, end) {
    if (from >= start.length && text.slice(from - start.length, from) === start && text.slice(to, to + end.length) === end) {
        const value = text.slice(from, to);
        return { from: from - start.length, to: to + end.length, insert: value, anchor: from - start.length, head: to - start.length };
    }
    const selected = text.slice(from, to);
    if (selected.length >= start.length + end.length && selected.startsWith(start) && selected.endsWith(end)) {
        const insert = selected.slice(start.length, selected.length - end.length);
        return { from, to, insert, anchor: from, head: from + insert.length };
    }
    return { from, to, insert: start + selected + end, anchor: from + start.length, head: to + start.length };
}

function selectionLines(state) {
    const { from, to } = state.selection.main;
    const first = state.doc.lineAt(from);
    const last = state.doc.lineAt(to > from && state.doc.lineAt(to).from === to ? to - 1 : to);
    return Array.from({ length: last.number - first.number + 1 }, (_, index) => state.doc.line(first.number + index));
}

function lineCommand(view, name, value) {
    const { state } = view;
    const lines = selectionLines(state);
    const from = lines[0].from;
    const last = lines.at(-1);
    let to = last.to;
    const indentation = line => line.match(/^[ \t]*/)[0];
    const patterns = { bullet: /^[-+*]\s+/, ordered: /^\d+[.)]\s+/, quote: /^> ?/, task: /^((?:[-+*]|\d+[.)])\s+)?\[[ +xX]\]\s*/, comment: /^\/\/ ?/ };
    const prefixes = { bullet: '- ', ordered: '1. ', quote: '> ', task: '[ ] ', comment: '// ' };
    const allActive = name in patterns && lines.every(line => patterns[name].test(line.text.trimStart()));
    const setext = /^(?: {0,3})(?:=+|-+)[ \t]*$/;
    const headingPattern = /^#{1,6}(?:[ \t]+|$)/;
    if (name === 'heading' && value) {
        const blocks = lines.filter((line, index) => !index || !setext.test(line.text) || !lines[index - 1].text.trim());
        if (blocks.length && blocks.every(line => sourceHeading(line, state.doc) === value)) value = 0;
    }
    const transformed = lines.map((line, index) => {
        const indent = indentation(line.text);
        let body = line.text.slice(indent.length);
        if (name === 'heading') {
            if (index && setext.test(line.text) && lines[index - 1].text.trim()) return null;
            if (headingPattern.test(body)) body = body.replace(headingPattern, '').replace(/[ \t]+#+[ \t]*$/, '');
            return `${indent}${value ? '#'.repeat(value) + ' ' : ''}${body}`;
        }
        if (allActive) return indent + body.replace(patterns[name], name === 'task' ? '$1' : '');
        if (name === 'task' && (patterns.bullet.test(body) || patterns.ordered.test(body))) {
            return indent + body.replace(/^(\S+\s+)/, '$1[ ] ');
        }
        if (name === 'bullet' || name === 'ordered') body = body.replace(patterns.bullet, '').replace(patterns.ordered, '');
        if (patterns[name].test(body)) return line.text;
        return indent + (name === 'ordered' ? `${index + 1}. ` : prefixes[name]) + body;
    }).filter(line => line !== null);
    if (name === 'heading' && last.number < state.doc.lines && last.text.trim() && setext.test(state.doc.line(last.number + 1).text)) {
        to = state.doc.line(last.number + 1).to;
    }
    const insert = transformed.join('\n');
    let cursor = state.selection.main.head;
    if (lines.length === 1) cursor = Math.max(from, Math.min(from + insert.length, cursor + insert.length - last.length));
    else cursor = from + insert.length;
    const selection = state.selection.main;
    view.dispatch({ changes: { from, to, insert }, selection: selection.empty ? { anchor: cursor }
        : { anchor: selection.anchor <= selection.head ? from : from + insert.length, head: selection.anchor <= selection.head ? from + insert.length : from }, userEvent: 'input' });
}

function insertBlock(view, body, markerOffset = body.length) {
    const { state } = view;
    const { from, to } = state.selection.main;
    const first = state.doc.lineAt(from);
    const last = state.doc.lineAt(to);
    const replace = from !== to || !last.text.trim();
    const start = replace ? (from === to ? first.from : from) : last.to;
    const end = replace ? (from === to ? last.to : to) : last.to;
    const before = state.doc.sliceString(Math.max(0, start - 2), start);
    const after = state.doc.sliceString(end, Math.min(state.doc.length, end + 2));
    const leading = start && !before.endsWith('\n\n') ? (before.endsWith('\n') ? '\n' : '\n\n') : '';
    const trailing = after.startsWith('\n\n') ? '' : after.startsWith('\n') ? '\n' : '\n\n';
    view.dispatch({ changes: { from: start, to: end, insert: leading + body + trailing },
        selection: { anchor: start + leading.length + markerOffset }, scrollIntoView: true, userEvent: 'input' });
}

function sourceHeading(line, doc) {
    const atx = /^\s{0,3}(#{1,6})(?:[ \t]+|$)/.exec(line.text);
    if (atx) return atx[1].length;
    if (line.text.trim() && line.number < doc.lines) {
        const next = /^ {0,3}(=+|-+)[ \t]*$/.exec(doc.line(line.number + 1).text);
        if (next) return next[1][0] === '=' ? 1 : 2;
    }
    return 0;
}

export function createSource(parent, initial, changed, nonce, lines) {
    let replacing = false;
    let frame;
    const measureGutters = new Map();
    const view = new EditorView({ parent, state: EditorState.create({ doc: initial, extensions: [
        EditorView.cspNonce.of(nonce), EditorView.lineWrapping,
        EditorState.phrases.of(document.documentElement.lang === 'ru' ? russianSearch : {}),
        EditorView.contentAttributes.of({ 'aria-label': t.sourceText, spellcheck: 'false' }),
        lineNumbers({ domEventHandlers: { mousedown(editor, block, event) {
            if (event.button !== 0 || !event.target.textContent.trim() || event.target.closest('.table-gutter')) return false;
            lines.toggle(editor.state.doc.lineAt(block.from).number);
            return true;
        } } }), lineMarkers(lines), highlightActiveLine(), drawSelection(), history(), search({ top: true }),
        indentOnInput(), bracketMatching(), Prec.highest(keymap.of([{ key: 'Enter', run: editor => taskLine(editor, false) },
            { key: 'Backspace', run: editor => taskLine(editor, true) || leaveListLine(editor) },
            { key: 'Tab', run: editor => indentList(editor, false) }, { key: 'Shift-Tab', run: editor => indentList(editor, true) }])),
        markdown({ extensions: GFM, codeLanguages: codeLanguage }), syntaxHighlighting(highlighter), syntaxHighlighting(codeHighlight), studioHighlight,
        colorWidgets, sourceSearchMark, tableField(parser, highlighter, lines, measureGutters),
        keymap.of([...searchKeymap, ...defaultKeymap, ...historyKeymap]),
        EditorView.updateListener.of(update => {
            if (!replacing && (update.docChanged || update.selectionSet)) changed(update.state.doc.toString(), update.docChanged);
        })
    ] }) });
    const refreshTableGutters = () => { for (const update of measureGutters.values()) update(); };
    view.dom.addEventListener('table-row-visibility', refreshTableGutters);
    const command = (name, value, target) => {
        const { state } = view;
        const { from, to } = state.selection.main;
        const linkEnding = name === 'link' ? `](<${value.replace(/[<>\s\\]/g, character => encodeURIComponent(character))}>)` : '';
        const pair = wrappers[name] || (name === 'link' ? ['[', linkEnding] : undefined);
        if (target?.classList.contains('source-cell') && pair) {
            const change = surround(target.value, target.selectionStart, target.selectionEnd, ...pair);
            target.setRangeText(change.insert, change.from, change.to);
            target.setSelectionRange(change.anchor, change.head);
            target.dispatchEvent(new Event('input'));
            target.focus();
            return;
        }
        if (target?.classList.contains('source-cell') && name !== 'undo' && name !== 'redo') return;
        if (pair) {
            const change = surround(state.doc.toString(), from, to, ...pair);
            view.dispatch({ changes: { from: change.from, to: change.to, insert: change.insert },
                selection: { anchor: change.anchor, head: change.head }, userEvent: 'input' });
        } else if (['heading', 'bullet', 'ordered', 'quote', 'task', 'comment'].includes(name)) lineCommand(view, name, value);
        else if (name === 'table') {
            insertBlock(view, markdownTable([[`${t.column} 1`, `${t.column} 2`], ['', '']], [null, null]));
            requestAnimationFrame(() => {
                const tables = [...view.dom.querySelectorAll('.source-table')];
                const table = tables.reverse().find(element => Number(element.dataset.start) < view.state.selection.main.head);
                table?.querySelector('input')?.focus();
            });
        } else if (name === 'divider') insertBlock(view, '---');
        else if (name === 'codeBlock') {
            const selected = state.sliceDoc(from, to);
            const fence = '`'.repeat(Math.max(3, ...[...selected.matchAll(/`+/g)].map(match => match[0].length + 1)));
            insertBlock(view, `${fence}\n${selected}\n${fence}`, fence.length + 1);
        } else if (name === 'undo' || name === 'redo') (name === 'undo' ? undo : redo)(view);
        if (!target?.classList.contains('source-cell')) view.focus();
    };
    return {
        command, focus: () => view.focus(),
        reveal(hit) {
            view.dom.querySelector('.search-active-cell')?.classList.remove('search-active-cell');
            revealSourceHit(view, hit);
            if (!hit) return;
            requestAnimationFrame(() => {
                for (const table of view.dom.querySelectorAll('.source-table')) {
                    const model = table.tableModel;
                    if (model.spec.from > hit.from || model.spec.to < hit.to) continue;
                    for (const [row, cells] of model.spec.rows.entries()) {
                        const column = cells.findIndex(cell => cell && cell.from < hit.to && cell.to > hit.from);
                        if (column < 0) continue;
                        const element = model.inputs[row][column].cell;
                        element.classList.add('search-active-cell');
                        element.scrollIntoView({ block: 'center', inline: 'nearest' });
                    }
                }
            });
        },
        destroy() { cancelAnimationFrame(frame); view.destroy(); },
        refreshLines() {
            if (frame) return;
            frame = requestAnimationFrame(() => {
                frame = undefined;
                view.dispatch({ effects: refreshMarkers.of(null) });
                for (const table of view.dom.querySelectorAll('.source-table')) table.tableModel.edges.refresh();
                refreshTableGutters();
            });
        },
        replace(value) {
            const before = view.state.doc.toString();
            if (before === value) return;
            replacing = true;
            view.dispatch({ changes: difference(before, value), annotations: Transaction.addToHistory.of(false) });
            replacing = false;
        },
        heading: () => sourceHeading(view.state.doc.lineAt(view.state.selection.main.head), view.state.doc),
        active: () => false,
        headings() {
            const result = [];
            const text = view.state.doc.toString();
            parser.parse(text).iterate({ enter(node) {
                const match = /^(?:ATX|Setext)Heading([1-6])$/.exec(node.name);
                if (match) result.push({ at: node.from, line: view.state.doc.lineAt(node.from).number, level: Number(match[1]),
                    label: text.slice(node.from, node.to).split('\n')[0].replace(/^#+\s*|\s+#+$/g, '') });
            } });
            return result;
        },
        jump(at) {
            view.dispatch({ selection: { anchor: at }, effects: EditorView.scrollIntoView(at, { y: 'center' }) });
            view.focus();
        }
    };
}
