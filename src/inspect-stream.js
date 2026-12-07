import { open } from 'node:fs/promises';
import { Tokenizer, TokenType } from '@streamparser/json';

const chunkSize = 32 * 1024;
const lineLimit = 12 * 1024;

export async function* fileChunks(path) {
    const file = await open(path, 'r');
    let decoder;
    try {
        const buffer = Buffer.allocUnsafe(chunkSize);
        for (let offset = 0;;) {
            const { bytesRead } = await file.read(buffer, 0, buffer.length, offset);
            if (!bytesRead) break;
            decoder ??= new TextDecoder(encodingOf(buffer.subarray(0, bytesRead)));
            offset += bytesRead;
            yield { text: decoder.decode(buffer.subarray(0, bytesRead), { stream: true }), bytes: offset };
        }
        const tail = decoder?.decode();
        if (tail) yield { text: tail };
    } finally { await file.close(); }
}

export function encodingOf(bytes) {
    if (bytes[0] === 255 && bytes[1] === 254) return 'utf-16le';
    if (bytes[0] === 254 && bytes[1] === 255) return 'utf-16be';
    return 'utf-8';
}

export async function* textChunks(text) {
    for (let offset = 0; offset < text.length; offset += chunkSize) {
        const end = Math.min(text.length, offset + chunkSize);
        yield { text: text.slice(offset, end), bytes: end };
    }
}

export function lineReader(read, finish = () => {}) {
    let carry = '';
    let line = 1;
    let offset = 0;
    let column = 0;
    function emit(raw, ending = '') {
        read({ text: raw, line, offset, column });
        offset += raw.length + ending.length;
        if (ending) { line++; column = 0; }
        else column += raw.length;
    }
    return {
        write(text) {
            const data = carry + text;
            let start = 0;
            const endings = /\r\n|\n|\r(?!$)/g;
            for (const match of data.matchAll(endings)) {
                emit(data.slice(start, match.index), match[0]);
                start = match.index + match[0].length;
            }
            while (data.length - start > lineLimit) {
                let end = start + lineLimit;
                if (/[\uD800-\uDBFF]/.test(data[end - 1])) end--;
                emit(data.slice(start, end));
                start = end;
            }
            carry = data.slice(start);
        },
        end() {
            if (carry.endsWith('\r')) emit(carry.slice(0, -1), '\r');
            else if (carry) emit(carry);
            finish();
        }
    };
}

// Keep only the current JSON path and the small set of fields the tables display.
export function jsonRows(select, emit) {
    const stack = [];
    const tokenizer = new Tokenizer({ stringBufferSize: 16384, numberBufferSize: 256 });
    const { LEFT_BRACE, RIGHT_BRACE, LEFT_BRACKET, RIGHT_BRACKET, COMMA, COLON, STRING } = TokenType;
    tokenizer.onToken = ({ token, value, offset }) => {
        const frame = stack.at(-1);
        if (token === RIGHT_BRACE || token === RIGHT_BRACKET) {
            const closed = stack.pop();
            if (closed?.record) emit(closed.record.row);
            return;
        }
        if (token === COMMA) {
            if (frame?.array) frame.key++;
            else if (frame) frame.expectKey = true;
            return;
        }
        if (token === COLON) return;
        if (frame?.expectKey && token === STRING) {
            frame.key = value;
            frame.expectKey = false;
            return;
        }
        const depth = stack.length;
        const container = token === LEFT_BRACE || token === LEFT_BRACKET;
        const active = frame?.active;
        if (active && depth - active.depth <= 3) {
            const relative = stack.slice(active.depth).map(level => level.key);
            active.record.field(relative, container ? undefined : value);
        }
        if (container) {
            const record = token === LEFT_BRACE && depth <= 3 ? select(stack.map(level => level.key), offset) : null;
            stack.push({
                array: token === LEFT_BRACKET, key: token === LEFT_BRACKET ? 0 : null, expectKey: token === LEFT_BRACE,
                record, active: record ? { record, depth } : active
            });
        }
    };
    return tokenizer;
}

// Report complete scalar values and container boundaries without building the document.
export function jsonStructure(visit) {
    const stack = [];
    const tokenizer = new Tokenizer({ stringBufferSize: 16384, numberBufferSize: 256 });
    const { LEFT_BRACE, RIGHT_BRACE, LEFT_BRACKET, RIGHT_BRACKET, COMMA, COLON, STRING } = TokenType;
    tokenizer.onToken = ({ token, value, offset }) => {
        const frame = stack.at(-1);
        if (token === RIGHT_BRACE || token === RIGHT_BRACKET) {
            stack.pop();
            visit(stack, 'end', undefined, offset);
        } else if (token === COMMA) {
            if (frame?.array) frame.key++;
            else if (frame) frame.expectKey = true;
        } else if (token !== COLON) {
            if (frame?.expectKey && token === STRING) {
                frame.key = value;
                frame.expectKey = false;
                return;
            }
            if (token === LEFT_BRACE || token === LEFT_BRACKET) {
                const array = token === LEFT_BRACKET;
                visit(stack, array ? 'array' : 'object', undefined, offset);
                stack.push({ array, expectKey: !array, key: array ? 0 : null });
            } else visit(stack, 'value', value, offset);
        }
    };
    return tokenizer;
}

export class InspectorPager {
    constructor(chunks, createReader) {
        this.chunks = chunks[Symbol.asyncIterator]();
        this.pending = [];
        this.reader = createReader(row => this.pending.push(row));
        this.bytes = 0;
        this.finished = false;
        this.closed = false;
    }

    async next() {
        try {
            for (let count = 0; !this.finished && !this.closed && this.pending.length < 96 && count < 4; count++) {
                const { value, done } = await this.chunks.next();
                if (this.closed) break;
                this.finished = done;
                if (done) this.reader.end();
                else {
                    if (value.bytes !== undefined) this.bytes = value.bytes;
                    this.reader.write(value.text);
                }
            }
        } catch (error) {
            this.finished = true;
            await this.chunks.return?.();
            throw error;
        }
        const rows = this.pending.splice(0, 96);
        return { rows, bytes: this.bytes, done: this.finished && !this.pending.length };
    }

    close() {
        this.closed = true;
        return this.chunks.return?.();
    }
}
