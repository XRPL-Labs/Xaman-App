/* eslint-disable max-len */
/**
 * The Settings tab: the last section has a fourth row, Open Source Licenses, that opens its screen (issue 645).
 * The Help Center row opens a redirect link: the backend chooses the help page and needs the locale of the app.
 */
import React from 'react';
import renderer, { act, ReactTestRenderer } from 'react-test-renderer';
import { Alert, Linking } from 'react-native';

import { HOSTNAME } from '@common/constants/endpoints';
import { Navigator } from '@common/helpers/navigator';
import { AccountRepository, CoreRepository } from '@store/repositories';
import { getAccountPrint } from '@components/Modules/NightPrint/printPalette';

import SettingsView from '../SettingsView';

jest.mock('react-native-navigation', () => ({
    ...jest.requireActual('react-native-navigation'),
    Navigation: { events: () => ({ bindComponent: () => ({ remove: jest.fn() }) }) },
}));
jest.mock('@store/repositories', () => ({
    AccountRepository: { getAccounts: jest.fn() },
    CoreRepository: { getSettings: jest.fn(() => ({ discreetMode: false })) },
}));
jest.mock('@components/Modules/NightPrint/printPalette', () => ({ getAccountPrint: jest.fn() }));
jest.mock('@services/StyleService', () => ({
    __esModule: true,
    default: { create: (styles: any) => styles },
}));
const mockLocale = jest.fn(() => 'en');
jest.mock('@locale', () => ({
    __esModule: true,
    default: { t: (key: string) => key, getCurrentLocale: () => mockLocale() },
}));
jest.mock('@theme', () => ({
    AppStyles: new Proxy({}, { get: () => ({}) }),
    AppSizes: { paddingSml: 15, safeAreaBottomInset: 0, screen: { width: 400, height: 800 } },
    AppFonts: { base: { size: 15, family: 'f', familyBold: 'fb' }, small: { size: 12, family: 'f' } },
}));
jest.mock('@common/helpers/navigator', () => ({ Navigator: { push: jest.fn(), showModal: jest.fn() } }));
jest.mock('@common/helpers/glassTabBar', () => ({ glassTabScrollPadding: 0 }));
jest.mock('@common/libs/payload', () => ({ XAppOrigin: { XUMM: 'XUMM' } }));
jest.mock('@common/constants', () => ({
    AppConfig: { xappIdentifiers: { support: 'xumm.support' } },
    AppScreens: {
        TabBar: { Settings: 'app.TabBar.Settings' },
        Modal: { XAppBrowser: 'modal.XAppBrowser' },
        Account: { List: 'app.Account.List' },
        Settings: {
            General: 'app.Settings.General',
            Advanced: 'app.Settings.Advanced',
            Security: 'app.Settings.Security',
            TermOfUse: 'app.Settings.TermOfUse',
            OpenSourceLicenses: 'app.Settings.OpenSourceLicenses',
            AddressBook: { List: 'app.Settings.AddressBook.List' },
            ThirdPartyApps: { List: 'app.Settings.ThirdPartyApps.List' },
        },
    },
}));
jest.mock('@components/General', () => {
    const { View: MockView } = jest.requireActual('react-native');
    return { Header: 'Header', Icon: 'Icon', TouchableDebounce: MockView };
});
jest.mock('@components/General/Icon', () => ({ Icon: 'Icon' }));
jest.mock('@components/General/TouchableDebounce', () => {
    const { View: MockView } = jest.requireActual('react-native');
    return { TouchableDebounce: MockView };
});
jest.mock('@components/General/Switch', () => ({ Switch: 'Switch' }));
jest.mock('@components/Modules', () => ({ MonetizationElement: 'MonetizationElement' }));
jest.mock('@screens/Modal/XAppBrowser', () => ({}));

const push = Navigator.push as jest.Mock;

describe('Settings tab', () => {
    let tree: ReactTestRenderer;
    beforeEach(() => {
        jest.clearAllMocks();
        mockLocale.mockReturnValue('en');
        act(() => {
            tree = renderer.create(<SettingsView />);
        });
    });

    const rows = () =>
        tree.root
            .findAll(
                (node) =>
                    typeof node.props.testID === 'string' &&
                    node.props.testID.endsWith('-button') &&
                    typeof node.props.onPress === 'function',
            )
            .filter((node, index, all) => all.findIndex((other) => other.props.testID === node.props.testID) === index);

    it('prepares just the first account rows while Settings is visible', () => {
        const sorted = jest.fn(() => Array.from({ length: 60 }, (_, i) => ({ address: `r${i}` })));
        jest.mocked(AccountRepository.getAccounts).mockReturnValue({ sorted } as any);
        const screen = tree.getInstance() as unknown as SettingsView;
        expect(getAccountPrint).not.toHaveBeenCalled();
        screen.componentDidAppear();
        expect(sorted).toHaveBeenCalledWith([['order', false]]);
        expect(getAccountPrint).toHaveBeenCalledTimes(8);
        const eligible = jest.mocked(getAccountPrint).mock.calls[7][1]!;
        expect(eligible()).toBe(true);
        screen.componentDidDisappear();
        expect(eligible()).toBe(false);
    });

    it('skips speculative avatar requests in discreet mode', () => {
        jest.mocked(CoreRepository.getSettings).mockReturnValueOnce({ discreetMode: true } as any);
        (tree.getInstance() as unknown as SettingsView).componentDidAppear();
        expect(AccountRepository.getAccounts).not.toHaveBeenCalled();
    });

    it('the last section is Help center, Questions & support, Terms and conditions, Open Source Licenses', () => {
        const ids = rows().map((row) => row.props.testID);
        expect(ids.slice(-4)).toEqual(['helpcenter-button', 'support-button', 'tos-button', 'oss-licenses-button']);
        expect(ids).toHaveLength(10);

        const row = tree.root.findAllByProps({ testID: 'oss-licenses-button' })[0];
        const label = row.findAll((node) => (node.type as any) === 'Text').map((node) => node.props.children);
        expect(label).toEqual(['settings.openSourceLicenses']);
        const icons = row.findAll((node) => (node.type as any) === 'Icon').map((node) => node.props.name);
        expect(icons).toEqual(['IconScrollText', 'IconChevronRight']);
    });

    it('the row opens the Open Source Licenses screen', () => {
        act(() => {
            tree.root.findAllByProps({ testID: 'oss-licenses-button' })[0].props.onPress();
        });
        expect(push).toHaveBeenCalledTimes(1);
        expect(push).toHaveBeenCalledWith('app.Settings.OpenSourceLicenses', {});
    });

    describe('the Help Center row', () => {
        afterEach(() => {
            jest.restoreAllMocks();
        });

        const press = () => {
            act(() => {
                tree.root.findAllByProps({ testID: 'helpcenter-button' })[0].props.onPress();
            });
        };

        it.each(['nl', 'pt-BR'])('opens the redirect link of the help center with the locale of the app (%s)', (locale) => {
            mockLocale.mockReturnValue(locale);
            const openURL = jest.spyOn(Linking, 'openURL').mockResolvedValue(true);

            press();

            expect(openURL).toHaveBeenCalledTimes(1);
            expect(openURL).toHaveBeenCalledWith(`https://${HOSTNAME}/redir/faq/help-center/${locale}`);
            // it opens the link in the browser: no screen, no xApp
            expect(push).not.toHaveBeenCalled();
            expect(Navigator.showModal).not.toHaveBeenCalled();
        });

        it('shows an alert when the link can not open', async () => {
            jest.spyOn(Linking, 'openURL').mockRejectedValue(new Error('no browser'));
            const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);

            press();
            await act(async () => {
                await Promise.resolve();
            });

            expect(alert).toHaveBeenCalledTimes(1);
            expect(alert).toHaveBeenCalledWith('global.error', 'global.cannotOpenLink');
        });
    });
});
