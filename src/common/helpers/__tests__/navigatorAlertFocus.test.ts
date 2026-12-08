/**
 * Issue 729: on Android a screen reader and the key focus reached the controls behind an alert (the exchange
 * warning of the account import: "Address", "Scan QR code", "Next"). Every alert asks the navigation library to
 * keep the accessibility focus in the alert (`overlay.isolateAccessibilityFocus`), as the signing overlay does.
 */
import { Navigation } from 'react-native-navigation';

import NavigationService from '@services/NavigationService';
import AppScreens from '@common/constants/screens';

import { Navigator } from '../navigator';
import { setUserInApp } from '../lockGate';

describe('Navigator.showAlertModal: the alert keeps the accessibility focus (Android)', () => {
    let showOverlay: jest.SpyInstance;

    beforeAll(() => {
        NavigationService.setCurrentScreen(AppScreens.TabBar.Home);
        jest.spyOn(Navigation, 'events').mockReturnValue({
            registerComponentListener: jest.fn(() => ({ remove: jest.fn() })),
            registerComponentDidAppearListener: jest.fn(() => ({ remove: jest.fn() })),
            registerCommandListener: jest.fn(() => ({ remove: jest.fn() })),
            registerCommandCompletedListener: jest.fn(() => ({ remove: jest.fn() })),
        } as any);
    });

    beforeEach(() => {
        showOverlay = jest.spyOn(Navigation, 'showOverlay').mockImplementation(async (layout: any) => {
            return layout.component.id;
        });
        setUserInApp(true);
    });

    afterEach(() => {
        showOverlay.mockRestore();
    });

    const shownOptions = (index = 0) => showOverlay.mock.calls[index][0].component.options;

    const exchangeWarning = {
        type: 'warning',
        text: 'This address appears to be an exchange address',
        buttons: [
            { text: 'Back', onPress: () => undefined, light: false },
            { text: 'Continue', onPress: () => undefined, type: 'dismiss', light: true },
        ],
    } as any;

    it('the exchange warning of the account import isolates the accessibility focus', async () => {
        await Navigator.showAlertModal(exchangeWarning);
        expect(showOverlay).toHaveBeenCalledTimes(1);
        expect(showOverlay.mock.calls[0][0].component.name).toBe(AppScreens.Overlay.Alert);
        expect(shownOptions().overlay).toEqual({ handleKeyboardEvents: true, isolateAccessibilityFocus: true });
    });

    it('an alert that waited for the unlock keeps the option', async () => {
        setUserInApp(false);
        const shown = Navigator.showAlertModal({ type: 'error', text: 'x', buttons: [] } as any);
        setUserInApp(true);
        await shown;
        expect(shownOptions().overlay.isolateAccessibilityFocus).toBe(true);
    });

    it('an alert of the lock screen (now) has the option too: the lock screen is out of reach then', async () => {
        setUserInApp(false);
        await Navigator.showAlertModal({ type: 'error', text: 'x', buttons: [] } as any, true);
        expect(shownOptions().overlay.isolateAccessibilityFocus).toBe(true);
        // never the full modal of the lock overlay (that one hides what is under it and takes Back)
        expect(shownOptions().overlay.accessibilityModal).toBeUndefined();
    });

    it('an overlay that is not modal does not get the option (the full list: overlayFocus.test.ts)', async () => {
        await Navigator.showOverlay(AppScreens.Overlay.TokenSettings, {});
        expect(shownOptions().overlay).toEqual({ handleKeyboardEvents: true });
    });
});
