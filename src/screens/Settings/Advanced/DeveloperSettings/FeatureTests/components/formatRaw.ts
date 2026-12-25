/**
 * A raw value of a call (a result or an error) as text, for a result box of a test page.
 *
 * Nothing is made nicer. What is not shown as the call gave it:
 * - the stack of an error is left out (long, and not a value of the call);
 * - bytes are shown as hex, a `Map` as `{ "Map": [[key, value], ...] }`, a `Set` as `{ "Set": [...] }`;
 * - a value that is too long for a screen is cut, and the text then says how long the full value is:
 *   bytes after `MAX_BYTES`, the whole text after `MAX_TEXT` characters.
 */

const STACK_KEYS = ['stack', 'nativeStackIOS', 'nativeStackAndroid'];

/** the most bytes of one buffer that are shown */
export const MAX_BYTES = 4096;
/** the most characters of one text that are shown */
export const MAX_TEXT = 100000;

const toHex = (bytes: Uint8Array): string => {
    const shown = bytes.length > MAX_BYTES ? bytes.subarray(0, MAX_BYTES) : bytes;
    const hex = Array.from(shown, (byte) => byte.toString(16).padStart(2, '0')).join('');
    return bytes.length > MAX_BYTES ? `${hex}… (the first ${MAX_BYTES} of ${bytes.length} bytes)` : hex;
};

// All own fields of the error, also the ones that a loop over the keys does not give (`message`, `cause`).
const errorFields = (error: Error): Record<string, unknown> => {
    const fields: Record<string, unknown> = { name: error.name, message: error.message };
    Object.getOwnPropertyNames(error).forEach((key) => {
        if (STACK_KEYS.indexOf(key) === -1) fields[key] = (error as any)[key];
    });
    return fields;
};

const plain = (value: unknown, seen: unknown[]): unknown => {
    if (typeof value === 'bigint') return `${value}n`;
    if (typeof value === 'function') return '[function]';
    if (typeof value === 'symbol') return String(value);
    if (value === undefined) return '[undefined]';
    if (typeof value === 'number' && !Number.isFinite(value)) return String(value);
    if (value === null || typeof value !== 'object') return value;
    if (seen.indexOf(value) > -1) return '[circular]';

    const next = [...seen, value];
    if (value instanceof ArrayBuffer) return `hex:${toHex(new Uint8Array(value))}`;
    if (ArrayBuffer.isView(value)) {
        return `hex:${toHex(new Uint8Array(value.buffer, value.byteOffset, value.byteLength))}`;
    }
    if (value instanceof Date) return Number.isNaN(value.getTime()) ? 'Invalid Date' : value.toISOString();
    if (value instanceof Error) return plain(errorFields(value), next);
    if (value instanceof Map) return { Map: Array.from(value.entries(), (entry) => plain(entry, next)) };
    if (value instanceof Set) return { Set: Array.from(value.values(), (item) => plain(item, next)) };
    if (Array.isArray(value)) return value.map((item) => plain(item, next));

    const out: Record<string, unknown> = {};
    Object.keys(value).forEach((key) => {
        out[key] = plain((value as Record<string, unknown>)[key], next);
    });
    return out;
};

/**
 * @param value the result or the error of a call, as the call gave it
 * @returns the value as text: a string as it is, everything else as JSON with an indent of 2
 */
const cut = (text: string): string =>
    text.length > MAX_TEXT
        ? `${text.slice(0, MAX_TEXT)}… (the first ${MAX_TEXT} of ${text.length} characters)`
        : text;

export const formatRaw = (value: unknown): string => {
    if (typeof value === 'string') return cut(value);
    if (value === undefined) return 'undefined';
    try {
        return cut(JSON.stringify(plain(value, []), null, 2));
    } catch (error: any) {
        return `[this value can not be shown as text: ${error?.message ?? error}]`;
    }
};
