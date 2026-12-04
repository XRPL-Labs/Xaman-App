/**
 * Issue 660: a phone without Google Play services can never get a push token. The app then says
 * so, and does not name the connection or the notification permission as the cause.
 */
import { Platform } from 'react-native';
import { utils as firebaseUtils } from '@react-native-firebase/app';

import PushNotificationsService from '../PushNotificationsService';

jest.mock('@react-native-firebase/messaging');
jest.mock('@react-native-firebase/app', () => {
    const state: { value: any; fail: boolean } = { value: { isAvailable: true, status: 0 }, fail: false };
    const utils = () => ({
        get playServicesAvailability() {
            if (state.fail) throw new Error('no native module');
            return state.value;
        },
    });
    (utils as any).state = state;
    return { utils };
});

const state = (firebaseUtils as any).state as { value: any; fail: boolean };
const platform = Platform.OS;

afterEach(() => {
    Platform.OS = platform;
    state.value = { isAvailable: true, status: 0 };
    state.fail = false;
});

describe('PushNotificationsService.isAvailableOnDevice', () => {
    it('iOS: always available (the Play services state is not read)', () => {
        Platform.OS = 'ios';
        state.fail = true;
        expect(PushNotificationsService.isAvailableOnDevice()).toBe(true);
    });

    it('Android with Google Play services: available', () => {
        Platform.OS = 'android';
        expect(PushNotificationsService.isAvailableOnDevice()).toBe(true);
    });

    it('Android, Play services status 1 (SERVICE_MISSING): not available on this phone', () => {
        Platform.OS = 'android';
        state.value = { isAvailable: false, status: 1, isUserResolvableError: true };
        expect(PushNotificationsService.isAvailableOnDevice()).toBe(false);
    });

    it.each([
        [2, 'SERVICE_VERSION_UPDATE_REQUIRED'],
        [3, 'SERVICE_DISABLED'],
        // audit L3: a phone with a replacement for the services can report this and still get a token
        [9, 'SERVICE_INVALID'],
        [18, 'SERVICE_UPDATING'],
    ])('Android, Play services status %s (%s): the texts from before stay', (status) => {
        Platform.OS = 'android';
        state.value = { isAvailable: false, status };
        expect(PushNotificationsService.isAvailableOnDevice()).toBe(true);
    });

    it.each([undefined, null, {}, { status: 1 }, { isAvailable: true, status: 1 }])(
        'Android, a state of %p: no proof that the services are missing, the texts from before stay',
        (value) => {
            Platform.OS = 'android';
            state.value = value;
            expect(PushNotificationsService.isAvailableOnDevice()).toBe(true);
        },
    );

    it('Android, the state can not be read: the texts from before stay', () => {
        Platform.OS = 'android';
        state.fail = true;
        expect(PushNotificationsService.isAvailableOnDevice()).toBe(true);
    });
});
