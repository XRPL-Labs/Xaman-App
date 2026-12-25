/**
 * Issue 660: the two places that register for push notifications, on a phone without Google Play
 * services. Wanted: a text that says that push notifications are not available on this phone, and
 * no button that leads to the notification settings.
 */
import { Alert, Linking } from 'react-native';

import { PushNotificationsService } from '@services';
import { CoreRepository, ProfileRepository } from '@store/repositories';
import { Navigator } from '@common/helpers/navigator';
import { AppScreens } from '@common/constants';

import Localize from '@locale';

import PushNotificationSetupView from '../PushNotificationView';
import AdvancedSettingsView from '../../../Settings/Advanced/AdvancedSettingsView';

const TEXT =
    'Push notifications are not available on this device, because it has no Google Play services. ' +
    'You can use Xaman without push notifications.';

let alert: jest.SpyInstance;
let available: jest.SpyInstance;
let request: jest.SpyInstance;
let check: jest.SpyInstance;

beforeEach(() => {
    alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    available = jest.spyOn(PushNotificationsService, 'isAvailableOnDevice');
    request = jest.spyOn(PushNotificationsService, 'requestPermission').mockResolvedValue(false);
    check = jest.spyOn(PushNotificationsService, 'checkPermission').mockResolvedValue(false);
    jest.spyOn(Linking, 'openSettings').mockResolvedValue(undefined);
    jest.spyOn(Navigator, 'push').mockResolvedValue(undefined as any);
    // the Settings screen reads both in its constructor
    jest.spyOn(CoreRepository, 'getSettings').mockReturnValue({} as any);
    jest.spyOn(ProfileRepository, 'getProfile').mockReturnValue({} as any);
});

afterEach(() => jest.restoreAllMocks());

const buttons = () => (alert.mock.calls[0][2] as Array<{ text: string; onPress?: () => void }>) ?? [];

it('the English text', () => {
    expect(Localize.t('global.pushNotAvailableNoPlayServices')).toBe(TEXT);
    expect(Localize.t('setupPermissions.pushRegisterError')).toContain('Settings -> Advanced.');
});

describe('set-up: "Enable push notifications?"', () => {
    const view = () => {
        const screen = new PushNotificationSetupView({});
        screen.setState = jest.fn();
        return screen;
    };

    it('no Google Play services: the text of the phone, no permission question, the set-up can go on', async () => {
        available.mockReturnValue(false);
        view().requestPermission();
        expect(request).not.toHaveBeenCalled();
        expect(alert).toHaveBeenCalledTimes(1);
        expect(alert.mock.calls[0][0]).toBe(Localize.t('settings.pushNotifications'));
        expect(alert.mock.calls[0][1]).toBe(TEXT);
        expect(buttons().map((b) => b.text)).toEqual([
            Localize.t('setupPermissions.continueSetup'),
            Localize.t('global.cancel'),
        ]);
        buttons()[0].onPress?.();
        expect(Navigator.push).toHaveBeenCalledWith(AppScreens.Setup.Finish, {});
        expect(Linking.openSettings).not.toHaveBeenCalled();
    });

    it('with Google Play services nothing changes: the permission question, then the text from before', async () => {
        available.mockReturnValue(true);
        view().requestPermission();
        await new Promise<void>((resolve) => {
            setImmediate(resolve);
        });
        expect(request).toHaveBeenCalledTimes(1);
        expect(alert).toHaveBeenCalledTimes(1);
        expect(alert.mock.calls[0][0]).toBe(Localize.t('global.error'));
        expect(alert.mock.calls[0][1]).toBe(Localize.t('setupPermissions.pushRegisterError'));
    });
});

describe('Settings > Advanced > Re-register for push notifications', () => {
    const view = () => new (AdvancedSettingsView as any)({}) as AdvancedSettingsView;

    it('no Google Play services: the text of the phone, and no "Approve Permissions" button', async () => {
        available.mockReturnValue(false);
        await view().reRegisterPushToken();
        expect(check).not.toHaveBeenCalled();
        expect(request).not.toHaveBeenCalled();
        expect(alert).toHaveBeenCalledTimes(1);
        expect(alert.mock.calls[0][0]).toBe(Localize.t('settings.pushNotifications'));
        expect(alert.mock.calls[0][1]).toBe(TEXT);
        expect(buttons().map((b) => b.text)).toEqual([Localize.t('global.ok')]);
        expect(buttons().some((b) => b.text === Localize.t('global.approvePermissions'))).toBe(false);
    });

    it('with Google Play services nothing changes: the permission text with "Approve Permissions"', async () => {
        available.mockReturnValue(true);
        await view().reRegisterPushToken();
        expect(check).toHaveBeenCalledTimes(1);
        expect(request).toHaveBeenCalledTimes(1);
        expect(alert.mock.calls[0][1]).toBe(Localize.t('global.pushErrorPermissionMessage'));
        expect(buttons().map((b) => b.text)).toEqual([
            Localize.t('global.approvePermissions'),
            Localize.t('global.cancel'),
        ]);
    });
});
