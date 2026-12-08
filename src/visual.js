import { DOMSerializer, Fragment, Slice } from 'prosemirror-model';
import { EditorState, Plugin, PluginKey, Selection, TextSelection } from 'prosemirror-state';
import { Decoration, DecorationSet, EditorView } from 'prosemirror-view';
import { baseKeymap, chainCommands, exitCode, lift, setBlockType, splitBlockAs, toggleMark, wrapIn } from 'prosemirror-commands';
import { history, redo, undo } from 'prosemirror-history';
import { keymap } from 'prosemirror-keymap';
import { InputRule, inputRules, textblockTypeInputRule, undoInputRule, wrappingInputRule } from 'prosemirror-inputrules';
import { liftListItem, sinkListItem, splitListItem, wrapInList } from 'prosemirror-schema-list';
import { addColumn, addRow, findTable, goToNextCell, TableMap, TableView, tableEditing } from 'prosemirror-tables';
import { schema } from './schema.js';
import { markdownLayout, parseMarkdown } from './markdown.js';
import { tableEdges } from './table-controls.js';
import { t } from './ui.js';
import { codeHighlight, codeLanguage, languagePicker } from './code-languages.js';
import { highlightTree } from '@lezer/highlight';
import { visualLineBox, visualLocations, visualRuler } from './visual-lines.js';
import { colorPicker, hexColors } from './colors.js';
import { searchPattern } from './search-text.js';
import { sortTableRows } from './column-controls.js';

const { nodes, marks } = schema;
const formats = { bold: marks.strong, italic: marks.em, underline: marks.underline, strike: marks.strike, code: marks.code };

function depthOf({ $from }, type) {
    for (let depth = $from.depth; depth > 0; depth -= 1) {
        if ($from.node(depth).type === type) return depth;
    }
    return 0;
}

function markActive(state, mark) {
    return state.selection.empty
        ? Boolean(mark.isInSet(state.storedMarks || state.selection.$from.marks()))
        : state.doc.rangeHasMark(state.selection.from, state.selection.to, mark);
}

function toggleList(type) {
    return (state, dispatch) => {
        const { selection } = state;
        if (depthOf(selection, type)) return liftListItem(nodes.list_item)(state, dispatch);
        const other = type === nodes.bullet_list ? nodes.ordered_list : nodes.bullet_list;
        const depth = depthOf(selection, other);
        if (!depth) {
            let split;
            if (!selection.empty) {
                batchBlockFormat(state, transaction => { if (!transaction.doc.eq(state.doc)) split = transaction; },
                    block => block.type === nodes.paragraph, () => false, (block, content) => block.copy(content));
            }
            if (!split) return wrapInList(type)(state, dispatch);
            return wrapInList(type)(state.apply(split), wrapped => {
                for (const step of wrapped.steps) split.step(step);
                split.setSelection(Selection.fromJSON(split.doc, wrapped.selection.toJSON()));
                dispatch?.(split.scrollIntoView());
            });
        }
        dispatch?.(state.tr.setNodeMarkup(selection.$from.before(depth), type));
        return true;
    };
}

function logicalLines(block, at, selection) {
    const result = [];
    let start = 0;
    let separator;
    const push = end => {
        const from = at + 1 + start;
        const to = at + 1 + end;
        const selected = selection.empty ? selection.from >= from && selection.from <= to
            : selection.to > from && selection.from <= to;
        result.push({ content: block.content.cut(start, end), separator, start, selected });
    };
    block.forEach((child, offset) => {
        if (child.type !== nodes.soft_break && child.type !== nodes.break) return;
        push(offset);
        start = offset + child.nodeSize;
        separator = child;
    });
    push(block.content.size);
    return result;
}

function batchBlockFormat(state, dispatch, accepts, active, blockFor) {
    const { doc, selection } = state;
    const blocks = [];
    const collect = (block, at, parent, index) => {
        if (!block.isTextblock) return;
        if (accepts(block) && !findTable(doc.resolve(at + 1))) {
            blocks.push({ block, at, parent, index, lines: logicalLines(block, at, selection) });
        }
        return false;
    };
    if (selection.empty && selection.$from.depth > 0) {
        const { $from } = selection;
        collect($from.parent, $from.before(), $from.node(-1), $from.index(-1));
    } else {
        doc.nodesBetween(selection.from, selection.to, collect);
    }
    const selected = blocks.filter(entry => entry.lines.some(line => line.selected));
    if (!selected.length) return false;
    const reset = selected.every(({ block }) => active(block));
    const transaction = state.tr;
    let { anchor, head } = selection;
    for (const { block, at, parent, index, lines } of selected.reverse()) {
        const output = [];
        const boundaries = [];
        let previousSelected;
        for (const line of lines) {
            if (previousSelected === false && !line.selected) {
                const last = output.pop();
                output.push(last.copy(last.content.append(Fragment.from(line.separator)).append(line.content)));
            } else {
                if (output.length) boundaries.push(at + 1 + line.start);
                output.push(line.selected ? blockFor(block, line.content, reset) : block.copy(line.content));
            }
            previousSelected = line.selected;
        }
        const contents = Fragment.from(output);
        if (!parent.canReplace(index, index + 1, contents)) continue;
        if (output.length === 1 && output[0].eq(block)) continue;
        transaction.replaceWith(at, at + block.nodeSize, contents);
        const map = point => point >= at + block.nodeSize ? point + contents.size - block.nodeSize
            : point + boundaries.filter(boundary => boundary <= point).length;
        anchor = map(anchor);
        head = map(head);
    }
    if (!transaction.docChanged) return false;
    dispatch?.(transaction.setSelection(TextSelection.between(transaction.doc.resolve(anchor), transaction.doc.resolve(head))));
    return true;
}

function task(state, dispatch) {
    return batchBlockFormat(state, dispatch, block => block.type === nodes.paragraph, block => block.attrs.task !== null,
        (block, content, reset) => nodes.paragraph.create({ task: reset ? null : block.attrs.task ?? false }, content));
}

function headingCommand(level, state, dispatch) {
    return batchBlockFormat(state, dispatch, block => block.type === nodes.paragraph || block.type === nodes.heading,
        block => level && block.type === nodes.heading && block.attrs.level === level,
        (_block, content, reset) => level && !reset ? nodes.heading.create({ level }, content) : nodes.paragraph.create(null, content));
}

function insertBlock(state, dispatch, node) {
    const transaction = state.tr;
    if (state.selection.empty && state.selection.$from.depth === 1 && state.selection.$from.parent.content.size) {
        transaction.insert(state.selection.$from.after(), node);
    } else {
        transaction.replaceSelectionWith(node);
    }
    const index = transaction.doc.childCount - 1;
    if (transaction.doc.child(index).type !== nodes.paragraph) transaction.insert(transaction.doc.content.size, nodes.paragraph.create());
    let start = transaction.selection.to;
    transaction.doc.descendants((child, at) => {
        if (child === node) start = node.type === nodes.table ? at + 4 : at + node.nodeSize;
        return child !== node;
    });
    transaction.setSelection(TextSelection.near(transaction.doc.resolve(start), 1));
    dispatch?.(transaction.scrollIntoView());
    return true;
}

function newTable() {
    const createRow = (type, labels) => nodes.table_row.create(null, labels.map(label =>
        type.create(null, nodes.paragraph.create(null, label ? schema.text(label) : null))
    ));
    return nodes.table.create(null, [createRow(nodes.table_header, [`${t.column} 1`, `${t.column} 2`]), createRow(nodes.table_cell, ['', ''])]);
}

function comment(state, dispatch) {
    const { $from, from, to, empty } = state.selection;
    if ($from.parent.type === nodes.comment) {
        const value = $from.parent.textContent.replace(/^([ \t]*)\/\/ ?|^([ \t]*)\/\*\s*|\s*\*\/$/g, '$1$2');
        const content = value.split('\n').flatMap((line, index) => [
            ...(index ? [nodes.soft_break.create()] : []), ...(line ? [schema.text(line)] : [])
        ]);
        dispatch?.(state.tr.replaceWith($from.before(), $from.after(), nodes.paragraph.create(null, content)));
        return true;
    }
    if (!empty && $from.sameParent(state.selection.$to)) {
        const value = state.doc.textBetween(from, to, '\n', ' ');
        const body = value.startsWith('/*') && value.endsWith('*/') ? value.slice(2, -2).trim() : `/* ${value} */`;
        if (body && dispatch) {
            const text = schema.text(body, body.startsWith('/*') ? [marks.inline_comment.create()] : []);
            const transaction = state.tr.replaceWith(from, to, text);
            dispatch(transaction.setSelection(TextSelection.create(transaction.doc, from, from + text.nodeSize)));
        }
        return true;
    }
    if (!$from.depth || findTable($from)) return false;
    const original = empty ? $from.parent.textContent : state.doc.textBetween(from, to, '\n', ' ');
    const value = empty ? `// ${original}` : `/*\n${original}\n*/`;
    const transaction = state.tr.replaceWith($from.before(), state.selection.$to.after(), nodes.comment.create(null, schema.text(value)));
    dispatch?.(transaction.setSelection(TextSelection.near(transaction.doc.resolve($from.before() + 1 + value.length))));
    return true;
}

const blockCommands = {
    bullet: toggleList(nodes.bullet_list), ordered: toggleList(nodes.ordered_list), task,
    quote: (state, dispatch) => (depthOf(state.selection, nodes.blockquote) ? lift : wrapIn(nodes.blockquote))(state, dispatch),
    divider: (state, dispatch) => insertBlock(state, dispatch, nodes.divider.create()),
    codeBlock: (state, dispatch) => setBlockType(depthOf(state.selection, nodes.code_block) ? nodes.paragraph : nodes.code_block)(state, dispatch),
    table: (state, dispatch) => findTable(state.selection.$from) ? false : insertBlock(state, dispatch, newTable()),
    comment, undo, redo
};

function markRule(pattern, mark) {
    return new InputRule(pattern, (state, match, from) =>
        state.tr.replaceWith(from, state.selection.to, schema.text(match[1], [mark.create()])).removeStoredMark(mark), { inCodeMark: false });
}

function splitTask(state, dispatch) {
    const paragraph = state.selection.$from.parent;
    if (paragraph.type !== nodes.paragraph || paragraph.attrs.task === null) return false;
    return (paragraph.content.size
        ? splitBlockAs(() => ({ type: nodes.paragraph, attrs: { task: false } }))
        : setBlockType(nodes.paragraph))(state, dispatch);
}

const splitList = splitListItem(nodes.list_item);
const liftList = liftListItem(nodes.list_item);

function splitTaskItem(state, dispatch) {
    const { $from } = state.selection;
    if ($from.depth < 2 || $from.node(-1).type !== nodes.list_item || $from.parent.attrs.task == null) return false;
    return splitList(state, dispatch && (transaction => {
        const { $from: next } = transaction.selection;
        if (next.parent.type === nodes.paragraph) transaction.setNodeMarkup(next.before(), null, { task: false });
        dispatch(transaction);
    }));
}

function listBackspace(state, dispatch) {
    const { $from, empty } = state.selection;
    if (!empty || $from.parentOffset || $from.depth < 2 || $from.node(-1).type !== nodes.list_item || $from.index(-1) !== 0) return false;
    if ($from.parent.attrs.task != null) {
        dispatch?.(state.tr.setNodeMarkup($from.before(), null, { task: null }));
        return true;
    }
    const list = $from.node(-2);
    if (list.type !== nodes.ordered_list || $from.depth < 3 || $from.node(-3).type === nodes.list_item) return liftList(state, dispatch);

    // Keep the original numbers of the items on either side of the lifted paragraph.
    const at = $from.before(-2);
    const item = $from.node(-1);
    const itemOffset = $from.before(-1) - at - 1;
    const earlier = list.content.cut(0, itemOffset);
    const later = list.content.cut(itemOffset + item.nodeSize);
    const left = earlier.size ? list.copy(earlier) : null;
    const right = later.size ? list.type.create({ ...list.attrs, order: list.attrs.order + earlier.childCount + 1 }, later) : null;
    const blocks = Fragment.from([left, ...item.content.content, right].filter(Boolean));
    const parentIndex = $from.index(-3);
    if (!$from.node(-3).canReplace(parentIndex, parentIndex + 1, blocks)) return liftList(state, dispatch);
    const tr = state.tr.replaceWith(at, at + list.nodeSize, blocks);
    dispatch?.(tr.setSelection(TextSelection.create(tr.doc, at + (left?.nodeSize || 0) + 1)).scrollIntoView());
    return true;
}

function codeDecorations(doc) {
    const ranges = [];
    doc.descendants((node, at) => {
        if (node.type !== nodes.code_block) return;
        const language = codeLanguage(node.attrs.language);
        if (!language) return false;
        const code = node.textContent;
        highlightTree(language.parser.parse(code), codeHighlight, (from, to, classes) => {
            ranges.push(Decoration.inline(at + from + 1, at + to + 1, { class: classes }));
        });
        return false;
    });
    return DecorationSet.create(doc, ranges);
}

const codeColors = new Plugin({ state: {
    init: (_, state) => codeDecorations(state.doc),
    apply: (transaction, previous) => transaction.docChanged ? codeDecorations(transaction.doc) : previous
}, props: {
    decorations(state) { return this.getState(state); }
} });

function visualDetails(doc) {
    const decorations = [];
    function walk(node, at, ancestorNumbers = []) {
        if (node.isText) {
            for (const match of hexColors(node.text)) {
                const color = match[0];
                const pos = at + match.index;
                decorations.push(Decoration.widget(pos, (view, getPos) => colorPicker(color, replacement => {
                    const from = getPos();
                    if (from != null && view.state.doc.textBetween(from, from + color.length) === color) {
                        view.dispatch(view.state.tr.insertText(replacement, from, from + color.length));
                    }
                }, t.chooseColor), { side: -1, key: 'color-' + color, stopEvent: () => true }));
            }
            return;
        }
        node.forEach((child, offset, index) => {
            const pos = at + offset + 1;
            if (node.type !== nodes.ordered_list) { walk(child, pos, ancestorNumbers); return; }
            const numbers = [...ancestorNumbers, node.attrs.order + index];
            decorations.push(Decoration.node(pos, pos + child.nodeSize, { 'data-list-number': numbers.join('.') + (numbers.length === 1 ? '.' : '') }));
            walk(child, pos, numbers);
        });
    }
    walk(doc, -1);
    return DecorationSet.create(doc, decorations);
}

const visualDetailsPlugin = new Plugin({ state: {
    init: (_, state) => visualDetails(state.doc),
    apply: (transaction, previous) => transaction.docChanged ? visualDetails(transaction.doc) : previous
}, props: { decorations(state) { return this.getState(state); } } });

const revealedHit = new PluginKey('revealedHit');
const revealColors = new Plugin({ key: revealedHit, state: {
    init: () => DecorationSet.empty,
    apply(transaction, previous) {
        const hit = transaction.getMeta(revealedHit);
        if (hit === false) return DecorationSet.empty;
        if (!hit) return previous.map(transaction.mapping, transaction.doc);
        return DecorationSet.create(transaction.doc, [
            hit.block ? Decoration.node(hit.from, hit.to, { class: 'search-active-block' })
                : Decoration.inline(hit.from, hit.to, { class: 'search-active-text' })
        ]);
    }
}, props: { decorations(state) { return this.getState(state); } } });

function dividerOnEnter(state, dispatch) {
    const { $from, empty } = state.selection;
    const value = $from.parent.textContent;
    if (!empty || $from.parent.type !== nodes.paragraph || $from.parent.attrs.task !== null || !/^([-*_=])(?:[ \t]*\1){2,}[ \t]*$/.test(value)) return false;
    const index = $from.index(-1);
    if (!$from.node(-1).canReplaceWith(index, index + 1, nodes.divider)) return false;
    const from = $from.before();
    const divider = nodes.divider.create({ marker: value[0], markup: value.trimEnd() });
    const transaction = state.tr.replaceWith(from, $from.after(), [divider, nodes.paragraph.create()]);
    dispatch?.(transaction.setSelection(TextSelection.create(transaction.doc, from + divider.nodeSize + 1)).scrollIntoView());
    return true;
}

function moveDividerDown(state, dispatch) {
    const { $from, empty } = state.selection;
    if (!empty || $from.parent.type !== nodes.divider) return false;
    const paragraph = nodes.paragraph.create();
    const at = $from.before();
    const transaction = state.tr.insert(at, paragraph);
    dispatch?.(transaction.setSelection(TextSelection.create(transaction.doc, at + paragraph.nodeSize + 1)).scrollIntoView());
    return true;
}

function deleteDivider(direction) {
    return (state, dispatch) => {
        const { $from, empty } = state.selection;
        if (!empty || $from.parent.type !== nodes.divider) return false;
        const at = $from.before();
        const end = $from.after();
        const transaction = state.tr.deleteRange(at, end);
        const position = Math.min(at, transaction.doc.content.size);
        dispatch?.(transaction.setSelection(TextSelection.near(transaction.doc.resolve(position), direction)).scrollIntoView());
        return true;
    };
}

const dividerContent = new Plugin({ appendTransaction(transactions, _, state) {
    if (!transactions.some(transaction => transaction.docChanged)) return null;
    const tr = state.tr;
    state.doc.descendants((node, at) => {
        if (node.type === nodes.divider && node.content.size) tr.setNodeMarkup(at, nodes.paragraph);
    });
    return tr.docChanged ? tr : null;
} });

function commentEnter(state, dispatch) {
    const { parent } = state.selection.$from;
    return parent.type === nodes.comment && (/^\s*\/\//.test(parent.textContent) || /\*\/\s*$/.test(parent.textContent))
        ? exitCode(state, dispatch) : false;
}

function plugins() {
    const rules = [
        textblockTypeInputRule(/^(#{1,6}) $/, nodes.heading, match => ({ level: match[1].length })),
        textblockTypeInputRule(/^\[([ +xX])\] $/, nodes.paragraph, match => ({ task: match[1] !== ' ' })),
        textblockTypeInputRule(/^```([\w+-]*) $/, nodes.code_block, match => ({ language: match[1] })),
        wrappingInputRule(/^> $/, nodes.blockquote), wrappingInputRule(/^[-+*] $/, nodes.bullet_list),
        wrappingInputRule(/^(\d+)\. $/, nodes.ordered_list, match => ({ order: Number(match[1]) })),
        markRule(/\*\*([^*\n]+)\*\*$/, marks.strong), markRule(/(?<!\*)\*([^*\n]+)\*$/, marks.em),
        markRule(/~~([^~\n]+)~~$/, marks.strike), markRule(/`([^`\n]+)`$/, marks.code),
        markRule(/(\/\*[^\n]*?\*\/)$/, marks.inline_comment),
        new InputRule(/^\/(\/|\*) $/, (state, match, from, to) => state.tr.insertText(match[0], from, to).setBlockType(from, from, nodes.comment))
    ];
    return [history(), codeColors, visualDetailsPlugin, revealColors, dividerContent, inputRules({ rules }), keymap({
        Enter: chainCommands(moveDividerDown, dividerOnEnter, commentEnter, splitTaskItem, splitList, splitTask),
        'Shift-Enter': chainCommands(moveDividerDown, (state, dispatch) => { dispatch?.(state.tr.replaceSelectionWith(nodes.break.create())); return true; }),
        'Mod-Enter': exitCode, Backspace: chainCommands(deleteDivider(-1), listBackspace, undoInputRule),
        Delete: deleteDivider(1),
        Tab: chainCommands(goToNextCell(1), sinkListItem(nodes.list_item)),
        'Shift-Tab': chainCommands(goToNextCell(-1), liftListItem(nodes.list_item))
    }), keymap(baseKeymap), tableEditing()];
}

class EditableTable extends TableView {
    constructor(node, view, getPos) {
        super(node, 110);
        this.dom.classList.add('table-card');
        const apply = (command, axis, index) => {
            const pos = getPos();
            if (typeof pos !== 'number') return;
            const table = view.state.doc.nodeAt(pos);
            if (!table) return;
            const tableStart = pos + 1;
            const transaction = command(view.state.tr, { tableStart, table, map: TableMap.get(table) }, index + 1);
            const next = TableMap.get(transaction.doc.nodeAt(pos));
            const target = axis === 'row' ? (index + 1) * next.width : index + 1;
            transaction.setSelection(TextSelection.near(transaction.doc.resolve(tableStart + next.map[target] + 1)));
            view.dispatch(transaction.scrollIntoView());
            view.focus();
        };
        this.edges = tableEdges(this.dom, this.table, index => apply(addRow, 'row', index), index => apply(addColumn, 'column', index),
            {
                sort(column, direction) {
                    const pos = getPos();
                    const table = typeof pos === 'number' && view.state.doc.nodeAt(pos);
                    if (!table || table.childCount < 3) return;
                    const rows = [];
                    table.forEach((row, offset, index) => { if (index) rows.push(row); });
                    const ordered = sortTableRows(rows.slice(), { field: column, direction }, (row, key) => row.maybeChild(key)?.textContent);
                    if (ordered.every((row, index) => row === rows[index])) return;
                    view.dispatch(view.state.tr.replaceWith(pos + 1, pos + table.nodeSize - 1, Fragment.fromArray([table.firstChild, ...ordered])));
                }
            });
    }

    update(node) {
        if (!super.update(node)) return false;
        // ProseMirror reconciles the row DOM after the table's update hook.
        queueMicrotask(() => { if (this.dom.isConnected) this.edges.refresh(); });
        return true;
    }

    stopEvent(event) { return this.edges.contains(event.target); }
    ignoreMutation(record) {
        return this.edges.contains(record.target) || super.ignoreMutation(record);
    }
    destroy() { this.edges.destroy(); }
}

class CodeBlockView {
    constructor(node, view, getPos) {
        this.dom = document.createElement('div');
        this.dom.className = 'code-shell';
        const pre = document.createElement('pre');
        this.contentDOM = document.createElement('code');
        pre.append(this.contentDOM);
        this.dom.append(pre);
        this.change = language => {
            const pos = getPos();
            if (typeof pos !== 'number') return;
            view.dispatch(view.state.tr.setNodeMarkup(pos, undefined, { language }));
        };
        this.update(node);
    }

    update(node) {
        if (node.type !== nodes.code_block) return false;
        if (node.attrs.language === this.language) return true;
        this.language = node.attrs.language;
        const picker = languagePicker(this.language, this.change);
        if (this.picker) this.picker.replaceWith(picker);
        else this.dom.append(picker);
        this.picker = picker;
        return true;
    }

    stopEvent(event) { return this.picker.contains(event.target); }
    ignoreMutation(record) { return record.type !== 'selection' && !this.contentDOM.contains(record.target); }
}

export function createVisual(parent, initial, changed, openLink, lines, previewImage) {
    let baseline = parseMarkdown(initial);
    let current = initial;
    let positions = visualLocations(markdownLayout(baseline.doc, baseline));
    const shell = document.createElement('div');
    shell.className = 'visual-shell';
    parent.append(shell);
    const createState = doc => EditorState.create({ doc, plugins: plugins() });
    const pendingPreviews = new Map();
    const view = new EditorView(shell, {
        state: createState(baseline.doc),
        attributes: { role: 'textbox', 'aria-label': t.visualText, 'aria-multiline': 'true' },
        nodeViews: {
            table: (node, editor, getPos) => new EditableTable(node, editor, getPos),
            table_row() {
                const row = document.createElement('tr');
                return { dom: row, contentDOM: row, ignoreMutation(record) {
                    return record.type === 'attributes' && record.attributeName === 'hidden';
                } };
            },
            code_block: (node, editor, getPos) => new CodeBlockView(node, editor, getPos),
            image(node) {
                const { dom } = DOMSerializer.renderSpec(document, nodes.image.spec.toDOM(node));
                const path = node.attrs.src;
                const loadPreview = () => {
                    if (!pendingPreviews.has(path)) pendingPreviews.set(path, previewImage(path).finally(() => pendingPreviews.delete(path)));
                    void pendingPreviews.get(path).then(source => { if (source && dom.isConnected) dom.src = source; });
                };
                if (!dom.hasAttribute('src')) loadPreview();
                else if (!/^(?:https?:|data:)/i.test(path)) dom.addEventListener('error', loadPreview, { once: true });
                return { dom };
            }
        },
        clipboardTextParser(text, context) {
            const { doc } = parseMarkdown(text);
            if (doc.childCount === 1 && doc.firstChild.type === nodes.paragraph && !text.includes('\n')) return null;
            const closed = Boolean(findTable(context));
            return closed ? new Slice(Fragment.from(nodes.paragraph.create(null, schema.text(text.replace(/\n/g, ' ')))), 1, 1) : Slice.maxOpen(doc.content);
        },
        handleClickOn(editor, _pos, node, nodePos, _event, direct) {
            if (!direct || node.type !== nodes.divider) return false;
            editor.dispatch(editor.state.tr.setSelection(TextSelection.create(editor.state.doc, nodePos + 1)));
            return true;
        },
        handleDOMEvents: {
            change(editor, event) {
                if (!event.target.matches('.task > input')) return false;
                const position = editor.posAtDOM(event.target.nextElementSibling, 0) - 1;
                editor.dispatch(editor.state.tr.setNodeMarkup(position, null, { task: event.target.checked }));
                return true;
            },
            click(_editor, event) {
                const anchor = event.target.closest('a[href]');
                if (!anchor) return false;
                event.preventDefault();
                if (event.ctrlKey || event.metaKey) openLink(anchor.getAttribute('href'));
                return true;
            }
        },
        dispatchTransaction(transaction) {
            view.updateState(view.state.apply(transaction));
            if (transaction.docChanged) {
                const layout = markdownLayout(view.state.doc, baseline);
                current = layout.text;
                positions = visualLocations(layout);
                ruler.refresh();
            }
            changed(current, transaction.docChanged);
        }
    });
    const ruler = visualRuler(shell, view, () => positions, lines);
    shell.addEventListener('table-row-visibility', ruler.refresh);
    const command = (name, value) => {
        const state = view.state;
        if (name === 'link') {
            const { from, to, empty } = state.selection;
            const mark = marks.link.create({ href: value });
            const transaction = empty ? state.tr.insert(from, schema.text(value, [mark])) : state.tr.addMark(from, to, mark);
            view.dispatch(transaction);
        } else if (name === 'image') {
            view.dispatch(state.tr.replaceSelectionWith(nodes.image.create(value), false).scrollIntoView());
        } else {
            const action = name === 'heading' ? headingCommand.bind(null, value)
                : formats[name] ? toggleMark(formats[name]) : blockCommands[name];
            action?.(state, view.dispatch, view);
        }
        view.focus();
    };
    return {
        command, focus: () => view.focus(), refreshLines: ruler.refresh,
        scrollAnchor() {
            if (!parent.scrollTop) return { line: 1, fraction: 0, top: true };
            const top = parent.getBoundingClientRect().top + parent.clientTop;
            let anchor = { line: 1, fraction: 0 };
            for (const location of positions) {
                const box = visualLineBox(view, location);
                if (!box.height) continue;
                if (box.top > top) return { line: location.line, fraction: 0 };
                anchor = { line: location.line, fraction: Math.min(1, (top - box.top) / box.height) };
                if (box.bottom > top) break;
            }
            return anchor;
        },
        restoreScroll(anchor) {
            if (anchor.top) { parent.scrollTop = 0; return; }
            const location = positions.find(item => item.line >= anchor.line) ?? positions.at(-1);
            if (!location) return;
            view.dispatch(view.state.tr.setSelection(TextSelection.near(view.state.doc.resolve(location.from ?? location.at))));
            const box = visualLineBox(view, location);
            parent.scrollTop += box.top - parent.getBoundingClientRect().top - parent.clientTop + box.height * anchor.fraction;
        },
        reveal(hit, query, scroll = true) {
            if (!hit) { view.dispatch(view.state.tr.setMeta(revealedHit, false)); return; }
            const location = positions.find(position => position.line === hit.line);
            if (!location) { view.dispatch(view.state.tr.setMeta(revealedHit, false)); return; }
            const block = !location.coordinate && view.state.doc.nodeAt(location.at);
            const start = location.from ?? location.at + 1;
            const end = location.to ?? location.at + (block?.nodeSize ?? 1) - 1;
            const characters = [];
            let text = '';
            if (start < end) view.state.doc.nodesBetween(start, end, (node, at) => {
                if (!node.isText) return;
                for (let pos = Math.max(start, at); pos < Math.min(end, at + node.nodeSize); pos += 1) {
                    characters.push(pos);
                    text += node.text[pos - at];
                }
            });
            const matches = [...text.matchAll(searchPattern(query))];
            const index = [...hit.memory.matchAll(searchPattern(query))].length;
            const match = matches[index] || matches[0];
            const decoration = match ? { from: characters[match.index], to: characters[match.index + match[0].length - 1] + 1 }
                : block ? { from: location.at, to: location.at + block.nodeSize, block: true } : false;
            view.dispatch(view.state.tr.setMeta(revealedHit, decoration));
            if (scroll) {
                const element = view.nodeDOM(location.at) || view.domAtPos(start).node;
                (element.nodeType === 1 ? element : element.parentElement)?.scrollIntoView({ block: 'center' });
            }
        },
        destroy() { ruler.destroy(); view.destroy(); },
        replace(value) {
            if (value === current) return;
            current = value;
            baseline = parseMarkdown(value);
            positions = visualLocations(markdownLayout(baseline.doc, baseline));
            const position = Math.min(view.state.selection.from, baseline.doc.content.size);
            const state = createState(baseline.doc);
            view.updateState(state.apply(state.tr.setSelection(TextSelection.near(state.doc.resolve(position)))));
            ruler.refresh();
        },
        heading: () => view.state.selection.$from.parent.attrs.level || 0,
        active(name) {
            const state = view.state;
            if (formats[name]) return markActive(state, formats[name]);
            if (name === 'task') return state.selection.$from.parent.attrs.task != null;
            const type = { bullet: nodes.bullet_list, ordered: nodes.ordered_list, quote: nodes.blockquote, codeBlock: nodes.code_block, comment: nodes.comment }[name];
            return type ? Boolean(depthOf(state.selection, type)) : false;
        },
        headings: () => positions.flatMap(position => position.heading ? [position.heading] : []),
        jump(at) {
            view.dispatch(view.state.tr.setSelection(TextSelection.near(view.state.doc.resolve(at))).scrollIntoView());
            const element = view.domAtPos(at).node;
            (element.nodeType === 1 ? element : element.parentElement).scrollIntoView({ block: 'center' });
            view.focus();
        }
    };
}
