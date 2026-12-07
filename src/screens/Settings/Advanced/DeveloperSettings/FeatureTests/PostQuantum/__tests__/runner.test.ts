/**
 * Feature test: Post-quantum engine (issue 745). The helpers of the runs.
 */
import { NativeModules } from 'react-native';

import {
    changeFirstByte,
    firstDifferentByte,
    GROUPS,
    MAX_RESULT_BYTES,
    RUN_CHOICES,
    runGroup,
    shown,
    timing,
    UOV_MIN_EQUATION_BITS,
    uovEquationBits,
    VectorRecord,
    verdictOf,
} from '../runner';
import { MLDSA_VECTORS, UOV_VECTORS } from '../vectors';

import { makeEngine } from './fakeEngine';

describe('the helpers of the post-quantum runs', () => {
    it('gives the offset of the first byte that is different', () => {
        expect(firstDifferentByte('00aabb', '00aabb')).toBe(-1);
        expect(firstDifferentByte('00AABB', '00aabb')).toBe(-1);
        expect(firstDifferentByte('00aabb', '01aabb')).toBe(0);
        expect(firstDifferentByte('00aabb', '00aab0')).toBe(2);
        expect(firstDifferentByte('00aabb', '00abbb')).toBe(1);
        // one value is the start of the other one: the first byte that only one of them has
        expect(firstDifferentByte('00aabb', '00aa')).toBe(2);
        expect(firstDifferentByte('00aa', '00aabbcc')).toBe(2);
        expect(firstDifferentByte('00aa', '')).toBe(0);
    });

    it('changes one bit of the first byte, and nothing else', () => {
        expect(changeFirstByte('00ff10')).toBe('01ff10');
        expect(changeFirstByte('01ff10')).toBe('00ff10');
        expect(changeFirstByte('ff')).toBe('fe');
        expect(changeFirstByte('0a')).toBe('0b');
        expect(changeFirstByte('fe00')).toBe('ff00');
    });

    it('gives min, median and max of the times', () => {
        expect(timing([3])).toEqual({ runs: 1, min: 3, median: 3, max: 3, all: [3] });
        expect(timing([5, 1, 3])).toEqual({ runs: 3, min: 1, median: 3, max: 5, all: [5, 1, 3] });
        expect(timing([4, 1, 3, 2])).toEqual({ runs: 4, min: 1, median: 2.5, max: 4, all: [4, 1, 3, 2] });
    });

    it('shows a short result and a result that is not text as the call gave them', () => {
        expect(shown(true, true, false)).toBe(true);
        expect(shown(false, false, false)).toBe(false);
        expect(shown(undefined, false, false)).toBe(undefined);
        expect(shown('ab'.repeat(64), true, false)).toBe('ab'.repeat(64));
    });

    it('shows the first bytes of a long result that passed, and all of it on a fail or with full results', () => {
        const long = 'ab'.repeat(65);
        expect(shown(long, true, false)).toBe(`${'ab'.repeat(32)}… (the first 32 of 65 bytes)`);
        expect(shown(long, false, false)).toBe(long);
        expect(shown(long, true, true)).toBe(long);
        const huge = 'cd'.repeat(MAX_RESULT_BYTES + 1);
        expect(shown(huge, false, false)).toBe(
            `${'cd'.repeat(MAX_RESULT_BYTES)}… (the first ${MAX_RESULT_BYTES} of ${MAX_RESULT_BYTES + 1} bytes)`,
        );
        expect(shown('cd'.repeat(MAX_RESULT_BYTES), true, true)).toBe('cd'.repeat(MAX_RESULT_BYTES));
    });

    it('makes one verdict of a list', () => {
        expect(verdictOf([])).toBe(undefined);
        expect(verdictOf(['PASS', 'PASS'])).toBe('PASS');
        expect(verdictOf(['PASS', 'NOT_IN_BUILD'])).toBe('NOT_IN_BUILD');
        expect(verdictOf(['PASS', 'NOT_IN_BUILD', 'STOPPED'])).toBe('STOPPED');
        expect(verdictOf(['PASS', 'STOPPED', 'FAIL', 'NOT_IN_BUILD'])).toBe('FAIL');
    });

    it('has a small fixed set of run counts, and a group for each algorithm', () => {
        expect(RUN_CHOICES).toEqual([1, 5, 20]);
        expect(GROUPS.map((group) => group.id)).toEqual(['shake', 'uov', 'mldsa']);
        const ids = GROUPS.flatMap((group) => group.vectors.map((vector) => vector.id));
        expect(new Set(ids).size).toBe(ids.length);
        expect(ids.length).toBe(17);
    });
});

describe('a run of the post-quantum vectors, without the page', () => {
    const original = NativeModules.CryptoModule;
    afterEach(() => {
        (NativeModules as any).CryptoModule = original;
    });

    const run = async (group: (typeof GROUPS)[number], module: Record<string, any>) => {
        (NativeModules as any).CryptoModule = module;
        const records: VectorRecord[] = [];
        const finished = await runGroup(group, { runs: 1, fullResults: false, isStopped: () => false }, (record) =>
            records.push(record),
        );
        return { finished, records };
    };

    it('fails an answer that is not a hex text: not text, an odd length, a character that is not hex', async () => {
        const [shake] = GROUPS;
        for (const answer of [undefined, null, 12, 'abc', 'zz'.repeat(32)]) {
            const { finished, records } = await run(shake, { xof: async () => answer });
            expect(finished).toBe(true);
            expect(records).toHaveLength(shake.vectors.length);
            expect(records[0].verdict).toBe('FAIL');
            expect(records[0].steps[0]).toMatchObject({ verdict: 'FAIL', check: 'the result is a hex text' });
        }
    });

    it('fails a verify answer that is not exactly true', async () => {
        const engine = makeEngine();
        engine.uovVerify = async () => 1;
        const { records } = await run(GROUPS[1], engine);
        expect(records[0].steps[1]).toMatchObject({ verdict: 'FAIL', check: 'the result is true', got: 1 });
    });

    it('does not start a vector when the run is stopped before it', async () => {
        const engine = makeEngine();
        (NativeModules as any).CryptoModule = engine;
        const records: VectorRecord[] = [];
        const finished = await runGroup(GROUPS[0], { runs: 1, fullResults: false, isStopped: () => true }, (record) =>
            records.push(record),
        );
        expect(finished).toBe(false);
        expect(engine.calls).toEqual([]);
        expect(records.map((record) => record.verdict)).toEqual(['STOPPED']);
    });

    it('takes a public key of 446,992 bytes through the hex check', async () => {
        const engine = makeEngine();
        const { records } = await run(GROUPS[1], engine);
        const large = records.find((record) => record.id === 'uov-256-259-96');
        expect(large?.verdict).toBe('PASS');
        expect(large?.steps[0].result).toMatch(/… \(the first 32 of 446992 bytes\)$/);
    });

    it('does not run the changed new signature check for a set with few equations, and says so', async () => {
        const engine = makeEngine();
        const { records } = await run(GROUPS[1], engine);
        const changed = 'uovVerify, signature of uovSign changed';
        const small = UOV_VECTORS.filter((vector) => uovEquationBits(vector.params) < UOV_MIN_EQUATION_BITS);
        expect(small.map((vector) => vector.id)).toEqual(['uov-256-18-2-classic']);
        expect(UOV_MIN_EQUATION_BITS).toBe(128);
        expect(uovEquationBits({ ...UOV_VECTORS[0].params, field: 256, m: 2 })).toBe(16);
        expect(uovEquationBits({ ...UOV_VECTORS[0].params, field: 256, m: 16 })).toBe(128);
        expect(uovEquationBits({ ...UOV_VECTORS[0].params, field: 16, m: 64 })).toBe(256);
        expect(uovEquationBits({ ...UOV_VECTORS[0].params, field: 16, m: 30 })).toBe(120);

        records.forEach((record) => {
            const steps = record.steps.map((item) => item.step);
            expect(record.verdict).toBe('PASS');
            if (record.id === 'uov-256-18-2-classic') {
                // the two negative checks on the fixed signature of the vector stay
                expect(steps).toHaveLength(8);
                expect(steps).toContain('uovVerify, changed message');
                expect(steps).toContain('uovVerify, changed signature');
                expect(steps).not.toContain(changed);
                expect(record.notes).toHaveLength(1);
                expect(record.notes?.[0]).toContain(`Not run for this set: "${changed}"`);
                expect(record.notes?.[0]).toContain('2 equations in GF(256)');
                expect(record.notes?.[0]).toContain('1 in 256^2');
            } else {
                expect(steps).toHaveLength(9);
                expect(steps[8]).toBe(changed);
                expect(record.notes).toBeUndefined();
            }
        });
    });
});

describe('the stand-in engine of the tests', () => {
    const [first, second] = UOV_VECTORS;

    it('verifies a UOV signature only with the parameters of its own set', async () => {
        const engine = makeEngine();
        const publicKey = await engine.uovPublicKey({ params: first.params, secretSeed: first.seed });
        const call = { publicKey, message: first.message, signature: first.signature };
        expect(await engine.uovVerify({ params: first.params, ...call })).toBe(true);
        expect(await engine.uovVerify({ params: second.params, ...call })).toBe(false);
        expect(await engine.uovVerify({ params: { ...first.params, keyForm: 'classic' }, ...call })).toBe(false);

        const own = await engine.uovSign({ params: first.params, secretSeed: first.seed, message: first.message });
        expect(await engine.uovVerify({ ...call, params: first.params, signature: own })).toBe(true);
        expect(await engine.uovVerify({ ...call, params: second.params, signature: own })).toBe(false);
    });

    it('refuses a UOV call with a seed, a set or a public key that is not of the vector', async () => {
        const engine = makeEngine();
        const other = { ...first.params, saltBytes: 24 };
        await expect(engine.uovPublicKey({ params: other, secretSeed: first.seed })).rejects.toMatchObject({
            code: 'INVALID_INPUT',
        });
        await expect(engine.uovSign({ params: other, secretSeed: first.seed, message: '00' })).rejects.toMatchObject({
            code: 'INVALID_INPUT',
        });
        const wrongKey = await engine.uovPublicKey({ params: second.params, secretSeed: second.seed });
        await expect(
            engine.uovSign({ params: first.params, secretSeed: first.seed, message: '00', publicKey: wrongKey }),
        ).rejects.toMatchObject({ code: 'INVALID_KEY' });
    });

    it('verifies an ML-DSA signature only with its own parameter set, and refuses an unknown seed', async () => {
        const engine = makeEngine();
        const { parameterSet, sign } = MLDSA_VECTORS[0];
        const publicKey = await engine.mldsaPublicKey({ parameterSet, seed: sign.seed });
        const signature = await engine.mldsaSign({
            parameterSet,
            seed: sign.seed,
            data: sign.data,
            deterministic: true,
        });
        const call = { publicKey, data: sign.data, signature };
        expect(await engine.mldsaVerify({ parameterSet, ...call })).toBe(true);
        expect(await engine.mldsaVerify({ parameterSet: 65, ...call })).toBe(false);
        expect(await engine.mldsaVerify({ parameterSet: 87, ...call })).toBe(false);
        await expect(engine.mldsaPublicKey({ parameterSet, seed: '00'.repeat(32) })).rejects.toMatchObject({
            code: 'INVALID_INPUT',
        });
        await expect(engine.mldsaSign({ parameterSet: 65, seed: '00'.repeat(32), data: '00' })).rejects.toMatchObject({
            code: 'INVALID_INPUT',
        });
    });
});
