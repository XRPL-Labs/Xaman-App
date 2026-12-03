/**
 * Crypto primitives of the native crypto module (docs/crypto-module.md).
 *
 * A thin, typed layer over NativeModules.CryptoModule: AES-256-GCM / CBC, SHA-2, HMAC, PBKDF2, HKDF, scrypt,
 * Argon2id, X25519, Ed25519, P-256, secp256k1 and, where the OS has them, ML-KEM and ML-DSA.
 * The same calls give the same results on iOS and Android; `getCapabilities()` tells what a device can do.
 *
 * Nothing in the app imports this file yet. Transaction signing stays in JS.
 *
 * Binary values go in and come out as strings: lower case hex by default, base64 with `encoding: 'base64'`.
 * A failed call rejects with a CryptoPrimitiveError: `code` is a stable value, `native` holds the facts of the
 * native error. The mapping from native facts to `code` values is `toCryptoErrorCode` below, in JS.
 */

import { NativeModules } from 'react-native';

/* Types ==================================================================== */
export type CryptoEncoding = 'hex' | 'base64';
export type CryptoHash = 'sha256' | 'sha512';
export type CryptoCurve = 'x25519' | 'ed25519' | 'p256' | 'secp256k1';
export type CryptoKem = 'mlkem768' | 'mlkem1024';
export type CryptoPostQuantumSignature = 'mldsa65' | 'mldsa87';
export type CryptoKeyAlgorithm = CryptoCurve | CryptoKem | CryptoPostQuantumSignature;
export type CryptoSignatureAlgorithm = 'ed25519' | 'p256' | 'secp256k1' | CryptoPostQuantumSignature;
export type CryptoKeyAgreementAlgorithm = 'x25519' | 'p256' | 'secp256k1';

export type CryptoErrorCode =
    // a parameter is missing or has the wrong type, encoding, length or value
    | 'INVALID_INPUT'
    // a key of the correct length that is not a valid key (scalar out of range, point not on the curve)
    | 'INVALID_KEY'
    // the operation or algorithm does not exist on this device / OS version
    | 'NOT_SUPPORTED'
    // AES: the tag does not match (GCM) or the padding is not correct (CBC)
    | 'DECRYPT_FAILED'
    // any other failure of the native code
    | 'OPERATION_FAILED';

export const CRYPTO_ERROR_CODES: CryptoErrorCode[] = [
    'INVALID_INPUT',
    'INVALID_KEY',
    'NOT_SUPPORTED',
    'DECRYPT_FAILED',
    'OPERATION_FAILED',
];

/**
 * The facts of the native error, as the native code reports them. Never holds a parameter value.
 * iOS: domain, code, osStatus, message. Android: exceptionClass, message.
 */
export type CryptoNativeError = {
    platform?: 'ios' | 'android';
    operation?: string;
    // the value that the native code gave before the JS mapping
    code?: string;
    // iOS: NSError domain and code of the underlying error (for example CryptoKit.CryptoKitError, 3)
    domain?: string;
    nativeCode?: number;
    // iOS: OSStatus / CommonCrypto status / corecrypto error, when there is one
    osStatus?: number;
    // Android: class name of the exception (for example javax.crypto.AEADBadTagException)
    exceptionClass?: string;
    // the text of the native error, with long hex / base64 runs removed
    message?: string;
};

export class CryptoPrimitiveError extends Error {
    code: CryptoErrorCode;
    operation: string;
    native: CryptoNativeError;

    constructor(code: CryptoErrorCode, operation: string, message: string, native: CryptoNativeError = {}) {
        super(message);
        this.name = 'CryptoPrimitiveError';
        this.code = code;
        this.operation = operation;
        this.native = native;
    }
}

export type CryptoCapabilities = {
    version: number;
    platform: 'ios' | 'android';
    osVersion: string;
    // Android only
    osApiLevel?: number;
    encodings: CryptoEncoding[];
    digest: CryptoHash[];
    hmac: CryptoHash[];
    aes: ('gcm' | 'cbc')[];
    pbkdf2: CryptoHash[];
    hkdf: CryptoHash[];
    scrypt: boolean;
    argon2id: boolean;
    keyPair: CryptoKeyAlgorithm[];
    signature: CryptoSignatureAlgorithm[];
    keyAgreement: CryptoKeyAgreementAlgorithm[];
    kem: CryptoKem[];
    // the algorithms that give the same signature for the same key and data
    deterministicSignature: CryptoSignatureAlgorithm[];
    limits: {
        maxDataBytes: number;
        gcmIvMinBytes: number;
        gcmIvMaxBytes: number;
        kdfMaxOutputBytes: number;
        // output blocks x length of the salt (pbkdf2, scrypt: 4 x r x p blocks) or of the info (hkdf)
        kdfMaxHashedBytes: number;
        pbkdf2MaxIterations: number;
        // iterations x output blocks (a block = one hash length of output)
        pbkdf2MaxWork: number;
        // 128 x r x N + 128 x r x p + 256 x r
        scryptMaxMemoryBytes: number;
        scryptMaxR: number;
        scryptMaxP: number;
        // N x r x p
        scryptMaxWork: number;
        argon2MaxMemoryKiB: number;
        argon2MaxIterations: number;
        argon2MaxParallelism: number;
        // iterations x memoryKiB
        argon2MaxWork: number;
    };
};

type WithEncoding = { encoding?: CryptoEncoding };

export type AesGcmEncryptParams = WithEncoding & { mode: 'gcm'; key: string; iv: string; data: string; aad?: string };
export type AesCbcEncryptParams = WithEncoding & { mode: 'cbc'; key: string; iv: string; data: string };
export type AesGcmDecryptParams = WithEncoding & {
    mode: 'gcm';
    key: string;
    iv: string;
    data: string;
    tag: string;
    aad?: string;
};
export type AesCbcDecryptParams = WithEncoding & { mode: 'cbc'; key: string; iv: string; data: string };
export type AesEncryptResult = { ciphertext: string; tag?: string };

export type KeyPair = { privateKey: string; publicKey: string };

export type SignParams = WithEncoding & {
    algorithm: CryptoSignatureAlgorithm;
    privateKey: string;
    data: string;
    // p256, secp256k1: 'sha256' (default) signs SHA-256 of the data, 'none' takes the data as a 32-byte digest
    hash?: 'sha256' | 'none';
    // p256, secp256k1: 'raw' (default) = r | s, 64 bytes; 'der' = the ASN.1 form
    format?: 'raw' | 'der';
    // mldsa65, mldsa87: the context string of FIPS 204 (at most 255 bytes)
    context?: string;
};

export type VerifyParams = WithEncoding & {
    algorithm: CryptoSignatureAlgorithm;
    publicKey: string;
    data: string;
    signature: string;
    hash?: 'sha256' | 'none';
    format?: 'raw' | 'der';
    context?: string;
};

/* Errors ==================================================================== */
/**
 * The stable value for a native error. The native code gives one of CRYPTO_ERROR_CODES; every other value
 * (an unknown value of a later native version, an error of the bridge) becomes OPERATION_FAILED.
 * This function is the place to change the mapping.
 */
export const toCryptoErrorCode = (native: CryptoNativeError): CryptoErrorCode => {
    const code = native.code as CryptoErrorCode;
    return CRYPTO_ERROR_CODES.includes(code) ? code : 'OPERATION_FAILED';
};

const nativeFacts = (operation: string, error: any): CryptoNativeError => {
    const info = error && typeof error.userInfo === 'object' && error.userInfo ? error.userInfo : {};
    const facts: CryptoNativeError = { operation };
    if (info.platform === 'ios' || info.platform === 'android') facts.platform = info.platform;
    if (typeof error?.code === 'string') facts.code = error.code;
    if (typeof info.nativeDomain === 'string') facts.domain = info.nativeDomain;
    if (typeof info.nativeCode === 'number') facts.nativeCode = info.nativeCode;
    if (typeof info.osStatus === 'number') facts.osStatus = info.osStatus;
    if (typeof info.exceptionClass === 'string') facts.exceptionClass = info.exceptionClass;
    const message = typeof info.nativeMessage === 'string' ? info.nativeMessage : info.exceptionMessage;
    if (typeof message === 'string') facts.message = message;
    return facts;
};

/* Native call ==================================================================== */
// `args` is empty for a function without parameters (getCapabilities) and holds the params object for all others
const call = async <T>(operation: string, ...args: [] | [unknown]): Promise<T> => {
    // looked up at the time of the call, not at import; the typed interface of the module (typings/react-native)
    // has the functions that the app uses today, the primitives are reached by name
    const CryptoModule = NativeModules.CryptoModule as unknown as Record<string, any> | undefined;
    if (!CryptoModule || typeof CryptoModule[operation] !== 'function') {
        throw new CryptoPrimitiveError(
            'NOT_SUPPORTED',
            operation,
            `${operation}: not in this version of the app`,
            { operation },
        );
    }
    const [params] = args;
    // a call without the params object (undefined) must not reach the bridge: the native method would get
    // fewer arguments than it has
    const isObject = params !== undefined && params !== null && typeof params === 'object' && !Array.isArray(params);
    if (args.length === 1 && !isObject) {
        throw new CryptoPrimitiveError('INVALID_INPUT', operation, 'params: an object is required', { operation });
    }
    try {
        return await (args.length === 0 ? CryptoModule[operation]() : CryptoModule[operation](params));
    } catch (error: any) {
        const native = nativeFacts(operation, error);
        const message = typeof error?.message === 'string' ? error.message : `${operation}: failed`;
        throw new CryptoPrimitiveError(toCryptoErrorCode(native), operation, message, native);
    }
};

/* Lib ==================================================================== */
const CryptoPrimitives = {
    /**
     * What this device and OS version can do. Use it to choose a JS implementation when a primitive is missing.
     */
    getCapabilities: (): Promise<CryptoCapabilities> => call('getCapabilities'),

    /** SHA-256 / SHA-512 of binary data. */
    digest: (params: WithEncoding & { hash: CryptoHash; data: string }): Promise<string> => call('digest', params),

    /** HMAC-SHA256 / HMAC-SHA512 of binary data. The key has 1 byte or more. */
    hmac: (params: WithEncoding & { hash: CryptoHash; key: string; data: string }): Promise<string> =>
        call('hmac', params),

    /**
     * AES-256. gcm: iv of 12 to 64 bytes (use 12), 16-byte tag, optional aad. cbc: 16-byte iv, PKCS#7 padding.
     * The caller makes the iv: never use an iv twice with the same key.
     */
    aesEncrypt: (params: AesGcmEncryptParams | AesCbcEncryptParams): Promise<AesEncryptResult> =>
        call('aesEncrypt', params),

    /** The clear data. Rejects with DECRYPT_FAILED when the tag (gcm) or the padding (cbc) is not correct. */
    aesDecrypt: (params: AesGcmDecryptParams | AesCbcDecryptParams): Promise<string> => call('aesDecrypt', params),

    /**
     * PBKDF2-HMAC-SHA256 / SHA512. Runs off the JS thread and off the native modules thread.
     * iterations x output blocks (a block = one hash length) must not be above pbkdf2MaxWork of getCapabilities().
     */
    pbkdf2: (
        params: WithEncoding & { hash: CryptoHash; password: string; salt: string; iterations: number; length: number },
    ): Promise<string> => call('pbkdf2', params),

    /** HKDF (RFC 5869), extract and expand. */
    hkdf: (
        params: WithEncoding & { hash: CryptoHash; ikm: string; salt?: string; info?: string; length: number },
    ): Promise<string> => call('hkdf', params),

    /**
     * scrypt (RFC 7914). Limits of getCapabilities(): 128 * r * N + 128 * r * p + 256 * r not above
     * scryptMaxMemoryBytes (65 MiB), r not above scryptMaxR (64), p not above scryptMaxP (16), N * r * p not
     * above scryptMaxWork; with r = 1, N is below 65536.
     */
    scrypt: (
        params: WithEncoding & { password: string; salt: string; N: number; r: number; p: number; length: number },
    ): Promise<string> => call('scrypt', params),

    /**
     * Argon2id, version 1.3 (RFC 9106). salt: 8 bytes or more; memoryKiB: 8 * parallelism to the limit of
     * getCapabilities() (64 MiB); iterations * memoryKiB not above argon2MaxWork; secret and associatedData
     * are optional.
     */
    argon2id: (
        params: WithEncoding & {
            password: string;
            salt: string;
            iterations: number;
            memoryKiB: number;
            parallelism: number;
            length: number;
            secret?: string;
            associatedData?: string;
        },
    ): Promise<string> => call('argon2id', params),

    /** A new key pair. secp256k1: `compressed: false` gives the 65-byte public key. */
    generateKeyPair: (
        params: WithEncoding & { algorithm: CryptoKeyAlgorithm; compressed?: boolean },
    ): Promise<KeyPair> => call('generateKeyPair', params),

    /** The public key of a private key. */
    getPublicKey: (
        params: WithEncoding & { algorithm: CryptoKeyAlgorithm; privateKey: string; compressed?: boolean },
    ): Promise<string> => call('getPublicKey', params),

    /** A signature. See SignParams for `hash` and `format`. */
    sign: (params: SignParams): Promise<string> => call('sign', params),

    /**
     * true or false. false also for a signature or public key of the correct length that is not valid.
     * secp256k1: only signatures with low S are accepted.
     */
    verify: (params: VerifyParams): Promise<boolean> => call('verify', params),

    /**
     * Diffie-Hellman. x25519: the 32-byte output of RFC 7748. p256, secp256k1: the 32-byte x coordinate.
     * Put the result through hkdf before use as a key.
     */
    keyAgreement: (
        params: WithEncoding & { algorithm: CryptoKeyAgreementAlgorithm; privateKey: string; publicKey: string },
    ): Promise<string> => call('keyAgreement', params),

    /** ML-KEM: a new shared secret and its ciphertext for a public key. */
    kemEncapsulate: (
        params: WithEncoding & { algorithm: CryptoKem; publicKey: string },
    ): Promise<{ ciphertext: string; sharedSecret: string }> => call('kemEncapsulate', params),

    /** ML-KEM: the shared secret of a ciphertext. */
    kemDecapsulate: (
        params: WithEncoding & { algorithm: CryptoKem; privateKey: string; ciphertext: string },
    ): Promise<string> => call('kemDecapsulate', params),
};

/* Export ==================================================================== */
export default CryptoPrimitives;
