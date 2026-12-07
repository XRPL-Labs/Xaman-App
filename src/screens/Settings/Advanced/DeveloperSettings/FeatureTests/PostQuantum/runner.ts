/**
 * Feature test: Post-quantum engine (issue 745). The runs of the known answers.
 *
 * No React here. Nothing runs at import: a function of this file calls the native module, through the JS layer
 * (`@common/libs/cryptoPrimitives`), only after the user starts a run.
 *
 * A run works on the public test vectors of `./vectors` and on signatures that it makes from the seeds of those
 * vectors. It never reads an account, a key of the user, the vault or a sign request, and it stores nothing.
 *
 * One call at a time: every call is awaited before the next one starts. A call that runs cannot be cancelled;
 * `isStopped` is read before each call and after each call, so a stop ends the run after the call that runs.
 */
import CryptoPrimitives, { UovParams, uovSizes } from '@common/libs/cryptoPrimitives';

import { MLDSA_VECTORS, MldsaVector, SHAKE_VECTORS, ShakeVector, UOV_VECTORS, UovVector } from './vectors';

/* Types ==================================================================== */
export type Verdict = 'PASS' | 'FAIL' | 'NOT_IN_BUILD' | 'STOPPED';
export type GroupId = 'shake' | 'uov' | 'mldsa';

/** the times of the runs of one call, in ms (the call through the JS layer and the bridge, not the engine alone) */
export interface Timing {
    runs: number;
    min: number;
    median: number;
    max: number;
    all: number[];
}

export interface StepRecord {
    /** the function of the JS layer, and the case of the step */
    step: string;
    /** what the step proves */
    about: string;
    verdict: Verdict;
    /** how the result was compared */
    check?: string;
    expected?: unknown;
    got?: unknown;
    /** bytes compared one by one: the offset of the first byte that is not the expected one */
    firstDifferentByte?: number;
    ms?: Timing;
    /** the raw result of the last call of the step (see `shown`) */
    result?: unknown;
    /** the raw error of the call */
    error?: unknown;
}

export interface VectorRecord {
    id: string;
    name: string;
    source: string;
    verdict: Verdict;
    steps: StepRecord[];
    /** what the run did not do for this vector, and why */
    notes?: string[];
}

export interface RunContext {
    /** how many times each call runs */
    runs: number;
    /** true: every result in full; false: a long result of a step that passed shows its first bytes only */
    fullResults: boolean;
    isStopped: () => boolean;
    /** the step that starts now; the run waits for the answer, so that the page can show the step first */
    onProgress?: (text: string) => void | Promise<void>;
}

interface Outcome {
    ok: boolean;
    check: string;
    expected?: unknown;
    got?: unknown;
    firstDifferentByte?: number;
    error?: unknown;
}

type Check<T> = (value: T) => Outcome | Promise<Outcome>;

interface AnyVector {
    id: string;
    name: string;
    source?: string;
}

export interface Group {
    id: GroupId;
    title: string;
    vectors: AnyVector[];
}

/* Constants ==================================================================== */
/** how many times each call runs: the choices of the page */
export const RUN_CHOICES = [1, 5, 20];

/** a result of more bytes than this is not shown in full when its step passed (unless `fullResults`) */
export const SHORT_RESULT_BYTES = 64;
const SHORT_RESULT_SHOWN_BYTES = 32;
/** the most bytes of one result that the page shows */
export const MAX_RESULT_BYTES = 4096;

/**
 * UOV: a signature is valid when the m equations of the public key give the hash of the message and the salt.
 * A changed signature gives m other field values, so it still verifies with chance q^-m: m x 8 bits in GF(256),
 * m x 4 bits in GF(16). For the sets of the library that is 2^-256 or less. For a test set with a small m it is
 * not: OV(256,18,2) accepts 1 changed signature in 65,536.
 *
 * A negative check on fixed values (the signature of the vector) has one answer for ever. A negative check on a
 * NEW signature (random salt) has a new chance at each run, so the page runs it only for a set with at least
 * this number of bits: a correct engine must never show FAIL.
 */
export const UOV_MIN_EQUATION_BITS = 128;
export const uovEquationBits = (params: UovParams): number => (params.field === 16 ? 4 : 8) * params.m;

export const GROUPS: Group[] = [
    { id: 'shake', title: 'SHAKE128 / SHAKE256', vectors: SHAKE_VECTORS },
    { id: 'uov', title: 'UOV signatures', vectors: UOV_VECTORS },
    { id: 'mldsa', title: 'ML-DSA engine (44 / 65 / 87)', vectors: MLDSA_VECTORS },
];

// how a step ends its vector: an Error with a mark (a class that extends Error is not safe with `instanceof`
// in every build target)
const MARK = 'postQuantumTestSignal';
const signal = (kind: 'stopped' | 'ended'): Error => Object.assign(new Error(kind), { [MARK]: kind });
const signalOf = (error: unknown): string | undefined =>
    error !== null && typeof error === 'object' ? (error as Record<string, any>)[MARK] : undefined;

/* Helpers ==================================================================== */
const now = (): number => {
    const clock = (globalThis as any).performance;
    return clock && typeof clock.now === 'function' ? clock.now() : Date.now();
};

const round = (ms: number): number => Math.round(ms * 100) / 100;

export const timing = (times: number[]): Timing => {
    const sorted = [...times].sort((a, b) => a - b);
    const middle = Math.floor(sorted.length / 2);
    const median = sorted.length % 2 === 1 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
    return {
        runs: times.length,
        min: sorted[0],
        median: round(median),
        max: sorted[sorted.length - 1],
        all: times,
    };
};

// A public key can have 900,000 characters: the test is one search for a character that is not hex, with no
// group that repeats (a pattern with such a group needs one step of memory for each byte).
const isHex = (value: unknown): value is string =>
    typeof value === 'string' && value.length % 2 === 0 && !/[^0-9a-fA-F]/.test(value);

/**
 * @returns -1 when the two hex values are the same bytes; else the offset of the first byte that is different.
 * When one value is the start of the other one, that is the length of the shorter value.
 */
export const firstDifferentByte = (expected: string, got: string): number => {
    const a = expected.toLowerCase();
    const b = got.toLowerCase();
    if (a === b) return -1;
    const bytes = Math.floor(Math.min(a.length, b.length) / 2);
    for (let index = 0; index < bytes; index++) {
        if (a.slice(index * 2, index * 2 + 2) !== b.slice(index * 2, index * 2 + 2)) return index;
    }
    return bytes;
};

/** The same bytes with the lowest bit of the first byte changed. */
export const changeFirstByte = (hex: string): string => {
    const byte = parseInt(hex.slice(0, 2), 16);
    const changed = byte % 2 === 0 ? byte + 1 : byte - 1;
    return changed.toString(16).padStart(2, '0') + hex.slice(2);
};

const isNotInBuild = (error: unknown): boolean =>
    error !== null && typeof error === 'object' && (error as Record<string, any>).code === 'NOT_SUPPORTED';

/**
 * The result of a call as the page shows it. A short result, and a result that is not text, show as the call gave
 * them. A long result of a step that passed shows its first bytes and its length (it is the expected value); with
 * `fullResults`, and for a step that failed, it shows in full, up to MAX_RESULT_BYTES.
 */
export const shown = (value: unknown, passed: boolean, fullResults: boolean): unknown => {
    if (typeof value !== 'string' || value.length <= SHORT_RESULT_BYTES * 2) return value;
    const bytes = Math.floor(value.length / 2);
    if (passed && !fullResults) {
        return `${value.slice(0, SHORT_RESULT_SHOWN_BYTES * 2)}… (the first ${SHORT_RESULT_SHOWN_BYTES} of ${bytes} bytes)`;
    }
    if (bytes > MAX_RESULT_BYTES) {
        return `${value.slice(0, MAX_RESULT_BYTES * 2)}… (the first ${MAX_RESULT_BYTES} of ${bytes} bytes)`;
    }
    return value;
};

/* Checks ==================================================================== */
const notHex = (value: unknown): Outcome => ({
    ok: false,
    check: 'the result is a hex text',
    expected: 'hex',
    got: typeof value,
});

/** The result is these bytes. A difference gives the offset of the first byte that is different. */
const bytesEqual =
    (expected: string): Check<unknown> =>
    (value) => {
        if (!isHex(value)) return notHex(value);
        const offset = firstDifferentByte(expected, value);
        const check = 'bytes equal to the known answer';
        if (offset === -1) return { ok: true, check };
        return {
            ok: false,
            check,
            expected: { bytes: expected.length / 2, hex: shown(expected, false, false) },
            got: { bytes: value.length / 2 },
            firstDifferentByte: offset,
        };
    };

/**
 * The result has this length and this SHA-256 (the known answer is too long to be in the app as bytes).
 * The hash is made with `digest` of the same native module; a failure of that call fails the step.
 */
const sha256Equal =
    (expected: string, bytes: number, prefix = ''): Check<unknown> =>
    async (value) => {
        if (!isHex(value)) return notHex(value);
        if (value.length !== bytes * 2) {
            return { ok: false, check: 'length of the result', expected: { bytes }, got: { bytes: value.length / 2 } };
        }
        const check = prefix ? `SHA-256 of ${prefix} | result` : 'SHA-256 of the result';
        let got: unknown;
        try {
            got = await CryptoPrimitives.digest({ hash: 'sha256', data: prefix + value });
        } catch (error) {
            return { ok: false, check: `${check} (the digest call failed)`, expected: { sha256: expected }, error };
        }
        if (typeof got === 'string' && got.toLowerCase() === expected) return { ok: true, check, got: { sha256: got } };
        return { ok: false, check, expected: { sha256: expected }, got: { sha256: got } };
    };

/** The result is a hex text of this number of bytes (a signature with random bytes has no known answer). */
const hasBytes =
    (bytes: number): Check<unknown> =>
    (value) => {
        if (!isHex(value)) return notHex(value);
        const ok = value.length === bytes * 2;
        const check = 'length of the result';
        return ok ? { ok, check } : { ok, check, expected: { bytes }, got: { bytes: value.length / 2 } };
    };

/** The result is exactly `true` or exactly `false`. */
const isExactly =
    (expected: boolean): Check<unknown> =>
    (value) =>
        value === expected
            ? { ok: true, check: `the result is ${expected}` }
            : { ok: false, check: `the result is ${expected}`, expected, got: value };

/* One step ==================================================================== */
/**
 * Runs one call `context.runs` times, with the check after each run, and adds the record of the step to the
 * record of the vector.
 *
 * @returns the result of the last run, when every run passed
 * @throws a signal: `ended` when the step did not pass (the vector ends there), `stopped` when the run was stopped
 */
const step = async <T>(
    context: RunContext,
    record: VectorRecord,
    name: string,
    about: string,
    call: () => Promise<T>,
    check: Check<T>,
): Promise<T> => {
    const times: number[] = [];
    let value: T | undefined;
    let outcome: Outcome | undefined;
    let error: unknown;
    let rejected = false;

    for (let run = 0; run < context.runs; run++) {
        if (context.isStopped()) throw signal('stopped');
        await context.onProgress?.(
            context.runs > 1 ? `${record.name}: ${name} (${run + 1} of ${context.runs})` : `${record.name}: ${name}`,
        );
        if (context.isStopped()) throw signal('stopped');
        const start = now();
        try {
            value = await call();
        } catch (reason) {
            error = reason;
            rejected = true;
        }
        times.push(round(now() - start));
        if (context.isStopped()) throw signal('stopped');
        if (rejected) break;
        outcome = await check(value as T);
        if (context.isStopped()) throw signal('stopped');
        if (!outcome.ok) break;
    }

    const result: StepRecord = { step: name, about, verdict: 'PASS', ms: timing(times) };
    if (rejected) {
        result.verdict = isNotInBuild(error) ? 'NOT_IN_BUILD' : 'FAIL';
        result.error = error;
    } else if (outcome) {
        result.verdict = outcome.ok ? 'PASS' : 'FAIL';
        result.check = outcome.check;
        if (outcome.expected !== undefined) result.expected = outcome.expected;
        if (outcome.got !== undefined) result.got = outcome.got;
        if (outcome.firstDifferentByte !== undefined) result.firstDifferentByte = outcome.firstDifferentByte;
        if (outcome.error !== undefined) result.error = outcome.error;
        result.result = shown(value, outcome.ok, context.fullResults);
    }
    record.steps.push(result);

    if (result.verdict !== 'PASS') throw signal('ended');
    return value as T;
};

/* The vectors ==================================================================== */
const runShake = async (context: RunContext, vector: ShakeVector, record: VectorRecord) => {
    await step(
        context,
        record,
        'xof',
        'the output is the known answer',
        () => CryptoPrimitives.xof({ hash: vector.hash, data: vector.data, length: vector.length }),
        bytesEqual(vector.expected),
    );
};

const runUov = async (context: RunContext, vector: UovVector, record: VectorRecord) => {
    const { params, seed, message, signature } = vector;
    const { signatureBytes } = uovSizes(params);

    const publicKey = await step(
        context,
        record,
        'uovPublicKey',
        'the public key of the seed has the length and the SHA-256 of the known answer',
        () => CryptoPrimitives.uovPublicKey({ params, secretSeed: seed }),
        sha256Equal(vector.publicKeySha256, vector.publicKeyBytes, vector.keyPrefix),
    );
    await step(
        context,
        record,
        'uovVerify, known signature',
        'the signature of the vector verifies with that key',
        () => CryptoPrimitives.uovVerify({ params, publicKey, message, signature }),
        isExactly(true),
    );
    await step(
        context,
        record,
        'uovVerify, changed message',
        'negative check: the known signature does not verify for a changed message',
        () => CryptoPrimitives.uovVerify({ params, publicKey, message: changeFirstByte(message), signature }),
        isExactly(false),
    );
    await step(
        context,
        record,
        'uovVerify, changed signature',
        'negative check: a changed signature does not verify',
        () => CryptoPrimitives.uovVerify({ params, publicKey, message, signature: changeFirstByte(signature) }),
        isExactly(false),
    );
    const own = await step(
        context,
        record,
        'uovSign',
        'a signature of this build (random salt, no known answer) has the length of the set',
        () => CryptoPrimitives.uovSign({ params, secretSeed: seed, message }),
        hasBytes(signatureBytes),
    );
    await step(
        context,
        record,
        'uovVerify, signature of uovSign',
        'the signature of this build verifies',
        () => CryptoPrimitives.uovVerify({ params, publicKey, message, signature: own }),
        isExactly(true),
    );
    const ownWithKey = await step(
        context,
        record,
        'uovSign, with publicKey',
        'the same, with the public key given (the native code does not calculate it again)',
        () => CryptoPrimitives.uovSign({ params, secretSeed: seed, message, publicKey }),
        hasBytes(signatureBytes),
    );
    await step(
        context,
        record,
        'uovVerify, signature of uovSign with publicKey',
        'that signature verifies',
        () => CryptoPrimitives.uovVerify({ params, publicKey, message, signature: ownWithKey }),
        isExactly(true),
    );
    const changedOwn = 'uovVerify, signature of uovSign changed';
    if (uovEquationBits(params) < UOV_MIN_EQUATION_BITS) {
        record.notes = [
            `Not run for this set: "${changedOwn}". The set has ${params.m} equations in GF(${params.field}): a ` +
                `changed signature verifies with chance 1 in ${params.field}^${params.m}, and a new signature has a ` +
                'random salt, so this check would show FAIL now and then with a correct engine. The two negative ' +
                'checks on the signature of the vector have fixed values: they run.',
        ];
        return;
    }
    await step(
        context,
        record,
        changedOwn,
        'negative check: that signature, changed, does not verify',
        () => CryptoPrimitives.uovVerify({ params, publicKey, message, signature: changeFirstByte(ownWithKey) }),
        isExactly(false),
    );
};

const runMldsa = async (context: RunContext, vector: MldsaVector, record: VectorRecord) => {
    const { parameterSet, keyGen, sign } = vector;
    const { seed, data } = sign;

    await step(
        context,
        record,
        'mldsaPublicKey, key generation case',
        keyGen.publicKey
            ? 'the public key of the seed is the known answer, byte for byte'
            : 'the public key of the seed has the length and the SHA-256 of the known answer',
        () => CryptoPrimitives.mldsaPublicKey({ parameterSet, seed: keyGen.seed }),
        keyGen.publicKey
            ? bytesEqual(keyGen.publicKey)
            : sha256Equal(keyGen.publicKeySha256 as string, vector.publicKeyBytes),
    );
    const publicKey = await step(
        context,
        record,
        'mldsaPublicKey, seed of the signature case',
        'the public key of the seed has the length and the SHA-256 of the known answer',
        () => CryptoPrimitives.mldsaPublicKey({ parameterSet, seed }),
        sha256Equal(sign.publicKeySha256, vector.publicKeyBytes),
    );
    const signature = await step(
        context,
        record,
        'mldsaSign, deterministic',
        'the deterministic signature has the length and the SHA-256 of the known answer',
        () => CryptoPrimitives.mldsaSign({ parameterSet, seed, data, deterministic: true }),
        sha256Equal(sign.signatureSha256, vector.signatureBytes),
    );
    await step(
        context,
        record,
        'mldsaVerify, known signature',
        'that signature verifies',
        () => CryptoPrimitives.mldsaVerify({ parameterSet, publicKey, data, signature }),
        isExactly(true),
    );
    await step(
        context,
        record,
        'mldsaVerify, changed message',
        'negative check: the signature does not verify for a changed message',
        () => CryptoPrimitives.mldsaVerify({ parameterSet, publicKey, data: changeFirstByte(data), signature }),
        isExactly(false),
    );
    await step(
        context,
        record,
        'mldsaVerify, changed signature',
        'negative check: a changed signature does not verify',
        () => CryptoPrimitives.mldsaVerify({ parameterSet, publicKey, data, signature: changeFirstByte(signature) }),
        isExactly(false),
    );
    const hedged = await step(
        context,
        record,
        'mldsaSign, hedged',
        'a hedged signature of this build (random bytes, no known answer) has the length of the set',
        () => CryptoPrimitives.mldsaSign({ parameterSet, seed, data }),
        hasBytes(vector.signatureBytes),
    );
    await step(
        context,
        record,
        'mldsaVerify, hedged signature',
        'the hedged signature verifies',
        () => CryptoPrimitives.mldsaVerify({ parameterSet, publicKey, data, signature: hedged }),
        isExactly(true),
    );
};

const runVector = (group: GroupId, context: RunContext, vector: AnyVector, record: VectorRecord): Promise<void> => {
    if (group === 'shake') return runShake(context, vector as ShakeVector, record);
    if (group === 'uov') return runUov(context, vector as UovVector, record);
    return runMldsa(context, vector as MldsaVector, record);
};

const sourceOf = (vector: AnyVector): string => {
    if (typeof vector.source === 'string') return vector.source;
    const { keyGen, sign } = vector as MldsaVector;
    return `${keyGen.source}; ${sign.source}; the public key of that seed: ${sign.publicKeySource}`;
};

/* Verdicts ==================================================================== */
/** One verdict for a list: FAIL before STOPPED before NOT_IN_BUILD before PASS. An empty list has no verdict. */
export const verdictOf = (verdicts: Verdict[]): Verdict | undefined => {
    if (verdicts.length === 0) return undefined;
    const order: Verdict[] = ['FAIL', 'STOPPED', 'NOT_IN_BUILD', 'PASS'];
    return order.find((verdict) => verdicts.includes(verdict));
};

export const VERDICT_TEXT: Record<Verdict, string> = {
    PASS: 'PASS',
    FAIL: 'FAIL',
    NOT_IN_BUILD: 'NOT IN THIS BUILD',
    STOPPED: 'STOPPED',
};

/* Run ==================================================================== */
/**
 * Runs the vectors of one group, one after the other. `onVector` gets the record of each vector when it ends
 * (also of the vector that a stop ended). The vector ends at its first step that does not pass.
 *
 * @returns false when the run was stopped
 */
export const runGroup = async (
    group: Group,
    context: RunContext,
    onVector: (record: VectorRecord) => void,
): Promise<boolean> => {
    for (const vector of group.vectors) {
        const record: VectorRecord = {
            id: vector.id,
            name: vector.name,
            source: sourceOf(vector),
            verdict: 'PASS',
            steps: [],
        };
        let stopped = context.isStopped();
        if (!stopped) {
            try {
                await runVector(group.id, context, vector, record);
            } catch (error) {
                const kind = signalOf(error);
                stopped = kind === 'stopped';
                // an error of the page itself, not of a call: show it, never hide it
                if (kind === undefined) {
                    const about = 'an error in the code of the test page';
                    record.steps.push({ step: 'page', about, verdict: 'FAIL', error });
                }
            }
        }
        if (stopped) {
            record.verdict = 'STOPPED';
            onVector(record);
            return false;
        }
        record.verdict = verdictOf(record.steps.map((item) => item.verdict)) ?? 'FAIL';
        onVector(record);
    }
    return true;
};
