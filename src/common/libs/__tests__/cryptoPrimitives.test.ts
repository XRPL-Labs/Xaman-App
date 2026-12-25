/* eslint-disable max-len */

import crypto from 'crypto';
import fs from 'fs';
import path from 'path';

import { NativeModules } from 'react-native';

import CryptoPrimitives, {
    CryptoPrimitiveError,
    CRYPTO_ERROR_CODES,
    MLDSA_PARAMETER_NAMES,
    toCryptoErrorCode,
    UOV_PQOV_SETS,
    uovCanonicalParams,
    uovSizes,
} from '../cryptoPrimitives';

const CryptoPrimitivesNames = MLDSA_PARAMETER_NAMES as Record<string, string[]>;

const OPERATIONS = [
    'digest',
    'hmac',
    'aesEncrypt',
    'aesDecrypt',
    'pbkdf2',
    'hkdf',
    'scrypt',
    'argon2id',
    'generateKeyPair',
    'getPublicKey',
    'sign',
    'verify',
    'keyAgreement',
    'kemEncapsulate',
    'kemDecapsulate',
    'randomBytes',
    'xof',
    'uovPublicKey',
    'uovSign',
    'uovVerify',
    'mldsaPublicKey',
    'mldsaSign',
    'mldsaVerify',
];

describe('CryptoPrimitives', () => {
    const original = NativeModules.CryptoModule;

    afterEach(() => {
        NativeModules.CryptoModule = original;
    });

    const install = (methods: Record<string, any>) => {
        NativeModules.CryptoModule = { ...original, ...methods };
    };

    const rejection = async (promise: Promise<any>): Promise<CryptoPrimitiveError> => {
        try {
            await promise;
        } catch (error: any) {
            return error;
        }
        throw new Error('the call did not reject');
    };

    it('has one function for each native operation, and gives the params and the result unchanged', async () => {
        // randomBytesSync is the one function that does not give a Promise (it has its own test); uovSecretSeed
        // is a JS rule on top of the native xof
        expect(Object.keys(CryptoPrimitives).sort()).toEqual(
            [...OPERATIONS, 'getCapabilities', 'randomBytesSync', 'uovSecretSeed'].sort(),
        );
        for (const operation of OPERATIONS) {
            const native = jest.fn(() => Promise.resolve(`result of ${operation}`));
            install({ [operation]: native });
            // the ML-DSA functions refuse a name that they do not know (see the tests below)
            const params = operation.startsWith('mldsa')
                ? { parameterSet: 44, encoding: 'hex' }
                : { algorithm: 'p256', data: '00', encoding: 'hex' };
            // eslint-disable-next-line no-await-in-loop
            expect(await (CryptoPrimitives as any)[operation](params)).toBe(`result of ${operation}`);
            expect(native).toHaveBeenCalledTimes(1);
            expect(native).toHaveBeenCalledWith(params);
        }
    });

    it('getCapabilities calls the native module without arguments', async () => {
        const capabilities = { version: 1, platform: 'ios', kem: [] };
        const native = jest.fn(() => Promise.resolve(capabilities));
        install({ getCapabilities: native });
        expect(await CryptoPrimitives.getCapabilities()).toBe(capabilities);
        expect(native).toHaveBeenCalledWith();
    });

    it('looks the native module up at the time of the call', async () => {
        // an app version without the native methods (an OTA update on an older native build)
        NativeModules.CryptoModule = { sha256: jest.fn() };
        const missing = await rejection(CryptoPrimitives.digest({ hash: 'sha256', data: '00' }));
        expect(missing).toBeInstanceOf(CryptoPrimitiveError);
        expect(missing.code).toBe('NOT_SUPPORTED');
        expect(missing.operation).toBe('digest');
        expect(missing.native).toEqual({ operation: 'digest' });

        NativeModules.CryptoModule = undefined;
        expect((await rejection(CryptoPrimitives.getCapabilities())).code).toBe('NOT_SUPPORTED');

        install({ digest: jest.fn(() => Promise.resolve('aa')) });
        expect(await CryptoPrimitives.digest({ hash: 'sha256', data: '00' })).toBe('aa');
    });

    it('refuses params that are not an object, without a native call', async () => {
        const native = jest.fn(() => Promise.resolve('aa'));
        install({ digest: native });
        for (const params of [null, undefined, 'text', 5, ['a']]) {
            // eslint-disable-next-line no-await-in-loop
            const error = await rejection(CryptoPrimitives.digest(params as any));
            expect(error.code).toBe('INVALID_INPUT');
        }
        expect(native).not.toHaveBeenCalled();
    });

    it('refuses a call without the params object for every function that has params', async () => {
        const names = Object.keys(CryptoPrimitives).filter(
            (name) => name !== 'getCapabilities' && name !== 'randomBytesSync',
        );
        expect(names.length).toBeGreaterThan(10);
        const mocks: Record<string, jest.Mock> = {};
        names.forEach((name) => {
            mocks[name] = jest.fn(() => Promise.resolve('aa'));
        });
        install(mocks);
        for (const name of names) {
            // eslint-disable-next-line no-await-in-loop
            const error = await rejection((CryptoPrimitives as any)[name]());
            expect(error.code).toBe('INVALID_INPUT');
            expect(error.operation).toBe(name);
            expect(mocks[name]).not.toHaveBeenCalled();
        }
    });

    it('calls a function without params with no argument', async () => {
        const native = jest.fn(() => Promise.resolve({ version: 1 }));
        install({ getCapabilities: native });
        await CryptoPrimitives.getCapabilities();
        expect(native).toHaveBeenCalledWith();
    });

    it('gives the stable value and the native facts of an iOS error', async () => {
        // the form that React Native gives for reject(code, message, NSError) on iOS
        const nativeError: any = new Error('aesDecrypt: the data, tag, key, iv and aad do not match');
        nativeError.code = 'DECRYPT_FAILED';
        nativeError.domain = 'XamanCrypto';
        nativeError.userInfo = {
            code: 'DECRYPT_FAILED',
            operation: 'aesDecrypt',
            platform: 'ios',
            nativeDomain: 'CryptoKit.CryptoKitError',
            nativeCode: 3,
            nativeMessage: 'authenticationFailure',
        };
        install({ aesDecrypt: jest.fn(() => Promise.reject(nativeError)) });
        const error = await rejection(
            CryptoPrimitives.aesDecrypt({ mode: 'gcm', key: '00', iv: '00', data: '00', tag: '00' }),
        );
        expect(error).toBeInstanceOf(CryptoPrimitiveError);
        expect(error).toBeInstanceOf(Error);
        expect(error.name).toBe('CryptoPrimitiveError');
        expect(error.code).toBe('DECRYPT_FAILED');
        expect(error.operation).toBe('aesDecrypt');
        expect(error.message).toBe('aesDecrypt: the data, tag, key, iv and aad do not match');
        expect(error.native).toEqual({
            operation: 'aesDecrypt',
            platform: 'ios',
            code: 'DECRYPT_FAILED',
            domain: 'CryptoKit.CryptoKitError',
            nativeCode: 3,
            message: 'authenticationFailure',
        });
    });

    it('gives the OSStatus of an iOS error', async () => {
        const nativeError: any = new Error('pbkdf2: failed');
        nativeError.code = 'OPERATION_FAILED';
        nativeError.userInfo = { code: 'OPERATION_FAILED', operation: 'pbkdf2', platform: 'ios', osStatus: -4300 };
        install({ pbkdf2: jest.fn(() => Promise.reject(nativeError)) });
        const error = await rejection(
            CryptoPrimitives.pbkdf2({ hash: 'sha256', password: '70', salt: '', iterations: 1, length: 32 }),
        );
        expect(error.code).toBe('OPERATION_FAILED');
        expect(error.native).toEqual({ operation: 'pbkdf2', platform: 'ios', code: 'OPERATION_FAILED', osStatus: -4300 });
    });

    it('gives the stable value and the native facts of an Android error', async () => {
        // the form that React Native gives for promise.reject(code, message, userInfo) on Android
        const nativeError: any = new Error('aesDecrypt: the data, tag, key, iv and aad do not match');
        nativeError.code = 'DECRYPT_FAILED';
        nativeError.userInfo = {
            operation: 'aesDecrypt',
            platform: 'android',
            exceptionClass: 'javax.crypto.AEADBadTagException',
            exceptionMessage: 'error:1e000065:Cipher functions:OPENSSL_internal:BAD_DECRYPT',
        };
        install({ aesDecrypt: jest.fn(() => Promise.reject(nativeError)) });
        const error = await rejection(
            CryptoPrimitives.aesDecrypt({ mode: 'gcm', key: '00', iv: '00', data: '00', tag: '00' }),
        );
        expect(error.code).toBe('DECRYPT_FAILED');
        expect(error.native).toEqual({
            operation: 'aesDecrypt',
            platform: 'android',
            code: 'DECRYPT_FAILED',
            exceptionClass: 'javax.crypto.AEADBadTagException',
            message: 'error:1e000065:Cipher functions:OPENSSL_internal:BAD_DECRYPT',
        });
    });

    it('maps an unknown native value to OPERATION_FAILED and keeps the value', async () => {
        const nativeError: any = new Error('something new');
        nativeError.code = 'A_VALUE_OF_A_LATER_VERSION';
        install({ sign: jest.fn(() => Promise.reject(nativeError)) });
        const error = await rejection(CryptoPrimitives.sign({ algorithm: 'ed25519', privateKey: '00', data: '00' }));
        expect(error.code).toBe('OPERATION_FAILED');
        expect(error.native).toEqual({ operation: 'sign', code: 'A_VALUE_OF_A_LATER_VERSION' });

        // an error without any field (a bridge failure)
        // eslint-disable-next-line prefer-promise-reject-errors
        install({ sign: jest.fn(() => Promise.reject(undefined)) });
        const bare = await rejection(CryptoPrimitives.sign({ algorithm: 'ed25519', privateKey: '00', data: '00' }));
        expect(bare.code).toBe('OPERATION_FAILED');
        expect(bare.message).toBe('sign: failed');
        expect(bare.native).toEqual({ operation: 'sign' });

        for (const code of CRYPTO_ERROR_CODES) {
            expect(toCryptoErrorCode({ code })).toBe(code);
        }
        expect(toCryptoErrorCode({})).toBe('OPERATION_FAILED');
        expect(toCryptoErrorCode({ code: '-1' })).toBe('OPERATION_FAILED');
    });

    it('randomBytes: the params go to the native method', async () => {
        const native = jest.fn(() => Promise.resolve('00ff'));
        install({ randomBytes: native });
        expect(await CryptoPrimitives.randomBytes({ length: 2 })).toBe('00ff');
        expect(native).toHaveBeenCalledWith({ length: 2 });
    });

    it('randomBytesSync: checks the parameters and the answer of the native method', () => {
        const failure = (call: () => any): CryptoPrimitiveError => {
            try {
                call();
            } catch (error: any) {
                return error;
            }
            throw new Error('the call did not throw');
        };
        const native = jest.fn((length: number, encoding: string) =>
            encoding === 'hex' ? 'ab'.repeat(length) : Buffer.alloc(length, 0xab).toString('base64'),
        );
        install({ randomBytesSync: native });
        expect(CryptoPrimitives.randomBytesSync(0)).toBe('');
        expect(CryptoPrimitives.randomBytesSync(3)).toBe('ababab');
        expect(native).toHaveBeenLastCalledWith(3, 'hex');
        expect(CryptoPrimitives.randomBytesSync(4, 'base64')).toBe('q6urqw==');
        expect(CryptoPrimitives.randomBytesSync(65536).length).toBe(131072);

        // parameters that are not valid: no native call
        native.mockClear();
        for (const length of [-1, 1.5, 65537, NaN, Infinity, '16', null, undefined, true]) {
            const error = failure(() => CryptoPrimitives.randomBytesSync(length as any));
            expect(error.code).toBe('INVALID_INPUT');
            expect(error.operation).toBe('randomBytesSync');
        }
        expect(failure(() => CryptoPrimitives.randomBytesSync(16, 'utf8' as any)).code).toBe('INVALID_INPUT');
        expect(native).not.toHaveBeenCalled();

        // the native method gives null (the generator failed), or an answer that is too short, or it throws:
        // an error, never fewer bytes
        for (const answer of [null, undefined, '', 'abab', 5, {}]) {
            install({ randomBytesSync: jest.fn(() => answer) });
            expect(failure(() => CryptoPrimitives.randomBytesSync(16)).code).toBe('OPERATION_FAILED');
        }
        install({
            randomBytesSync: jest.fn(() => {
                throw new Error('bridge');
            }),
        });
        expect(failure(() => CryptoPrimitives.randomBytesSync(16)).code).toBe('OPERATION_FAILED');

        // a native build of before the method
        NativeModules.CryptoModule = { ...original };
        expect(failure(() => CryptoPrimitives.randomBytesSync(16)).code).toBe('NOT_SUPPORTED');
    });

    it('has the parameter sets of the pqov library as data, with their sizes', () => {
        // public key bytes (classic, compressed) and signature bytes of the 4 sets (the pqov documentation)
        const expected: Record<string, [number, number, number]> = {
            OV_16_160_64: [412160, 66576, 96],
            OV_256_119_45: [321300, 46591, 135],
            OV_256_193_72: [1347912, 189232, 209],
            OV_256_259_96: [3232320, 446992, 275],
        };
        expect(Object.keys(UOV_PQOV_SETS).sort()).toEqual(Object.keys(expected).sort());
        for (const [name, [classic, compressed, signature]] of Object.entries(expected)) {
            const set = (UOV_PQOV_SETS as any)[name];
            expect(set).toMatchObject({ hash: 'shake256', expander: 'aes128ctr', saltBytes: 16, secretSeedBytes: 32, publicSeedBytes: 16 });
            expect(uovSizes({ ...set, keyForm: 'classic' })).toEqual({ publicKeyBytes: classic, signatureBytes: signature });
            expect(uovSizes({ ...set, keyForm: 'compressed' })).toEqual({ publicKeyBytes: compressed, signatureBytes: signature });
        }
        // the set of the Xahau proposal (xahaud pull request 892): 46,591 and 135 bytes
        expect(uovSizes({ ...UOV_PQOV_SETS.OV_256_119_45, keyForm: 'compressed' })).toEqual({ publicKeyBytes: 46591, signatureBytes: 135 });
    });

    it('makes a different secret seed for each parameter set (one seed, one parameter set)', async () => {
        // the native xof of the test: SHAKE of Node
        const xof = jest.fn(({ hash, data, length }: any) =>
            Promise.resolve(crypto.createHash(hash, { outputLength: length }).update(Buffer.from(data, 'hex')).digest('hex')),
        );
        install({ xof });
        const master = '000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f';
        const ledgerSet = { ...UOV_PQOV_SETS.OV_256_119_45, keyForm: 'compressed' as const };
        expect(uovCanonicalParams(ledgerSet)).toBe(
            'field=256;n=119;m=45;hash=shake256;expander=aes128ctr;saltBytes=16;secretSeedBytes=32;publicSeedBytes=16;keyForm=compressed',
        );
        const seed = await CryptoPrimitives.uovSecretSeed({ params: ledgerSet, master });
        // the rule, written out
        const input = Buffer.concat([
            Buffer.from('Xaman UOV secret seed v1'),
            Buffer.from([0]),
            Buffer.from(uovCanonicalParams(ledgerSet)),
            Buffer.from([0]),
            Buffer.from(master, 'hex'),
        ]);
        expect(seed).toBe(crypto.createHash('shake256', { outputLength: 32 }).update(input).digest('hex'));
        expect(xof).toHaveBeenCalledWith({ hash: 'shake256', data: input.toString('hex'), length: 32 });
        // the same master, upper case hex: the same seed
        expect(await CryptoPrimitives.uovSecretSeed({ params: ledgerSet, master: master.toUpperCase() })).toBe(seed);
        // every other parameter set gets another seed: n, m, the field, the hash, the expander, the lengths, the key form
        const others: any[] = [
            { ...ledgerSet, n: 120 },
            { ...ledgerSet, m: 44 },
            { ...ledgerSet, field: 16, n: 118, m: 44 },
            { ...ledgerSet, hash: 'shake128' },
            { ...ledgerSet, expander: 'aes128ctr-4r' },
            { ...ledgerSet, saltBytes: 24 },
            { ...ledgerSet, keyForm: 'classic' },
            { ...UOV_PQOV_SETS.OV_256_193_72, keyForm: 'compressed' },
        ];
        const seeds = new Set([seed]);
        for (const params of others) {
            // eslint-disable-next-line no-await-in-loop
            seeds.add(await CryptoPrimitives.uovSecretSeed({ params, master }));
        }
        expect(seeds.size).toBe(others.length + 1);
        // the seed has the length of the parameter set, and a shorter one is not the start of a longer one
        const long = await CryptoPrimitives.uovSecretSeed({ params: { ...ledgerSet, secretSeedBytes: 64 }, master });
        expect(long).toHaveLength(128);
        expect(long.startsWith(seed)).toBe(false);
        // refusals, without a native call
        xof.mockClear();
        for (const bad of [
            { params: ledgerSet, master: '00'.repeat(15) },
            { params: ledgerSet, master: 'zz'.repeat(32) },
            { params: ledgerSet },
            { params: { ...ledgerSet, keyForm: undefined }, master },
            { params: { ...ledgerSet, n: '119' }, master },
            { master },
        ]) {
            // eslint-disable-next-line no-await-in-loop
            const error = await rejection(CryptoPrimitives.uovSecretSeed(bad as any));
            expect(error).toBeInstanceOf(CryptoPrimitiveError);
            expect(error.code).toBe('INVALID_INPUT');
            expect(error.message).not.toContain(master);
        }
        expect(xof).not.toHaveBeenCalled();
        // the text of a parameter set takes known values only, so two sets never give one text
        for (const bad of [
            { ...ledgerSet, hash: 'shake256;expander=aes128ctr' },
            { ...ledgerSet, expander: 'aes256ctr' },
            { ...ledgerSet, keyForm: 'compressed;x=1' },
            { ...ledgerSet, n: 119.5 },
            { ...ledgerSet, n: -119 },
            { ...ledgerSet, m: Number.MAX_SAFE_INTEGER + 2 },
            { ...ledgerSet, saltBytes: '16' },
            null,
        ]) {
            expect(() => uovCanonicalParams(bad as any)).toThrow(CryptoPrimitiveError);
            // eslint-disable-next-line no-await-in-loop
            expect((await rejection(CryptoPrimitives.uovSecretSeed({ params: bad as any, master }))).code).toBe('INVALID_INPUT');
        }
        expect(xof).not.toHaveBeenCalled();
    });

    it('gives the parameter set of a UOV call to the native module as it is', async () => {
        const native = jest.fn(() => Promise.resolve('00'));
        install({ uovSign: native });
        const call = { params: { ...UOV_PQOV_SETS.OV_256_119_45, keyForm: 'compressed' as const }, secretSeed: '00'.repeat(32), message: 'ff' };
        expect(await CryptoPrimitives.uovSign(call)).toBe('00');
        expect(native).toHaveBeenCalledWith(call);
        // a native build before the UOV engine: NOT_SUPPORTED without a native call
        NativeModules.CryptoModule = { ...original, digest: jest.fn() };
        const missing = await rejection(CryptoPrimitives.uovSign(call));
        expect(missing.code).toBe('NOT_SUPPORTED');
        expect((await rejection(CryptoPrimitives.xof({ hash: 'shake256', data: '', length: 32 }))).code).toBe('NOT_SUPPORTED');
    });

    describe('ML-DSA: parameter names and null', () => {
        const seed = '11'.repeat(32);
        const calls = {
            mldsaPublicKey: { parameterSet: 44, seed },
            mldsaSign: { parameterSet: 44, seed, data: '00' },
            mldsaVerify: { parameterSet: 44, publicKey: '00', data: '00', signature: '00' },
        } as Record<string, Record<string, unknown>>;

        it('refuses a name that this version does not know, without a native call', async () => {
            for (const [operation, params] of Object.entries(calls)) {
                const native = jest.fn(() => Promise.resolve('never'));
                install({ [operation]: native });
                for (const name of ['rnd', 'random', 'contex', 'Context', 'externalMU', 'prehash', 'hash', 'algorithm']) {
                    // eslint-disable-next-line no-await-in-loop
                    const error = await rejection((CryptoPrimitives as any)[operation]({ ...params, [name]: '00' }));
                    expect(`${operation} ${name}: ${error.code}`).toBe(`${operation} ${name}: INVALID_INPUT`);
                    expect(error).toBeInstanceOf(CryptoPrimitiveError);
                    expect(error.operation).toBe(operation);
                    // the text has no value of the call
                    expect(error.message).not.toContain(seed);
                }
                expect(native).not.toHaveBeenCalled();
            }
            // the names of one function are not names of another one
            install({ mldsaPublicKey: jest.fn(), mldsaVerify: jest.fn(), mldsaSign: jest.fn() });
            const other = [
                CryptoPrimitives.mldsaPublicKey({ ...calls.mldsaPublicKey, data: '00' } as any),
                CryptoPrimitives.mldsaVerify({ ...calls.mldsaVerify, deterministic: true } as any),
                CryptoPrimitives.mldsaVerify({ ...calls.mldsaVerify, seed } as any),
                CryptoPrimitives.mldsaSign({ ...calls.mldsaSign, publicKey: '00' } as any),
            ];
            for (const promise of other) {
                // eslint-disable-next-line no-await-in-loop
                expect((await rejection(promise)).code).toBe('INVALID_INPUT');
            }
        });

        it('refuses null for every name: null is not "the option is not there"', async () => {
            for (const [operation, params] of Object.entries(calls)) {
                const native = jest.fn(() => Promise.resolve('never'));
                install({ [operation]: native });
                expect(CryptoPrimitivesNames[operation].length).toBeGreaterThanOrEqual(4);
                for (const name of CryptoPrimitivesNames[operation]) {
                    // eslint-disable-next-line no-await-in-loop
                    const error = await rejection((CryptoPrimitives as any)[operation]({ ...params, [name]: null }));
                    expect(`${operation} ${name}: ${error.code}`).toBe(`${operation} ${name}: INVALID_INPUT`);
                }
                expect(native).not.toHaveBeenCalled();
            }
        });

        it('takes undefined as "not there" and does not send it; sends every known name unchanged', async () => {
            const native = jest.fn((received: Record<string, unknown>) =>
                Promise.resolve(Object.keys(received).sort().join(',')),
            );
            install({ mldsaSign: native, mldsaVerify: native, mldsaPublicKey: native });
            const withUndefined = {
                ...calls.mldsaSign,
                context: undefined,
                preHash: undefined,
                externalMu: undefined,
                deterministic: undefined,
            };
            expect(await CryptoPrimitives.mldsaSign(withUndefined as any)).toBe('data,parameterSet,seed');
            // also an unknown name that is undefined: it is not there
            expect(await CryptoPrimitives.mldsaSign({ ...calls.mldsaSign, rnd: undefined } as any)).toBe(
                'data,parameterSet,seed',
            );
            const all = {
                encoding: 'hex',
                parameterSet: 87,
                secretKey: 'aa',
                data: '00',
                context: 'c0',
                preHash: 'sha512',
                externalMu: false,
                deterministic: true,
            };
            await CryptoPrimitives.mldsaSign(all as any);
            expect(native).toHaveBeenLastCalledWith(all);
            const verify = {
                encoding: 'base64',
                parameterSet: 65,
                publicKey: 'AA==',
                signature: 'AA==',
                data: '',
                context: '',
                preHash: 'shake256',
                externalMu: false,
            };
            await CryptoPrimitives.mldsaVerify(verify as any);
            expect(native).toHaveBeenLastCalledWith(verify);
        });

        it('refuses params that are not an object, and gives NOT_SUPPORTED without the engine', async () => {
            install({ mldsaSign: jest.fn() });
            for (const bad of [undefined, null, 'text', 5, ['a']]) {
                // eslint-disable-next-line no-await-in-loop
                expect((await rejection((CryptoPrimitives as any).mldsaSign(bad))).code).toBe('INVALID_INPUT');
            }
            // a build without the engine (Android before its part, an older build)
            NativeModules.CryptoModule = { ...original };
            expect((await rejection(CryptoPrimitives.mldsaSign(calls.mldsaSign as any))).code).toBe('NOT_SUPPORTED');
        });
    });

    it('does not change the functions that the app uses today', () => {
        // the mock of the native module in the tests has the present functions only: the wrapper adds nothing to it
        expect(Object.keys(original).sort()).toEqual(['hmac256', 'randomKey', 'randomKeySync', 'sha1', 'sha256', 'sha512']);
        const source = fs.readFileSync(path.join(__dirname, '..', 'crypto.ts'), 'utf8');
        expect(source).not.toContain('cryptoPrimitives');
    });

    it('is imported by the passcode hash and the test pages only (one known user in the app)', () => {
        // The one feature that uses the primitives: the hash of a new passcode (issue 621, passcodeScheme.ts:
        // Argon2id and its random salt). A new user must be added here on purpose.
        const root = path.join(__dirname, '..', '..', '..');
        // Two folders may use them: the test pages of the developer panel (issue 745: the post-quantum engine;
        // issues 615 and 621: the known answers and the times of the primitives). The pages work on public test
        // vectors and fixed test inputs only, after a tap of the user; their own tests check that.
        const featureTests = path.join(root, 'screens', 'Settings', 'Advanced', 'DeveloperSettings', 'FeatureTests');
        const testPages = [path.join(featureTests, 'PostQuantum'), path.join(featureTests, 'CryptoPrimitives')];
        const users: string[] = [];
        const walk = (directory: string) => {
            for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
                const full = path.join(directory, entry.name);
                if (entry.isDirectory()) {
                    if (entry.name !== '__tests__' && entry.name !== 'node_modules' && !testPages.includes(full)) {
                        walk(full);
                    }
                } else if (/\.(ts|tsx|js)$/.test(entry.name) && !full.endsWith(path.join('libs', 'cryptoPrimitives.ts'))) {
                    if (fs.readFileSync(full, 'utf8').includes('cryptoPrimitives')) users.push(path.relative(root, full));
                }
            }
        };
        walk(root);
        expect(users).toEqual([path.join('common', 'libs', 'passcodeScheme.ts')]);
        // the folders of the test pages are there (a wrong path would make the line above pass for nothing)
        testPages.forEach((testPage) => expect(fs.existsSync(testPage)).toBe(true));
        expect(fs.readFileSync(path.join(root, '..', 'index.js'), 'utf8')).not.toContain('cryptoPrimitives');
    });
});
