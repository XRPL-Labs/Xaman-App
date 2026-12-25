import { Navigation } from 'react-native-navigation';

import NavigationService, { ComponentTypes } from '@services/NavigationService';
import AppScreens from '@common/constants/screens';

import { Navigator } from '../navigator';

describe('Navigator helper', () => {
    const navigationService = NavigationService;

    beforeAll(() => {
        navigationService.setCurrentScreen(AppScreens.TabBar.Home);
        jest.spyOn(Navigation, 'events').mockReturnValue({
            registerComponentListener: jest.fn(() => ({ remove: jest.fn() })),
            registerComponentDidAppearListener: jest.fn(() => ({ remove: jest.fn() })),
            registerCommandListener: jest.fn(() => ({ remove: jest.fn() })),
            registerCommandCompletedListener: jest.fn(() => ({ remove: jest.fn() })),
        } as any);
    });

    it('should include component type in passProps when presenting component', () => {
        const screen = AppScreens.Settings.General;
        const modal = AppScreens.Modal.XAppBrowser;
        const overlay = AppScreens.Overlay.Alert;

        const showScreenSpy = jest.spyOn(Navigation, 'push');
        const showModalSpy = jest.spyOn(Navigation, 'showModal');
        const showOverlaySpy = jest.spyOn(Navigation, 'showOverlay');

        Navigator.push(screen, {});
        Navigator.showModal(modal, {});
        Navigator.showOverlay(overlay, {});

        expect(showScreenSpy).toBeCalledWith(AppScreens.TabBar.Home, {
            component: {
                name: screen,
                id: screen,
                passProps: { componentType: ComponentTypes.Screen },
                options: {},
            },
        });

        expect(showModalSpy).toBeCalledWith({
            stack: {
                children: [
                    {
                        component: {
                            name: modal,
                            id: modal,
                            options: {},
                            passProps: { componentType: ComponentTypes.Modal },
                        },
                    },
                ],
                id: modal,
            },
        });

        expect(showOverlaySpy).toBeCalledWith({
            component: {
                name: overlay,
                id: overlay,
                passProps: { componentType: ComponentTypes.Overlay },
                options: {
                    animations: {
                        setRoot: {
                            waitForRender: true,
                        },
                    },
                    overlay: {
                        handleKeyboardEvents: true,
                        // Android: the alert is modal, it keeps the screen reader and the key focus (issue 729)
                        isolateAccessibilityFocus: true,
                    },
                    layout: {
                        backgroundColor: 'transparent',
                        componentBackgroundColor: 'transparent',
                    },
                    statusBar: {
                        visible: true,
                        style: 'light',
                        backgroundColor: 'transparent',
                        drawBehind: true,
                    },
                },
            },
        });
    });

    // The helper for the other overlays never closes the lock overlay. A call with no id is for the
    // caller's own overlay; the lock overlay can come after it.
    describe('dismissOverlay and the lock overlay', () => {
        let dismiss: jest.SpyInstance;
        const overlays = (list: string[]) => {
            // @ts-ignore
            navigationService.overlays = [...list];
        };
        beforeEach(() => {
            dismiss = jest.spyOn(Navigation, 'dismissOverlay').mockResolvedValue('' as any);
            dismiss.mockClear();
        });
        afterEach(() => {
            overlays([]);
            dismiss.mockRestore();
        });

        it('no id, no lock overlay: the newest overlay goes, as before', async () => {
            overlays([AppScreens.Overlay.SwitchAccount, AppScreens.Overlay.Alert]);
            await Navigator.dismissOverlay();
            expect(dismiss).toHaveBeenCalledTimes(1);
            expect(dismiss).toHaveBeenCalledWith(AppScreens.Overlay.Alert);
        });

        it('no id, the lock overlay came after the overlay of the caller: that one goes, the lock stays', async () => {
            overlays([AppScreens.Overlay.CriticalProcessing, AppScreens.Overlay.Lock]);
            await Navigator.dismissOverlay();
            expect(dismiss).toHaveBeenCalledTimes(1);
            expect(dismiss).toHaveBeenCalledWith(AppScreens.Overlay.CriticalProcessing);
        });

        it('no id, an overlay came after the lock overlay: that overlay goes, the lock stays', async () => {
            overlays([AppScreens.Overlay.Lock, AppScreens.Overlay.Alert]);
            await Navigator.dismissOverlay();
            expect(dismiss).toHaveBeenCalledTimes(1);
            expect(dismiss).toHaveBeenCalledWith(AppScreens.Overlay.Alert);
        });

        it('no id, only the lock overlay is there: nothing goes', async () => {
            overlays([AppScreens.Overlay.Lock]);
            await expect(Navigator.dismissOverlay()).resolves.toBe(false);
            expect(dismiss).not.toHaveBeenCalled();
        });

        it('the id of the lock overlay: refused', async () => {
            overlays([AppScreens.Overlay.Lock]);
            await expect(Navigator.dismissOverlay(AppScreens.Overlay.Lock)).resolves.toBe(false);
            expect(dismiss).not.toHaveBeenCalled();
        });

        it('an own id under the lock overlay: that overlay goes', async () => {
            overlays([AppScreens.Overlay.TokenSettings, AppScreens.Overlay.Lock]);
            await Navigator.dismissOverlay(AppScreens.Overlay.TokenSettings);
            expect(dismiss).toHaveBeenCalledTimes(1);
            expect(dismiss).toHaveBeenCalledWith(AppScreens.Overlay.TokenSettings);
        });

        it('the lock code closes the lock overlay', async () => {
            overlays([AppScreens.Overlay.CriticalProcessing, AppScreens.Overlay.Lock, AppScreens.Overlay.Alert]);
            await Navigator.dismissLockOverlay();
            expect(dismiss).toHaveBeenCalledTimes(1);
            expect(dismiss).toHaveBeenCalledWith(AppScreens.Overlay.Lock);
        });
    });
});
