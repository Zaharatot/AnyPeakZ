import { StateEffect, StateField } from '@codemirror/state';
import { Decoration, EditorView, ViewPlugin, WidgetType } from '@codemirror/view';
import { foldedRanges, syntaxTree, unfoldEffect } from '@codemirror/language';
import { colorPicker, hexColors } from './colors.js';
import { t } from './ui.js';

class CodeColor extends WidgetType {
    constructor(value, from) { super(); this.value = value; this.from = from; }
    eq(other) { return this.value === other.value && this.from === other.from; }
    toDOM(view) {
        return colorPicker(this.value, value => {
            const to = this.from + this.value.length;
            if (view.state.sliceDoc(this.from, to) === this.value) {
                view.dispatch({ changes: { from: this.from, to, insert: value }, userEvent: 'input' });
            }
        }, t.chooseColor);
    }
}

function colors(view) {
    const tree = syntaxTree(view.state);
    return Decoration.set(view.visibleRanges.flatMap(({ from, to }) => {
        const start = view.state.doc.lineAt(from).from;
        const widgets = [];
        for (const match of hexColors(view.state.sliceDoc(start, to))) {
            const offset = start + match.index;
            if (offset < from) continue;
            let node = tree.resolve(offset, 1);
            while (node && node.name !== 'Image') node = node.parent;
            if (!node) widgets.push(Decoration.widget({ widget: new CodeColor(match[0], offset), side: -1 }).range(offset));
        }
        return widgets;
    }), true);
}

export const colorWidgets = ViewPlugin.fromClass(class {
    constructor(view) { this.decorations = colors(view); }
    update(update) {
        if (update.docChanged || update.viewportChanged || syntaxTree(update.startState) !== syntaxTree(update.state)) {
            this.decorations = colors(update.view);
        }
    }
}, { decorations: value => value.decorations });

const activeHit = StateEffect.define();
export const sourceSearchMark = StateField.define({
    create: () => Decoration.none,
    update(mark, transaction) {
        const effect = transaction.effects.find(item => item.is(activeHit));
        if (!effect) return mark.map(transaction.changes);
        const hit = effect.value;
        const from = hit && Math.min(hit.from, transaction.newDoc.length);
        const to = hit && Math.min(hit.to, transaction.newDoc.length);
        return hit && from < to ? Decoration.set([Decoration.mark({ class: 'search-active-text' }).range(from, to)]) : Decoration.none;
    },
    provide: field => EditorView.decorations.from(field)
});

export function revealSourceHit(view, hit, unfold = false, scroll = true) {
    const effects = [activeHit.of(hit)];
    if (hit) {
        const from = Math.min(hit.from, view.state.doc.length);
        const to = Math.min(hit.to, view.state.doc.length);
        if (unfold) foldedRanges(view.state).between(from, to, (start, end) => effects.push(unfoldEffect.of({ from: start, to: end })));
        if (scroll) effects.push(EditorView.scrollIntoView(from, { y: 'center' }));
    }
    view.dispatch({ effects });
}
