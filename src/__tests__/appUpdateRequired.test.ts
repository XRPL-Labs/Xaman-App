/**
 * App start with a datastore that is of a newer version of the app (issue 608): the start-up flow shows the
 * update-needed screen and nothing else. No alert with "Wipe Xaman", no service start, no first screen of the
 * app, and nothing is deleted. Every other start-up error is handled as before.
 */
import { Alert, Appearance } from 'react-native';
import { Navigation } from 'react-native-navigation';

import { Navigator } from '@common/helpers/navigator';
import { GetDeviceLocaleSettings, HideLaunchSplash } from '@common/helpers/device';
import { ExitApp } from '@common/helpers/app';
import Vault from '@common/libs/vault';
import DataStorage, { DatastoreNewerThanCodeError } from '@store/storage';
import * as services from '@services';
import Localize from '@locale';

// the callback that react-native-navigation gets for "app launched"
const mockLaunch: { run: () => void } = { run: () => undefined };

jest.mock('@react-native-firebase/messaging', () => ({
    __esModule: true,
    default: () => ({ setBackgroundMessageHandler: jest.fn() }),
}));
jest.mock('react-native-navigation', () => ({
    Navigation: {
        registerComponent: jest.fn(),
        setRoot: jest.fn(),
        events: () => ({
            registerAppLaunchedListener: (callback: () => void) => {
                mockLaunch.run = callback;
            },
        }),
    },
}));
jest.mock('@common/helpers/navigator', () => ({
    Navigator: {
        startUpdateRequired: jest.fn(() => Promise.resolve()),
        startDefault: jest.fn(),
        startOnboarding: jest.fn(),
    },
}));
jest.mock('@common/helpers/interface', () => ({ Prompt: jest.fn() }));
jest.mock('@common/helpers/sideSafeArea', () => ({ withSideSafeArea: (screen: any) => screen }));
jest.mock('@common/helpers/device', () => ({
    GetDeviceTimeZone: jest.fn(() => Promise.resolve('Europe/Amsterdam')),
    GetDeviceLocaleSettings: jest.fn(() =>
        Promise.resolve({ languageCode: 'nl', locale: 'nl_NL', separator: ',', delimiter: '.' }),
    ),
    GetDeviceBrand: () => 'brand',
    GetDeviceOSVersion: () => '1',
    IsDeviceJailBroken: jest.fn(() => Promise.resolve(false)),
    IsDeviceRooted: jest.fn(() => Promise.resolve(false)),
    HideLaunchSplash: jest.fn(),
}));
jest.mock('@common/helpers/app', () => ({
    SetFlagSecure: jest.fn(),
    ExitApp: jest.fn(),
    GetAppVersionCode: () => '5.5.0',
    GetAppBuildNumber: () => '595',
    IsDebugBuild: () => false,
}));
jest.mock('@common/libs/vault', () => ({
    __esModule: true,
    default: {
        isStorageEncryptionKeyExist: jest.fn(() => Promise.resolve(true)),
        clearStorage: jest.fn(() => Promise.resolve(true)),
        wipeLocalDatastore: jest.fn(() => Promise.resolve(true)),
        inspectHealth: jest.fn(() => Promise.resolve()),
    },
}));
jest.mock('@common/libs/vaultInfo', () => ({ getKeychainGroupInfo: jest.fn(() => Promise.resolve()) }));
jest.mock('@common/libs/crash', () => ({
    __esModule: true,
    default: { breadcrumb: jest.fn(), install: jest.fn(), setKeys: jest.fn(), recordError: jest.fn() },
}));
jest.mock('@store/repositories', () => ({
    CoreRepository: { getSettings: jest.fn(), saveSettings: jest.fn(), on: jest.fn() },
}));
jest.mock('@store/storage', () => {
    const actual = jest.requireActual('@store/storage');
    const initialize = jest.fn();
    class MockStorage {
        static mockInitialize = initialize;

        static wipe = jest.fn();

        static isDataStoreFileExist = () => true;

        initialize = initialize;
    }
    return { ...actual, __esModule: true, default: MockStorage };
});
jest.mock('@services', () => {
    const service = () => ({ initialize: jest.fn(() => Promise.resolve()), reinstate: jest.fn() });
    return {
        LoggerService: {
            createLogger: () => ({ debug: jest.fn(), warn: jest.fn(), error: jest.fn() }),
            normalizeError: (error: any) => String(error?.message ?? error ?? ''),
            logError: jest.fn(),
        },
        UpdateService: {
            ...service(),
            getOtaUpdateId: () => 0,
            onAppStarted: jest.fn(),
            onUpdateRequired: jest.fn(),
            fetchRequiredUpdate: jest.fn(() => Promise.resolve('notAvailable')),
        },
        StyleService: { ...service(), setTheme: jest.fn(), getCurrentTheme: () => 'light' },
        AuthenticationService: { ...service(), checkLockScreen: jest.fn(() => Promise.resolve()) },
        AppService: { ...service(), on: jest.fn() },
        NetworkService: service(),
    };
});
// the screens of the app: none is needed here (registerScreens then registers nothing)
jest.mock('../screens', () => ({}));
jest.mock('@screens/Global/UpdateRequired', () => ({
    __esModule: true,
    default: { screenName: 'app.global.UpdateRequired' },
}));
jest.mock('@locale', () => ({
    __esModule: true,
    default: { setLocale: jest.fn(() => 'nl'), t: (key: string) => key },
}));

const Application = require('../app').default;

const flush = async () => {
    for (let i = 0; i < 20; i++) {
        await new Promise((resolve) => {
            setImmediate(resolve);
        });
    }
};

const mockedServices = services as any;
const { mockInitialize } = DataStorage as unknown as { mockInitialize: jest.Mock };
const mockWipe = DataStorage.wipe as jest.Mock;
const launch = () => mockLaunch.run();
let alertSpy: jest.SpyInstance;

beforeEach(() => {
    jest.clearAllMocks();
    alertSpy = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    jest.spyOn(Appearance, 'getColorScheme').mockReturnValue('dark');
    Application.initialized = false;
});

afterEach(() => {
    jest.restoreAllMocks();
});

describe('App start, datastore of a newer version of the app', () => {
    it('shows the update-needed screen and starts nothing else', async () => {
        mockInitialize.mockRejectedValue(new DatastoreNewerThanCodeError(24, 23));

        Application.run();
        launch();
        await flush();

        // the one screen, registered by itself (after the empty place for its name), with the versions
        const registered = (Navigation.registerComponent as jest.Mock).mock.calls;
        expect(registered.map(([name]) => name)).toEqual(['app.global.UpdateRequired', 'app.global.UpdateRequired']);
        expect(registered[1][1]()).toEqual({ screenName: 'app.global.UpdateRequired' });
        expect(Navigator.startUpdateRequired).toHaveBeenCalledWith({ fileSchemaVersion: 24, codeSchemaVersion: 23 });

        // the language of the device and the colours of the system: the saved choices are in the datastore
        expect(GetDeviceLocaleSettings).toHaveBeenCalled();
        expect(Localize.setLocale).toHaveBeenCalledWith('nl', expect.objectContaining({ languageCode: 'nl' }));
        expect(mockedServices.StyleService.setTheme).toHaveBeenCalledWith('dark');

        // The screen marks the launch as healthy when it is drawn (its own test): the start-up flow does not
        // do it before that, and it leaves the launch image of Android to the screen.
        expect(mockedServices.UpdateService.onUpdateRequired).not.toHaveBeenCalled();
        expect(HideLaunchSplash).not.toHaveBeenCalled();

        // no alert (the decryption alert has "Wipe Xaman"), nothing wiped
        expect(alertSpy).not.toHaveBeenCalled();
        expect(mockWipe).not.toHaveBeenCalled();
        expect(Vault.wipeLocalDatastore).not.toHaveBeenCalled();
        expect(Vault.clearStorage).not.toHaveBeenCalled();

        // the rest of the start-up did not run
        expect(mockedServices.NetworkService.initialize).not.toHaveBeenCalled();
        expect(mockedServices.StyleService.initialize).not.toHaveBeenCalled();
        expect(mockedServices.UpdateService.onAppStarted).not.toHaveBeenCalled();
        expect(Navigator.startDefault).not.toHaveBeenCalled();
        expect(Navigator.startOnboarding).not.toHaveBeenCalled();
        expect(Application.initialized).toBe(false);

        // reported once, with the two versions and nothing else
        expect(mockedServices.LoggerService.logError).toHaveBeenCalledTimes(1);
        const [tag, reported] = mockedServices.LoggerService.logError.mock.calls[0];
        expect(tag).toBe('DATASTORE_NEWER_THAN_CODE');
        expect(reported.message).toMatch('schema version 24');
    });

    it('a passcode scheme that this code can not use (issue 621): the same screen, no lock screen', async () => {
        const { PasscodeSchemeNotSupportedError } = require('@common/libs/passcodeScheme');
        mockInitialize.mockRejectedValue(new PasscodeSchemeNotSupportedError('unknown scheme'));

        Application.run();
        launch();
        await flush();

        // the update-needed screen, with no schema versions (the datastore is of this version)
        expect(Navigator.startUpdateRequired).toHaveBeenCalledTimes(1);
        expect(Navigator.startUpdateRequired).toHaveBeenCalledWith({});

        // no alert (the decryption alert has "Wipe Xaman"), nothing wiped
        expect(alertSpy).not.toHaveBeenCalled();
        expect(mockWipe).not.toHaveBeenCalled();
        expect(Vault.wipeLocalDatastore).not.toHaveBeenCalled();
        expect(Vault.clearStorage).not.toHaveBeenCalled();

        // the rest of the start-up did not run: no service, no lock screen, no first screen
        expect(mockedServices.AuthenticationService.initialize).not.toHaveBeenCalled();
        expect(mockedServices.AuthenticationService.checkLockScreen).not.toHaveBeenCalled();
        expect(mockedServices.UpdateService.onAppStarted).not.toHaveBeenCalled();
        expect(Navigator.startDefault).not.toHaveBeenCalled();
        expect(Navigator.startOnboarding).not.toHaveBeenCalled();
        expect(Application.initialized).toBe(false);

        expect(mockedServices.LoggerService.logError).toHaveBeenCalledTimes(1);
        expect(mockedServices.LoggerService.logError.mock.calls[0][0]).toBe('PASSCODE_SCHEME_NOT_SUPPORTED');
    });

    it('a passcode scheme that this code can not use, and the screen can not be shown: the plain alert', async () => {
        const { PasscodeSchemeNotSupportedError } = require('@common/libs/passcodeScheme');
        mockInitialize.mockRejectedValue(new PasscodeSchemeNotSupportedError('unknown scheme'));
        (Navigator.startUpdateRequired as jest.Mock).mockRejectedValueOnce(new Error('no root'));

        Application.run();
        launch();
        await flush();

        expect(alertSpy).toHaveBeenCalledTimes(1);
        const [title, , buttons] = alertSpy.mock.calls[0];
        expect(title).toBe('Update needed');
        expect(buttons.map((button: any) => button.text)).toEqual(['Quit']);
        expect(mockedServices.UpdateService.fetchRequiredUpdate).toHaveBeenCalledWith({ restart: false });
        expect(mockWipe).not.toHaveBeenCalled();
    });

    it('a second launch event (the Android activity was made again) shows the same screen again', async () => {
        mockInitialize.mockRejectedValue(new DatastoreNewerThanCodeError(24, 23));

        Application.run();
        launch();
        await flush();
        launch();
        await flush();

        expect(Navigator.startUpdateRequired).toHaveBeenCalledTimes(2);
        expect(alertSpy).not.toHaveBeenCalled();
        expect(mockWipe).not.toHaveBeenCalled();
    });

    it('follows the light theme of the system, and English when the device locale cannot be read', async () => {
        (Appearance.getColorScheme as jest.Mock).mockReturnValue(null);
        (GetDeviceLocaleSettings as jest.Mock).mockRejectedValueOnce(new Error('no locale'));

        Application.handleError(new DatastoreNewerThanCodeError(24, 23));
        await flush();

        expect(mockedServices.StyleService.setTheme).toHaveBeenCalledWith('light');
        expect(Localize.setLocale).toHaveBeenCalledWith('en');
        expect(Navigator.startUpdateRequired).toHaveBeenCalledTimes(1);
    });

    it.each([
        ['the root can not be set', () => Promise.reject(new Error('no root'))],
        ['the navigator throws', () => {
            throw new Error('no navigator');
        }],
    ])('when the screen cannot be shown (%s): a plain message, still without a way to wipe', async (_name, fail) => {
        (Navigator.startUpdateRequired as jest.Mock).mockImplementationOnce(fail);

        Application.handleError(new DatastoreNewerThanCodeError(24, 23));
        await flush();

        expect(alertSpy).toHaveBeenCalledTimes(1);
        const [title, message, buttons, options] = alertSpy.mock.calls[0];
        expect(title).toBe('Update needed');
        expect(message).toMatch('newer version of the app');
        // one button, and it ends the app (the next start tries again): no "Wipe Xaman", no way around it
        expect(buttons.map((button: any) => button.text)).toEqual(['Quit']);
        expect(options).toEqual({ cancelable: false });
        buttons[0].onPress();
        expect(ExitApp).toHaveBeenCalledTimes(1);

        // what the screen does for itself: the launch image of Android goes, the launch is healthy, and the
        // update is asked for (with the state for the server). No restart from under the alert: on Android
        // the alert would stay on the screen over the restarted app (issue 637, seen on a phone).
        expect(HideLaunchSplash).toHaveBeenCalledTimes(1);
        expect(mockedServices.UpdateService.onUpdateRequired).toHaveBeenCalledTimes(1);
        expect(mockedServices.UpdateService.fetchRequiredUpdate).toHaveBeenCalledTimes(1);
        expect(mockedServices.UpdateService.fetchRequiredUpdate).toHaveBeenCalledWith({
            fileSchemaVersion: 24,
            codeSchemaVersion: 23,
            restart: false,
        });
        expect(mockWipe).not.toHaveBeenCalled();
    });

    it.each([
        ['rejects', () => Promise.reject(new Error('no update module'))],
        ['throws', () => {
            throw new Error('no update module');
        }],
    ])('the look for the update from the stand-in alert %s: the alert shows all the same', async (_name, fail) => {
        (Navigator.startUpdateRequired as jest.Mock).mockImplementationOnce(() => Promise.reject(new Error('no root')));
        mockedServices.UpdateService.fetchRequiredUpdate.mockImplementationOnce(fail);

        Application.handleError(new DatastoreNewerThanCodeError(24, 23));
        await flush();

        expect(alertSpy).toHaveBeenCalledTimes(1);
        expect(alertSpy.mock.calls[0][0]).toBe('Update needed');
    });

    it('the screen is shown: the start-up flow itself asks for no update (the screen does)', async () => {
        Application.handleError(new DatastoreNewerThanCodeError(24, 23));
        await flush();

        expect(Navigator.startUpdateRequired).toHaveBeenCalledTimes(1);
        expect(mockedServices.UpdateService.fetchRequiredUpdate).not.toHaveBeenCalled();
    });
});

describe('App start, the name of the update-needed screen', () => {
    // Android starts the old root screen again after a restart into an update
    it('is known at once in every start, with nothing to show', () => {
        Application.run();

        // before the launch event, so before the datastore and before any other screen
        const registered = (Navigation.registerComponent as jest.Mock).mock.calls;
        expect(registered).toHaveLength(1);
        expect(registered[0][0]).toBe('app.global.UpdateRequired');
        const Empty = registered[0][1]();
        expect(Empty()).toBeNull();
        expect(mockInitialize).not.toHaveBeenCalled();
    });
});

describe('App start, the other start-up errors as before', () => {
    it('a datastore that cannot be decrypted: the alert with "Try again later" and "Wipe Xaman"', async () => {
        mockInitialize.mockRejectedValue(new Error('Realm file decryption failed'));

        Application.run();
        launch();
        await flush();

        expect(alertSpy).toHaveBeenCalledTimes(1);
        const [title, , buttons] = alertSpy.mock.calls[0];
        expect(title).toBe('Error');
        expect(buttons.map((button: any) => button.text)).toEqual(['Try again later', 'Wipe Xaman']);
        expect(Navigator.startUpdateRequired).not.toHaveBeenCalled();
        expect(mockedServices.UpdateService.onUpdateRequired).not.toHaveBeenCalled();
        expect(mockedServices.LoggerService.logError).toHaveBeenCalledWith('APP_STARTUP_ERROR', expect.any(Error));
    });

    it('any other error: the alert with its message', async () => {
        Application.handleError(new Error('Something else'));
        await flush();

        expect(alertSpy).toHaveBeenCalledWith('Error', 'Something else');
        expect(Navigator.startUpdateRequired).not.toHaveBeenCalled();
    });

    it('a datastore that opens: the app starts as before', async () => {
        mockInitialize.mockResolvedValue(undefined);
        const { CoreRepository } = require('@store/repositories');
        CoreRepository.getSettings.mockReturnValue({ initialized: false, language: 'en' });

        Application.run();
        launch();
        await flush();

        expect(Navigator.startOnboarding).toHaveBeenCalledTimes(1);
        expect(mockedServices.UpdateService.onAppStarted).toHaveBeenCalledTimes(1);
        expect(Navigator.startUpdateRequired).not.toHaveBeenCalled();
        expect(mockedServices.UpdateService.onUpdateRequired).not.toHaveBeenCalled();
        expect(alertSpy).not.toHaveBeenCalled();
    });
});
