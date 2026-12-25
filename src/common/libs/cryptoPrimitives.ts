/**
 * Crypto primitives of the native crypto module (docs/crypto-module.md).
 *
 * A thin, typed layer over NativeModules.CryptoModule: AES-256-GCM / CBC, SHA-2, HMAC, PBKDF2, HKDF, scrypt,
 * Argon2id, X25519, Ed25519, P-256, secp256k1 and, where the OS has them, ML-KEM and ML-DSA; SHAKE and UOV
 * signatures with parameters that JS gives (the native engine is the same C code on iOS and Android); and the
 * ML-DSA engine of the app (mldsaPublicKey, mldsaSign, mldsaVerify: FIPS 204, sets 44 / 65 / 87, every OS version).
 * The same calls give the same results on iOS and Android; `getCapabilities()` tells what a device can do.
 *
 * In the app: the hash of a new passcode (Argon2id and its random salt, see passcodeScheme.ts) and the test page
 * of the developer panel (issue 745: public test vectors only). Transaction signing stays in JS.
 *
 * Binary values go in and come out as strings: lower case hex by default, base64 with `encoding: 'base64'`.
 * A failed call rejects with a CryptoPrimitiveError: `code` is a stable value, `native` holds the facts of the
 * native error. The mapping from native facts to `code` values is `toCryptoErrorCode` below, in JS.
 */

import { NativeModules } from 'react-native';

/* Types ==================================================================== */
export type CryptoEncoding = 'hex' | 'base64';

// Random bytes for one call (the limit of crypto.getRandomValues). The native code of both platforms has the same
// value as a constant (limits.randomMaxBytes of the capabilities shows it); this file does not read it from
// there, because the blocking function cannot wait for a promise.
const RANDOM_MAX_BYTES = 65536;
export type CryptoHash = 'sha256' | 'sha512';
export type CryptoCurve = 'x25519' | 'ed25519' | 'p256' | 'secp256k1';
export type CryptoKem = 'mlkem768' | 'mlkem1024';
export type CryptoPostQuantumSignature = 'mldsa65' | 'mldsa87';
export type CryptoKeyAlgorithm = CryptoCurve | CryptoKem | CryptoPostQuantumSignature;
export type CryptoSignatureAlgorithm = 'ed25519' | 'p256' | 'secp256k1' | CryptoPostQuantumSignature;
export type CryptoKeyAgreementAlgorithm = 'x25519' | 'p256' | 'secp256k1';
export type CryptoXof = 'shake128' | 'shake256';

/**
 * The parameter set of a UOV (Unbalanced Oil and Vinegar) call. Every value is required: the native engine has
 * no default and no built-in set, so that a set can change with a JS update. The limits are in
 * `getCapabilities().limits` (uov...); a value outside them rejects with INVALID_INPUT.
 */
export type UovParams = {
    // the field: GF(16) or GF(256)
    field: 16 | 256;
    // the number of variables
    n: number;
    // the number of equations (= oil variables); n - m is the number of vinegar variables, and it must be above m
    m: number;
    hash: CryptoXof;
    // the expander of the public key: AES-128 in counter mode with 10 rounds, or with 4 rounds
    expander: 'aes128ctr' | 'aes128ctr-4r';
    saltBytes: number;
    secretSeedBytes: number;
    // the key of AES-128: 16
    publicSeedBytes: number;
    // classic: P1 | P2 | P3. compressed: public seed | P3.
    keyForm: 'classic' | 'compressed';
};

// The ML-DSA engine (docs/crypto-module.md, "ML-DSA")
export type MldsaParameterSet = 44 | 65 | 87;
// The pre-hash functions of FIPS 204 for HashML-DSA
export type MldsaPreHash =
    | 'sha224'
    | 'sha256'
    | 'sha384'
    | 'sha512'
    | 'sha512-224'
    | 'sha512-256'
    | 'sha3-224'
    | 'sha3-256'
    | 'sha3-384'
    | 'sha3-512'
    | 'shake128'
    | 'shake256';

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
    // randomBytes / randomBytesSync. Not in the answer of a native build of before these functions.
    random?: boolean;
    keyPair: CryptoKeyAlgorithm[];
    signature: CryptoSignatureAlgorithm[];
    keyAgreement: CryptoKeyAgreementAlgorithm[];
    kem: CryptoKem[];
    // the algorithms that give the same signature for the same key and data
    deterministicSignature: CryptoSignatureAlgorithm[];
    // not there on a native build before the UOV engine
    xof?: CryptoXof[];
    uov?: {
        fields: (16 | 256)[];
        hash: CryptoXof[];
        expander: UovParams['expander'][];
        keyForms: UovParams['keyForm'][];
    };
    // The ML-DSA engine. Not there in a build without it (then the three mldsa functions give NOT_SUPPORTED).
    mldsa?: {
        // name and version of the native implementation
        engine: string;
        // the set of parameter names and options that this build knows. A build refuses a name that it does
        // not know (INVALID_INPUT): read this number before a call with a parameter of a later version
        version: number;
        parameterSets: MldsaParameterSet[];
        // the forms of the signing key that mldsaPublicKey and mldsaSign take
        keyForms: ('seed' | 'secretKey')[];
        preHash: MldsaPreHash[];
        externalMu: boolean;
        deterministic: boolean;
        hedged: boolean;
    };
    limits: {
        maxDataBytes: number;
        gcmIvMinBytes: number;
        gcmIvMaxBytes: number;
        kdfMaxOutputBytes: number;
        // not in the answer of a native build of before randomBytes
        randomMaxBytes?: number;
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
        // SHAKE and UOV: not there on a native build before the UOV engine
        xofMaxOutputBytes?: number;
        // m (equations) and v = n - m (vinegar variables); in GF(16) the two are even
        uovMinM?: number;
        uovMinV?: number;
        uovGf16MaxM?: number;
        uovGf16MaxV?: number;
        uovGf256MaxM?: number;
        uovGf256MaxV?: number;
        uovMaxSaltBytes?: number;
        uovMinSecretSeedBytes?: number;
        uovMaxSecretSeedBytes?: number;
        uovPublicSeedBytes?: number;
        // the heap memory of one call
        uovMaxMemoryBytes?: number;
        // the number of vinegar vectors that one signature tries
        uovMaxSignAttempts?: number;
        // the ML-DSA engine: the context string and the message of plain ML-DSA
        mldsaMaxContextBytes?: number;
        mldsaMaxMessageBytes?: number;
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

/**
 * The parameter sets of the pqov library (https://github.com/pqov/pqov, round 3), without the key form.
 * OV_256_119_45 with `keyForm: 'compressed'` is the set of the Xahau proposal (xahaud pull request 892): a
 * public key of 46,591 bytes and a signature of 135 bytes. Data only: the native code does not know these sets.
 */
const pqovSet = (field: 16 | 256, n: number, m: number): Omit<UovParams, 'keyForm'> => ({
    field,
    n,
    m,
    hash: 'shake256',
    expander: 'aes128ctr',
    saltBytes: 16,
    secretSeedBytes: 32,
    publicSeedBytes: 16,
});
export const UOV_PQOV_SETS = {
    OV_16_160_64: pqovSet(16, 160, 64),
    OV_256_119_45: pqovSet(256, 119, 45),
    OV_256_193_72: pqovSet(256, 193, 72),
    OV_256_259_96: pqovSet(256, 259, 96),
};

/** The sizes of a parameter set in bytes: public key (in its key form) and signature. */
export const uovSizes = (params: UovParams): { publicKeyBytes: number; signatureBytes: number } => {
    const bytes = (elements: number) => (params.field === 16 ? elements / 2 : elements);
    const triangle = (size: number) => (size * (size + 1)) / 2;
    const p3 = bytes(params.m) * triangle(params.m);
    return {
        publicKeyBytes:
            params.keyForm === 'compressed' ? params.publicSeedBytes + p3 : bytes(params.m) * triangle(params.n),
        signatureBytes: bytes(params.n) + params.saltBytes,
    };
};

const UOV_HASHES: UovParams['hash'][] = ['shake128', 'shake256'];
const UOV_EXPANDERS: UovParams['expander'][] = ['aes128ctr', 'aes128ctr-4r'];
const UOV_KEY_FORMS: UovParams['keyForm'][] = ['classic', 'compressed'];

/**
 * The parameter set as one text, with every value in a fixed order: the input of `uovSecretSeed`.
 * Two different parameter sets never give the same text: the numbers must be whole numbers of 0 or more (no
 * text, no fraction), and `hash`, `expander`, `keyForm` must be one of the known values. Every other input
 * throws INVALID_INPUT.
 */
export const uovCanonicalParams = (params: UovParams): string => {
    const numbers = ['field', 'n', 'm', 'saltBytes', 'secretSeedBytes', 'publicSeedBytes'] as const;
    const valid =
        params !== null &&
        typeof params === 'object' &&
        numbers.every((name) => Number.isSafeInteger(params[name]) && params[name] >= 0) &&
        UOV_HASHES.includes(params.hash) &&
        UOV_EXPANDERS.includes(params.expander) &&
        UOV_KEY_FORMS.includes(params.keyForm);
    if (!valid) {
        throw new CryptoPrimitiveError('INVALID_INPUT', 'uovCanonicalParams', 'params: not a complete parameter set', {
            operation: 'uovCanonicalParams',
        });
    }
    return [
        `field=${params.field}`,
        `n=${params.n}`,
        `m=${params.m}`,
        `hash=${params.hash}`,
        `expander=${params.expander}`,
        `saltBytes=${params.saltBytes}`,
        `secretSeedBytes=${params.secretSeedBytes}`,
        `publicSeedBytes=${params.publicSeedBytes}`,
        `keyForm=${params.keyForm}`,
    ].join(';');
};

// the first bytes of the hash input of `uovSecretSeed`; a change of the rule gets a new value
const UOV_SEED_DOMAIN = 'Xaman UOV secret seed v1';

// The signing key of the ML-DSA engine: the 32-byte seed of FIPS 204, or the expanded secret key
// (2560 / 4032 / 4896 bytes). Exactly one of the two.
type MldsaKey = { seed: string; secretKey?: undefined } | { secretKey: string; seed?: undefined };

// What is signed. One of three forms:
// - ML-DSA: `data` is the message (at most mldsaMaxMessageBytes), `context` is optional.
// - HashML-DSA: `preHash` names the hash, `data` is the DIGEST of the message, made by the caller with that
//   hash (`digest` for sha256 / sha512), with the exact length of the hash; `context` is optional.
// - External mu: `externalMu: true`, `data` is the 64-byte message representative mu of FIPS 204
//   (SHAKE256(tr | M', 64)). No `context`, no `preHash`: they are part of mu.
type MldsaMessage = {
    data: string;
    // the context string of FIPS 204: at most 255 bytes
    context?: string;
    preHash?: MldsaPreHash;
    externalMu?: boolean;
};

export type MldsaPublicKeyParams = WithEncoding & { parameterSet: MldsaParameterSet } & MldsaKey;

export type MldsaSignParams = WithEncoding & { parameterSet: MldsaParameterSet } & MldsaKey &
    MldsaMessage & {
        // true: the deterministic variant of FIPS 204. false (default): the hedged variant; the native code
        // makes the 32 random bytes, a caller cannot give them
        deterministic?: boolean;
    };

export type MldsaVerifyParams = WithEncoding & { parameterSet: MldsaParameterSet } & MldsaMessage & {
        publicKey: string;
        signature: string;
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

/* ML-DSA: parameter names ==================================================================== */
// The parameter names of the three ML-DSA functions that this JS version knows: version 1 of the native engine
// (getCapabilities().mldsa.version). The options select WHAT is signed (the form, the context), so a name that
// is not on the list, or a null value, must never be dropped without a sign: the call would sign or verify
// another form. The check is here AND in the native code; the native one sees a null only on the old bridge
// (on the TurboModule path a null is taken out before the native method gets the object), so this one is the
// check that does not depend on the bridge.
const MLDSA_KEY_NAMES = ['encoding', 'parameterSet', 'seed', 'secretKey'];
const MLDSA_MESSAGE_NAMES = ['data', 'context', 'preHash', 'externalMu'];
export const MLDSA_PARAMETER_NAMES: Record<'mldsaPublicKey' | 'mldsaSign' | 'mldsaVerify', string[]> = {
    mldsaPublicKey: MLDSA_KEY_NAMES,
    mldsaSign: [...MLDSA_KEY_NAMES, ...MLDSA_MESSAGE_NAMES, 'deterministic'],
    mldsaVerify: ['encoding', 'parameterSet', 'publicKey', 'signature', ...MLDSA_MESSAGE_NAMES],
};

/**
 * The call of an ML-DSA function. A parameter that is `undefined` is "not there" and is not sent. A parameter
 * that is `null`, and a name that this version does not know, reject with INVALID_INPUT before any native call.
 */
const mldsaCall = async <T>(operation: keyof typeof MLDSA_PARAMETER_NAMES, params: unknown): Promise<T> => {
    if (params === undefined || params === null || typeof params !== 'object' || Array.isArray(params)) {
        // not an object: `call` gives the refusal
        return call<T>(operation, params);
    }
    const names = MLDSA_PARAMETER_NAMES[operation];
    const clean: Record<string, unknown> = {};
    for (const [name, value] of Object.entries(params as Record<string, unknown>)) {
        if (value !== undefined) {
            if (!names.includes(name)) {
                throw new CryptoPrimitiveError(
                    'INVALID_INPUT',
                    operation,
                    'params: a parameter name that this version does not know',
                    { operation },
                );
            }
            if (value === null) {
                throw new CryptoPrimitiveError('INVALID_INPUT', operation, `${name}: null is not a value`, {
                    operation,
                });
            }
            clean[name] = value;
        }
    }
    return call<T>(operation, clean);
};

/* Lib ==================================================================== */
const CryptoPrimitives = {
    /**
     * What this device and OS version can do. Use it to choose a JS implementation when a primitive is missing.
     */
    getCapabilities: (): Promise<CryptoCapabilities> => call('getCapabilities'),

    /**
     * Random bytes of the system generator (iOS: SecRandomCopyBytes; Android: SecureRandom of the default
     * provider). length: 0 to 65536. Use it for an IV, a salt, a nonce or key material.
     */
    randomBytes: (params: WithEncoding & { length: number }): Promise<string> => call('randomBytes', params),

    /**
     * The blocking form of randomBytes: the same bytes, without a promise. It holds the JS thread for the time
     * of the native call (microseconds for a few bytes). INVALID_INPUT for a length or encoding that is not
     * valid, NOT_SUPPORTED on a native build without the method, OPERATION_FAILED when the generator failed.
     */
    randomBytesSync: (length: number, encoding: CryptoEncoding = 'hex'): string => {
        const operation = 'randomBytesSync';
        if (typeof length !== 'number' || !Number.isInteger(length) || length < 0 || length > RANDOM_MAX_BYTES) {
            throw new CryptoPrimitiveError('INVALID_INPUT', operation, `length: a whole number from 0 to ${RANDOM_MAX_BYTES}`, {
                operation,
            });
        }
        if (encoding !== 'hex' && encoding !== 'base64') {
            throw new CryptoPrimitiveError('INVALID_INPUT', operation, 'encoding: not a known value', { operation });
        }
        const CryptoModule = NativeModules.CryptoModule as unknown as Record<string, any> | undefined;
        if (!CryptoModule || typeof CryptoModule.randomBytesSync !== 'function') {
            throw new CryptoPrimitiveError('NOT_SUPPORTED', operation, `${operation}: not in this version of the app`, {
                operation,
            });
        }
        let text: unknown;
        try {
            text = CryptoModule.randomBytesSync(length, encoding);
        } catch (error: any) {
            throw new CryptoPrimitiveError('OPERATION_FAILED', operation, `${operation}: failed`, { operation });
        }
        // the native method gives null when the generator failed: never take a short answer for random bytes
        const expected = encoding === 'hex' ? length * 2 : Math.ceil(length / 3) * 4;
        if (typeof text !== 'string' || text.length !== expected) {
            throw new CryptoPrimitiveError('OPERATION_FAILED', operation, `${operation}: failed`, { operation });
        }
        return text;
    },

    /** SHA-256 / SHA-512 of binary data. */
    digest: (params: WithEncoding & { hash: CryptoHash; data: string }): Promise<string> => call('digest', params),

    /** HMAC-SHA256 / HMAC-SHA512 of binary data. The key has 1 byte or more. */
    hmac: (params: WithEncoding & { hash: CryptoHash; key: string; data: string }): Promise<string> =>
        call('hmac', params),

    /**
     * AES-256. gcm: iv of 12 to 64 bytes (use 12), 16-byte tag, optional aad. cbc: 16-byte iv, PKCS#7 padding.
     * The caller makes the iv (randomBytes gives one): never use an iv twice with the same key.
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

    /** SHAKE128 / SHAKE256: `length` bytes of output (1 to xofMaxOutputBytes of getCapabilities()). */
    xof: (params: WithEncoding & { hash: CryptoXof; data: string; length: number }): Promise<string> =>
        call('xof', params),

    /**
     * UOV: the secret seed for ONE parameter set, made from a master secret.
     *
     * Rule: one seed, one parameter set. A UOV key pair is a function of the seed only (no parameter value is in
     * the hash of the seed, as in the pqov library). The same seed with two parameter sets gives related secret
     * keys: one of the two keys can give away the other one. So a seed must never go to `uovPublicKey` /
     * `uovSign` with more than one parameter set. This function gives a different seed for each parameter set:
     *
     *   SHAKE256( "Xaman UOV secret seed v1" | 00 | canonical parameters | 00 | master ), secretSeedBytes of output
     *
     * master: hex, 16 bytes or more (a root secret: never a classic private key, see docs/crypto-module.md).
     * The result is hex. The rule that a ledger specification gives for its own parameter set comes in place of
     * this function for that set.
     */
    uovSecretSeed: async (params: { params: UovParams; master: string }): Promise<string> => {
        const values = params?.params;
        const master = params?.master;
        let canonical: string | undefined;
        try {
            canonical = uovCanonicalParams(values as UovParams);
        } catch {
            canonical = undefined;
        }
        if (canonical === undefined || typeof master !== 'string' || !/^([0-9a-fA-F]{2}){16,}$/.test(master)) {
            throw new CryptoPrimitiveError(
                'INVALID_INPUT',
                'uovSecretSeed',
                'params, master: a complete parameter set and a master secret of 16 bytes or more in hex are required',
                { operation: 'uovSecretSeed' },
            );
        }
        const set = values as UovParams;
        const text = `${UOV_SEED_DOMAIN}\u0000${canonical}\u0000`;
        const prefix = Array.from(text, (char) => char.charCodeAt(0).toString(16).padStart(2, '0')).join('');
        return call('xof', { hash: 'shake256', data: prefix + master.toLowerCase(), length: set.secretSeedBytes });
    },

    /**
     * UOV: the public key of a secret seed, in the key form of the parameters. The key pair is a function of the
     * seed only. Runs off the JS thread, on the thread of the key derivation functions.
     * One seed, one parameter set: see `uovSecretSeed`.
     */
    uovPublicKey: (params: WithEncoding & { params: UovParams; secretSeed: string }): Promise<string> =>
        call('uovPublicKey', params),

    /**
     * UOV: a signature of `message` (w | salt). The native code makes the salt from the random source of the
     * system (JS cannot give one) and verifies the signature with the public key before it returns it.
     * publicKey is optional: with it the native code does not calculate the public key again (that is most of
     * the time of a signature); a key that does not belong to the seed rejects with INVALID_KEY.
     * One seed, one parameter set: never give the same `secretSeed` with two parameter sets (see `uovSecretSeed`).
     */
    uovSign: (
        params: WithEncoding & { params: UovParams; secretSeed: string; message: string; publicKey?: string },
    ): Promise<string> => call('uovSign', params),

    /**
     * UOV: true or false. false also for a signature of the wrong length. A public key of the wrong length
     * rejects with INVALID_INPUT.
     */
    uovVerify: (
        params: WithEncoding & { params: UovParams; publicKey: string; message: string; signature: string },
    ): Promise<boolean> => call('uovVerify', params),

    /**
     * ML-DSA engine: the public key (1312 / 1952 / 2592 bytes) of a seed or of an expanded secret key.
     * INVALID_KEY: the expanded secret key is not a consistent key of the set.
     */
    mldsaPublicKey: (params: MldsaPublicKeyParams): Promise<string> => mldsaCall('mldsaPublicKey', params),

    /**
     * ML-DSA engine: a signature (2420 / 3309 / 4627 bytes). See MldsaSignParams for the forms of the data.
     * The native code verifies the signature with the public key of the key before it returns it.
     */
    mldsaSign: (params: MldsaSignParams): Promise<string> => mldsaCall('mldsaSign', params),

    /**
     * ML-DSA engine: true or false. false also for a signature of the wrong length. Rejects when a parameter
     * is missing or outside its limits (a public key of the wrong length included).
     */
    mldsaVerify: (params: MldsaVerifyParams): Promise<boolean> => mldsaCall('mldsaVerify', params),
};

/* Export ==================================================================== */
export default CryptoPrimitives;
