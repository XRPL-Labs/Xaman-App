/**
 * Feature test: the VaultStore page (issue 745).
 *
 * This test belongs to the page: the page changes it, with the mocks that the page needs (see README.md of
 * the Feature tests folder).
 *
 * The page runs here on the real JS layer of the store (`@common/libs/vaultStore`) and a double of the native
 * module. The double has every function that the real module has: the ones that the page may reach, and the
 * ones that it must never reach (the list of the items, the hardware-bound keys, the vault functions). After
 * each test: no forbidden function was called, and every call that takes a name got the fixed test name.
 */
import fs from 'fs';
import path from 'path';

import React from 'react';
import { NativeModules } from 'react-native';
import renderer, { act, ReactTestRenderer } from 'react-test-renderer';

import { AppScreens } from '@common/constants';

import { FEATURE_TEST_PAGES } from '../../pages';
import { READ_PROMPT, RESOLVED_WITHOUT_VALUE, TEST_ENTRY_NAME, TEST_ENTRY_VALUE, TEXTS } from '../constants';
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

const PAGE = FEATURE_TEST_PAGES.VaultStore;
const ID = PAGE.viewTestID;

/* The double of the native module ==================================================================== */
// the functions of the store that the page may reach
const ALLOWED = ['storeGetInfo', 'storeSetItem', 'storeGetItem', 'storeRemoveItem', 'storeHasItem'] as const;
// of these, the ones that take the name of an item as their first argument
const WITH_NAME = ['storeSetItem', 'storeGetItem', 'storeRemoveItem', 'storeHasItem'] as const;
// every other function of the native module: the rest of the store and the vault functions
const FORBIDDEN = [
    'storeListKeys',
    'hardwareKeyCreate',
    'hardwareKeyGetInfo',
    'hardwareKeySign',
    'hardwareKeyAgreement',
    'hardwareKeyDelete',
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
    return native;
};

// a rejection as the native module of iOS sends it (docs/vault-store.md, "Errors")
const nativeError = (code: string, message: string, userInfo: Record<string, unknown>) =>
    Object.assign(new Error(message), { code, userInfo });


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
        }
        native = undefined;
        NativeModules.VaultManagerModule = originalModule;

        // no React warning (for example a state that is set after the page is gone)
        expect(consoleError.mock.calls).toEqual([]);
        consoleError.mockRestore();
    });

    it('is the screen of its entry in the list, and hides the tab bar', () => {
        expect(VaultStoreTestView.screenName).toBe(AppScreens.Settings.FeatureTests.VaultStore);
        expect(VaultStoreTestView.screenName).toBe(PAGE.screen);
        expect(VaultStoreTestView.options()).toEqual({ bottomTabs: { visible: false } });
    });

    it('has its root test id, the name of the module in the header, and the note about the delete', async () => {
        await mount(makeNative());

        expect(has(PAGE.viewTestID)).toBe(true);
        const header = tree!.root.find((node) => (node.type as any) === 'Header');
        expect(header.props.centerComponent).toEqual({ text: PAGE.title });
        expect(text(`${ID}-note`)).toContain('Delete the test entry before you leave this page');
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
            act(() => tree!.unmount());
            tree = undefined;
            expect(calls()).toEqual(before);

            await act(async () => resolve(TEST_ENTRY_VALUE));
            for (let i = 0; i < 10; i++) await Promise.resolve();
            expect(calls()).toEqual(before);
            // the check after each test: no console.error (no state after unmount)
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
                'constants.ts',
                'index.ts',
                'styles.tsx',
                'testEntry.ts',
            ]);

            sources.forEach(({ name, text: source }) => {
                // never the native module, never a function over all items or over the hardware-bound keys
                // (`hardwareKeys` of the support values is a field of `getInfo`, not a function)
                ['NativeModules', 'VaultManagerModule', 'listKeys', 'HardwareKeys'].forEach((word) =>
                    expect([name, word, source.includes(word)]).toEqual([name, word, false]),
                );
                const nativeName = /hardwareKey[A-Z]|store(GetInfo|SetItem|GetItem|RemoveItem|HasItem|ListKeys)/;
                expect([name, nativeName.test(source)]).toEqual([name, false]);
                // no text field: no name and no value comes from the user
                expect([name, /TextInput|onChangeText/.test(source)]).toEqual([name, false]);
                // only testEntry.ts imports the layer
                expect([name, source.includes('@common/libs/vaultStore')]).toEqual([name, name === 'testEntry.ts']);
            });

            // every call of the layer that takes a name gets the constant
            const entry = sources.find((source) => source.name === 'testEntry.ts')!.text;
            const calls = entry.match(/VaultStore\.\w+\([^)]*\)/g) || [];
            expect(calls.map((call) => call.replace(/\s+/g, ' '))).toEqual([
                'VaultStore.getInfo()',
                'VaultStore.setItem(TEST_ENTRY_NAME, TEST_ENTRY_VALUE, { requireAuthentication })',
                'VaultStore.hasItem(TEST_ENTRY_NAME)',
                'VaultStore.getItem(TEST_ENTRY_NAME, { prompt: READ_PROMPT })',
                'VaultStore.removeItem(TEST_ENTRY_NAME)',
            ]);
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
                    './testEntry',
                    './styles',
                ],
                'constants.ts': [],
                'index.ts': ['./VaultStoreTestView'],
                'styles.tsx': ['@services/StyleService', '@theme'],
                'testEntry.ts': ['@common/libs/vaultStore', './constants'],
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
                    const names = reactNative[1].split(',').map((part) => part.trim());
                    expect([name, names.filter((part) => part !== '')]).toEqual([name, ['Text', 'View']]);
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
            expect(refused.test('@common/libs/vaultStore')).toBe(false);
            expect(refused.test('@services/StyleService')).toBe(false);
        });
    });
});
