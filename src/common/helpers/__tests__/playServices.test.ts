/**
 * Issue 660: the parts of the app that need Google Play services ask one helper if the phone has
 * them. Only "missing" counts; every other state keeps the behaviour from before.
 */
import { Platform } from 'react-native';
import { utils as firebaseUtils } from '@react-native-firebase/app';

import { GooglePlayServicesMissing } from '../playServices';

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

describe('GooglePlayServicesMissing', () => {
    it('iOS: false (the Play services state is not read)', () => {
        Platform.OS = 'ios';
        state.fail = true;
        expect(GooglePlayServicesMissing()).toBe(false);
    });

    it('Android with Google Play services: false', () => {
        Platform.OS = 'android';
        expect(GooglePlayServicesMissing()).toBe(false);
    });

    it('Android, Play services status 1 (SERVICE_MISSING): true', () => {
        Platform.OS = 'android';
        state.value = { isAvailable: false, status: 1, isUserResolvableError: true };
        expect(GooglePlayServicesMissing()).toBe(true);
    });

    it.each([
        [2, 'SERVICE_VERSION_UPDATE_REQUIRED'],
        [3, 'SERVICE_DISABLED'],
        [9, 'SERVICE_INVALID'],
        [18, 'SERVICE_UPDATING'],
    ])('Android, Play services status %s (%s): false', (status) => {
        Platform.OS = 'android';
        state.value = { isAvailable: false, status };
        expect(GooglePlayServicesMissing()).toBe(false);
    });

    it.each([undefined, null, {}, { status: 1 }, { isAvailable: true, status: 1 }])(
        'Android, a state of %p: no proof that the services are missing, false',
        (value) => {
            Platform.OS = 'android';
            state.value = value;
            expect(GooglePlayServicesMissing()).toBe(false);
        },
    );

    it('Android, the state can not be read: false', () => {
        Platform.OS = 'android';
        state.fail = true;
        expect(GooglePlayServicesMissing()).toBe(false);
    });
});
