/**
 * Feature test: the CryptoPrimitives page (issues 615 and 621).
 *
 * This test belongs to the page: the page changes it, with the mocks that the page needs (see README.md of the
 * Feature tests folder).
 *
 * The page runs here on the real JS layer of the module (`@common/libs/cryptoPrimitives`) and a double of the
 * native module. For digest, HMAC, HKDF, PBKDF2, scrypt, AES and SHAKE the double computes the answer with the
 * crypto module of Node (OpenSSL), with the input rules of the module: so a pass proves that the expected values
 * of the page agree with a third implementation, and that the compare of the page takes a right answer. For the
 * other functions (Argon2id, the curves) the double answers from the cases themselves.
 * After each test: no function was called that the page must not reach, and no React warning.
 */
import React from 'react';
import { NativeModules } from 'react-native';
import renderer, { act, ReactTestRenderer } from 'react-test-renderer';

import { AppScreens } from '@common/constants';
import { Clipboard } from '@common/helpers/clipboard';
import { Prompt } from '@common/helpers/interface';

import { FEATURE_TEST_PAGES } from '../../pages';
import { GROUPS, canonical, getVectors } from '../knownAnswers';
import { LARGE_CHOICES, STANDARD_CHOICES, TIMING_CHOICES } from '../timing';
import { TEXTS, TIMING_LENGTH, TIMING_PASSWORD, TIMING_SALT } from '../texts';
import CryptoPrimitivesTestView from '..';

jest.mock('@services/StyleService', () => ({
    __esModule: true,
    default: { create: (styles: any) => styles },
}));
jest.mock('@theme', () => ({
    AppStyles: new Proxy({}, { get: () => ({}) }),
    AppSizes: { paddingSml: 15, safeAreaBottomInset: 0, screen: { width: 400, height: 800 } },
    AppFonts: { base: { size: 15, family: 'f', familyBold: 'fb', familyMono: 'fm' }, small: { size: 12, family: 'f' } },
}));
jest.mock('@common/helpers/navigator', () => ({ Navigator: { push: jest.fn(), pop: jest.fn() } }));
jest.mock('@common/helpers/clipboard', () => ({ Clipboard: { setString: jest.fn() } }));
jest.mock('@common/helpers/interface', () => ({ Prompt: jest.fn() }));
jest.mock('@components/General', () => ({ Header: 'Header', Button: 'Button' }));
jest.mock('@components/General/Icon', () => ({ Icon: 'Icon' }));
jest.mock('@components/General/TouchableDebounce', () => {
    const { View: MockView } = jest.requireActual('react-native');
    return { TouchableDebounce: MockView };
});
jest.mock('@components/General/Switch', () => ({ Switch: 'Switch' }));

// (the jest set-up of the app replaces fs)
const fs = jest.requireActual('fs');
const path = jest.requireActual('path');
const nodeCrypto = jest.requireActual('crypto');

const PAGE = FEATURE_TEST_PAGES.CryptoPrimitives;
const VECTORS = getVectors();
const ID = PAGE.viewTestID;
const FOLDER = path.join(__dirname, '..');
const VECTOR_DIR = path.join(__dirname, '../../../../../../../../scripts/crypto-vectors');

/* The double of the native module ==================================================================== */
// the functions of the module that the page may reach
const ALLOWED = [
    'getCapabilities',
    'digest',
    'hmac',
    'hkdf',
    'pbkdf2',
    'scrypt',
    'argon2id',
    'aesEncrypt',
    'aesDecrypt',
    'getPublicKey',
    'sign',
    'verify',
    'keyAgreement',
    'xof',
];
// the other functions of the module: random values, new keys, ML-KEM, UOV, the ML-DSA engine
const FORBIDDEN = [
    'randomBytes',
    'randomBytesSync',
    'generateKeyPair',
    'kemEncapsulate',
    'kemDecapsulate',
    'uovPublicKey',
    'uovSign',
    'uovVerify',
    'mldsaPublicKey',
    'mldsaSign',
    'mldsaVerify',
];

type Native = Record<string, jest.Mock>;

const CAPABILITIES = {
    version: 1,
    platform: 'android',
    osVersion: '12',
    osApiLevel: 31,
    deterministicSignature: ['ed25519', 'secp256k1'],
    scrypt: true,
    argon2id: true,
};

// a rejection as the native module sends it (docs/crypto-module.md)
const nativeError = (code: string, message: string, userInfo: Record<string, unknown> = { platform: 'android' }) =>
    Object.assign(new Error(message), { code, userInfo });

const hex = (value: unknown) => Buffer.from(typeof value === 'string' ? value : '', 'hex');

// the case of the page for a call, by its function and its parameters
const caseOf = (op: string, params: Record<string, unknown>) =>
    VECTORS.find((vector) => vector.op === op && canonical(vector.params) === canonical(params));

const NODE_OPS = ['digest', 'hmac', 'hkdf', 'pbkdf2', 'scrypt', 'aesEncrypt', 'aesDecrypt', 'xof'];

/** the answer of Node (OpenSSL), with the input rules of the module; throws a native error for a refusal */
const nodeAnswer = (op: string, p: Record<string, any>): unknown => {
    const refuse = (code = 'INVALID_INPUT') => {
        throw nativeError(code, `${op}: refused`);
    };
    const gcmIv = () => {
        const { length } = hex(p.iv);
        if (length < 12 || length > 64) refuse();
    };
    try {
        switch (op) {
            case 'digest':
                return nodeCrypto.createHash(p.hash).update(hex(p.data)).digest('hex');
            case 'hmac':
                return nodeCrypto.createHmac(p.hash, hex(p.key)).update(hex(p.data)).digest('hex');
            case 'hkdf':
                return Buffer.from(
                    nodeCrypto.hkdfSync(p.hash, hex(p.ikm), hex(p.salt), hex(p.info), p.length),
                ).toString('hex');
            case 'pbkdf2': {
                const blocks = Math.ceil(p.length / (p.hash === 'sha512' ? 64 : 32));
                if (!p.password || p.iterations * blocks > 10000000) refuse();
                return nodeCrypto
                    .pbkdf2Sync(hex(p.password), hex(p.salt), p.iterations, p.length, p.hash)
                    .toString('hex');
            }
            case 'scrypt':
                if (!p.password) refuse();
                return nodeCrypto
                    .scryptSync(hex(p.password), hex(p.salt), p.length, {
                        N: p.N,
                        r: p.r,
                        p: p.p,
                        maxmem: 256 * 1024 * 1024,
                    })
                    .toString('hex');
            case 'aesEncrypt': {
                if (p.mode === 'gcm') {
                    gcmIv();
                    const cipher = nodeCrypto.createCipheriv('aes-256-gcm', hex(p.key), hex(p.iv));
                    cipher.setAAD(hex(p.aad));
                    const ciphertext = Buffer.concat([cipher.update(hex(p.data)), cipher.final()]).toString('hex');
                    return { ciphertext, tag: cipher.getAuthTag().toString('hex') };
                }
                const cipher = nodeCrypto.createCipheriv('aes-256-cbc', hex(p.key), hex(p.iv));
                return { ciphertext: Buffer.concat([cipher.update(hex(p.data)), cipher.final()]).toString('hex') };
            }
            case 'aesDecrypt': {
                if (p.mode === 'gcm') gcmIv();
                const decipher = nodeCrypto.createDecipheriv(`aes-256-${p.mode}`, hex(p.key), hex(p.iv));
                if (p.mode === 'gcm') {
                    decipher.setAAD(hex(p.aad));
                    decipher.setAuthTag(hex(p.tag));
                }
                try {
                    return Buffer.concat([decipher.update(hex(p.data)), decipher.final()]).toString('hex');
                } catch {
                    return refuse('DECRYPT_FAILED');
                }
            }
            case 'xof':
                if (p.hash !== 'shake128' && p.hash !== 'shake256') refuse();
                return nodeCrypto.createHash(p.hash, { outputLength: p.length }).update(hex(p.data)).digest('hex');
            default:
                throw new Error(`no Node answer for ${op}`);
        }
    } catch (error: any) {
        if (typeof error?.code === 'string' && error.userInfo) throw error;
        // an input that Node refuses (a length, an N that is not a power of 2)
        throw nativeError('INVALID_INPUT', `${op}: ${error?.message}`);
    }
};

// the answer of the double: Node, or the case itself; a call that is not a case (the timing runs) gets a fixed value
const answer = (op: string) => async (params: Record<string, any>) => {
    const vector = caseOf(op, params);
    if (!vector) {
        if (op === 'argon2id' || op === 'scrypt') return 'ab'.repeat(32);
        throw nativeError('INVALID_INPUT', `${op}: not a case of the test`);
    }
    if (NODE_OPS.includes(op)) return nodeAnswer(op, params);
    if (vector.expect === 'invalid') {
        if (op === 'verify') return false;
        throw nativeError(vector.expectedCode ?? 'INVALID_INPUT', `${op}: refused`);
    }
    return vector.expected;
};

const originalModule: any = NativeModules.CryptoModule;

const makeNative = (): Native => {
    const native: Native = {};
    FORBIDDEN.forEach((name) => {
        native[name] = jest.fn(() => Promise.resolve(undefined));
    });
    // the functions of the app that the global mock of the module has are forbidden too
    Object.keys(originalModule || {}).forEach((name) => {
        if (typeof originalModule[name] === 'function') native[name] = jest.fn(() => Promise.resolve(undefined));
    });
    native.getCapabilities = jest.fn(() => Promise.resolve(CAPABILITIES));
    ALLOWED.filter((name) => name !== 'getCapabilities').forEach((name) => {
        native[name] = jest.fn(answer(name));
    });
    return native;
};

/* The page under test ==================================================================== */
describe('the CryptoPrimitives test page', () => {
    let tree: ReactTestRenderer | undefined;
    let native: Native | undefined;
    let consoleError: jest.SpyInstance;

    const flush = async (rounds = 40) => {
        await act(async () => {
            for (let i = 0; i < rounds; i++) {
                // eslint-disable-next-line no-await-in-loop
                await new Promise((resolve) => {
                    setImmediate(resolve);
                });
            }
        });
    };

    const mount = async (module: Native | undefined) => {
        native = module;
        NativeModules.CryptoModule = module as any;
        act(() => {
            tree = renderer.create(<CryptoPrimitivesTestView />);
        });
        await flush();
    };

    const nodes = (testID: string) => tree!.root.findAll((node) => node.props.testID === testID);
    const has = (testID: string) => nodes(testID).length > 0;
    const text = (testID: string): string => {
        const found = nodes(testID);
        expect([testID, found.length > 0]).toEqual([testID, true]);
        const { children } = found[found.length - 1].props;
        return Array.isArray(children) ? children.join('') : `${children}`;
    };
    const control = (testID: string) => {
        const found = nodes(testID);
        expect([testID, found.length > 0]).toEqual([testID, true]);
        return found[0];
    };
    const press = async (testID: string) => {
        act(() => {
            control(testID).props.onPress();
        });
        await flush();
    };
    const nativeCalls = (module: Native) =>
        Object.keys(module).reduce((count, name) => count + module[name].mock.calls.length, 0);

    beforeEach(() => {
        consoleError = jest.spyOn(console, 'error').mockImplementation(() => {});
        (Clipboard.setString as jest.Mock).mockReset();
        (Prompt as jest.Mock).mockReset();
    });

    afterEach(() => {
        if (tree) act(() => tree!.unmount());
        tree = undefined;

        // the safety rule of the page, for every test
        if (native) {
            const module = native;
            Object.keys(module)
                .filter((name) => !ALLOWED.includes(name))
                .forEach((name) => expect([name, module[name].mock.calls]).toEqual([name, []]));
        }
        native = undefined;
        NativeModules.CryptoModule = originalModule;

        // no React warning (for example a state that is set after the page is gone)
        expect(consoleError.mock.calls).toEqual([]);
        consoleError.mockRestore();
    });

    it('is the screen of its entry in the list, and hides the tab bar', () => {
        expect(CryptoPrimitivesTestView.screenName).toBe(AppScreens.Settings.FeatureTests.CryptoPrimitives);
        expect(CryptoPrimitivesTestView.screenName).toBe(PAGE.screen);
        expect(CryptoPrimitivesTestView.options()).toEqual({ bottomTabs: { visible: false } });
    });

    it('has its root test id, the name in the header, "How to check", and a test id on every control', async () => {
        await mount(makeNative());

        expect(has(PAGE.viewTestID)).toBe(true);
        const header = tree!.root.find((node) => (node.type as any) === 'Header');
        expect(header.props.centerComponent).toEqual({ text: PAGE.title });
        expect(text(`${ID}-how-to-0`)).toContain('#615');
        expect(text(`${ID}-how-to-0`)).toContain('Run vectors');
        expect(text(`${ID}-how-to-1`)).toContain('#621');
        expect(text(`${ID}-how-to-1`)).toContain('Run timing');
        expect(text(`${ID}-how-to-1`)).toContain('Copy results');
        expect(text(`${ID}-how-to-1`)).toContain(TEXTS.runLargeTiming);

        ['capabilities', 'vectors', 'timing', 'timing-large', 'copy'].forEach((name) => {
            expect(typeof control(`${ID}-${name}-button`).props.onPress).toBe('function');
        });
        // every Button has a test id
        tree!.root
            .findAll((node) => (node.type as any) === 'Button')
            .forEach((button) => expect(button.props.testID).toMatch(new RegExp(`^${ID}-`)));
        expect(text(`${ID}-vectors-count`)).toBe(`${VECTORS.length}`);
        expect(text(`${ID}-vectors-status`)).toBe(TEXTS.vectorsNone);
        expect(text(`${ID}-timing-status`)).toBe(TEXTS.timingNone);
        TIMING_CHOICES.forEach((choice) =>
            expect(text(`${ID}-timing-${choice.id}`)).toBe(
                choice.large ? TEXTS.timingRowLarge : TEXTS.timingRowNotRun,
            ),
        );
    });

    describe('import and mount', () => {
        it('does no native call at import', () => {
            native = makeNative();
            NativeModules.CryptoModule = native as any;

            jest.isolateModules(() => {
                // eslint-disable-next-line global-require
                const page = require('..').default;
                expect(typeof page).toBe('function');
            });

            expect(nativeCalls(native)).toBe(0);
        });

        it('reads only the capabilities at mount, and shows them', async () => {
            await mount(makeNative());

            expect(native!.getCapabilities.mock.calls).toEqual([[]]);
            expect(nativeCalls(native!)).toBe(1);
            expect(text(`${ID}-module-state`)).toBe(TEXTS.inThisBuild);
            expect(text(`${ID}-system`)).toBe('android 12 (API 31)');
            expect(JSON.parse(text(`${ID}-capabilities-box-result`))).toEqual(CAPABILITIES);

            await press(`${ID}-capabilities-button`);
            expect(native!.getCapabilities).toHaveBeenCalledTimes(2);
        });

        it('says "not in this build" without the native module, and every case fails with NOT_SUPPORTED', async () => {
            await mount(undefined);

            expect(text(`${ID}-module-state`)).toBe(TEXTS.notInThisBuild);
            expect(text(`${ID}-capabilities-box-error`)).toContain('"code": "NOT_SUPPORTED"');
            expect(text(`${ID}-capabilities-box-error`)).toContain('getCapabilities: not in this version of the app');

            await press(`${ID}-vectors-button`);
            expect(text(`${ID}-vectors-status`)).toBe(TEXTS.vectorsSomeFailed(0, VECTORS.length, VECTORS.length));
            const failure = JSON.parse(text(`${ID}-failure-box-result`));
            expect(failure.problem).toBe('NOT_SUPPORTED');
            expect(failure.error.code).toBe('NOT_SUPPORTED');

            await press(`${ID}-timing-button`);
            await press(`${ID}-timing-large-button`);
            act(() => {
                (Prompt as jest.Mock).mock.calls[0][2][1].onPress();
            });
            await flush();
            TIMING_CHOICES.forEach((choice) =>
                expect(text(`${ID}-timing-${choice.id}`)).toMatch(/^failed: NOT_SUPPORTED \(\d+ ms\)$/),
            );
        });
    });

    describe('known answers', () => {
        it('passes every case when the module gives the answers of Node and of the cases', async () => {
            await mount(makeNative());
            await press(`${ID}-vectors-button`);

            expect(text(`${ID}-vectors-status`)).toBe(TEXTS.vectorsAllPassed(VECTORS.length));
            expect(text(`${ID}-failure-box-result`)).toBe(TEXTS.noFailure);
            const ops = Array.from(new Set(VECTORS.map((vector) => vector.op)));
            ops.forEach((op) => {
                const total = VECTORS.filter((vector) => vector.op === op).length;
                expect(text(`${ID}-vectors-fn-${op}`)).toBe(TEXTS.perFunction(total, total));
            });
            // each case is one call with its parameters, and the Node functions were computed for real
            VECTORS.forEach((vector) => {
                expect(native![vector.op].mock.calls).toContainEqual([vector.params]);
            });
            NODE_OPS.forEach((op) => expect(native![op].mock.calls.length).toBeGreaterThan(0));
        });

        it('shows the first failing case raw: the case, the expected and the actual value', async () => {
            await mount(makeNative());
            native!.digest.mockImplementation(async (params: any) =>
                params.hash === 'sha512' ? '00'.repeat(64) : nodeAnswer('digest', params),
            );
            await press(`${ID}-vectors-button`);

            expect(text(`${ID}-vectors-status`)).toBe(TEXTS.vectorsSomeFailed(VECTORS.length - 1, VECTORS.length, 1));
            const digests = VECTORS.filter((vector) => vector.op === 'digest').length;
            expect(text(`${ID}-vectors-fn-digest`)).toBe(TEXTS.perFunction(digests - 1, digests));
            const failure = JSON.parse(text(`${ID}-failure-box-result`));
            expect(failure).toMatchObject({
                problem: 'wrong result',
                file: 'vectors.json',
                op: 'digest',
                id: 'sha512-abc',
                params: { hash: 'sha512', data: '616263' },
                expect: 'valid',
                result: '00'.repeat(64),
            });
            expect(failure.expected).toBe(nodeCrypto.createHash('sha512').update('abc').digest('hex'));
        });

        it('shows the raw error of a call, with the native facts', async () => {
            await mount(makeNative());
            native!.hmac.mockRejectedValue(
                nativeError('OPERATION_FAILED', 'the provider failed', {
                    platform: 'android',
                    exceptionClass: 'java.security.ProviderException',
                    exceptionMessage: 'Keystore operation failed',
                }),
            );
            await press(`${ID}-vectors-button`);

            const failure = JSON.parse(text(`${ID}-failure-box-result`));
            expect(failure.op).toBe('hmac');
            expect(failure.problem).toBe('expected a result, got OPERATION_FAILED');
            expect(failure.error).toEqual({
                name: 'CryptoPrimitiveError',
                message: 'the provider failed',
                code: 'OPERATION_FAILED',
                operation: 'hmac',
                native: {
                    operation: 'hmac',
                    platform: 'android',
                    code: 'OPERATION_FAILED',
                    exceptionClass: 'java.security.ProviderException',
                    message: 'Keystore operation failed',
                },
            });
        });

        it('fails a refusal with OPERATION_FAILED or with another code, and an accepted bad input', async () => {
            const invalid = VECTORS.filter((vector) => vector.expect === 'invalid' && vector.op === 'scrypt');
            expect(invalid.length).toBeGreaterThan(1);

            await mount(makeNative());
            native!.scrypt.mockImplementation(async (params: any) => {
                if (params.N === invalid[0].params.N && params.password === invalid[0].params.password) {
                    throw nativeError('OPERATION_FAILED', 'out of memory');
                }
                if (params.password === invalid[1].params.password && params.N === invalid[1].params.N) {
                    return '00'.repeat(32);
                }
                return nodeAnswer('scrypt', params);
            });
            await press(`${ID}-vectors-button`);

            const scrypts = VECTORS.filter((vector) => vector.op === 'scrypt').length;
            expect(text(`${ID}-vectors-fn-scrypt`)).toBe(TEXTS.perFunction(scrypts - 2, scrypts));
            const failure = JSON.parse(text(`${ID}-failure-box-result`));
            expect(failure.id).toBe(invalid[0].id);
            expect(failure.problem).toBe('refused with OPERATION_FAILED');

            // another code than the one of the case
            native!.scrypt.mockImplementation(async (params: any) => {
                if (params.N === invalid[0].params.N && params.password === invalid[0].params.password) {
                    throw nativeError('INVALID_KEY', 'wrong code');
                }
                return nodeAnswer('scrypt', params);
            });
            await press(`${ID}-vectors-button`);
            expect(JSON.parse(text(`${ID}-failure-box-result`)).problem).toBe(
                'expected INVALID_INPUT, got INVALID_KEY',
            );
        });

        it('checks a signature of a randomized algorithm with verify against the public key of the case', async () => {
            await mount(makeNative());
            native!.getCapabilities.mockResolvedValue({ ...CAPABILITIES, deterministicSignature: [] });
            await press(`${ID}-capabilities-button`);

            const signs = VECTORS.filter((vector) => vector.op === 'sign');
            const valid = signs.filter((vector) => vector.expect === 'valid');
            native!.sign.mockImplementation(async (params: any) => {
                const vector = caseOf('sign', params)!;
                if (vector.expect === 'invalid') throw nativeError('INVALID_KEY', 'refused');
                return 'cd'.repeat(64);
            });
            const verify = native!.verify.getMockImplementation()!;
            native!.verify.mockImplementation(async (params: any) =>
                params.signature === 'cd'.repeat(64) ? params.publicKey === valid[0].pub : verify(params),
            );
            await press(`${ID}-vectors-button`);

            // the first valid sign case verifies, the others (another public key) do not
            expect(text(`${ID}-vectors-fn-sign`)).toBe(
                TEXTS.perFunction(signs.length - valid.length + 1, signs.length),
            );
            valid.forEach((vector) => {
                const params: Record<string, unknown> = { ...vector.params };
                delete params.privateKey;
                expect(native!.verify.mock.calls).toContainEqual([
                    { ...params, publicKey: vector.pub, signature: 'cd'.repeat(64) },
                ]);
            });
            expect(JSON.parse(text(`${ID}-failure-box-result`)).problem).toBe('the signature does not verify');
        });

        it('one run at a time: a second tap and the timing button do nothing while it is on its way', async () => {
            await mount(makeNative());
            let resolve: (value: string) => void = () => {};
            native!.digest.mockImplementation(
                () =>
                    new Promise((done) => {
                        resolve = done;
                    }),
            );

            act(() => {
                control(`${ID}-vectors-button`).props.onPress();
                control(`${ID}-vectors-button`).props.onPress();
            });
            await flush();
            expect(text(`${ID}-vectors-status`)).toMatch(/^Running… \d+ of \d+$/);
            expect(control(`${ID}-vectors-button`).props.isDisabled).toBe(true);
            expect(control(`${ID}-timing-button`).props.isDisabled).toBe(true);
            expect(control(`${ID}-timing-large-button`).props.isDisabled).toBe(true);
            await press(`${ID}-timing-button`);
            await press(`${ID}-timing-large-button`);
            expect(Prompt).not.toHaveBeenCalled();
            expect(native!.argon2id).not.toHaveBeenCalled();
            expect(native!.digest).toHaveBeenCalledTimes(1);

            native!.digest.mockImplementation(async (params: any) => nodeAnswer('digest', params));
            await act(async () =>
                resolve(nodeAnswer('digest', VECTORS.find((v) => v.op === 'digest')!.params) as string),
            );
            await flush();
            expect(text(`${ID}-vectors-status`)).toBe(TEXTS.vectorsAllPassed(VECTORS.length));
            expect(control(`${ID}-timing-button`).props.isDisabled).toBe(false);
        });
    });

    describe('timing', () => {
        it('"Run timing": each choice up to 46 MiB once with the fixed test input, and the time of each', async () => {
            await mount(makeNative());
            await press(`${ID}-timing-button`);

            const argon2 = STANDARD_CHOICES.filter((choice) => choice.fn === 'argon2id');
            const scrypt = STANDARD_CHOICES.filter((choice) => choice.fn === 'scrypt');
            expect(native!.argon2id.mock.calls).toEqual(
                argon2.map((choice) => [
                    { password: TIMING_PASSWORD, salt: TIMING_SALT, length: TIMING_LENGTH, ...choice.cost },
                ]),
            );
            expect(native!.scrypt.mock.calls).toEqual(
                scrypt.map((choice) => [
                    { password: TIMING_PASSWORD, salt: TIMING_SALT, length: TIMING_LENGTH, ...choice.cost },
                ]),
            );
            // the choices of the page: the same as before; the 64 MiB ones are marked
            const all = (fn: string) => TIMING_CHOICES.filter((choice) => choice.fn === fn);
            expect(all('argon2id').map((choice) => [choice.cost, choice.large === true])).toEqual([
                [{ memoryKiB: 19456, iterations: 2, parallelism: 1 }, false],
                [{ memoryKiB: 47104, iterations: 1, parallelism: 1 }, false],
                [{ memoryKiB: 65536, iterations: 3, parallelism: 4 }, true],
            ]);
            expect(all('scrypt').map((choice) => [(choice.cost as any).N, choice.large === true])).toEqual([
                [16384, false],
                [32768, false],
                [65536, true],
            ]);
            // no question for "Run timing", and no 64 MiB call
            expect(Prompt).not.toHaveBeenCalled();

            STANDARD_CHOICES.forEach((choice) => expect(text(`${ID}-timing-${choice.id}`)).toMatch(/^\d+ ms$/));
            LARGE_CHOICES.forEach((choice) => expect(text(`${ID}-timing-${choice.id}`)).toBe(TEXTS.timingRowLarge));
            expect(text(`${ID}-timing-status`)).toBe(TEXTS.timingDone);
            const runs = JSON.parse(text(`${ID}-timing-box-result`));
            expect(runs.map((run: any) => run.id)).toEqual(STANDARD_CHOICES.map((choice) => choice.id));
            runs.forEach((run: any) => {
                expect(typeof run.milliseconds).toBe('number');
                expect(run.result).toBe('ab'.repeat(32));
            });
            // test data only
            expect(Buffer.from(TIMING_PASSWORD, 'hex').toString()).toBe('feature test password (test data)');
        });

        it('marks exactly the choices of 64 MiB of memory or more as their own run', () => {
            const MiB = 1024 * 1024;
            const memory = (choice: (typeof TIMING_CHOICES)[number]) => {
                if (choice.fn === 'argon2id') return choice.cost.memoryKiB * 1024;
                const { N, r, p } = choice.cost;
                return 128 * r * N + 128 * r * p + 256 * r;
            };
            TIMING_CHOICES.forEach((choice) =>
                expect([choice.id, choice.large === true]).toEqual([choice.id, memory(choice) >= 64 * MiB]),
            );
            expect(LARGE_CHOICES.length).toBe(2);
            expect([...STANDARD_CHOICES, ...LARGE_CHOICES].map((choice) => choice.id).sort()).toEqual(
                TIMING_CHOICES.map((choice) => choice.id).sort(),
            );
        });

        it('the 64 MiB rows: the question first; "Cancel" runs nothing', async () => {
            await mount(makeNative());
            await press(`${ID}-timing-large-button`);

            expect(Prompt).toHaveBeenCalledTimes(1);
            const [title, message, buttons] = (Prompt as jest.Mock).mock.calls[0];
            expect(title).toBe(TEXTS.largeQuestionTitle);
            expect(message).toBe(TEXTS.largeQuestion);
            expect(message).toContain('64 MiB');
            expect(message).toContain('can stop');
            expect(buttons.map((button: any) => button.text)).toEqual([TEXTS.largeCancel, TEXTS.largeContinue]);
            // the question alone calls nothing
            expect(native!.argon2id).not.toHaveBeenCalled();
            expect(native!.scrypt).not.toHaveBeenCalled();

            // "Cancel": no handler, nothing runs
            expect(buttons[0].onPress).toBeUndefined();
            await flush();
            expect(native!.argon2id).not.toHaveBeenCalled();
            expect(text(`${ID}-timing-status`)).toBe(TEXTS.timingNone);
        });

        it('the 64 MiB rows: "Continue" runs only them, and the rows of "Run timing" stay', async () => {
            await mount(makeNative());
            await press(`${ID}-timing-button`);
            const before = JSON.parse(text(`${ID}-timing-box-result`));
            native!.argon2id.mockClear();
            native!.scrypt.mockClear();

            await press(`${ID}-timing-large-button`);
            const continueButton = (Prompt as jest.Mock).mock.calls[0][2][1];
            act(() => {
                continueButton.onPress();
            });
            await flush();

            const params = (choice: (typeof TIMING_CHOICES)[number]) => [
                { password: TIMING_PASSWORD, salt: TIMING_SALT, length: TIMING_LENGTH, ...choice.cost },
            ];
            expect(native!.argon2id.mock.calls).toEqual(
                LARGE_CHOICES.filter((choice) => choice.fn === 'argon2id').map(params),
            );
            expect(native!.scrypt.mock.calls).toEqual(
                LARGE_CHOICES.filter((choice) => choice.fn === 'scrypt').map(params),
            );
            TIMING_CHOICES.forEach((choice) => expect(text(`${ID}-timing-${choice.id}`)).toMatch(/^\d+ ms$/));
            expect(text(`${ID}-timing-status`)).toBe(TEXTS.timingDone);
            const runs = JSON.parse(text(`${ID}-timing-box-result`));
            // every row, in the order of the rows; the runs of "Run timing" unchanged
            expect(runs.map((run: any) => run.id)).toEqual(TIMING_CHOICES.map((choice) => choice.id));
            expect(runs.filter((run: any) => !LARGE_CHOICES.some((choice) => choice.id === run.id))).toEqual(before);
        });

        it('the 64 MiB rows: a 64 MiB call that fails shows its raw error (a phone with a small heap)', async () => {
            await mount(makeNative());
            native!.scrypt.mockImplementation(() =>
                Promise.reject(
                    nativeError('OPERATION_FAILED', 'scrypt: not enough memory', {
                        platform: 'android',
                        exceptionClass: 'java.lang.OutOfMemoryError',
                    }),
                ),
            );
            await press(`${ID}-timing-large-button`);
            act(() => {
                (Prompt as jest.Mock).mock.calls[0][2][1].onPress();
            });
            await flush();

            const scrypt = LARGE_CHOICES.find((choice) => choice.fn === 'scrypt')!;
            expect(text(`${ID}-timing-${scrypt.id}`)).toMatch(/^failed: OPERATION_FAILED \(\d+ ms\)$/);
            const run = JSON.parse(text(`${ID}-timing-box-result`)).find((item: any) => item.id === scrypt.id);
            expect(run.error).toMatchObject({ code: 'OPERATION_FAILED', message: 'scrypt: not enough memory' });
        });

        it('the 64 MiB rows: a "Continue" after the page closed starts nothing', async () => {
            await mount(makeNative());
            await press(`${ID}-timing-large-button`);
            const continueButton = (Prompt as jest.Mock).mock.calls[0][2][1];

            act(() => tree!.unmount());
            tree = undefined;
            continueButton.onPress();
            await new Promise((done) => {
                setImmediate(done);
            });
            expect(native!.argon2id).not.toHaveBeenCalled();
            expect(native!.scrypt).not.toHaveBeenCalled();
        });

        it('stays inside the limits of the module', () => {
            TIMING_CHOICES.forEach((choice) => {
                if (choice.fn === 'argon2id') {
                    const { memoryKiB, iterations, parallelism } = choice.cost;
                    expect(memoryKiB).toBeLessThanOrEqual(65536);
                    expect(memoryKiB).toBeGreaterThanOrEqual(8 * parallelism);
                    expect(iterations * memoryKiB).toBeLessThanOrEqual(16 * 65536);
                } else {
                    const { N, r, p } = choice.cost;
                    expect(128 * r * N + 128 * r * p + 256 * r).toBeLessThanOrEqual(65 * 1024 * 1024);
                    expect(N * r * p).toBeLessThanOrEqual(32768 * 8 * 16);
                    // eslint-disable-next-line no-bitwise
                    expect(N & (N - 1)).toBe(0);
                }
            });
        });

        it('shows the raw error of a choice that fails, and goes on with the next one', async () => {
            await mount(makeNative());
            native!.argon2id.mockImplementationOnce(() =>
                Promise.reject(nativeError('INVALID_INPUT', 'memoryKiB: above the limit', { platform: 'ios' })),
            );
            await press(`${ID}-timing-button`);

            expect(text(`${ID}-timing-${TIMING_CHOICES[0].id}`)).toMatch(/^failed: INVALID_INPUT \(\d+ ms\)$/);
            expect(text(`${ID}-timing-${TIMING_CHOICES[1].id}`)).toMatch(/^\d+ ms$/);
            const runs = JSON.parse(text(`${ID}-timing-box-result`));
            expect(runs[0].error).toMatchObject({ code: 'INVALID_INPUT', message: 'memoryKiB: above the limit' });
            expect(runs[0].result).toBeUndefined();
        });
    });

    describe('copy', () => {
        it('copies a report with the system, the counts and the times', async () => {
            await mount(makeNative());
            await press(`${ID}-vectors-button`);
            await press(`${ID}-timing-button`);
            await press(`${ID}-copy-button`);

            expect(Clipboard.setString).toHaveBeenCalledTimes(1);
            const report = (Clipboard.setString as jest.Mock).mock.calls[0][0] as string;
            expect(report).toContain('System: android 12 (API 31)');
            expect(report).toContain(`Known answers: ${TEXTS.vectorsAllPassed(VECTORS.length)}`);
            expect(report).toContain('  digest: ');
            STANDARD_CHOICES.forEach((choice) =>
                expect(report).toMatch(new RegExp(`  ${choice.label.replace(/[\^$]/g, '\\$&')}: \\d+ ms`)),
            );
            LARGE_CHOICES.forEach((choice) => expect(report).toContain(`  ${choice.label}: ${TEXTS.timingRowLarge}`));
            expect(text(`${ID}-copy-status`)).toBe(TEXTS.copied);
        });

        it('shows the error of a clipboard that fails, and does not throw', async () => {
            await mount(makeNative());
            await press(`${ID}-timing-button`);
            (Clipboard.setString as jest.Mock).mockImplementation(() => {
                throw new TypeError('ClipboardModule is not in this build');
            });

            expect(() =>
                act(() => {
                    control(`${ID}-copy-button`).props.onPress();
                }),
            ).not.toThrow();
            await flush();
            expect(Clipboard.setString).toHaveBeenCalledTimes(1);
            expect(text(`${ID}-copy-status`)).toMatch(/^The copy failed: /);
            expect(text(`${ID}-copy-status`)).toContain('ClipboardModule is not in this build');
        });

        it('copies the first failing case, and says when there is nothing to copy', async () => {
            await mount(undefined);
            await press(`${ID}-copy-button`);
            expect(Clipboard.setString).not.toHaveBeenCalled();
            expect(text(`${ID}-copy-status`)).toBe(TEXTS.notCopied);

            await press(`${ID}-vectors-button`);
            await press(`${ID}-copy-button`);
            const report = (Clipboard.setString as jest.Mock).mock.calls[0][0] as string;
            expect(report).toContain('First failing case (raw):');
            expect(report).toContain('"problem": "NOT_SUPPORTED"');
            expect(report).toContain('getCapabilities()');
        });
    });

    describe('leaving the page', () => {
        it('stops a run after its current call, and sets no state', async () => {
            await mount(makeNative());
            let resolve: (value: string) => void = () => {};
            native!.digest.mockImplementation(
                () =>
                    new Promise((done) => {
                        resolve = done;
                    }),
            );
            await press(`${ID}-vectors-button`);
            const before = nativeCalls(native!);
            // React 18 gives no warning for a state that is set after the page is gone: watch the page itself
            const setState = jest.spyOn(tree!.root.instance, 'setState');

            act(() => tree!.unmount());
            tree = undefined;
            await act(async () => resolve('00'));
            for (let i = 0; i < 20; i++) {
                // eslint-disable-next-line no-await-in-loop
                await new Promise((done) => {
                    setImmediate(done);
                });
            }
            expect(nativeCalls(native!)).toBe(before);
            expect(setState).not.toHaveBeenCalled();
        });

        it('stops a timing run after its current call', async () => {
            await mount(makeNative());
            let resolve: (value: string) => void = () => {};
            native!.argon2id.mockImplementation(
                () =>
                    new Promise((done) => {
                        resolve = done;
                    }),
            );
            await press(`${ID}-timing-button`);
            const before = nativeCalls(native!);
            const setState = jest.spyOn(tree!.root.instance, 'setState');

            act(() => tree!.unmount());
            tree = undefined;
            await act(async () => resolve('00'));
            await new Promise((done) => {
                setImmediate(done);
            });
            expect(nativeCalls(native!)).toBe(before);
            expect(setState).not.toHaveBeenCalled();
        });
    });

    describe('the cases of the page', () => {
        const file = path.join(FOLDER, 'vectorCases.json');

        it('are a small file (under 20 KiB)', () => {
            expect(fs.statSync(file).size).toBeLessThan(20 * 1024);
        });

        it('are each a case of the vector files of the repository, unchanged', () => {
            const sources: Record<string, any> = {};
            GROUPS.forEach((group) => {
                if (!sources[group.file]) {
                    sources[group.file] = JSON.parse(fs.readFileSync(path.join(VECTOR_DIR, group.file), 'utf8')).groups;
                }
                const matches = sources[group.file].filter(
                    (source: any) =>
                        source.source === group.source &&
                        source.op === group.op &&
                        canonical(source.common ?? {}) === canonical(group.common),
                );
                expect([group.source, group.op, matches.length > 0]).toEqual([group.source, group.op, true]);
                group.cases.forEach((entry) => {
                    const found = matches
                        .flatMap((source: any) => source.cases)
                        .find((item: any) => item.id === entry.id);
                    expect([group.op, entry.id, canonical(found)]).toEqual([group.op, entry.id, canonical(entry)]);
                });
            });
        });

        it('cover each deterministic function of the module that the vector file has', () => {
            const ops = new Set(VECTORS.map((vector) => vector.op));
            expect(Array.from(ops).sort()).toEqual(
                [
                    'aesDecrypt',
                    'aesEncrypt',
                    'argon2id',
                    'digest',
                    'getPublicKey',
                    'hkdf',
                    'hmac',
                    'keyAgreement',
                    'pbkdf2',
                    'scrypt',
                    'sign',
                    'verify',
                    'xof',
                ].sort(),
            );
            // valid and refused cases
            expect(VECTORS.some((vector) => vector.expect === 'valid')).toBe(true);
            expect(VECTORS.some((vector) => vector.expect === 'invalid')).toBe(true);
            // the four curves
            ['x25519', 'ed25519', 'p256', 'secp256k1'].forEach((algorithm) =>
                expect(VECTORS.some((vector) => vector.params.algorithm === algorithm)).toBe(true),
            );
        });
    });

    describe('the source of the page', () => {
        const sources = fs
            .readdirSync(FOLDER)
            .filter((name: string) => /\.(ts|tsx)$/.test(name))
            .map((name: string) => ({ name, text: fs.readFileSync(path.join(FOLDER, name), 'utf8') }));

        it('reaches the module only through its JS layer, and never a state of the user', () => {
            expect(sources.map((source: any) => source.name).sort()).toEqual([
                'CryptoPrimitivesTestView.tsx',
                'index.ts',
                'knownAnswers.ts',
                'styles.tsx',
                'texts.ts',
                'timing.ts',
            ]);
            sources.forEach(({ name, text: source }: { name: string; text: string }) => {
                [
                    'NativeModules',
                    'CryptoModule',
                    'generateKeyPair',
                    'randomBytes',
                    'TextInput',
                    'onChangeText',
                ].forEach((word) => expect([name, word, source.includes(word)]).toEqual([name, word, false]));
            });
        });

        it('imports only the modules of this list, each file its own', () => {
            const allowed: Record<string, string[]> = {
                'CryptoPrimitivesTestView.tsx': [
                    'react',
                    'react-native',
                    '@common/constants',
                    '@common/helpers/clipboard',
                    '@common/helpers/interface',
                    '@common/libs/cryptoPrimitives',
                    '@components/General',
                    '@screens/Settings/SettingsSection',
                    '../components',
                    '../pages',
                    './knownAnswers',
                    './timing',
                    './texts',
                    './styles',
                ],
                'index.ts': ['./CryptoPrimitivesTestView'],
                'knownAnswers.ts': ['@common/libs/cryptoPrimitives', './vectorCases.json'],
                'styles.tsx': ['@services/StyleService', '@theme'],
                'texts.ts': [],
                'timing.ts': ['@common/libs/cryptoPrimitives', './texts'],
            };
            const specifier = /(?:\bfrom\s*|\bimport\s*\(?\s*|\brequire\s*\(\s*)(['"`])([^'"`]+)\1/g;

            expect(Object.keys(allowed).sort()).toEqual(sources.map((source: any) => source.name).sort());
            sources.forEach(({ name, text: source }: { name: string; text: string }) => {
                const imported = Array.from(source.matchAll(specifier), (match: RegExpMatchArray) => match[2]);
                expect([name, imported]).toEqual([name, allowed[name]]);
                expect([name, /\brequire\s*\(|\bimport\s*\(/.test(source)]).toEqual([name, false]);
            });
            const refused = /^(@common\/libs\/vault|@store|@services\/(?!StyleService$).*)(\/|$)/;
            Object.values(allowed).forEach((modules) =>
                modules.forEach((module) => expect([module, refused.test(module)]).toEqual([module, false])),
            );
        });
    });
});
