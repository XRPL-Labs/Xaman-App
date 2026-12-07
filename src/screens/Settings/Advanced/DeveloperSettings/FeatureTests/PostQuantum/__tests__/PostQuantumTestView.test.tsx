/**
 * Feature test: the PostQuantum page (issue 745).
 *
 * This test belongs to the page: the page changes it, with the mocks that the page needs (see README.md of
 * the Feature tests folder). The native module is a stand-in (./fakeEngine); the JS layer
 * (`@common/libs/cryptoPrimitives`) is the real one.
 */
import React from 'react';
import { NativeModules } from 'react-native';
import renderer, { act, ReactTestRenderer } from 'react-test-renderer';

import { AppScreens } from '@common/constants';

import { FEATURE_TEST_PAGES } from '../../pages';
import PostQuantumTestView from '..';
import { GROUPS } from '../runner';
import { MLDSA_VECTORS, SHAKE_VECTORS, UOV_VECTORS } from '../vectors';

import { CAPABILITIES, Engine, makeEngine } from './fakeEngine';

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
jest.mock('@components/General', () => ({ Header: 'Header', Button: 'Button' }));

const PAGE = FEATURE_TEST_PAGES.PostQuantum;
const ID = PAGE.viewTestID;
const ALL = GROUPS.flatMap((group) => group.vectors);

// a promise that the test ends itself: a native call that is still running
const deferred = <T,>() => {
    let resolve: (value: T) => void = () => {};
    const promise = new Promise<T>((done) => {
        resolve = done;
    });
    return { promise, resolve };
};
const turns = async (count = 20) => {
    for (let index = 0; index < count; index++) {
        // eslint-disable-next-line no-await-in-loop
        await new Promise((resolve) => {
            setImmediate(resolve);
        });
    }
};

describe('the PostQuantum test page', () => {
    const original = NativeModules.CryptoModule;
    let tree: ReactTestRenderer;
    let engine: Engine;

    const open = async () => {
        await act(async () => {
            tree = renderer.create(<PostQuantumTestView />);
            await turns(3);
        });
    };
    const node = (testID: string) => tree.root.findAll((item) => item.props.testID === testID)[0];
    const text = (testID: string): string => {
        const found = node(testID);
        if (!found) return '';
        const { children } = found.props;
        return Array.isArray(children) ? children.join('') : String(children);
    };
    const tap = async (testID: string) => {
        await act(async () => {
            await node(testID).props.onPress();
        });
    };
    const record = (id: string) => JSON.parse(text(`${ID}-${id}-result`));
    const title = (id: string): string => {
        const box = node(`${ID}-${id}`);
        return box.findAll((item) => typeof item.props.children === 'string')[0].props.children;
    };

    beforeEach(() => {
        engine = makeEngine();
        (NativeModules as any).CryptoModule = engine;
    });
    afterEach(() => {
        if (tree) act(() => tree.unmount());
        (NativeModules as any).CryptoModule = original;
    });

    it('is the screen of its entry in the list, and hides the tab bar', async () => {
        await open();
        expect(PostQuantumTestView.screenName).toBe(AppScreens.Settings.FeatureTests.PostQuantum);
        expect(PostQuantumTestView.screenName).toBe(PAGE.screen);
        expect(PostQuantumTestView.options()).toEqual({ bottomTabs: { visible: false } });
    });

    it('has its root test id and the name of the module in the header', async () => {
        await open();
        expect(tree.root.findAll((item) => item.props.testID === PAGE.viewTestID).length).toBeGreaterThan(0);
        const header = tree.root.find((item) => (item.type as any) === 'Header');
        expect(header.props.centerComponent).toEqual({ text: PAGE.title });
    });

    it('does nothing with the native module at import', () => {
        const touched: string[] = [];
        (NativeModules as any).CryptoModule = new Proxy(
            {},
            {
                get: (target, name) => {
                    touched.push(String(name));
                    return undefined;
                },
            },
        );
        const timers = jest.spyOn(global, 'setTimeout');
        const intervals = jest.spyOn(global, 'setInterval');
        jest.isolateModules(() => {
            // eslint-disable-next-line @typescript-eslint/no-var-requires
            const page = require('..');
            // eslint-disable-next-line @typescript-eslint/no-var-requires
            const runner = require('../runner');
            // eslint-disable-next-line @typescript-eslint/no-var-requires
            const vectors = require('../vectors');
            expect(typeof page.default).toBe('function');
            expect(runner.GROUPS).toHaveLength(3);
            expect(vectors.UOV_VECTORS.length).toBeGreaterThan(0);
        });
        expect(touched).toEqual([]);
        expect(timers).not.toHaveBeenCalled();
        expect(intervals).not.toHaveBeenCalled();
        timers.mockRestore();
        intervals.mockRestore();
    });

    it('reads the capabilities when it opens, shows them raw, and starts no run', async () => {
        await open();
        expect(engine.calls).toEqual(['getCapabilities']);
        expect(JSON.parse(text(`${ID}-capabilities-result`))).toEqual(CAPABILITIES);
        expect(node(`${ID}-module-note`)).toBeUndefined();
        expect(text(`${ID}-build-shake`)).toBe('SHAKE: shake128, shake256');
        expect(text(`${ID}-build-uov`)).toBe(
            'UOV: fields 16, 256; hash shake128, shake256; expander aes128ctr, aes128ctr-4r; ' +
                'key forms classic, compressed',
        );
        expect(text(`${ID}-build-mldsa`)).toBe('ML-DSA engine: mldsa-native 1.0, version 1; sets 44, 65, 87');
        expect(text(`${ID}-build-os`)).toBe(
            'Of the OS (no known answers on this page): KEM mlkem768, mlkem1024; signatures mldsa65, mldsa87',
        );
        expect(text(`${ID}-status`)).toBe('Idle');
        expect(text(`${ID}-wait-note`)).toContain('wait some seconds before the next run');
        expect(text(`${ID}-verdict`)).toBe('Not run yet');
        ALL.forEach((vector) => expect(node(`${ID}-${vector.id}-empty`)).toBeDefined());

        await tap(`${ID}-capabilities-read`);
        expect(engine.calls).toEqual(['getCapabilities', 'getCapabilities']);
    });

    it('has a test id on every control', async () => {
        await open();
        const buttons = tree.root.findAll((item) => (item.type as any) === 'Button');
        const ids = buttons.map((button) => button.props.testID);
        expect(ids).toEqual([
            `${ID}-capabilities-read`,
            `${ID}-runs-1`,
            `${ID}-runs-5`,
            `${ID}-runs-20`,
            `${ID}-full-results`,
            `${ID}-run-all`,
            `${ID}-stop`,
            `${ID}-run-shake`,
            `${ID}-run-uov`,
            `${ID}-run-mldsa`,
        ]);
        expect(node(`${ID}-stop`).props.isDisabled).toBe(true);
        expect(node(`${ID}-run-all`).props.isDisabled).toBe(false);
    });

    it('works without the native module: a note, the raw error, and "not in this build" for every vector', async () => {
        (NativeModules as any).CryptoModule = undefined;
        await open();
        expect(text(`${ID}-module-note`)).toBe('Module not in this build: NativeModules.CryptoModule is absent.');
        expect(JSON.parse(text(`${ID}-capabilities-error`))).toEqual({
            name: 'CryptoPrimitiveError',
            message: 'getCapabilities: not in this version of the app',
            code: 'NOT_SUPPORTED',
            operation: 'getCapabilities',
            native: { operation: 'getCapabilities' },
        });
        expect(node(`${ID}-build-uov`)).toBeUndefined();

        await tap(`${ID}-run-all`);
        expect(text(`${ID}-status`)).toBe('Done');
        expect(text(`${ID}-verdict`)).toBe(
            'NOT IN THIS BUILD: 0 pass, 0 fail, 17 not in this build, 0 stopped; 17 of 17 vectors run',
        );
        ALL.forEach((vector) => {
            expect(title(vector.id)).toBe(`${vector.name}: NOT IN THIS BUILD`);
            expect(record(vector.id).steps).toHaveLength(1);
            expect(JSON.parse(text(`${ID}-${vector.id}-error`)).code).toBe('NOT_SUPPORTED');
        });
    });

    it('works with a module of before the engine: the note, and an algorithm that is not in the build', async () => {
        const old = { sha256: jest.fn(), sha512: jest.fn() };
        (NativeModules as any).CryptoModule = old;
        await open();
        expect(text(`${ID}-module-note`)).toBe('Module not in this build: CryptoModule has no getCapabilities().');
        act(() => tree.unmount());

        // the primitives are there, the ML-DSA engine is not
        const partial: Record<string, any> = makeEngine();
        delete partial.mldsaPublicKey;
        delete partial.mldsaSign;
        delete partial.mldsaVerify;
        const capabilities: Record<string, any> = { ...CAPABILITIES };
        delete capabilities.mldsa;
        partial.getCapabilities = async () => capabilities;
        (NativeModules as any).CryptoModule = partial;
        await open();
        expect(node(`${ID}-module-note`)).toBeUndefined();
        expect(text(`${ID}-build-mldsa`)).toBe('ML-DSA engine: algorithm not in this build');

        await tap(`${ID}-run-all`);
        expect(text(`${ID}-shake-verdict`)).toBe(
            'PASS: 6 pass, 0 fail, 0 not in this build, 0 stopped; 6 of 6 vectors run',
        );
        expect(text(`${ID}-uov-verdict`)).toBe(
            'PASS: 8 pass, 0 fail, 0 not in this build, 0 stopped; 8 of 8 vectors run',
        );
        expect(text(`${ID}-mldsa-verdict`)).toBe(
            'NOT IN THIS BUILD: 0 pass, 0 fail, 3 not in this build, 0 stopped; 3 of 3 vectors run',
        );
        expect(text(`${ID}-verdict`)).toBe(
            'NOT IN THIS BUILD: 14 pass, 0 fail, 3 not in this build, 0 stopped; 17 of 17 vectors run',
        );
        expect(record('mldsa-44').steps[0]).toMatchObject({
            step: 'mldsaPublicKey, key generation case',
            verdict: 'NOT_IN_BUILD',
            error: { code: 'NOT_SUPPORTED', operation: 'mldsaPublicKey' },
        });
    });

    it('shows PASS for the right answers, with the time of each call, one call at a time', async () => {
        await open();
        await tap(`${ID}-run-all`);

        expect(text(`${ID}-status`)).toBe('Done');
        expect(text(`${ID}-verdict`)).toBe(
            'PASS: 17 pass, 0 fail, 0 not in this build, 0 stopped; 17 of 17 vectors run',
        );
        expect(engine.maxAtOnce()).toBe(1);
        ALL.forEach((vector) => {
            expect(title(vector.id)).toBe(`${vector.name}: PASS`);
            expect(node(`${ID}-${vector.id}-error`)).toBeUndefined();
            const result = record(vector.id);
            expect(result.verdict).toBe('PASS');
            expect(result.source.length).toBeGreaterThan(10);
            result.steps.forEach((item: any) => {
                expect(item.verdict).toBe('PASS');
                expect(item.ms.runs).toBe(1);
                expect(item.ms.all).toHaveLength(1);
                expect(item.ms.min).toBeGreaterThanOrEqual(0);
                expect(item.ms.max).toBeGreaterThanOrEqual(item.ms.median);
            });
        });
        expect(record(SHAKE_VECTORS[0].id).steps.map((item: any) => item.step)).toEqual(['xof']);
        expect(record(UOV_VECTORS[0].id).steps.map((item: any) => item.step)).toEqual([
            'uovPublicKey',
            'uovVerify, known signature',
            'uovVerify, changed message',
            'uovVerify, changed signature',
            'uovSign',
            'uovVerify, signature of uovSign',
            'uovSign, with publicKey',
            'uovVerify, signature of uovSign with publicKey',
            'uovVerify, signature of uovSign changed',
        ]);
        expect(record(MLDSA_VECTORS[0].id).steps.map((item: any) => item.step)).toEqual([
            'mldsaPublicKey, key generation case',
            'mldsaPublicKey, seed of the signature case',
            'mldsaSign, deterministic',
            'mldsaVerify, known signature',
            'mldsaVerify, changed message',
            'mldsaVerify, changed signature',
            'mldsaSign, hedged',
            'mldsaVerify, hedged signature',
        ]);
        // the set with 2 equations: no negative check on a new signature, and the record says why
        const small = record('uov-256-18-2-classic');
        expect(small.steps).toHaveLength(8);
        expect(small.notes).toHaveLength(1);
        expect(small.notes[0]).toContain('Not run for this set: "uovVerify, signature of uovSign changed"');
        expect(record(UOV_VECTORS[0].id).notes).toBeUndefined();
        // set 44: the public key byte for byte; the larger sets: by SHA-256
        expect(record('mldsa-44').steps[0].check).toBe('bytes equal to the known answer');
        expect(record('mldsa-65').steps[0].check).toBe('SHA-256 of the result');
        expect(record('uov-ledger-0').steps[0].check).toBe('SHA-256 of f001 | result');
        // the calls of the run: nothing but the functions of the engine, the hash and the capabilities
        expect(Array.from(new Set(engine.calls)).sort()).toEqual([
            'digest',
            'getCapabilities',
            'mldsaPublicKey',
            'mldsaSign',
            'mldsaVerify',
            'uovPublicKey',
            'uovSign',
            'uovVerify',
            'xof',
        ]);
    });

    it('shows FAIL with the offset of the first wrong byte, and the raw result in full', async () => {
        const vector = SHAKE_VECTORS[2];
        const { expected } = vector;
        const wrong = `${expected.slice(0, 10)}${expected.slice(10, 12) === '00' ? '01' : '00'}${expected.slice(12)}`;
        const real = engine.xof;
        const isVector = (params: any) => params.length === vector.length && params.hash === vector.hash;
        engine.xof = async (params) => (isVector(params) ? wrong : real(params));
        await open();
        await tap(`${ID}-run-shake`);

        expect(title(vector.id)).toBe(`${vector.name}: FAIL`);
        const [failed] = record(vector.id).steps;
        expect(failed).toMatchObject({
            step: 'xof',
            verdict: 'FAIL',
            check: 'bytes equal to the known answer',
            firstDifferentByte: 5,
            expected: { bytes: vector.length, hex: vector.expected },
            got: { bytes: vector.length },
            result: wrong,
        });
        expect(text(`${ID}-shake-verdict`)).toBe(
            'FAIL: 5 pass, 1 fail, 0 not in this build, 0 stopped; 6 of 6 vectors run',
        );
        expect(text(`${ID}-verdict`)).toBe('FAIL: 5 pass, 1 fail, 0 not in this build, 0 stopped; 6 of 17 vectors run');
        expect(title(SHAKE_VECTORS[0].id)).toBe(`${SHAKE_VECTORS[0].name}: PASS`);
    });

    it('shows FAIL for an answer that is too short, with the offset at its end', async () => {
        const vector = SHAKE_VECTORS[0];
        engine.xof = async () => vector.expected.slice(0, 20);
        await open();
        await tap(`${ID}-run-shake`);
        expect(record(vector.id).steps[0]).toMatchObject({
            verdict: 'FAIL',
            firstDifferentByte: 10,
            got: { bytes: 10 },
        });
    });

    it('shows FAIL for an answer with the wrong SHA-256 or the wrong length, and ends the vector there', async () => {
        const vector = UOV_VECTORS[0];
        const real = engine.uovPublicKey;
        let answer = 'ab'.repeat(vector.publicKeyBytes);
        // the first cases of the library have one seed for all sets: the set tells them apart
        const isVector = (params: any) => JSON.stringify(params.params) === JSON.stringify(vector.params);
        engine.uovPublicKey = async (params) => (isVector(params) ? answer : real(params));
        await open();
        await tap(`${ID}-run-uov`);

        let result = record(vector.id);
        expect(result.verdict).toBe('FAIL');
        expect(result.steps).toHaveLength(1);
        expect(result.steps[0]).toMatchObject({
            step: 'uovPublicKey',
            verdict: 'FAIL',
            check: 'SHA-256 of the result',
            expected: { sha256: vector.publicKeySha256 },
        });
        expect(result.steps[0].got.sha256).toMatch(/^[0-9a-f]{64}$/);
        expect(result.steps[0].got.sha256).not.toBe(vector.publicKeySha256);
        expect(result.steps[0].firstDifferentByte).toBeUndefined();
        // the raw result of a failed step: in full, up to 4096 bytes
        const cut = `… (the first 4096 of ${vector.publicKeyBytes} bytes)`;
        expect(result.steps[0].result).toBe(`${'ab'.repeat(4096)}${cut}`);

        answer = 'ab'.repeat(vector.publicKeyBytes - 1);
        await tap(`${ID}-run-uov`);
        result = record(vector.id);
        expect(result.steps[0]).toMatchObject({
            verdict: 'FAIL',
            check: 'length of the result',
            expected: { bytes: vector.publicKeyBytes },
            got: { bytes: vector.publicKeyBytes - 1 },
        });
        // the other vectors of the group are not touched by this fault
        expect(title('uov-16-160-64')).toBe(`${UOV_VECTORS[1].name}: PASS`);
    });

    it('fails the negative check when a changed message or a changed signature verifies', async () => {
        engine.uovVerify = async () => true;
        const real = engine.mldsaVerify;
        let seen = 0;
        // the third verify call of each set is the one with the changed signature
        engine.mldsaVerify = async (params) => {
            seen += 1;
            return seen % 3 === 0 ? true : real(params);
        };
        await open();
        await tap(`${ID}-run-all`);

        UOV_VECTORS.forEach((vector) => {
            const result = record(vector.id);
            expect(result.verdict).toBe('FAIL');
            expect(result.steps).toHaveLength(3);
            expect(result.steps[2]).toMatchObject({
                step: 'uovVerify, changed message',
                verdict: 'FAIL',
                check: 'the result is false',
                expected: false,
                got: true,
                result: true,
            });
        });
        MLDSA_VECTORS.forEach((vector) => {
            const result = record(vector.id);
            expect(result.steps).toHaveLength(6);
            expect(result.steps[4]).toMatchObject({
                step: 'mldsaVerify, changed message',
                verdict: 'PASS',
                result: false,
            });
            expect(result.steps[5]).toMatchObject({
                step: 'mldsaVerify, changed signature',
                verdict: 'FAIL',
                expected: false,
                got: true,
            });
        });
        expect(text(`${ID}-verdict`)).toBe(
            'FAIL: 6 pass, 11 fail, 0 not in this build, 0 stopped; 17 of 17 vectors run',
        );
    });

    it('gives the changed message and the changed signature to the engine, not the known ones', async () => {
        const seen: any[] = [];
        const real = engine.uovVerify;
        engine.uovVerify = async (params) => {
            seen.push(params);
            return real(params);
        };
        await open();
        await tap(`${ID}-run-uov`);
        const vector = UOV_VECTORS[0];
        const [known, message, signature] = seen;
        expect([known.message, known.signature]).toEqual([vector.message, vector.signature]);
        expect(message.signature).toBe(vector.signature);
        expect(message.message).not.toBe(vector.message);
        expect(message.message.slice(2)).toBe(vector.message.slice(2));
        expect(signature.message).toBe(vector.message);
        expect(signature.signature).not.toBe(vector.signature);
        expect(signature.signature.slice(2)).toBe(vector.signature.slice(2));
        expect(known.params).toEqual(vector.params);
    });

    it('shows the raw error of a call', async () => {
        engine.mldsaSign = async () => {
            throw Object.assign(new Error('mldsaSign: the key is not valid'), {
                code: 'INVALID_KEY',
                userInfo: { platform: 'ios', nativeDomain: 'XamanMldsa', nativeCode: 7, nativeMessage: 'key check' },
            });
        };
        await open();
        await tap(`${ID}-run-mldsa`);

        const result = record('mldsa-65');
        expect(result.verdict).toBe('FAIL');
        expect(result.steps).toHaveLength(3);
        const raw = {
            name: 'CryptoPrimitiveError',
            message: 'mldsaSign: the key is not valid',
            code: 'INVALID_KEY',
            operation: 'mldsaSign',
            native: {
                operation: 'mldsaSign',
                platform: 'ios',
                code: 'INVALID_KEY',
                domain: 'XamanMldsa',
                nativeCode: 7,
                message: 'key check',
            },
        };
        expect(result.steps[2]).toMatchObject({ step: 'mldsaSign, deterministic', verdict: 'FAIL', error: raw });
        expect(result.steps[2].ms.runs).toBe(1);
        expect(JSON.parse(text(`${ID}-mldsa-65-error`))).toEqual(raw);
        expect(title('mldsa-65')).toBe('ML-DSA-65: FAIL');
    });

    it('fails a step when the hash of its result can not be made', async () => {
        engine.digest = async () => {
            throw Object.assign(new Error('digest: failed'), { code: 'OPERATION_FAILED' });
        };
        await open();
        await tap(`${ID}-run-uov`);
        expect(record(UOV_VECTORS[0].id).steps[0]).toMatchObject({
            verdict: 'FAIL',
            check: 'SHA-256 of the result (the digest call failed)',
            error: { code: 'OPERATION_FAILED', operation: 'digest' },
        });
    });

    it('runs each call the chosen number of times, and gives min, median and max', async () => {
        await open();
        await tap(`${ID}-runs-5`);
        expect(node(`${ID}-runs-5`).props.isSelected).toBe(true);
        expect(node(`${ID}-runs-1`).props.isSelected).toBe(false);
        await tap(`${ID}-run-shake`);

        expect(engine.calls.filter((name) => name === 'xof')).toHaveLength(SHAKE_VECTORS.length * 5);
        const [first] = record(SHAKE_VECTORS[0].id).steps;
        expect(first.verdict).toBe('PASS');
        expect(first.ms.runs).toBe(5);
        expect(first.ms.all).toHaveLength(5);
        expect(first.ms.min).toBeLessThanOrEqual(first.ms.median);
        expect(first.ms.median).toBeLessThanOrEqual(first.ms.max);
    });

    it('shows a long result short when the step passed, and in full with "Results in full"', async () => {
        await open();
        await tap(`${ID}-run-mldsa`);
        const vector = MLDSA_VECTORS[0];
        expect(record(vector.id).steps[0].result).toBe(
            `${(vector.keyGen.publicKey as string).slice(0, 64)}… (the first 32 of 1312 bytes)`,
        );

        await tap(`${ID}-full-results`);
        expect(node(`${ID}-full-results`).props.label).toBe('Results in full: on');
        await tap(`${ID}-run-mldsa`);
        expect(record(vector.id).steps[0].result).toBe(vector.keyGen.publicKey);
    });

    it('shows the running state, and takes no second run while one runs', async () => {
        const call = deferred<string>();
        engine.xof = jest.fn(() => call.promise);
        await open();
        let run: Promise<void> = Promise.resolve();
        await act(async () => {
            run = node(`${ID}-run-shake`).props.onPress();
            await turns();
        });
        expect(text(`${ID}-status`)).toBe(`Running: ${SHAKE_VECTORS[0].name}: xof`);
        expect(node(`${ID}-run-all`).props.isDisabled).toBe(true);
        expect(node(`${ID}-run-shake`).props.isDisabled).toBe(true);
        expect(node(`${ID}-runs-5`).props.isDisabled).toBe(true);
        expect(node(`${ID}-stop`).props.isDisabled).toBe(false);

        await act(async () => {
            await node(`${ID}-run-all`).props.onPress();
            await turns();
        });
        expect(engine.xof).toHaveBeenCalledTimes(1);

        await act(async () => {
            call.resolve(SHAKE_VECTORS[0].expected);
            await run;
        });
        // the stand-in gave the answer of the first vector to all of them
        expect(text(`${ID}-status`)).toBe('Done');
        expect(title(SHAKE_VECTORS[0].id)).toBe(`${SHAKE_VECTORS[0].name}: PASS`);
        expect(node(`${ID}-stop`).props.isDisabled).toBe(true);
    });

    it('stops after the call that runs when the user taps Stop', async () => {
        const call = deferred<string>();
        const real = engine.xof;
        let held = true;
        const xof = jest.fn((params: any) => (held ? call.promise : real(params)));
        engine.xof = xof;
        await open();
        let run: Promise<void> = Promise.resolve();
        await act(async () => {
            run = node(`${ID}-run-all`).props.onPress();
            await turns();
        });
        await tap(`${ID}-stop`);
        expect(text(`${ID}-status`)).toBe('Stopping after the call that runs');
        expect(node(`${ID}-run-all`).props.isDisabled).toBe(true);

        await act(async () => {
            call.resolve(SHAKE_VECTORS[0].expected);
            await run;
            await turns();
        });
        expect(xof).toHaveBeenCalledTimes(1);
        expect(engine.calls).toEqual(['getCapabilities']);
        expect(text(`${ID}-status`)).toBe('Stopped');
        expect(title(SHAKE_VECTORS[0].id)).toBe(`${SHAKE_VECTORS[0].name}: STOPPED`);
        expect(text(`${ID}-verdict`)).toBe(
            'STOPPED: 0 pass, 0 fail, 0 not in this build, 1 stopped; 1 of 17 vectors run',
        );
        expect(node(`${ID}-${SHAKE_VECTORS[1].id}-empty`)).toBeDefined();

        // a new run starts from clean records
        held = false;
        await tap(`${ID}-run-shake`);
        expect(text(`${ID}-shake-verdict`)).toBe(
            'PASS: 6 pass, 0 fail, 0 not in this build, 0 stopped; 6 of 6 vectors run',
        );
    });

    it('ends the run when the user leaves the page: no call after the one that runs', async () => {
        const call = deferred<string>();
        const xof = jest.fn(() => call.promise);
        engine.xof = xof;
        await open();
        let run: Promise<void> = Promise.resolve();
        await act(async () => {
            run = node(`${ID}-run-all`).props.onPress();
            await turns();
        });
        expect(xof).toHaveBeenCalledTimes(1);
        const before = engine.calls.length;

        const errors = jest.spyOn(console, 'error').mockImplementation(() => {});
        act(() => tree.unmount());
        await act(async () => {
            call.resolve(SHAKE_VECTORS[0].expected);
            await run;
            await turns();
        });
        expect(xof).toHaveBeenCalledTimes(1);
        expect(engine.calls.length).toBe(before);
        // nothing is written to a page that is gone
        expect(errors).not.toHaveBeenCalled();
        errors.mockRestore();
        tree = undefined as any;
    });
});
