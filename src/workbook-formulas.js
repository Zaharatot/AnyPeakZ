const aliases = new Map(Object.entries({
    СУММ: 'SUM', СРЗНАЧ: 'AVERAGE', МИН: 'MIN', МАКС: 'MAX', СЧЁТ: 'COUNT', СЧЕТ: 'COUNT',
    СЧЁТЗ: 'COUNTA', СЧЕТЗ: 'COUNTA', ПРОИЗВЕД: 'PRODUCT', ЕСЛИ: 'IF', ЕСЛИОШИБКА: 'IFERROR',
    ОКРУГЛ: 'ROUND', ОСТАТ: 'MOD', И: 'AND', ИЛИ: 'OR', НЕ: 'NOT', ИСТИНА: 'TRUE', ЛОЖЬ: 'FALSE'
}));

export const formulaErrors = new Map([
    ['#NULL!', 0], ['#DIV/0!', 7], ['#VALUE!', 15], ['#REF!', 23], ['#NAME?', 29], ['#NUM!', 36], ['#N/A', 42]
]);
const errorNames = new Map([...formulaErrors].map(([label, code]) => [code, label]));
const operators = new Map([
    ['=', 1], ['<>', 1], ['<', 1], ['<=', 1], ['>', 1], ['>=', 1],
    ['&', 2], ['+', 3], ['-', 3], ['*', 4], ['/', 4], ['^', 5], ['%', 6]
]);
const lexeme = /\s+|"(?:""|[^"])*"|'(?:''|[^'])*'|#(?:DIV\/0!|VALUE!|REF!|NAME\?|NUM!|N\/A|NULL!)|\$?[A-Za-z]+\$\d+|\$[A-Za-z]+\d*|\$\d+|(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?|[\p{L}_][\p{L}\p{M}\p{N}_.]*|<=|>=|<>|[!(),;:+\-*/^%&=<>]/iyu;

class FormulaFailure extends Error {}
class FormulaUnavailable extends Error {}
const fault = code => { throw new FormulaFailure(code); };
const unsupported = () => { throw new FormulaUnavailable(); };
const number = token => /^(?:\d|\.\d)/.test(token);
const unquoteSheet = text => text.startsWith("'") ? text.slice(1, -1).replaceAll("''", "'") : text;
const canonical = text => aliases.get(text.toUpperCase()) ?? text.toUpperCase();

function tokenize(source) {
    if (source.length > 8192) unsupported();
    const tokens = [];
    for (let at = 0; at < source.length;) {
        lexeme.lastIndex = at;
        const found = lexeme.exec(source);
        if (!found) unsupported();
        at += found[0].length;
        if (found[0].trim()) tokens.push({ text: found[0], at: found.index });
        if (tokens.length > 1024) unsupported();
    }
    return tokens;
}

function coordinates(text) {
    const match = /^\$?([A-Z]{1,3})(?:\$?(\d+))?$/i.exec(text);
    if (match) {
        let column = 0;
        for (const letter of match[1].toUpperCase()) column = column * 26 + letter.charCodeAt(0) - 64;
        return { column: column - 1, row: match[2] === undefined ? undefined : Number(match[2]) - 1 };
    }
    if (/^\$?\d+$/.test(text)) return { row: Number(text.replace('$', '')) - 1 };
    return null;
}

function parse(source) {
    const tokens = tokenize(source);
    const replacements = [];
    let position = 0;
    const peek = (offset = 0) => tokens[position + offset]?.text ?? '';
    const take = () => tokens[position++]?.text ?? '';
    const expect = expected => { if (take() !== expected) unsupported(); };
    function reference(first) {
        const sheet = peek() === '!' ? unquoteSheet(first) : undefined;
        if (sheet !== undefined) take();
        const address = sheet === undefined ? first : take();
        if (address.toUpperCase() === '#REF!') return { kind: 'error', value: '#REF!' };
        const start = coordinates(address);
        if (!start) unsupported();
        if (peek() !== ':') {
            if (start.row === undefined || start.column === undefined) unsupported();
            return { kind: 'reference', sheet, start, end: start };
        }
        take();
        let last = take();
        if (peek() === '!') {
            if (sheet === undefined || unquoteSheet(last).toLowerCase() !== sheet.toLowerCase()) unsupported();
            take();
            last = take();
        }
        const end = coordinates(last);
        if (!end || (start.row === undefined) !== (end.row === undefined) ||
            (start.column === undefined) !== (end.column === undefined)) unsupported();
        return { kind: 'range', sheet, start, end };
    }
    function primary() {
        const token = tokens[position];
        const text = take();
        if (text === '+' || text === '-') return { kind: 'sign', op: text, value: primary() };
        if (text === '(') {
            const value = expression();
            expect(')');
            return value;
        }
        if (text.startsWith('"')) return { kind: 'literal', value: text.slice(1, -1).replaceAll('""', '"') };
        if (text.startsWith('#')) return { kind: 'error', value: text.toUpperCase() };
        if (peek() === '!' || peek() === ':' || /^\$?[a-z]+\$?\d+$/i.test(text) && peek() !== '(') return reference(text);
        if (number(text)) return { kind: 'literal', value: Number(text) };
        const name = canonical(text);
        if (peek() === '(' && /^[\p{L}_][\p{L}\p{M}\p{N}_.]*$/u.test(text)) {
            if (name !== text) replacements.push({ from: token.at, length: text.length, value: name });
            take();
            const args = [];
            if (peek() !== ')') {
                for (;;) {
                    args.push([',', ';', ')'].includes(peek()) ? { kind: 'literal', value: null } : expression());
                    if (peek() !== ',' && peek() !== ';') break;
                    if (peek() === ';') replacements.push({ from: tokens[position].at, length: 1, value: ',' });
                    take();
                }
            }
            expect(')');
            return { kind: 'call', name, args };
        }
        if (name === 'TRUE' || name === 'FALSE') {
            if (name !== text) replacements.push({ from: token.at, length: text.length, value: name });
            return { kind: 'literal', value: name === 'TRUE' };
        }
        unsupported();
    }
    function expression(minimum = 1) {
        let left = primary();
        while ((operators.get(peek()) ?? 0) >= minimum) {
            const op = take();
            left = op === '%' ? { kind: 'percent', value: left } :
                { kind: 'binary', op, left, right: expression(operators.get(op) + 1) };
        }
        return left;
    }
    const expressionTree = expression();
    if (position !== tokens.length) unsupported();
    return { expression: expressionTree, replacements };
}

export function canonicalFormula(formula) {
    try {
        const { replacements } = parse(formula);
        let next = formula;
        for (const { from, length, value } of replacements.reverse()) next = next.slice(0, from) + value + next.slice(from + length);
        return next;
    } catch (error) {
        if (!(error instanceof FormulaUnavailable)) throw error;
        return formula;
    }
}

function numeric(value) {
    if (value === null || typeof value === 'boolean') return Number(value);
    if (typeof value === 'number') return value;
    if (typeof value === 'string' && value.trim() && Number.isFinite(Number(value))) return Number(value);
    fault('#VALUE!');
}

const asText = value => value === null ? '' : typeof value === 'boolean' ? String(value).toUpperCase() : String(value);
const finite = value => Number.isFinite(value) ? value : fault('#NUM!');
const logical = value => typeof value === 'string' && /^(?:TRUE|FALSE)$/i.test(value) ? /^TRUE$/i.test(value) : Boolean(numeric(value));

function binary(op, first, second) {
    if (op === '&') return asText(first) + asText(second);
    if (operators.get(op) === 1) {
        const a = first ?? (typeof second === 'string' ? '' : typeof second === 'boolean' ? false : 0);
        const b = second ?? (typeof first === 'string' ? '' : typeof first === 'boolean' ? false : 0);
        const rank = value => typeof value === 'number' ? 0 : typeof value === 'string' ? 1 : 2;
        const order = typeof a !== typeof b ? rank(a) - rank(b) : typeof a === 'string' ?
            a.localeCompare(b, undefined, { sensitivity: 'accent' }) : (a === b ? 0 : a < b ? -1 : 1);
        return ({ '=': order === 0, '<>': order !== 0, '<': order < 0, '<=': order <= 0, '>': order > 0, '>=': order >= 0 })[op];
    }
    const a = numeric(first);
    const b = numeric(second);
    switch (op) {
        case '+': return finite(a + b);
        case '-': return finite(a - b);
        case '*': return finite(a * b);
        case '/': return b === 0 ? fault('#DIV/0!') : finite(a / b);
        case '^': return a === 0 && b < 0 ? fault('#DIV/0!') : finite(a ** b);
    }
}

const aggregate = new Set(['SUM', 'AVERAGE', 'MIN', 'MAX', 'PRODUCT', 'COUNT', 'COUNTA', 'AND', 'OR']);
const knownCalls = new Set([...aggregate, 'IF', 'IFERROR', 'ABS', 'ROUND', 'MOD', 'NOT', 'TRUE', 'FALSE']);
const isReference = node => node.kind === 'reference' || node.kind === 'range';

function evaluate(node, context) {
    context.step();
    switch (node.kind) {
        case 'reference': return context.single(node);
        case 'range': return fault('#VALUE!');
        case 'literal': return node.value;
        case 'error': return fault(node.value);
        case 'sign': return (node.op === '-' ? -1 : 1) * numeric(evaluate(node.value, context));
        case 'percent': return numeric(evaluate(node.value, context)) / 100;
        case 'binary': return binary(node.op, evaluate(node.left, context), evaluate(node.right, context));
        case 'call': return call(node.name, node.args, context);
    }
}

function reduce(name, args, context) {
    const countErrors = name === 'COUNT' || name === 'COUNTA';
    const isLogical = name === 'AND' || name === 'OR';
    let count = 0;
    let sum = 0;
    let product = 1;
    let min = Infinity;
    let max = -Infinity;
    let truth = name === 'AND';
    for (const arg of args) {
        const ref = isReference(arg);
        const values = ref ? context.values(arg, countErrors) : [evaluate(arg, context)];
        for (const value of values) {
            if (value === null) continue;
            if (name === 'COUNTA') { count++; continue; }
            if (isLogical) {
                if (ref && typeof value === 'string') continue;
                const next = logical(value);
                truth = name === 'AND' ? truth && next : truth || next;
                count++;
                continue;
            }
            if (ref && typeof value !== 'number') continue;
            if (name === 'COUNT' && typeof value === 'string' && (!value.trim() || !Number.isFinite(Number(value)))) continue;
            const n = numeric(value);
            count++;
            sum += n;
            product *= n;
            min = Math.min(min, n);
            max = Math.max(max, n);
        }
    }
    switch (name) {
        case 'SUM': return finite(sum);
        case 'AVERAGE': return count ? finite(sum / count) : fault('#DIV/0!');
        case 'MIN': return count ? min : 0;
        case 'MAX': return count ? max : 0;
        case 'PRODUCT': return count ? finite(product) : 0;
        case 'AND': case 'OR': return count ? truth : fault('#VALUE!');
        default: return count;
    }
}

function call(name, args, context) {
    if (!knownCalls.has(name)) unsupported();
    const get = index => index < args.length ? evaluate(args[index], context) : null;
    const argCount = (minimum, maximum = minimum) => {
        if (args.length < minimum || args.length > maximum) fault('#VALUE!');
    };
    if (aggregate.has(name)) return reduce(name, args, context);
    switch (name) {
        case 'IF': {
            argCount(2, 3);
            return logical(get(0)) ? get(1) : args.length === 2 ? false : get(2);
        }
        case 'IFERROR': {
            argCount(2);
            try { return get(0); }
            catch (error) { if (error instanceof FormulaFailure && error.message !== '#CYCLE!') return get(1); throw error; }
        }
        case 'ABS': argCount(1); return Math.abs(numeric(get(0)));
        case 'ROUND': {
            argCount(2);
            const value = numeric(get(0));
            const factor = 10 ** Math.trunc(numeric(get(1)));
            if (factor === 0) return 0;
            if (!Number.isFinite(factor) || !Number.isFinite(value * factor)) return value;
            const decimal = Math.abs(value) * factor;
            return finite(Math.sign(value) * Math.round(decimal + Number.EPSILON * decimal) / factor);
        }
        case 'MOD': {
            argCount(2);
            const value = numeric(get(0));
            const base = numeric(get(1));
            return base ? finite(value - base * Math.floor(value / base)) : fault('#DIV/0!');
        }
        case 'NOT': argCount(1); return !logical(get(0));
        case 'TRUE': case 'FALSE': argCount(0); return name === 'TRUE';
    }
}

function literalCell(cell) {
    if (cell?.t === 'e') return { error: errorNames.get(cell.v) || cell.w || '#VALUE!' };
    return { value: cell?.t === 'z' ? null : cell?.v ?? null };
}

export class FormulaCalculator {
    cache = new Map();
    parsed = new Map();

    constructor(model) { this.model = model; }
    reset() { this.cache.clear(); }

    result(sheet, row, column, work = { active: new Set(), budget: 120000 }) {
        const key = JSON.stringify([sheet, row, column]);
        const cached = this.cache.get(key);
        if (cached) return cached;
        const cell = this.model.rawCell(sheet, row, column);
        let affected = this.model.changed(sheet, row, column);
        if (!cell?.f) return { ...literalCell(cell), affected };
        if (work.active.has(key)) return { error: '#CYCLE!', affected };
        if (work.active.size >= 300 || work.budget < 0 || cell.F || cell.D) return { unavailable: true, affected };
        work.active.add(key);
        const step = () => { if (--work.budget < 0) unsupported(); };
        const bounds = node => {
            const target = node.sheet === undefined ? sheet : this.model.resolveSheet(node.sheet);
            const firstRow = Math.min(node.start.row ?? 0, node.end.row ?? 0);
            const lastRow = Math.max(node.start.row ?? this.model.rowLimit - 1, node.end.row ?? this.model.rowLimit - 1);
            const firstCol = Math.min(node.start.column ?? 0, node.end.column ?? 0);
            const lastCol = Math.max(node.start.column ?? this.model.columnLimit - 1, node.end.column ?? this.model.columnLimit - 1);
            if (!target || !this.model.contains(target, firstRow, firstCol) || !this.model.contains(target, lastRow, lastCol)) fault('#REF!');
            return { target, firstRow, lastRow, firstCol, lastCol };
        };
        const get = (target, row, column, countErrors = false) => {
            step();
            const result = this.result(target, row, column, work);
            affected ||= result.affected;
            if (result.unavailable) unsupported();
            if (result.error) {
                if (countErrors && result.error !== '#CYCLE!') return Symbol.for('workbook-error');
                fault(result.error);
            }
            return result.value;
        };
        const model = this.model;
        let result;
        try {
            let parsed = this.parsed.get(cell.f);
            if (!parsed) {
                parsed = parse(cell.f).expression;
                if (this.parsed.size >= 4000) this.parsed.clear();
                this.parsed.set(cell.f, parsed);
            }
            const value = evaluate(parsed, {
                step, single(node) { const place = bounds(node); return get(place.target, place.firstRow, place.firstCol); },
                *values(node, countErrors) {
                    const place = bounds(node);
                    for (const [row, column] of model.rangeCoordinates(place)) {
                        yield get(place.target, row, column, countErrors);
                    }
                }
            });
            result = { value: value ?? 0, affected };
        } catch (error) {
            if (error instanceof FormulaFailure) result = { error: error.message, affected };
            else if (error instanceof FormulaUnavailable) result = { unavailable: true, affected };
            else throw error;
        } finally { work.active.delete(key); }
        if (work.budget >= 0) this.cache.set(key, result);
        return result;
    }
}
