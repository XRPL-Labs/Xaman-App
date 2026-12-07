/**
 * Developer settings (issue 745): "Clear resolver cache" asks first (Cancel / Proceed, with the text about
 * the restart), there is no "Simplicity UI" switch and no red note, and "Feature tests" has a row per page.
 *
 * The question goes through the real `Prompt` helper to `Alert.alert` of React Native.
 */
import React from 'react';
import { Alert } from 'react-native';
import renderer, { act, ReactTestRenderer } from 'react-test-renderer';

import { Navigator } from '@common/helpers/navigator';
import Preferences from '@common/libs/preferences';

import ResolverService from '@services/ResolverService';

import DeveloperSettingView from '../DeveloperSettingView';
import { FEATURE_TEST_PAGE_LIST } from '../FeatureTests/pages';

jest.mock('@services/StyleService', () => ({
    __esModule: true,
    default: { create: (styles: any) => styles, isDarkMode: () => false },
}));
jest.mock('@locale', () => ({ __esModule: true, default: { t: (key: string) => key } }));
jest.mock('@theme', () => ({
    AppStyles: new Proxy({}, { get: () => ({}) }),
    AppSizes: { paddingSml: 15, safeAreaBottomInset: 0, screen: { width: 400, height: 800 } },
    AppFonts: { base: { size: 15, family: 'f', familyBold: 'fb', familyMono: 'fm' }, small: { size: 12, family: 'f' } },
}));
jest.mock('@services/ResolverService', () => ({
    __esModule: true,
    default: { clearCache: jest.fn(() => Promise.resolve()) },
}));
jest.mock('@common/helpers/navigator', () => ({ Navigator: { push: jest.fn(), pop: jest.fn() } }));
jest.mock('@common/helpers/app', () => ({ CloseOpenDialogs: () => Promise.resolve(0) }));
jest.mock('@common/libs/preferences', () => ({
    __esModule: true,
    default: { get: jest.fn(), set: jest.fn(), keys: { EXPERIMENTAL_SIMPLICITY_UI: 'EXPERIMENTAL_SIMPLICITY_UI' } },
}));
jest.mock('@components/General', () => ({ Header: 'Header', Switch: 'Switch', InfoMessage: 'InfoMessage' }));
jest.mock('@components/General/Icon', () => ({ Icon: 'Icon' }));
jest.mock('@components/General/TouchableDebounce', () => {
    const { View: MockView } = jest.requireActual('react-native');
    return { TouchableDebounce: MockView };
});
jest.mock('@components/General/Switch', () => ({ Switch: 'Switch' }));

const push = Navigator.push as jest.Mock;
const clearCache = ResolverService.clearCache as jest.Mock;

describe('Developer settings', () => {
    let tree: ReactTestRenderer;
    let alert: jest.SpyInstance;
    let toast: jest.Mock;

    const row = (testID: string) =>
        tree.root.find((node) => node.props.testID === testID && typeof node.props.onPress === 'function');

    const flush = async () => {
        for (let i = 0; i < 5; i++) await Promise.resolve();
    };

    // the buttons of the dialog that is on the screen
    const dialog = () => {
        expect(alert).toHaveBeenCalledTimes(1);
        const [title, message, buttons] = alert.mock.calls[0];
        return { title, message, buttons: buttons as Array<{ text: string; style?: string; onPress?: () => void }> };
    };

    beforeEach(() => {
        push.mockClear();
        clearCache.mockClear();
        alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
        toast = jest.fn();
        // the toast of the app is a native module
        const { NativeModules, ToastAndroid } = jest.requireActual('react-native');
        NativeModules.ToastModule = { show: toast, showWithGravity: toast };
        jest.spyOn(ToastAndroid, 'show').mockImplementation(toast);
        act(() => {
            tree = renderer.create(<DeveloperSettingView />);
        });
    });

    afterEach(() => {
        act(() => tree.unmount());
        jest.restoreAllMocks();
    });

    it('a tap on "Clear resolver cache" asks first, and clears nothing', () => {
        act(() => row('clear-resolver-cache-button').props.onPress());

        const { title, message, buttons } = dialog();
        expect(title).toBe('settings.clearResolverCache');
        // the dialog has the text about the restart
        expect(message).toBe('settings.restartRequired');
        expect(buttons.map((button) => button.text)).toEqual(['global.cancel', 'global.proceed']);
        expect(buttons[0].style).toBe('cancel');
        expect(clearCache).not.toHaveBeenCalled();
    });

    it('Cancel does not clear', async () => {
        act(() => row('clear-resolver-cache-button').props.onPress());

        const cancel = dialog().buttons[0];
        await act(async () => {
            cancel.onPress?.();
            await flush();
        });
        expect(clearCache).not.toHaveBeenCalled();
    });

    it('Proceed clears, one time', async () => {
        act(() => row('clear-resolver-cache-button').props.onPress());

        const proceed = dialog().buttons[1];
        expect(typeof proceed.onPress).toBe('function');
        await act(async () => {
            proceed.onPress?.();
            await flush();
        });
        expect(clearCache).toHaveBeenCalledTimes(1);
    });

    it('has no "Simplicity UI" switch and no red note, and does not read or write the stored value', () => {
        expect(tree.root.findAll((node) => (node.type as any) === 'Switch')).toHaveLength(0);
        expect(tree.root.findAll((node) => (node.type as any) === 'InfoMessage')).toHaveLength(0);
        const texts = JSON.stringify(tree.toJSON());
        expect(texts).not.toContain('experimental');
        expect(texts).not.toContain('settings.restartRequired');
        expect(Preferences.get).not.toHaveBeenCalled();
        expect(Preferences.set).not.toHaveBeenCalled();
    });

    it('"Feature tests" has ten rows, and each row opens its own screen', () => {
        expect(JSON.stringify(tree.toJSON())).toContain('settings.featureTests');
        expect(FEATURE_TEST_PAGE_LIST.map((page) => page.title)).toEqual([
            'Bluetooth LE',
            'NFC transport',
            'Age range',
            'Passkeys',
            'Vault store',
            'Post-quantum engine',
            'Biometrics',
            'Front record',
            'Crypto primitives',
            'Screen facts',
        ]);
        FEATURE_TEST_PAGE_LIST.forEach((page) => {
            push.mockClear();
            act(() => row(page.rowTestID).props.onPress());
            expect(push).toHaveBeenCalledTimes(1);
            expect(push).toHaveBeenCalledWith(page.screen, {});
        });
        expect(alert).not.toHaveBeenCalled();
    });
});
