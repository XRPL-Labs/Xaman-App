/**
 * Feature test: Biometrics (issue #727). The two calls of the page: the only file that reaches the native
 * biometric module.
 *
 * The JS layer of the app (`src/common/libs/biometric.ts`) keeps only the code of a native error: it rejects
 * with `new Error(code)`. For the issue the raw error is necessary (its message and all its fields). So the
 * page calls the same two functions of the native module that the layer calls, with the same arguments, and
 * gives the raw answer. `appError` makes from a raw error the error that the code of the app gets: it is the
 * function of the layer itself (`Biometric.normalizeError`), so the two can not differ.
 *
 * Only `isSensorAvailable` and `authenticate`: both only use the key of the biometric module (see the note of
 * the page). `refreshAuthenticationKey` (it deletes and makes the key) is never called.
 *
 * The module is looked up at each call, not at import: nothing runs when the app loads this file.
 */
import { NativeModules } from 'react-native';

import { Biometric } from '@common/libs/biometric';

import { NOT_IN_BUILD, PROMPT_REASON } from './texts';

type BiometricFunction = 'isSensorAvailable' | 'authenticate';

const notInBuild = (name: BiometricFunction): Error =>
    Object.assign(new Error(`BiometricModule.${name}: not in this build of the app`), { code: NOT_IN_BUILD });

// the native module when it has this function, else the rejection that says that the build does not have it
const nativeModule = (name: BiometricFunction): any => {
    const module = NativeModules.BiometricModule;
    if (!module || typeof module[name] !== 'function') throw notInBuild(name);
    return module;
};

export const BiometricCalls = {
    /** this build has the biometric module, with both functions of the page */
    inBuild: (): boolean => {
        const module = NativeModules.BiometricModule;
        return !!module && typeof module.isSensorAvailable === 'function' && typeof module.authenticate === 'function';
    },

    /** `BiometricModule.isSensorAvailable()`: the raw result or the raw error */
    isSensorAvailable: async (): Promise<unknown> => {
        return nativeModule('isSensorAvailable').isSensorAvailable();
    },

    /** `BiometricModule.authenticate(PROMPT_REASON)`: shows the prompt of the system; the raw result or error */
    authenticate: async (): Promise<unknown> => {
        return nativeModule('authenticate').authenticate(PROMPT_REASON);
    },

    /** the error that the code of the app gets for this raw error (the layer keeps only its code) */
    appError: (error: unknown): Error | undefined => {
        const code = (error as any)?.code;
        if (code === NOT_IN_BUILD) return undefined;
        return Biometric.normalizeError(code);
    },
};
