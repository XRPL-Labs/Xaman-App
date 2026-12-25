/**
 * Passkey
 * Passkeys through the native PasskeyModule (docs/passkeys.md): iOS AuthenticationServices, Android Credential
 * Manager. In the passkey provider of the device (the default) or on a FIDO2 security key.
 *
 * WebAuthn JSON in and out: the options and the results have the form of the WebAuthn level 3 JSON types
 * (PublicKeyCredentialCreationOptionsJSON, RegistrationResponseJSON, ...), with binary values as base64url.
 *
 * Nothing here runs at start-up. The native module is looked up at the first call, not at import.
 */
import { NativeModules } from 'react-native';

/* Const ==================================================================== */
// The only relying party the app is associated with (webcredentials entitlement, Digital Asset Links)
export const PASSKEY_RP_ID = 'xaman.app';

const ES256 = -7;
const USER_ID_MAX_BYTES = 64;

/* Types ==================================================================== */
export enum PasskeyErrors {
    // the user closed the sheet
    CANCELLED = 'CANCELLED',
    // get: there is no passkey for this request
    NO_CREDENTIAL = 'NO_CREDENTIAL',
    // this OS version, this device or this app binary has no passkeys, or the request asks what the asked kind
    // of authenticator cannot do
    NOT_SUPPORTED = 'NOT_SUPPORTED',
    // the device can have passkeys but is not set up for them (no screen lock, no passkey provider)
    NOT_CONFIGURED = 'NOT_CONFIGURED',
    // the OS found no association between this app and the domain
    DOMAIN_NOT_ASSOCIATED = 'DOMAIN_NOT_ASSOCIATED',
    // the OS has not checked the association yet (iOS, just after an install): try again in a few seconds
    DOMAIN_CHECK_PENDING = 'DOMAIN_CHECK_PENDING',
    // the options are not valid; no sheet was shown
    INVALID_OPTIONS = 'INVALID_OPTIONS',
    // create: a passkey of excludeCredentials is on this device
    CREDENTIAL_EXCLUDED = 'CREDENTIAL_EXCLUDED',
    // the options ask for the PRF extension and this OS version does not have it; no sheet was shown
    PRF_NOT_SUPPORTED = 'PRF_NOT_SUPPORTED',
    // the same for the largeBlob extension
    LARGE_BLOB_NOT_SUPPORTED = 'LARGE_BLOB_NOT_SUPPORTED',
    // another create or get is open
    IN_PROGRESS = 'IN_PROGRESS',
    // the time limit of the settings (timeoutMs) passed; the module ended the request
    TIMED_OUT = 'TIMED_OUT',
    // anything else; the message has the native detail
    FAILED = 'FAILED',
}

// What Passkey.cancel did
export enum PasskeyCancelResults {
    // the system closes its sheet and the open call rejects with CANCELLED (also when the system does not answer)
    ENDED = 'ENDED',
    // Android 9 to 13 with force: the open call is rejected with CANCELLED now and the next request can start. The
    // sheet of Google Play services stays on the screen, and what the user does in it after this is lost.
    FORCED = 'FORCED',
    // Android 9 to 13 without force: a request is open and the app cannot close its sheet. The request stays open
    // until the user ends the sheet (a passkey the user makes in it is then not lost).
    CANNOT_CLOSE = 'CANNOT_CLOSE',
    // no request is open
    NOTHING_OPEN = 'NOTHING_OPEN',
    // The call to the native module failed, or it gave a value this JS does not know: whether a request is open
    // is not known. (An app binary without the module has no request: that is NOTHING_OPEN.)
    FAILED = 'FAILED',
}

export interface PasskeyCancelOptions {
    // Android 9 to 13: end the request also when the sheet cannot be closed (see PasskeyCancelResults.FORCED).
    // No effect where the system can close its sheet (iOS, Android 14 and later).
    force?: boolean;
}

// The longest time limit: 24 hours
export const PASSKEY_MAX_TIMEOUT_MS = 24 * 60 * 60 * 1000;

// The raw values of the error the OS gave, as the native module passes them on. They let JS correct the error
// value (errorCodeFromNative) without a new app binary.
export interface PasskeyNativeError {
    platform?: 'ios' | 'android';
    // 'module': the module itself ended the request (Passkey.cancel, the time limit) and decided the error value;
    // the other values are then the answer of the OS to the close, or not there when the OS did not answer
    endedBy?: 'module';
    // iOS: NSError
    domain?: string;
    code?: number;
    description?: string;
    failureReason?: string;
    debugDescription?: string;
    // the other entries of the error's userInfo: texts, numbers, errors (as below), lists of these
    userInfo?: Record<string, unknown>;
    // NSUnderlyingErrorKey: the same values, to a depth of 4
    underlying?: PasskeyNativeError;
    // NSMultipleUnderlyingErrorsKey
    underlyingErrors?: PasskeyNativeError[];
    // Android: the type of the Credential Manager exception (not there for another exception), its message,
    // its class, and the class and message of each cause
    type?: string;
    message?: string;
    class?: string;
    causes?: { class?: string; message?: string }[];
}

export class PasskeyError extends Error {
    code: PasskeyErrors;
    // only when the OS gave the error
    native?: PasskeyNativeError;

    constructor(code: PasskeyErrors, message?: string, native?: PasskeyNativeError) {
        super(message || code);
        this.name = 'PasskeyError';
        this.code = code;
        if (native) {
            this.native = native;
        }
    }
}

export type Base64UrlString = string;
export type PasskeyUserVerification = 'required' | 'preferred' | 'discouraged';

export interface PasskeyCredentialDescriptor {
    type: 'public-key';
    id: Base64UrlString;
    transports?: string[];
}

export interface PasskeyPrfValues {
    first: Base64UrlString;
    second?: Base64UrlString;
}

export interface PasskeyPrfInput {
    // without eval, create only asks whether the new passkey can do PRF
    eval?: PasskeyPrfValues;
    // get only: values per credential id (base64url), for credentials of allowCredentials
    evalByCredential?: Record<Base64UrlString, PasskeyPrfValues>;
}

export interface PasskeyLargeBlobInput {
    // create: the passkey must ('required') or may ('preferred', the default) be able to hold a blob
    support?: 'required' | 'preferred';
    // get: read the blob
    read?: boolean;
    // get: write this blob (base64url); needs allowCredentials with one credential
    write?: Base64UrlString;
}

export interface PasskeyExtensionsInput {
    prf?: PasskeyPrfInput;
    largeBlob?: PasskeyLargeBlobInput;
    [extension: string]: unknown;
}

// Which kind of authenticator:
//   'platform'      a passkey in the passkey provider of this device (the default)
//   'security-key'  a FIDO2 security key (NFC, USB, Bluetooth)
//   'any'           both in one sheet
export type PasskeyAuthenticators = 'platform' | 'security-key' | 'any';

// What to do with an extension (prf, largeBlob read / write) that a kind of authenticator cannot do on this OS:
//   'fail' (the default)  end before any sheet with PRF_NOT_SUPPORTED / LARGE_BLOB_NOT_SUPPORTED, so that a flow
//                         that needs the extension never ends with a passkey without it
//   'skip'                send each kind the extensions it can do; the result names the ones that were left out
//                         for the kind that answered (skippedExtensions)
// largeBlob support 'preferred' is always 'skip' and 'required' is always 'fail' (WebAuthn).
// iOS only: on Android the passkey provider gets the whole request and decides.
export type PasskeyUnsupportedExtensions = 'fail' | 'skip';

export interface PasskeyCommonSettings {
    // Which kind of authenticator (see PasskeyAuthenticators)
    authenticators?: PasskeyAuthenticators;
    // A time limit in milliseconds, 1 to PASSKEY_MAX_TIMEOUT_MS (a value outside is moved to the nearest end).
    // When it passes, the module closes the system sheet and the call rejects with TIMED_OUT, also when the system
    // does not answer. On Android 9 to 13 the app cannot close the sheet: see forceTimeout.
    timeoutMs?: number;
    // Android 9 to 13 only: what the time limit does there.
    //   false (the default)  nothing: the request stays open until the user ends the sheet, no result is lost
    //   true                 the call rejects with TIMED_OUT and the next request can start; the sheet stays on
    //                        the screen and what the user does in it after this is lost
    forceTimeout?: boolean;
    unsupportedExtensions?: PasskeyUnsupportedExtensions;
}

// authenticators without a value: 'security-key' when the options have authenticatorAttachment 'cross-platform',
// else 'platform'
export type PasskeyCreateSettings = PasskeyCommonSettings;

// PublicKeyCredentialCreationOptionsJSON
export interface PasskeyCreationOptions {
    rp: { id: string; name: string };
    user: { id: Base64UrlString; name: string; displayName: string };
    challenge: Base64UrlString;
    pubKeyCredParams: { type: 'public-key'; alg: number }[];
    timeout?: number;
    excludeCredentials?: PasskeyCredentialDescriptor[];
    authenticatorSelection?: {
        authenticatorAttachment?: 'platform' | 'cross-platform';
        residentKey?: 'required' | 'preferred' | 'discouraged';
        requireResidentKey?: boolean;
        userVerification?: PasskeyUserVerification;
    };
    attestation?: string;
    extensions?: PasskeyExtensionsInput;
}

// PublicKeyCredentialRequestOptionsJSON
export interface PasskeyRequestOptions {
    rpId: string;
    challenge: Base64UrlString;
    timeout?: number;
    allowCredentials?: PasskeyCredentialDescriptor[];
    userVerification?: PasskeyUserVerification;
    extensions?: PasskeyExtensionsInput;
}

// authenticators: iOS, default 'platform'. On Android the sheet of the provider offers what it has.
export interface PasskeyGetSettings extends PasskeyCommonSettings {
    // Do not offer a passkey on another device (QR code): when this device has no passkey for the request, end
    // with NO_CREDENTIAL and show no sheet. Platform passkeys only.
    preferImmediatelyAvailableCredentials?: boolean;
}

export interface PasskeyExtensionsOutput {
    prf?: {
        // create: the new passkey can do PRF
        enabled?: boolean;
        // the PRF outputs for eval / evalByCredential (32 bytes each)
        results?: PasskeyPrfValues;
    };
    largeBlob?: {
        // create: the new passkey can hold a blob
        supported?: boolean;
        // get with read: the blob (base64url); not there when the passkey has none
        blob?: Base64UrlString;
        // get with write: the blob was written
        written?: boolean;
    };
    [extension: string]: unknown;
}

// RegistrationResponseJSON
export interface PasskeyRegistrationResponse {
    id: Base64UrlString;
    rawId: Base64UrlString;
    type: 'public-key';
    authenticatorAttachment?: string;
    response: {
        clientDataJSON: Base64UrlString;
        attestationObject: Base64UrlString;
        transports?: string[];
        // Android gives these too; on iOS they are inside attestationObject only
        authenticatorData?: Base64UrlString;
        publicKey?: Base64UrlString;
        publicKeyAlgorithm?: number;
    };
    clientExtensionResults: PasskeyExtensionsOutput;
    // Not a WebAuthn field (iOS, unsupportedExtensions 'skip' or largeBlob 'preferred'): the extensions of the
    // request that the authenticator that answered did not get, because it cannot do them on this OS version
    skippedExtensions?: string[];
}

// AuthenticationResponseJSON
export interface PasskeyAuthenticationResponse {
    id: Base64UrlString;
    rawId: Base64UrlString;
    type: 'public-key';
    authenticatorAttachment?: string;
    response: {
        clientDataJSON: Base64UrlString;
        authenticatorData: Base64UrlString;
        signature: Base64UrlString;
        userHandle?: Base64UrlString;
    };
    clientExtensionResults: PasskeyExtensionsOutput;
    // Not a WebAuthn field (iOS, unsupportedExtensions 'skip' or largeBlob 'preferred'): the extensions of the
    // request that the authenticator that answered did not get, because it cannot do them on this OS version
    skippedExtensions?: string[];
}

/* base64url ==================================================================== */
const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
const BASE64URL = /^[A-Za-z0-9_-]*$/;

/**
 * base64url without padding (the WebAuthn JSON form)
 */
export const bytesToBase64Url = (bytes: ArrayLike<number>): Base64UrlString => {
    let out = '';
    for (let i = 0; i < bytes.length; i += 3) {
        const a = bytes[i];
        const b = i + 1 < bytes.length ? bytes[i + 1] : 0;
        const c = i + 2 < bytes.length ? bytes[i + 2] : 0;
        out += ALPHABET[a >> 2];
        out += ALPHABET[((a & 0x03) << 4) | (b >> 4)];
        if (i + 1 < bytes.length) {
            out += ALPHABET[((b & 0x0f) << 2) | (c >> 6)];
        }
        if (i + 2 < bytes.length) {
            out += ALPHABET[c & 0x3f];
        }
    }
    return out;
};

/**
 * The bytes of a base64url value. Throws on any other text: plain base64 characters, padding, white space.
 */
export const base64UrlToBytes = (value: Base64UrlString): Uint8Array => {
    if (typeof value !== 'string' || !BASE64URL.test(value) || value.length % 4 === 1) {
        throw new PasskeyError(PasskeyErrors.INVALID_OPTIONS, 'The value is not base64url');
    }
    const out = new Uint8Array(Math.floor((value.length * 3) / 4));
    let buffer = 0;
    let bits = 0;
    let index = 0;
    for (let i = 0; i < value.length; i++) {
        buffer = (buffer << 6) | ALPHABET.indexOf(value[i]);
        bits += 6;
        if (bits >= 8) {
            bits -= 8;
            out[index++] = (buffer >> bits) & 0xff;
        }
    }
    return out;
};

/* Validation ==================================================================== */
const isObject = (value: unknown): value is Record<string, unknown> => {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
};

const invalid = (message: string): PasskeyError => {
    return new PasskeyError(PasskeyErrors.INVALID_OPTIONS, message);
};

const requireText = (value: unknown, name: string) => {
    if (typeof value !== 'string' || value.length === 0) {
        throw invalid(`${name} is missing`);
    }
};

const requireBytes = (value: unknown, name: string): Uint8Array => {
    requireText(value, name);
    let bytes;
    try {
        bytes = base64UrlToBytes(value as string);
    } catch {
        throw invalid(`${name} is not base64url`);
    }
    if (bytes.length === 0) {
        throw invalid(`${name} is not base64url`);
    }
    return bytes;
};

const requireRpId = (value: unknown, name: string) => {
    requireText(value, name);
    if (value !== PASSKEY_RP_ID) {
        throw invalid(`${name} is not ${PASSKEY_RP_ID}`);
    }
};

// The ids of the "public-key" entries (entries of another type are ignored, as WebAuthn does)
const validateDescriptors = (value: unknown, name: string): string[] => {
    if (value === undefined || value === null) {
        return [];
    }
    if (!Array.isArray(value)) {
        throw invalid(`${name} is not a list`);
    }
    const ids: string[] = [];
    value.forEach((entry) => {
        if (!isObject(entry)) {
            throw invalid(`${name} has an entry that is not an object`);
        }
        if (entry.type !== 'public-key') {
            return;
        }
        requireBytes(entry.id, `${name}.id`);
        ids.push(entry.id as string);
    });
    return ids;
};

const validatePrfValues = (value: unknown, name: string) => {
    if (!isObject(value)) {
        throw invalid(`${name} is not an object`);
    }
    requireBytes(value.first, `${name}.first`);
    if (value.second !== undefined && value.second !== null) {
        requireBytes(value.second, `${name}.second`);
    }
};

const isGiven = (value: unknown): boolean => {
    return value !== undefined && value !== null;
};

// allowedCredentials: the ids of allowCredentials in get; undefined in create
const validateLargeBlob = (value: unknown, allowedCredentials: string[] | undefined) => {
    if (!isGiven(value)) {
        return;
    }
    if (!isObject(value)) {
        throw invalid('extensions.largeBlob is not an object');
    }
    if (allowedCredentials === undefined) {
        if (isGiven(value.read) || isGiven(value.write)) {
            throw invalid('extensions.largeBlob.read and .write are not allowed in create');
        }
        if (isGiven(value.support) && value.support !== 'required' && value.support !== 'preferred') {
            throw invalid('extensions.largeBlob.support is not required or preferred');
        }
        return;
    }
    if (isGiven(value.support)) {
        throw invalid('extensions.largeBlob.support is not allowed in get');
    }
    if (isGiven(value.read) && typeof value.read !== 'boolean') {
        throw invalid('extensions.largeBlob.read is not true or false');
    }
    if (isGiven(value.write)) {
        if (value.read === true) {
            throw invalid('extensions.largeBlob has read and write');
        }
        if (typeof value.write !== 'string') {
            throw invalid('extensions.largeBlob.write is not base64url');
        }
        try {
            base64UrlToBytes(value.write);
        } catch {
            throw invalid('extensions.largeBlob.write is not base64url');
        }
        if (allowedCredentials.length !== 1) {
            throw invalid('extensions.largeBlob.write needs allowCredentials with one credential');
        }
    }
};

const validateExtensions = (value: unknown, allowedCredentials: string[] | undefined) => {
    if (value === undefined || value === null) {
        return;
    }
    if (!isObject(value)) {
        throw invalid('extensions is not an object');
    }
    validateLargeBlob(value.largeBlob, allowedCredentials);
    const { prf } = value;
    if (prf === undefined || prf === null) {
        return;
    }
    if (!isObject(prf)) {
        throw invalid('extensions.prf is not an object');
    }
    if (prf.eval !== undefined && prf.eval !== null) {
        validatePrfValues(prf.eval, 'extensions.prf.eval');
    }
    if (prf.evalByCredential !== undefined && prf.evalByCredential !== null) {
        if (allowedCredentials === undefined) {
            throw invalid('extensions.prf.evalByCredential is not allowed in create');
        }
        if (!isObject(prf.evalByCredential)) {
            throw invalid('extensions.prf.evalByCredential is not an object');
        }
        const entries = Object.entries(prf.evalByCredential);
        if (entries.length > 0 && allowedCredentials.length === 0) {
            throw invalid('extensions.prf.evalByCredential needs allowCredentials');
        }
        entries.forEach(([credentialId, values]) => {
            if (!allowedCredentials.includes(credentialId)) {
                throw invalid('extensions.prf.evalByCredential has a credential that is not in allowCredentials');
            }
            validatePrfValues(values, 'extensions.prf.evalByCredential');
        });
    }
};

const AUTHENTICATORS: PasskeyAuthenticators[] = ['platform', 'security-key', 'any'];

/**
 * Which kind of authenticator a create asks for: the setting when given; else 'security-key' for
 * authenticatorAttachment 'cross-platform'; else 'platform'.
 */
export const creationAuthenticators = (
    options: PasskeyCreationOptions,
    settings?: PasskeyCreateSettings | null,
): PasskeyAuthenticators => {
    if (isGiven(settings?.authenticators)) {
        if (!AUTHENTICATORS.includes(settings!.authenticators!)) {
            throw invalid('authenticators is not platform, security-key or any');
        }
        return settings!.authenticators!;
    }
    const selection = isObject(options) ? options.authenticatorSelection : undefined;
    return isObject(selection) && selection.authenticatorAttachment === 'cross-platform' ? 'security-key' : 'platform';
};

/**
 * Throws a PasskeyError when the options cannot give a passkey on both platforms:
 * INVALID_OPTIONS for options that are not well formed, NOT_SUPPORTED for what the asked kind of authenticator
 * cannot do.
 */
export const validateCreationOptions = (
    options: PasskeyCreationOptions,
    authenticators: PasskeyAuthenticators = 'platform',
) => {
    if (!isObject(options)) {
        throw invalid('The options are not an object');
    }
    if (!isObject(options.rp)) {
        throw invalid('rp is missing');
    }
    requireRpId(options.rp.id, 'rp.id');
    requireText(options.rp.name, 'rp.name');

    if (!isObject(options.user)) {
        throw invalid('user is missing');
    }
    if (requireBytes(options.user.id, 'user.id').length > USER_ID_MAX_BYTES) {
        throw invalid(`user.id is longer than ${USER_ID_MAX_BYTES} bytes`);
    }
    requireText(options.user.name, 'user.name');
    // Android needs the field; it can be an empty text
    if (typeof options.user.displayName !== 'string') {
        throw invalid('user.displayName is missing');
    }

    requireBytes(options.challenge, 'challenge');

    if (!Array.isArray(options.pubKeyCredParams) || options.pubKeyCredParams.length === 0) {
        throw invalid('pubKeyCredParams is missing');
    }
    // Apple platform passkeys are ES256 only. A security key takes the algorithms of the list.
    const algorithms = options.pubKeyCredParams
        .filter((param) => isObject(param) && param.type === 'public-key' && typeof param.alg === 'number')
        .map((param) => param.alg);
    if (authenticators === 'platform' ? !algorithms.includes(ES256) : algorithms.length === 0) {
        throw new PasskeyError(
            PasskeyErrors.NOT_SUPPORTED,
            authenticators === 'platform'
                ? 'pubKeyCredParams has no ES256 (-7)'
                : 'pubKeyCredParams has no public-key algorithm',
        );
    }

    if (isGiven(options.authenticatorSelection) && !isObject(options.authenticatorSelection)) {
        throw invalid('authenticatorSelection is not an object');
    }

    validateDescriptors(options.excludeCredentials, 'excludeCredentials');
    validateExtensions(options.extensions, undefined);
};

/**
 * Throws a PasskeyError (INVALID_OPTIONS) when the options are not well formed.
 */
export const validateRequestOptions = (options: PasskeyRequestOptions) => {
    if (!isObject(options)) {
        throw invalid('The options are not an object');
    }
    requireRpId(options.rpId, 'rpId');
    requireBytes(options.challenge, 'challenge');
    const allowed = validateDescriptors(options.allowCredentials, 'allowCredentials');
    validateExtensions(options.extensions, allowed);
};

/* Native ==================================================================== */
// Looked up at each call: React Native makes a native module at the first look-up, so a look-up at import would
// make it at start-up. An older app binary (a newer JS bundle over the air) has no PasskeyModule.
const getNativeModule = (): any => {
    return NativeModules.PasskeyModule;
};

const IOS_AUTHORIZATION_ERROR = 'com.apple.AuthenticationServices.AuthorizationError';

// Values only the module gives; no error of the OS has them, so no rule may change them.
const MODULE_DECIDED = [PasskeyErrors.TIMED_OUT, PasskeyErrors.IN_PROGRESS];

const nativeText = (native: PasskeyNativeError): string => {
    return [
        native.description,
        native.failureReason,
        native.underlying?.description,
        native.underlying?.failureReason,
        native.message,
    ]
        .filter((part) => typeof part === 'string')
        .join(' ')
        .toLowerCase();
};

/**
 * The error value for an error of the OS. The native module gives a value (nativeCode) and the raw values it made
 * that value from. This function has the last word: a rule here corrects the native value, so that a mapping
 * that the OS changes (the text of an error, a new code) can be put right with an over-the-air update.
 * Without a rule that fits, the native value stays.
 */
export const errorCodeFromNative = (
    nativeCode: PasskeyErrors,
    native?: PasskeyNativeError | null,
    operation?: 'create' | 'get',
): PasskeyErrors => {
    if (!isObject(native)) {
        return nativeCode;
    }
    // The module itself ended the request (the time limit, Passkey.cancel): that value stays. The raw values are
    // then the answer of the OS to the close ("canceled", sometimes with a failure reason), not the cause.
    if (MODULE_DECIDED.includes(nativeCode) || native.endedBy === 'module') {
        return nativeCode;
    }
    const text = nativeText(native);

    if (native.platform === 'ios' && native.domain === IOS_AUTHORIZATION_ERROR) {
        // iOS has no own code for these: canceled (1001) and failed (1004).
        // "No passkey" (a get) is 1001 with a failure reason, in the language of the device ("Geen inloggegevens
        // beschikbaar." in Dutch); a user who closes the sheet gives 1001 without one. So: the failure reason,
        // not its text.
        if (native.code === 1001) {
            const hasReason = typeof native.failureReason === 'string' && native.failureReason.length > 0;
            if ((operation === 'get' && hasReason) || text.includes('no credentials available')) {
                return PasskeyErrors.NO_CREDENTIAL;
            }
        }
        if (native.code === 1004 && text.includes('unable to verify webcredentials association')) {
            return PasskeyErrors.DOMAIN_CHECK_PENDING;
        }
        if (native.code === 1004 && text.includes('not associated with domain')) {
            return PasskeyErrors.DOMAIN_NOT_ASSOCIATED;
        }
    }

    if (native.platform === 'android' && typeof native.type === 'string') {
        // Google Play services: a domain it cannot match with the app, as a DataError
        if (native.type.endsWith('.TYPE_DATA_ERROR') && text.includes('rp id cannot be validated')) {
            return PasskeyErrors.DOMAIN_NOT_ASSOCIATED;
        }
    }

    return nativeCode;
};

const nativeValues = (error: any): PasskeyNativeError | undefined => {
    const values = error?.userInfo;
    if (!isObject(values) || (values.platform !== 'ios' && values.platform !== 'android')) {
        return undefined;
    }
    return values as PasskeyNativeError;
};

const normalizeError = (error: any, operation: 'create' | 'get'): PasskeyError => {
    if (error instanceof PasskeyError) {
        return error;
    }
    const native = nativeValues(error);
    const nativeCode = Object.values(PasskeyErrors).includes(error?.code) ? error.code : PasskeyErrors.FAILED;
    return new PasskeyError(
        errorCodeFromNative(nativeCode, native, operation),
        typeof error?.message === 'string' ? error.message : undefined,
        native,
    );
};

// The settings both calls share, checked. Only values that are given go to native.
const commonSettings = (settings?: PasskeyCommonSettings | null): Record<string, unknown> => {
    const out: Record<string, unknown> = {};
    if (isGiven(settings?.timeoutMs)) {
        const { timeoutMs } = settings!;
        if (typeof timeoutMs !== 'number' || !Number.isFinite(timeoutMs) || timeoutMs <= 0) {
            throw invalid('timeoutMs is not a number above 0');
        }
        // 1 ms to 24 hours: a value below 1 must not become 0 ("no limit" for native), and a very large one must
        // not overflow the timer of the OS
        out.timeoutMs = Math.min(Math.max(Math.round(timeoutMs), 1), PASSKEY_MAX_TIMEOUT_MS);
    }
    if (isGiven(settings?.forceTimeout)) {
        if (typeof settings!.forceTimeout !== 'boolean') {
            throw invalid('forceTimeout is not a boolean');
        }
        out.forceTimeout = settings!.forceTimeout;
    }
    if (isGiven(settings?.unsupportedExtensions)) {
        const { unsupportedExtensions } = settings!;
        if (unsupportedExtensions !== 'fail' && unsupportedExtensions !== 'skip') {
            throw invalid('unsupportedExtensions is not fail or skip');
        }
        out.unsupportedExtensions = unsupportedExtensions;
    }
    return out;
};

// The request as the native modules get it. Android reads the kind of authenticator from
// authenticatorSelection.authenticatorAttachment (iOS from the settings): set it to what was asked.
const creationRequest = (options: PasskeyCreationOptions, authenticators: PasskeyAuthenticators): string => {
    const selection: Record<string, unknown> = { ...(options.authenticatorSelection ?? {}) };
    if (authenticators === 'any') {
        delete selection.authenticatorAttachment;
    } else {
        selection.authenticatorAttachment = authenticators === 'platform' ? 'platform' : 'cross-platform';
    }
    return JSON.stringify({ ...options, authenticatorSelection: selection });
};

const isText = (value: unknown): boolean => {
    return typeof value === 'string' && value.length > 0;
};

// The native result is a JSON text. A result without the parts a server needs is FAILED, never passed on.
const parseResponse = (json: unknown, parts: string[]): any => {
    let response;
    try {
        response = JSON.parse(json as string);
    } catch {
        throw new PasskeyError(PasskeyErrors.FAILED, 'The passkey response is not JSON');
    }
    if (!isObject(response) || !isText(response.id) || !isObject(response.response)) {
        throw new PasskeyError(PasskeyErrors.FAILED, 'The passkey response is not complete');
    }
    const inner = response.response as Record<string, unknown>;
    if (parts.some((part) => !isText(inner[part]))) {
        throw new PasskeyError(PasskeyErrors.FAILED, 'The passkey response is not complete');
    }
    if (!isText(response.rawId)) {
        response.rawId = response.id;
    }
    if (!isText(response.type)) {
        response.type = 'public-key';
    }
    if (!isObject(response.clientExtensionResults)) {
        response.clientExtensionResults = {};
    }
    return response;
};

/* Lib ==================================================================== */
export const Passkey = {
    /**
     * Passkeys can be used: iOS 16 and later; Android 9 and later with a passkey provider.
     * Never rejects.
     */
    isSupported: async (): Promise<boolean> => {
        try {
            const nativeModule = getNativeModule();
            if (!nativeModule) {
                return false;
            }
            return (await nativeModule.isSupported()) === true;
        } catch {
            return false;
        }
    },

    /**
     * The PRF extension can be asked for: iOS 18 and later. On Android the passkey provider decides, so true
     * there means "ask": the answer is clientExtensionResults.prf of the result.
     * Never rejects.
     */
    isPrfSupported: async (): Promise<boolean> => {
        try {
            const nativeModule = getNativeModule();
            if (!nativeModule) {
                return false;
            }
            return (await nativeModule.isPrfSupported()) === true;
        } catch {
            return false;
        }
    },

    /**
     * The largeBlob extension (data kept with the passkey) can be asked for: iOS 17 and later. On Android the
     * passkey provider decides, so true there means "ask".
     * Never rejects.
     */
    isLargeBlobSupported: async (): Promise<boolean> => {
        try {
            const nativeModule = getNativeModule();
            if (!nativeModule || typeof nativeModule.isLargeBlobSupported !== 'function') {
                return false;
            }
            return (await nativeModule.isLargeBlobSupported()) === true;
        } catch {
            return false;
        }
    },

    /**
     * End the open create or get. That call then rejects with CANCELLED. The result says what was done
     * (PasskeyCancelResults):
     *   ENDED         the system closes its sheet; the call rejects also when the system does not answer (the
     *                 module ends the request itself after a short time)
     *   CANNOT_CLOSE  Android 9 to 13: a request is open, and the app cannot close its sheet (Google Play
     *                 services). The request stays open until the user ends the sheet.
     *   FORCED        Android 9 to 13 with { force: true }: the call is rejected now and the next request can
     *                 start. The sheet stays on the screen; what the user does in it after this is lost. For a
     *                 request that never answers.
     *   NOTHING_OPEN  no request is open
     *   FAILED        the call failed: whether a request is open is not known
     * Never rejects.
     * Android: while the sheet is open React Native runs no JS timers, so call this from an event, or give the
     * request a time limit (timeoutMs, forceTimeout).
     */
    cancel: async (options?: PasskeyCancelOptions | null): Promise<PasskeyCancelResults> => {
        let nativeModule;
        try {
            nativeModule = getNativeModule();
        } catch {
            nativeModule = undefined;
        }
        if (!nativeModule) {
            return PasskeyCancelResults.NOTHING_OPEN;
        }
        try {
            const result = await nativeModule.cancel({ force: options?.force === true });
            if (Object.values(PasskeyCancelResults).includes(result) && result !== PasskeyCancelResults.FAILED) {
                return result;
            }
        } catch {
            // FAILED below
        }
        return PasskeyCancelResults.FAILED;
    },

    /**
     * Make a passkey. Shows the system sheet. Rejects with a PasskeyError.
     */
    create: async (
        options: PasskeyCreationOptions,
        settings: PasskeyCreateSettings = {},
    ): Promise<PasskeyRegistrationResponse> => {
        const authenticators = creationAuthenticators(options, settings);
        validateCreationOptions(options, authenticators);
        const common = commonSettings(settings);

        const nativeModule = getNativeModule();
        if (!nativeModule) {
            throw new PasskeyError(PasskeyErrors.NOT_SUPPORTED, 'This app version has no passkey module');
        }

        let result;
        try {
            result = await nativeModule.create(creationRequest(options, authenticators), {
                authenticators,
                ...common,
            });
        } catch (error) {
            throw normalizeError(error, 'create');
        }
        return parseResponse(result, ['clientDataJSON', 'attestationObject']);
    },

    /**
     * Sign a challenge with a passkey. Shows the system sheet. Rejects with a PasskeyError.
     */
    get: async (
        options: PasskeyRequestOptions,
        settings: PasskeyGetSettings = {},
    ): Promise<PasskeyAuthenticationResponse> => {
        validateRequestOptions(options);
        const authenticators = settings?.authenticators ?? 'platform';
        if (!AUTHENTICATORS.includes(authenticators)) {
            throw invalid('authenticators is not platform, security-key or any');
        }
        const common = commonSettings(settings);

        const nativeModule = getNativeModule();
        if (!nativeModule) {
            throw new PasskeyError(PasskeyErrors.NOT_SUPPORTED, 'This app version has no passkey module');
        }

        let result;
        try {
            result = await nativeModule.get(JSON.stringify(options), {
                authenticators,
                preferImmediatelyAvailable: settings?.preferImmediatelyAvailableCredentials === true,
                ...common,
            });
        } catch (error) {
            throw normalizeError(error, 'get');
        }
        return parseResponse(result, ['clientDataJSON', 'authenticatorData', 'signature']);
    },
};
