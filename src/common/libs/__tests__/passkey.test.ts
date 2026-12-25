import crypto from 'crypto';
import { NativeModules } from 'react-native';

import {
    Passkey,
    PasskeyError,
    PasskeyErrors,
    PasskeyCreationOptions,
    PasskeyRequestOptions,
    PasskeyNativeError,
    PasskeyCancelResults,
    PASSKEY_MAX_TIMEOUT_MS,
    PASSKEY_RP_ID,
    base64UrlToBytes,
    bytesToBase64Url,
    creationAuthenticators,
    errorCodeFromNative,
} from '../passkey';

// the checks a server does, also a command line tool for a check with a real phone (docs/passkeys.md)
const { verifyRegistration, verifyAssertion } = jest.requireActual('../../../../scripts/passkey-verify.js');

/* Fixtures ==================================================================== */
const b64 = (data: Buffer | string) => Buffer.from(data).toString('base64url');

const creationOptions = (change: Partial<PasskeyCreationOptions> = {}): PasskeyCreationOptions => ({
    rp: { id: 'xaman.app', name: 'Xaman' },
    user: { id: b64('user-1'), name: 'rTestAccount', displayName: 'Test account' },
    challenge: b64(crypto.randomBytes(32)),
    pubKeyCredParams: [{ type: 'public-key', alg: -7 }],
    authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
    ...change,
});

const requestOptions = (change: Partial<PasskeyRequestOptions> = {}): PasskeyRequestOptions => ({
    rpId: 'xaman.app',
    challenge: b64(crypto.randomBytes(32)),
    userVerification: 'required',
    ...change,
});

const registrationResult = {
    id: 'AQID',
    rawId: 'AQID',
    type: 'public-key',
    authenticatorAttachment: 'platform',
    response: { clientDataJSON: 'e30', attestationObject: 'AQID', transports: ['internal', 'hybrid'] },
    clientExtensionResults: {},
};

const assertionResult = {
    id: 'AQID',
    rawId: 'AQID',
    type: 'public-key',
    response: { clientDataJSON: 'e30', authenticatorData: 'BAUG', signature: 'BwgJ', userHandle: 'AQIDBA' },
    clientExtensionResults: {},
};

const nativeError = (code: string, message?: string, userInfo?: PasskeyNativeError) =>
    Object.assign(new Error(message ?? 'native detail'), { code, userInfo });

// what the native modules got: the request (parsed) and the settings
const sentTo = (method: jest.Mock, call = 0) => ({
    request: JSON.parse(method.mock.calls[call][0]),
    settings: method.mock.calls[call][1],
});

const failureOf = async (run: () => Promise<unknown>): Promise<PasskeyError> => {
    try {
        await run();
    } catch (error) {
        return error as PasskeyError;
    }
    throw new Error('the call did not fail');
};

/* A software authenticator: what the native module gives, with real P-256 keys ====================== */
const cborHead = (major: number, length: number) => {
    if (length < 24) return Buffer.from([(major << 5) | length]);
    if (length < 256) return Buffer.from([(major << 5) | 24, length]);
    return Buffer.from([(major << 5) | 25, length >> 8, length & 0xff]);
};
const cborBytes = (data: Buffer) => Buffer.concat([cborHead(2, data.length), data]);
const cborText = (text: string) => Buffer.concat([cborHead(3, Buffer.byteLength(text)), Buffer.from(text)]);
const cborInt = (value: number) => (value >= 0 ? cborHead(0, value) : cborHead(1, -1 - value));
const cborMap = (entries: [Buffer, Buffer][]) => Buffer.concat([cborHead(5, entries.length), ...entries.flat()]);

class SoftwareAuthenticator {
    credentials = new Map<string, { privateKey: crypto.KeyObject; userId: string; prfSecret: Buffer }>();
    signCount = 0;

    private authenticatorData(rpId: string, attested?: Buffer) {
        const flags = 0x01 | 0x04 | (attested ? 0x40 : 0);
        const counter = Buffer.alloc(4);
        counter.writeUInt32BE(this.signCount);
        return Buffer.concat([
            crypto.createHash('sha256').update(rpId).digest(),
            Buffer.from([flags]),
            counter,
            attested ?? Buffer.alloc(0),
        ]);
    }

    private prf(secret: Buffer, salt?: string) {
        if (!salt) return undefined;
        const input = Buffer.concat([Buffer.from('WebAuthn PRF\0'), Buffer.from(salt, 'base64url')]);
        const hashed = crypto.createHash('sha256').update(input).digest();
        return b64(crypto.createHmac('sha256', secret).update(hashed).digest());
    }

    create = async (requestJson: string) => {
        const options = JSON.parse(requestJson);
        const { privateKey, publicKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
        const jwk = publicKey.export({ format: 'jwk' });
        const credentialId = crypto.randomBytes(20);
        const prfSecret = crypto.randomBytes(32);
        this.credentials.set(b64(credentialId), { privateKey, userId: options.user.id, prfSecret });

        const coseKey = cborMap([
            [cborInt(1), cborInt(2)],
            [cborInt(3), cborInt(-7)],
            [cborInt(-1), cborInt(1)],
            [cborInt(-2), cborBytes(Buffer.from(jwk.x!, 'base64url'))],
            [cborInt(-3), cborBytes(Buffer.from(jwk.y!, 'base64url'))],
        ]);
        const idLength = Buffer.alloc(2);
        idLength.writeUInt16BE(credentialId.length);
        const attested = Buffer.concat([Buffer.alloc(16), idLength, credentialId, coseKey]);
        const attestationObject = cborMap([
            [cborText('fmt'), cborText('none')],
            [cborText('attStmt'), cborMap([])],
            [cborText('authData'), cborBytes(this.authenticatorData(options.rp.id, attested))],
        ]);
        const clientDataJSON = JSON.stringify({
            type: 'webauthn.create',
            challenge: options.challenge,
            origin: 'https://xaman.app',
        });

        const prfInput = options.extensions?.prf;
        const prf = prfInput
            ? { enabled: true, results: prfInput.eval && { first: this.prf(prfSecret, prfInput.eval.first) } }
            : undefined;

        return JSON.stringify({
            id: b64(credentialId),
            rawId: b64(credentialId),
            type: 'public-key',
            authenticatorAttachment: 'platform',
            response: {
                clientDataJSON: b64(clientDataJSON),
                attestationObject: b64(attestationObject),
                transports: ['internal', 'hybrid'],
            },
            clientExtensionResults: prf ? { prf } : {},
        });
    };

    get = async (requestJson: string) => {
        const options = JSON.parse(requestJson);
        const allowed: string[] = (options.allowCredentials ?? []).map((entry: { id: string }) => entry.id);
        const credentialId = [...this.credentials.keys()].find((id) => allowed.length === 0 || allowed.includes(id));
        if (!credentialId) {
            throw nativeError('NO_CREDENTIAL');
        }
        const credential = this.credentials.get(credentialId)!;
        this.signCount += 1;

        const authenticatorData = this.authenticatorData(options.rpId);
        const clientDataJSON = Buffer.from(
            JSON.stringify({ type: 'webauthn.get', challenge: options.challenge, origin: 'https://xaman.app' }),
        );
        const signed = Buffer.concat([authenticatorData, crypto.createHash('sha256').update(clientDataJSON).digest()]);
        const signature = crypto.sign('sha256', signed, credential.privateKey);

        const prfInput = options.extensions?.prf;
        const salt = prfInput?.evalByCredential?.[credentialId]?.first ?? prfInput?.eval?.first;
        const first = this.prf(credential.prfSecret, salt);

        return JSON.stringify({
            id: credentialId,
            rawId: credentialId,
            type: 'public-key',
            authenticatorAttachment: 'platform',
            response: {
                clientDataJSON: b64(clientDataJSON),
                authenticatorData: b64(authenticatorData),
                signature: b64(signature),
                userHandle: credential.userId,
            },
            clientExtensionResults: first ? { prf: { results: { first } } } : {},
        });
    };
}

/* Tests ==================================================================== */
describe('Passkey', () => {
    const native = NativeModules.PasskeyModule;

    beforeEach(() => {
        NativeModules.PasskeyModule = native;
        jest.clearAllMocks();
        native.isSupported.mockResolvedValue(true);
        native.isPrfSupported.mockResolvedValue(true);
        native.isLargeBlobSupported.mockResolvedValue(true);
        native.create.mockResolvedValue(JSON.stringify(registrationResult));
        native.get.mockResolvedValue(JSON.stringify(assertionResult));
    });

    afterAll(() => {
        NativeModules.PasskeyModule = native;
    });

    it('is for xaman.app only', () => {
        expect(PASSKEY_RP_ID).toBe('xaman.app');
    });

    describe('base64url', () => {
        it('encodes without padding, with the URL-safe characters', () => {
            expect(bytesToBase64Url([])).toBe('');
            expect(bytesToBase64Url([0])).toBe('AA');
            expect(bytesToBase64Url([0, 1])).toBe('AAE');
            expect(bytesToBase64Url([0, 1, 2])).toBe('AAEC');
            expect(bytesToBase64Url([0xfb, 0xff, 0xbf])).toBe('-_-_');
            expect(bytesToBase64Url(new Uint8Array([0xff]))).toBe('_w');
        });

        it('decodes', () => {
            expect(Array.from(base64UrlToBytes(''))).toEqual([]);
            expect(Array.from(base64UrlToBytes('AA'))).toEqual([0]);
            expect(Array.from(base64UrlToBytes('AAE'))).toEqual([0, 1]);
            expect(Array.from(base64UrlToBytes('-_-_'))).toEqual([0xfb, 0xff, 0xbf]);
        });

        it('gives the same as Node for every length', () => {
            for (let length = 0; length < 70; length++) {
                const data = crypto.randomBytes(length);
                const text = bytesToBase64Url(data);
                expect(text).toBe(data.toString('base64url'));
                expect(Buffer.from(base64UrlToBytes(text)).equals(data)).toBe(true);
            }
        });

        it('refuses any other text', () => {
            ['+/+/', 'AA==', 'AA E', 'AAECA', 'é', 12 as any, undefined as any].forEach((value) => {
                expect(() => base64UrlToBytes(value)).toThrow(PasskeyError);
            });
        });
    });

    describe('dormant', () => {
        it('does not look up the native module at import', () => {
            const lookUps = jest.fn(() => native);
            Object.defineProperty(NativeModules, 'PasskeyModule', { configurable: true, get: lookUps, set: () => {} });
            try {
                jest.isolateModules(() => {
                    // eslint-disable-next-line global-require
                    const isolated = require('../passkey');
                    expect(isolated.Passkey).toBeDefined();
                });
                expect(lookUps).not.toHaveBeenCalled();
            } finally {
                Object.defineProperty(NativeModules, 'PasskeyModule', {
                    configurable: true,
                    writable: true,
                    enumerable: true,
                    value: native,
                });
            }
        });

        it('calls nothing native for options that are not valid', async () => {
            await failureOf(() => Passkey.create({} as any));
            await failureOf(() => Passkey.get({} as any));
            expect(native.isSupported).not.toHaveBeenCalled();
            expect(native.create).not.toHaveBeenCalled();
            expect(native.get).not.toHaveBeenCalled();
        });
    });

    describe('isSupported / isPrfSupported / isLargeBlobSupported', () => {
        it('gives the native answer', async () => {
            expect(await Passkey.isSupported()).toBe(true);
            expect(await Passkey.isPrfSupported()).toBe(true);
            expect(await Passkey.isLargeBlobSupported()).toBe(true);
            native.isSupported.mockResolvedValue(false);
            native.isPrfSupported.mockResolvedValue(false);
            native.isLargeBlobSupported.mockResolvedValue(false);
            expect(await Passkey.isSupported()).toBe(false);
            expect(await Passkey.isPrfSupported()).toBe(false);
            expect(await Passkey.isLargeBlobSupported()).toBe(false);
        });

        it('is false, and does not reject, in an app binary without the module', async () => {
            NativeModules.PasskeyModule = undefined;
            expect(await Passkey.isSupported()).toBe(false);
            expect(await Passkey.isPrfSupported()).toBe(false);
            expect(await Passkey.isLargeBlobSupported()).toBe(false);
        });

        it('is false for largeBlob in an app binary whose module does not have the method', async () => {
            NativeModules.PasskeyModule = { ...native, isLargeBlobSupported: undefined };
            expect(await Passkey.isLargeBlobSupported()).toBe(false);
        });

        it('is false, and does not reject, when the native call fails or gives something else', async () => {
            native.isSupported.mockRejectedValue(new Error('boom'));
            native.isPrfSupported.mockRejectedValue(new Error('boom'));
            native.isLargeBlobSupported.mockRejectedValue(new Error('boom'));
            expect(await Passkey.isSupported()).toBe(false);
            expect(await Passkey.isPrfSupported()).toBe(false);
            expect(await Passkey.isLargeBlobSupported()).toBe(false);
            native.isSupported.mockResolvedValue('yes');
            native.isPrfSupported.mockResolvedValue(1);
            native.isLargeBlobSupported.mockResolvedValue({});
            expect(await Passkey.isSupported()).toBe(false);
            expect(await Passkey.isPrfSupported()).toBe(false);
            expect(await Passkey.isLargeBlobSupported()).toBe(false);
        });
    });

    describe('create', () => {
        it('sends the options as WebAuthn JSON and gives the parsed result', async () => {
            const options = creationOptions({
                excludeCredentials: [{ type: 'public-key', id: 'AQID' }],
                extensions: { prf: { eval: { first: 'AQ' } } },
            });
            const result = await Passkey.create(options);

            expect(native.create).toHaveBeenCalledTimes(1);
            expect(native.create.mock.calls[0]).toHaveLength(2);
            // the request is the options, with the kind of authenticator made explicit (platform: the default)
            expect(sentTo(native.create).request).toEqual({
                ...options,
                authenticatorSelection: { ...options.authenticatorSelection, authenticatorAttachment: 'platform' },
            });
            expect(sentTo(native.create).settings).toEqual({ authenticators: 'platform' });
            expect(result).toEqual(registrationResult);
        });

        it('does not change the options object it was given', async () => {
            const options = creationOptions();
            const before = JSON.stringify(options);
            await Passkey.create(options, { authenticators: 'security-key' });
            expect(JSON.stringify(options)).toBe(before);
        });

        it('rejects with NOT_SUPPORTED in an app binary without the module', async () => {
            NativeModules.PasskeyModule = undefined;
            const error = await failureOf(() => Passkey.create(creationOptions()));
            expect(error).toBeInstanceOf(PasskeyError);
            expect(error.code).toBe(PasskeyErrors.NOT_SUPPORTED);
        });

        it('gives every native error value as a PasskeyError', async () => {
            for (const code of Object.values(PasskeyErrors)) {
                native.create.mockRejectedValueOnce(nativeError(code, `detail of ${code}`));
                // eslint-disable-next-line no-await-in-loop
                const error = await failureOf(() => Passkey.create(creationOptions()));
                expect(error).toBeInstanceOf(PasskeyError);
                expect(error.code).toBe(code);
                expect(error.message).toBe(`detail of ${code}`);
            }
        });

        it('gives FAILED for an error value it does not know', async () => {
            native.create.mockRejectedValueOnce(nativeError('E_SOMETHING_NEW'));
            expect((await failureOf(() => Passkey.create(creationOptions()))).code).toBe(PasskeyErrors.FAILED);
            native.create.mockRejectedValueOnce(undefined);
            expect((await failureOf(() => Passkey.create(creationOptions()))).code).toBe(PasskeyErrors.FAILED);
        });

        it('gives FAILED for a result that is not a complete registration', async () => {
            const results = [
                undefined,
                'not json',
                '[]',
                JSON.stringify({ ...registrationResult, id: '' }),
                JSON.stringify({ ...registrationResult, response: undefined }),
                JSON.stringify({ ...registrationResult, response: { clientDataJSON: 'e30' } }),
                JSON.stringify({ ...registrationResult, response: { attestationObject: 'AQID' } }),
                // an assertion is not a registration
                JSON.stringify(assertionResult),
            ];
            for (const result of results) {
                native.create.mockResolvedValueOnce(result);
                // eslint-disable-next-line no-await-in-loop
                expect((await failureOf(() => Passkey.create(creationOptions()))).code).toBe(PasskeyErrors.FAILED);
            }
        });

        it('fills in the parts of the result a provider may leave out', async () => {
            native.create.mockResolvedValueOnce(JSON.stringify({ id: 'AQID', response: registrationResult.response }));
            const result = await Passkey.create(creationOptions());
            expect(result.rawId).toBe('AQID');
            expect(result.type).toBe('public-key');
            expect(result.clientExtensionResults).toEqual({});
        });

        const invalid: [string, any][] = [
            ['no options', undefined],
            ['a list', []],
            ['no rp', creationOptions({ rp: undefined as any })],
            ['no rp.id', creationOptions({ rp: { name: 'Xaman' } as any })],
            ['another domain', creationOptions({ rp: { id: 'xumm.app', name: 'Xaman' } })],
            ['a subdomain', creationOptions({ rp: { id: 'www.xaman.app', name: 'Xaman' } })],
            ['no rp.name', creationOptions({ rp: { id: 'xaman.app' } as any })],
            ['no user', creationOptions({ user: undefined as any })],
            ['no user.id', creationOptions({ user: { name: 'r', displayName: '' } as any })],
            ['user.id not base64url', creationOptions({ user: { id: 'AQ==', name: 'r', displayName: '' } })],
            [
                'user.id longer than 64 bytes',
                creationOptions({ user: { id: b64(Buffer.alloc(65, 1)), name: 'r', displayName: '' } }),
            ],
            ['no user.name', creationOptions({ user: { id: 'AQ', displayName: '' } as any })],
            ['no user.displayName', creationOptions({ user: { id: 'AQ', name: 'r' } as any })],
            ['no challenge', creationOptions({ challenge: undefined as any })],
            ['challenge in plain base64', creationOptions({ challenge: 'a+b/' })],
            ['challenge with padding', creationOptions({ challenge: 'AAECAw==' })],
            ['challenge a number', creationOptions({ challenge: 12 as any })],
            ['no pubKeyCredParams', creationOptions({ pubKeyCredParams: undefined as any })],
            ['empty pubKeyCredParams', creationOptions({ pubKeyCredParams: [] })],
            ['authenticatorSelection a text', creationOptions({ authenticatorSelection: 'platform' as any })],
            ['excludeCredentials an object', creationOptions({ excludeCredentials: { id: 'AQID' } as any })],
            ['excludeCredentials entry a text', creationOptions({ excludeCredentials: ['AQID'] as any })],
            [
                'excludeCredentials id not base64url',
                creationOptions({ excludeCredentials: [{ type: 'public-key', id: 'A Q' }] }),
            ],
            ['extensions a list', creationOptions({ extensions: ['prf'] as any })],
            ['prf a text', creationOptions({ extensions: { prf: 'yes' as any } })],
            ['prf eval without first', creationOptions({ extensions: { prf: { eval: { second: 'AQ' } as any } } })],
            ['prf eval first not base64url', creationOptions({ extensions: { prf: { eval: { first: '=' } } } })],
            [
                'prf eval second not base64url',
                creationOptions({ extensions: { prf: { eval: { first: 'AQ', second: '=' } } } }),
            ],
            [
                'prf evalByCredential in create',
                creationOptions({ extensions: { prf: { evalByCredential: { AQID: { first: 'AQ' } } } } }),
            ],
        ];

        it.each(invalid)('rejects with INVALID_OPTIONS and shows no sheet: %s', async (_name, options) => {
            const error = await failureOf(() => Passkey.create(options));
            expect(error).toBeInstanceOf(PasskeyError);
            expect(error.code).toBe(PasskeyErrors.INVALID_OPTIONS);
            expect(native.create).not.toHaveBeenCalled();
        });

        it('rejects with NOT_SUPPORTED what a platform passkey cannot do', async () => {
            const noEs256 = creationOptions({ pubKeyCredParams: [{ type: 'public-key', alg: -257 }] });
            expect((await failureOf(() => Passkey.create(noEs256))).code).toBe(PasskeyErrors.NOT_SUPPORTED);
            const forced = () => Passkey.create(noEs256, { authenticators: 'platform' });
            expect((await failureOf(forced)).code).toBe(PasskeyErrors.NOT_SUPPORTED);
            expect(native.create).not.toHaveBeenCalled();
        });

        it('accepts a PRF support check without values, and entries of another credential type', async () => {
            await Passkey.create(
                creationOptions({
                    extensions: { prf: {} },
                    excludeCredentials: [{ type: 'other', id: 'not base64url, and ignored' } as any],
                }),
            );
            expect(native.create).toHaveBeenCalledTimes(1);
        });
    });

    describe('get', () => {
        it('sends the options as WebAuthn JSON and gives the parsed result', async () => {
            const options = requestOptions({
                allowCredentials: [{ type: 'public-key', id: 'AQID' }],
                extensions: { prf: { eval: { first: 'AQ' }, evalByCredential: { AQID: { first: 'Ag' } } } },
            });
            const result = await Passkey.get(options);

            expect(native.get).toHaveBeenCalledTimes(1);
            expect(sentTo(native.get).request).toEqual(options);
            expect(sentTo(native.get).settings).toEqual({
                authenticators: 'platform',
                preferImmediatelyAvailable: false,
            });
            expect(result).toEqual(assertionResult);
        });

        it('passes preferImmediatelyAvailableCredentials', async () => {
            await Passkey.get(requestOptions(), { preferImmediatelyAvailableCredentials: true });
            expect(sentTo(native.get, 0).settings.preferImmediatelyAvailable).toBe(true);
            await Passkey.get(requestOptions(), { preferImmediatelyAvailableCredentials: 'yes' as any });
            expect(sentTo(native.get, 1).settings.preferImmediatelyAvailable).toBe(false);
            await Passkey.get(requestOptions(), null as any);
            expect(sentTo(native.get, 2).settings).toEqual({
                authenticators: 'platform',
                preferImmediatelyAvailable: false,
            });
        });

        it('passes the kind of authenticator, platform by default', async () => {
            await Passkey.get(requestOptions(), { authenticators: 'security-key' });
            expect(sentTo(native.get, 0).settings.authenticators).toBe('security-key');
            await Passkey.get(requestOptions(), { authenticators: 'any' });
            expect(sentTo(native.get, 1).settings.authenticators).toBe('any');

            const error = await failureOf(() => Passkey.get(requestOptions(), { authenticators: 'usb' as any }));
            expect(error.code).toBe(PasskeyErrors.INVALID_OPTIONS);
            expect(native.get).toHaveBeenCalledTimes(2);
        });

        it('rejects with NOT_SUPPORTED in an app binary without the module', async () => {
            NativeModules.PasskeyModule = undefined;
            expect((await failureOf(() => Passkey.get(requestOptions()))).code).toBe(PasskeyErrors.NOT_SUPPORTED);
        });

        it('gives every native error value as a PasskeyError', async () => {
            for (const code of Object.values(PasskeyErrors)) {
                native.get.mockRejectedValueOnce(nativeError(code));
                // eslint-disable-next-line no-await-in-loop
                expect((await failureOf(() => Passkey.get(requestOptions()))).code).toBe(code);
            }
            native.get.mockRejectedValueOnce(nativeError('E_SOMETHING_NEW'));
            expect((await failureOf(() => Passkey.get(requestOptions()))).code).toBe(PasskeyErrors.FAILED);
        });

        it('gives FAILED for a result that is not a complete assertion', async () => {
            const results = [
                'not json',
                JSON.stringify({ ...assertionResult, response: { ...assertionResult.response, signature: '' } }),
                JSON.stringify({ ...assertionResult, response: { clientDataJSON: 'e30', signature: 'BwgJ' } }),
                // a registration is not an assertion
                JSON.stringify(registrationResult),
            ];
            for (const result of results) {
                native.get.mockResolvedValueOnce(result);
                // eslint-disable-next-line no-await-in-loop
                expect((await failureOf(() => Passkey.get(requestOptions()))).code).toBe(PasskeyErrors.FAILED);
            }
        });

        const invalid: [string, any][] = [
            ['no options', null],
            ['no rpId', requestOptions({ rpId: undefined as any })],
            ['another domain', requestOptions({ rpId: 'xumm.app' })],
            ['no challenge', requestOptions({ challenge: '' })],
            ['challenge with padding', requestOptions({ challenge: 'AAECAw==' })],
            ['allowCredentials a text', requestOptions({ allowCredentials: 'AQID' as any })],
            ['allowCredentials id missing', requestOptions({ allowCredentials: [{ type: 'public-key' } as any] })],
            [
                'evalByCredential without allowCredentials',
                requestOptions({ extensions: { prf: { evalByCredential: { AQID: { first: 'AQ' } } } } }),
            ],
            [
                'evalByCredential for a credential that is not allowed',
                requestOptions({
                    allowCredentials: [{ type: 'public-key', id: 'AQID' }],
                    extensions: { prf: { evalByCredential: { BAUG: { first: 'AQ' } } } },
                }),
            ],
            [
                'evalByCredential values not base64url',
                requestOptions({
                    allowCredentials: [{ type: 'public-key', id: 'AQID' }],
                    extensions: { prf: { evalByCredential: { AQID: { first: '+' } } } },
                }),
            ],
        ];

        it.each(invalid)('rejects with INVALID_OPTIONS and shows no sheet: %s', async (_name, options) => {
            const error = await failureOf(() => Passkey.get(options));
            expect(error).toBeInstanceOf(PasskeyError);
            expect(error.code).toBe(PasskeyErrors.INVALID_OPTIONS);
            expect(native.get).not.toHaveBeenCalled();
        });
    });

    describe('cancel', () => {
        it('asks the native module to end the open request, and says what was done', async () => {
            const ofNative = Object.values(PasskeyCancelResults).filter(
                (value) => value !== PasskeyCancelResults.FAILED,
            );
            expect(ofNative).toEqual(['ENDED', 'FORCED', 'CANNOT_CLOSE', 'NOTHING_OPEN']);
            for (const value of ofNative) {
                native.cancel.mockResolvedValueOnce(value);
                // eslint-disable-next-line no-await-in-loop
                expect(await Passkey.cancel()).toBe(value);
            }
            expect(native.cancel).toHaveBeenCalledTimes(4);
            // "a request is open and its sheet cannot be closed" is not "nothing is open"
            expect(PasskeyCancelResults.CANNOT_CLOSE).not.toBe(PasskeyCancelResults.NOTHING_OPEN);
        });

        it('passes force only when it is asked', async () => {
            await Passkey.cancel();
            expect(native.cancel).toHaveBeenLastCalledWith({ force: false });
            await Passkey.cancel(null);
            expect(native.cancel).toHaveBeenLastCalledWith({ force: false });
            await Passkey.cancel({ force: 'yes' as any });
            expect(native.cancel).toHaveBeenLastCalledWith({ force: false });

            native.cancel.mockResolvedValueOnce('FORCED');
            expect(await Passkey.cancel({ force: true })).toBe(PasskeyCancelResults.FORCED);
            expect(native.cancel).toHaveBeenLastCalledWith({ force: true });
        });

        it('is NOTHING_OPEN without the module: an app binary without it has no request', async () => {
            NativeModules.PasskeyModule = undefined;
            expect(await Passkey.cancel()).toBe(PasskeyCancelResults.NOTHING_OPEN);
            expect(await Passkey.cancel({ force: true })).toBe(PasskeyCancelResults.NOTHING_OPEN);
        });

        // "nothing is open" must be a fact: a call that failed does not say it
        it('is FAILED, and does not reject, when the call fails or gives a value this JS does not know', async () => {
            NativeModules.PasskeyModule = { ...native, cancel: undefined };
            expect(await Passkey.cancel()).toBe(PasskeyCancelResults.FAILED);
            NativeModules.PasskeyModule = native;
            native.cancel.mockRejectedValueOnce(new Error('boom'));
            expect(await Passkey.cancel({ force: true })).toBe(PasskeyCancelResults.FAILED);
            native.cancel.mockImplementationOnce(() => {
                throw new Error('thrown at once');
            });
            expect(await Passkey.cancel()).toBe(PasskeyCancelResults.FAILED);
            // the native modules never give FAILED themselves
            for (const value of [undefined, null, true, false, 'SOMETHING_NEW', 'FAILED']) {
                native.cancel.mockResolvedValueOnce(value);
                // eslint-disable-next-line no-await-in-loop
                expect(await Passkey.cancel()).toBe(PasskeyCancelResults.FAILED);
            }
            expect(PasskeyCancelResults.FAILED).not.toBe(PasskeyCancelResults.NOTHING_OPEN);
        });
    });

    describe('settings: time limit and extensions an authenticator cannot do', () => {
        it('sends only the settings that are given', async () => {
            await Passkey.create(creationOptions());
            expect(sentTo(native.create, 0).settings).toEqual({ authenticators: 'platform' });

            await Passkey.create(creationOptions(), { timeoutMs: 60000.4, unsupportedExtensions: 'skip' });
            expect(sentTo(native.create, 1).settings).toEqual({
                authenticators: 'platform',
                timeoutMs: 60000,
                unsupportedExtensions: 'skip',
            });

            await Passkey.get(requestOptions(), { timeoutMs: 1500, unsupportedExtensions: 'fail' });
            expect(sentTo(native.get, 0).settings).toEqual({
                authenticators: 'platform',
                preferImmediatelyAvailable: false,
                timeoutMs: 1500,
                unsupportedExtensions: 'fail',
            });

            await Passkey.get(requestOptions(), { timeoutMs: 1500, forceTimeout: true });
            expect(sentTo(native.get, 1).settings).toEqual({
                authenticators: 'platform',
                preferImmediatelyAvailable: false,
                timeoutMs: 1500,
                forceTimeout: true,
            });
            await Passkey.create(creationOptions(), { forceTimeout: false });
            expect(sentTo(native.create, 2).settings).toEqual({ authenticators: 'platform', forceTimeout: false });
        });

        // native reads 0 as "no time limit", and "now + limit" must not overflow the timer of the OS
        const limits: [number, number][] = [
            [0.0001, 1],
            [0.2, 1],
            [0.49, 1],
            [0.5, 1],
            [1.4, 1],
            [1.5, 2],
            [60000.4, 60000],
            [PASSKEY_MAX_TIMEOUT_MS, PASSKEY_MAX_TIMEOUT_MS],
            [PASSKEY_MAX_TIMEOUT_MS + 1, PASSKEY_MAX_TIMEOUT_MS],
            [9.2e18, PASSKEY_MAX_TIMEOUT_MS],
            [Number.MAX_VALUE, PASSKEY_MAX_TIMEOUT_MS],
        ];
        it.each(limits)('keeps the time limit %p inside 1 ms to 24 hours: %p', async (given, sent) => {
            await Passkey.create(creationOptions(), { timeoutMs: given });
            expect(sentTo(native.create).settings.timeoutMs).toBe(sent);
            await Passkey.get(requestOptions(), { timeoutMs: given });
            expect(sentTo(native.get).settings.timeoutMs).toBe(sent);
            expect(Number.isSafeInteger(sent) && sent >= 1).toBe(true);
        });

        const invalidSettings: [string, any][] = [
            ['timeoutMs 0', { timeoutMs: 0 }],
            ['timeoutMs below 0', { timeoutMs: -5 }],
            ['timeoutMs a text', { timeoutMs: '1000' }],
            ['timeoutMs not a number', { timeoutMs: NaN }],
            ['timeoutMs without end', { timeoutMs: Infinity }],
            ['unsupportedExtensions another value', { unsupportedExtensions: 'ignore' }],
            ['forceTimeout a text', { forceTimeout: 'yes' }],
            ['forceTimeout a number', { timeoutMs: 1000, forceTimeout: 1 }],
        ];
        it.each(invalidSettings)('rejects with INVALID_OPTIONS and shows no sheet: %s', async (_name, settings) => {
            expect((await failureOf(() => Passkey.create(creationOptions(), settings))).code).toBe(
                PasskeyErrors.INVALID_OPTIONS,
            );
            expect((await failureOf(() => Passkey.get(requestOptions(), settings))).code).toBe(
                PasskeyErrors.INVALID_OPTIONS,
            );
            expect(native.create).not.toHaveBeenCalled();
            expect(native.get).not.toHaveBeenCalled();
        });

        it('gives TIMED_OUT of the native module as a PasskeyError', async () => {
            native.get.mockRejectedValueOnce(nativeError('TIMED_OUT', 'No answer within the time limit'));
            const error = await failureOf(() => Passkey.get(requestOptions(), { timeoutMs: 1000 }));
            expect(error.code).toBe(PasskeyErrors.TIMED_OUT);
        });

        // The module ended the request; the raw values are the answer of iOS to the close: "canceled" (1001), and
        // on a get that can come with a failure reason. That is the shape of "no passkey", and it must not win.
        const closeAnswers: [string, PasskeyNativeError][] = [
            [
                'with a failure reason',
                {
                    platform: 'ios',
                    domain: 'com.apple.AuthenticationServices.AuthorizationError',
                    code: 1001,
                    failureReason: 'No credentials available for login.',
                },
            ],
            [
                'with the known text',
                {
                    platform: 'ios',
                    domain: 'com.apple.AuthenticationServices.AuthorizationError',
                    code: 1001,
                    description: 'No credentials available for login.',
                },
            ],
            [
                'failed (1004) with a domain text',
                {
                    platform: 'ios',
                    domain: 'com.apple.AuthenticationServices.AuthorizationError',
                    code: 1004,
                    description: 'Application is not associated with domain xaman.app',
                },
            ],
            [
                'android data error',
                {
                    platform: 'android',
                    type: 'androidx.credentials.TYPE_DATA_ERROR',
                    message: '[50152] RP ID cannot be validated.',
                },
            ],
        ];
        it.each(closeAnswers)('keeps the end the module decided, raw values %s', async (_name, raw) => {
            // TIMED_OUT and IN_PROGRESS: only the module gives them, with or without the mark
            for (const code of [PasskeyErrors.TIMED_OUT, PasskeyErrors.IN_PROGRESS]) {
                expect(errorCodeFromNative(code, raw, 'get')).toBe(code);
                expect(errorCodeFromNative(code, raw, 'create')).toBe(code);
                expect(errorCodeFromNative(code, { ...raw, endedBy: 'module' }, 'get')).toBe(code);
            }
            // CANCELLED of Passkey.cancel: the mark of the module
            const marked: PasskeyNativeError = { ...raw, endedBy: 'module' };
            expect(errorCodeFromNative(PasskeyErrors.CANCELLED, marked, 'get')).toBe(PasskeyErrors.CANCELLED);
            expect(errorCodeFromNative(PasskeyErrors.CANCELLED, marked, 'create')).toBe(PasskeyErrors.CANCELLED);
            // without the mark the rules still correct a value of the OS
            expect(errorCodeFromNative(PasskeyErrors.CANCELLED, raw, 'get')).not.toBe(PasskeyErrors.CANCELLED);

            native.get.mockRejectedValueOnce(nativeError('TIMED_OUT', 'No answer within the time limit', marked));
            const timedOut = await failureOf(() => Passkey.get(requestOptions(), { timeoutMs: 1000 }));
            expect(timedOut.code).toBe(PasskeyErrors.TIMED_OUT);
            expect(timedOut.native).toEqual(marked);

            native.get.mockRejectedValueOnce(nativeError('CANCELLED', 'Cancelled by the app', marked));
            expect((await failureOf(() => Passkey.get(requestOptions()))).code).toBe(PasskeyErrors.CANCELLED);
        });

        it('keeps the end the module decided when the OS did not answer the close', async () => {
            for (const platform of ['ios', 'android'] as const) {
                const raw: PasskeyNativeError = { platform, endedBy: 'module' };
                native.get.mockRejectedValueOnce(nativeError('CANCELLED', 'Cancelled by the app', raw));
                // eslint-disable-next-line no-await-in-loop
                const error = await failureOf(() => Passkey.get(requestOptions()));
                expect(error.code).toBe(PasskeyErrors.CANCELLED);
                expect(error.native).toEqual(raw);
            }
        });

        it('keeps the list of extensions the authenticator did not get', async () => {
            native.create.mockResolvedValueOnce(
                JSON.stringify({ ...registrationResult, skippedExtensions: ['prf', 'largeBlob'] }),
            );
            const created = await Passkey.create(creationOptions({ extensions: { prf: {} } }), {
                authenticators: 'any',
                unsupportedExtensions: 'skip',
            });
            expect(created.skippedExtensions).toEqual(['prf', 'largeBlob']);

            native.get.mockResolvedValueOnce(JSON.stringify({ ...assertionResult, skippedExtensions: ['prf'] }));
            const signed = await Passkey.get(requestOptions(), { unsupportedExtensions: 'skip' });
            expect(signed.skippedExtensions).toEqual(['prf']);
            // not there when nothing was left out
            expect((await Passkey.get(requestOptions())).skippedExtensions).toBeUndefined();
        });
    });

    describe('security keys: which authenticator', () => {
        const crossPlatform = () =>
            creationOptions({ authenticatorSelection: { authenticatorAttachment: 'cross-platform' } });

        it('is platform by default, security-key for cross-platform, the setting when given', () => {
            expect(creationAuthenticators(creationOptions())).toBe('platform');
            expect(creationAuthenticators(creationOptions({ authenticatorSelection: undefined }))).toBe('platform');
            expect(
                creationAuthenticators(
                    creationOptions({ authenticatorSelection: { authenticatorAttachment: 'platform' } }),
                ),
            ).toBe('platform');
            expect(creationAuthenticators(crossPlatform())).toBe('security-key');
            expect(creationAuthenticators(crossPlatform(), { authenticators: 'platform' })).toBe('platform');
            expect(creationAuthenticators(creationOptions(), { authenticators: 'any' })).toBe('any');
            expect(creationAuthenticators(creationOptions(), null)).toBe('platform');
            expect(() => creationAuthenticators(creationOptions(), { authenticators: 'nfc' as any })).toThrow(
                PasskeyError,
            );
        });

        it('no longer refuses cross-platform: it asks for a security key', async () => {
            await Passkey.create(crossPlatform());
            expect(sentTo(native.create).settings).toEqual({ authenticators: 'security-key' });
            expect(sentTo(native.create).request.authenticatorSelection.authenticatorAttachment).toBe('cross-platform');
        });

        it('writes the asked kind into the request, for the platform that reads it there', async () => {
            await Passkey.create(creationOptions(), { authenticators: 'security-key' });
            expect(sentTo(native.create, 0).request.authenticatorSelection).toEqual({
                residentKey: 'required',
                userVerification: 'required',
                authenticatorAttachment: 'cross-platform',
            });

            await Passkey.create(crossPlatform(), { authenticators: 'platform' });
            expect(sentTo(native.create, 1).request.authenticatorSelection.authenticatorAttachment).toBe('platform');

            // any: no attachment, both kinds can answer
            await Passkey.create(crossPlatform(), { authenticators: 'any' });
            expect(sentTo(native.create, 2).settings).toEqual({ authenticators: 'any' });
            expect('authenticatorAttachment' in sentTo(native.create, 2).request.authenticatorSelection).toBe(false);

            await Passkey.create(creationOptions({ authenticatorSelection: undefined }));
            expect(sentTo(native.create, 3).request.authenticatorSelection).toEqual({
                authenticatorAttachment: 'platform',
            });
        });

        it('lets a security key take another algorithm than ES256, but not no algorithm', async () => {
            const eddsa = creationOptions({ pubKeyCredParams: [{ type: 'public-key', alg: -8 }] });
            await Passkey.create(eddsa, { authenticators: 'security-key' });
            await Passkey.create(eddsa, { authenticators: 'any' });
            expect(native.create).toHaveBeenCalledTimes(2);

            const none = creationOptions({ pubKeyCredParams: [{ type: 'other' as any, alg: -7 }] });
            const error = await failureOf(() => Passkey.create(none, { authenticators: 'security-key' }));
            expect(error.code).toBe(PasskeyErrors.NOT_SUPPORTED);
            expect(native.create).toHaveBeenCalledTimes(2);
        });

        it('rejects a setting it does not know, and shows no sheet', async () => {
            const error = await failureOf(() => Passkey.create(creationOptions(), { authenticators: 'both' as any }));
            expect(error.code).toBe(PasskeyErrors.INVALID_OPTIONS);
            expect(native.create).not.toHaveBeenCalled();
        });

        it('passes the transports of the credential descriptors on', async () => {
            const descriptor = { type: 'public-key' as const, id: 'AQID', transports: ['nfc', 'usb'] };
            await Passkey.create(creationOptions({ excludeCredentials: [descriptor] }), {
                authenticators: 'security-key',
            });
            expect(sentTo(native.create).request.excludeCredentials).toEqual([descriptor]);
            await Passkey.get(requestOptions({ allowCredentials: [descriptor] }), { authenticators: 'security-key' });
            expect(sentTo(native.get).request.allowCredentials).toEqual([descriptor]);
        });
    });

    describe('largeBlob', () => {
        const one = [{ type: 'public-key' as const, id: 'AQID' }];

        it('passes the extension on, in create and in get', async () => {
            await Passkey.create(creationOptions({ extensions: { largeBlob: { support: 'required' } } }));
            expect(sentTo(native.create).request.extensions).toEqual({ largeBlob: { support: 'required' } });
            await Passkey.create(creationOptions({ extensions: { largeBlob: {} } }));

            await Passkey.get(requestOptions({ extensions: { largeBlob: { read: true } } }));
            expect(sentTo(native.get, 0).request.extensions).toEqual({ largeBlob: { read: true } });
            await Passkey.get(requestOptions({ allowCredentials: one, extensions: { largeBlob: { write: 'AAEC' } } }));
            expect(sentTo(native.get, 1).request.extensions).toEqual({ largeBlob: { write: 'AAEC' } });
            await Passkey.get(requestOptions({ extensions: { largeBlob: { read: false } } }));
            expect(native.get).toHaveBeenCalledTimes(3);
        });

        it('gives the results as they come', async () => {
            native.create.mockResolvedValueOnce(
                JSON.stringify({ ...registrationResult, clientExtensionResults: { largeBlob: { supported: true } } }),
            );
            const created = await Passkey.create(
                creationOptions({ extensions: { largeBlob: { support: 'preferred' } } }),
            );
            expect(created.clientExtensionResults.largeBlob).toEqual({ supported: true });

            native.get.mockResolvedValueOnce(
                JSON.stringify({ ...assertionResult, clientExtensionResults: { largeBlob: { blob: 'AAEC' } } }),
            );
            const read = await Passkey.get(requestOptions({ extensions: { largeBlob: { read: true } } }));
            expect(read.clientExtensionResults.largeBlob).toEqual({ blob: 'AAEC' });

            native.get.mockResolvedValueOnce(
                JSON.stringify({ ...assertionResult, clientExtensionResults: { largeBlob: { written: true } } }),
            );
            const written = await Passkey.get(
                requestOptions({ allowCredentials: one, extensions: { largeBlob: { write: 'AAEC' } } }),
            );
            expect(written.clientExtensionResults.largeBlob).toEqual({ written: true });
        });

        it('gives LARGE_BLOB_NOT_SUPPORTED of the native module as a PasskeyError', async () => {
            native.create.mockRejectedValueOnce(nativeError('LARGE_BLOB_NOT_SUPPORTED', 'needs iOS 17'));
            const error = await failureOf(() => Passkey.create(creationOptions({ extensions: { largeBlob: {} } })));
            expect(error.code).toBe(PasskeyErrors.LARGE_BLOB_NOT_SUPPORTED);
        });

        const invalidCreate: [string, any][] = [
            ['largeBlob a text', 'required'],
            ['support another value', { support: 'always' }],
            ['read in create', { read: true }],
            ['write in create', { write: 'AAEC' }],
        ];
        it.each(invalidCreate)(
            'create rejects with INVALID_OPTIONS and shows no sheet: %s',
            async (_name, largeBlob) => {
                const error = await failureOf(() => Passkey.create(creationOptions({ extensions: { largeBlob } })));
                expect(error.code).toBe(PasskeyErrors.INVALID_OPTIONS);
                expect(native.create).not.toHaveBeenCalled();
            },
        );

        const invalidGet: [string, any, any][] = [
            ['largeBlob a list', [], undefined],
            ['support in get', { support: 'required' }, undefined],
            ['read a text', { read: 'yes' }, undefined],
            ['read and write', { read: true, write: 'AAEC' }, one],
            ['write not base64url', { write: 'a+b/' }, one],
            ['write a number', { write: 12 }, one],
            ['write without allowCredentials', { write: 'AAEC' }, undefined],
            ['write with two credentials', { write: 'AAEC' }, [...one, { type: 'public-key', id: 'BAUG' }]],
        ];
        it.each(invalidGet)(
            'get rejects with INVALID_OPTIONS and shows no sheet: %s',
            async (_name, largeBlob, allow) => {
                const options = requestOptions({ allowCredentials: allow, extensions: { largeBlob } });
                const error = await failureOf(() => Passkey.get(options));
                expect(error.code).toBe(PasskeyErrors.INVALID_OPTIONS);
                expect(native.get).not.toHaveBeenCalled();
            },
        );
    });

    describe('the raw error of the OS', () => {
        const ios = (
            code: number,
            description: string,
            more: Partial<PasskeyNativeError> = {},
        ): PasskeyNativeError => ({
            platform: 'ios',
            domain: 'com.apple.AuthenticationServices.AuthorizationError',
            code,
            description,
            ...more,
        });
        const android = (type: string, message?: string): PasskeyNativeError => ({
            platform: 'android',
            type,
            message,
        });
        const DOM = 'androidx.credentials.TYPE_CREATE_PUBLIC_KEY_CREDENTIAL_DOM_EXCEPTION/androidx.credentials.';

        it('is on the PasskeyError as `native`', async () => {
            const raw = ios(1004, 'The operation couldn’t be completed.', {
                failureReason: 'Application with identifier X is not associated with domain xaman.app',
                underlying: { domain: 'ASCAuthorizationErrorDomain', code: 12, description: 'underlying' },
            });
            native.create.mockRejectedValueOnce(nativeError('DOMAIN_NOT_ASSOCIATED', 'detail', raw));
            const error = await failureOf(() => Passkey.create(creationOptions()));
            expect(error.code).toBe(PasskeyErrors.DOMAIN_NOT_ASSOCIATED);
            expect(error.native).toEqual(raw);

            const rawAndroid = android(
                'android.credentials.GetCredentialException.TYPE_NO_CREDENTIAL',
                'No credentials',
            );
            native.get.mockRejectedValueOnce(nativeError('NO_CREDENTIAL', 'detail', rawAndroid));
            const getError = await failureOf(() => Passkey.get(requestOptions()));
            expect(getError.code).toBe(PasskeyErrors.NO_CREDENTIAL);
            expect(getError.native).toEqual(rawAndroid);
        });

        it('keeps every raw value the native module gives', async () => {
            const rawIos: PasskeyNativeError = {
                platform: 'ios',
                domain: 'com.apple.AuthenticationServices.AuthorizationError',
                code: 1004,
                description: 'The operation couldn’t be completed.',
                debugDescription: 'debug text',
                userInfo: { NSLocalizedRecoverySuggestion: 'Try again', SomeNumber: 3, List: ['a', 1] },
                underlying: {
                    domain: 'ASCAuthorizationErrorDomain',
                    code: 12,
                    description: 'underlying',
                    underlying: { domain: 'NSPOSIXErrorDomain', code: 60, description: 'timed out' },
                },
                underlyingErrors: [{ domain: 'Other', code: 1, description: 'one of many' }],
            };
            native.create.mockRejectedValueOnce(nativeError('FAILED', 'detail', rawIos));
            expect((await failureOf(() => Passkey.create(creationOptions()))).native).toEqual(rawIos);

            // Android: an exception that is not one of Credential Manager has no type, but its class and causes
            const rawAndroid: PasskeyNativeError = {
                platform: 'android',
                class: 'java.lang.IllegalStateException',
                message: 'no activity',
                causes: [{ class: 'android.os.DeadObjectException' }, { class: 'java.io.IOException', message: 'x' }],
            };
            native.get.mockRejectedValueOnce(nativeError('FAILED', 'detail', rawAndroid));
            const error = await failureOf(() => Passkey.get(requestOptions()));
            expect(error.code).toBe(PasskeyErrors.FAILED);
            expect(error.native).toEqual(rawAndroid);
        });

        it('is not there for an error the module made itself, or for values in another form', async () => {
            native.create.mockRejectedValueOnce(nativeError('IN_PROGRESS'));
            expect((await failureOf(() => Passkey.create(creationOptions()))).native).toBeUndefined();
            native.create.mockRejectedValueOnce(nativeError('FAILED', 'x', { domain: 'RCTErrorDomain' } as any));
            expect((await failureOf(() => Passkey.create(creationOptions()))).native).toBeUndefined();
            native.create.mockRejectedValueOnce(nativeError('FAILED', 'x', 'text' as any));
            expect((await failureOf(() => Passkey.create(creationOptions()))).native).toBeUndefined();
            expect((await failureOf(() => Passkey.create({} as any))).native).toBeUndefined();
        });

        it('keeps the native error value when no rule fits', () => {
            expect(errorCodeFromNative(PasskeyErrors.CANCELLED)).toBe(PasskeyErrors.CANCELLED);
            expect(errorCodeFromNative(PasskeyErrors.CANCELLED, null)).toBe(PasskeyErrors.CANCELLED);
            expect(
                errorCodeFromNative(PasskeyErrors.CANCELLED, ios(1001, 'The operation couldn’t be completed.')),
            ).toBe(PasskeyErrors.CANCELLED);
            expect(errorCodeFromNative(PasskeyErrors.CREDENTIAL_EXCLUDED, ios(1006, ''))).toBe(
                PasskeyErrors.CREDENTIAL_EXCLUDED,
            );
            expect(errorCodeFromNative(PasskeyErrors.NOT_CONFIGURED, android('x.TYPE_NO_CREATE_OPTIONS'))).toBe(
                PasskeyErrors.NOT_CONFIGURED,
            );
            expect(
                errorCodeFromNative(PasskeyErrors.INVALID_OPTIONS, android(`${DOM}TYPE_DATA_ERROR`, 'Bad JSON')),
            ).toBe(PasskeyErrors.INVALID_OPTIONS);
        });

        it('corrects the native error value from the raw values', () => {
            // an app binary whose mapping missed the text: JS has the last word
            const noCredential = ios(1001, 'x', { failureReason: 'No credentials available for login.' });
            expect(errorCodeFromNative(PasskeyErrors.CANCELLED, noCredential)).toBe(PasskeyErrors.NO_CREDENTIAL);

            const notAssociated = ios(1004, 'x', {
                underlying: { description: 'Application with identifier A is not associated with domain xaman.app' },
            });
            expect(errorCodeFromNative(PasskeyErrors.FAILED, notAssociated)).toBe(PasskeyErrors.DOMAIN_NOT_ASSOCIATED);

            // as iOS 26.5 gave it just after an install (a real answer)
            const reason =
                'Unable to verify webcredentials association of LK5BBJNJZ6.com.xrpllabs.xumm with domain xaman.app. ' +
                'Please try again in a few seconds.';
            const pending = ios(1004, `The operation couldn’t be completed. ${reason}`, { failureReason: reason });
            expect(errorCodeFromNative(PasskeyErrors.FAILED, pending)).toBe(PasskeyErrors.DOMAIN_CHECK_PENDING);

            const rpId = android(`${DOM}TYPE_DATA_ERROR`, '[50152] RP ID cannot be validated.');
            expect(errorCodeFromNative(PasskeyErrors.INVALID_OPTIONS, rpId)).toBe(PasskeyErrors.DOMAIN_NOT_ASSOCIATED);
        });

        it('finds "no passkey" on iOS without reading the language of the text', async () => {
            // the answers of iOS 26.5 on a simulator in Dutch: no passkey, and a user who closes the sheet
            const reason = 'Geen inloggegevens beschikbaar.';
            const noPasskey = ios(1001, `The operation couldn’t be completed. ${reason}`, { failureReason: reason });
            const closed = ios(1001, 'The operation couldn’t be completed. (…AuthorizationError error 1001.)');

            expect(errorCodeFromNative(PasskeyErrors.CANCELLED, noPasskey, 'get')).toBe(PasskeyErrors.NO_CREDENTIAL);
            expect(errorCodeFromNative(PasskeyErrors.CANCELLED, closed, 'get')).toBe(PasskeyErrors.CANCELLED);
            // a create has no "no passkey"
            expect(errorCodeFromNative(PasskeyErrors.CANCELLED, noPasskey, 'create')).toBe(PasskeyErrors.CANCELLED);
            expect(errorCodeFromNative(PasskeyErrors.CANCELLED, noPasskey)).toBe(PasskeyErrors.CANCELLED);

            // through the wrapper: get knows it is a get
            native.get.mockRejectedValueOnce(nativeError('CANCELLED', 'detail', noPasskey));
            expect((await failureOf(() => Passkey.get(requestOptions()))).code).toBe(PasskeyErrors.NO_CREDENTIAL);
            native.get.mockRejectedValueOnce(nativeError('CANCELLED', 'detail', closed));
            expect((await failureOf(() => Passkey.get(requestOptions()))).code).toBe(PasskeyErrors.CANCELLED);
            native.create.mockRejectedValueOnce(nativeError('CANCELLED', 'detail', noPasskey));
            expect((await failureOf(() => Passkey.create(creationOptions()))).code).toBe(PasskeyErrors.CANCELLED);
        });

        it('applies a rule only to the platform, the domain and the code it is for', () => {
            const text = 'not associated with domain, no credentials available, RP ID cannot be validated';
            expect(errorCodeFromNative(PasskeyErrors.FAILED, ios(1000, text))).toBe(PasskeyErrors.FAILED);
            expect(
                errorCodeFromNative(PasskeyErrors.FAILED, { ...ios(1004, text), domain: 'NSCocoaErrorDomain' }),
            ).toBe(PasskeyErrors.FAILED);
            expect(errorCodeFromNative(PasskeyErrors.FAILED, { ...ios(1004, text), platform: 'android' })).toBe(
                PasskeyErrors.FAILED,
            );
            expect(errorCodeFromNative(PasskeyErrors.CANCELLED, android(`${DOM}TYPE_NOT_ALLOWED_ERROR`, text))).toBe(
                PasskeyErrors.CANCELLED,
            );
        });

        it('uses the rules when a native error comes in', async () => {
            const raw = android(`${DOM}TYPE_DATA_ERROR`, '[50152] RP ID cannot be validated.');
            native.create.mockRejectedValueOnce(nativeError('INVALID_OPTIONS', 'detail', raw));
            const error = await failureOf(() => Passkey.create(creationOptions()));
            expect(error.code).toBe(PasskeyErrors.DOMAIN_NOT_ASSOCIATED);
            expect(error.native).toEqual(raw);
        });
    });

    // The results in the form the native modules give them, made by a software authenticator with real P-256 keys,
    // and checked the way a server does (scripts/passkey-verify.js). A real phone is not part of this test.
    describe('results a server can verify', () => {
        let authenticator: SoftwareAuthenticator;

        beforeEach(() => {
            authenticator = new SoftwareAuthenticator();
            native.create.mockImplementation(authenticator.create);
            native.get.mockImplementation(authenticator.get);
        });

        it('gives a registration with a P-256 public key for xaman.app', async () => {
            const options = creationOptions();
            const registration = await Passkey.create(options);
            const checked = verifyRegistration(registration, { challenge: options.challenge });

            expect(checked.credentialId).toBe(registration.id);
            expect(checked.publicKeyJwk).toEqual(expect.objectContaining({ kty: 'EC', crv: 'P-256' }));
            expect(checked.origin).toBe('https://xaman.app');
            expect(() => verifyRegistration(registration, { challenge: b64('another challenge') })).toThrow();
            expect(() => verifyRegistration(registration, { rpId: 'xumm.app' })).toThrow();
        });

        it('gives an assertion with a valid P-256 signature', async () => {
            const registration = await Passkey.create(creationOptions());
            const { publicKeyJwk, credentialId } = verifyRegistration(registration);

            const options = requestOptions({ allowCredentials: [{ type: 'public-key', id: registration.id }] });
            const assertion = await Passkey.get(options);
            const checked = verifyAssertion(assertion, { challenge: options.challenge, publicKeyJwk, credentialId });

            expect(checked.userVerified).toBe(true);
            expect(checked.userHandle).toBe(b64('user-1'));
        });

        it('fails the check for a changed signature, challenge, data or key', async () => {
            const registration = await Passkey.create(creationOptions());
            const { publicKeyJwk } = verifyRegistration(registration);
            const options = requestOptions();
            const assertion = await Passkey.get(options);

            const signature = Buffer.from(assertion.response.signature, 'base64url');
            signature[signature.length - 1] ^= 0x01;
            const changedSignature = { ...assertion, response: { ...assertion.response, signature: b64(signature) } };
            expect(() => verifyAssertion(changedSignature, { publicKeyJwk })).toThrow('signature');

            const data = Buffer.from(assertion.response.authenticatorData, 'base64url');
            data[36] ^= 0x01;
            const changedData = { ...assertion, response: { ...assertion.response, authenticatorData: b64(data) } };
            expect(() => verifyAssertion(changedData, { publicKeyJwk })).toThrow('signature');

            expect(() => verifyAssertion(assertion, { publicKeyJwk, challenge: b64('another') })).toThrow('challenge');

            const other = verifyRegistration(await Passkey.create(creationOptions()));
            expect(() => verifyAssertion(assertion, { publicKeyJwk: other.publicKeyJwk })).toThrow('signature');
            expect(() => verifyAssertion(assertion, { publicKeyJwk, credentialId: other.credentialId })).toThrow();

            // unchanged, it passes
            expect(() => verifyAssertion(assertion, { publicKeyJwk, challenge: options.challenge })).not.toThrow();
        });

        it('passes the PRF values through: the same passkey and salt give the same output', async () => {
            const registration = await Passkey.create(creationOptions({ extensions: { prf: {} } }));
            expect(registration.clientExtensionResults.prf?.enabled).toBe(true);

            const salt = b64('recovery key v1');
            const allowCredentials = [{ type: 'public-key' as const, id: registration.id }];
            const get = (first: string) =>
                Passkey.get(requestOptions({ allowCredentials, extensions: { prf: { eval: { first } } } }));

            const one = (await get(salt)).clientExtensionResults.prf?.results?.first;
            const two = (await get(salt)).clientExtensionResults.prf?.results?.first;
            const otherSalt = (await get(b64('another salt'))).clientExtensionResults.prf?.results?.first;

            expect(base64UrlToBytes(one!)).toHaveLength(32);
            expect(two).toBe(one);
            expect(otherSalt).not.toBe(one);
        });

        it('gives NO_CREDENTIAL when there is no passkey for the request', async () => {
            const options = requestOptions({ allowCredentials: [{ type: 'public-key', id: 'AQID' }] });
            const error = await failureOf(() => Passkey.get(options, { preferImmediatelyAvailableCredentials: true }));
            expect(error.code).toBe(PasskeyErrors.NO_CREDENTIAL);
        });
    });
});
