import { randomBytes } from 'crypto';

import { createGetRandomValues, RANDOM_CHUNK_BYTES } from '../randomValues';

/**
 * A stand-in for CryptoModule.randomKeySync: it records each request and what it gave back.
 */
const nativeSource = (answer?: (length: number) => unknown) => {
    const calls: number[] = [];
    const given: string[] = [];
    const source = (length: number) => {
        calls.push(length);
        if (answer) {
            return answer(length);
        }
        const hex = randomBytes(length).toString('hex');
        given.push(hex);
        return hex;
    };
    return { source, calls, given };
};

const bytesOf = (array: ArrayBufferView) =>
    Buffer.from(array.buffer, array.byteOffset, array.byteLength).toString('hex');

describe('getRandomValues', () => {
    it('fills a Uint8Array with the bytes of the native source and returns the same array', () => {
        const { source, calls, given } = nativeSource();
        const array = new Uint8Array(32);

        const result = createGetRandomValues(source)(array);

        expect(result).toBe(array);
        expect(calls).toEqual([32]);
        expect(bytesOf(array)).toBe(given[0]);
    });

    it('fills a Buffer (a subclass of Uint8Array)', () => {
        const { source, calls, given } = nativeSource();
        const array = Buffer.alloc(16);

        createGetRandomValues(source)(array);

        expect(calls).toEqual([16]);
        expect(array.toString('hex')).toBe(given[0]);
    });

    it.each([
        ['Int8Array', Int8Array, 1],
        ['Uint8ClampedArray', Uint8ClampedArray, 1],
        ['Int16Array', Int16Array, 2],
        ['Uint16Array', Uint16Array, 2],
        ['Int32Array', Int32Array, 4],
        ['Uint32Array', Uint32Array, 4],
        ['BigInt64Array', BigInt64Array, 8],
        ['BigUint64Array', BigUint64Array, 8],
    ])('fills every byte of a %s', (_name, TypedArray: any, width) => {
        const { source, calls, given } = nativeSource();
        const array = new TypedArray(8);

        createGetRandomValues(source)(array);

        // 8 elements: the request is for all the bytes, not for 8 bytes
        expect(calls).toEqual([8 * width]);
        expect(bytesOf(array)).toBe(given[0]);
    });

    it('gives a Uint32Array elements above 255', () => {
        // all bytes ff: with one byte for each element the largest value would be 255
        const { source } = nativeSource((length) => 'ff'.repeat(length));
        const array = new Uint32Array(4);

        createGetRandomValues(source)(array);

        expect(Array.from(array)).toEqual([4294967295, 4294967295, 4294967295, 4294967295]);
    });

    it('fills only its own part of a buffer when the array is a view with an offset', () => {
        const { source, calls, given } = nativeSource();
        const whole = new Uint8Array(32);
        const part = new Uint16Array(whole.buffer, 8, 4);

        createGetRandomValues(source)(part);

        expect(calls).toEqual([8]);
        expect(Buffer.from(whole.subarray(0, 8)).toString('hex')).toBe('00'.repeat(8));
        expect(Buffer.from(whole.subarray(8, 16)).toString('hex')).toBe(given[0]);
        expect(Buffer.from(whole.subarray(16)).toString('hex')).toBe('00'.repeat(16));
    });

    it('does not call the native source for an empty array', () => {
        const { source, calls } = nativeSource();
        const array = new Uint8Array(0);

        expect(createGetRandomValues(source)(array)).toBe(array);
        expect(calls).toEqual([]);
    });

    it('fills an array above the limit of one request in parts', () => {
        const { source, calls, given } = nativeSource();
        const array = new Uint8Array(RANDOM_CHUNK_BYTES * 2 + 5);

        createGetRandomValues(source)(array);

        expect(calls).toEqual([RANDOM_CHUNK_BYTES, RANDOM_CHUNK_BYTES, 5]);
        expect(bytesOf(array)).toBe(given.join(''));
    });

    it('accepts upper case and lower case hex', () => {
        const { source } = nativeSource(() => 'AbCdEf0189');
        const array = new Uint8Array(5);

        createGetRandomValues(source)(array);

        expect(bytesOf(array)).toBe('abcdef0189');
    });

    it('gives different bytes on each call', () => {
        const { source } = nativeSource();
        const getRandomValues = createGetRandomValues(source);

        const first = bytesOf(getRandomValues(new Uint8Array(32)));
        const second = bytesOf(getRandomValues(new Uint8Array(32)));

        expect(first).not.toBe(second);
    });

    describe('an answer of the native source that is not valid', () => {
        const before = '0102030405060708090a0b0c0d0e0f10';

        it.each([
            ['null (the iOS failure path)', () => null],
            ['undefined', () => undefined],
            ['an empty string', () => ''],
            ['a string that is too short', (length: number) => 'ab'.repeat(length - 1)],
            ['a string that is too long', (length: number) => 'ab'.repeat(length + 1)],
            ['a string with a character that is not hex', (length: number) => `${'ab'.repeat(length - 1)}zz`],
            ['a string with a space', (length: number) => `${'ab'.repeat(length - 1)} 1`],
            ['a number', (length: number) => length],
            ['an array of bytes', (length: number) => new Array(length).fill(1)],
        ])('throws on %s and leaves the array as it was', (_name, answer) => {
            const { source } = nativeSource(answer);
            const array = Uint8Array.from(Buffer.from(before, 'hex'));

            expect(() => createGetRandomValues(source)(array)).toThrow('gave no valid answer');
            expect(bytesOf(array)).toBe(before);
        });

        it('leaves the array as it was when a later part is not valid', () => {
            let request = 0;
            const { source, calls } = nativeSource((length) => {
                request += 1;
                return request === 1 ? 'ab'.repeat(length) : '';
            });
            const array = new Uint8Array(RANDOM_CHUNK_BYTES + 16);

            expect(() => createGetRandomValues(source)(array)).toThrow('gave no valid answer');
            expect(calls).toEqual([RANDOM_CHUNK_BYTES, 16]);
            expect(array.every((value) => value === 0)).toBe(true);
        });

        it('passes on an error of the native source (the Android failure path)', () => {
            const { source } = nativeSource(() => {
                throw new Error('native random failed');
            });
            const array = Uint8Array.from(Buffer.from(before, 'hex'));

            expect(() => createGetRandomValues(source)(array)).toThrow('native random failed');
            expect(bytesOf(array)).toBe(before);
        });
    });

    describe('an argument that is not an integer typed array', () => {
        it.each([
            ['a plain array', [0, 0, 0, 0]],
            ['a Float32Array', new Float32Array(4)],
            ['a Float64Array', new Float64Array(4)],
            ['a DataView', new DataView(new ArrayBuffer(8))],
            ['an ArrayBuffer', new ArrayBuffer(8)],
            ['a string', 'abcd'],
            ['a number', 16],
            ['null', null],
            ['undefined', undefined],
        ])('throws on %s and does not call the native source', (_name, argument: any) => {
            const { source, calls } = nativeSource();

            expect(() => createGetRandomValues(source)(argument)).toThrow(TypeError);
            expect(calls).toEqual([]);
        });
    });
});
