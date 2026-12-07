/**
 * Feature test: Passkeys (issue 745). The test values and the requests of the page.
 *
 * Only values and functions: nothing here runs at import, and nothing here calls the native module. The page
 * gives these requests to `Passkey` of `@common/libs/passkey`.
 *
 * The page works on a test passkey of its own:
 * - the relying party is the one of the app (`PASSKEY_RP_ID`); the layer refuses every other one;
 * - the user is fixed (id, name, display name), so a second "create" in the same passkey provider takes the
 *   place of the first test passkey, and the test passkey can be told from every other passkey;
 * - each request gets a new random challenge, made on the phone with the random source of the app
 *   (`crypto.getRandomValues`, which `global.ts` sets to the native secure generator). No server is asked.
 * - PRF: `create` only asks whether the new passkey can do PRF (`prf: {}`). No request of this page asks a PRF
 *   output: that is a key value, and this page shows no key.
 */
import {
    Base64UrlString,
    PASSKEY_RP_ID,
    PasskeyAuthenticators,
    PasskeyCommonSettings,
    PasskeyCreationOptions,
    PasskeyExtensionsInput,
    PasskeyRequestOptions,
    base64UrlToBytes,
    bytesToBase64Url,
} from '@common/libs/passkey';

/* Test values ==================================================================== */
export const TEST_RP_NAME = 'Xaman';
// the user handle of the test passkey: base64url of TEST_USER_ID_TEXT (the test of the page checks that)
export const TEST_USER_ID_TEXT = 'xaman-feature-test-passkey';
export const TEST_USER_ID: Base64UrlString = 'eGFtYW4tZmVhdHVyZS10ZXN0LXBhc3NrZXk';
export const TEST_USER_NAME = 'Xaman feature test (not an account)';
export const TEST_USER_DISPLAY_NAME = 'Test passkey';
// what "large blob write" writes
export const TEST_BLOB_TEXT = 'Xaman feature test: large blob';

export const CHALLENGE_BYTES = 32;
export const CREDENTIAL_ID_BYTES = 32;
// the time limit of a request, when the tester asks for one (a native timer)
export const TIME_LIMIT_MS = 10000;
// "sign in, then cancel()": the time between the two calls (a JS timer)
export const CANCEL_DELAY_MS = 5000;

const ES256 = -7;

/* Choices of the tester ==================================================================== */
// 'limit': the time limit alone; 'forced': with forceTimeout (Android 9 to 13: the request ends, the sheet stays)
export type TimeLimit = 'none' | 'limit' | 'forced';
export type LargeBlobAtCreate = 'preferred' | 'required' | 'none';

export interface Choices {
    authenticators: PasskeyAuthenticators;
    timeLimit: TimeLimit;
    largeBlob: LargeBlobAtCreate;
    // create: ask whether the new passkey can do PRF
    prf: boolean;
    // unsupportedExtensions 'skip' (iOS)
    skipUnsupported: boolean;
}

export const AUTHENTICATORS: PasskeyAuthenticators[] = ['platform', 'security-key', 'any'];
export const TIME_LIMITS: TimeLimit[] = ['none', 'limit', 'forced'];
export const LARGE_BLOB_AT_CREATE: LargeBlobAtCreate[] = ['preferred', 'required', 'none'];

export const DEFAULT_CHOICES: Choices = {
    authenticators: 'platform',
    timeLimit: 'none',
    // 'preferred' never stops a request: an authenticator that cannot hold a blob makes the passkey without it
    largeBlob: 'preferred',
    // off: on an OS version without PRF a request with it ends before the sheet (PRF_NOT_SUPPORTED)
    prf: false,
    skipUnsupported: false,
};

/** the value after `value` in the list; after the last one, the first */
export const nextOf = <T>(list: T[], value: T): T => list[(list.indexOf(value) + 1) % list.length];

/* Bytes and text ==================================================================== */
/** the bytes of a text that has ASCII characters only (the test texts) */
export const asciiBytes = (text: string): Uint8Array => Uint8Array.from(text, (character) => character.charCodeAt(0));

/** the UTF-8 text of the bytes; `undefined` when the bytes are not UTF-8 text */
export const bytesToText = (bytes: Uint8Array): string | undefined => {
    try {
        return decodeURIComponent(Array.from(bytes, (byte) => `%${byte.toString(16).padStart(2, '0')}`).join(''));
    } catch {
        return undefined;
    }
};

export const textToBase64Url = (text: string): Base64UrlString => bytesToBase64Url(asciiBytes(text));

/**
 * New random bytes as base64url, from the random source of the app. Throws when that source is not there:
 * there is no other source.
 */
export const randomBase64Url = (length: number): Base64UrlString => {
    const source = (globalThis as any).crypto;
    if (!source || typeof source.getRandomValues !== 'function') {
        throw new Error('crypto.getRandomValues is not there: no challenge was made');
    }
    const bytes = new Uint8Array(length);
    source.getRandomValues(bytes);
    return bytesToBase64Url(bytes);
};

/* Requests ==================================================================== */
/** the settings that `create` and `get` share, from the choices of the tester */
export const commonSettings = (choices: Choices): PasskeyCommonSettings => {
    const settings: PasskeyCommonSettings = { authenticators: choices.authenticators };
    if (choices.timeLimit !== 'none') {
        settings.timeoutMs = TIME_LIMIT_MS;
    }
    if (choices.timeLimit === 'forced') {
        settings.forceTimeout = true;
    }
    if (choices.skipUnsupported) {
        settings.unsupportedExtensions = 'skip';
    }
    return settings;
};

/**
 * @param excludeId `excludeCredentials` with this credential id (the test passkey that exists)
 */
export const creationOptions = (
    challenge: Base64UrlString,
    choices: Choices,
    excludeId?: Base64UrlString,
): PasskeyCreationOptions => {
    const options: PasskeyCreationOptions = {
        rp: { id: PASSKEY_RP_ID, name: TEST_RP_NAME },
        user: { id: TEST_USER_ID, name: TEST_USER_NAME, displayName: TEST_USER_DISPLAY_NAME },
        challenge,
        pubKeyCredParams: [{ type: 'public-key', alg: ES256 }],
        authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
        attestation: 'none',
    };
    if (excludeId) {
        options.excludeCredentials = [{ type: 'public-key', id: excludeId }];
    }
    const extensions: PasskeyExtensionsInput = {};
    if (choices.prf) {
        extensions.prf = {};
    }
    if (choices.largeBlob !== 'none') {
        extensions.largeBlob = { support: choices.largeBlob };
    }
    if (Object.keys(extensions).length > 0) {
        options.extensions = extensions;
    }
    return options;
};

/**
 * @param allowId `allowCredentials` with this one credential id; without it the system offers every passkey
 * of the relying party
 */
export const requestOptions = (
    challenge: Base64UrlString,
    allowId?: Base64UrlString,
    extensions?: PasskeyExtensionsInput,
): PasskeyRequestOptions => {
    const options: PasskeyRequestOptions = { rpId: PASSKEY_RP_ID, challenge, userVerification: 'required' };
    if (allowId) {
        options.allowCredentials = [{ type: 'public-key', id: allowId }];
    }
    if (extensions) {
        options.extensions = extensions;
    }
    return options;
};

/* Results ==================================================================== */
export interface ClientData {
    type?: unknown;
    challenge?: unknown;
    origin?: unknown;
}

/** `response.clientDataJSON` of a result as an object; `undefined` when it can not be read */
export const clientDataOf = (result: any): ClientData | undefined => {
    try {
        const text = bytesToText(base64UrlToBytes(result.response.clientDataJSON));
        const data = text === undefined ? undefined : JSON.parse(text);
        return typeof data === 'object' && data !== null ? data : undefined;
    } catch {
        return undefined;
    }
};

/**
 * A result of `get` is of the test passkey: it has the user handle of the test user, or the request asked for
 * the test passkey by its id (`allowedId`, a security key gives no user handle then) and that id answered.
 * The page shows no result of another passkey.
 */
export const isTestPasskeyResult = (result: any, allowedId?: Base64UrlString): boolean => {
    if (typeof result !== 'object' || result === null || typeof result.id !== 'string' || !result.id) {
        return false;
    }
    if (result.response?.userHandle === TEST_USER_ID) {
        return true;
    }
    return !!allowedId && result.id === allowedId && !result.response?.userHandle;
};
