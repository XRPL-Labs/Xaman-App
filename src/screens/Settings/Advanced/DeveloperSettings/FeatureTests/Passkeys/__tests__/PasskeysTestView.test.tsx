/**
 * Feature test: the Passkeys page (issue 745).
 *
 * This test belongs to the page: the page changes it, with the mocks that the page needs (see README.md of
 * the Feature tests folder).
 *
 * The native module is a mock (`NativeModules.PasskeyModule`); the JS layer (`@common/libs/passkey`) is the
 * real one. The random source of the app (`crypto.getRandomValues`) is a mock that gives other bytes at each
 * call.
 */
import React from 'react';
import { NativeModules } from 'react-native';
import renderer, { act, ReactTestRenderer } from 'react-test-renderer';

import { AppScreens } from '@common/constants';
import { PasskeyCancelResults, PasskeyErrors, bytesToBase64Url } from '@common/libs/passkey';

import { FEATURE_TEST_PAGES } from '../../pages';
import PasskeysTestView from '..';
import {
    CANCEL_DELAY_MS,
    TEST_BLOB_TEXT,
    TEST_USER_DISPLAY_NAME,
    TEST_USER_ID,
    TEST_USER_ID_TEXT,
    TEST_USER_NAME,
    TIME_LIMIT_MS,
    asciiBytes,
    bytesToText,
    isTestPasskeyResult,
} from '../requests';
import { TEXTS } from '../texts';

jest.mock('@services/StyleService', () => ({
    __esModule: true,
    default: { create: (styles: any) => styles },
}));
jest.mock('@theme', () => ({
    AppStyles: new Proxy({}, { get: () => ({}) }),
    AppSizes: { paddingSml: 15, safeAreaBottomInset: 0, screen: { width: 400, height: 800 } },
    AppFonts: { base: { size: 15, family: 'f', familyBold: 'fb', familyMono: 'fm' }, small: { size: 12, family: 'f' } },
}));
jest.mock('@common/helpers/navigator', () => ({ Navigator: { push: jest.fn(), pop: jest.fn() } }));
jest.mock('@components/General', () => ({ Header: 'Header' }));
// the parts of the rows (`@screens/Settings/SettingsSection`)
jest.mock('@components/General/Icon', () => ({ Icon: 'Icon' }));
jest.mock('@components/General/TouchableDebounce', () => {
    const { View: MockView } = jest.requireActual('react-native');
    return { TouchableDebounce: MockView };
});
jest.mock('@components/General/Switch', () => ({ Switch: 'Switch' }));

const PAGE = FEATURE_TEST_PAGES.Passkeys;

const BASE64URL = /^[A-Za-z0-9_-]+$/;
// a credential id as a passkey provider gives it
const CREDENTIAL = 'dGVzdC1jcmVkZW50aWFsLTE';
const OTHER_CREDENTIAL = 'b3RoZXItY3JlZGVudGlhbA';

const base64Url = (text: string) => bytesToBase64Url(asciiBytes(text));

/* The native module ==================================================================== */
const clientDataJSON = (type: string, challenge: string) =>
    base64Url(JSON.stringify({ type, challenge, origin: 'https://xaman.app' }));

// what a passkey provider answers to a `create` request
const registration = (request: any, id = CREDENTIAL) => ({
    id,
    rawId: id,
    type: 'public-key',
    authenticatorAttachment: 'platform',
    response: {
        clientDataJSON: clientDataJSON('webauthn.create', request.challenge),
        attestationObject: base64Url('attestation object'),
    },
    clientExtensionResults: { largeBlob: { supported: true } },
});

// what a passkey provider answers to a `get` request, for the test passkey
const assertion = (request: any, change: { id?: string; userHandle?: string | null; blob?: string } = {}) => {
    const largeBlob = request.extensions?.largeBlob;
    const response: any = {
        clientDataJSON: clientDataJSON('webauthn.get', request.challenge),
        authenticatorData: base64Url('authenticator data'),
        signature: base64Url('signature'),
    };
    if (change.userHandle !== null) {
        response.userHandle = change.userHandle ?? TEST_USER_ID;
    }
    let clientExtensionResults = {};
    if (largeBlob?.write) clientExtensionResults = { largeBlob: { written: true } };
    if (largeBlob?.read) clientExtensionResults = { largeBlob: change.blob ? { blob: change.blob } : {} };
    return {
        id: change.id ?? request.allowCredentials?.[0]?.id ?? CREDENTIAL,
        type: 'public-key',
        response,
        clientExtensionResults,
    };
};

const makeNative = () => ({
    isSupported: jest.fn(async () => true),
    isPrfSupported: jest.fn(async () => true),
    isLargeBlobSupported: jest.fn(async () => true),
    // (request as JSON text, settings)
    create: jest.fn<Promise<string>, [string, any?]>(async (json) => JSON.stringify(registration(JSON.parse(json)))),
    get: jest.fn<Promise<string>, [string, any?]>(async (json) => JSON.stringify(assertion(JSON.parse(json)))),
    // (options)
    cancel: jest.fn<Promise<string>, [any?]>(async () => PasskeyCancelResults.NOTHING_OPEN),
});

// an error as the native module rejects with: the error value as `code`, the raw values of the OS as `userInfo`
const nativeError = (code: string, userInfo?: Record<string, unknown>) =>
    Object.assign(new Error(`native detail of ${code}`), { code, userInfo });

describe('the Passkeys test page', () => {
    let tree: ReactTestRenderer;
    let native: ReturnType<typeof makeNative>;
    let getRandomValues: jest.Mock;
    const realNative = NativeModules.PasskeyModule;
    const realCrypto = (globalThis as any).crypto;

    const flush = async () => {
        for (let i = 0; i < 12; i++) await Promise.resolve();
    };

    const mount = async () => {
        await act(async () => {
            tree = renderer.create(<PasskeysTestView />);
            await flush();
        });
    };

    const row = (name: string) =>
        tree.root.find((node) => node.props.testID === `passkeys-${name}` && typeof node.props.onPress === 'function');

    const press = async (name: string) => {
        await act(async () => {
            row(name).props.onPress();
            await flush();
        });
    };

    // the text of the element with this test id; `undefined` when it is not on the page
    const text = (name: string): string | undefined => {
        const found = tree.root.findAll((node) => node.props.testID === `passkeys-${name}`);
        if (found.length === 0) return undefined;
        const { children } = found[found.length - 1].props;
        return Array.isArray(children) ? children.join('') : children;
    };

    const createRequest = (call = 0) => JSON.parse(native.create.mock.calls[call][0]);
    const createSettings = (call = 0) => native.create.mock.calls[call][1];
    const getRequest = (call = 0) => JSON.parse(native.get.mock.calls[call][0]);
    const getSettings = (call = 0) => native.get.mock.calls[call][1];

    beforeEach(() => {
        native = makeNative();
        NativeModules.PasskeyModule = native;

        let calls = 0;
        getRandomValues = jest.fn((array: Uint8Array) => {
            calls += 1;
            array.fill(calls);
            return array;
        });
        Object.defineProperty(globalThis, 'crypto', { configurable: true, writable: true, value: { getRandomValues } });
    });

    afterEach(() => {
        act(() => tree?.unmount());
        NativeModules.PasskeyModule = realNative;
        Object.defineProperty(globalThis, 'crypto', { configurable: true, writable: true, value: realCrypto });
        jest.useRealTimers();
    });

    describe('the frame', () => {
        it('is the screen of its entry in the list, and hides the tab bar', () => {
            expect(PasskeysTestView.screenName).toBe(AppScreens.Settings.FeatureTests.Passkeys);
            expect(PasskeysTestView.screenName).toBe(PAGE.screen);
            expect(PasskeysTestView.options()).toEqual({ bottomTabs: { visible: false } });
        });

        it('has its root test id and the name of the module in the header', async () => {
            await mount();
            expect(tree.root.findAll((node) => node.props.testID === PAGE.viewTestID).length).toBeGreaterThan(0);
            const header = tree.root.find((node) => (node.type as any) === 'Header');
            expect(header.props.centerComponent).toEqual({ text: PAGE.title });
        });

        it('tells the tester that the test passkey stays, and where to remove it', async () => {
            await mount();
            expect(text('intro')).toContain(TEST_USER_NAME);
            expect(text('intro')).toContain('sends nothing to a server');
            expect(text('remove-note')).toContain('stays in the password manager');
            expect(text('remove-note')).toContain('Passwords app');
            expect(text('remove-note')).toContain('Google Password Manager');
            expect(text('remove-note')).toContain('security key');
            // the test passkey and its blob go to the other devices of the account of the user
            expect(text('remove-note')).toContain('blob sync with your passkey provider');
            expect(text('remove-note')).toContain('iCloud Keychain');
            expect(text('remove-note')).toContain('Google account');
            expect(text('remove-note')).toContain('other devices of that account');
            expect(text('remove-note')).toContain('iOS 18 and later: the Passwords app');
            expect(text('remove-note')).toContain('iOS 16 and 17: Settings, Passwords');
        });

        it('tells the tester what "sign in" without an id does with another passkey', async () => {
            await mount();
            expect(text('other-passkeys-note')).toBe(TEXTS.otherPasskeys);
            expect(text('other-passkeys-note')).toContain('every passkey of xaman.app');
            expect(text('other-passkeys-note')).toContain('it is not shown and its id is not kept');
        });

        it('has a test id on every control, and each test id one time', async () => {
            await mount();
            const controls = tree.root.findAll(
                (node) => typeof node.type === 'string' && typeof node.props.onPress === 'function',
            );
            const ids = controls.map((node) => node.props.testID);
            expect(ids).toEqual([
                'passkeys-status-button',
                'passkeys-authenticators-button',
                'passkeys-time-limit-button',
                'passkeys-large-blob-support-button',
                'passkeys-prf-button',
                'passkeys-unsupported-extensions-button',
                'passkeys-create-button',
                'passkeys-sign-in-button',
                'passkeys-forget-button',
                'passkeys-blob-write-button',
                'passkeys-blob-read-button',
                'passkeys-sign-in-then-cancel-button',
                'passkeys-cancel-button',
                'passkeys-cancel-force-button',
                'passkeys-unknown-credential-button',
                'passkeys-excluded-button',
                'passkeys-second-request-button',
            ]);
        });
    });

    describe('the test values', () => {
        it('has a fixed test user: the names say "test", the id is the text of the test user', () => {
            expect(TEST_USER_ID).toBe(base64Url(TEST_USER_ID_TEXT));
            expect(TEST_USER_ID_TEXT).toContain('test');
            expect(TEST_USER_NAME.toLowerCase()).toContain('test');
            expect(TEST_USER_NAME).toContain('not an account');
            expect(TEST_USER_DISPLAY_NAME.toLowerCase()).toContain('test');
            expect(TEST_BLOB_TEXT.toLowerCase()).toContain('test');
        });

        it('takes a result of "get" as one of the test passkey only by the test user or by the asked id', () => {
            const result = (id: string, userHandle?: string) => ({ id, response: { userHandle } });
            expect(isTestPasskeyResult(result(CREDENTIAL, TEST_USER_ID))).toBe(true);
            expect(isTestPasskeyResult(result(CREDENTIAL, base64Url('a real user')))).toBe(false);
            expect(isTestPasskeyResult(result(CREDENTIAL))).toBe(false);
            // a security key gives no user handle when the request has the id
            expect(isTestPasskeyResult(result(CREDENTIAL), CREDENTIAL)).toBe(true);
            expect(isTestPasskeyResult(result(OTHER_CREDENTIAL), CREDENTIAL)).toBe(false);
            expect(isTestPasskeyResult(result(CREDENTIAL, base64Url('a real user')), CREDENTIAL)).toBe(false);
            expect(isTestPasskeyResult(undefined)).toBe(false);
            expect(isTestPasskeyResult({ response: { userHandle: TEST_USER_ID } })).toBe(false);
        });
    });

    describe('no work before the user asks', () => {
        it('does not look up the native module and makes no random bytes at import', () => {
            const lookUps = jest.fn(() => native);
            Object.defineProperty(NativeModules, 'PasskeyModule', { configurable: true, get: lookUps, set: () => {} });
            try {
                jest.isolateModules(() => {
                    // eslint-disable-next-line global-require
                    require('..');
                    // eslint-disable-next-line global-require
                    require('../requests');
                    // eslint-disable-next-line global-require
                    require('../texts');
                });
                expect(lookUps).not.toHaveBeenCalled();
                expect(getRandomValues).not.toHaveBeenCalled();
            } finally {
                Object.defineProperty(NativeModules, 'PasskeyModule', {
                    configurable: true,
                    writable: true,
                    value: native,
                });
            }
        });

        it('reads only the status when the page opens', async () => {
            await mount();
            expect(native.isSupported).toHaveBeenCalledTimes(1);
            expect(native.isPrfSupported).toHaveBeenCalledTimes(1);
            expect(native.isLargeBlobSupported).toHaveBeenCalledTimes(1);
            expect(native.create).not.toHaveBeenCalled();
            expect(native.get).not.toHaveBeenCalled();
            expect(native.cancel).not.toHaveBeenCalled();
            expect(getRandomValues).not.toHaveBeenCalled();
        });
    });

    describe('status', () => {
        it('shows the raw status values', async () => {
            native.isPrfSupported.mockResolvedValue(false);
            await mount();
            const status = JSON.parse(text('status-result')!);
            expect(status).toMatchObject({
                moduleInBuild: true,
                isSupported: true,
                isPrfSupported: false,
                isLargeBlobSupported: true,
            });
            expect(typeof status.platform).toBe('string');
            expect(status).toHaveProperty('osVersion');
            expect(text('status-note')).toBe(TEXTS.statusSupported);

            await press('status-button');
            expect(native.isSupported).toHaveBeenCalledTimes(2);
        });

        it('works without the native module: says so, and each call shows NOT_SUPPORTED', async () => {
            NativeModules.PasskeyModule = undefined;
            await mount();
            expect(JSON.parse(text('status-result')!)).toMatchObject({
                moduleInBuild: false,
                isSupported: false,
                isPrfSupported: false,
                isLargeBlobSupported: false,
            });
            expect(text('status-note')).toBe(TEXTS.statusNoModule);
            expect(text('status-note')).toContain('not in this build');

            await press('create-button');
            expect(JSON.parse(text('create-error')!)).toMatchObject({
                name: 'PasskeyError',
                code: PasskeyErrors.NOT_SUPPORTED,
                message: 'This app version has no passkey module',
            });
            await press('sign-in-button');
            expect(JSON.parse(text('sign-in-error')!).code).toBe(PasskeyErrors.NOT_SUPPORTED);
            await press('cancel-button');
            expect(text('cancel-result')).toBe(PasskeyCancelResults.NOTHING_OPEN);
            expect(text('credential-id-value')).toBe(TEXTS.noCredentialId);
        });

        it('says that the OS has no passkeys when the module is there and the system support is not', async () => {
            native.isSupported.mockResolvedValue(false);
            await mount();
            expect(JSON.parse(text('status-result')!)).toMatchObject({ moduleInBuild: true, isSupported: false });
            expect(text('status-note')).toBe(TEXTS.statusNotSupported);
            expect(text('status-note')).toContain('not supported on this OS version');
        });
    });

    describe('create', () => {
        it('asks a test passkey for the relying party of the app, and shows the raw result', async () => {
            await mount();
            await press('create-button');

            expect(native.create).toHaveBeenCalledTimes(1);
            const request = createRequest();
            expect(request).toEqual({
                rp: { id: 'xaman.app', name: 'Xaman' },
                user: { id: TEST_USER_ID, name: TEST_USER_NAME, displayName: TEST_USER_DISPLAY_NAME },
                challenge: request.challenge,
                pubKeyCredParams: [{ type: 'public-key', alg: -7 }],
                authenticatorSelection: {
                    residentKey: 'required',
                    userVerification: 'required',
                    authenticatorAttachment: 'platform',
                },
                attestation: 'none',
                extensions: { largeBlob: { support: 'preferred' } },
            });
            expect(createSettings()).toEqual({ authenticators: 'platform' });

            // 32 random bytes of the random source of the app, as base64url
            expect(getRandomValues).toHaveBeenCalledTimes(1);
            expect(getRandomValues.mock.calls[0][0]).toHaveLength(32);
            expect(request.challenge).toBe(bytesToBase64Url(new Uint8Array(32).fill(1)));
            expect(request.challenge).toMatch(BASE64URL);

            expect(JSON.parse(text('create-result')!)).toEqual(registration(request));
            expect(text('create-error')).toBeUndefined();
            expect(text('create-note')).toContain(TEXTS.challengeSame);
            expect(text('create-note')).toContain('webauthn.create');
            expect(text('credential-id-value')).toBe(CREDENTIAL);
        });

        it('makes a new challenge for each request', async () => {
            await mount();
            await press('create-button');
            await press('create-button');
            await press('sign-in-button');
            await press('sign-in-button');
            const challenges = [
                createRequest(0).challenge,
                createRequest(1).challenge,
                getRequest(0).challenge,
                getRequest(1).challenge,
            ];
            expect(new Set(challenges).size).toBe(4);
            expect(getRandomValues).toHaveBeenCalledTimes(4);
        });

        it('says so when a result has the challenge of another request', async () => {
            native.create.mockImplementation(async (json: string) =>
                JSON.stringify(registration({ ...JSON.parse(json), challenge: base64Url('an older challenge') })),
            );
            await mount();
            await press('create-button');
            expect(text('create-note')).toBe(TEXTS.challengeOther);
        });

        it('makes no request without the random source of the app, and shows that error', async () => {
            Object.defineProperty(globalThis, 'crypto', { configurable: true, writable: true, value: {} });
            await mount();
            await press('create-button');
            await press('sign-in-button');
            await press('unknown-credential-button');
            expect(native.create).not.toHaveBeenCalled();
            expect(native.get).not.toHaveBeenCalled();
            expect(text('create-error')).toContain('crypto.getRandomValues is not there');
            expect(text('sign-in-error')).toContain('crypto.getRandomValues is not there');
            expect(text('unknown-credential-error')).toContain('crypto.getRandomValues is not there');
        });

        it('uses the settings of the tester', async () => {
            await mount();
            expect(text('authenticators-value')).toBe('platform');
            expect(text('time-limit-value')).toBe('none');
            expect(text('large-blob-support-value')).toBe('preferred');
            expect(text('prf-value')).toBe('no');
            expect(text('unsupported-extensions-value')).toBe('fail');

            await press('authenticators-button');
            await press('time-limit-button');
            await press('large-blob-support-button');
            await press('prf-button');
            await press('unsupported-extensions-button');
            expect(text('authenticators-value')).toBe('security-key');
            expect(text('time-limit-value')).toBe('10 s');
            expect(text('large-blob-support-value')).toBe('required');
            expect(text('prf-value')).toBe('yes');
            expect(text('unsupported-extensions-value')).toBe('skip');

            await press('create-button');
            expect(createRequest(0).extensions).toEqual({ prf: {}, largeBlob: { support: 'required' } });
            expect(createRequest(0).authenticatorSelection.authenticatorAttachment).toBe('cross-platform');
            expect(createSettings(0)).toEqual({
                authenticators: 'security-key',
                timeoutMs: TIME_LIMIT_MS,
                unsupportedExtensions: 'skip',
            });
            await press('sign-in-button');
            expect(getSettings(0)).toEqual({
                authenticators: 'security-key',
                preferImmediatelyAvailable: false,
                timeoutMs: TIME_LIMIT_MS,
                unsupportedExtensions: 'skip',
            });

            // the forced end of Android 9 to 13, no extension at all, both kinds of authenticator
            await press('authenticators-button');
            await press('time-limit-button');
            await press('large-blob-support-button');
            await press('prf-button');
            expect(text('authenticators-value')).toBe('any');
            expect(text('time-limit-value')).toBe('10 s, forced end');
            expect(text('large-blob-support-value')).toBe('none');
            await press('create-button');
            expect(createRequest(1)).not.toHaveProperty('extensions');
            expect(createRequest(1).authenticatorSelection).not.toHaveProperty('authenticatorAttachment');
            expect(createSettings(1)).toEqual({
                authenticators: 'any',
                timeoutMs: TIME_LIMIT_MS,
                forceTimeout: true,
                unsupportedExtensions: 'skip',
            });

            // and back to the first values
            await press('authenticators-button');
            await press('time-limit-button');
            await press('large-blob-support-button');
            expect(text('authenticators-value')).toBe('platform');
            expect(text('time-limit-value')).toBe('none');
            expect(text('large-blob-support-value')).toBe('preferred');
        });

        it('never asks a PRF output', async () => {
            await mount();
            await press('prf-button');
            await press('create-button');
            await press('sign-in-button');
            await press('blob-write-button');
            await press('blob-read-button');
            await press('unknown-credential-button');
            await press('second-request-button');
            expect(createRequest(0).extensions.prf).toEqual({});
            native.get.mock.calls.forEach(([json]) => {
                expect(JSON.parse(json).extensions?.prf).toBeUndefined();
            });
        });
    });

    describe('sign in', () => {
        it('without an id: asks every passkey of the relying party, takes the id of the test passkey', async () => {
            await mount();
            await press('sign-in-button');

            const request = getRequest();
            expect(request).toEqual({ rpId: 'xaman.app', challenge: request.challenge, userVerification: 'required' });
            expect(getSettings()).toEqual({ authenticators: 'platform', preferImmediatelyAvailable: false });
            expect(JSON.parse(text('sign-in-result')!)).toEqual({ ...assertion(request), rawId: CREDENTIAL });
            expect(text('sign-in-note')).toContain(TEXTS.challengeSame);
            expect(text('sign-in-note')).toContain('webauthn.get');
            expect(text('sign-in-note')).toContain(TEXTS.userHandleTest);
            expect(text('credential-id-value')).toBe(CREDENTIAL);
        });

        it('with the id of the test passkey: asks only that passkey', async () => {
            await mount();
            await press('create-button');
            await press('sign-in-button');
            expect(getRequest().allowCredentials).toEqual([{ type: 'public-key', id: CREDENTIAL }]);
            expect(JSON.parse(text('sign-in-result')!).id).toBe(CREDENTIAL);

            // "forget" takes the id from the page only: no native call
            await press('forget-button');
            expect(text('credential-id-value')).toBe(TEXTS.noCredentialId);
            await press('sign-in-button');
            expect(getRequest(1)).not.toHaveProperty('allowCredentials');
            expect(native.cancel).not.toHaveBeenCalled();
        });

        it('shows a security key result that has no user handle, when the request had the id', async () => {
            await mount();
            await press('create-button');
            native.get.mockImplementation(async (json: string) =>
                JSON.stringify(assertion(JSON.parse(json), { userHandle: null })),
            );
            await press('sign-in-button');
            expect(JSON.parse(text('sign-in-result')!).id).toBe(CREDENTIAL);
            expect(text('sign-in-note')).toContain(TEXTS.userHandleNone);
        });

        it('does not show the result of a passkey that is not the test passkey, and does not take its id', async () => {
            native.get.mockImplementation(async (json: string) =>
                JSON.stringify(
                    assertion(JSON.parse(json), { id: OTHER_CREDENTIAL, userHandle: base64Url('a real user') }),
                ),
            );
            await mount();
            await press('sign-in-button');
            expect(text('sign-in-result')).toBeUndefined();
            expect(text('sign-in-error')).toBe(TEXTS.notTheTestPasskey);
            expect(text('sign-in-note')).toBeUndefined();
            expect(text('credential-id-value')).toBe(TEXTS.noCredentialId);
            expect(JSON.stringify(tree.toJSON())).not.toContain(OTHER_CREDENTIAL);

            // so the large blob calls still have no passkey to work on
            native.get.mockClear();
            await press('blob-write-button');
            await press('blob-read-button');
            expect(native.get).not.toHaveBeenCalled();
        });

        it('does not show the result of another passkey that answers a request for the test passkey', async () => {
            await mount();
            await press('create-button');
            native.get.mockImplementation(async (json: string) =>
                JSON.stringify(assertion(JSON.parse(json), { id: OTHER_CREDENTIAL, userHandle: null })),
            );
            await press('sign-in-button');
            expect(text('sign-in-result')).toBeUndefined();
            expect(text('sign-in-error')).toBe(TEXTS.notTheTestPasskey);
            expect(text('credential-id-value')).toBe(CREDENTIAL);
        });
    });

    describe('large blob', () => {
        it('makes no call without the id of the test passkey', async () => {
            await mount();
            await press('blob-write-button');
            await press('blob-read-button');
            await press('excluded-button');
            expect(native.get).not.toHaveBeenCalled();
            expect(native.create).not.toHaveBeenCalled();
            expect(getRandomValues).not.toHaveBeenCalled();
            expect(text('blob-write-error')).toBe(TEXTS.needsCredentialId);
            expect(text('blob-read-error')).toBe(TEXTS.needsCredentialId);
            expect(text('excluded-error')).toBe(TEXTS.needsCredentialId);
        });

        it('writes the fixed test text to the test passkey only', async () => {
            await mount();
            await press('create-button');
            await press('blob-write-button');

            const request = getRequest();
            expect(request).toEqual({
                rpId: 'xaman.app',
                challenge: request.challenge,
                userVerification: 'required',
                allowCredentials: [{ type: 'public-key', id: CREDENTIAL }],
                extensions: { largeBlob: { write: base64Url(TEST_BLOB_TEXT) } },
            });
            expect(JSON.parse(text('blob-write-result')!).clientExtensionResults).toEqual({
                largeBlob: { written: true },
            });
            expect(text('blob-write-note')).toContain('largeBlob.written: true');
        });

        it('reads the blob of the test passkey, and compares it with the test text', async () => {
            await mount();
            await press('create-button');

            native.get.mockImplementation(async (json: string) =>
                JSON.stringify(assertion(JSON.parse(json), { blob: base64Url(TEST_BLOB_TEXT) })),
            );
            await press('blob-read-button');
            const request = getRequest();
            expect(request.allowCredentials).toEqual([{ type: 'public-key', id: CREDENTIAL }]);
            expect(request.extensions).toEqual({ largeBlob: { read: true } });
            expect(JSON.parse(text('blob-read-result')!).clientExtensionResults).toEqual({
                largeBlob: { blob: base64Url(TEST_BLOB_TEXT) },
            });
            expect(text('blob-read-note')).toContain(`"${TEST_BLOB_TEXT}" (${TEXTS.blobEqual})`);

            native.get.mockImplementation(async (json: string) =>
                JSON.stringify(assertion(JSON.parse(json), { blob: base64Url('other text') })),
            );
            await press('blob-read-button');
            expect(text('blob-read-note')).toContain(`"other text" (${TEXTS.blobOther})`);

            // an authenticator that did not do the extension: no largeBlob value in the result
            native.get.mockImplementation(async (json: string) => JSON.stringify(assertion(JSON.parse(json))));
            await press('blob-read-button');
            expect(text('blob-read-note')).toContain(TEXTS.blobNone);

            // bytes that are no text
            native.get.mockImplementation(async (json: string) =>
                JSON.stringify(assertion(JSON.parse(json), { blob: bytesToBase64Url([0xff, 0xfe, 0xfd]) })),
            );
            await press('blob-read-button');
            expect(text('blob-read-note')).toContain(TEXTS.blobNotText);
            expect(bytesToText(new Uint8Array([0xff]))).toBeUndefined();
        });

        it('shows LARGE_BLOB_NOT_SUPPORTED raw', async () => {
            await mount();
            await press('create-button');
            native.get.mockRejectedValue(nativeError(PasskeyErrors.LARGE_BLOB_NOT_SUPPORTED));
            await press('blob-write-button');
            expect(JSON.parse(text('blob-write-error')!).code).toBe(PasskeyErrors.LARGE_BLOB_NOT_SUPPORTED);
            expect(text('blob-write-result')).toBeUndefined();
        });
    });

    describe('the end of a request', () => {
        it('calls cancel without and with force, and shows each raw value', async () => {
            await mount();
            const values = [
                PasskeyCancelResults.ENDED,
                PasskeyCancelResults.CANNOT_CLOSE,
                PasskeyCancelResults.NOTHING_OPEN,
            ];
            for (const value of values) {
                native.cancel.mockResolvedValueOnce(value);
                await press('cancel-button');
                expect(text('cancel-result')).toBe(value);
            }
            expect(native.cancel).toHaveBeenCalledTimes(3);
            native.cancel.mock.calls.forEach(([options]) => expect(options).toEqual({ force: false }));

            native.cancel.mockResolvedValueOnce(PasskeyCancelResults.FORCED);
            await press('cancel-force-button');
            expect(native.cancel).toHaveBeenLastCalledWith({ force: true });
            expect(text('cancel-result')).toBe(PasskeyCancelResults.FORCED);

            // a native call that fails: the layer gives FAILED
            native.cancel.mockRejectedValueOnce(new Error('no answer'));
            await press('cancel-button');
            expect(text('cancel-result')).toBe(PasskeyCancelResults.FAILED);
        });

        it('shows CANCELLED raw when the user closes the sheet, with the values of the OS', async () => {
            const userInfo = {
                platform: 'ios',
                domain: 'com.apple.AuthenticationServices.AuthorizationError',
                code: 1001,
                description: 'The operation couldn’t be completed.',
            };
            native.get.mockRejectedValue(nativeError(PasskeyErrors.CANCELLED, userInfo));
            await mount();
            await press('sign-in-button');
            expect(JSON.parse(text('sign-in-error')!)).toEqual({
                name: 'PasskeyError',
                message: 'native detail of CANCELLED',
                code: PasskeyErrors.CANCELLED,
                native: userInfo,
            });
            expect(text('sign-in-result')).toBeUndefined();
        });

        it('"sign in, then cancel()": calls cancel after the delay, while the request is open', async () => {
            jest.useFakeTimers();
            let reject: (error: Error) => void = () => {};
            native.get.mockImplementation(
                () =>
                    new Promise<string>((_resolve, rejectGet) => {
                        reject = rejectGet;
                    }),
            );
            native.cancel.mockImplementation(async () => {
                reject(nativeError(PasskeyErrors.CANCELLED, { platform: 'ios', endedBy: 'module' }));
                return PasskeyCancelResults.ENDED;
            });
            await mount();
            await press('sign-in-then-cancel-button');
            expect(native.get).toHaveBeenCalledTimes(1);
            expect(text('sign-in-note')).toBe(TEXTS.open);

            await act(async () => {
                jest.advanceTimersByTime(CANCEL_DELAY_MS - 1);
                await flush();
            });
            expect(native.cancel).not.toHaveBeenCalled();

            await act(async () => {
                jest.advanceTimersByTime(1);
                await flush();
            });
            expect(native.cancel).toHaveBeenCalledTimes(1);
            expect(native.cancel).toHaveBeenCalledWith({ force: false });
            expect(text('cancel-result')).toBe(PasskeyCancelResults.ENDED);
            expect(JSON.parse(text('sign-in-error')!)).toMatchObject({
                code: PasskeyErrors.CANCELLED,
                native: { platform: 'ios', endedBy: 'module' },
            });
        });

        it('"sign in, then cancel()": the timer is for its own sign-in, it does not end a later request', async () => {
            jest.useFakeTimers();
            await mount();
            // this sign-in has its answer at once
            await press('sign-in-then-cancel-button');
            expect(JSON.parse(text('sign-in-result')!).id).toBe(CREDENTIAL);

            // a later request is open when the delay of the first one passes
            native.create.mockImplementation(() => new Promise<string>(() => {}));
            await act(async () => {
                jest.advanceTimersByTime(CANCEL_DELAY_MS - 2000);
                await flush();
            });
            await press('create-button');
            expect(text('create-note')).toBe(TEXTS.open);
            await act(async () => {
                jest.advanceTimersByTime(CANCEL_DELAY_MS * 2);
                await flush();
            });
            expect(native.cancel).not.toHaveBeenCalled();
            expect(text('create-note')).toBe(TEXTS.open);
            expect(text('cancel-empty')).toBeDefined();
        });

        it('"sign in, then cancel()": a sign-in that ends with an error stops its timer too', async () => {
            jest.useFakeTimers();
            native.get.mockRejectedValue(nativeError(PasskeyErrors.CANCELLED));
            await mount();
            await press('sign-in-then-cancel-button');
            expect(JSON.parse(text('sign-in-error')!).code).toBe(PasskeyErrors.CANCELLED);
            await act(async () => {
                jest.advanceTimersByTime(CANCEL_DELAY_MS * 2);
                await flush();
            });
            expect(native.cancel).not.toHaveBeenCalled();
        });

        it('shows TIMED_OUT of a time limit raw, with the mark of the module', async () => {
            native.create.mockRejectedValue(
                nativeError(PasskeyErrors.TIMED_OUT, { platform: 'android', endedBy: 'module' }),
            );
            await mount();
            await press('time-limit-button');
            await press('time-limit-button');
            await press('create-button');
            expect(createSettings()).toMatchObject({ timeoutMs: TIME_LIMIT_MS, forceTimeout: true });
            expect(JSON.parse(text('create-error')!)).toMatchObject({
                code: PasskeyErrors.TIMED_OUT,
                native: { platform: 'android', endedBy: 'module' },
            });
            expect(text('create-result')).toBeUndefined();
            expect(text('credential-id-value')).toBe(TEXTS.noCredentialId);
        });
    });

    describe('error values', () => {
        it.each(Object.values(PasskeyErrors))('shows %s of the native module raw (create, get)', async (code) => {
            const userInfo = { platform: 'android', type: `test.TYPE_${code}`, message: 'raw message', class: 'c' };
            native.create.mockRejectedValue(nativeError(code, userInfo));
            native.get.mockRejectedValue(nativeError(code, userInfo));
            await mount();
            await press('create-button');
            await press('sign-in-button');
            const expected = { name: 'PasskeyError', message: `native detail of ${code}`, code, native: userInfo };
            expect(JSON.parse(text('create-error')!)).toEqual(expected);
            expect(JSON.parse(text('sign-in-error')!)).toEqual(expected);
            expect(text('create-result')).toBeUndefined();
            expect(text('sign-in-result')).toBeUndefined();
            expect(text('log-result')).toContain(`#2 create: error ${code}`);
            expect(text('log-result')).toContain(`#3 get: error ${code}`);
        });

        it('shows an error of the native module that has no known value as FAILED, with its raw values', async () => {
            native.create.mockRejectedValue(nativeError('E_SOMETHING_NEW', { platform: 'ios', domain: 'd', code: 7 }));
            await mount();
            await press('create-button');
            expect(JSON.parse(text('create-error')!)).toMatchObject({
                code: PasskeyErrors.FAILED,
                message: 'native detail of E_SOMETHING_NEW',
                native: { platform: 'ios', domain: 'd', code: 7 },
            });
        });

        it('shows a result of the native module that is not complete as FAILED', async () => {
            native.create.mockResolvedValue('not JSON');
            await mount();
            await press('create-button');
            expect(JSON.parse(text('create-error')!)).toMatchObject({ code: PasskeyErrors.FAILED });
            expect(text('credential-id-value')).toBe(TEXTS.noCredentialId);
        });

        it('"unknown passkey id": asks a random id, only for passkeys on this device', async () => {
            native.get.mockRejectedValue(nativeError(PasskeyErrors.NO_CREDENTIAL));
            await mount();
            await press('create-button');
            await press('unknown-credential-button');
            // never a security key: the system shows a sheet for it and gives no NO_CREDENTIAL
            await press('authenticators-button');
            await press('unknown-credential-button');
            await press('authenticators-button');
            await press('unknown-credential-button');
            expect(text('authenticators-value')).toBe('any');
            expect(getSettings(1)).toEqual({ authenticators: 'platform', preferImmediatelyAvailable: true });
            expect(getSettings(2)).toEqual({ authenticators: 'platform', preferImmediatelyAvailable: true });

            const request = getRequest();
            expect(request.allowCredentials).toHaveLength(1);
            const { id } = request.allowCredentials[0];
            expect(id).toMatch(BASE64URL);
            expect(id).toHaveLength(43);
            expect(id).not.toBe(CREDENTIAL);
            expect(id).not.toBe(request.challenge);
            expect(getSettings()).toEqual({ authenticators: 'platform', preferImmediatelyAvailable: true });
            expect(JSON.parse(text('unknown-credential-error')!).code).toBe(PasskeyErrors.NO_CREDENTIAL);
            expect(text('credential-id-value')).toBe(CREDENTIAL);
        });

        it('"create again, excluded": gives the id of the test passkey as excludeCredentials', async () => {
            await mount();
            await press('create-button');
            native.create.mockRejectedValue(nativeError(PasskeyErrors.CREDENTIAL_EXCLUDED));
            await press('excluded-button');
            expect(createRequest(1).excludeCredentials).toEqual([{ type: 'public-key', id: CREDENTIAL }]);
            expect(createRequest(1).user.id).toBe(TEST_USER_ID);
            expect(JSON.parse(text('excluded-error')!).code).toBe(PasskeyErrors.CREDENTIAL_EXCLUDED);
            // the box of the first create keeps its result
            expect(JSON.parse(text('create-result')!).id).toBe(CREDENTIAL);
        });

        it('"create again, excluded": always the passkey provider of the phone, with a note', async () => {
            await mount();
            await press('create-button');
            native.create.mockRejectedValue(nativeError(PasskeyErrors.CREDENTIAL_EXCLUDED));
            for (const authenticators of ['security-key', 'any']) {
                await press('authenticators-button');
                expect(text('authenticators-value')).toBe(authenticators);
                await press('excluded-button');
                expect(native.create.mock.calls[native.create.mock.calls.length - 1][1]).toEqual({
                    authenticators: 'platform',
                });
                expect(createRequest(native.create.mock.calls.length - 1).authenticatorSelection).toMatchObject({
                    authenticatorAttachment: 'platform',
                });
            }
            // the other rows still use the setting
            native.create.mockRejectedValue(nativeError(PasskeyErrors.CANCELLED));
            await press('create-button');
            expect(native.create.mock.calls[native.create.mock.calls.length - 1][1]).toEqual({ authenticators: 'any' });

            expect(TEXTS.errorsFooter).toContain('always ask the passkey provider of the phone');
            expect(TEXTS.errorsFooter).toContain('iOS before 17.4 does not use the exclude list');
            expect(TEXTS.errorsFooter).toContain('security key');
            expect(tree.root.findAll((node) => node.props.children === TEXTS.errorsFooter).length).toBeGreaterThan(0);
        });

        it('"two requests at the same time": the second one has its own box and its own challenge', async () => {
            native.get
                .mockImplementationOnce(async (json: string) => JSON.stringify(assertion(JSON.parse(json))))
                .mockRejectedValueOnce(nativeError(PasskeyErrors.IN_PROGRESS));
            await mount();
            await press('second-request-button');
            expect(native.get).toHaveBeenCalledTimes(2);
            expect(getRequest(0).challenge).not.toBe(getRequest(1).challenge);
            expect(JSON.parse(text('sign-in-result')!).id).toBe(CREDENTIAL);
            expect(JSON.parse(text('second-request-error')!).code).toBe(PasskeyErrors.IN_PROGRESS);
            expect(text('second-request-result')).toBeUndefined();
        });
    });

    describe('the log', () => {
        it('has a line for the start and for the end of each call, in order', async () => {
            await mount();
            expect(text('log-result')).toMatch(/^#1 status: started\n#1 status: result after \d+ ms$/);
            await press('create-button');
            await press('cancel-force-button');
            await press('blob-read-button');
            const lines = text('log-result')!.split('\n');
            expect(lines).toHaveLength(8);
            expect(lines[2]).toBe('#2 create: started');
            expect(lines[3]).toMatch(/^#2 create: result after \d+ ms$/);
            expect(lines[4]).toBe('#3 cancel({ force: true }): started');
            expect(lines[5]).toMatch(/^#3 cancel\(\{ force: true \}\): result after \d+ ms$/);
            expect(lines[6]).toBe('#4 get, largeBlob read: started');
        });
    });

    describe('when the user leaves the page', () => {
        it('makes no native call when no request is open', async () => {
            await mount();
            await press('create-button');
            await press('sign-in-button');
            act(() => tree.unmount());
            expect(native.cancel).not.toHaveBeenCalled();
        });

        it('ends the request that is open (without force), and shows nothing of a late answer', async () => {
            let resolve: (json: string) => void = () => {};
            native.get.mockImplementation(
                (json: string) =>
                    new Promise<string>((resolveGet) => {
                        resolve = () => resolveGet(JSON.stringify(assertion(JSON.parse(json))));
                    }),
            );
            const error = jest.spyOn(console, 'error').mockImplementation(() => {});
            await mount();
            await press('sign-in-button');
            expect(native.cancel).not.toHaveBeenCalled();

            act(() => tree.unmount());
            expect(native.cancel).toHaveBeenCalledTimes(1);
            expect(native.cancel).toHaveBeenCalledWith({ force: false });

            await act(async () => {
                resolve('');
                await flush();
            });
            expect(error).not.toHaveBeenCalled();
            error.mockRestore();
        });

        it('stops the timer of "sign in, then cancel()": one cancel, for the open request', async () => {
            jest.useFakeTimers();
            native.get.mockImplementation(() => new Promise<string>(() => {}));
            await mount();
            await press('sign-in-then-cancel-button');
            act(() => tree.unmount());
            expect(native.cancel).toHaveBeenCalledTimes(1);
            await act(async () => {
                jest.advanceTimersByTime(CANCEL_DELAY_MS * 2);
                await flush();
            });
            expect(native.cancel).toHaveBeenCalledTimes(1);
        });
    });
});
