/**
 * Issue 729 (Android): the one list of what a screen reader and the key focus reach while an overlay shows. Every
 * modal overlay (rule `isolate`) gets `overlay.isolateAccessibilityFocus` from Navigator.showOverlay; an overlay
 * that leaves the screen under it in use does not; the lock overlay keeps its own option.
 */
import fs from 'fs';
import path from 'path';

import { Navigation } from 'react-native-navigation';

import NavigationService from '@services/NavigationService';
import AppScreens from '@common/constants/screens';

import { Navigator } from '../navigator';
import { setUserInApp } from '../lockGate';
import { OVERLAY_FOCUS_RULES, overlayFocusOptions, overlayFocusRule, OverlayKey } from '../overlayFocus';

// The decision per overlay, from its code: a dialog or sheet whose backdrop takes every touch and where Back
// closes it or is held (modal), or an overlay that leaves the screen under it in use.
const MODAL: OverlayKey[] = [
    'Alert', 'Auth', 'PassphraseAuthentication', 'FlaggedDestination', 'ConfirmDestinationTag', 'ConnectionIssue',
    'ChangeLog', 'SwitchAssetCategory', 'NetworkRailsSync', 'CriticalProcessing', 'Vault',
    'SwitchAccount', 'AddToken', 'ShareAccount', 'RequestDecline', 'EnterDestinationTag', 'ExplainBalance',
    'ParticipantMenu', 'SelectAccount', 'SelectCurrency', 'SelectFee', 'HomeActions', 'SwitchNetwork', 'XAppInfo',
    'AssetListFilter', 'TokenHolders', 'NFTActions',
];
// it hides itself on Android and stays open while the review of its transaction (a modal under it) is in use
const NOT_MODAL: OverlayKey[] = ['TokenSettings'];

const INSTRUMENTATION_TEST = path.resolve(
    __dirname,
    '../../../../android/app/src/androidTest/java/com/xrpllabs/xumm/ModalOverlayFocusTest.java',
);

describe('overlayFocus: one rule per overlay', () => {
    it('has a rule for every overlay of the app, and for nothing else', () => {
        expect(Object.keys(OVERLAY_FOCUS_RULES).sort()).toEqual(Object.keys(AppScreens.Overlay).sort());
    });

    it('isolates every modal overlay, not the others; the lock overlay has its own rule', () => {
        const byRule = (rule: string) => (Object.keys(OVERLAY_FOCUS_RULES) as OverlayKey[])
            .filter((key) => OVERLAY_FOCUS_RULES[key] === rule).sort();
        expect(byRule('isolate')).toEqual([...MODAL].sort());
        expect(byRule('none')).toEqual([...NOT_MODAL].sort());
        expect(byRule('lock')).toEqual(['Lock']);
    });

    it('reads the rule by screen name; a name that is no overlay gets no option', () => {
        expect(overlayFocusRule(AppScreens.Overlay.SelectAccount)).toBe('isolate');
        expect(overlayFocusRule(AppScreens.Overlay.TokenSettings)).toBe('none');
        expect(overlayFocusRule(AppScreens.Overlay.Lock)).toBe('lock');
        expect(overlayFocusRule(AppScreens.Modal.ReviewTransaction)).toBe('none');
        expect(overlayFocusOptions(AppScreens.Overlay.Lock)).toEqual({});
        expect(overlayFocusOptions(AppScreens.Modal.ReviewTransaction)).toEqual({});
        expect(overlayFocusOptions(AppScreens.Overlay.Auth)).toEqual({ isolateAccessibilityFocus: true });
    });

    it('the Android instrumentation test covers exactly the modal overlays', () => {
        const source = fs.readFileSync(INSTRUMENTATION_TEST, 'utf8');
        const list = source.slice(
            source.indexOf('// modal overlays: start'),
            source.indexOf('// modal overlays: end'),
        );
        const names = Array.from(list.matchAll(/\{"(overlay\.[A-Za-z]+)", (?:DIALOG|SHEET)\}/g), (match) => match[1]);
        expect(names.length).toBeGreaterThan(0);
        expect(names.sort()).toEqual(MODAL.map((key) => AppScreens.Overlay[key]).sort());
    });
});

describe('Navigator.showOverlay applies the rule (Android: isolateAccessibilityFocus)', () => {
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

    const shownOverlayOptions = (index = 0) => showOverlay.mock.calls[index][0].component.options.overlay;

    it.each(MODAL)('modal overlay %s: isolates the accessibility focus', async (key) => {
        await Navigator.showOverlay(AppScreens.Overlay[key], {});
        expect(showOverlay).toHaveBeenCalledTimes(1);
        expect(showOverlay.mock.calls[0][0].component.name).toBe(AppScreens.Overlay[key]);
        expect(shownOverlayOptions()).toEqual({ handleKeyboardEvents: true, isolateAccessibilityFocus: true });
    });

    it.each(NOT_MODAL)('overlay %s that is not modal: no option', async (key) => {
        await Navigator.showOverlay(AppScreens.Overlay[key], {});
        expect(shownOverlayOptions()).toEqual({ handleKeyboardEvents: true });
    });

    it('the lock overlay keeps only the options of the lock code', async () => {
        setUserInApp(false);
        await Navigator.showOverlay(AppScreens.Overlay.Lock, {}, {
            overlay: { handleKeyboardEvents: false, accessibilityModal: true },
        });
        expect(shownOverlayOptions()).toEqual({ handleKeyboardEvents: false, accessibilityModal: true });
    });

    it('options of the caller stay, the rule is added', async () => {
        await Navigator.showOverlay(AppScreens.Overlay.SelectAccount, {}, { overlay: { handleKeyboardEvents: false } });
        expect(shownOverlayOptions()).toEqual({ handleKeyboardEvents: false, isolateAccessibilityFocus: true });
    });

    it('an overlay that waited for the unlock keeps the option', async () => {
        setUserInApp(false);
        const shown = Navigator.showOverlay(AppScreens.Overlay.SelectFee, {});
        expect(showOverlay).not.toHaveBeenCalled();
        setUserInApp(true);
        await shown;
        expect(shownOverlayOptions().isolateAccessibilityFocus).toBe(true);
    });
});
