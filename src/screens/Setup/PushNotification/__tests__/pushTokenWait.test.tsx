/**
 * Issue 729: the set-up screens asked for the push token with no time limit. On a bad network the token can
 * take minutes, and the user stayed on the screen with a busy button. Now each set-up screen gives the token
 * a time limit, and goes on after it.
 */
import { Alert } from 'react-native';

import { PushNotificationsService } from '@services';
import { CoreRepository } from '@store/repositories';
import { BiometryType } from '@store/types';
import { Navigator } from '@common/helpers/navigator';
import { AppScreens } from '@common/constants';

import PushNotificationSetupView from '../PushNotificationView';
import BiometrySetupView from '../../Biometry/BiometryView';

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

const flush = async () => {
    for (let i = 0; i < 10; i += 1) {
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
