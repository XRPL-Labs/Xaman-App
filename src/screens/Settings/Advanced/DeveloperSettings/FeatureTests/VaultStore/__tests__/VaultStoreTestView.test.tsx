/**
 * Feature test: the VaultStore page (issue 745).
 *
 * This test belongs to the page: the page changes it, with the mocks that the page needs (see README.md of
 * the Feature tests folder).
 *
 * The page runs here on the real JS layer of the store (`@common/libs/vaultStore`) and a double of the native
 * module. The double has every function that the real module has: the ones that the page may reach, and the
 * ones that it must never reach (the list of the items, the list of the keys, the vault functions). After
 * each test: no forbidden function was called, and every call that takes a name got a fixed test name (the
 * test entry, or one of the two test keys). The biometric module of the app is a double too: the page may
 * call `authenticate` only.
 */
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';

import React from 'react';
import { NativeModules } from 'react-native';
import renderer, { act, ReactTestRenderer } from 'react-test-renderer';

import { AppScreens } from '@common/constants';

import { FEATURE_TEST_PAGES } from '../../pages';
import { Biometric } from '@common/libs/biometric';

import {
    AGREEMENT_PEER_NUMBER,
    BIOMETRIC_REASON,
    HOW_TO_CHECK,
    KEY_PROMPT,
    READ_PROMPT,
    RESOLVED_WITHOUT_VALUE,
    SECOND_CALL_AFTER_MS,
    SIGN_MESSAGE,
    TEST_ENTRY_NAME,
    TEST_ENTRY_VALUE,
    TEST_KEY_IDS,
    TEXTS,
} from '../constants';
import VaultStoreTestView from '..';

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
jest.mock('@components/General', () => ({ Header: 'Header', Button: 'Button', Switch: 'Switch' }));
jest.mock('@components/General/Icon', () => ({ Icon: 'Icon' }));
jest.mock('@components/General/TouchableDebounce', () => {
    const { View: MockView } = jest.requireActual('react-native');
    return { TouchableDebounce: MockView };
});
jest.mock('@components/General/Switch', () => ({ Switch: 'Switch' }));
jest.mock('@common/libs/biometric', () => ({
    Biometric: { authenticate: jest.fn(), isSensorAvailable: jest.fn(), refreshAuthenticationKey: jest.fn() },
}));

const PAGE = FEATURE_TEST_PAGES.VaultStore;
const ID = PAGE.viewTestID;

/* The double of the native module ==================================================================== */
// the functions of the store that the page may reach
const STORE_ALLOWED = ['storeGetInfo', 'storeSetItem', 'storeGetItem', 'storeRemoveItem', 'storeHasItem'] as const;
const KEY_ALLOWED = [
    'hardwareKeyCreate',
    'hardwareKeyGetInfo',
    'hardwareKeySign',
    'hardwareKeyAgreement',
    'hardwareKeyDelete',
] as const;
const ALLOWED = [...STORE_ALLOWED, ...KEY_ALLOWED] as const;
// of these, the ones that take the name of an item as their first argument
const WITH_NAME = ['storeSetItem', 'storeGetItem', 'storeRemoveItem', 'storeHasItem'] as const;
// and the ones that take the id of a key as their first argument
const WITH_KEY_ID = KEY_ALLOWED;
// every other function of the native module: the lists of the store and the vault functions
const FORBIDDEN = [
    'storeListKeys',
    'hardwareKeyList',
    'createVault',
    'openVault',
    'vaultExist',
    'purgeVault',
    'reKeyVault',
    'reKeyBatchVaults',
    'getStorageEncryptionKey',
    'isStorageEncryptionKeyExist',
    'isMigrationRequired',
    'getKeychainGroupInfo',
    'inspectVaultHealth',
    'clearStorage',
    'wipeLocalDatastore',
];

type Native = Record<string, jest.Mock>;

const INFO = {
    version: 1,
    platform: 'android',
    osVersion: '16',
    osApiLevel: 36,
    maxKeyLength: 128,
    maxValueBytes: 8192,
    maxKeyIdLength: 64,
    authentication: true,
    authenticationValiditySeconds: 10,
    clearPending: false,
    hardwareKeys: { available: true, hardware: 'strongBox', algorithms: ['p256'], purposes: ['sign', 'keyAgreement'] },
};

// a rejection as the native module of iOS sends it (docs/vault-store.md, "Errors")
const nativeError = (code: string, message: string, userInfo: Record<string, unknown>) =>
    Object.assign(new Error(message), { code, userInfo });

const originalModule: any = NativeModules.VaultManagerModule;

const makeNative = (): Native => {
    const native: Native = {};
    FORBIDDEN.forEach((name) => {
        native[name] = jest.fn(() => Promise.resolve(undefined));
    });
    // the names that the global mock of the module has are forbidden too
    Object.keys(originalModule || {}).forEach((name) => {
        if (typeof originalModule[name] === 'function') native[name] = jest.fn(() => Promise.resolve(undefined));
    });
    native.storeGetInfo = jest.fn(() => Promise.resolve(INFO));
    native.storeSetItem = jest.fn(() => Promise.resolve(true));
    native.storeGetItem = jest.fn(() => Promise.resolve(TEST_ENTRY_VALUE));
    native.storeRemoveItem = jest.fn(() => Promise.resolve(true));
    native.storeHasItem = jest.fn(() => Promise.resolve(true));
    // the test keys: real P-256 keys of Node, so that the checks of the page run on real values
    const signKey = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
    const agreementKey = crypto.createECDH('prime256v1');
    agreementKey.generateKeys();
    const keys: Record<string, any> = {};
    const publicKeyHex = (keyId: string) =>
        keyId === TEST_KEY_IDS.sign
            ? signKey.publicKey.export({ format: 'der', type: 'spki' }).subarray(-65).toString('hex')
            : agreementKey.getPublicKey('hex');
    native.hardwareKeyCreate = jest.fn((keyId: string, options: any) => {
        if (keys[keyId]) return Promise.reject(nativeError('ALREADY_EXISTS', 'a key with this id exists', {}));
        keys[keyId] = {
            keyId,
            algorithm: 'p256',
            purpose: options.purpose,
            requireAuthentication: !!options.requireAuthentication,
            hardware: 'trustedEnvironment',
            publicKey: publicKeyHex(keyId),
        };
        return Promise.resolve(keys[keyId]);
    });
    native.hardwareKeyGetInfo = jest.fn((keyId: string) => Promise.resolve(keys[keyId] ?? null));
    native.hardwareKeySign = jest.fn((keyId: string, data: string) =>
        Promise.resolve(
            crypto
                .sign('sha256', Buffer.from(data, 'hex'), { key: signKey.privateKey, dsaEncoding: 'ieee-p1363' })
                .toString('hex'),
        ),
    );
    native.hardwareKeyAgreement = jest.fn((keyId: string, publicKey: string) =>
        Promise.resolve(agreementKey.computeSecret(Buffer.from(publicKey, 'hex')).toString('hex').toUpperCase()),
    );
    native.hardwareKeyDelete = jest.fn((keyId: string) => {
        const had = !!keys[keyId];
        delete keys[keyId];
        return Promise.resolve(had);
    });
    return native;
};



/* The page under test ==================================================================== */
describe('the VaultStore test page', () => {
    let tree: ReactTestRenderer | undefined;
    let native: Native | undefined;
    let consoleError: jest.SpyInstance;

    const flush = async () => {
        await act(async () => {
            for (let i = 0; i < 10; i++) await Promise.resolve();
        });
    };

    const mount = async (module: Native | undefined | 'keep') => {
        if (module !== 'keep') {
            native = module;
            NativeModules.VaultManagerModule = module as any;
        }
        act(() => {
            tree = renderer.create(<VaultStoreTestView />);
        });
        await flush();
    };

    const nodes = (testID: string) => tree!.root.findAll((node) => node.props.testID === testID);
    const has = (testID: string) => nodes(testID).length > 0;
    const text = (testID: string): string => {
        const found = nodes(testID);
        expect(found.length).toBeGreaterThan(0);
        const { children } = found[found.length - 1].props;
        return Array.isArray(children) ? children.join('') : `${children}`;
    };
    const control = (testID: string) => {
        const found = nodes(testID);
        expect(found.length).toBeGreaterThan(0);
        return found[0];
    };
    const press = async (testID: string) => {
        act(() => {
            control(testID).props.onPress();
        });
        await flush();
    };

    beforeEach(() => {
        consoleError = jest.spyOn(console, 'error').mockImplementation(() => {});
    });

    afterEach(() => {
        if (tree) act(() => tree!.unmount());
        tree = undefined;

        // the safety rule of the page, for every test
        if (native) {
            const module = native;
            Object.keys(module)
                .filter((name) => !(ALLOWED as readonly string[]).includes(name))
                .forEach((name) => expect([name, module[name].mock.calls]).toEqual([name, []]));
            WITH_NAME.forEach((name) => {
                const calls = module[name] ? module[name].mock.calls : [];
                calls.forEach((call) => expect([name, call[0]]).toEqual([name, TEST_ENTRY_NAME]));
            });
            WITH_KEY_ID.forEach((name) => {
                const calls = module[name] ? module[name].mock.calls : [];
                calls.forEach((call) =>
                    expect([name, Object.values(TEST_KEY_IDS).includes(call[0])]).toEqual([name, true]),
                );
            });
        }
        native = undefined;
        NativeModules.VaultManagerModule = originalModule;

        // the biometric module: the prompt only, never a new key
        expect((Biometric.refreshAuthenticationKey as jest.Mock).mock.calls).toEqual([]);
        expect((Biometric.isSensorAvailable as jest.Mock).mock.calls).toEqual([]);
        (Biometric.authenticate as jest.Mock).mockReset();

        // no React warning (for example a state that is set after the page is gone)
        expect(consoleError.mock.calls).toEqual([]);
        consoleError.mockRestore();
    });

    it('is the screen of its entry in the list, and hides the tab bar', () => {
        expect(VaultStoreTestView.screenName).toBe(AppScreens.Settings.FeatureTests.VaultStore);
        expect(VaultStoreTestView.screenName).toBe(PAGE.screen);
        expect(VaultStoreTestView.options()).toEqual({ bottomTabs: { visible: false } });
    });

    it('has its root test id, the name of the module in the header, and the note about the removal', async () => {
        await mount(makeNative());

        expect(has(PAGE.viewTestID)).toBe(true);
        const header = tree!.root.find((node) => (node.type as any) === 'Header');
        expect(header.props.centerComponent).toEqual({ text: PAGE.title });
        expect(text(`${ID}-note`)).toContain('Tap "Remove test data" before you leave this page');
    });

    it('has a fixed test name and a fixed test value that the store accepts, and shows both', async () => {
        expect(TEST_ENTRY_NAME).toMatch(/^[A-Za-z0-9._-]{1,128}$/);
        expect(TEST_ENTRY_NAME).toContain('feature-test');
        expect(Buffer.byteLength(TEST_ENTRY_VALUE, 'utf8')).toBeLessThanOrEqual(8192);
        expect(TEST_ENTRY_VALUE).toContain('not a secret');

        await mount(makeNative());
        expect(text(`${ID}-entry-name`)).toBe(TEST_ENTRY_NAME);
        expect(text(`${ID}-entry-value`)).toBe(TEST_ENTRY_VALUE);
        expect(text(`${ID}-entry-state`)).toBe(TEXTS.entryUnknown);
    });

    it('has a test id on every control, and the delete control is always there and never disabled', async () => {
        await mount(makeNative());

        ['info', 'create', 'exists', 'read', 'remove'].forEach((name) => {
            expect(typeof control(`${ID}-${name}-button`).props.onPress).toBe('function');
            expect(text(`${ID}-${name}-status`)).toMatch(name === 'info' ? /^Resolved \(\d+ ms\)$/ : /^Not called yet$/);
            expect(has(`${ID}-${name}-box`)).toBe(true);
        });
        expect(typeof control(`${ID}-require-authentication-switch`).props.onChange).toBe('function');
        expect(control(`${ID}-remove-button`).props.isDisabled).toBe(false);

        // also while its own call and another call are on their way
        native!.storeRemoveItem.mockImplementation(() => new Promise(() => {}));
        native!.storeGetItem.mockImplementation(() => new Promise(() => {}));
        await press(`${ID}-read-button`);
        await press(`${ID}-remove-button`);
        expect(control(`${ID}-read-button`).props.isDisabled).toBe(true);
        expect(control(`${ID}-remove-button`).props.isDisabled).toBe(false);
        await press(`${ID}-remove-button`);
        expect(native!.storeRemoveItem).toHaveBeenCalledTimes(2);
    });

    describe('import and mount', () => {
        it('does no native call at import', () => {
            native = makeNative();
            NativeModules.VaultManagerModule = native as any;

            jest.isolateModules(() => {
                // eslint-disable-next-line global-require
                const page = require('..').default;
                expect(typeof page).toBe('function');
            });

            Object.keys(native).forEach((name) => expect([name, native![name].mock.calls]).toEqual([name, []]));
        });

        it('reads only the support values at mount, and shows them', async () => {
            await mount(makeNative());

            expect(native!.storeGetInfo.mock.calls).toEqual([[]]);
            WITH_NAME.forEach((name) => expect(native![name]).not.toHaveBeenCalled());

            expect(text(`${ID}-support-store`)).toBe(TEXTS.inThisBuild);
            expect(text(`${ID}-support-system`)).toBe('android 16 (API 36)');
            expect(text(`${ID}-support-authentication`)).toBe('Yes');
            expect(text(`${ID}-support-validity`)).toBe('10 s');
            expect(text(`${ID}-support-limits`)).toBe('128 / 8192 bytes');
            expect(text(`${ID}-support-hardware-keys`)).toBe('Yes, strongBox, sign + keyAgreement');
            expect(text(`${ID}-support-clear-pending`)).toBe('No');
            expect(has(`${ID}-no-screen-lock`)).toBe(false);
            // the raw result
            expect(JSON.parse(text(`${ID}-info-box-result`))).toEqual(INFO);
            expect(has(`${ID}-info-box-error`)).toBe(false);
        });

        it('reads the support values again on a tap, and says when the phone has no screen lock', async () => {
            await mount(makeNative());
            const info = { ...INFO, platform: 'ios', osApiLevel: undefined, authentication: false };
            native!.storeGetInfo.mockResolvedValue(info);
            await press(`${ID}-info-button`);

            expect(native!.storeGetInfo.mock.calls).toEqual([[], []]);
            expect(text(`${ID}-support-authentication`)).toBe('No');
            expect(text(`${ID}-support-system`)).toBe('ios 16');
            expect(text(`${ID}-no-screen-lock`)).toContain('AUTH_NOT_AVAILABLE');
        });

        it('shows the raw error when the support read fails', async () => {
            const module = makeNative();
            module.storeGetInfo.mockRejectedValue(
                nativeError('OPERATION_FAILED', 'the store is not clean', {
                    platform: 'android',
                    operation: 'storeGetInfo',
                }),
            );
            await mount(module);

            expect(text(`${ID}-support-store`)).toBe(TEXTS.failed);
            expect(text(`${ID}-info-box-error`)).toContain('"code": "OPERATION_FAILED"');
            expect(text(`${ID}-info-box-error`)).toContain('the store is not clean');
            expect(text(`${ID}-support-authentication`)).toBe(TEXTS.unknownValue);
        });
    });

    describe('without the store in the build', () => {
        const allControlsSayNotSupported = async () => {
            expect(text(`${ID}-support-store`)).toBe(TEXTS.notInThisBuild);
            expect(text(`${ID}-info-box-error`)).toContain('"code": "NOT_SUPPORTED"');
            expect(text(`${ID}-info-box-error`)).toContain('storeGetInfo: not in this version of the app');
            expect(text(`${ID}-info-status`)).toMatch(/^Not supported in this build/);

            const operations: Record<string, string> = {
                create: 'storeSetItem',
                exists: 'storeHasItem',
                read: 'storeGetItem',
                remove: 'storeRemoveItem',
            };
            for (const name of Object.keys(operations)) {
                await press(`${ID}-${name}-button`);
                expect(text(`${ID}-${name}-status`)).toMatch(/^Not supported in this build/);
                expect(text(`${ID}-${name}-box-error`)).toContain('"code": "NOT_SUPPORTED"');
                expect(text(`${ID}-${name}-box-error`)).toContain(`${operations[name]}: not in this version of the app`);
                expect(has(`${ID}-${name}-box-result`)).toBe(false);
            }
            expect(text(`${ID}-entry-state`)).toBe(TEXTS.entryUnknown);
            expect(text(`${ID}-read-verdict`)).toBe(TEXTS.unknownValue);
        };

        it('renders and reports "not in this build" when there is no native module', async () => {
            await mount(undefined);
            await allControlsSayNotSupported();
        });

        it('renders and reports "not in this build" when the module has the vault functions only', async () => {
            const module = makeNative();
            ALLOWED.forEach((name) => delete module[name]);
            await mount(module);
            await allControlsSayNotSupported();
        });

        it('reports one function that is not in the build, and the others work', async () => {
            const module = makeNative();
            const { storeHasItem } = module;
            delete module.storeHasItem;
            await mount(module);

            await press(`${ID}-exists-button`);
            expect(text(`${ID}-exists-status`)).toMatch(/^Not supported in this build/);
            expect(text(`${ID}-exists-box-error`)).toContain('storeHasItem: not in this version of the app');

            await press(`${ID}-create-button`);
            expect(text(`${ID}-create-status`)).toMatch(/^Resolved/);

            // back for the check after the test
            module.storeHasItem = storeHasItem;
        });
    });

    describe('the test entry', () => {
        it('creates the entry with the fixed name and value, with authentication by default', async () => {
            await mount(makeNative());
            await press(`${ID}-create-button`);

            expect(native!.storeSetItem.mock.calls).toEqual([
                [TEST_ENTRY_NAME, TEST_ENTRY_VALUE, { requireAuthentication: true }],
            ]);
            expect(text(`${ID}-create-box-result`)).toBe(RESOLVED_WITHOUT_VALUE);
            expect(has(`${ID}-create-box-error`)).toBe(false);
            expect(text(`${ID}-create-status`)).toMatch(/^Resolved \(\d+ ms\)$/);
            expect(text(`${ID}-entry-state`)).toBe(TEXTS.entryPresent);
        });

        it('creates the entry without authentication when the switch is off', async () => {
            await mount(makeNative());
            expect(control(`${ID}-require-authentication-switch`).props.checked).toBe(true);
            act(() => control(`${ID}-require-authentication-switch`).props.onChange(false));
            expect(control(`${ID}-require-authentication-switch`).props.checked).toBe(false);
            await press(`${ID}-create-button`);

            expect(native!.storeSetItem.mock.calls).toEqual([
                [TEST_ENTRY_NAME, TEST_ENTRY_VALUE, { requireAuthentication: false }],
            ]);
        });

        it('shows the raw error of a create on a phone with no screen lock', async () => {
            await mount(makeNative());
            native!.storeSetItem.mockRejectedValue(
                nativeError('AUTH_NOT_AVAILABLE', 'the device has no screen lock', {
                    platform: 'android',
                    operation: 'storeSetItem',
                    exceptionClass: 'java.lang.IllegalStateException',
                }),
            );
            await press(`${ID}-create-button`);

            const error = text(`${ID}-create-box-error`);
            expect(error).toContain('"name": "VaultStoreError"');
            expect(error).toContain('"code": "AUTH_NOT_AVAILABLE"');
            expect(error).toContain('"exceptionClass": "java.lang.IllegalStateException"');
            expect(text(`${ID}-create-status`)).toMatch(/^Rejected \(\d+ ms\)$/);
            expect(text(`${ID}-entry-state`)).toBe(TEXTS.entryUnknown);
        });

        it('one tap is one call: a second tap while the call is on its way does nothing', async () => {
            await mount(makeNative());
            let resolve: (value: boolean) => void = () => {};
            native!.storeSetItem.mockImplementation(
                () =>
                    new Promise((done) => {
                        resolve = done;
                    }),
            );

            act(() => {
                control(`${ID}-create-button`).props.onPress();
                control(`${ID}-create-button`).props.onPress();
            });
            await flush();
            expect(text(`${ID}-create-status`)).toBe(TEXTS.callRunning);
            expect(control(`${ID}-create-button`).props.isDisabled).toBe(true);
            await press(`${ID}-create-button`);
            expect(native!.storeSetItem).toHaveBeenCalledTimes(1);

            await act(async () => resolve(true));
            await flush();
            expect(text(`${ID}-create-status`)).toMatch(/^Resolved/);
            await press(`${ID}-create-button`);
            expect(native!.storeSetItem).toHaveBeenCalledTimes(2);
        });

        it('checks that the entry exists, with the fixed name, and shows the raw answer', async () => {
            await mount(makeNative());
            await press(`${ID}-exists-button`);

            expect(native!.storeHasItem.mock.calls).toEqual([[TEST_ENTRY_NAME]]);
            expect(text(`${ID}-exists-box-result`)).toBe('true');
            expect(text(`${ID}-entry-state`)).toBe(TEXTS.entryPresent);

            native!.storeHasItem.mockResolvedValue(false);
            await press(`${ID}-exists-button`);
            expect(text(`${ID}-exists-box-result`)).toBe('false');
            expect(text(`${ID}-entry-state`)).toBe(TEXTS.entryAbsent);
        });

        it('reads the entry with the fixed name and the prompt text, and says that the value matches', async () => {
            await mount(makeNative());
            expect(text(`${ID}-read-verdict`)).toBe(TEXTS.unknownValue);
            await press(`${ID}-read-button`);

            expect(native!.storeGetItem.mock.calls).toEqual([[TEST_ENTRY_NAME, { prompt: READ_PROMPT }]]);
            expect(text(`${ID}-read-box-result`)).toBe(TEST_ENTRY_VALUE);
            expect(text(`${ID}-read-verdict`)).toBe('matches');
            expect(text(`${ID}-entry-state`)).toBe(TEXTS.entryPresent);
        });

        it('says that another value does not match, and shows it raw', async () => {
            await mount(makeNative());
            native!.storeGetItem.mockResolvedValue('another value');
            await press(`${ID}-read-button`);

            expect(text(`${ID}-read-box-result`)).toBe('another value');
            expect(text(`${ID}-read-verdict`)).toBe('does not match');
        });

        it('says "no entry" when the read gives null (entry not found)', async () => {
            await mount(makeNative());
            native!.storeGetItem.mockResolvedValue(null);
            await press(`${ID}-read-button`);

            expect(text(`${ID}-read-box-result`)).toBe('null');
            expect(text(`${ID}-read-verdict`)).toBe('no entry (null)');
            expect(text(`${ID}-entry-state`)).toBe(TEXTS.entryAbsent);
        });

        it('shows the raw error when the user cancels the prompt, and no verdict of a read before', async () => {
            await mount(makeNative());
            await press(`${ID}-read-button`);
            expect(text(`${ID}-read-verdict`)).toBe('matches');

            native!.storeGetItem.mockRejectedValue(
                nativeError('AUTH_CANCELLED', 'The user closed the authentication', {
                    platform: 'ios',
                    operation: 'storeGetItem',
                    osStatus: -128,
                    nativeDomain: 'com.apple.LocalAuthentication',
                    nativeCode: -2,
                    nativeMessage: 'User canceled.',
                }),
            );
            await press(`${ID}-read-button`);

            const error = text(`${ID}-read-box-error`);
            expect(JSON.parse(error)).toEqual({
                name: 'VaultStoreError',
                message: 'The user closed the authentication',
                code: 'AUTH_CANCELLED',
                operation: 'storeGetItem',
                native: {
                    operation: 'storeGetItem',
                    platform: 'ios',
                    code: 'AUTH_CANCELLED',
                    domain: 'com.apple.LocalAuthentication',
                    nativeCode: -2,
                    osStatus: -128,
                    message: 'User canceled.',
                },
            });
            expect(has(`${ID}-read-box-result`)).toBe(false);
            expect(text(`${ID}-read-verdict`)).toBe(TEXTS.unknownValue);
            expect(text(`${ID}-read-status`)).toMatch(/^Rejected \(\d+ ms\)$/);
            // a cancel says nothing about the entry: the state of before stays
            expect(text(`${ID}-entry-state`)).toBe(TEXTS.entryPresent);
        });

        it('shows the raw error of a failed authentication, and of a native value that JS does not know', async () => {
            await mount(makeNative());
            native!.storeGetItem.mockRejectedValue(
                nativeError('AUTH_FAILED', 'the key stays locked', {
                    platform: 'android',
                    operation: 'storeGetItem',
                    exceptionClass: 'android.security.keystore.UserNotAuthenticatedException',
                    authenticationError: 7,
                    exceptionMessage: 'User not authenticated',
                }),
            );
            await press(`${ID}-read-button`);

            let error = text(`${ID}-read-box-error`);
            expect(error).toContain('"code": "AUTH_FAILED"');
            expect(error).toContain('"authenticationError": 7');
            expect(error).toContain('"exceptionClass": "android.security.keystore.UserNotAuthenticatedException"');
            expect(error).toContain('"message": "User not authenticated"');

            native!.storeGetItem.mockRejectedValue(nativeError('SOMETHING_NEW', 'a new failure', { platform: 'ios' }));
            await press(`${ID}-read-button`);
            error = text(`${ID}-read-box-error`);
            expect(JSON.parse(error).code).toBe('OPERATION_FAILED');
            expect(JSON.parse(error).native.code).toBe('SOMETHING_NEW');
        });

        it('deletes the entry with the fixed name, and shows the raw answer', async () => {
            await mount(makeNative());
            await press(`${ID}-read-button`);
            await press(`${ID}-remove-button`);

            expect(native!.storeRemoveItem.mock.calls).toEqual([[TEST_ENTRY_NAME]]);
            expect(text(`${ID}-remove-box-result`)).toBe('true');
            expect(text(`${ID}-entry-state`)).toBe(TEXTS.entryAbsent);
            expect(text(`${ID}-read-verdict`)).toBe(TEXTS.unknownValue);

            // entry not found
            native!.storeRemoveItem.mockResolvedValue(false);
            await press(`${ID}-remove-button`);
            expect(text(`${ID}-remove-box-result`)).toBe('false');
            expect(native!.storeRemoveItem.mock.calls).toEqual([[TEST_ENTRY_NAME], [TEST_ENTRY_NAME]]);
        });

        it('shows the raw error of a failed delete', async () => {
            await mount(makeNative());
            native!.storeRemoveItem.mockRejectedValue(
                nativeError('OPERATION_FAILED', 'the item could not be deleted', {
                    platform: 'ios',
                    operation: 'storeRemoveItem',
                    osStatus: -25308,
                }),
            );
            await press(`${ID}-remove-button`);

            expect(text(`${ID}-remove-box-error`)).toContain('"osStatus": -25308');
            expect(text(`${ID}-remove-box-error`)).toContain('"code": "OPERATION_FAILED"');
            expect(text(`${ID}-entry-state`)).toBe(TEXTS.entryUnknown);
        });

        it('shows the answer of the newest delete when an older one ends later', async () => {
            await mount(makeNative());
            const resolvers: Array<(value: boolean) => void> = [];
            native!.storeRemoveItem.mockImplementation(
                () =>
                    new Promise((done) => {
                        resolvers.push(done);
                    }),
            );
            await press(`${ID}-remove-button`);
            await press(`${ID}-remove-button`);

            await act(async () => resolvers[1](false));
            await flush();
            expect(text(`${ID}-remove-box-result`)).toBe('false');
            await act(async () => resolvers[0](true));
            await flush();
            expect(text(`${ID}-remove-box-result`)).toBe('false');
        });
    });

    describe('how to check', () => {
        it('has one line per open row of issue 615, each with a test id, and the buttons it names', async () => {
            await mount(makeNative());

            expect(has(`${ID}-how-to`)).toBe(true);
            HOW_TO_CHECK.forEach((line, index) =>
                expect(text(`${ID}-how-to-${index + 1}`)).toBe(`${index + 1}. ${line}`),
            );
            const all = HOW_TO_CHECK.join('\n');
            [
                'first read of a protected item',
                'read inside the 10 s',
                'three calls at the same time',
                'two cancels',
                'store prompt, then biometric prompt',
                'biometric prompt, then store read',
                'hardware value of a hardware-bound key',
                'a signature with a protected key verifies',
                'key agreement',
            ].forEach((row) => expect([row, all.includes(`615 "${row}"`)]).toEqual([row, true]));

            const labels = tree!.root
                .findAll((node) => (node.type as any) === 'Button')
                .map((node) => node.props.label as string);
            [
                TEXTS.create,
                TEXTS.read,
                TEXTS.readAtOnce,
                TEXTS.storeThenBiometric,
                TEXTS.biometricThenStore,
                TEXTS.keySignCreate,
                TEXTS.keySignInfo,
                TEXTS.keySignUse,
                TEXTS.keyAgreementCreate,
                TEXTS.keyAgreementUse,
                TEXTS.cleanup,
            ].forEach((label) => {
                expect([label, labels.includes(label)]).toEqual([label, true]);
                expect([label, all.includes(`"${label}"`)]).toEqual([label, true]);
            });
        });
    });

    describe('the new controls', () => {
        it('has a test id on every new control and box, and the removes are never disabled', async () => {
            await mount(makeNative());

            [
                'keySignCreate',
                'keySignInfo',
                'keySignUse',
                'keyAgreementCreate',
                'keyAgreementInfo',
                'keyAgreementUse',
                'keysDelete',
                'cleanup',
            ].forEach((name) => {
                expect(typeof control(`${ID}-${name}-button`).props.onPress).toBe('function');
                expect(text(`${ID}-${name}-status`)).toBe(TEXTS.callNone);
                expect(has(`${ID}-${name}-box`)).toBe(true);
            });
            ['readAtOnce', 'storeThenBiometric', 'biometricThenStore'].forEach((name) => {
                expect(typeof control(`${ID}-${name}-button`).props.onPress).toBe('function');
                expect(text(`${ID}-${name}-status`)).toBe(TEXTS.callNone);
                expect(has(`${ID}-${name}-summary-box`)).toBe(true);
                expect(has(`${ID}-${name}-1-box`)).toBe(true);
                expect(has(`${ID}-${name}-2-box`)).toBe(true);
            });
            expect(has(`${ID}-readAtOnce-3-box`)).toBe(true);
            expect(typeof control(`${ID}-key-require-authentication-switch`).props.onChange).toBe('function');
            expect(text(`${ID}-key-sign-id`)).toBe(TEST_KEY_IDS.sign);
            expect(text(`${ID}-key-agreement-id`)).toBe(TEST_KEY_IDS.keyAgreement);
            expect(control(`${ID}-cleanup-button`).props.isDisabled).toBe(false);
            expect(control(`${ID}-keysDelete-button`).props.isDisabled).toBe(false);
        });

        it('has fixed test key ids that the store accepts, and ASCII texts for the JavaScript checks', () => {
            Object.values(TEST_KEY_IDS).forEach((keyId) => {
                expect(keyId).toMatch(/^[A-Za-z0-9._-]{1,64}$/);
                expect(keyId).toContain('feature-test');
            });
            expect(SIGN_MESSAGE).toMatch(/^[\x20-\x7e]+$/);
            expect(AGREEMENT_PEER_NUMBER).toMatch(/^[0-9a-f]{64}$/);
        });
    });

    describe('read 3 times at once', () => {
        it('starts the three reads before any answer, and shows each raw answer, the order and the times', async () => {
            await mount(makeNative());
            const answers: Array<{ resolve: (value: any) => void; reject: (error: any) => void }> = [];
            native!.storeGetItem.mockImplementation(
                () =>
                    new Promise((resolve, reject) => {
                        answers.push({ resolve, reject });
                    }),
            );

            await press(`${ID}-readAtOnce-button`);
            // all three are on their way at the same time
            expect(native!.storeGetItem.mock.calls).toEqual([
                [TEST_ENTRY_NAME, { prompt: READ_PROMPT }],
                [TEST_ENTRY_NAME, { prompt: READ_PROMPT }],
                [TEST_ENTRY_NAME, { prompt: READ_PROMPT }],
            ]);
            expect(text(`${ID}-readAtOnce-status`)).toBe(TEXTS.callRunning);
            expect(control(`${ID}-readAtOnce-button`).props.isDisabled).toBe(true);
            await press(`${ID}-readAtOnce-button`);
            expect(native!.storeGetItem).toHaveBeenCalledTimes(3);

            await act(async () => answers[2].resolve(TEST_ENTRY_VALUE));
            await act(async () =>
                answers[0].reject(
                    nativeError('AUTH_CANCELLED', 'The user closed the authentication', {
                        platform: 'android',
                        operation: 'storeGetItem',
                        authenticationError: 10,
                    }),
                ),
            );
            await act(async () => answers[1].resolve(TEST_ENTRY_VALUE));
            await flush();

            expect(text(`${ID}-readAtOnce-status`)).toMatch(/^All calls answered \(\d+(\.\d)? ms\)$/);
            const summary = JSON.parse(text(`${ID}-readAtOnce-summary-box-result`));
            expect(summary.answerOrder).toEqual(['read 3', 'read 1', 'read 2']);
            expect(summary.calls.map((call: any) => call.answer)).toEqual([2, 3, 1]);
            summary.calls.forEach((call: any) => {
                expect(typeof call.ms).toBe('number');
                expect(typeof call.startedAtMs).toBe('number');
            });
            expect(text(`${ID}-readAtOnce-3-box-result`)).toBe(TEST_ENTRY_VALUE);
            expect(text(`${ID}-readAtOnce-2-box-result`)).toBe(TEST_ENTRY_VALUE);
            const error = JSON.parse(text(`${ID}-readAtOnce-1-box-error`));
            expect(error.code).toBe('AUTH_CANCELLED');
            expect(error.native.authenticationError).toBe(10);
            expect(has(`${ID}-readAtOnce-1-box-result`)).toBe(false);
            expect(control(`${ID}-readAtOnce-button`).props.isDisabled).toBe(false);
        });
    });

    describe('the prompt of the store and the prompt of the biometric module', () => {
        beforeEach(() => {
            jest.useFakeTimers();
        });
        afterEach(() => {
            jest.useRealTimers();
        });

        const deferred = () => {
            let resolve: (value: any) => void = () => {};
            let reject: (error: any) => void = () => {};
            const promise = new Promise((done, fail) => {
                resolve = done;
                reject = fail;
            });
            return { promise, resolve, reject };
        };
        const biometricError = (code: string) => Object.assign(new Error(code), { name: code });
        const later = async (ms: number) => {
            await act(async () => {
                jest.advanceTimersByTime(ms);
            });
            await flush();
        };

        it('store read, then the biometric prompt after the delay: both raw answers and their order', async () => {
            await mount(makeNative());
            const read = deferred();
            native!.storeGetItem.mockImplementation(() => read.promise);
            (Biometric.authenticate as jest.Mock).mockRejectedValue(biometricError('NOT_AVAILABLE'));

            await press(`${ID}-storeThenBiometric-button`);
            expect(native!.storeGetItem.mock.calls).toEqual([[TEST_ENTRY_NAME, { prompt: READ_PROMPT }]]);
            expect(Biometric.authenticate).not.toHaveBeenCalled();

            await later(SECOND_CALL_AFTER_MS - 1);
            expect(Biometric.authenticate).not.toHaveBeenCalled();
            await later(1);
            expect((Biometric.authenticate as jest.Mock).mock.calls).toEqual([[BIOMETRIC_REASON]]);
            expect(text(`${ID}-storeThenBiometric-status`)).toBe(TEXTS.callRunning);

            await act(async () => read.resolve(TEST_ENTRY_VALUE));
            await flush();

            const summary = JSON.parse(text(`${ID}-storeThenBiometric-summary-box-result`));
            expect(summary.answerOrder).toEqual([TEXTS.biometricPrompt, TEXTS.storeRead]);
            expect(summary.firstAnsweredBeforeSecondStarted).toBe(false);
            expect(summary.calls[1].startedAtMs).toBeGreaterThanOrEqual(SECOND_CALL_AFTER_MS);
            expect(text(`${ID}-storeThenBiometric-1-box-result`)).toBe(TEST_ENTRY_VALUE);
            expect(JSON.parse(text(`${ID}-storeThenBiometric-2-box-error`))).toEqual({
                name: 'NOT_AVAILABLE',
                message: 'NOT_AVAILABLE',
            });
        });

        it('biometric prompt, then the store read after the delay: the raw AUTH_FAILED of the store', async () => {
            await mount(makeNative());
            const prompt = deferred();
            (Biometric.authenticate as jest.Mock).mockImplementation(() => prompt.promise);
            native!.storeGetItem.mockRejectedValue(
                nativeError('AUTH_FAILED', 'storeGetItem: no device authentication', {
                    platform: 'android',
                    operation: 'storeGetItem',
                    nativeMessage: 'another authentication prompt is showing',
                }),
            );

            await press(`${ID}-biometricThenStore-button`);
            expect((Biometric.authenticate as jest.Mock).mock.calls).toEqual([[BIOMETRIC_REASON]]);
            expect(native!.storeGetItem).not.toHaveBeenCalled();
            await later(SECOND_CALL_AFTER_MS);
            expect(native!.storeGetItem).toHaveBeenCalledTimes(1);

            await act(async () => prompt.resolve('Biometrics'));
            await flush();

            const summary = JSON.parse(text(`${ID}-biometricThenStore-summary-box-result`));
            expect(summary.answerOrder).toEqual([TEXTS.storeRead, TEXTS.biometricPrompt]);
            expect(text(`${ID}-biometricThenStore-1-box-result`)).toBe('Biometrics');
            const error = JSON.parse(text(`${ID}-biometricThenStore-2-box-error`));
            expect(error.code).toBe('AUTH_FAILED');
            expect(error.native.message).toBe('another authentication prompt is showing');
            expect(text(`${ID}-biometricThenStore-status`)).toMatch(/^All calls answered/);
        });

        it('says when the first call answered before the second one started (no prompt was up)', async () => {
            await mount(makeNative());
            (Biometric.authenticate as jest.Mock).mockResolvedValue('Biometrics');

            await press(`${ID}-storeThenBiometric-button`);
            await later(SECOND_CALL_AFTER_MS);

            const summary = JSON.parse(text(`${ID}-storeThenBiometric-summary-box-result`));
            expect(summary.firstAnsweredBeforeSecondStarted).toBe(true);
            expect(summary.answerOrder).toEqual([TEXTS.storeRead, TEXTS.biometricPrompt]);
        });

        it('does not start the second call when the page closes during the delay', async () => {
            await mount(makeNative());
            const read = deferred();
            native!.storeGetItem.mockImplementation(() => read.promise);

            await press(`${ID}-storeThenBiometric-button`);
            // React 18 gives no warning for a state that is set after the page is gone: watch the page itself
            const setState = jest.spyOn(tree!.root.instance, 'setState');
            act(() => tree!.unmount());
            tree = undefined;
            await later(SECOND_CALL_AFTER_MS * 2);
            await act(async () => read.resolve(TEST_ENTRY_VALUE));
            await flush();

            expect(Biometric.authenticate).not.toHaveBeenCalled();
            // no state after the page closed (the guard of runGroup)
            expect(setState).not.toHaveBeenCalled();
        });
    });

    describe('the test hardware keys', () => {
        it('creates the sign key with its fixed id, and shows the raw info and its hardware value', async () => {
            await mount(makeNative());
            expect(text(`${ID}-key-sign-hardware`)).toBe(TEXTS.unknownValue);
            await press(`${ID}-keySignCreate-button`);

            expect(native!.hardwareKeyCreate.mock.calls).toEqual([
                [TEST_KEY_IDS.sign, { purpose: 'sign', requireAuthentication: true }],
            ]);
            const created = JSON.parse(text(`${ID}-keySignCreate-box-result`));
            expect(created.hardware).toBe('trustedEnvironment');
            expect(created.publicKey).toMatch(/^04[0-9a-f]{128}$/);
            expect(text(`${ID}-key-sign-hardware`)).toBe('trustedEnvironment');

            await press(`${ID}-keySignInfo-button`);
            expect(native!.hardwareKeyGetInfo.mock.calls).toEqual([[TEST_KEY_IDS.sign]]);
            expect(JSON.parse(text(`${ID}-keySignInfo-box-result`))).toEqual(created);

            // a second create: the raw ALREADY_EXISTS
            await press(`${ID}-keySignCreate-button`);
            expect(JSON.parse(text(`${ID}-keySignCreate-box-error`)).code).toBe('ALREADY_EXISTS');
        });

        it('creates the keys without authentication when the switch is off', async () => {
            await mount(makeNative());
            act(() => control(`${ID}-key-require-authentication-switch`).props.onChange(false));
            await press(`${ID}-keyAgreementCreate-button`);
            expect(native!.hardwareKeyCreate.mock.calls).toEqual([
                [TEST_KEY_IDS.keyAgreement, { purpose: 'keyAgreement', requireAuthentication: false }],
            ]);
            expect(text(`${ID}-key-agreement-hardware`)).toBe('trustedEnvironment');
        });

        it('signs the fixed message and says "valid" when the signature is good for the public key', async () => {
            await mount(makeNative());
            await press(`${ID}-keySignCreate-button`);
            await press(`${ID}-keySignUse-button`);

            const messageHex = Buffer.from(SIGN_MESSAGE, 'ascii').toString('hex');
            expect(native!.hardwareKeySign.mock.calls).toEqual([
                [
                    TEST_KEY_IDS.sign,
                    messageHex,
                    { encoding: 'hex', hash: 'sha256', format: 'raw', prompt: KEY_PROMPT },
                ],
            ]);
            const out = JSON.parse(text(`${ID}-keySignUse-box-result`));
            expect(out.message).toBe(SIGN_MESSAGE);
            expect(out.messageHex).toBe(messageHex);
            expect(out.signature).toMatch(/^[0-9a-f]{128}$/);
            expect(out.check).toBe(TEXTS.valid);
            expect(text(`${ID}-key-sign-verdict`)).toBe(TEXTS.valid);
        });

        it('says "NOT valid" for a signature that does not fit the public key', async () => {
            await mount(makeNative());
            await press(`${ID}-keySignCreate-button`);
            native!.hardwareKeySign.mockResolvedValue('11'.repeat(64));
            await press(`${ID}-keySignUse-button`);

            expect(JSON.parse(text(`${ID}-keySignUse-box-result`)).check).toBe(TEXTS.notValid);
            expect(text(`${ID}-key-sign-verdict`)).toBe(TEXTS.notValid);

            // a signature in a wrong form: NOT valid, with the reason
            native!.hardwareKeySign.mockResolvedValue('11');
            await press(`${ID}-keySignUse-button`);
            const out = JSON.parse(text(`${ID}-keySignUse-box-result`));
            expect(out.check.notValid.message).toContain('64 bytes');
            expect(text(`${ID}-key-sign-verdict`)).toBe(TEXTS.notValid);
        });

        it('does not sign when there is no test key, and shows the raw error of a failed signature', async () => {
            await mount(makeNative());
            await press(`${ID}-keySignUse-button`);
            expect(native!.hardwareKeySign).not.toHaveBeenCalled();
            expect(text(`${ID}-key-sign-verdict`)).toBe(TEXTS.noKey);

            await press(`${ID}-keySignCreate-button`);
            native!.hardwareKeySign.mockRejectedValue(
                nativeError('AUTH_CANCELLED', 'The user closed the authentication', {
                    platform: 'android',
                    operation: 'hardwareKeySign',
                }),
            );
            await press(`${ID}-keySignUse-button`);
            expect(JSON.parse(text(`${ID}-keySignUse-box-error`)).code).toBe('AUTH_CANCELLED');
            expect(text(`${ID}-key-sign-verdict`)).toBe(TEXTS.unknownValue);
        });

        it('key agreement with the fixed public key: the same value as JavaScript', async () => {
            await mount(makeNative());
            await press(`${ID}-keyAgreementCreate-button`);
            await press(`${ID}-keyAgreementUse-button`);

            const other = crypto.createECDH('prime256v1');
            other.setPrivateKey(Buffer.from(AGREEMENT_PEER_NUMBER, 'hex'));
            expect(native!.hardwareKeyAgreement.mock.calls).toEqual([
                [TEST_KEY_IDS.keyAgreement, other.getPublicKey('hex'), { encoding: 'hex', prompt: KEY_PROMPT }],
            ]);
            const out = JSON.parse(text(`${ID}-keyAgreementUse-box-result`));
            expect(out.otherPublicKey).toBe(other.getPublicKey('hex'));
            expect(out.javaScriptValue).toBe(out.hardwareValue.toLowerCase());
            expect(out.check).toBe(TEXTS.sameValue);
            expect(text(`${ID}-key-agreement-verdict`)).toBe(TEXTS.sameValue);

            native!.hardwareKeyAgreement.mockResolvedValue('00'.repeat(32));
            await press(`${ID}-keyAgreementUse-button`);
            expect(text(`${ID}-key-agreement-verdict`)).toBe(TEXTS.otherValue);
        });

        it('shows the raw NOT_SUPPORTED of a phone without key agreement', async () => {
            await mount(makeNative());
            native!.hardwareKeyCreate.mockRejectedValue(
                nativeError('NOT_SUPPORTED', 'hardwareKeyCreate: no key agreement on this phone', {
                    platform: 'android',
                    operation: 'hardwareKeyCreate',
                }),
            );
            await press(`${ID}-keyAgreementCreate-button`);
            expect(text(`${ID}-keyAgreementCreate-status`)).toMatch(/^Not supported in this build/);
            expect(JSON.parse(text(`${ID}-keyAgreementCreate-box-error`)).code).toBe('NOT_SUPPORTED');
        });

        it('deletes both test keys with their fixed ids, and shows the answer of each', async () => {
            await mount(makeNative());
            await press(`${ID}-keySignCreate-button`);
            await press(`${ID}-keysDelete-button`);

            expect(native!.hardwareKeyDelete.mock.calls).toEqual([[TEST_KEY_IDS.sign], [TEST_KEY_IDS.keyAgreement]]);
            expect(JSON.parse(text(`${ID}-keysDelete-box-result`))).toEqual({
                sign: { result: true },
                keyAgreement: { result: false },
            });
            expect(text(`${ID}-key-sign-hardware`)).toBe(TEXTS.unknownValue);

            native!.hardwareKeyDelete.mockRejectedValueOnce(nativeError('OPERATION_FAILED', 'no delete', {}));
            await press(`${ID}-keysDelete-button`);
            const error = JSON.parse(text(`${ID}-keysDelete-box-error`));
            expect(error.sign.error.code).toBe('OPERATION_FAILED');
            expect(error.keyAgreement).toEqual({ result: false });
        });
    });

    describe('remove test data', () => {
        it('removes the test entry and both test keys, with the fixed names; the entry is gone', async () => {
            await mount(makeNative());
            await press(`${ID}-create-button`);
            await press(`${ID}-keySignCreate-button`);
            await press(`${ID}-cleanup-button`);

            expect(native!.storeRemoveItem.mock.calls).toEqual([[TEST_ENTRY_NAME]]);
            expect(native!.hardwareKeyDelete.mock.calls).toEqual([[TEST_KEY_IDS.sign], [TEST_KEY_IDS.keyAgreement]]);
            expect(JSON.parse(text(`${ID}-cleanup-box-result`))).toEqual({
                testEntry: { result: true },
                signKey: { result: true },
                keyAgreementKey: { result: false },
            });
            expect(text(`${ID}-entry-state`)).toBe(TEXTS.entryAbsent);
            expect(text(`${ID}-key-sign-hardware`)).toBe(TEXTS.unknownValue);
        });

        it('runs also while other calls are on their way, and shows a failed part as an error', async () => {
            await mount(makeNative());
            native!.storeGetItem.mockImplementation(() => new Promise(() => {}));
            await press(`${ID}-readAtOnce-button`);
            native!.storeRemoveItem.mockRejectedValueOnce(nativeError('OPERATION_FAILED', 'not removed', {}));
            await press(`${ID}-cleanup-button`);

            const error = JSON.parse(text(`${ID}-cleanup-box-error`));
            expect(error.testEntry.error.code).toBe('OPERATION_FAILED');
            expect(error.signKey).toEqual({ result: false });
            expect(text(`${ID}-entry-state`)).toBe(TEXTS.entryUnknown);
            expect(control(`${ID}-cleanup-button`).props.isDisabled).toBe(false);
        });
    });

    describe('leaving the page', () => {
        it('does no native call at unmount, and a call that ends later sets no state', async () => {
            await mount(makeNative());
            let resolve: (value: string) => void = () => {};
            native!.storeGetItem.mockImplementation(
                () =>
                    new Promise((done) => {
                        resolve = done;
                    }),
            );
            await press(`${ID}-create-button`);
            await press(`${ID}-read-button`);

            const calls = () => ALLOWED.map((name) => native![name].mock.calls.length);
            const before = calls();
            // React 18 gives no warning for a state that is set after the page is gone: watch the page itself
            const setState = jest.spyOn(tree!.root.instance, 'setState');
            act(() => tree!.unmount());
            tree = undefined;
            expect(calls()).toEqual(before);

            await act(async () => resolve(TEST_ENTRY_VALUE));
            for (let i = 0; i < 10; i++) await Promise.resolve();
            expect(calls()).toEqual(before);
            // no state after the page closed (the guard of run): the read answered, and the page set nothing
            expect(setState).not.toHaveBeenCalled();
        });

        it('a group that answers after the page closed sets no state (read 3 times at once)', async () => {
            await mount(makeNative());
            let answer: (value: string) => void = () => {};
            const read = new Promise((done) => {
                answer = done;
            });
            native!.storeGetItem.mockImplementation(() => read);

            await press(`${ID}-readAtOnce-button`);
            expect(native!.storeGetItem).toHaveBeenCalledTimes(3);
            const setState = jest.spyOn(tree!.root.instance, 'setState');
            act(() => tree!.unmount());
            tree = undefined;
            await act(async () => answer(TEST_ENTRY_VALUE));
            await flush();

            expect(setState).not.toHaveBeenCalled();
        });
    });

    describe('the source of the page', () => {
        const folder = path.join(__dirname, '..');
        const sources = fs
            .readdirSync(folder)
            .filter((name) => /\.(ts|tsx)$/.test(name))
            .map((name) => ({ name, text: fs.readFileSync(path.join(folder, name), 'utf8') }));

        it('reaches the store only through the JS layer, in one file, with no name from outside', () => {
            expect(sources.map((source) => source.name).sort()).toEqual([
                'VaultStoreTestView.tsx',
                'biometricPrompt.ts',
                'constants.ts',
                'index.ts',
                'p256.ts',
                'styles.tsx',
                'testEntry.ts',
                'timing.ts',
            ]);

            sources.forEach(({ name, text: source }) => {
                // never the native module, never a function over all items or over all keys
                ['NativeModules', 'VaultManagerModule', 'listKeys', 'HardwareKeys.list'].forEach((word) =>
                    expect([name, word, source.includes(word)]).toEqual([name, word, false]),
                );
                const nativeName = /hardwareKey[A-Z]|store(GetInfo|SetItem|GetItem|RemoveItem|HasItem|ListKeys)/;
                expect([name, nativeName.test(source)]).toEqual([name, false]);
                // no text field: no name and no value comes from the user
                expect([name, /TextInput|onChangeText/.test(source)]).toEqual([name, false]);
                // only testEntry.ts imports the layer and uses the keys
                expect([name, source.includes('@common/libs/vaultStore')]).toEqual([name, name === 'testEntry.ts']);
                expect([name, /HardwareKeys\./.test(source)]).toEqual([name, name === 'testEntry.ts']);
                // only biometricPrompt.ts reaches the biometric module, and only its prompt
                expect([name, source.includes('@common/libs/biometric')]).toEqual([
                    name,
                    name === 'biometricPrompt.ts',
                ]);
                const notThePrompt = /\.refreshAuthenticationKey\s*\(|isSensorAvailable|AuthenticationService/;
                expect([name, notThePrompt.test(source)]).toEqual([name, false]);
            });

            // every call of the layer that takes a name gets a constant
            const entry = sources.find((source) => source.name === 'testEntry.ts')!.text;
            const calls = entry.match(/(VaultStore|HardwareKeys)\.\w+\([^)]*\)/g) || [];
            expect(calls.map((call) => call.replace(/\s+/g, ' ').replace(/, \)$/, ')'))).toEqual([
                'VaultStore.getInfo()',
                'VaultStore.setItem(TEST_ENTRY_NAME, TEST_ENTRY_VALUE, { requireAuthentication })',
                'VaultStore.hasItem(TEST_ENTRY_NAME)',
                'VaultStore.getItem(TEST_ENTRY_NAME, { prompt: READ_PROMPT })',
                'VaultStore.removeItem(TEST_ENTRY_NAME)',
                'HardwareKeys.create(TEST_KEY_IDS[purpose], { purpose, requireAuthentication })',
                'HardwareKeys.getInfo(TEST_KEY_IDS[purpose])',
                'HardwareKeys.sign(TEST_KEY_IDS.sign, messageHex, ' +
                    '{ encoding: \'hex\', hash: \'sha256\', format: \'raw\', prompt: KEY_PROMPT, })',
                'HardwareKeys.keyAgreement(TEST_KEY_IDS.keyAgreement, publicKeyHex, ' +
                    '{ encoding: \'hex\', prompt: KEY_PROMPT })',
                'HardwareKeys.delete(TEST_KEY_IDS[purpose])',
            ]);
            // the purpose is a type of two values: the id is always one of the two test ids
            const constants = sources.find((source) => source.name === 'constants.ts')!.text;
            expect(constants).toContain('export type TestKeyPurpose = \'sign\' | \'keyAgreement\';');

            const biometric = sources.find((source) => source.name === 'biometricPrompt.ts')!.text;
            expect(biometric.match(/Biometric\.\w+\([^)]*\)/g)).toEqual(['Biometric.authenticate(BIOMETRIC_REASON)']);
        });

        // The words above are a list of what is forbidden. This is the list of what is allowed: a new import
        // (for example the vault of the accounts, the data store, a service) fails here until it is added, and
        // so is seen in a review. A module that reads a native module at its import would not reach the double
        // of the native module in this test, so the calls can not show it.
        it('imports only the modules of this list, each file its own', () => {
            const allowed: Record<string, string[]> = {
                'VaultStoreTestView.tsx': [
                    'react',
                    'react-native',
                    '@common/constants',
                    '@components/General',
                    '@screens/Settings/SettingsSection',
                    '../components',
                    '../pages',
                    './constants',
                    './biometricPrompt',
                    './p256',
                    './testEntry',
                    './timing',
                    './styles',
                ],
                'biometricPrompt.ts': ['@common/libs/biometric', './constants'],
                'constants.ts': [],
                'index.ts': ['./VaultStoreTestView'],
                'p256.ts': [],
                'styles.tsx': ['@services/StyleService', '@theme'],
                'testEntry.ts': ['@common/libs/vaultStore', './constants'],
                'timing.ts': [],
            };
            // `import ... from 'x'`, `export ... from 'x'`, `import 'x'`, `import('x')`, `require('x')`
            const specifier = /(?:\bfrom\s*|\bimport\s*\(?\s*|\brequire\s*\(\s*)(['"`])([^'"`]+)\1/g;

            expect(Object.keys(allowed).sort()).toEqual(sources.map((source) => source.name).sort());
            sources.forEach(({ name, text: source }) => {
                const imported = Array.from(source.matchAll(specifier), (match) => match[2]);
                expect([name, imported]).toEqual([name, allowed[name]]);
                // no module that is loaded at run time, with or without a fixed name
                expect([name, /\brequire\s*\(|\bimport\s*\(/.test(source)]).toEqual([name, false]);
                // from React Native: components only
                const reactNative = source.match(/import\s*{([^}]*)}\s*from\s*'react-native'/);
                if (reactNative) {
                    const names = reactNative[1].split(',').map((value) => value.trim());
                    expect([name, names.filter((value) => value !== '')]).toEqual([name, ['Text', 'View']]);
                }
            });
            // the refused modules, as a second look at the list above
            const refused = /^(@common\/libs\/vault|@store|@services\/(?!StyleService$).*)(\/|$)/;
            Object.values(allowed).forEach((modules) =>
                modules.forEach((module) => expect([module, refused.test(module)]).toEqual([module, false])),
            );
            expect(refused.test('@common/libs/vault')).toBe(true);
            expect(refused.test('@store')).toBe(true);
            expect(refused.test('@store/repositories')).toBe(true);
            expect(refused.test('@services/BackendService')).toBe(true);
            expect(refused.test('@services/AuthenticationService')).toBe(true);
            expect(refused.test('@common/libs/vaultStore')).toBe(false);
            expect(refused.test('@services/StyleService')).toBe(false);
        });

        it('keeps the guard of the library: no page file but testEntry.ts names the store', () => {
            // src/common/libs/__tests__/vaultStore.test.ts allows one user of the layer: testEntry.ts
            sources
                .filter(({ name }) => name !== 'testEntry.ts')
                .forEach(({ name, text: source }) =>
                    expect([name, /vaultStore|hardwareKeyCreate|storeSetItem/.test(source)]).toEqual([name, false]),
                );
        });
    });
});
