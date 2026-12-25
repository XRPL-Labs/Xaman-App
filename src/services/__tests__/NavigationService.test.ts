import { NativeModules } from 'react-native';
import { Navigation } from 'react-native-navigation';

import AppScreens from '@common/constants/screens';

import NavigationService, { RootType, ComponentTypes } from '../NavigationService';

jest.useFakeTimers();

describe('overlay dismissal completion', () => {
    const add = AppScreens.Overlay.AddToken;
    const other = AppScreens.Overlay.HomeActions;
    const top = AppScreens.Overlay.SwitchAccount;
    const show = (name: typeof add | typeof other | typeof top, id: string = name) => {
        NavigationService.navigatorCommandListener('showOverlay', { layout: { id, data: { name } } });
        NavigationService.setCurrentOverlay(name);
    };
    const dismiss = (id: string, commandId = 'dismiss-1') => {
        NavigationService.navigatorCommandListener('dismissOverlay', { componentId: id, commandId });
    };
    const complete = (commandId = 'dismiss-1') => {
        NavigationService.navigatorCommandCompleted({ commandId, commandName: 'dismissOverlay', completionTime: 1 });
    };
    beforeEach(() => NavigationService.reinstate());
    afterEach(() => NavigationService.reinstate());

    it('removes a foreground appearance queued during native close without hiding the lower overlay', () => {
        show(add); show(other); show(top);
        dismiss(top);
        NavigationService.setCurrentOverlay(top);
        complete();
        expect(NavigationService.getCurrentOverlay()).toBe(other);
        dismiss(other, 'dismiss-2'); complete('dismiss-2');
        expect(NavigationService.getCurrentOverlay()).toBe(add);
    });

    it('removes the exact lower overlay while preserving the current one', () => {
        show(add); show(other); show(top);
        dismiss(other); complete();
        expect(NavigationService.getCurrentOverlay()).toBe(top);
        dismiss(top, 'dismiss-2'); complete('dismiss-2');
        expect(NavigationService.getCurrentOverlay()).toBe(add);
    });

    it.each([other, 'custom-home-actions-id'])('keeps a newer show after an older dismissal (%s)', (id) => {
        show(add); show(other);
        dismiss(other);
        show(other, id);
        complete();
        expect(NavigationService.getCurrentOverlay()).toBe(other);
    });

    it('reconciles dismissAll without removing overlays shown after that command', () => {
        show(add); show(other);
        NavigationService.navigatorCommandListener('dismissAllOverlays', { commandId: 'all' });
        show(top);
        complete('all');
        expect(NavigationService.getCurrentOverlay()).toBe(top);
        dismiss(top); complete();
        expect(NavigationService.getCurrentOverlay()).toBeUndefined();
    });

    it('does not infer completion from an unrelated command', () => {
        show(add); show(other); dismiss(other);
        NavigationService.setCurrentOverlay(other);
        complete('unrelated');
        expect(NavigationService.getCurrentOverlay()).toBe(other);
        complete();
        expect(NavigationService.getCurrentOverlay()).toBe(add);
    });

    it('discards pending dismissal bookkeeping on service reset', () => {
        show(other); dismiss(other);
        NavigationService.reinstate();
        show(other);
        complete();
        expect(NavigationService.getCurrentOverlay()).toBe(other);
    });
});

describe('NavigationService', () => {
    const navigationService = NavigationService;

    afterEach(() => {
        // clear service history
        // @ts-ignore
        jest.replaceProperty(navigationService, 'currentRoot', '');
        // @ts-ignore
        jest.replaceProperty(navigationService, 'currentScreen', '');
        // @ts-ignore
        jest.replaceProperty(navigationService, 'modals', []); // @ts-ignore

        jest.replaceProperty(navigationService, 'overlays', []);
        navigationService.setAppLocked(false);
    });

    it('should return correct component type', () => {
        expect(navigationService.getComponentType('')).toBe(ComponentTypes.Unknown);
        expect(navigationService.getComponentType(AppScreens.TabBar.Home)).toBe(ComponentTypes.TabBar);
        expect(navigationService.getComponentType(AppScreens.Settings.General)).toBe(ComponentTypes.Screen);
        expect(navigationService.getComponentType(AppScreens.Modal.Scan)).toBe(ComponentTypes.Modal);
        expect(navigationService.getComponentType(AppScreens.Overlay.SwitchAccount)).toBe(ComponentTypes.Overlay);
    });

    it('should return correct values for checking root components', () => {
        expect(navigationService.isRootComponent(AppScreens.Onboarding)).toBe(true);
        expect(navigationService.isRootComponent(AppScreens.TabBar.Home)).toBe(true);
        expect(navigationService.isRootComponent(AppScreens.TabBar.Events)).toBe(true);
        expect(navigationService.isRootComponent(AppScreens.TabBar.XApps)).toBe(true);
        expect(navigationService.isRootComponent(AppScreens.TabBar.Settings)).toBe(true);
        expect(navigationService.isRootComponent(AppScreens.Settings.General)).toBe(false);
    });

    it('should return current screen', () => {
        navigationService.setCurrentScreen(AppScreens.TabBar.Home);
        expect(navigationService.getCurrentScreen()).toBe(AppScreens.TabBar.Home);
    });

    it('should set/get current overlay', () => {
        navigationService.setCurrentOverlay(AppScreens.Overlay.Alert);
        // @ts-ignore
        expect(navigationService.overlays).toEqual([AppScreens.Overlay.Alert]);
        expect(navigationService.getCurrentOverlay()).toBe(AppScreens.Overlay.Alert);
    });

    it('should set/get current modal', () => {
        navigationService.setCurrentModal(AppScreens.Modal.Scan);
        // @ts-ignore
        expect(navigationService.modals).toEqual([AppScreens.Modal.Scan]);
        expect(navigationService.getCurrentModal()).toBe(AppScreens.Modal.Scan);
    });

    it('should set/get current root', () => {
        navigationService.onRootChange(RootType.DefaultRoot);
        expect(navigationService.getCurrentRoot()).toBe(RootType.DefaultRoot);
    });

    it('should handle long pressing on tabbar buttons', () => {
        const showOverlaySpy = jest.spyOn(Navigation, 'showOverlay');
        const showModalSpy = jest.spyOn(Navigation, 'showModal');

        navigationService.bottomTabLongPressedListener({ selectedTabIndex: 0 });

        expect(showOverlaySpy).toBeCalledWith({
            component: {
                name: AppScreens.Overlay.SwitchAccount,
                id: AppScreens.Overlay.SwitchAccount,
                passProps: { componentType: ComponentTypes.Overlay },
                options: {
                    layout: {
                        backgroundColor: 'transparent',
                        componentBackgroundColor: 'transparent',
                    },
                    overlay: {
                        handleKeyboardEvents: true,
                        // Android: a modal sheet keeps the screen reader and the key focus (issue 729)
                        isolateAccessibilityFocus: true,
                    },
                },
            },
        });

        navigationService.bottomTabLongPressedListener({ selectedTabIndex: 2 });

        expect(showModalSpy).toBeCalledWith({
            stack: {
                id: AppScreens.Modal.Scan,
                children: [
                    {
                        component: {
                            name: AppScreens.Modal.Scan,
                            id: AppScreens.Modal.Scan,
                            options: {},
                            passProps: { componentType: ComponentTypes.Modal },
                        },
                    },
                ],
            },
        });
    });

    describe('long press on a tab', () => {
        const haptic = NativeModules.HapticFeedbackModule;
        let showOverlaySpy: jest.SpyInstance;
        let showModalSpy: jest.SpyInstance;

        beforeEach(() => {
            showOverlaySpy = jest.spyOn(Navigation, 'showOverlay').mockClear();
            showModalSpy = jest.spyOn(Navigation, 'showModal').mockClear();
            haptic.trigger = jest.fn();
        });

        it('opens the account switcher from the Home tab, with one haptic', () => {
            navigationService.bottomTabLongPressedListener({ selectedTabIndex: 0 });

            expect(showOverlaySpy).toHaveBeenCalledTimes(1);
            expect(showOverlaySpy.mock.calls[0][0].component.name).toBe(AppScreens.Overlay.SwitchAccount);
            expect(showModalSpy).not.toHaveBeenCalled();
            expect(haptic.trigger).toHaveBeenCalledTimes(1);
            expect(haptic.trigger).toHaveBeenCalledWith('impactLight');
        });

        it('opens the scanner from the centre tab, not the actions sheet, with one haptic', () => {
            navigationService.bottomTabLongPressedListener({ selectedTabIndex: 2 });

            expect(showModalSpy).toHaveBeenCalledTimes(1);
            expect(showModalSpy.mock.calls[0][0].stack.id).toBe(AppScreens.Modal.Scan);
            expect(showOverlaySpy).not.toHaveBeenCalled();
            expect(haptic.trigger).toHaveBeenCalledTimes(1);
        });

        it('does not open the account switcher a second time', () => {
            navigationService.setCurrentOverlay(AppScreens.Overlay.SwitchAccount);

            navigationService.bottomTabLongPressedListener({ selectedTabIndex: 0 });

            expect(showOverlaySpy).not.toHaveBeenCalled();
            expect(haptic.trigger).not.toHaveBeenCalled();
        });

        it('does not open the scanner a second time', () => {
            navigationService.setCurrentModal(AppScreens.Modal.Scan);

            navigationService.bottomTabLongPressedListener({ selectedTabIndex: 2 });

            expect(showModalSpy).not.toHaveBeenCalled();
            expect(haptic.trigger).not.toHaveBeenCalled();
        });

        it.each([
            [0, [AppScreens.Overlay.Lock]],
            [2, [AppScreens.Overlay.Lock]],
            [0, [AppScreens.Overlay.Lock, AppScreens.Overlay.Alert]],
            [2, [AppScreens.Overlay.Lock, AppScreens.Overlay.Alert]],
        ])('opens nothing while the app is locked (tab %s, overlays %j)', (selectedTabIndex, overlays) => {
            overlays.forEach((overlay) => navigationService.setCurrentOverlay(overlay));

            navigationService.bottomTabLongPressedListener({ selectedTabIndex });

            expect(showOverlaySpy).not.toHaveBeenCalled();
            expect(showModalSpy).not.toHaveBeenCalled();
            expect(haptic.trigger).not.toHaveBeenCalled();
        });

        // The app is locked before its lock overlay is on the screen: the status counts, not only the overlay.
        it.each([0, 2])('opens nothing while the app is locked and the lock overlay is not shown yet (tab %s)', (
            selectedTabIndex,
        ) => {
            navigationService.setAppLocked(true);

            navigationService.bottomTabLongPressedListener({ selectedTabIndex });

            expect(showOverlaySpy).not.toHaveBeenCalled();
            expect(showModalSpy).not.toHaveBeenCalled();
            expect(haptic.trigger).not.toHaveBeenCalled();

            navigationService.setAppLocked(false);
            navigationService.bottomTabLongPressedListener({ selectedTabIndex });

            expect(showOverlaySpy.mock.calls.length + showModalSpy.mock.calls.length).toBe(1);
        });

        it.each([1, 3, 4, 5, -1])('does nothing on a tab without a long press (%s)', (selectedTabIndex) => {
            navigationService.bottomTabLongPressedListener({ selectedTabIndex });

            expect(showOverlaySpy).not.toHaveBeenCalled();
            expect(showModalSpy).not.toHaveBeenCalled();
            expect(haptic.trigger).not.toHaveBeenCalled();
        });
    });

    it('should show home actions overlay when scan button pressed in tabbar', () => {
        const showOverlaySpy = jest.spyOn(Navigation, 'showOverlay');

        navigationService.bottomTabPressedListener({ tabIndex: 2 });

        expect(showOverlaySpy).toBeCalledWith({
            component: {
                name: AppScreens.Overlay.HomeActions,
                id: AppScreens.Overlay.HomeActions,
                passProps: { componentType: ComponentTypes.Overlay },
                options: {
                    layout: {
                        backgroundColor: 'transparent',
                        componentBackgroundColor: 'transparent',
                    },
                    overlay: {
                        handleKeyboardEvents: true,
                        // Android: a modal sheet keeps the screen reader and the key focus (issue 729)
                        isolateAccessibilityFocus: true,
                    },
                },
            },
        });
    });

    it.each([[[AppScreens.Overlay.Lock]], [[AppScreens.Overlay.Lock, AppScreens.Overlay.Alert]]])(
        'does not open the home actions overlay while the app is locked (overlays %j)',
        (overlays) => {
            const showOverlaySpy = jest.spyOn(Navigation, 'showOverlay').mockClear();
            overlays.forEach((overlay) => navigationService.setCurrentOverlay(overlay));

            navigationService.bottomTabPressedListener({ tabIndex: 2 });

            expect(showOverlaySpy).not.toHaveBeenCalled();
        },
    );

    it('does not open the home actions overlay while the app is locked and the lock overlay is not shown yet', () => {
        const showOverlaySpy = jest.spyOn(Navigation, 'showOverlay').mockClear();
        navigationService.setAppLocked(true);

        navigationService.bottomTabPressedListener({ tabIndex: 2 });

        expect(showOverlaySpy).not.toHaveBeenCalled();

        navigationService.setAppLocked(false);
        navigationService.bottomTabPressedListener({ tabIndex: 2 });

        expect(showOverlaySpy).toHaveBeenCalledTimes(1);
    });

    it('should set current overlay when shown', () => {
        navigationService.componentDidAppear({
            componentId: AppScreens.Overlay.SwitchAccount,
            componentName: AppScreens.Overlay.SwitchAccount,
            passProps: { componentType: ComponentTypes.Overlay },
            componentType: 'Component',
        });

        expect(navigationService.getCurrentOverlay()).toBe(AppScreens.Overlay.SwitchAccount);

        navigationService.componentDidAppear({
            componentId: AppScreens.Overlay.Lock,
            componentName: AppScreens.Overlay.Lock,
            passProps: { componentType: ComponentTypes.Overlay },
            componentType: 'Component',
        });

        expect(navigationService.getCurrentOverlay()).toBe(AppScreens.Overlay.Lock);
        // @ts-ignore
        expect(navigationService.overlays).toEqual([AppScreens.Overlay.SwitchAccount, AppScreens.Overlay.Lock]);
    });

    it('should set current root when set', () => {
        navigationService.navigatorCommandListener('setRoot', { layout: { root: { id: RootType.DefaultRoot } } });
        expect(navigationService.getCurrentRoot()).toBe(RootType.DefaultRoot);
    });

    it('should set current modal when shown', () => {
        // @ts-ignore
        expect(navigationService.modals).toEqual([]);

        navigationService.componentDidAppear({
            componentId: AppScreens.Modal.XAppBrowser,
            componentName: AppScreens.Modal.XAppBrowser,
            passProps: { componentType: ComponentTypes.Modal },
            componentType: 'Component',
        });

        // @ts-ignore
        expect(navigationService.modals).toEqual([AppScreens.Modal.XAppBrowser]);
        expect(navigationService.getCurrentModal()).toBe(AppScreens.Modal.XAppBrowser);

        navigationService.componentDidAppear({
            componentId: AppScreens.Modal.DestinationPicker,
            componentName: AppScreens.Modal.DestinationPicker,
            passProps: { componentType: ComponentTypes.Modal },
            componentType: 'Component',
        });

        // @ts-ignore
        expect(navigationService.modals).toEqual([AppScreens.Modal.XAppBrowser, AppScreens.Modal.DestinationPicker]);
        expect(navigationService.getCurrentModal()).toBe(AppScreens.Modal.DestinationPicker);
    });

    it('should remove modal from history list when dismissed', () => {
        navigationService.setCurrentModal(AppScreens.Modal.XAppBrowser);
        navigationService.setCurrentModal(AppScreens.Modal.DestinationPicker);

        expect(navigationService.getCurrentModal()).toBe(AppScreens.Modal.DestinationPicker);

        navigationService.modalDismissedListener({
            componentId: AppScreens.Modal.DestinationPicker,
            componentName: '',
            modalsDismissed: 1,
        });

        expect(navigationService.getCurrentModal()).toBe(AppScreens.Modal.XAppBrowser);
    });

    it('should remove overlay from history list when dismissed', () => {
        navigationService.setCurrentOverlay(AppScreens.Overlay.Lock);
        navigationService.setCurrentOverlay(AppScreens.Overlay.ParticipantMenu);

        expect(navigationService.getCurrentOverlay()).toBe(AppScreens.Overlay.ParticipantMenu);

        navigationService.navigatorCommandListener('dismissOverlay', {
            componentId: AppScreens.Overlay.ParticipantMenu,
        });

        expect(navigationService.getCurrentOverlay()).toBe(AppScreens.Overlay.Lock);
    });

    it('should set current screen base on componentType in passProps', () => {
        navigationService.componentDidAppear({
            componentId: AppScreens.Settings.General,
            componentName: AppScreens.Settings.General,
            passProps: { componentType: ComponentTypes.Screen },
            componentType: 'Component',
        });

        expect(navigationService.getCurrentScreen()).toBe(AppScreens.Settings.General);

        navigationService.componentDidAppear({
            componentId: AppScreens.Transaction.Details,
            componentName: AppScreens.Transaction.Details,
            passProps: { componentType: ComponentTypes.Modal },
            componentType: 'Component',
        });

        expect(navigationService.getCurrentModal()).toBe(AppScreens.Transaction.Details);

        navigationService.componentDidAppear({
            componentId: AppScreens.TabBar.Home,
            componentName: AppScreens.TabBar.Home,
            passProps: {},
            componentType: 'Component',
        });

        expect(navigationService.getCurrentScreen()).toBe(AppScreens.TabBar.Home);
    });

    it('has main screens only when the main root is asked for AND one of its screens is on the screen', () => {
        navigationService.onRootChange(RootType.OnboardingRoot);
        expect(navigationService.hasMainScreens()).toBe(false);

        // the main root is asked for: its screens are not there yet
        navigationService.onRootChange(RootType.DefaultRoot);
        expect(navigationService.hasMainScreens()).toBe(false);

        // an overlay that appears (the lock screen) is not a screen of the root
        navigationService.componentDidAppear({
            componentId: AppScreens.Overlay.Lock,
            componentName: AppScreens.Overlay.Lock,
            componentType: 'Component',
            passProps: {},
        });
        expect(navigationService.hasMainScreens()).toBe(false);

        navigationService.componentDidAppear({
            componentId: AppScreens.TabBar.Home,
            componentName: AppScreens.TabBar.Home,
            componentType: 'Component',
            passProps: {},
        });
        expect(navigationService.hasMainScreens()).toBe(true);

        // a new root: again not shown until one of its screens appears
        navigationService.onRootChange(RootType.OnboardingRoot);
        expect(navigationService.hasMainScreens()).toBe(false);
        navigationService.onRootChange(RootType.DefaultRoot);
        expect(navigationService.hasMainScreens()).toBe(false);
        // @ts-ignore
        navigationService.overlays = [];
    });

    it('should handle hardware back press on android', () => {
        navigationService.setCurrentOverlay(AppScreens.Overlay.Lock);

        // should not close the overlay if it's lock overlay
        const dismissOverlaySpy = jest.spyOn(Navigation, 'dismissOverlay');
        expect(navigationService.handleAndroidBackButton()).toBe(true);
        expect(dismissOverlaySpy).toBeCalledTimes(0);

        // also not when another overlay came over the lock screen: it stays, the lock screen stays
        navigationService.setCurrentOverlay(AppScreens.Overlay.Alert);
        expect(navigationService.handleAndroidBackButton()).toBe(true);
        expect(dismissOverlaySpy).toBeCalledTimes(0);

        // and not while the app is locked and the lock overlay is still on its way
        // @ts-ignore
        navigationService.overlays = [];
        navigationService.setCurrentOverlay(AppScreens.Overlay.SwitchAccount);
        navigationService.setAppLocked(true);
        expect(navigationService.handleAndroidBackButton()).toBe(true);
        expect(dismissOverlaySpy).toBeCalledTimes(0);
        navigationService.setAppLocked(false);

        // should close the overlay
        // @ts-ignore
        navigationService.overlays = [];
        navigationService.setCurrentOverlay(AppScreens.Overlay.SwitchAccount);
        expect(navigationService.handleAndroidBackButton()).toBe(true);
        expect(dismissOverlaySpy).toBeCalledTimes(1);

        // should let os handle the close modal if any modal present
        // @ts-ignore
        navigationService.overlays = [];
        navigationService.setCurrentModal(AppScreens.Modal.Help);
        expect(navigationService.handleAndroidBackButton()).toBe(false);

        // should let os handle the pop screen if not modal present and not in root screen
        // @ts-ignore
        navigationService.modals = [];
        navigationService.setCurrentScreen(AppScreens.Account.Add);
        expect(navigationService.handleAndroidBackButton()).toBe(false);

        // should exit the app if no modal or overlay and in root
        const { AppUtilsModule } = NativeModules;
        const exitSpy = jest.spyOn(AppUtilsModule, 'exitApp');

        // @ts-ignore
        navigationService.overlays = [];
        // @ts-ignore
        navigationService.modals = [];
        navigationService.setCurrentScreen(AppScreens.TabBar.Home);
        expect(navigationService.handleAndroidBackButton()).toBe(true);
        // @ts-ignore
        expect(navigationService.backHandlerClickCount).toBe(1);
        expect(navigationService.handleAndroidBackButton()).toBe(false);
        expect(exitSpy).toBeCalled();
    });
});
