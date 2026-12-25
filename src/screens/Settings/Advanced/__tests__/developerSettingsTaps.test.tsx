/**
 * Settings > Advanced: 7 fast taps on the version open Developer settings, only with developer mode on
 * (issue 745). The tap detector is the real one.
 */
import React from 'react';
import renderer, { act, ReactTestRenderer } from 'react-test-renderer';

import { Navigator } from '@common/helpers/navigator';

import AdvancedSettingsView, { DEVELOPER_SETTINGS_TAPS } from '../AdvancedSettingsView';

let mockDeveloperMode = true;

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
jest.mock('@services/PushNotificationsService', () => ({ __esModule: true, default: {} }));
jest.mock('@services/NetworkService', () => ({ __esModule: true, default: {} }));
jest.mock('@services/BackendService', () => ({ __esModule: true, default: {} }));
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
        getSettings: () => ({ developerMode: mockDeveloperMode }),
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

const push = Navigator.push as jest.Mock;

describe('Settings > Advanced: the taps on the version', () => {
    let now: number;
    let tree: ReactTestRenderer | undefined;

    const mount = (developerMode: boolean) => {
        mockDeveloperMode = developerMode;
        act(() => {
            tree = renderer.create(<AdvancedSettingsView />);
        });
    };

    const tapVersion = (times: number, gap = 120) => {
        const version = tree!.root.find(
            (node) => node.props.testID === 'app-version-taps' && typeof node.props.onPress === 'function',
        );
        for (let i = 0; i < times; i++) {
            now += gap;
            act(() => version.props.onPress());
        }
    };

    beforeEach(() => {
        now = 2_000_000;
        jest.spyOn(Date, 'now').mockImplementation(() => now);
        push.mockClear();
    });

    afterEach(() => {
        act(() => tree?.unmount());
        tree = undefined;
        jest.restoreAllMocks();
    });

    it('the count is 7', () => {
        expect(DEVELOPER_SETTINGS_TAPS).toBe(7);
    });

    it('7 fast taps open Developer settings with developer mode on', () => {
        mount(true);
        tapVersion(7);
        expect(push).toHaveBeenCalledTimes(1);
        expect(push).toHaveBeenCalledWith('app.Settings.DeveloperSettings', {});
    });

    it('6 fast taps do not open it', () => {
        mount(true);
        tapVersion(6);
        expect(push).not.toHaveBeenCalled();
    });

    it('3 fast taps (the count before) do not open it', () => {
        mount(true);
        tapVersion(3);
        now += 5000;
        tapVersion(3);
        expect(push).not.toHaveBeenCalled();
    });

    it('7 slow taps do not open it', () => {
        mount(true);
        tapVersion(7, 600);
        expect(push).not.toHaveBeenCalled();
    });

    it('with developer mode off, 7 fast taps open nothing', () => {
        mount(false);
        tapVersion(7);
        tapVersion(7);
        expect(push).not.toHaveBeenCalled();
    });
});
