/**
 * Settings > Advanced > "Re-register for push notifications" and the listeners for notifications.
 *
 * The listeners start when the app starts with the permission, or after a question that the user allows. A user
 * who gives the permission in the system settings while the app runs gets no question here: the check says
 * "permission there". Before, the listeners then started only at the next start of the app.
 */
import React from 'react';
import { Alert } from 'react-native';
import renderer, { act, ReactTestRenderer } from 'react-test-renderer';

import BackendService from '@services/BackendService';
import PushNotificationsService from '@services/PushNotificationsService';
import { retryDeviceAttestation } from '@services/deviceAttestation';

import AdvancedSettingsView from '../AdvancedSettingsView';

jest.mock('@services/StyleService', () => ({
    __esModule: true,
    default: { create: (styles: any) => styles },
}));
jest.mock('@locale', () => ({ __esModule: true, default: { t: (key: string) => key } }));
jest.mock('@theme', () => ({
    AppStyles: new Proxy({}, { get: () => ({}) }),
    AppSizes: { paddingSml: 15, safeAreaBottomInset: 0, screen: { width: 400, height: 800 } },
    AppFonts: { base: { size: 15, family: 'f', familyBold: 'fb', familyMono: 'fm' }, small: { size: 12, family: 'f' } },
}));
jest.mock('@services/PushNotificationsService', () => ({
    __esModule: true,
    default: {
        isAvailableOnDevice: jest.fn(() => true),
        checkPermission: jest.fn(),
        requestPermission: jest.fn(),
        onPermissionGranted: jest.fn(),
        getToken: jest.fn(),
    },
}));
jest.mock('@services/NetworkService', () => ({ __esModule: true, default: {} }));
jest.mock('@services/BackendService', () => ({ __esModule: true, default: { updateDevice: jest.fn() } }));
jest.mock('@services/deviceAttestation', () => ({ retryDeviceAttestation: jest.fn() }));
jest.mock('@services/UpdateService', () => ({
    __esModule: true,
    default: {
        getAppFullVersion: () => '5.5.0 (1)',
        isEnabled: () => false,
        getRunningUpdate: () => ({ otaId: 0 }),
    },
    UpdateChannel: { Developer: 'developer' },
}));
jest.mock('@services/LoggerService', () => ({
    __esModule: true,
    default: { createLogger: () => ({ debug: jest.fn(), warn: jest.fn() }) },
}));
jest.mock('@store/repositories', () => ({
    CoreRepository: {
        getSettings: () => ({ developerMode: false }),
        on: jest.fn(),
        off: jest.fn(),
    },
    NetworkRepository: {},
    ProfileRepository: { getProfile: () => ({ deviceUUID: 'uuid' }) },
}));
jest.mock('@store/types', () => ({ NetworkType: { Main: 'Main' } }));
jest.mock('@common/constants', () => ({
    AppScreens: {
        Settings: { Advanced: 'app.Settings.Advanced', DeveloperSettings: 'app.Settings.DeveloperSettings' },
        Overlay: {},
    },
    NetworkConfig: {},
}));
jest.mock('@common/helpers/navigator', () => ({ Navigator: { push: jest.fn(), pop: jest.fn() } }));
jest.mock('@common/helpers/app', () => ({}));
jest.mock('@common/libs/vaultInfo', () => ({ getKeychainGroupInfo: () => Promise.resolve({ groups: {} }) }));
jest.mock('@components/General', () => ({
    Header: 'Header',
    Switch: 'Switch',
    MultiPressDetector: jest.requireActual('@components/General/MultiPressDetector/MultiPressDetector').default,
}));
jest.mock('@components/General/Icon', () => ({ Icon: 'Icon' }));
jest.mock('@components/General/TouchableDebounce', () => {
    const { View: MockView } = jest.requireActual('react-native');
    return { TouchableDebounce: MockView };
});
jest.mock('@components/General/Switch', () => ({ Switch: 'Switch' }));
jest.mock('@screens/Settings/Advanced/RuntimeUpdates/otaInstall', () => ({
    OtaInstallStatus: {},
    getOtaInstall: () => undefined,
    subscribeOtaInstall: () => () => {},
}));

const service = PushNotificationsService as jest.Mocked<typeof PushNotificationsService>;

describe('Settings > Advanced: "Re-register for push notifications" starts the listeners', () => {
    let tree: ReactTestRenderer | undefined;
    let view: AdvancedSettingsView;
    let alert: jest.SpyInstance;

    beforeEach(() => {
        jest.clearAllMocks();
        alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
        service.isAvailableOnDevice.mockReturnValue(true);
        service.getToken.mockResolvedValue('token');
        (BackendService.updateDevice as jest.Mock).mockResolvedValue(undefined);
        act(() => {
            tree = renderer.create(<AdvancedSettingsView />);
        });
        view = tree!.root.findByType(AdvancedSettingsView).instance;
    });

    afterEach(() => {
        act(() => tree?.unmount());
        tree = undefined;
        jest.restoreAllMocks();
    });

    it('the permission is there already (no question): the listeners start now', async () => {
        service.checkPermission.mockResolvedValue(true);

        await act(async () => {
            await view.reRegisterPushToken();
        });

        expect(service.requestPermission).not.toHaveBeenCalled();
        expect(service.onPermissionGranted).toHaveBeenCalledTimes(1);
        expect(BackendService.updateDevice).toHaveBeenCalledWith({ devicePushToken: 'token' });
        expect(alert).toHaveBeenLastCalledWith(
            'global.success',
            'settings.successfullyReRegisteredForPushNotifications',
        );
    });

    // (the real service starts the listeners itself after the question; the call from the screen is then a
    // second one, and the service makes the listeners one time only: see PushNotificationsService.test.ts)
    it('the user allows the question: the screen goes on to the token, as before', async () => {
        service.checkPermission.mockResolvedValue(false);
        service.requestPermission.mockResolvedValue(true);

        await act(async () => {
            await view.reRegisterPushToken();
        });

        expect(service.requestPermission).toHaveBeenCalledTimes(1);
        expect(BackendService.updateDevice).toHaveBeenCalledWith({ devicePushToken: 'token' });
    });

    it('no permission: no listeners, and the way to the settings of the system', async () => {
        service.checkPermission.mockResolvedValue(false);
        service.requestPermission.mockResolvedValue(false);

        await act(async () => {
            await view.reRegisterPushToken();
        });

        expect(service.onPermissionGranted).not.toHaveBeenCalled();
        expect(service.getToken).not.toHaveBeenCalled();
        expect(alert.mock.calls.at(-1).slice(0, 2)).toEqual(['global.error', 'global.pushErrorPermissionMessage']);
    });

    it('a phone that can never get push notifications: no listeners', async () => {
        service.isAvailableOnDevice.mockReturnValue(false);

        await act(async () => {
            await view.reRegisterPushToken();
            // also here, with no message: one more attempt of the one-time device enrollment
            expect(retryDeviceAttestation).toHaveBeenCalledTimes(1);
        });

        expect(service.checkPermission).not.toHaveBeenCalled();
        expect(service.onPermissionGranted).not.toHaveBeenCalled();
    });
});
