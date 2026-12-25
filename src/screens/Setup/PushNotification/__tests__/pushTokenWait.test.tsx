/**
 * Issue 729: the set-up screens asked for the push token with no time limit. On a bad network the token can
 * take minutes, and the user stayed on the screen with a busy button. Now each set-up screen gives the token
 * a time limit, and goes on after it.
 */
import { Alert } from 'react-native';

import { ApiService, AuthenticationService, NetworkService, PushNotificationsService } from '@services';
import { CoreRepository, ProfileRepository } from '@store/repositories';
import { BiometryType } from '@store/types';
import { Navigator } from '@common/helpers/navigator';
import { AppScreens } from '@common/constants';
import { Endpoints } from '@common/constants/endpoints';

import PushNotificationSetupView from '../PushNotificationView';
import BiometrySetupView from '../../Biometry/BiometryView';
import PasscodeSetupView from '../../Passcode/PasscodeView';
import FinishView from '../../Finish/FinishView';

const LIMIT = { tokenWaitMs: PushNotificationsService.SETUP_TOKEN_WAIT_MS };

beforeEach(() => {
    jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    jest.spyOn(Navigator, 'push').mockResolvedValue(undefined as any);
    jest.spyOn(CoreRepository, 'saveSettings').mockImplementation(() => ({}) as any);
    jest.spyOn(PushNotificationsService, 'isAvailableOnDevice').mockReturnValue(true);
});

afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
});

const flush = async (turns = 10) => {
    for (let i = 0; i < turns; i += 1) {
        await Promise.resolve();
    }
};

it('"Enable push notifications?" asks with the time limit of the set-up', () => {
    const request = jest.spyOn(PushNotificationsService, 'requestPermission').mockResolvedValue(true);
    const screen = new PushNotificationSetupView({});
    screen.setState = jest.fn();
    screen.requestPermission();
    expect(request).toHaveBeenCalledWith(LIMIT);
});

it('the biometrics step asks with the time limit of the set-up', () => {
    const check = jest.spyOn(PushNotificationsService, 'checkPermission').mockResolvedValue(true);
    const screen = new BiometrySetupView({});
    screen.setState = jest.fn();
    screen.nextStep(BiometryType.None);
    expect(check).toHaveBeenCalledWith(LIMIT);
});

it('"Enable push notifications?" goes to the last step when the token does not come', async () => {
    jest.useFakeTimers();
    // the permission of the OS is there, the token never comes (a bad network)
    jest.spyOn(PushNotificationsService, 'getToken').mockImplementation(() => new Promise(() => {}));
    const screen = new PushNotificationSetupView({});
    screen.setState = jest.fn();

    screen.requestPermission();
    await flush();
    expect(Navigator.push).not.toHaveBeenCalled();

    jest.advanceTimersByTime(PushNotificationsService.SETUP_TOKEN_WAIT_MS);
    await flush();
    expect(Navigator.push).toHaveBeenCalledWith(AppScreens.Setup.Finish, {});
    expect(Alert.alert).not.toHaveBeenCalled();
});

it('the biometrics step goes on when the token does not come', async () => {
    jest.useFakeTimers();
    jest.spyOn(PushNotificationsService, 'getToken').mockImplementation(() => new Promise(() => {}));
    const screen = new BiometrySetupView({});
    screen.setState = jest.fn();

    screen.nextStep(BiometryType.None);
    await flush();
    expect(Navigator.push).not.toHaveBeenCalled();

    jest.advanceTimersByTime(PushNotificationsService.SETUP_TOKEN_WAIT_MS);
    await flush();
    expect(Navigator.push).toHaveBeenCalledWith(AppScreens.Setup.Finish, {});
});

// low point of the review of PR 781: the passcode step had no test for the limit
describe('the passcode step (no biometrics on the device)', () => {
    const passcodeScreen = () => {
        jest.spyOn(CoreRepository, 'setPasscode').mockResolvedValue('hashed');
        jest.spyOn(CoreRepository, 'getSettings').mockReturnValue({ passcode: 'hashed' } as any);
        const screen = new PasscodeSetupView({});
        screen.setState = jest.fn();
        screen.state = { ...screen.state, passcode: '123456', passcodeConfirm: '123456' };
        jest.spyOn(screen, 'isBiometricSupported').mockResolvedValue(false);
        return screen;
    };

    it('asks with the time limit of the set-up', async () => {
        const check = jest.spyOn(PushNotificationsService, 'checkPermission').mockResolvedValue(true);
        await passcodeScreen().onFinishStep();
        expect(check).toHaveBeenCalledWith(LIMIT);
        expect(Navigator.push).toHaveBeenCalledWith(AppScreens.Setup.Finish, {});
    });

    it('goes to the last step when the token does not come', async () => {
        jest.useFakeTimers();
        jest.spyOn(PushNotificationsService, 'getToken').mockImplementation(() => new Promise(() => {}));
        passcodeScreen().onFinishStep();
        await flush();
        expect(Navigator.push).not.toHaveBeenCalled();

        jest.advanceTimersByTime(PushNotificationsService.SETUP_TOKEN_WAIT_MS);
        await flush();
        expect(Navigator.push).toHaveBeenCalledWith(AppScreens.Setup.Finish, {});
        expect(Alert.alert).not.toHaveBeenCalled();
    });
});

// Owner decision of 2026-12-08 (issue 729): the Finish screen gets the same limit as the other set-up screens
describe('the Finish screen (terms, then Confirm)', () => {
    let fetch: jest.SpyInstance;
    let startDefault: jest.SpyInstance;
    // what the activation of the device sent to the backend
    const activation = () => fetch.mock.calls.find((call) => call[0] === Endpoints.ActivateDevice)?.[3];

    beforeEach(() => {
        fetch = jest.spyOn(ApiService, 'fetch').mockImplementation((endpoint: any): any => {
            if (endpoint === Endpoints.AddUser) {
                return Promise.resolve({ user: { uuid: 'user' }, device: { uuid: 'device' } });
            }
            if (endpoint === Endpoints.ActivateDevice) return Promise.resolve({ accessToken: 'access' });
            return Promise.reject(new Error(`no mock for ${endpoint}`));
        });
        jest.spyOn(ApiService, 'setToken').mockImplementation(() => {});
        jest.spyOn(NetworkService, 'setUserId').mockImplementation(() => {});
        jest.spyOn(ProfileRepository, 'saveProfile').mockResolvedValue(undefined as any);
        jest.spyOn(AuthenticationService, 'onSuccessAuthentication').mockResolvedValue(undefined);
        startDefault = jest.spyOn(Navigator, 'startDefault').mockImplementation(() => {});
    });

    const confirm = () => {
        const screen = new FinishView({});
        screen.setState = jest.fn();
        return screen.onConfirmPress();
    };

    it('goes on to the app when the token does not come: the device is activated without it', async () => {
        jest.useFakeTimers();
        jest.spyOn(PushNotificationsService, 'getToken').mockImplementation(() => new Promise(() => {}));
        confirm();
        await flush();
        expect(activation()).toBeUndefined();
        expect(startDefault).not.toHaveBeenCalled();

        jest.advanceTimersByTime(PushNotificationsService.SETUP_TOKEN_WAIT_MS);
        await flush(40);
        expect(activation()).toEqual(expect.objectContaining({ uniqueDeviceIdentifier: expect.anything() }));
        expect(activation().devicePushToken).toBeUndefined();
        expect(startDefault).toHaveBeenCalledTimes(1);
        expect(Alert.alert).not.toHaveBeenCalled();
    });

    it('a token in time is sent with the activation, as before', async () => {
        jest.spyOn(PushNotificationsService, 'getToken').mockResolvedValue('push-token');
        await confirm();
        expect(activation()).toEqual(expect.objectContaining({ devicePushToken: 'push-token' }));
        expect(startDefault).toHaveBeenCalledTimes(1);
    });
});
