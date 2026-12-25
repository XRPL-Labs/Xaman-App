/**
 * The show functions of the Navigator wait for the user in the unlocked app (lockGate): an overlay or
 * a modal that code asks for while the app is locked or away is not shown then.
 */
import { Navigation } from 'react-native-navigation';

import NavigationService from '@services/NavigationService';
import AppScreens from '@common/constants/screens';

import { Navigator } from '../navigator';
import { dropWaitingShows, setUserInApp } from '../lockGate';

const flush = async () => {
    for (let i = 0; i < 8; i++) await Promise.resolve();
};

describe('Navigator: nothing is shown while the user is not in the unlocked app', () => {
    let showOverlay: jest.SpyInstance;
    let showModal: jest.SpyInstance;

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
        showModal = jest.spyOn(Navigation, 'showModal').mockImplementation(async (layout: any) => layout.stack.id);
        setUserInApp(false);
    });

    afterEach(() => {
        setUserInApp(true);
        showOverlay.mockRestore();
        showModal.mockRestore();
    });

    const overlaysShown = () => showOverlay.mock.calls.map((call) => call[0].component.id);

    it('an overlay waits, and is shown when the user is in the unlocked app again', async () => {
        const shown = Navigator.showOverlay(AppScreens.Overlay.ConnectionIssue, {});
        await flush();
        expect(showOverlay).not.toHaveBeenCalled();
        setUserInApp(true);
        await expect(shown).resolves.toBe(AppScreens.Overlay.ConnectionIssue);
        expect(overlaysShown()).toEqual([AppScreens.Overlay.ConnectionIssue]);
    });

    it('an alert overlay waits too (an overlay of a screen under the lock screen)', async () => {
        const shown = Navigator.showAlertModal({ type: 'error', text: 'x', buttons: [] } as any);
        await flush();
        expect(showOverlay).not.toHaveBeenCalled();
        setUserInApp(true);
        await shown;
        expect(overlaysShown()).toEqual([AppScreens.Overlay.Alert]);
    });

    it('the lock overlay itself shows at once', async () => {
        await Navigator.showOverlay(AppScreens.Overlay.Lock, {});
        expect(overlaysShown()).toEqual([AppScreens.Overlay.Lock]);
    });

    it('an alert of the lock screen (now) shows at once', async () => {
        await Navigator.showAlertModal({ type: 'error', text: 'x', buttons: [] } as any, true);
        expect(overlaysShown()).toEqual([AppScreens.Overlay.Alert]);
    });

    it('one waits per overlay: the first one; the same overlay again in that time gets false', async () => {
        const first = Navigator.showAlertModal({ type: 'error', text: 'first', buttons: [] } as any);
        const second = Navigator.showAlertModal({ type: 'error', text: 'second', buttons: [] } as any);
        const other = Navigator.showOverlay(AppScreens.Overlay.ConnectionIssue, {});
        await expect(second).resolves.toBe(false);
        setUserInApp(true);
        await Promise.all([first, other]);
        expect(showOverlay).toHaveBeenCalledTimes(2);
        expect(showOverlay.mock.calls[0][0].component.passProps.text).toBe('first');
        expect(overlaysShown()).toEqual([AppScreens.Overlay.Alert, AppScreens.Overlay.ConnectionIssue]);
    });

    it('a modal waits, one per modal, and is shown after the unlock', async () => {
        const first = Navigator.showModal(AppScreens.Settings.TermOfUse, { asModal: true });
        const second = Navigator.showModal(AppScreens.Settings.TermOfUse, { asModal: true });
        await flush();
        expect(showModal).not.toHaveBeenCalled();
        await expect(second).resolves.toBe(false);
        setUserInApp(true);
        await expect(first).resolves.toBe(AppScreens.Settings.TermOfUse);
        expect(showModal).toHaveBeenCalledTimes(1);
    });

    it('with the user in the unlocked app an overlay and a modal are asked for in the same turn', () => {
        setUserInApp(true);
        Navigator.showOverlay(AppScreens.Overlay.ConnectionIssue, {});
        Navigator.showModal(AppScreens.Settings.TermOfUse, { asModal: true });
        expect(showOverlay).toHaveBeenCalledTimes(1);
        expect(showModal).toHaveBeenCalledTimes(1);
    });

    it('an overlay that its owner closes while it still waits is not shown after the unlock', async () => {
        const dismiss = jest
            .spyOn(Navigation, 'dismissOverlay')
            .mockImplementation(() => Promise.reject(new Error('Nothing to dismiss')));
        const shown = Navigator.showOverlay(AppScreens.Overlay.ConnectionIssue, {});
        // (it is not on the screen: the answer is false)
        await expect(Navigator.dismissOverlay(AppScreens.Overlay.ConnectionIssue)).resolves.toBe(false);
        setUserInApp(true);
        await expect(shown).resolves.toBe(false);
        expect(showOverlay).not.toHaveBeenCalled();
        // and the overlay can be asked for again
        await Navigator.showOverlay(AppScreens.Overlay.ConnectionIssue, {});
        expect(showOverlay).toHaveBeenCalledTimes(1);
        dismiss.mockRestore();
    });

    it('a close by id of an overlay that is not on the screen answers false (it does not fail)', async () => {
        setUserInApp(true);
        const dismiss = jest
            .spyOn(Navigation, 'dismissOverlay')
            .mockImplementation(() => Promise.reject(new Error('Nothing to dismiss')));
        await expect(Navigator.dismissOverlay(AppScreens.Overlay.CriticalProcessing)).resolves.toBe(false);
        dismiss.mockRestore();
    });

    it('a close by id of an overlay that is on the screen and fails is an error for the caller', async () => {
        setUserInApp(true);
        const has = jest.spyOn(NavigationService, 'hasOverlay').mockReturnValue(true);
        const dismiss = jest
            .spyOn(Navigation, 'dismissOverlay')
            .mockImplementation(() => Promise.reject(new Error('native failure')));
        await expect(Navigator.dismissOverlay(AppScreens.Overlay.CriticalProcessing)).rejects.toThrow(
            'native failure',
        );
        has.mockRestore();
        dismiss.mockRestore();
    });

    it('an overlay on the screen with a second show of it waiting: the close closes it, drops the show', async () => {
        const has = jest.spyOn(NavigationService, 'hasOverlay').mockReturnValue(true);
        const dismiss = jest.spyOn(Navigation, 'dismissOverlay').mockImplementation(async () => 'closed');
        // (asked for again while the app is locked: `now` is not set, so it waits)
        has.mockReturnValue(false);
        const second = Navigator.showOverlay(AppScreens.Overlay.ConnectionIssue, {});
        has.mockReturnValue(true);
        await expect(Navigator.dismissOverlay(AppScreens.Overlay.ConnectionIssue)).resolves.toBe('closed');
        expect(dismiss).toHaveBeenCalledWith(AppScreens.Overlay.ConnectionIssue);
        setUserInApp(true);
        await expect(second).resolves.toBe(false);
        expect(showOverlay).not.toHaveBeenCalled();
        has.mockRestore();
        dismiss.mockRestore();
    });

    it('an overlay that is on the screen under another overlay is not shown a second time', async () => {
        setUserInApp(true);
        const has = jest
            .spyOn(NavigationService, 'hasOverlay')
            .mockImplementation((overlay) => overlay === AppScreens.Overlay.ConnectionIssue);
        // (the newest overlay is another one: the lock overlay at the moment of the unlock)
        const newest = jest.spyOn(NavigationService, 'getCurrentOverlay').mockReturnValue(AppScreens.Overlay.Lock);
        await expect(Navigator.showOverlay(AppScreens.Overlay.ConnectionIssue, {})).resolves.toBe(false);
        expect(showOverlay).not.toHaveBeenCalled();
        has.mockRestore();
        newest.mockRestore();
    });

    it('a soft boot drops the shows that wait: the screens that asked for them are gone', async () => {
        const overlay = Navigator.showOverlay(AppScreens.Overlay.ConnectionIssue, {});
        const modal = Navigator.showModal(AppScreens.Settings.TermOfUse, { asModal: true });
        dropWaitingShows();
        setUserInApp(true);
        await expect(overlay).resolves.toBe(false);
        await expect(modal).resolves.toBe(false);
        expect(showOverlay).not.toHaveBeenCalled();
        expect(showModal).not.toHaveBeenCalled();
    });

    it('the app locks again before the wait ends: still nothing is shown', async () => {
        const shown = Navigator.showOverlay(AppScreens.Overlay.ConnectionIssue, {});
        setUserInApp(true);
        setUserInApp(false);
        await flush();
        expect(showOverlay).not.toHaveBeenCalled();
        setUserInApp(true);
        await shown;
        expect(showOverlay).toHaveBeenCalledTimes(1);
    });
});
