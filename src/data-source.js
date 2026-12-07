import { EditorState, Transaction } from '@codemirror/state';
import { Decoration, EditorView, ViewPlugin, WidgetType, drawSelection, highlightActiveLine, keymap, lineNumbers } from '@codemirror/view';
import { defaultKeymap, history, historyKeymap } from '@codemirror/commands';
import { StreamLanguage, bracketMatching, codeFolding, foldEffect, foldKeymap, foldedRanges, foldService, foldable, indentOnInput,
    syntaxHighlighting, syntaxTree, unfoldEffect } from '@codemirror/language';
import { tags } from '@lezer/highlight';
import { HighlightStyle } from '@codemirror/language';
import { jsonLanguage } from '@codemirror/lang-json';
import { xmlLanguage } from '@codemirror/lang-xml';
import { yamlLanguage } from '@codemirror/lang-yaml';
import { javascriptLanguage } from '@codemirror/lang-javascript';
import { StandardSQL } from '@codemirror/lang-sql';
import { toml } from '@codemirror/legacy-modes/mode/toml';
import { properties } from '@codemirror/legacy-modes/mode/properties';
import { codeHighlight } from './code-languages.js';
import { colorWidgets, revealSourceHit, sourceSearchMark } from './source-tools.js';
import { difference } from './text-sync.cjs';
import { t } from './ui.js';

const technical = StreamLanguage.define({
    token(stream) {
        if (stream.eatSpace()) return null;
        if (stream.match(/^(?:#|\/\/|%%).*$/)) return 'comment';
        if (stream.match(/^"(?:\\.|""|[^"\\])*"|'(?:\\.|[^'\\])*'/)) return 'string';
        if (stream.match(/^\d{1,4}(?:(?:[:.,T+-])\d+)*(?:Z\b)?/)) return 'number';
        if (stream.match(/^(?:error|fatal|critical|warn(?:ing)?|debug|info|notice|trace|type|schema|interface|enum|input|union|fragment|query|mutation|subscription|directive|extend|flowchart|subgraph|graph|digraph|class|state|participant|actor|dialogue|format|webvtt|note)\b/i)) return 'keyword';
        if (stream.match(/^(?:-->|->|=>|[;,:{}()[\]|=])/)) return 'punctuation';
        if (!stream.match(/^[\p{L}\p{M}\p{N}_.-]+/u)) stream.next();
        return null;
    }
});
const languages = { json: jsonLanguage, jsonc: jsonLanguage, json5: javascriptLanguage, xml: xmlLanguage, yaml: yamlLanguage,
    toml: StreamLanguage.define(toml), ini: StreamLanguage.define(properties), env: StreamLanguage.define(properties),
    sql: StandardSQL.language, log: technical, graphql: technical, diagram: technical, subtitles: technical, cron: technical,
    delimited: technical };
const propertyColors = HighlightStyle.define([
    { tag: [tags.propertyName, tags.attributeName, tags.labelName], class: 'hl-name' },
    { tag: [tags.heading, tags.tagName], class: 'hl-type' },
    { tag: [tags.string, tags.regexp], class: 'hl-string' },
    { tag: tags.comment, class: 'hl-comment' }
]);

const foldSection = foldService.of((state, from, to) => {
    if (!/^\s*\[+[^\]\n]+\]+\s*(?:[#;].*)?$/.test(state.sliceDoc(from, to))) return null;
    const header = state.doc.lineAt(from);
    let end = to;
    for (let number = header.number + 1; number <= state.doc.lines; number += 1) {
        const line = state.doc.line(number);
        if (/^\s*\[+[^\]\n]+\]+\s*(?:[#;].*)?$/.test(line.text)) break;
        if (line.text.trim()) end = line.to;
    }
    return end > to ? { from: to, to: end } : null;
});

class FoldToggle extends WidgetType {
    constructor(range, folded) { super(); this.range = range; this.folded = folded; }
    eq(other) { return this.folded === other.folded && this.range.from === other.range.from && this.range.to === other.range.to; }
    toDOM(view) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'data-fold-toggle';
        const label = this.folded ? t.expand : t.collapse;
        button.title = label;
        button.setAttribute('aria-label', label);
        button.setAttribute('aria-expanded', String(!this.folded));
        button.addEventListener('mousedown', event => event.preventDefault());
        button.addEventListener('click', () => {
            view.dispatch({ effects: (this.folded ? unfoldEffect : foldEffect).of(this.range) });
            view.focus();
        });
        return button;
    }
}

function visibleFoldToggles(view) {
    const marks = [];
    const folds = foldedRanges(view.state);
    let visited = -1;
    for (const { from, to } of view.visibleRanges) {
        for (let number = view.state.doc.lineAt(from).number; number <= view.state.doc.lineAt(to).number; number++) {
            const line = view.state.doc.line(number);
            if (line.from <= visited) continue;
            visited = line.from;
            let folded;
            folds.between(line.from, line.to, (start, end) => {
                if (!folded && view.state.doc.lineAt(start).from === line.from) folded = { from: start, to: end };
            });
            const range = folded ?? foldable(view.state, line.from, line.to);
            if (range) marks.push(Decoration.widget({ widget: new FoldToggle(range, Boolean(folded)), side: -1 }).range(line.from));
        }
    }
    return Decoration.set(marks);
}

const foldToggles = ViewPlugin.fromClass(class {
    constructor(view) { this.decorations = visibleFoldToggles(view); }
    update(update) {
        if (update.docChanged || update.viewportChanged || syntaxTree(update.startState) !== syntaxTree(update.state) ||
            foldedRanges(update.startState) !== foldedRanges(update.state)) this.decorations = visibleFoldToggles(update.view);
    }
}, { decorations: instance => instance.decorations });

export function dataSource(parent, value, id, changed) {
    let syncing = false;
    const nonce = document.querySelector('meta[name=editor-nonce]').content;
    const view = new EditorView({ parent, state: EditorState.create({ doc: value, extensions: [
        EditorView.cspNonce.of(nonce), EditorView.editorAttributes.of({ class: 'anypeakz-source' }),
        ...(id === 'delimited' ? [] : [EditorView.lineWrapping]), EditorView.contentAttributes.of({ 'aria-label': t.dataSource, spellcheck: 'false' }),
        lineNumbers(), highlightActiveLine(), drawSelection(), history(), indentOnInput(), bracketMatching(), codeFolding(), foldToggles,
        languages[id] ?? [], ...(id === 'toml' || id === 'ini' ? [foldSection] : []),
        syntaxHighlighting(codeHighlight), syntaxHighlighting(propertyColors), colorWidgets, sourceSearchMark,
        keymap.of([...foldKeymap, ...defaultKeymap, ...historyKeymap]),
        EditorView.updateListener.of(update => {
            if (!syncing && update.docChanged) changed(update.state.doc.toString());
        })
    ] }) });
    return {
        replace(value) {
            const before = view.state.doc.toString();
            if (before === value) return;
            syncing = true;
            view.dispatch({ changes: difference(before, value), annotations: Transaction.addToHistory.of(false) });
            syncing = false;
        },
        reveal: hit => revealSourceHit(view, hit, true),
        focus: () => view.focus(),
        destroy: () => view.destroy()
    };
}
