import { HighlightStyle, StreamLanguage } from '@codemirror/language';
import { javascriptLanguage, typescriptLanguage, jsxLanguage, tsxLanguage } from '@codemirror/lang-javascript';
import { htmlLanguage } from '@codemirror/lang-html';
import { cssLanguage } from '@codemirror/lang-css';
import { pythonLanguage } from '@codemirror/lang-python';
import { jsonLanguage } from '@codemirror/lang-json';
import { StandardSQL } from '@codemirror/lang-sql';
import { shell } from '@codemirror/legacy-modes/mode/shell';
import { powerShell } from '@codemirror/legacy-modes/mode/powershell';
import { tags } from '@lezer/highlight';
import { t } from './ui.js';

export const languages = [
    ['javascript', 'JavaScript', javascriptLanguage, ['js', 'mjs', 'cjs']],
    ['typescript', 'TypeScript', typescriptLanguage, ['ts']],
    ['python', 'Python', pythonLanguage, ['py', 'python3']],
    ['html', 'HTML', htmlLanguage, ['htm', 'xml', 'svg']],
    ['css', 'CSS', cssLanguage, []],
    ['json', 'JSON', jsonLanguage, ['jsonc']],
    ['bash', 'Bash', StreamLanguage.define(shell), ['sh', 'shell', 'zsh']],
    ['powershell', 'PowerShell', StreamLanguage.define(powerShell), ['pwsh', 'ps1', 'ps']],
    ['sql', 'SQL', StandardSQL.language, ['postgres', 'postgresql', 'mysql', 'sqlite', 'tsql']]
];

const languageNames = new Map(languages.flatMap(([id, , language, aliases]) => [id, ...aliases].map(name => [name, language])));
languageNames.set('jsx', jsxLanguage);
languageNames.set('tsx', tsxLanguage);

export function codeLanguage(info) {
    const name = info.trim().split(/\s/, 1)[0].toLowerCase();
    return languageNames.get(name) || null;
}

export const codeHighlight = HighlightStyle.define([
    { tag: [tags.keyword, tags.modifier, tags.operatorKeyword], class: 'hl-keyword' },
    { tag: [tags.string, tags.special(tags.string), tags.regexp], class: 'hl-string' },
    { tag: [tags.number, tags.bool, tags.null, tags.atom], class: 'hl-number' },
    { tag: [tags.comment, tags.lineComment, tags.blockComment, tags.docComment], class: 'hl-comment' },
    { tag: [tags.typeName, tags.className, tags.tagName, tags.namespace], class: 'hl-type' },
    { tag: [tags.function(tags.variableName), tags.definition(tags.variableName), tags.attributeName, tags.propertyName], class: 'hl-name' },
    { tag: [tags.operator, tags.punctuation, tags.bracket], class: 'hl-punctuation' }
]);

export function languagePicker(info, change) {
    const [, current = '', suffix = ''] = /^(\S+)([\s\S]*)$/.exec(info.trimStart()) || [];
    const match = languages.find(([id, , , aliases]) => id === current.toLowerCase() || aliases.includes(current.toLowerCase()));
    const select = document.createElement('select');
    select.className = 'code-language';
    select.setAttribute('aria-label', t.language);
    select.title = t.language;
    select.contentEditable = 'false';
    select.add(new Option(t.plainText, ''));
    if (current && !match) select.add(new Option(current, current));
    for (const [id, label] of languages) select.add(new Option(label, id));
    select.value = match?.[0] || current;
    select.addEventListener('change', () => change(select.value ? select.value + suffix : ''));
    return select;
}
