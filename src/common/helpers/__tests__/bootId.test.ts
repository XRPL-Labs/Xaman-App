/**
 * The identity of the run of the device (issue 660). The JavaScript of the app can be newer than
 * its native code (an over-the-air update): a native build without the call must not crash, and
 * must be told apart from "the system gives no identity".
 */
import { NativeModules } from 'react-native';

import { GetBootId } from '../device';

const native = NativeModules.DeviceUtilsModule;
const original = native.getBootId;

afterEach(() => {
    native.getBootId = original;
});

describe('GetBootId', () => {
    it('gives the identity of the native call', async () => {
        native.getBootId = jest.fn(async () => 'android-boot-57');
        expect(await GetBootId()).toBe('android-boot-57');
    });

    it.each([null, undefined, '', '   ', 0, 57, {}, []])('a native answer of %p is no identity', async (answer) => {
        native.getBootId = jest.fn(async () => answer);
        expect(await GetBootId()).toBeNull();
    });

    it('a native call that fails is "no identity" (null)', async () => {
        native.getBootId = jest.fn(async () => {
            throw new Error('no value');
        });
        expect(await GetBootId()).toBeNull();
    });

    it('native code without the call: undefined, and no crash', async () => {
        delete native.getBootId;
        expect(await GetBootId()).toBeUndefined();
        native.getBootId = 'not a function';
        expect(await GetBootId()).toBeUndefined();
    });
});
