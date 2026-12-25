/**
 * Feature test: Crypto primitives. The known-answer run.
 *
 * The cases are in vectorCases.json: test data only, a small copy of scripts/crypto-vectors/vectors.json (and of
 * vectors-uov.json for SHAKE), in the format of scripts/crypto-vectors/README.md. A case is the call
 * `op(common + p)` of the crypto module, and its expectation `x`:
 * - `valid`: the call succeeds and gives `r` (`verify`: true);
 * - `invalid`: the call is refused (`verify`: false, or an error), never with OPERATION_FAILED; with `e`, the
 *   error code is that value;
 * - `either`: both are accepted; a result must be `r`.
 * The rules are the ones of the native tests (ios/XamanTests/CryptoPrimitivesTest.swift).
 *
 * All calls go through the JS layer of the module (`@common/libs/cryptoPrimitives`), never to the native module.
 * Nothing runs at import: the JSON file is data.
 */
import CryptoPrimitives from '@common/libs/cryptoPrimitives';

import VECTOR_CASES from './vectorCases.json';

/* types ==================================================================== */
export type Expectation = 'valid' | 'invalid' | 'either';

export interface KnownAnswerCase {
    id: string;
    p: Record<string, unknown>;
    x: Expectation;
    r?: unknown;
    e?: string;
    n?: string;
    det?: boolean;
    pub?: string;
}

export interface KnownAnswerGroup {
    /** the file of scripts/crypto-vectors that the cases come from */
    file: string;
    source: string;
    op: string;
    common: Record<string, unknown>;
    cases: KnownAnswerCase[];
}

/** one case, ready for the call */
export interface Vector {
    file: string;
    source: string;
    op: string;
    id: string;
    params: Record<string, unknown>;
    expect: Expectation;
    expected?: unknown;
    expectedCode?: string;
    note?: string;
    pub?: string;
}

export interface VectorOutcome {
    vector: Vector;
    passed: boolean;
    /** why the case failed */
    problem?: string;
    /** the raw result of the call; `undefined`: none */
    result?: unknown;
    /** the raw error of the call; `undefined`: none */
    error?: unknown;
    /** the randomized signature that was checked with verify (a platform without deterministic signatures) */
    verified?: unknown;
}

export interface FunctionCount {
    passed: number;
    total: number;
}

export interface VectorSummary {
    total: number;
    passed: number;
    failed: number;
    /** per function of the module, in the order of the first case of each */
    perFunction: Record<string, FunctionCount>;
    /** the first case that failed, with the raw result or the raw error */
    firstFailure?: VectorOutcome;
}

/* the cases ==================================================================== */
export const GROUPS: KnownAnswerGroup[] = (VECTOR_CASES as { groups: KnownAnswerGroup[] }).groups;

let vectors: Vector[] | undefined;

/** all cases, in the order of the file (made at the first call, not at import) */
export const getVectors = (): Vector[] => {
    if (!vectors) {
        vectors = GROUPS.flatMap((group) =>
            group.cases.map((entry) => ({
                file: group.file,
                source: group.source,
                op: group.op,
                id: entry.id,
                params: { ...group.common, ...entry.p },
                expect: entry.x,
                expected: entry.r,
                expectedCode: entry.e,
                note: entry.n,
                pub: entry.pub,
            })),
        );
    }
    return vectors;
};

/* compare ==================================================================== */
/**
 * A value as one text with the keys in order, for a compare: an object with the same fields in another order is
 * the same value. A field without a value (`undefined`) is not there.
 */
export const canonical = (value: unknown): string => {
    if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
    if (value !== null && typeof value === 'object') {
        const object = value as Record<string, unknown>;
        return `{${Object.keys(object)
            .filter((key) => object[key] !== undefined)
            .sort()
            .map((key) => `${JSON.stringify(key)}:${canonical(object[key])}`)
            .join(',')}}`;
    }
    return JSON.stringify(value) ?? 'undefined';
};

const errorCode = (error: unknown): string =>
    error && typeof (error as any).code === 'string' ? (error as any).code : 'NO_CODE';

const callOf = (op: string): ((params: any) => Promise<unknown>) | undefined => {
    const fn = (CryptoPrimitives as unknown as Record<string, unknown>)[op];
    return typeof fn === 'function' ? (fn as (params: any) => Promise<unknown>) : undefined;
};

/**
 * Runs one case and says if the answer is the expected one.
 * @param deterministic the signature algorithms that give the same signature each time (getCapabilities); a
 *   signature of another algorithm is checked with verify against the public key of the case
 */
export const runVector = async (vector: Vector, deterministic?: string[]): Promise<VectorOutcome> => {
    const call = callOf(vector.op);
    if (!call) {
        return { vector, passed: false, problem: `the module layer has no function ${vector.op}` };
    }

    let result: unknown;
    let error: unknown;
    let failedCall = false;
    try {
        result = await call(vector.params);
    } catch (caught: unknown) {
        failedCall = true;
        error = caught === undefined ? 'undefined' : caught;
    }

    const code = failedCall ? errorCode(error) : undefined;
    const isVerify = vector.op === 'verify';
    const failed = failedCall || (isVerify && result === false);
    const outcome = { vector, result, error };

    if (code === 'NOT_SUPPORTED') {
        return { ...outcome, passed: false, problem: 'NOT_SUPPORTED' };
    }

    // a signature of a randomized algorithm can not be compared: check it with verify
    const algorithm = typeof vector.params.algorithm === 'string' ? vector.params.algorithm : '';
    const randomized = vector.op === 'sign' && Array.isArray(deterministic) && deterministic.indexOf(algorithm) === -1;
    if (randomized && !failed && vector.expect === 'valid' && typeof vector.pub === 'string') {
        // the parameters of the case, with the public key of the case in place of its private key
        const verifyParams: Record<string, unknown> = { ...vector.params, publicKey: vector.pub, signature: result };
        delete verifyParams.privateKey;
        let verified: unknown;
        try {
            verified = await CryptoPrimitives.verify(verifyParams as any);
        } catch (caught: unknown) {
            return { ...outcome, passed: false, problem: 'the signature could not be verified', verified: caught };
        }
        return verified === true
            ? { ...outcome, passed: true, verified }
            : { ...outcome, passed: false, problem: 'the signature does not verify', verified };
    }

    switch (vector.expect) {
        case 'valid':
            if (failed) return { ...outcome, passed: false, problem: `expected a result, got ${code ?? 'false'}` };
            if (vector.expected !== undefined && canonical(vector.expected) !== canonical(result)) {
                return { ...outcome, passed: false, problem: 'wrong result' };
            }
            return { ...outcome, passed: true };
        case 'invalid':
            if (!failed) return { ...outcome, passed: false, problem: 'expected a refusal, got a result' };
            if (code === 'OPERATION_FAILED') {
                return { ...outcome, passed: false, problem: 'refused with OPERATION_FAILED' };
            }
            if (code !== undefined && vector.expectedCode !== undefined && code !== vector.expectedCode) {
                return { ...outcome, passed: false, problem: `expected ${vector.expectedCode}, got ${code}` };
            }
            return { ...outcome, passed: true };
        case 'either':
            if (!failed && !isVerify && vector.expected !== undefined) {
                if (canonical(vector.expected) !== canonical(result)) {
                    return { ...outcome, passed: false, problem: 'wrong result' };
                }
            }
            return { ...outcome, passed: true };
        default:
            return { ...outcome, passed: false, problem: `unknown expectation ${vector.expect}` };
    }
};

/** the counts of a list of outcomes */
export const summarize = (outcomes: VectorOutcome[]): VectorSummary => {
    const perFunction: Record<string, FunctionCount> = {};
    let passed = 0;
    let firstFailure: VectorOutcome | undefined;

    outcomes.forEach((outcome) => {
        const { op } = outcome.vector;
        if (!perFunction[op]) perFunction[op] = { passed: 0, total: 0 };
        perFunction[op].total += 1;
        if (outcome.passed) {
            perFunction[op].passed += 1;
            passed += 1;
        } else if (!firstFailure) {
            firstFailure = outcome;
        }
    });

    return { total: outcomes.length, passed, failed: outcomes.length - passed, perFunction, firstFailure };
};

/** the first failing case as the raw value of the result box: the case, what was expected, what came */
export const failureReport = (outcome: VectorOutcome): Record<string, unknown> => ({
    problem: outcome.problem,
    file: outcome.vector.file,
    source: outcome.vector.source,
    op: outcome.vector.op,
    id: outcome.vector.id,
    params: outcome.vector.params,
    expect: outcome.vector.expect,
    expected: outcome.vector.expected,
    expectedCode: outcome.vector.expectedCode,
    note: outcome.vector.note,
    result: outcome.result,
    error: outcome.error,
    verified: outcome.verified,
});
