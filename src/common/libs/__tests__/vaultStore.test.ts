/* eslint-disable max-len */

import fs from 'fs';
import path from 'path';

import { NativeModules } from 'react-native';

import VaultStore, { HardwareKeys, VaultStoreError, VAULT_STORE_ERROR_CODES, toVaultStoreErrorCode } from '../vaultStore';

describe('VaultStore', () => {
    const original = NativeModules.VaultManagerModule;

    afterEach(() => {
        NativeModules.VaultManagerModule = original;
    });

    const install = (methods: Record<string, any>) => {
        NativeModules.VaultManagerModule = { ...original, ...methods };
    };

    const rejection = async (promise: Promise<any>): Promise<VaultStoreError> => {
        try {
            await promise;
        } catch (error: any) {
            return error;
        }
        throw new Error('the call did not reject');
    };

    it('calls the store functions of the native module with the arguments in order', async () => {
        const native = {
            storeGetInfo: jest.fn(() => Promise.resolve({ version: 1, maxValueBytes: 8192 })),
            storeSetItem: jest.fn(() => Promise.resolve(true)),
            storeGetItem: jest.fn(() => Promise.resolve('the value')),
            storeRemoveItem: jest.fn(() => Promise.resolve(true)),
            storeHasItem: jest.fn(() => Promise.resolve(false)),
            storeListKeys: jest.fn(() => Promise.resolve(['a', 'b'])),
        };
        install(native);

        expect(await VaultStore.getInfo()).toEqual({ version: 1, maxValueBytes: 8192 });
        expect(native.storeGetInfo).toHaveBeenCalledWith();

        expect(await VaultStore.setItem('name', 'value')).toBeUndefined();
        expect(native.storeSetItem).toHaveBeenLastCalledWith('name', 'value', {});
        await VaultStore.setItem('name', 'value', { requireAuthentication: true });
        expect(native.storeSetItem).toHaveBeenLastCalledWith('name', 'value', { requireAuthentication: true });

        expect(await VaultStore.getItem('name')).toBe('the value');
        expect(native.storeGetItem).toHaveBeenLastCalledWith('name', {});
        await VaultStore.getItem('name', { prompt: 'Read the value' });
        expect(native.storeGetItem).toHaveBeenLastCalledWith('name', { prompt: 'Read the value' });

        expect(await VaultStore.removeItem('name')).toBe(true);
        expect(native.storeRemoveItem).toHaveBeenCalledWith('name');
        expect(await VaultStore.hasItem('name')).toBe(false);
        expect(native.storeHasItem).toHaveBeenCalledWith('name');
        expect(await VaultStore.listKeys()).toEqual(['a', 'b']);
        expect(native.storeListKeys).toHaveBeenCalledWith();
    });

    it('gives null for an item that does not exist (iOS: undefined, Android: null)', async () => {
        install({ storeGetItem: jest.fn(() => Promise.resolve(undefined)) });
        expect(await VaultStore.getItem('name')).toBeNull();
        install({ storeGetItem: jest.fn(() => Promise.resolve(null)) });
        expect(await VaultStore.getItem('name')).toBeNull();
        // an empty value is a value
        install({ storeGetItem: jest.fn(() => Promise.resolve('')) });
        expect(await VaultStore.getItem('name')).toBe('');
    });

    it('calls the hardware key functions of the native module', async () => {
        const info = { keyId: 'k', algorithm: 'p256', purpose: 'sign', requireAuthentication: false, hardware: 'secureEnclave', publicKey: '04aa' };
        const native = {
            hardwareKeyCreate: jest.fn(() => Promise.resolve(info)),
            hardwareKeyGetInfo: jest.fn(() => Promise.resolve(info)),
            hardwareKeySign: jest.fn(() => Promise.resolve('signature')),
            hardwareKeyAgreement: jest.fn(() => Promise.resolve('secret')),
            hardwareKeyDelete: jest.fn(() => Promise.resolve(true)),
            hardwareKeyList: jest.fn(() => Promise.resolve(['k'])),
        };
        install(native);

        expect(await HardwareKeys.create('k', { purpose: 'sign', requireAuthentication: true })).toBe(info);
        expect(native.hardwareKeyCreate).toHaveBeenCalledWith('k', { purpose: 'sign', requireAuthentication: true });
        expect(await HardwareKeys.getInfo('k')).toBe(info);
        expect(await HardwareKeys.getPublicKey('k')).toBe('04aa');
        expect(native.hardwareKeyGetInfo).toHaveBeenCalledWith('k');
        expect(await HardwareKeys.sign('k', '00ff')).toBe('signature');
        expect(native.hardwareKeySign).toHaveBeenLastCalledWith('k', '00ff', {});
        await HardwareKeys.sign('k', '00ff', { hash: 'none', format: 'der', prompt: 'Sign' });
        expect(native.hardwareKeySign).toHaveBeenLastCalledWith('k', '00ff', { hash: 'none', format: 'der', prompt: 'Sign' });
        expect(await HardwareKeys.keyAgreement('k', '04bb', { encoding: 'hex' })).toBe('secret');
        expect(native.hardwareKeyAgreement).toHaveBeenCalledWith('k', '04bb', { encoding: 'hex' });
        expect(await HardwareKeys.delete('k')).toBe(true);
        expect(native.hardwareKeyDelete).toHaveBeenCalledWith('k');
        expect(await HardwareKeys.list()).toEqual(['k']);

        // no key with this id
        install({ hardwareKeyGetInfo: jest.fn(() => Promise.resolve(undefined)) });
        expect(await HardwareKeys.getInfo('nobody')).toBeNull();
        expect(await HardwareKeys.getPublicKey('nobody')).toBeNull();
    });

    it('refuses arguments of the wrong type without a native call', async () => {
        const native = {
            storeSetItem: jest.fn(() => Promise.resolve(true)),
            storeGetItem: jest.fn(() => Promise.resolve('v')),
            hardwareKeySign: jest.fn(() => Promise.resolve('s')),
            hardwareKeyCreate: jest.fn(() => Promise.resolve({})),
        };
        install(native);
        const calls: Promise<any>[] = [
            VaultStore.setItem(5 as any, 'v'),
            VaultStore.setItem('k', { a: 1 } as any),
            VaultStore.setItem('k', undefined as any),
            VaultStore.setItem('k', 'v', 'options' as any),
            VaultStore.setItem('k', 'v', ['a'] as any),
            VaultStore.getItem(null as any),
            VaultStore.getItem('k', 5 as any),
            HardwareKeys.sign('k', 5 as any),
            HardwareKeys.sign(undefined as any, '00'),
            HardwareKeys.create('k', 'sign' as any),
        ];
        for (const promise of calls) {
            // eslint-disable-next-line no-await-in-loop
            const error = await rejection(promise);
            expect(error).toBeInstanceOf(VaultStoreError);
            expect(error.code).toBe('INVALID_INPUT');
        }
        Object.values(native).forEach((method) => expect(method).not.toHaveBeenCalled());
    });

    it('looks the native module up at the time of the call', async () => {
        // an app version without the native methods (an OTA update on an older native build)
        NativeModules.VaultManagerModule = { openVault: jest.fn() };
        const missing = await rejection(VaultStore.getItem('name'));
        expect(missing).toBeInstanceOf(VaultStoreError);
        expect(missing.code).toBe('NOT_SUPPORTED');
        expect(missing.operation).toBe('storeGetItem');
        expect((await rejection(HardwareKeys.list())).code).toBe('NOT_SUPPORTED');

        NativeModules.VaultManagerModule = undefined;
        expect((await rejection(VaultStore.getInfo())).code).toBe('NOT_SUPPORTED');

        install({ storeListKeys: jest.fn(() => Promise.resolve([])) });
        expect(await VaultStore.listKeys()).toEqual([]);
    });

    it('gives the stable value and the native facts of an iOS error', async () => {
        const nativeError: any = new Error('storeGetItem: the authentication was cancelled');
        nativeError.code = 'AUTH_CANCELLED';
        nativeError.domain = 'XamanVaultStore';
        nativeError.userInfo = { code: 'AUTH_CANCELLED', operation: 'storeGetItem', platform: 'ios', osStatus: -128 };
        install({ storeGetItem: jest.fn(() => Promise.reject(nativeError)) });
        const error = await rejection(VaultStore.getItem('name'));
        expect(error).toBeInstanceOf(VaultStoreError);
        expect(error).toBeInstanceOf(Error);
        expect(error.name).toBe('VaultStoreError');
        expect(error.code).toBe('AUTH_CANCELLED');
        expect(error.operation).toBe('storeGetItem');
        expect(error.message).toBe('storeGetItem: the authentication was cancelled');
        expect(error.native).toEqual({ operation: 'storeGetItem', platform: 'ios', code: 'AUTH_CANCELLED', osStatus: -128 });

        const laError: any = new Error('hardwareKeySign: the authentication was cancelled');
        laError.code = 'AUTH_CANCELLED';
        laError.userInfo = {
            code: 'AUTH_CANCELLED',
            operation: 'hardwareKeySign',
            platform: 'ios',
            nativeDomain: 'com.apple.LocalAuthentication',
            nativeCode: -2,
            nativeMessage: 'Authentication canceled.',
        };
        install({ hardwareKeySign: jest.fn(() => Promise.reject(laError)) });
        expect((await rejection(HardwareKeys.sign('k', '00'))).native).toEqual({
            operation: 'hardwareKeySign',
            platform: 'ios',
            code: 'AUTH_CANCELLED',
            domain: 'com.apple.LocalAuthentication',
            nativeCode: -2,
            message: 'Authentication canceled.',
        });
    });

    it('gives the stable value and the native facts of an Android error', async () => {
        const nativeError: any = new Error('storeGetItem: no device authentication');
        nativeError.code = 'AUTH_CANCELLED';
        nativeError.userInfo = { operation: 'storeGetItem', platform: 'android', authenticationError: 10, exceptionMessage: 'Fingerprint operation cancelled by user.' };
        install({ storeGetItem: jest.fn(() => Promise.reject(nativeError)) });
        const error = await rejection(VaultStore.getItem('name'));
        expect(error.code).toBe('AUTH_CANCELLED');
        expect(error.native).toEqual({
            operation: 'storeGetItem',
            platform: 'android',
            code: 'AUTH_CANCELLED',
            authenticationError: 10,
            message: 'Fingerprint operation cancelled by user.',
        });

        const keystoreError: any = new Error('hardwareKeySign: failed');
        keystoreError.code = 'OPERATION_FAILED';
        keystoreError.userInfo = { operation: 'hardwareKeySign', platform: 'android', exceptionClass: 'android.security.KeyStoreException', exceptionMessage: 'Key not found' };
        install({ hardwareKeySign: jest.fn(() => Promise.reject(keystoreError)) });
        expect((await rejection(HardwareKeys.sign('k', '00'))).native).toEqual({
            operation: 'hardwareKeySign',
            platform: 'android',
            code: 'OPERATION_FAILED',
            exceptionClass: 'android.security.KeyStoreException',
            message: 'Key not found',
        });
    });

    it('maps an unknown native value to OPERATION_FAILED and keeps the value', async () => {
        const nativeError: any = new Error('something new');
        nativeError.code = 'A_VALUE_OF_A_LATER_VERSION';
        install({ storeRemoveItem: jest.fn(() => Promise.reject(nativeError)) });
        const error = await rejection(VaultStore.removeItem('name'));
        expect(error.code).toBe('OPERATION_FAILED');
        expect(error.native).toEqual({ operation: 'storeRemoveItem', code: 'A_VALUE_OF_A_LATER_VERSION' });

        // the vault functions reject with other values (-1, numbers as text): never taken for a store value
        expect(toVaultStoreErrorCode({ code: '-1' })).toBe('OPERATION_FAILED');
        expect(toVaultStoreErrorCode({})).toBe('OPERATION_FAILED');
        for (const code of VAULT_STORE_ERROR_CODES) {
            expect(toVaultStoreErrorCode({ code })).toBe(code);
        }
    });

    it('does not change the vault functions that the app uses today', () => {
        const source = fs.readFileSync(path.join(__dirname, '..', 'vault.ts'), 'utf8');
        expect(source).not.toContain('vaultStore');
        expect(source).not.toContain('storeGetItem');
        // the mock of the native vault module in the tests has no store function: the vault tests do not need one
        expect(Object.keys(original).filter((name) => name.startsWith('store') || name.startsWith('hardwareKey'))).toEqual([]);
    });

    it('is not imported by the app (the vault store is not in use yet)', () => {
        // Delete this test with the first feature that uses the vault store.
        // One file may use it: the test page of the developer panel (issue 745). That page works on one test
        // item of its own with a fixed name; its own test checks that.
        const testPage = path.join(
            'screens',
            'Settings',
            'Advanced',
            'DeveloperSettings',
            'FeatureTests',
            'VaultStore',
            'testEntry.ts',
        );
        const root = path.join(__dirname, '..', '..', '..');
        const users: string[] = [];
        const walk = (directory: string) => {
            for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
                const full = path.join(directory, entry.name);
                if (entry.isDirectory()) {
                    if (entry.name !== '__tests__' && entry.name !== 'node_modules') walk(full);
                } else if (/\.(ts|tsx|js)$/.test(entry.name) && !full.endsWith(path.join('libs', 'vaultStore.ts'))) {
                    const text = fs.readFileSync(full, 'utf8');
                    if (text.includes('vaultStore') || text.includes('hardwareKeyCreate') || text.includes('storeSetItem')) {
                        users.push(path.relative(root, full));
                    }
                }
            }
        };
        walk(root);
        expect(users.filter((user) => user !== testPage)).toEqual([]);
        expect(fs.readFileSync(path.join(root, '..', 'index.js'), 'utf8')).not.toContain('vaultStore');
    });
});
