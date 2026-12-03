/**
 * crypto.getRandomValues of the app (installed by global.ts before any library loads).
 *
 * Every byte comes from the native secure generator (iOS SecRandomCopyBytes, Android SecureRandom) through the
 * function that the caller gives: a number of bytes in, a hex string of that many bytes out.
 *
 * Rules:
 * - The whole array is filled: byteLength bytes, also for arrays with elements wider than one byte
 *   (Uint16Array, Uint32Array, ...) and for a view on a part of a buffer.
 * - The answer of the native side must be a hex string of the exact length. Any other answer throws, and the
 *   array of the caller stays as it was. There is no fallback to another source.
 * - Only integer typed arrays are accepted, as in the Web Crypto API.
 *
 * Keep this file free of imports: it must not load a library before the override is in place.
 */

export type NativeRandomHex = (length: number) => unknown;

// the largest request to the native side in one call (the Web Crypto limit for one getRandomValues call);
// a larger array is filled in parts
export const RANDOM_CHUNK_BYTES = 65536;

const INTEGER_ARRAYS = [
    'Int8Array',
    'Uint8Array',
    'Uint8ClampedArray',
    'Int16Array',
    'Uint16Array',
    'Int32Array',
    'Uint32Array',
    'BigInt64Array',
    'BigUint64Array',
];

const isIntegerArray = (value: unknown): value is ArrayBufferView => {
    if (!ArrayBuffer.isView(value)) {
        return false;
    }
    // the tag of a typed array is the name of its kind, also for a subclass (Buffer is a Uint8Array)
    return INTEGER_ARRAYS.indexOf(Object.prototype.toString.call(value).slice(8, -1)) > -1;
};

// the value of one hex character, -1 when it is not one
const nibble = (code: number): number => {
    if (code >= 48 && code <= 57) return code - 48;
    if (code >= 97 && code <= 102) return code - 87;
    if (code >= 65 && code <= 70) return code - 55;
    return -1;
};

const invalidAnswer = () => new Error('crypto.getRandomValues: the native random source gave no valid answer');

export const createGetRandomValues = (nativeRandomHex: NativeRandomHex) =>
    function getRandomValues<T extends ArrayBufferView>(array: T): T {
        if (!isIntegerArray(array)) {
            throw new TypeError('crypto.getRandomValues: an integer typed array is required');
        }

        const total = array.byteLength;
        // collect and check all the bytes first: the array of the caller changes only when all of them are valid
        const random = new Uint8Array(total);

        try {
            for (let offset = 0; offset < total; offset += RANDOM_CHUNK_BYTES) {
                const count = Math.min(RANDOM_CHUNK_BYTES, total - offset);
                const hex = nativeRandomHex(count);

                if (typeof hex !== 'string' || hex.length !== count * 2) {
                    throw invalidAnswer();
                }

                for (let i = 0; i < count; i++) {
                    const high = nibble(hex.charCodeAt(i * 2));
                    const low = nibble(hex.charCodeAt(i * 2 + 1));
                    if (high < 0 || low < 0) {
                        throw invalidAnswer();
                    }
                    // eslint-disable-next-line no-bitwise
                    random[offset + i] = (high << 4) | low;
                }
            }

            new Uint8Array(array.buffer, array.byteOffset, total).set(random);
        } finally {
            random.fill(0);
        }

        return array;
    };
