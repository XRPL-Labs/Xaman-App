import { PermissionsAndroid, Platform } from 'react-native';

import PushNotificationsService from '../PushNotificationsService';

jest.mock('@react-native-firebase/messaging');

// Android 13 and later: notifications need the runtime permission POST_NOTIFICATIONS. The messaging library
// does not ask for it on Android, so the service asks the system before it goes on.
describe('PushNotificationsService.requestPermission and the Android notification permission', () => {
    const platform = { OS: Platform.OS, Version: Platform.Version };
    const on = (OS: string, Version: number | string) => {
        Object.defineProperty(Platform, 'OS', { configurable: true, get: () => OS });
        Object.defineProperty(Platform, 'Version', { configurable: true, get: () => Version });
    };

    let ask: jest.SpyInstance;
    let token: jest.SpyInstance;
    let granted: jest.SpyInstance;

    beforeEach(() => {
        ask = jest.spyOn(PermissionsAndroid, 'request');
        token = jest.spyOn(PushNotificationsService, 'getToken').mockResolvedValue('token');
        granted = jest.spyOn(PushNotificationsService, 'onPermissionGranted').mockImplementation(() => {});
    });

    afterEach(() => {
        on(platform.OS, platform.Version);
        jest.restoreAllMocks();
    });

    it('Android 13 and later, the user allows: the system is asked, then the token', async () => {
        on('android', 34);
        ask.mockResolvedValue(PermissionsAndroid.RESULTS.GRANTED);

        await expect(PushNotificationsService.requestPermission()).resolves.toBe(true);

        expect(ask).toHaveBeenCalledTimes(1);
        expect(ask).toHaveBeenCalledWith('android.permission.POST_NOTIFICATIONS');
        expect(token).toHaveBeenCalledTimes(1);
        expect(granted).toHaveBeenCalledTimes(1);
    });

    it.each([
        ['the user refuses', PermissionsAndroid.RESULTS.DENIED],
        ['the system asks no more', PermissionsAndroid.RESULTS.NEVER_ASK_AGAIN],
    ])('Android 13 and later, %s: false, no token, the listeners do not start', async (_name, result) => {
        on('android', 33);
        ask.mockResolvedValue(result);

        await expect(PushNotificationsService.requestPermission()).resolves.toBe(false);

        expect(token).not.toHaveBeenCalled();
        expect(granted).not.toHaveBeenCalled();
    });

    it('Android 13 and later, the question fails: false', async () => {
        on('android', 36);
        ask.mockRejectedValue(new Error('no activity'));

        await expect(PushNotificationsService.requestPermission()).resolves.toBe(false);
        expect(token).not.toHaveBeenCalled();
    });

    it('before Android 13 there is no such permission: no question, as before', async () => {
        on('android', 32);

        await expect(PushNotificationsService.requestPermission()).resolves.toBe(true);

        expect(ask).not.toHaveBeenCalled();
        expect(token).toHaveBeenCalledTimes(1);
    });

    it('iOS: no Android question, as before', async () => {
        on('ios', '17.0');

        await expect(PushNotificationsService.requestPermission()).resolves.toBe(true);

        expect(ask).not.toHaveBeenCalled();
        expect(token).toHaveBeenCalledTimes(1);
    });
});
