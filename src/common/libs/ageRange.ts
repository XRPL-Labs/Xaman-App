/**
 * Age range
 * The age range that the app store has for the user, through the native AgeRangeModule (docs/age-range.md):
 * iOS Declared Age Range framework (iOS 26 and later), Android Play Age Signals API.
 *
 * The answer is an age range, never a date of birth. The user, or the parent or guardian, decides in a sheet of
 * the OS if the range is shared. In some regions the law makes the store share it without a question.
 *
 * Dormant: nothing in the app imports this file, but the test page of the developer panel (issue 745), which
 * asks only after a tap of the user. Nothing here runs at start-up, the native module is looked up at
 * the first call and not at import. The answer is not stored and not sent anywhere; the caller gets it and that
 * is all.
 */
import { AppState, NativeModules } from 'react-native';

/* Const ==================================================================== */
// The app is for adults, so the one question is "18 or older".
export const AGE_RANGE_DEFAULT_GATES: readonly number[] = [18];

// iOS takes one to three ages. A range must be two years or more.
export const AGE_RANGE_MAX_GATES = 3;
export const AGE_RANGE_MIN_GATE = 2;
export const AGE_RANGE_MAX_GATE = 18;
export const AGE_RANGE_MIN_GATE_DISTANCE = 2;

/* Types ==================================================================== */
export enum AgeRangeStatus {
    // the store gave a range
    SHARED = 'shared',
    // the store gave no range: the user, or the parent or guardian, did not share it. Android: also when Google
    // Play gave no range without a question to the user (seen on a phone, issue 731): not always "the user said no"
    DECLINED = 'declined',
    // there is no answer and a second try will not change that soon: see the reason
    NOT_AVAILABLE = 'notAvailable',
    // the request failed: see the code
    ERROR = 'error',
}

export enum AgeRangeSource {
    // the user gave the age to the store
    SELF = 'self',
    // a parent or guardian gave or manages the age
    GUARDIAN = 'guardian',
    // the store checked the age (payment card, identity document or another method of the store)
    CONFIRMED = 'confirmed',
    // the store did not say
    UNKNOWN = 'unknown',
}

export enum AgeRangeNotAvailableReasons {
    // this OS version, this device or this app binary has no age range API
    NOT_SUPPORTED = 'NOT_SUPPORTED',
    // Android: no Google Play Store or no Google Play services on the device
    NO_STORE = 'NO_STORE',
    // Android: the Play Store or Play services is too old; the user can update it
    STORE_OUTDATED = 'STORE_OUTDATED',
    // Android: the app did not come from Google Play (a sideloaded build)
    NOT_FROM_STORE = 'NOT_FROM_STORE',
    // the account on the device cannot share an age range
    ACCOUNT = 'ACCOUNT',
    // Android: the law of the region makes a checked age necessary and the user has not done the check in the
    // Play Store yet
    VERIFICATION_REQUIRED = 'VERIFICATION_REQUIRED',
    // the OS or the store said "not available" and gave no cause (iOS: also an app without the entitlement)
    SERVICE = 'SERVICE',
}

export enum AgeRangeErrors {
    // the JS or native bridge rejected the options before asking the store
    INVALID_OPTIONS = 'INVALID_OPTIONS',
    // a request is open already
    IN_PROGRESS = 'IN_PROGRESS',
    // no screen of the app is in front to show the sheet on
    NO_SCREEN = 'NO_SCREEN',
    // no network, or the store did not answer
    NETWORK = 'NETWORK',
    // all other failures
    FAILED = 'FAILED',
}

export interface AgeRangeOptions {
    /**
     * iOS only: one to three ages that divide the ranges, lowest first, two years or more apart, each from 2 to 18.
     * Default: [18]. Where the law of the region sets the ranges, the store can give other ranges than asked.
     * Android does not take ages from the app: the ranges are 0-12, 13-15, 16-17 and 18+, or those set in the
     * Play Console.
     */
    ageGates?: readonly number[];
}

export interface AgeRangeShared {
    status: AgeRangeStatus.SHARED;
    // the lowest age of the range; undefined: the store gave no lower limit (under the lowest asked age)
    lowerBound?: number;
    // the highest age of the range; undefined: no upper limit (the highest range, for example 18 and older)
    upperBound?: number;
    // who gave the age
    source: AgeRangeSource;
    // the value of the platform for the source, for a log line or a later rule (for example "TIER_D")
    sourceDetail?: string;
}

export interface AgeRangeDeclined {
    status: AgeRangeStatus.DECLINED;
}

export interface AgeRangeNotAvailable {
    status: AgeRangeStatus.NOT_AVAILABLE;
    reason: AgeRangeNotAvailableReasons;
}

export interface AgeRangeFailed {
    status: AgeRangeStatus.ERROR;
    code: AgeRangeErrors;
    // text of the OS or the store, for a log line; not for the user
    message?: string;
}

export type AgeRangeResult = AgeRangeShared | AgeRangeDeclined | AgeRangeNotAvailable | AgeRangeFailed;

/* Helpers ==================================================================== */
const notAvailable = (reason: AgeRangeNotAvailableReasons): AgeRangeNotAvailable => ({
    status: AgeRangeStatus.NOT_AVAILABLE,
    reason,
});

const failed = (code: AgeRangeErrors, message?: string): AgeRangeFailed => {
    const result: AgeRangeFailed = { status: AgeRangeStatus.ERROR, code };
    if (typeof message === 'string' && message.length > 0) {
        result.message = message;
    }
    return result;
};

// A limit of a range: null or undefined is "no limit given", a whole age from 0 to 150 is a limit.
// All other values are not valid: a range with such a value must not become a wider range.
const INVALID_AGE = Symbol('invalid age');
const ageLimit = (value: unknown): number | undefined | typeof INVALID_AGE => {
    if (value === null || value === undefined) {
        return undefined;
    }
    if (typeof value !== 'number' || !Number.isInteger(value) || value < 0 || value > 150) {
        return INVALID_AGE;
    }
    return value;
};

const enumValue = <T extends string>(values: Record<string, T>, value: unknown): T | undefined => {
    return Object.values(values).find((known) => known === value);
};

/**
 * The ages for the request: a copy of the default when the caller gave none.
 * Throws a text (for the error result) when the ages are not valid.
 */
export const ageGatesFromOptions = (options?: AgeRangeOptions): number[] => {
    if (options !== undefined && (options === null || typeof options !== 'object' || Array.isArray(options))) {
        throw new Error('The options are not an object');
    }
    const gates = options?.ageGates;
    if (gates === undefined) {
        return [...AGE_RANGE_DEFAULT_GATES];
    }
    if (!Array.isArray(gates) || gates.length < 1 || gates.length > AGE_RANGE_MAX_GATES) {
        throw new Error(`ageGates must have 1 to ${AGE_RANGE_MAX_GATES} ages`);
    }
    gates.forEach((gate, index) => {
        if (!Number.isInteger(gate) || gate < AGE_RANGE_MIN_GATE || gate > AGE_RANGE_MAX_GATE) {
            throw new Error(`ageGates: each age must be a whole number from ${AGE_RANGE_MIN_GATE} to ${AGE_RANGE_MAX_GATE}`);
        }
        if (index > 0 && gate - gates[index - 1] < AGE_RANGE_MIN_GATE_DISTANCE) {
            throw new Error(`ageGates: lowest first, ${AGE_RANGE_MIN_GATE_DISTANCE} years or more apart`);
        }
    });
    return [...gates];
};

/**
 * What the native module resolved, as a result. A value the wrapper does not know becomes an error result:
 * a new native value must never look like a shared range.
 */
export const resultFromNative = (native: any): AgeRangeResult => {
    if (native === null || typeof native !== 'object') {
        return failed(AgeRangeErrors.FAILED, 'The native module gave no result');
    }

    switch (native.status) {
        case AgeRangeStatus.SHARED: {
            const lowerBound = ageLimit(native.lowerBound);
            const upperBound = ageLimit(native.upperBound);
            if (lowerBound === INVALID_AGE || upperBound === INVALID_AGE) {
                return failed(AgeRangeErrors.FAILED, 'The store gave a range with a limit that is not an age');
            }
            // A range without limits says nothing: the stores give this for "not shared".
            if (lowerBound === undefined && upperBound === undefined) {
                return failed(AgeRangeErrors.FAILED, 'The store gave a range without limits');
            }
            if (lowerBound !== undefined && upperBound !== undefined && lowerBound > upperBound) {
                return failed(AgeRangeErrors.FAILED, 'The store gave a range with the limits in the wrong order');
            }
            const result: AgeRangeShared = {
                status: AgeRangeStatus.SHARED,
                source: enumValue(AgeRangeSource, native.source) ?? AgeRangeSource.UNKNOWN,
            };
            if (lowerBound !== undefined) {
                result.lowerBound = lowerBound;
            }
            if (upperBound !== undefined) {
                result.upperBound = upperBound;
            }
            if (typeof native.sourceDetail === 'string' && native.sourceDetail.length > 0) {
                result.sourceDetail = native.sourceDetail;
            }
            return result;
        }
        case AgeRangeStatus.DECLINED:
            return { status: AgeRangeStatus.DECLINED };
        case AgeRangeStatus.NOT_AVAILABLE:
            return notAvailable(
                enumValue(AgeRangeNotAvailableReasons, native.reason) ?? AgeRangeNotAvailableReasons.SERVICE,
            );
        default:
            return failed(AgeRangeErrors.FAILED, 'The native module gave a status that is not known');
    }
};

/**
 * Is the user of this age or older? true / false when the range says so, undefined when it does not
 * (not shared, not available, an error, or a range that has the age inside it).
 */
export const isAtLeast = (result: AgeRangeResult, age: number): boolean | undefined => {
    if (result?.status !== AgeRangeStatus.SHARED || !Number.isInteger(age)) {
        return undefined;
    }
    if (result.lowerBound !== undefined && result.lowerBound >= age) {
        return true;
    }
    if (result.upperBound !== undefined && result.upperBound < age) {
        return false;
    }
    return undefined;
};

/* Native ==================================================================== */
// Looked up at each call: React Native makes a native module at the first look-up, so a look-up at import would
// make it at start-up. An older app binary (a newer JS bundle over the air) has no AgeRangeModule.
const getNativeModule = (): any => {
    return NativeModules.AgeRangeModule;
};

/* Lib ==================================================================== */
export const AgeRange = {
    /**
     * The device can be asked: iOS 26 and later; Android with Google Play services. No question to the user,
     * no network. true does not say that the request will give a range.
     * Never rejects.
     */
    isAvailable: async (): Promise<boolean> => {
        try {
            const nativeModule = getNativeModule();
            if (typeof nativeModule?.isAvailable !== 'function') {
                return false;
            }
            return (await nativeModule.isAvailable()) === true;
        } catch {
            return false;
        }
    },

    /**
     * Ask the store for the age range of the user. The OS can show its sheet ("share your age range with this
     * app?"); the app shows nothing itself. Call it from a screen that is in front: when the app is not in front
     * (the app state is not "active"), the answer is error NO_SCREEN and the store is not asked. iOS checks the
     * same in its native part; Android only checks that the app has a screen, so this check makes NO_SCREEN the
     * same on both platforms (issue 731).
     * Never rejects: a failure is a result with status "error".
     */
    requestAgeRange: async (options?: AgeRangeOptions): Promise<AgeRangeResult> => {
        let ageGates: number[];
        try {
            ageGates = ageGatesFromOptions(options);
        } catch (error: any) {
            return failed(AgeRangeErrors.INVALID_OPTIONS, error?.message);
        }

        try {
            const nativeModule = getNativeModule();
            if (typeof nativeModule?.requestAgeRange !== 'function') {
                return notAvailable(AgeRangeNotAvailableReasons.NOT_SUPPORTED);
            }
            if (AppState.currentState !== 'active') {
                return failed(AgeRangeErrors.NO_SCREEN, 'No screen of the app is in front');
            }
            return resultFromNative(await nativeModule.requestAgeRange({ ageGates }));
        } catch (error: any) {
            return failed(
                enumValue(AgeRangeErrors, error?.code) ?? AgeRangeErrors.FAILED,
                typeof error?.message === 'string' ? error.message : undefined,
            );
        }
    },
};
