/**
 * Vault store: a secure key-value store and hardware-bound keys of the native vault module (docs/vault-store.md).
 *
 * A thin, typed layer over NativeModules.VaultManagerModule. The store has its own namespace: it cannot read,
 * list, change or delete a vault entry, the storage encryption key or the device identifier.
 * Every item and key is bound to this device: none is part of a back-up, and none is there after a restore to
 * another device. The wipe of the app (clearStorage / wipeLocalDatastore) removes all of them.
 *
 * Nothing in the app imports this file yet, but the test page of the developer panel (issue 745): it works on
 * test data of its own with fixed names only: one test entry of the store and two test hardware-bound keys
 * (FeatureTests/VaultStore/constants.ts).
 *
 * A failed call rejects with a VaultStoreError: `code` is a stable value, `native` holds the facts of the
 * native error. The mapping from native facts to `code` values is `toVaultStoreErrorCode` below, in JS.
 */

import { NativeModules } from 'react-native';

/* Types ==================================================================== */
export type VaultStoreErrorCode =
    // a parameter is missing or has the wrong type, form, length or value
    | 'INVALID_INPUT'
    // no hardware-bound key with this id
    | 'NOT_FOUND'
    // a hardware-bound key with this id exists
    | 'ALREADY_EXISTS'
    // the function does not exist on this device / OS version / app version
    | 'NOT_SUPPORTED'
    // the user closed the system authentication
    | 'AUTH_CANCELLED'
    // the system authentication failed (wrong biometrics too often, the device is locked, the app is not in front)
    | 'AUTH_FAILED'
    // the device has no passcode / screen lock: nothing with requireAuthentication is possible
    | 'AUTH_NOT_AVAILABLE'
    // any other failure of the native code
    | 'OPERATION_FAILED';

export const VAULT_STORE_ERROR_CODES: VaultStoreErrorCode[] = [
    'INVALID_INPUT',
    'NOT_FOUND',
    'ALREADY_EXISTS',
    'NOT_SUPPORTED',
    'AUTH_CANCELLED',
    'AUTH_FAILED',
    'AUTH_NOT_AVAILABLE',
    'OPERATION_FAILED',
];

/**
 * The facts of the native error, as the native code reports them. Never holds a stored value.
 * iOS: domain, nativeCode, osStatus, message. Android: exceptionClass, authenticationError, message.
 */
export type VaultStoreNativeError = {
    platform?: 'ios' | 'android';
    operation?: string;
    // the value that the native code gave before the JS mapping
    code?: string;
    // iOS: NSError domain and code of the underlying error (for example com.apple.LocalAuthentication, -2)
    domain?: string;
    nativeCode?: number;
    // iOS: the OSStatus of the keychain call (for example -128, errSecUserCanceled)
    osStatus?: number;
    // Android: class name of the exception (for example android.security.KeyStoreException)
    exceptionClass?: string;
    // Android: the error value of the system prompt (androidx.biometric BiometricPrompt.ERROR_*)
    authenticationError?: number;
    // the text of the native error, with long hex / base64 runs removed
    message?: string;
};

export class VaultStoreError extends Error {
    code: VaultStoreErrorCode;
    operation: string;
    native: VaultStoreNativeError;

    constructor(code: VaultStoreErrorCode, operation: string, message: string, native: VaultStoreNativeError = {}) {
        super(message);
        this.name = 'VaultStoreError';
        this.code = code;
        this.operation = operation;
        this.native = native;
    }
}

export type HardwareKeyPurpose = 'sign' | 'keyAgreement';

export type VaultStoreInfo = {
    version: number;
    platform: 'ios' | 'android';
    osVersion: string;
    // Android only
    osApiLevel?: number;
    maxKeyLength: number;
    maxValueBytes: number;
    maxKeyIdLength: number;
    // the device has a passcode / screen lock: requireAuthentication is possible
    authentication: boolean;
    // Android only: a key that needs authentication works for this time after a device authentication
    authenticationValiditySeconds?: number;
    // true: a wipe of the app could not remove all of the store; the store tries again at each call
    clearPending?: boolean;
    hardwareKeys: {
        // false on a device without a Secure Enclave (and on an iOS simulator, where the keys are software keys)
        available: boolean;
        hardware: 'secureEnclave' | 'strongBox' | 'trustedEnvironment' | 'software';
        algorithms: 'p256'[];
        purposes: HardwareKeyPurpose[];
    };
};

export type HardwareKeyInfo = {
    keyId: string;
    algorithm: 'p256';
    purpose: HardwareKeyPurpose;
    requireAuthentication: boolean;
    // where the private key is: Android before 12 can only say 'secureHardware' or 'software'
    hardware: 'secureEnclave' | 'strongBox' | 'trustedEnvironment' | 'secureHardware' | 'software' | 'unknown';
    // 65 bytes, hex: 04 | X | Y
    publicKey: string;
};

export type SetItemOptions = {
    // every read of the item needs a device authentication (biometrics or the device passcode)
    requireAuthentication?: boolean;
};

export type AuthenticationOptions = {
    // the text that the system shows when it asks for authentication (pass a translated text)
    prompt?: string;
};

export type CreateHardwareKeyOptions = {
    purpose: HardwareKeyPurpose;
    // every use of the private key needs a device authentication
    requireAuthentication?: boolean;
    // Android: false keeps the key out of StrongBox (default: StrongBox when the device has it)
    strongBox?: boolean;
};

export type HardwareSignOptions = AuthenticationOptions & {
    encoding?: 'hex' | 'base64';
    // 'sha256' (default) signs SHA-256 of the data, 'none' takes the data as a 32-byte digest
    hash?: 'sha256' | 'none';
    // 'raw' (default) = r | s, 64 bytes; 'der' = the ASN.1 form
    format?: 'raw' | 'der';
};

export type HardwareKeyAgreementOptions = AuthenticationOptions & {
    encoding?: 'hex' | 'base64';
};

/* Errors ==================================================================== */
/**
 * The stable value for a native error. The native code gives one of VAULT_STORE_ERROR_CODES; every other value
 * becomes OPERATION_FAILED. This function is the place to change the mapping.
 */
export const toVaultStoreErrorCode = (native: VaultStoreNativeError): VaultStoreErrorCode => {
    const code = native.code as VaultStoreErrorCode;
    return VAULT_STORE_ERROR_CODES.includes(code) ? code : 'OPERATION_FAILED';
};

const nativeFacts = (operation: string, error: any): VaultStoreNativeError => {
    const info = error && typeof error.userInfo === 'object' && error.userInfo ? error.userInfo : {};
    const facts: VaultStoreNativeError = { operation };
    if (info.platform === 'ios' || info.platform === 'android') facts.platform = info.platform;
    if (typeof error?.code === 'string') facts.code = error.code;
    if (typeof info.nativeDomain === 'string') facts.domain = info.nativeDomain;
    if (typeof info.nativeCode === 'number') facts.nativeCode = info.nativeCode;
    if (typeof info.osStatus === 'number') facts.osStatus = info.osStatus;
    if (typeof info.exceptionClass === 'string') facts.exceptionClass = info.exceptionClass;
    if (typeof info.authenticationError === 'number') facts.authenticationError = info.authenticationError;
    const message = typeof info.nativeMessage === 'string' ? info.nativeMessage : info.exceptionMessage;
    if (typeof message === 'string') facts.message = message;
    return facts;
};

/* Native call ==================================================================== */
const call = async <T>(operation: string, ...args: any[]): Promise<T> => {
    // looked up at the time of the call, not at import; the typed interface of the module (typings/react-native)
    // has the vault functions, the store is reached by name
    const VaultManagerModule = NativeModules.VaultManagerModule as unknown as Record<string, any> | undefined;
    if (!VaultManagerModule || typeof VaultManagerModule[operation] !== 'function') {
        throw new VaultStoreError('NOT_SUPPORTED', operation, `${operation}: not in this version of the app`, {
            operation,
        });
    }
    try {
        return await VaultManagerModule[operation](...args);
    } catch (error: any) {
        const native = nativeFacts(operation, error);
        const message = typeof error?.message === 'string' ? error.message : `${operation}: failed`;
        throw new VaultStoreError(toVaultStoreErrorCode(native), operation, message, native);
    }
};

const requireString = (operation: string, name: string, value: any) => {
    if (typeof value !== 'string') {
        throw new VaultStoreError('INVALID_INPUT', operation, `${name}: a string is required`, { operation });
    }
};

const optionsObject = (operation: string, options: any): object => {
    if (options === undefined || options === null) return {};
    if (typeof options !== 'object' || Array.isArray(options)) {
        throw new VaultStoreError('INVALID_INPUT', operation, 'options: an object is required', { operation });
    }
    return options;
};

/* Lib ==================================================================== */
const VaultStore = {
    /** The limits of the store and what this device can do. */
    getInfo: (): Promise<VaultStoreInfo> => call('storeGetInfo'),

    /**
     * Stores a value. Replaces the item with this key, whatever its options were.
     * key: 1 to 128 characters of A-Z a-z 0-9 . _ - ; value: a string of at most 8192 bytes in UTF-8
     * (binary data: hex or base64).
     */
    setItem: async (key: string, value: string, options?: SetItemOptions): Promise<void> => {
        requireString('storeSetItem', 'key', key);
        requireString('storeSetItem', 'value', value);
        await call('storeSetItem', key, value, optionsObject('storeSetItem', options));
    },

    /**
     * The value, or null when there is no item with this key. An item with requireAuthentication makes the
     * system ask for biometrics or the device passcode.
     */
    getItem: async (key: string, options?: AuthenticationOptions): Promise<string | null> => {
        requireString('storeGetItem', 'key', key);
        const settings = optionsObject('storeGetItem', options);
        const value = await call<string | null | undefined>('storeGetItem', key, settings);
        return typeof value === 'string' ? value : null;
    },

    /** Removes the item. true when there was one. */
    removeItem: async (key: string): Promise<boolean> => {
        requireString('storeRemoveItem', 'key', key);
        return call('storeRemoveItem', key);
    },

    /** true when there is an item with this key. Never asks for authentication. */
    hasItem: async (key: string): Promise<boolean> => {
        requireString('storeHasItem', 'key', key);
        return call('storeHasItem', key);
    },

    /** The keys of all items, sorted. Never asks for authentication. */
    listKeys: (): Promise<string[]> => call('storeListKeys'),
};

const HardwareKeys = {
    /**
     * Makes a P-256 key in the Secure Enclave (iOS) or the Android Keystore (StrongBox when the device has it).
     * The private key never leaves the hardware. keyId: 1 to 64 characters of A-Z a-z 0-9 . _ -
     * Rejects with ALREADY_EXISTS when a key with this id exists.
     */
    create: async (keyId: string, options: CreateHardwareKeyOptions): Promise<HardwareKeyInfo> => {
        requireString('hardwareKeyCreate', 'keyId', keyId);
        return call('hardwareKeyCreate', keyId, optionsObject('hardwareKeyCreate', options));
    },

    /** The facts of a key (the public key included), or null when there is no key with this id. */
    getInfo: async (keyId: string): Promise<HardwareKeyInfo | null> => {
        requireString('hardwareKeyGetInfo', 'keyId', keyId);
        const info = await call<HardwareKeyInfo | null | undefined>('hardwareKeyGetInfo', keyId);
        return info || null;
    },

    /** The public key (65 bytes, hex), or null when there is no key with this id. */
    getPublicKey: async (keyId: string): Promise<string | null> => {
        const info = await HardwareKeys.getInfo(keyId);
        return info ? info.publicKey : null;
    },

    /** An ECDSA signature with a key of purpose 'sign'. */
    sign: async (keyId: string, data: string, options?: HardwareSignOptions): Promise<string> => {
        requireString('hardwareKeySign', 'keyId', keyId);
        requireString('hardwareKeySign', 'data', data);
        return call('hardwareKeySign', keyId, data, optionsObject('hardwareKeySign', options));
    },

    /**
     * ECDH with a key of purpose 'keyAgreement' and a P-256 public key (65 bytes): the 32-byte x coordinate.
     * Put the result through a key derivation (HKDF) before use as a key.
     */
    keyAgreement: async (keyId: string, publicKey: string, options?: HardwareKeyAgreementOptions): Promise<string> => {
        requireString('hardwareKeyAgreement', 'keyId', keyId);
        requireString('hardwareKeyAgreement', 'publicKey', publicKey);
        return call('hardwareKeyAgreement', keyId, publicKey, optionsObject('hardwareKeyAgreement', options));
    },

    /** Deletes the key. true when there was one. A deleted key cannot be made again. */
    delete: async (keyId: string): Promise<boolean> => {
        requireString('hardwareKeyDelete', 'keyId', keyId);
        return call('hardwareKeyDelete', keyId);
    },

    /** The ids of all hardware-bound keys of the store, sorted. */
    list: (): Promise<string[]> => call('hardwareKeyList'),
};

/* Export ==================================================================== */
export { HardwareKeys };
export default VaultStore;
