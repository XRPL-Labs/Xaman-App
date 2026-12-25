/* eslint-disable max-classes-per-file */
/**
 * The scheme of the passcode hash (issue 621).
 *
 * The passcode hash has two uses: it is compared at every unlock, and it is the key of the passcode-level account
 * vaults. So the app must make the same value again at every unlock, and for that it must know HOW the stored value
 * was made. That is the scheme marker: a text that is stored next to the hash (settings field `passcodeScheme`).
 *
 * - Scheme 1: no marker (the field is empty). `HMAC-SHA256(SHA-512(passcode), device id)`: the code of
 *   `CoreRepository.hashPasscode`, which this file does not touch. Every passcode of before this change.
 * - Scheme 2: `Argon2id(passcode, random salt, cost)` of the native crypto module (docs/crypto-module.md). The marker
 *   holds the scheme number, the salt and the cost values that made the hash. A check always uses the STORED cost
 *   values, never the constant below: a later change of the constant does not change a stored passcode.
 *
 * Rules:
 * - A marker that this code can not read, or a scheme number it does not know, is never "wrong passcode": the
 *   answer is `PasscodeSchemeNotSupportedError` (the "Update needed" screen at the start of the app). No failed
 *   attempt is counted and nothing is wiped.
 * - A new scheme number, or a new field of the marker, always ships with a new datastore schema version: older
 *   code then stops at the datastore check (`DatastoreNewerThanCodeError`) before it can compare a passcode.
 * - A new passcode (first set-up, "Change passcode") gets scheme 2. When the native function is not there or does
 *   not work, the new passcode gets scheme 1: it must never be a value that the device can not make again.
 */

import { NativeModules } from 'react-native';

import CryptoPrimitives from '@common/libs/cryptoPrimitives';

/* Constants ==================================================================== */
/**
 * THE COST OF A NEW PASSCODE HASH. The one place to change it.
 *
 * Working value: the minimum of the OWASP password storage list for Argon2id (19 MiB, 2 passes, 1 lane).
 * The values are stored with each hash, so a change here is for passcodes that are made after the change only.
 * `length` is the length of the hash in bytes (32 bytes = 64 hex characters, the length of a scheme 1 hash).
 */
export const PASSCODE_ARGON2ID_COST: Readonly<PasscodeCost> = Object.freeze({
    memoryKiB: 19456,
    iterations: 2,
    parallelism: 1,
    length: 32,
});

// the random salt of a new passcode, in bytes
export const PASSCODE_SALT_BYTES = 16;

/**
 * The limits of the native Argon2id function, the same on iOS (CryptoPrimitives.swift) and Android
 * (CryptoPrimitives.java); docs/crypto-module.md, "Limits". A native build refuses values outside them, so a
 * stored marker outside them is a scheme that this build can not use. Change them together with the native code.
 */
export const PASSCODE_ARGON2ID_NATIVE_LIMITS = Object.freeze({
    // memoryKiB: from this value times the lanes
    minMemoryKiBPerLane: 8,
    maxMemoryKiB: 65536,
    maxIterations: 64,
    maxParallelism: 16,
    // iterations x memoryKiB
    maxWork: 1048576,
    minLength: 4,
    maxLength: 1024,
    minSaltBytes: 8,
});

/** Are these values inside the limits of the native Argon2id function? */
export const isInsideArgon2idLimits = (value: PasscodeCost & { salt?: string }): boolean => {
    const limits = PASSCODE_ARGON2ID_NATIVE_LIMITS;
    return (
        value.iterations >= 1 &&
        value.iterations <= limits.maxIterations &&
        value.parallelism >= 1 &&
        value.parallelism <= limits.maxParallelism &&
        value.memoryKiB >= limits.minMemoryKiBPerLane * value.parallelism &&
        value.memoryKiB <= limits.maxMemoryKiB &&
        value.iterations * value.memoryKiB <= limits.maxWork &&
        value.length >= limits.minLength &&
        value.length <= limits.maxLength &&
        (value.salt === undefined || value.salt.length >= limits.minSaltBytes * 2)
    );
};

const NOT_SUPPORTED = 'PASSCODE_SCHEME_NOT_SUPPORTED';
const CHECK_FAILED = 'PASSCODE_CHECK_FAILED';
const CHECK_BUSY = 'PASSCODE_CHECK_BUSY';

/* Types ==================================================================== */
export type PasscodeCost = {
    // memory in KiB
    memoryKiB: number;
    // passes
    iterations: number;
    // lanes
    parallelism: number;
    // length of the hash in bytes
    length: number;
};

export type PasscodeScheme2 = PasscodeCost & {
    scheme: 2;
    // lower case hex
    salt: string;
};

export type ParsedPasscodeScheme = { scheme: 1 } | PasscodeScheme2 | { scheme: 'unknown' };

// a hash with the marker of its scheme; no marker: scheme 1
export type PasscodeHash = { hash: string; scheme?: string };

/* Errors ==================================================================== */
/**
 * The stored passcode has a scheme that this code can not use: an unknown scheme number, a marker that can not be
 * read, or scheme 2 on a native build without Argon2id. Never a wrong passcode, never a failed attempt.
 */
export class PasscodeSchemeNotSupportedError extends Error {
    readonly code = NOT_SUPPORTED;

    constructor(reason: string) {
        super(`The stored passcode has a scheme that this version of the app can not use (${reason})`);
        this.name = 'PasscodeSchemeNotSupportedError';
    }
}

/**
 * The hash of the typed passcode could not be made (the native function failed). Nothing is known about the
 * passcode: never a wrong passcode, never a failed attempt.
 */
export class PasscodeCheckFailedError extends Error {
    readonly code = CHECK_FAILED;

    constructor() {
        super('The passcode hash could not be made');
        this.name = 'PasscodeCheckFailedError';
    }
}

/**
 * A passcode check runs already (AuthenticationService.authenticatePasscode): this second one did not start.
 * Nothing was checked and nothing was counted. A screen drops this error without a message.
 */
export class PasscodeCheckBusyError extends Error {
    readonly code = CHECK_BUSY;

    constructor() {
        super('A passcode check runs already');
        this.name = 'PasscodeCheckBusyError';
    }
}

export const isPasscodeCheckBusyError = (error: unknown): error is PasscodeCheckBusyError => {
    return !!error && typeof error === 'object' && (error as any).code === CHECK_BUSY;
};

// by code, not by class: the answer must not depend on how the class is compiled
export const isPasscodeSchemeNotSupportedError = (error: unknown): error is PasscodeSchemeNotSupportedError => {
    return !!error && typeof error === 'object' && (error as any).code === NOT_SUPPORTED;
};

export const isPasscodeCheckFailedError = (error: unknown): error is PasscodeCheckFailedError => {
    return !!error && typeof error === 'object' && (error as any).code === CHECK_FAILED;
};

/* Marker ==================================================================== */
const MARKER_FIELDS = ['iterations', 'length', 'memoryKiB', 'parallelism', 'salt', 'scheme'];

const isCount = (value: unknown): value is number => {
    return typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
};

/**
 * The marker of a scheme 2 hash: JSON with a fixed set of fields.
 */
export const serializePasscodeScheme = (value: PasscodeScheme2): string => {
    return JSON.stringify({
        scheme: 2,
        salt: value.salt,
        memoryKiB: value.memoryKiB,
        iterations: value.iterations,
        parallelism: value.parallelism,
        length: value.length,
    });
};

/**
 * Read a stored marker. No marker (undefined, null, empty text) is scheme 1. Every marker that is not exactly a
 * scheme 2 marker of this version is `unknown`: never scheme 1, so a passcode of a later scheme is never compared
 * with a scheme 1 hash.
 */
export const parsePasscodeScheme = (marker: unknown): ParsedPasscodeScheme => {
    if (marker === undefined || marker === null || marker === '') {
        return { scheme: 1 };
    }
    if (typeof marker !== 'string') {
        return { scheme: 'unknown' };
    }

    let value: any;
    try {
        value = JSON.parse(marker);
    } catch {
        return { scheme: 'unknown' };
    }

    if (!value || typeof value !== 'object' || Array.isArray(value) || value.scheme !== 2) {
        return { scheme: 'unknown' };
    }
    // a field that this version does not know changes how the hash is made: not this scheme
    if (Object.keys(value).sort().join() !== MARKER_FIELDS.join()) {
        return { scheme: 'unknown' };
    }
    // salt: 8 bytes or more (the minimum of Argon2id), lower case hex
    if (typeof value.salt !== 'string' || !/^([0-9a-f]{2}){8,}$/.test(value.salt)) {
        return { scheme: 'unknown' };
    }
    if (
        !isCount(value.memoryKiB) ||
        !isCount(value.iterations) ||
        !isCount(value.parallelism) ||
        !isCount(value.length)
    ) {
        return { scheme: 'unknown' };
    }

    return {
        scheme: 2,
        salt: value.salt,
        memoryKiB: value.memoryKiB,
        iterations: value.iterations,
        parallelism: value.parallelism,
        length: value.length,
    };
};

/* Native ==================================================================== */
/**
 * Is the Argon2id function in this native build? (In store builds since the crypto module of issue 589.)
 */
export const isPasscodeArgon2idAvailable = (): boolean => {
    const CryptoModule = NativeModules.CryptoModule as unknown as Record<string, any> | undefined;
    return !!CryptoModule && typeof CryptoModule.argon2id === 'function';
};

/**
 * Why this code can not use the stored passcode scheme, or `undefined` when it can.
 */
export const passcodeSchemeProblem = (marker: unknown): string | undefined => {
    const parsed = parsePasscodeScheme(marker);
    if (parsed.scheme === 1) {
        return undefined;
    }
    if (parsed.scheme !== 2) {
        return 'unknown scheme';
    }
    if (!isPasscodeArgon2idAvailable()) {
        return 'scheme 2 without the native function';
    }
    // the native function refuses these values at every passcode entry: stop at the start, not there
    if (!isInsideArgon2idLimits(parsed)) {
        return 'scheme 2 values outside the limits of the native function';
    }
    return undefined;
};

/* Scheme 2 ==================================================================== */
// Why a new passcode did not get scheme 2. A fixed word, never a value: it goes to the log.
export type PasscodeScheme2Reason = 'no passcode' | 'no function' | 'no salt' | 'no values' | 'no hash' | 'unknown';

const SCHEME_2_REASONS: PasscodeScheme2Reason[] = ['no passcode', 'no function', 'no salt', 'no values', 'no hash'];

const noScheme2 = (reason: PasscodeScheme2Reason): Error => {
    return Object.assign(new Error(`No scheme 2 passcode hash: ${reason}`), { reason });
};

/** The reason code of an error of createPasscodeScheme2. */
export const passcodeScheme2Reason = (error: unknown): PasscodeScheme2Reason => {
    const reason = (error as any)?.reason;
    return SCHEME_2_REASONS.includes(reason) ? reason : 'unknown';
};

const toHex = (text: string): string => {
    return Buffer.from(text, 'utf8').toString('hex');
};

/**
 * The scheme 2 hash of a passcode with the given (stored) salt and cost: lower case hex.
 *
 * Throws PasscodeSchemeNotSupportedError when this native build can not do it (no function, or it refuses the
 * values), PasscodeCheckFailedError for every other failure. Never returns an empty or a short value.
 */
export const hashPasscodeScheme2 = async (passcode: string, params: PasscodeScheme2): Promise<string> => {
    if (typeof passcode !== 'string' || passcode.length === 0) {
        throw new PasscodeCheckFailedError();
    }
    if (!isPasscodeArgon2idAvailable()) {
        throw new PasscodeSchemeNotSupportedError('scheme 2 without the native function');
    }

    let result: unknown;
    try {
        result = await CryptoPrimitives.argon2id({
            password: toHex(passcode),
            salt: params.salt,
            iterations: params.iterations,
            memoryKiB: params.memoryKiB,
            parallelism: params.parallelism,
            length: params.length,
        });
    } catch (error: any) {
        // the native build does not have the function, or it does not take these values (a limit of the build)
        if (error?.code === 'NOT_SUPPORTED' || error?.code === 'INVALID_INPUT') {
            throw new PasscodeSchemeNotSupportedError('the native function refuses the stored values');
        }
        throw new PasscodeCheckFailedError();
    }

    if (typeof result !== 'string' || result.length !== params.length * 2 || !/^[0-9a-fA-F]+$/.test(result)) {
        throw new PasscodeCheckFailedError();
    }
    return result.toLowerCase();
};

/**
 * A scheme 2 hash for a NEW passcode: a new random salt and the cost of PASSCODE_ARGON2ID_COST.
 *
 * The hash is made two times, each time from the marker as it will be read back from the datastore, and the two
 * values must be the same: the value that is stored is one that this device makes again from the stored marker.
 * Throws when anything is not as expected, with a reason code (`passcodeScheme2Reason`); the caller then uses
 * scheme 1.
 */
export const createPasscodeScheme2 = async (passcode: string): Promise<Required<PasscodeHash>> => {
    if (typeof passcode !== 'string' || passcode.length === 0) {
        throw noScheme2('no passcode');
    }
    if (!isPasscodeArgon2idAvailable()) {
        throw noScheme2('no function');
    }

    let salt: unknown;
    try {
        salt = await CryptoPrimitives.randomBytes({ length: PASSCODE_SALT_BYTES });
    } catch {
        throw noScheme2('no salt');
    }
    if (typeof salt !== 'string' || !new RegExp(`^[0-9a-fA-F]{${PASSCODE_SALT_BYTES * 2}}$`).test(salt)) {
        throw noScheme2('no salt');
    }

    const scheme = serializePasscodeScheme({ scheme: 2, salt: salt.toLowerCase(), ...PASSCODE_ARGON2ID_COST });
    const stored = parsePasscodeScheme(scheme);
    // the marker reads back, and its values are ones that the native function takes
    if (stored.scheme !== 2 || !isInsideArgon2idLimits(stored)) {
        throw noScheme2('no values');
    }

    let hash: string;
    let again: string;
    try {
        hash = await hashPasscodeScheme2(passcode, stored);
        again = await hashPasscodeScheme2(passcode, stored);
    } catch {
        throw noScheme2('no hash');
    }
    if (!hash || hash !== again) {
        throw noScheme2('no hash');
    }

    return { hash, scheme };
};
