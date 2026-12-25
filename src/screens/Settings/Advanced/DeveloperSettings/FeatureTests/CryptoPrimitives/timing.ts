/**
 * Feature test: Crypto primitives. The timing runs of the slow key derivation functions (issue 621: the cost
 * values of Argon2id for a passcode hash, and the time that an unlock may take).
 *
 * Fixed choices and a fixed test password and salt (texts.ts): test data only. Each choice is inside the limits of
 * the module (`getCapabilities().limits`: Argon2id 64 MiB, scrypt 65 MiB of memory). All calls go through the JS
 * layer of the module. Nothing runs at import.
 *
 * The 64 MiB choices are `large`: they do not run with "Run timing", only with their own button after a question.
 * On Android the buffers are Java arrays in the heap of the app (docs/crypto-module.md, "Android heap"): on a phone
 * with a small heap limit such a call can fail, and an app that is short of memory can stop.
 */
import CryptoPrimitives from '@common/libs/cryptoPrimitives';

import { TIMING_LENGTH, TIMING_PASSWORD, TIMING_SALT } from './texts';

/* types ==================================================================== */
export interface Argon2idChoice {
    id: string;
    fn: 'argon2id';
    label: string;
    cost: { memoryKiB: number; iterations: number; parallelism: number };
    /** 64 MiB of memory in one call: runs only after the question (see the top of this file) */
    large?: boolean;
}

export interface ScryptChoice {
    id: string;
    fn: 'scrypt';
    label: string;
    cost: { N: number; r: number; p: number };
    /** 64 MiB of memory in one call: runs only after the question (see the top of this file) */
    large?: boolean;
}

export type TimingChoice = Argon2idChoice | ScryptChoice;

export interface TimingRun {
    id: string;
    fn: TimingChoice['fn'];
    label: string;
    cost: TimingChoice['cost'];
    /** from the call to its answer */
    milliseconds: number;
    /** the raw result of the call; `undefined`: none */
    result?: unknown;
    /** the raw error of the call; `undefined`: none */
    error?: unknown;
}

/* the choices ==================================================================== */
export const TIMING_CHOICES: TimingChoice[] = [
    // the two Argon2id settings of the OWASP password storage list, and the second choice of RFC 9106
    {
        id: 'argon2id-19m-t2-p1',
        fn: 'argon2id',
        label: 'Argon2id 19 MiB, 2 passes, 1 lane',
        cost: { memoryKiB: 19456, iterations: 2, parallelism: 1 },
    },
    {
        id: 'argon2id-46m-t1-p1',
        fn: 'argon2id',
        label: 'Argon2id 46 MiB, 1 pass, 1 lane',
        cost: { memoryKiB: 47104, iterations: 1, parallelism: 1 },
    },
    {
        id: 'argon2id-64m-t3-p4',
        fn: 'argon2id',
        label: 'Argon2id 64 MiB, 3 passes, 4 lanes',
        cost: { memoryKiB: 65536, iterations: 3, parallelism: 4 },
        large: true,
    },
    // scrypt with r = 8, p = 1: 16, 32 and 64 MiB (N = 2^17 is above the memory limit of the module)
    { id: 'scrypt-n14', fn: 'scrypt', label: 'scrypt N=2^14, r=8, p=1', cost: { N: 16384, r: 8, p: 1 } },
    { id: 'scrypt-n15', fn: 'scrypt', label: 'scrypt N=2^15, r=8, p=1', cost: { N: 32768, r: 8, p: 1 } },
    { id: 'scrypt-n16', fn: 'scrypt', label: 'scrypt N=2^16, r=8, p=1', cost: { N: 65536, r: 8, p: 1 }, large: true },
];

/** the choices of "Run timing": all but the 64 MiB ones */
export const STANDARD_CHOICES: TimingChoice[] = TIMING_CHOICES.filter((choice) => !choice.large);
/** the 64 MiB choices: only with their own button, after the question */
export const LARGE_CHOICES: TimingChoice[] = TIMING_CHOICES.filter((choice) => choice.large === true);

/** the parameters of the call of a choice */
export const timingParams = (choice: TimingChoice): Record<string, unknown> => ({
    password: TIMING_PASSWORD,
    salt: TIMING_SALT,
    length: TIMING_LENGTH,
    ...choice.cost,
});

// the clock of the JS side: performance.now when the runtime has it (finer), else Date.now
const now = (): number => {
    const { performance } = globalThis as any;
    return performance && typeof performance.now === 'function' ? performance.now() : Date.now();
};

/** one run of one choice: its time, and its raw result or raw error */
export const runTiming = async (choice: TimingChoice): Promise<TimingRun> => {
    const params = timingParams(choice);
    const base = { id: choice.id, fn: choice.fn, label: choice.label, cost: choice.cost };
    const start = now();
    try {
        const result =
            choice.fn === 'argon2id'
                ? await CryptoPrimitives.argon2id(params as Parameters<typeof CryptoPrimitives.argon2id>[0])
                : await CryptoPrimitives.scrypt(params as Parameters<typeof CryptoPrimitives.scrypt>[0]);
        return { ...base, milliseconds: Math.round(now() - start), result };
    } catch (error: unknown) {
        return {
            ...base,
            milliseconds: Math.round(now() - start),
            error: error === undefined ? 'undefined' : error,
        };
    }
};
