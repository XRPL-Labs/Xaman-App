import { get, merge } from 'lodash';
import { Platform, InteractionManager, NativeModules, PixelRatio } from 'react-native';

import LoggerService, { LogEvents } from '@services/LoggerService';
import { Navigation, Options, LayoutTabsChildren, EventSubscription } from 'react-native-navigation';

import { GetBottomTabIconDp, GetBottomTabScale, HasBottomNotch } from '@common/helpers/device';
import { GetPadLayout } from '@common/helpers/padLayout';
import { getAndroidFoldLayout } from '@common/helpers/androidWindow';
import { iosGlassTabBar } from '@common/helpers/glassTabBar';
import { runSetRootOnce, setRootLatch } from '@common/helpers/setRootLatch';

import { AppScreens } from '@common/constants';

import Localize from '@locale';

import { cancelWaitingShow, isUserInApp, showWhenUserInApp } from './lockGate';
import { overlayFocusOptions } from './overlayFocus';
import NavigationService, { ComponentTypes, RootType } from '@services/NavigationService';
import StyleService from '@services/StyleService';

import { Props as AlertOverlayProps } from '@screens/Overlay/Alert/types';

import AppFonts from '@theme/fonts';
import { HexToRgbA } from '@common/utils/color';

/* Types ==================================================================== */
export type AppScreenKeys<T = typeof AppScreens, L0 = T[keyof T]> =
    L0 extends Record<string, any> ? AppScreenKeys<L0> : L0;

type EnforcedProps<P extends { [K in keyof P]: any }> = P;

const allScreens = new Set();
const modalReservations = new Map<AppScreenKeys, { token: symbol; released: Promise<void> }>();
const pendingReviewShows = new Map<AppScreenKeys, symbol>();
const pendingOverlayEntries = new Set<Promise<void>>();

export interface ModalReservation {
    token: symbol;
    release: () => void;
}

const beginReviewShow = (modal: AppScreenKeys) => {
    const token = Symbol(modal);
    pendingReviewShows.set(modal, token);
    const listeners: EventSubscription[] = [];
    const terminalCommands = new Set<string>();
    const finish = () => {
        listeners.forEach((listener) => listener.remove());
        listeners.length = 0;
        if (pendingReviewShows.get(modal) === token) pendingReviewShows.delete(modal);
    };
    try {
        if (Platform.OS === 'android') {
            listeners.push(Navigation.events().registerCommandListener((name, params) => {
                if (name === 'setRoot' || name === 'dismissAllModals' ||
                    (name === 'dismissModal' && params.componentId === modal)) {
                    terminalCommands.add(params.commandId);
                }
            }));
            listeners.push(Navigation.events().registerCommandCompletedListener((event) => {
                // Android can destroy a pending view before its render callback runs.
                // Its show promise need not settle; only the completed owned close is terminal.
                // An old finally must not clear a newer presentation.
                if (terminalCommands.has(event.commandId)) finish();
            }));
        }
        return finish;
    } catch (error) {
        finish();
        throw error;
    }
};

// A native overlay promise can resolve before iOS delivers DidAppear. Keep the
// entry visible to handoff callers until both boundaries have completed.
const trackOverlayEntry = <T>(overlay: AppScreenKeys, show: () => Promise<T>): Promise<T> => {
    let settle: () => void = () => undefined;
    const pending = new Promise<void>((resolve) => { settle = resolve; });
    pendingOverlayEntries.add(pending);
    let appeared = false;
    let resolved = false;
    let finished = false;
    const terminalCommands = new Set<string>();
    const listeners: EventSubscription[] = [];
    const finish = () => {
        if (finished) return;
        finished = true;
        listeners.forEach((listener) => listener.remove());
        pendingOverlayEntries.delete(pending);
        settle();
    };
    const finishIfReady = () => {
        if (resolved && appeared) finish();
    };
    try {
        listeners.push(Navigation.events().registerComponentDidAppearListener((event) => {
            if (event.componentId !== overlay) return;
            appeared = true;
            // Let all listeners, including NavigationService, finish tracking this event.
            Promise.resolve().then(finishIfReady);
        }));
        listeners.push(Navigation.events().registerCommandListener((name, params) => {
            if ((name === 'dismissOverlay' && params.componentId === overlay) ||
                name === 'dismissAllOverlays') {
                terminalCommands.add(params.commandId);
            }
        }));
        listeners.push(Navigation.events().registerCommandCompletedListener((event) => {
            if (terminalCommands.has(event.commandId)) finish();
        }));
        return Promise.resolve(show()).then((result) => {
            if (result === false) finish();
            else {
                resolved = true;
                finishIfReady();
            }
            return result;
        }, (error) => {
            finish();
            throw error;
        });
    } catch (error) {
        finish();
        throw error;
    }
};

let iteration = 1;

/* Constants ==================================================================== */
const getDefaultOptions = (): Options => {
    return {
        layout: {
            backgroundColor: StyleService.value('$background'),
            componentBackgroundColor: StyleService.value('$background'),
            // Only resizable iPad windows turn with the device. Android folds
            // request portrait too; on the inner display of a fold LaunchActivity
            // relaxes it (no letterbox, #652); the OS controls a split window.
            orientation: GetPadLayout() ? ['all'] : ['portrait'],
            adjustResize: false,
        },
        topBar: {
            visible: false,
        },
        navigationBar: {
            backgroundColor: StyleService.value('$background'),
        },
        statusBar: {
            // @ts-ignore
            style: StyleService.value(StyleService.select({ light: 'dark', dark: 'light' })),
            drawBehind: true,
            backgroundColor: Platform.select({ android: 'transparent', default: undefined }),
        },
        bottomTabs: {
            backgroundColor: StyleService.value('$background'),
            ...(iosGlassTabBar ? { barStyle: StyleService.isDarkMode() ? 'black' as const : 'default' as const } : {}),
            translucent: false,
            animate: false,
            drawBehind: iosGlassTabBar,
            tabsAttachMode: 'onSwitchToTab',
            titleDisplayMode: 'alwaysShow',
            elevation: 10,
            hideShadow: Platform.OS === 'android',
            // @ts-ignore
            shadow: Platform.select({
                android: undefined,
                ios: {
                    // @ts-ignore
                    opacity: StyleService.value(StyleService.select({ light: 0.07, dark: 0.13 })),
                    // @ts-ignore
                    color: StyleService.value(StyleService.select({ light: 'black', dark: 'white' })),
                    // @ts-ignore
                    radius: StyleService.value(StyleService.select({ light: 8, dark: 12 })),
                },
            }),
        },
        animations: {
            pop: {
                enabled: Platform.OS === 'ios',
            },
            setRoot: {
                waitForRender: true, // Wait for the component to render before ANY transitions
            },
        },
        popGesture: true,
        blurOnUnmount: true,
    };
};

const tabIcon = (
    icon: { uri: string },
    iconSelected: { uri: string },
    factor: number,
): {
    icon: { uri: string };
    iconSelected: { uri: string };
    scale: number;
    iconWidth: number;
    iconHeight: number;
} => {
    const dp = GetBottomTabIconDp(factor);
    return {
        icon,
        iconSelected,
        scale: GetBottomTabScale(factor),
        iconWidth: dp,
        iconHeight: dp,
    };
};

const getTabBarIcons = (): {
    [k in string]: {
        icon: { uri: string };
        iconSelected: { uri: string };
        scale: number;
        iconWidth: number;
        iconHeight: number;
    };
} => {
    return {
        [AppScreens.TabBar.Home]: tabIcon(
            StyleService.getImage('IconTabBarHome'),
            StyleService.getImage('IconTabBarHomeSelected'),
            0.9,
        ),
        [AppScreens.TabBar.Events]: tabIcon(
            StyleService.getImage('IconTabBarEvents'),
            StyleService.getImage('IconTabBarEventsSelected'),
            0.9,
        ),
        [AppScreens.TabBar.Actions]: tabIcon(
            StyleService.getImage('IconTabBarActions'),
            StyleService.getImage('IconTabBarActions'),
            0.65,
        ),
        [AppScreens.TabBar.XApps]: tabIcon(
            StyleService.getImage('IconTabBarXapp'),
            StyleService.getImage('IconTabBarXappSelected'),
            0.9,
        ),
        [AppScreens.TabBar.Settings]: tabIcon(
            StyleService.getImage('IconTabBarSettings'),
            StyleService.getImage('IconTabBarSettingsSelected'),
            0.9,
        ),
    };
};

const getBottomTabStyles = () => {
    return StyleService.applyTheme({
        textColor: iosGlassTabBar ? HexToRgbA(StyleService.value('$textPrimary'), 0.6) : '$grey',
        selectedTextColor: '$textPrimary',
        fontFamily: AppFonts.base.familyExtraBold,
        ...(iosGlassTabBar ? { fontSize: 10 } : {}),
        iconInsets: {
            top: HasBottomNotch() ? 4 : 2,
        },
    });
};

const getBottomTabIconOptions = (
    icons: ReturnType<typeof getTabBarIcons>,
    tabKey: string,
): Options['bottomTab'] => {
    const { icon, iconSelected, scale } = icons[tabKey];
    const glassSideIcon = iosGlassTabBar && tabKey !== AppScreens.TabBar.Actions;
    // UIImage.scale is inverse. Keep the existing reduction, with a 21pt canvas
    // floor so compact @2x devices retain a >=1.5pt stroke and legible glyphs.
    const imageScale = glassSideIcon ? Math.min(scale / 0.72, (64 * (PixelRatio.get() || 2)) / 21) : scale;
    const foreground = glassSideIcon ? HexToRgbA(StyleService.value('$textPrimary'), 0.6) : undefined;
    const selectedForeground = glassSideIcon ? StyleService.value('$textPrimary') : undefined;
    return {
        icon: { scale: imageScale, ...icon },
        selectedIcon: { scale: imageScale, ...iconSelected },
        ...(glassSideIcon ? { iconColor: foreground, selectedIconColor: selectedForeground } : {}),
    };
};

const androidIconSize = (icons: ReturnType<typeof getTabBarIcons>, tabKey: string) => {
    if (Platform.OS !== 'android') {
        return {};
    }
    return { iconWidth: icons[tabKey].iconWidth, iconHeight: icons[tabKey].iconHeight };
};

/**
 * The tabs with a long press, and the name of what it does (NavigationService.bottomTabLongPressedListener
 * does it). The name is for screen readers. On Android only a tab with a name gets the long press: on the
 * other tabs a long press stays a tap.
 */
const getBottomTabLongPressHint = (tab: string): string | undefined => {
    switch (tab) {
        case 'Home':
            return Localize.t('account.switchAccount');
        case 'Actions':
            return Localize.t('global.scanAQRCode');
        default:
            return undefined;
    }
};

/**
 * The name of a tab for screen readers, for a tab that has no text of its own: the centre button is
 * the logo of the app. The name of the app is not translated.
 */
const getBottomTabAccessibilityLabel = (tab: string): string | undefined => {
    return tab === 'Actions' ? 'Xaman' : undefined;
};

const bottomTabsChildren: LayoutTabsChildren[] = [];

/* Lib ==================================================================== */

const Navigator = {
    /**
     * Initializes and sets the default configuration for the navigation tabs.
     * This method starts the app in bottom tabs mode
     *
     * @return {void}
     */
    startDefault(): void {
        if (iteration) {
            iteration++;
        }

        const defaultOptions = getDefaultOptions();
        Navigation.setDefaultOptions(defaultOptions);

        const bottomTabStyles = getBottomTabStyles();

        const TabBarIcons = getTabBarIcons();

        LoggerService.logEvent(LogEvents.LaunchingNavigator, {
            tabsLength: Object.keys(AppScreens.TabBar).length,
            tabKeys: Object.keys(AppScreens.TabBar).join(','),
            startDefaultIteration: typeof iteration === 'undefined' ? 0 : iteration,
            setRoot: setRootLatch.current ? 'true' : 'false',
        });

        Object.keys(AppScreens.TabBar).forEach((tab) => {
            // A second cold-boot startDefault must not append. Length 5 is already the Android limit.
            if (bottomTabsChildren.length >= Object.keys(AppScreens.TabBar).length) {
                return;
            }
            bottomTabsChildren.push({
                stack: {
                    id: `bottomTab-${tab}`,
                    children: [
                        {
                            component: {
                                name: tab === 'Actions' ? AppScreens.Global.Placeholder : get(AppScreens.TabBar, tab),
                                id: get(AppScreens.TabBar, tab),
                            },
                        },
                    ],
                    options: {
                        topBar: {
                            visible: false,
                        },
                        bottomTab: {
                            selectTabOnPress: tab !== 'Actions',
                            text: tab !== 'Actions' ? Localize.t(`global.${tab.toLowerCase()}`) : '',
                            ...getBottomTabIconOptions(TabBarIcons, get(AppScreens.TabBar, tab)),
                            testID: `tab-${tab}`,
                            longPressHint: getBottomTabLongPressHint(tab),
                            accessibilityLabel: getBottomTabAccessibilityLabel(tab),
                            ...bottomTabStyles,
                            ...androidIconSize(TabBarIcons, get(AppScreens.TabBar, tab)),
                        },
                    },
                },
            });
        });

        InteractionManager.runAfterInteractions(async () => {
            await runSetRootOnce(async () => {
                await Navigation.setRoot({
                    root: {
                        bottomTabs: {
                            id: RootType.DefaultRoot,
                            children: bottomTabsChildren,
                        },
                    },
                });
            });
        });
    },

    /**
     * Navigates to a specific tab by name.
     *
     * @param {string} tabName - The name of the tab to navigate to (e.g., 'Home', 'Events', 'XApps', 'Settings').
     * @return {void}
     */
    navigateToTab(tabName: string): void {
        const tabId = `bottomTab-${tabName}`;

        // Switch to the specified tab
        Navigation.mergeOptions(RootType.DefaultRoot, {
            bottomTabs: {
                currentTabId: tabId,
            },
        });
    },

    /**
     * Starts the app navigation in onboarding screen
     *
     * @return {void}
     */
    startOnboarding(): void {
        const defaultOptions = getDefaultOptions();
        Navigation.setDefaultOptions(defaultOptions);

        InteractionManager.runAfterInteractions(() => {
            Navigation.setRoot({
                root: {
                    stack: {
                        id: AppScreens.Onboarding,
                        children: [
                            {
                                component: {
                                    name: AppScreens.Onboarding,
                                },
                            },
                        ],
                    },
                },
            });
        });
    },

    /**
     * The update-needed screen as the only screen of the app. The datastore is closed in this state
     * (see app.tsx, showUpdateRequired): nothing here may read it.
     * Rejects when the screen can not be made the root, so that the caller can say it in another way.
     */
    startUpdateRequired(passProps: { fileSchemaVersion?: number; codeSchemaVersion?: number }): Promise<void> {
        const defaultOptions = getDefaultOptions();
        Navigation.setDefaultOptions(defaultOptions);

        return new Promise<void>((resolve, reject) => {
            InteractionManager.runAfterInteractions(() => {
                try {
                    Promise.resolve(
                        Navigation.setRoot({
                            root: {
                                stack: {
                                    id: AppScreens.Global.UpdateRequired,
                                    children: [
                                        {
                                            component: {
                                                name: AppScreens.Global.UpdateRequired,
                                                passProps,
                                            },
                                        },
                                    ],
                                },
                            },
                        }),
                    ).then(() => resolve(), reject);
                } catch (error) {
                    reject(error);
                }
            });
        });
    },

    /**
     * Pushes a new screen to the navigation stack.
     *
     * @template P - Props type
     * @param nextScreen - The key of the screen to push.
     * @param passProps - The props to pass to the pushed screen.
     * @param options - The options for the pushed screen (default: {}).
     * @returns Screen name if the screen was pushed, otherwise false.
     */
    push<P extends object>(
        nextScreen: AppScreenKeys,
        passProps: EnforcedProps<P>,
        options: Options = {},
    ): Promise<string | boolean> {
        const currentScreen = NavigationService.getCurrentScreen() ?? '';
        if (currentScreen !== nextScreen) {
            allScreens.add(nextScreen);
            return Navigation.push(currentScreen, {
                component: {
                    name: nextScreen,
                    id: nextScreen,
                    passProps: Object.assign(passProps, { componentType: ComponentTypes.Screen }),
                    options,
                },
            });
        }

        return Promise.resolve(false);
    },

    /**
     * Pops the current screen from the navigation stack.
     *
     * @param {Options} options - Optional configuration options for the pop operation.
     * @return {Promise} - A promise that resolves when the pop operation is complete.
     */
    pop(options: Options = {}): Promise<string | boolean> {
        const currentScreen = NavigationService.getCurrentScreen();

        if (currentScreen) {
            return Navigation.pop(currentScreen, options);
        }

        return Promise.resolve(false);
    },

    /**
     * Pops to the root screen of the navigation stack.
     *
     * @param {Options} [options={}] - The options for popping to the root screen. (optional)
     * @return {Promise<string | boolean>} - A promise that resolves with no value.
     */
    popToRoot(options: Options = {}): Promise<string | boolean> {
        const currentScreen = NavigationService.getCurrentScreen();

        if (currentScreen) {
            return Navigation.popToRoot(currentScreen, options);
        }

        return Promise.resolve(false);
    },

    /**
     * Displays the specified overlay screen.
     *
     * @template P - Type for the passProps argument
     * @param {AppScreenKeys} overlay - The name of the overlay screen to display.
     * @param {EnforcedProps<P>} passProps - The properties to pass to the overlay screen.
     * @param {Options} [options={}] - Additional options for customizing the overlay's appearance and behavior.
     * @returns {Promise<string | boolean>} - A Promise that resolves to either the overlay's id or false
     */
    showOverlay<P extends object>(
        overlay: AppScreenKeys,
        passProps: EnforcedProps<P>,
        options: Options = {},
        now: boolean = false,
    ): Promise<string | boolean> {
        // An overlay is over every screen, also over the lock screen. While the user is not in the
        // unlocked app it waits for the user: one per overlay, the first. The lock overlay itself and
        // an overlay of the lock screen (`now`) show at once.
        if (!now && overlay !== AppScreens.Overlay.Lock && !isUserInApp()) {
            return showWhenUserInApp(`overlay ${overlay}`, () => Navigator.showOverlay(overlay, passProps, options));
        }

        // (also under another overlay, the lock overlay too: an id is on the screen one time)
        if (!NavigationService.hasOverlay(overlay)) {
            return trackOverlayEntry(overlay, () => Navigation.showOverlay({
                component: {
                    name: overlay,
                    id: overlay,
                    passProps: Object.assign(passProps, { componentType: ComponentTypes.Overlay }),
                    options: merge(
                        {
                            overlay: {
                                handleKeyboardEvents: true,
                                // Android: a modal overlay keeps the screen reader and the key focus (the list
                                // and the reasons per overlay: overlayFocus.ts)
                                ...overlayFocusOptions(overlay),
                            },
                            layout: {
                                backgroundColor: 'transparent',
                                componentBackgroundColor: 'transparent',
                                // iPad with a window of its own: an overlay turns as the screens do. It has to say so
                                // itself: an overlay that is shown before the default options are set (the
                                // lock screen at the start) never gets them.
                                ...(GetPadLayout()
                                    ? { orientation: ['all' as const] } : {}),
                                // An early Android fold Lock can precede default
                                // options too. It must keep the same portrait request.
                                ...(getAndroidFoldLayout()
                                    ? { orientation: ['portrait' as const] } : {}),
                            },
                            // Disable automatic splash screen dismissal
                            animations: {
                                setRoot: {
                                    waitForRender: true, // Wait for the component to render before ANY transitions
                                },
                            },
                            statusBar: {
                                visible: true,
                                style: 'light', // or 'dark'
                                backgroundColor: 'transparent',
                                drawBehind: true, // This is key
                            },
                            // THIS BELOW FUCKS UP ANDROID 9 AND LOWER - NO MODALS DISPLAYED
                            // navigationBar: {
                            //     backgroundColor: 'transparent',
                            // },
                        },
                        options || {},
                    ),
                },
            }));
        }

        return Promise.resolve(false);
    },

    /**
     * Dismisses the specified overlay or the current overlay, never the lock overlay.
     *
     * @param {AppScreenKeys} [overlay] - The overlay to dismiss. If not provided, the current overlay will be used.
     * @return {Promise<string | boolean>} - A promise that resolves to a string or boolean value.
     */
    dismissOverlay(overlay?: AppScreenKeys): Promise<string | boolean> {
        // This helper never closes the lock overlay: only the lock code does (dismissLockOverlay). A
        // call with no id is for the caller's own overlay, and the lock overlay can come after it: the
        // newest overlay that is not the lock overlay goes, or nothing.
        // a show of this overlay that still waits for the user in the unlocked app is not done any more
        if (overlay) cancelWaitingShow(`overlay ${overlay}`);

        const current = NavigationService.getCurrentOverlay();
        const overlayToDismiss = overlay ??
            (current === AppScreens.Overlay.Lock ? NavigationService.getCurrentOverlayUnderLock() : current);

        if (overlayToDismiss && overlayToDismiss !== AppScreens.Overlay.Lock) {
            const close = Navigation.dismissOverlay(overlayToDismiss);
            // An overlay that is not on the screen (it went away already, or it never came): the
            // answer is `false`, as for a call with no overlay on the screen. A close that fails for
            // an overlay that is there is an error for the caller, as before.
            return NavigationService.hasOverlay(overlayToDismiss)
                ? close
                : Promise.resolve(close).then(
                      () => false,
                      () => false,
                  );
        }

        return Promise.resolve(false);
    },

    /**
     * Closes the lock overlay. For the lock code only, at the unlock.
     */
    dismissLockOverlay(): Promise<string | boolean> {
        return Navigation.dismissOverlay(AppScreens.Overlay.Lock);
    },

    pendingOverlayShows(): Promise<unknown>[] {
        return [...pendingOverlayEntries];
    },

    reserveModal(modal: AppScreenKeys): ModalReservation | undefined {
        if (NavigationService.getCurrentModal() === modal || modalReservations.has(modal) ||
            pendingReviewShows.has(modal)) return undefined;
        const token = Symbol(modal);
        let settle: () => void = () => undefined;
        const released = new Promise<void>((resolve) => { settle = resolve; });
        const reservation = { token, released };
        modalReservations.set(modal, reservation);
        return {
            token,
            release: () => {
                if (modalReservations.get(modal) !== reservation) return;
                modalReservations.delete(modal);
                settle();
            },
        };
    },

    /**
     * A review of a sign request can be shown now: none is on the screen, none is on its way to the
     * screen, and no code holds the place for one. The same rule as in showModal, for a caller that
     * must know it BEFORE it asks the backend for the request (the backend takes that question as
     * "opened in the app").
     */
    canShowReview(): boolean {
        const modal = AppScreens.Modal.ReviewTransaction;
        return (
            NavigationService.getCurrentModal() !== modal &&
            !modalReservations.has(modal) &&
            !pendingReviewShows.has(modal)
        );
    },

    waitForModalReservation(modal: AppScreenKeys): Promise<void> {
        return modalReservations.get(modal)?.released ?? Promise.resolve();
    },

    /**
     * Display a modal screen using React Navigation.
     *
     * @template P - Type parameter representing the props object for the modal screen.
     * @param {string} modal - The key name of the modal screen component to be displayed.
     * @param {P} passProps - The props object to be passed to the modal screen component.
     * @param {object} [options={}] - Additional options for the modal screen component.
     * @returns {boolean} - Returns `string` if the modal screen is shown successfully, otherwise `false`.
     */
    showModal<P extends object>(
        modal: AppScreenKeys,
        passProps: EnforcedProps<P>,
        options: Options = {},
        reservation: symbol | undefined = undefined,
    ): Promise<string | boolean> {
        if (modal === AppScreens.Modal.XAppBrowser &&
            String((passProps as any).identifier).toLowerCase() === 'xumm.tangem-backup') {
            const { explainRetiredTangemBackup } = require('./retiredTangemBackup') as
                typeof import('./retiredTangemBackup');
            return explainRetiredTangemBackup().then(() => false);
        }
        // A modal that code asks for while the user is not in the unlocked app waits for the user:
        // one per modal, the first.
        if (!isUserInApp()) {
            return showWhenUserInApp(`modal ${modal}`, () =>
                Navigator.showModal(modal, passProps, options, reservation),
            );
        }
        const currentScreen = NavigationService.getCurrentModal();
        const owner = modalReservations.get(modal)?.token;
        if ((owner && owner !== reservation) || (reservation && owner !== reservation)) {
            return Promise.resolve(false);
        }
        const isReview = modal === AppScreens.Modal.ReviewTransaction;
        if (currentScreen !== modal && (!isReview || !pendingReviewShows.has(modal))) {
            const finishReviewShow = isReview ? beginReviewShow(modal) : () => undefined;
            let show: Promise<string>;
            try {
                show = Navigation.showModal({
                    stack: {
                        id: modal,
                        children: [
                            {
                                component: {
                                    name: modal,
                                    id: modal,
                                    options,
                                    passProps: Object.assign(passProps, { componentType: ComponentTypes.Modal }),
                                },
                            },
                        ],
                    },
                });
            } catch (error) {
                finishReviewShow();
                throw error;
            }
            return isReview
                ? Promise.resolve(show).finally(finishReviewShow)
                : show;
        }

        return Promise.resolve(false);
    },

    /**
     * Dismisses the current modal.
     *
     * @return {Promise<string | boolean>} A promise that resolves to either string or false
     */
    currentModal(): string | undefined {
        return NavigationService.getCurrentModal();
    },

    dismissModal(): Promise<string | boolean> {
        const currentModal = NavigationService.getCurrentModal();

        if (currentModal) {
            return Navigation.dismissModal(currentModal);
        }

        return Promise.resolve(false);
    },

    /**
     * Sets a badge to a specified tab.
     *
     * @param {string} tab - The tab to set the badge on.
     * @param {string} badge - The badge value to set.
     * @return {void}
     */
    setBadge(tab: string, badge: string): void {
        Navigation.mergeOptions(tab, {
            bottomTab: {
                badge,
            },
        });
    },

    /**
     * Displays a modal overlay with an alert message and passed props.
     *
     * @param {AlertOverlayProps} props - The props for the alert overlay.
     * @param {boolean} now - an alert of the lock screen itself: it shows while the app is locked
     * @return {Promsie<string | boolean>}
     */
    showAlertModal(props: AlertOverlayProps, now: boolean = false): Promise<string | boolean> {
        // Android: while the alert shows, a screen reader and the key focus reach only the alert, not the
        // controls of the screen behind it (that screen stays visible): rule `isolate` in overlayFocus.ts, which
        // showOverlay applies. The alert keeps its own Back handler.
        return Navigator.showOverlay<AlertOverlayProps>(AppScreens.Overlay.Alert, props, {}, now);
    },

    /**
     * Merges the provided options object with the options of the current screen.
     * If screen is not provided, the current screen is determined using NavigationService.
     *
     * @param {AppScreenKeys} screen - The screen for which to merge the options. defaults to the current screen.
     * @param {Options} options - The options to merge with the current screen's options.
     *
     * @return {void}
     */
    mergeOptions(screen: AppScreenKeys, options: Options = {}): void {
        const currentScreen = screen || NavigationService.getCurrentScreen();
        Navigation.mergeOptions(currentScreen, options);
    },

    /**
     * Updates the props of a specific screen in the app.
     *
     * @template P - The type of the props being updated.
     * @param {AppScreenKeys} screen - The key of the screen to update the props for or current screen
     * @param {EnforcedProps<P>} props - The new props to apply to the screen.
     * @return {void}
     */
    updateProps<P extends object>(screen: AppScreenKeys, props: EnforcedProps<P>): void {
        const currentScreen = screen || NavigationService.getCurrentScreen();
        Navigation.updateProps(currentScreen, props);
    },

    isInstantThemeSwitchPage(screenId: string): string | false {
        return (['app.Settings.General', ...Object.values(AppScreens.TabBar)] as string[]).indexOf(screenId) > -1
            ? screenId
            : false;
    },

    awaitSafeThemeSwitch(): Promise<void> {
        return new Promise((resolve) => {
            if (!Navigator.isInstantThemeSwitchPage(NavigationService.getCurrentScreen() || '')) {
                // console.log('Wait till back at main pages, now at', NavigationService.getCurrentScreen());
                const pageListener = Navigation.events().registerComponentDidAppearListener(({ componentId }) => {
                    // console.log('componentId', componentId, 'appeared', Object.values(AppScreens.TabBar))
                    if (Navigator.isInstantThemeSwitchPage(componentId)) {
                        // console.log('Awaited page to one of main tab pages so going now')
                        pageListener.remove();
                        resolve();
                    }
                });

                return;
            }

            const modalOpen = NavigationService.getCurrentModal();
            if (modalOpen) {
                // We wait with all the updates till it closes
                // console.log('Wait cause modal open', modalOpen)
                const modalDismissListener = Navigation.events().registerModalDismissedListener(({ componentId }) => {
                    if (componentId === modalOpen) {
                        // console.log('Awaited modal close so going now', modalOpen)
                        modalDismissListener.remove();
                        resolve();
                    }
                });
                return;
            }

            const overlayOpen = NavigationService.getCurrentOverlay();
            if (overlayOpen) {
                // We wait with all the updates till it closes
                // console.log('Wait cause overlay open', overlayOpen)
                const overlayDismissListener = Navigation.events().registerComponentDidDisappearListener(
                    ({ componentId }) => {
                        if (componentId === overlayOpen) {
                            // console.log('Awaited overlay close so going now', overlayOpen)
                            overlayDismissListener.remove();
                            resolve();
                        }
                    },
                );
                return;
            }

            resolve();
        });
    },

    switchTheme(): void {
        Navigator.awaitSafeThemeSwitch().then(() => {
            Navigator.reRender();
        });
    },

    /**
     * Updates the tabbar and re-renders the AppScreens.TabBar component.
     *
     * @return {void}
     */
    reRender(): void {
        const defaultOptions = getDefaultOptions();
        Navigation.setDefaultOptions(defaultOptions);

        const bottomTabStyles = getBottomTabStyles();

        // Update ALL active screens/stacks
        (allScreens as unknown as string[]).forEach((allScreenIterator) => {
            Navigation.mergeOptions(allScreenIterator, { ...defaultOptions });
            Navigation.updateProps(allScreenIterator, { timestamp: +new Date() });
        });

        const TabBarIcons = getTabBarIcons();

        const updateTab = (tab: string) => {
            const tabId = `bottomTab-${tab}`;
            bottomTabsChildren
                .filter((b) => b.stack?.id === tabId)?.[0]
                .stack?.children?.forEach((child) => {
                    if (child.component?.id) {
                        Navigation.mergeOptions(child.component.id, { ...defaultOptions });
                        Navigation.updateProps(child.component.id, { timestamp: +new Date() });
                    }
                });

            const currentBottomTab = bottomTabsChildren.filter((b) => b.stack?.id === tabId)?.[0].stack?.options
                ?.bottomTab;

            if (currentBottomTab) {
                const getTab = get(AppScreens.TabBar, tab);
                Navigation.mergeOptions(getTab, {
                    bottomTab: {
                        ...currentBottomTab,
                        text: tab !== 'Actions' ? Localize.t(`global.${tab.toLowerCase()}`) : '',
                        longPressHint: getBottomTabLongPressHint(tab),
                        accessibilityLabel: getBottomTabAccessibilityLabel(tab),
                        ...getBottomTabIconOptions(TabBarIcons, getTab),
                        ...bottomTabStyles,
                        ...androidIconSize(TabBarIcons, getTab),
                    },
                    // ...defaultOptions,
                });

                Navigation.updateProps(getTab, { timestamp: +new Date() });
            }
        };

        let navSections = (NavigationService.getCurrentScreen() || '').split('.');
        let isAtMainTab = false;

        if (navSections?.[0] === 'app' && navSections?.[1] === 'TabBar') {
            isAtMainTab = true;
        }

        if (NavigationService.getCurrentScreen() === 'app.Settings.General') {
            // Mock settings for return
            isAtMainTab = true;
            navSections = ['app', 'TabBar', 'Settings'];
        }

        // First the artive tab
        if (isAtMainTab && navSections?.[2]) {
            requestAnimationFrame(() => {
                updateTab(navSections?.[2]);
            });
        }

        // Then the rest
        requestAnimationFrame(() => {
            // Update the root with defaultOptions
            Navigation.mergeOptions(RootType.DefaultRoot, { ...defaultOptions });
            // Repaint after the same root colour update used for manual and automatic theme switches.
            // Older Android builds can receive this JS over the air without the native hook.
            if (Platform.OS === 'android') {
                NativeModules.DeviceUtilsModule?.refreshNavigationBarBackground?.();
            }
            Navigation.updateProps(RootType.DefaultRoot, { timestamp: +new Date() });

            Object.keys(AppScreens.TabBar)
                .filter((tab) => !isAtMainTab || (navSections?.[2] && tab !== navSections?.[2]) || !navSections?.[2])
                .forEach((tab) => updateTab(tab));
        });

        requestAnimationFrame(() => {
            // Update any active modals
            const currentModal = NavigationService.getCurrentModal();
            if (currentModal) {
                // ^^ don't switch xapp browser as it borks webview state
                Navigation.mergeOptions(currentModal, { ...defaultOptions });
                Navigation.updateProps(currentModal, { timestamp: +new Date() });
            }
            const currentOverlay = NavigationService.getCurrentOverlay();
            if (currentOverlay) {
                // console.log(defaultOptions)
                // Navigation.mergeOptions(currentOverlay, { ...defaultOptions });
                // ^^ No need & if enabled it kills transparency on the backdrops
                Navigation.updateProps(currentOverlay, { timestamp: +new Date() });
            }
        });
    },
};

export { Navigator };
