import { lineReader } from './inspect-stream.js';

import { isAss, milliseconds, timecode } from './subtitle-time.js';

export function subtitleReader(extension, emit) {
    let current;
    let notes = false;
    let events = false;
    let format = ['layer', 'start', 'end', 'style', 'name', 'marginl', 'marginr', 'marginv', 'effect', 'text'];
    const flush = () => { if (current) emit(current); current = null; };
    return lineReader(({text, line, offset, column}) => {
        if (isAss(extension)) {
            if (column) return;
            if (/^\s*\[/.test(text)) events = /^\s*\[Events\]\s*$/i.test(text);
            if (!events) return;
            const declaration = text.match(/^\s*Format:\s*(.*)$/i);
            if (declaration) { format = declaration[1].toLowerCase().split(',').map(field => field.trim()); return; }
            const dialogue = text.match(/^\s*Dialogue:\s*/i);
            if (!dialogue) return;
            let position = dialogue[0].length;
            const cells = [];
            for (let index = 0; index < format.length; index++) {
                const comma = index === format.length - 1 ? text.length : text.indexOf(',', position);
                if (comma < 0) return;
                const original = text.slice(position, comma);
                cells.push({ text: original.trim(), offset: offset + position + original.search(/\S|$/) });
                position = comma + 1;
            }
            const start = cells[format.indexOf('start')];
            const end = cells[format.indexOf('end')];
            if (!start || !end || !Number.isFinite(milliseconds(start.text, extension) + milliseconds(end.text, extension))) return;
            emit({ line, location: String(line), start: start.text, end: end.text, startOffset: start.offset, endOffset: end.offset,
                text: cells[format.indexOf('text')]?.text.replace(/\\[Nn]/g, '\n') ?? '', raw: text });
            return;
        }
        if (!text.trim()) { flush(); notes = false; return; }
        if (extension === 'vtt' && !current && /^\s*(?:NOTE|STYLE|REGION|WEBVTT)(?:\s|$)/.test(text)) { notes = true; return; }
        if (notes) return;
        const timing = column ? null : text.match(/^(\s*)(\d[\d:,.]*)\s+-->\s+(\d[\d:,.]*)(?=\s|$)/d);
        if (timing && Number.isFinite(milliseconds(timing[2], extension) + milliseconds(timing[3], extension))) {
            flush();
            current = { line, location: String(line), start: timing[2], end: timing[3], startOffset: offset + timing.indices[2][0],
                endOffset: offset + timing.indices[3][0], text: '', raw: text };
        } else if (current && current.text.length < 12000) {
            current.text += (current.text && !column ? '\n' : '') + text.slice(0, 12000 - current.text.length);
        }
    }, flush);
}

const cronMacros = /^@(reboot|yearly|annually|monthly|weekly|daily|midnight|hourly)$/i;
const timerKeys = /^(OnCalendar|OnActiveSec|OnBootSec|OnStartupSec|OnUnitActiveSec|OnUnitInactiveSec|AccuracySec|RandomizedDelaySec|RandomizedOffsetSec|Persistent|WakeSystem|Unit|FixedRandomDelay|RemainAfterElapse|DeferReactivation|OnClockChange|OnTimezoneChange)$/;

export function cronReader(extension, emit) {
    let timerSection = false;
    return lineReader(({text, line, offset, column}) => {
        if (column) return;
        const trimmed = text.trim();
        if (!trimmed || /^[#;]/.test(trimmed)) return;
        const row = { line, location: String(line), offset, raw: text };
        if (extension === 'timer') {
            if (/^\[/.test(trimmed)) { timerSection = trimmed === '[Timer]'; return; }
            if (!timerSection) return;
            const field = text.match(/^\s*([A-Za-z]+)\s*=\s*(.*)$/);
            if (field && timerKeys.test(field[1])) emit({ ...row, schedule: field[1], command: field[2] });
            return;
        }
        const environment = text.match(/^\s*([A-Za-z_][\w]*)\s*=\s*(.*)$/);
        if (environment) { emit({ ...row, schedule: environment[1], command: environment[2], environment: true }); return; }
        const job = text.match(/^\s*(-?@\w+|-?\S+\s+\S+\s+\S+\s+\S+\s+\S+)\s+(\S.*)$/);
        if (job) emit({ ...row, schedule: job[1], command: job[2] });
    });
}

function replaceText(text, edits) {
    const parts = [];
    let position = 0;
    for (const edit of edits.sort((a, b) => a.offset - b.offset)) {
        parts.push(text.slice(position, edit.offset), edit.value);
        position = edit.offset + edit.length;
    }
    parts.push(text.slice(position));
    return parts.join('');
}

function shiftSubtitles(text, extension, {line, field, value}) {
    if (!['start', 'end'].includes(field)) throw new Error('edit');
    const requested = milliseconds(value.trim(), extension);
    if (!Number.isFinite(requested)) throw new Error('timecode');
    const edits = [];
    let delta;
    const reader = subtitleReader(extension, row => {
        if (row.line < line) return;
        const start = milliseconds(row.start, extension);
        const end = milliseconds(row.end, extension);
        if (row.line !== line && delta === undefined) return;
        if (row.line === line) delta = requested - (field === 'start' ? start : end);
        const newStart = row.line === line && field === 'end' ? start : start + delta;
        const newEnd = end + delta;
        if (newStart < 0 || newEnd <= newStart || !Number.isSafeInteger(newEnd)) throw new Error('timeRange');
        if (newStart !== start) edits.push({ offset: row.startOffset, length: row.start.length, value: timecode(newStart, extension, row.start) });
        if (newEnd !== end) edits.push({ offset: row.endOffset, length: row.end.length, value: timecode(newEnd, extension, row.end) });
    });
    for (let index = 0; index < text.length; index += 32768) reader.write(text.slice(index, index + 32768));
    reader.end();
    if (delta === undefined) throw new Error('edit');
    return replaceText(text, edits);
}

function validSchedule(schedule) {
    schedule = schedule.replace(/^-/, '');
    if (cronMacros.test(schedule)) return true;
    const fields = schedule.split(/\s+/);
    if (fields.length !== 5) return false;
    const ranges = [[0, 59], [0, 23], [1, 31], [1, 12], [0, 7]];
    const aliases = ['', '', '', 'JAN FEB MAR APR MAY JUN JUL AUG SEP OCT NOV DEC', 'SUN MON TUE WED THU FRI SAT'];
    return fields.every((field, index) => {
        const [low, high] = ranges[index];
        const names = aliases[index].split(' ');
        const value = part => /^\d+$/.test(part) ? Number(part) : low + names.indexOf(part.toUpperCase());
        return field.split(',').every(part => {
            if (!/^(?:\*|[\dA-Z]+(?:-[\dA-Z]+)?)(?:\/\d+)?$/i.test(part)) return false;
            const [range, step] = part.split('/');
            if (step === '0' || (step !== undefined && Number(step) < 1)) return false;
            if (range === '*') return true;
            const [from, to = from] = range.split('-').map(value);
            return from >= low && to <= high && from <= to;
        });
    });
}

function changeCron(text, extension, change) {
    const {action, line, environment} = change;
    const timer = extension === 'timer';
    const schedule = change.schedule?.trim() ?? '';
    const command = change.command?.trim() ?? '';
    if (action !== 'delete') {
        const valid = timer ? timerKeys.test(schedule) : environment ? /^[A-Za-z_]\w*$/.test(schedule) : validSchedule(schedule);
        if (!valid || (!timer && !environment && !command) || /[\r\n]/.test(schedule + command)) throw new Error('schedule');
    }
    let row;
    const reader = cronReader(extension, item => { if (item.line === line) row = item; });
    for (let index = 0; index < text.length; index += 32768) reader.write(text.slice(index, index + 32768));
    reader.end();
    if (action !== 'add' && (!row || Boolean(row.environment) !== Boolean(environment))) throw new Error('edit');
    const ending = text.match(/\r\n|\n|\r/)?.[0] ?? '\n';
    const replacement = schedule + (timer || environment ? '=' : ' ') + command;
    if (action === 'change') {
        const indent = row.raw.match(/^\s*/)[0];
        return text.slice(0, row.offset) + indent + replacement + text.slice(row.offset + row.raw.length);
    }
    if (action === 'delete') {
        const after = row.offset + row.raw.length;
        const separator = text.slice(after).match(/^(?:\r\n|\n|\r)/)?.[0] ?? '';
        return text.slice(0, row.offset) + text.slice(after + separator.length);
    }
    if (timer) {
        const section = /^\[Timer\][\t ]*(?:\r\n|\n|\r|$)/m.exec(text);
        if (section) {
            const offset = section.index + section[0].length;
            const prepend = /[\r\n]$/.test(section[0]) ? '' : ending;
            return text.slice(0, offset) + prepend + replacement + ending + text.slice(offset);
        }
    }
    return text + (text && !/[\r\n]$/.test(text) ? ending : '') + (timer ? '[Timer]' + ending : '') + replacement + ending;
}

export function changeDocument(text, format, change) {
    if (format.kind === 'subtitles') return shiftSubtitles(text, format.extension, change);
    if (format.kind === 'cron' && ['change', 'add', 'delete'].includes(change.action)) return changeCron(text, format.extension, change);
    throw new Error('edit');
}
