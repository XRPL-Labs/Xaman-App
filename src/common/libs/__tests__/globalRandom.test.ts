/**
 * crypto.getRandomValues as global.ts installs it: the function that gives every library its random bytes, for
 * accounts, keys, nonces and ids. This file checks the native method that global.ts takes the bytes from, and
 * that an account is made from exactly those bytes. The function itself (every kind of array, each wrong
 * answer) has its tests in randomValues.test.ts.
 */

/* eslint-disable global-require, @typescript-eslint/no-var-requires, no-bitwise, no-restricted-syntax */

type NativeCall = { method: string; args: any[]; answer: any };

// names in variables: the module resolver of babel must not change them to the browser packages
const NODE_CRYPTO = 'crypto';
const RANDOMBYTES = 'randombytes';
const RANDOMBYTES_BROWSER = 'randombytes/browser';

const savedGlobals = () => ({
    process: global.process,
    Buffer: global.Buffer,
    windowCrypto: (global as any).window.crypto,
    self: (global as any).self,
    crypto: Object.getOwnPropertyDescriptor(globalThis, 'crypto'),
});

// global.ts sets these: put back what jest had
const restoreGlobals = (saved: ReturnType<typeof savedGlobals>) => {
    global.process = saved.process;
    global.Buffer = saved.Buffer;
    (global as any).window.crypto = saved.windowCrypto;
    (global as any).self = saved.self;
    if (saved.crypto) {
        Object.defineProperty(globalThis, 'crypto', saved.crypto);
    } else {
        delete (globalThis as any).crypto;
    }
};

describe('crypto.getRandomValues (global.ts): the native method', () => {
    const calls: NativeCall[] = [];
    // the answer of the native stub; default: `count` bytes that go up (01 02 03 ...), so that each byte is known
    const known = (count: number) =>
        Array.from({ length: count }, (_, index) => ((index + 1) & 0xff).toString(16).padStart(2, '0')).join('');
    let answerFor: (count: number, method: string) => any = known;
    let saved: ReturnType<typeof savedGlobals>;

    /** Loads global.ts with a native crypto module that has the given methods; gives the override. */
    const load = (methods: ('randomBytesSync' | 'randomKeySync')[]) => {
        const nativeModule: Record<string, any> = {};
        if (methods.includes('randomBytesSync')) {
            nativeModule.randomBytesSync = (...args: any[]) => {
                const answer = answerFor(args[0], 'randomBytesSync');
                calls.push({ method: 'randomBytesSync', args, answer });
                return answer;
            };
        }
        if (methods.includes('randomKeySync')) {
            nativeModule.randomKeySync = (...args: any[]) => {
                const answer = answerFor(args[0], 'randomKeySync');
                calls.push({ method: 'randomKeySync', args, answer });
                return answer;
            };
        }
        let override: any;
        jest.isolateModules(() => {
            jest.doMock('react-native', () => ({ NativeModules: { CryptoModule: nativeModule } }));
            require('../../../../global');
            override = (global as any).window.crypto.getRandomValues;
        });
        return override as (array: any) => any;
    };

    beforeAll(() => {
        saved = savedGlobals();
        (global as any).__DEV__ = true;
    });

    beforeEach(() => {
        calls.length = 0;
        answerFor = known;
        delete (global as any).window.crypto;
    });

    afterAll(() => {
        restoreGlobals(saved);
        jest.dontMock('react-native');
    });

    const bytesOf = (array: ArrayBufferView) =>
        Array.from(new Uint8Array(array.buffer, array.byteOffset, array.byteLength));
    const knownBytes = (count: number) => Array.from({ length: count }, (_, index) => (index + 1) & 0xff);

    it('takes the bytes from randomBytesSync(length, hex) when the native module has it', () => {
        const getRandomValues = load(['randomBytesSync', 'randomKeySync']);
        const array = new Uint8Array(16);
        expect(getRandomValues(array)).toBe(array);
        expect(Array.from(array)).toEqual(knownBytes(16));
        expect(calls).toEqual([{ method: 'randomBytesSync', args: [16, 'hex'], answer: known(16) }]);

        // every byte of an array of words, in one call
        calls.length = 0;
        const words = new Uint32Array(8);
        getRandomValues(words);
        expect(calls.map((call) => [call.method, call.args])).toEqual([['randomBytesSync', [32, 'hex']]]);
        expect(bytesOf(words)).toEqual(knownBytes(32));
    });

    it('takes the bytes from randomKeySync(length) on a native build without randomBytesSync', () => {
        // hex in upper case is hex too (both natives give lower case)
        answerFor = (count) => known(count).toUpperCase();
        const getRandomValues = load(['randomKeySync']);
        const array = new Uint16Array(4);
        getRandomValues(array);
        expect(calls).toEqual([{ method: 'randomKeySync', args: [8], answer: known(8).toUpperCase() }]);
        expect(bytesOf(array)).toEqual(knownBytes(8));
    });

    it('never goes to the other method when randomBytesSync fails: it throws, the array is not changed', () => {
        const getRandomValues = load(['randomBytesSync', 'randomKeySync']);
        const bad: any[] = [null, undefined, '', known(15), known(17), `${known(15)}zz`, 16, {}];
        for (const answer of bad) {
            calls.length = 0;
            answerFor = (count, method) => (method === 'randomBytesSync' ? answer : known(count));
            const array = new Uint8Array(16).fill(0x5a);
            expect(() => getRandomValues(array)).toThrow('gave no valid answer');
            expect(Array.from(array)).toEqual(new Array(16).fill(0x5a));
            expect(calls.map((call) => call.method)).toEqual(['randomBytesSync']);
        }
        // an exception of the native method goes on to the caller
        calls.length = 0;
        answerFor = (count, method) => {
            if (method === 'randomBytesSync') {
                throw new Error('native failed');
            }
            return known(count);
        };
        const array = new Uint8Array(16).fill(0x5a);
        expect(() => getRandomValues(array)).toThrow('native failed');
        expect(Array.from(array)).toEqual(new Array(16).fill(0x5a));
        expect(calls).toEqual([]);
    });

    it('asks the native method for at most 65536 bytes in one call (its limit)', () => {
        answerFor = (count) => 'ab'.repeat(count);
        const getRandomValues = load(['randomBytesSync']);
        const large = new Uint8Array(65536 + 100);
        getRandomValues(large);
        expect(calls.map((call) => call.args)).toEqual([
            [65536, 'hex'],
            [100, 'hex'],
        ]);
        expect(large.every((value) => value === 0xab)).toBe(true);
    });

    it('makes no native call for an array of 0 bytes, and refuses a value that is not an integer typed array', () => {
        const getRandomValues = load(['randomBytesSync', 'randomKeySync']);
        const empty = new Uint8Array(0);
        expect(getRandomValues(empty)).toBe(empty);
        for (const value of [[0, 0], new Float32Array(4), new ArrayBuffer(8), null, undefined, 'text', 16]) {
            expect(() => getRandomValues(value)).toThrow(TypeError);
        }
        expect(calls).toEqual([]);
    });
});

/**
 * The libraries that make accounts, with this override as their only source of random bytes (as in the app:
 * Hermes has no crypto object of its own). The account is the account of exactly the bytes that native gave,
 * and no account is made when native gives no bytes.
 *
 * In the app bundle the libraries get to the override through the browser files of their packages
 * (globalThis.crypto / self.crypto). Jest loads the files for Node, so here the generator of Node's crypto
 * module is the override too: a library has no other source. (That each library of the real bundle gets to the
 * override is a check on the bundle itself, not this test.)
 */
describe('account generation takes its bytes from crypto.getRandomValues', () => {
    const given: string[] = [];
    let nativeFails = false;
    let saved: ReturnType<typeof savedGlobals>;
    let lib: any;
    let keypairs: any;
    let bip39: any;

    beforeAll(() => {
        saved = savedGlobals();
        (global as any).__DEV__ = true;
        delete (global as any).window.crypto;

        const nodeCrypto = jest.requireActual(NODE_CRYPTO);
        const nativeModule = {
            randomBytesSync: (count: number) => {
                if (nativeFails) {
                    return null;
                }
                const hex = nodeCrypto.randomBytes(count).toString('hex');
                given.push(hex);
                return hex;
            },
        };
        jest.isolateModules(() => {
            jest.doMock('react-native', () => ({ NativeModules: { CryptoModule: nativeModule } }));
            require('../../../../global');
            const override = (global as any).window.crypto;
            // what a library finds in the app: `self.crypto` and `globalThis.crypto` are the object of global.ts
            (global as any).self = { crypto: override };
            Object.defineProperty(globalThis, 'crypto', { value: override, configurable: true, writable: true });
            jest.doMock(RANDOMBYTES, () => jest.requireActual(RANDOMBYTES_BROWSER));
            jest.doMock(NODE_CRYPTO, () => {
                const fromOverride = (size: number) => {
                    const bytes = Buffer.alloc(size);
                    override.getRandomValues(bytes);
                    return bytes;
                };
                return { ...nodeCrypto, randomBytes: fromOverride, webcrypto: override };
            });
            lib = require('xrpl-accountlib');
            keypairs = require('ripple-keypairs');
            bip39 = require('bip39');
        });
    });

    beforeEach(() => {
        given.length = 0;
        nativeFails = false;
    });

    afterAll(() => {
        restoreGlobals(saved);
        jest.dontMock('react-native');
        jest.dontMock(RANDOMBYTES);
        jest.dontMock(NODE_CRYPTO);
    });

    const sizes = () => given.map((hex) => hex.length / 2);
    const accountOf = (entropyHex: string, algorithm?: string) =>
        keypairs.deriveAddress(
            keypairs.deriveKeypair(keypairs.generateSeed({ entropy: Buffer.from(entropyHex, 'hex'), algorithm }))
                .publicKey,
        );

    it('secret numbers: 16 native bytes, and the account of exactly those bytes', () => {
        const first = lib.generate.secretNumbers();
        expect(sizes()).toEqual([16]);
        expect(first.address).toBe(accountOf(given[0]));
        const second = lib.generate.secretNumbers();
        expect(sizes()).toEqual([16, 16]);
        expect(second.address).not.toBe(first.address);
        expect(second.address).toBe(accountOf(given[1]));
    });

    it('family seed: 16 native bytes, and the account of exactly those bytes', () => {
        const account = lib.generate.familySeed();
        expect(sizes()).toEqual([16]);
        expect(account.address).toBe(accountOf(given[0]));
        given.length = 0;
        const ed = lib.generate.familySeed({ algorithm: 'ed25519' });
        expect(sizes()).toEqual([16]);
        expect(ed.address).toBe(accountOf(given[0], 'ed25519'));
    });

    it('mnemonic: 32 native bytes are the entropy of the words', () => {
        const account = lib.generate.mnemonic();
        expect(sizes()).toEqual([32]);
        expect(bip39.mnemonicToEntropy(account.secret.mnemonic)).toBe(given[0]);
    });

    it('makes no account when the native module gives no bytes', () => {
        nativeFails = true;
        expect(() => lib.generate.secretNumbers()).toThrow();
        expect(() => lib.generate.familySeed()).toThrow();
        expect(() => lib.generate.mnemonic()).toThrow();
        expect(given).toEqual([]);
    });
});
