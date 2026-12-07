import { StateEffect, StateField } from '@codemirror/state';
import { Decoration, EditorView, ViewPlugin, WidgetType } from '@codemirror/view';
import { foldedRanges, unfoldEffect } from '@codemirror/language';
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
    return Decoration.set(view.visibleRanges.flatMap(({ from, to }) => {
        const start = view.state.doc.lineAt(from).from;
        return [...hexColors(view.state.sliceDoc(start, to))].map(match => {
            const offset = start + match.index;
            return Decoration.widget({ widget: new CodeColor(match[0], offset), side: -1 }).range(offset);
        }).filter(range => range.from >= from);
    }), true);
}

export const colorWidgets = ViewPlugin.fromClass(class {
    constructor(view) { this.decorations = colors(view); }
    update(update) { if (update.docChanged || update.viewportChanged) this.decorations = colors(update.view); }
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

export function revealSourceHit(view, hit, unfold = false) {
    const effects = [activeHit.of(hit)];
    if (hit) {
        const from = Math.min(hit.from, view.state.doc.length);
        const to = Math.min(hit.to, view.state.doc.length);
        if (unfold) foldedRanges(view.state).between(from, to, (start, end) => effects.push(unfoldEffect.of({ from: start, to: end })));
        effects.push(EditorView.scrollIntoView(from, { y: 'center' }));
    }
    view.dispatch({ effects });
}
