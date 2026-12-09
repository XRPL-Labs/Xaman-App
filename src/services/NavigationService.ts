/**
 * Navigation service
 * Subscribe to navigation events
 */

import EventEmitter from 'events';
import { get, last, take, debounce } from 'lodash';

import { BackHandler, InteractionManager, Platform } from 'react-native';

import analytics from '@react-native-firebase/analytics';

import {
    Navigation,
    ComponentDidAppearEvent,
    ComponentWillAppearEvent,
    BottomTabLongPressedEvent,
    BottomTabPressedEvent,
    ModalDismissedEvent,
    CommandCompletedEvent,
} from 'react-native-navigation';

import { Toast, VibrateHapticFeedback } from '@common/helpers/interface';
import { ExitApp } from '@common/helpers/app';
import { HideLaunchSplash } from '@common/helpers/device';
import CrashReporter from '@common/libs/crash';

import { AppScreens } from '@common/constants';
import { overlayFocusOptions } from '@common/helpers/overlayFocus';

import Locale from '@locale';

/* Types  ==================================================================== */
export type AppScreenKeys<T = typeof AppScreens, L0 = T[keyof T]> =
    L0 extends Record<string, any> ? AppScreenKeys<L0> : L0;

export enum ComponentTypes {
    Screen = 'SCREEN',
    Modal = 'MODAL',
    TabBar = 'TABBAR',
    Overlay = 'OVERLAY',
    Unknown = 'UNKNOWN',
}

export enum RootType {
    // The id of the stack that Navigator.startOnboarding makes (AppScreens.Onboarding). It must stay that
    // id: Navigator.push pushes on the name of the current screen, and for the first set-up screen that
    // name finds the stack. With another value here no service knows that the set-up is on the screen, and
    // the lock gate stays closed for all of it (no alert, no toast).
    OnboardingRoot = 'app.Onboarding',
    DefaultRoot = 'DefaultRoot',
}

export type NavigationServiceEvent = {
    setRoot: (root: RootType) => void;
};

declare interface NavigationService {
    on<U extends keyof NavigationServiceEvent>(event: U, listener: NavigationServiceEvent[U]): this;
    off<U extends keyof NavigationServiceEvent>(event: U, listener: NavigationServiceEvent[U]): this;
    emit<U extends keyof NavigationServiceEvent>(event: U, ...args: Parameters<NavigationServiceEvent[U]>): boolean;
}
/* Service  ==================================================================== */
class NavigationService extends EventEmitter {
    private currentRoot?: RootType;
    // a screen of the root of now is on the screen (not only: the root was asked for)
    private rootShown = false;
    private currentScreen?: AppScreenKeys;
    private modals: Array<AppScreenKeys>;
    private overlays: Array<AppScreenKeys>;
    private backHandlerClickCount: number;
    private backHandlerClickCountTimeout?: ReturnType<typeof setTimeout>;
    private launchSplashHidden: boolean;
    private appLocked = false;
    private overlayGeneration = 0;
    private overlayShows = new Map<string, { name: AppScreenKeys; generation: number }>();
    private overlayDismissals = new Map<string, Array<{ name: AppScreenKeys; generation: number }>>();

    constructor() {
        super();

        this.currentRoot = undefined;
        this.currentScreen = undefined;
        this.modals = [];
        this.overlays = [];
        this.backHandlerClickCount = 0;
        this.backHandlerClickCountTimeout = undefined;
        this.launchSplashHidden = false;
    }

    initialize = () => {
        return new Promise<void>((resolve, reject) => {
            try {
                // enable firebase analytics collection
                analytics().setAnalyticsCollectionEnabled(true);
                // navigation event listeners
                Navigation.events().registerComponentDidAppearListener(this.componentDidAppear);
                Navigation.events().registerComponentWillAppearListener(this.componentWillAppear);
                Navigation.events().registerCommandListener(this.navigatorCommandListener);
                Navigation.events().registerCommandCompletedListener(this.navigatorCommandCompleted);
                Navigation.events().registerModalDismissedListener(this.modalDismissedListener);
                Navigation.events().registerBottomTabLongPressedListener(this.bottomTabLongPressedListener);
                Navigation.events().registerBottomTabPressedListener(this.debouncedBottomTabPressedListener);

                // set android back handler
                BackHandler.addEventListener('hardwareBackPress', this.handleAndroidBackButton);

                resolve();
            } catch (e) {
                reject(e);
            }
        });
    };

    /**
     * reinstate service
     * Clear any prev navigation state
     */
    reinstate = () => {
        this.currentRoot = undefined;
        this.currentScreen = undefined;
        this.modals = [];
        this.overlays = [];
        this.overlayShows.clear();
        this.overlayDismissals.clear();
        this.backHandlerClickCount = 0;
        this.launchSplashHidden = false;

        if (this.backHandlerClickCountTimeout) {
            clearTimeout(this.backHandlerClickCountTimeout);
            this.backHandlerClickCountTimeout = undefined;
        }
    };

    /**
     * The lock status of the app. AuthenticationService tells it at every change: the app is locked
     * before the lock overlay is on the screen, and stays locked until the passcode is right.
     */
    setAppLocked = (locked: boolean) => {
        this.appLocked = locked;
    };

    /** The app is locked, or the lock overlay is on the screen: nothing may open over the lock screen. */
    private isLockScreenUp = (): boolean => {
        return this.appLocked || this.overlays.includes(AppScreens.Overlay.Lock);
    };

    bottomTabLongPressedListener = ({ selectedTabIndex }: BottomTabLongPressedEvent) => {
        if (this.isLockScreenUp()) {
            return;
        }

        switch (selectedTabIndex) {
            case 0:
                if (this.getCurrentOverlay() === AppScreens.Overlay.SwitchAccount) {
                    return;
                }
                // haptic vibrate
                VibrateHapticFeedback('impactLight');
                // show switch account overlay
                Navigation.showOverlay({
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
                                // Android: the screen reader and the key focus stay in the sheet (overlayFocus.ts)
                                ...overlayFocusOptions(AppScreens.Overlay.SwitchAccount),
                            },
                        },
                    },
                });
                break;
            case 2:
                if (this.getCurrentModal() === AppScreens.Modal.Scan) {
                    return;
                }
                // haptic vibrate
                VibrateHapticFeedback('impactLight');
                // show scan modal
                Navigation.showModal({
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

                break;
            default:
                break;
        }
    };

    bottomTabPressedListener = ({ tabIndex }: BottomTabPressedEvent) => {
        if (tabIndex !== 2) return;

        if (this.isLockScreenUp()) {
            return;
        }

        const currentOverlay = this.getCurrentOverlay();
        if (currentOverlay !== AppScreens.Overlay.HomeActions) {
            Navigation.showOverlay({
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
                            // Android: the screen reader and the key focus stay in the sheet (overlayFocus.ts)
                            ...overlayFocusOptions(AppScreens.Overlay.HomeActions),
                        },
                    },
                },
            });
        }
    };

    debouncedBottomTabPressedListener = debounce(this.bottomTabPressedListener, 300, {
        leading: true,
        trailing: false,
    });

    modalDismissedListener = ({ componentId }: ModalDismissedEvent) => {
        // on android componentId is stack id and in Ios componentName is undefined
        if (componentId === last(this.modals)) {
            this.pullCurrentModal();
        }
    };

    onOverlayDismissed = (componentName: AppScreenKeys) => {
        this.overlays = this.overlays.filter((overlay) => overlay !== componentName);
        this.reportNavigation(`overlay closed ${componentName}`);
    };

    /**
     * Crash report breadcrumb + keys: registered component names only, never RNN event objects
     * (those carry passProps, which can hold accounts and secrets).
     */
    reportNavigation = (breadcrumb: string) => {
        CrashReporter.breadcrumb(`nav ${breadcrumb}`);
        CrashReporter.setKeys({
            screen: this.currentScreen ?? '',
            modal: last(this.modals) ?? '',
            overlay: last(this.overlays) ?? '',
        });
    };

    hideLaunchSplashOnce = () => {
        if (this.launchSplashHidden) {
            return;
        }
        this.launchSplashHidden = true;
        if (Platform.OS !== 'android') {
            return;
        }
        InteractionManager.runAfterInteractions(() => {
            HideLaunchSplash();
        });
    };

    componentDidAppear = ({ componentName, passProps }: ComponentDidAppearEvent) => {
        this.hideLaunchSplashOnce();
        switch (this.getComponentType(componentName)) {
            case ComponentTypes.Modal:
                this.setCurrentModal(componentName as AppScreenKeys);
                break;
            case ComponentTypes.Overlay:
                this.setCurrentOverlay(componentName as AppScreenKeys);
                break;
            case ComponentTypes.Screen:
                // check if screen is presenting as modal
                if (get(passProps, 'componentType') === ComponentTypes.Modal) {
                    this.setCurrentModal(componentName as AppScreenKeys);
                } else {
                    // Also set beforehand by componentWillAppear
                    this.setCurrentScreen(componentName as AppScreenKeys);
                    this.rootShown = true;
                }
                break;
            case ComponentTypes.TabBar:
                this.setCurrentScreen(componentName as AppScreenKeys);
                this.rootShown = true;
                break;
            default:
                break;
        }
    };

    componentWillAppear = ({ componentName, passProps }: ComponentWillAppearEvent) => {
        // Register a full page nav immediately (not Did appear, after animation slide)
        // so the next navigation is immediately aware of the current screen for follow up navigation
        // which prevents navigation breaking if one presses a button in the next screen faster than
        // the animation of the screen is complete.
        switch (this.getComponentType(componentName)) {
            case ComponentTypes.Screen:
                if (get(passProps, 'componentType') !== ComponentTypes.Modal) {
                    this.setCurrentScreen(componentName as AppScreenKeys);
                }
                break;
            case ComponentTypes.TabBar:
                this.setCurrentScreen(componentName as AppScreenKeys);
                    break;    
            default:
                break;
        }
    };

    navigatorCommandListener = (name: string, params: any) => {
        switch (name) {
            case 'showOverlay': {
                // RNN's parsed layout contains the native ID and registered component name.
                const { layout } = params;
                const componentName = layout?.data?.name as AppScreenKeys | undefined;
                if (layout?.id && componentName) {
                    this.overlayShows.forEach((entry, id) => {
                        if (entry.name === componentName) this.overlayShows.delete(id);
                    });
                    this.overlayShows.set(layout.id, { name: componentName, generation: ++this.overlayGeneration });
                }
                break;
            }
            case 'dismissOverlay':
                if (params.commandId) {
                    this.overlayDismissals.set(params.commandId, [this.overlayShows.get(params.componentId) ?? {
                        name: params.componentId, generation: 0,
                    }]);
                }
                this.onOverlayDismissed(this.overlayShows.get(params.componentId)?.name ?? params.componentId);
                break;
            case 'dismissAllOverlays':
                if (params.commandId) {
                    const shown = [...this.overlayShows.values()];
                    this.overlayDismissals.set(params.commandId, [
                        ...shown,
                        ...this.overlays.filter((overlay) => !shown.some((entry) => entry.name === overlay))
                            .map((overlay) => ({ name: overlay, generation: 0 })),
                    ]);
                }
                break;
            case 'setRoot':
                this.onRootChange(params.layout.root.id);
                break;
            default:
                break;
        }
    };

    navigatorCommandCompleted = ({ commandId }: CommandCompletedEvent) => {
        const dismissed = this.overlayDismissals.get(commandId);
        if (!dismissed) return;
        this.overlayDismissals.delete(commandId);
        dismissed.forEach((entry) => {
            const current = [...this.overlayShows.values()].find((show) => show.name === entry.name);
            if ((current?.generation ?? 0) === entry.generation) {
                // Foreground events can re-add an overlay while native dismissal is running.
                // Reconcile at completion without removing a newer presentation of the same name.
                this.onOverlayDismissed(entry.name);
            }
        });
    };

    /**
     * Handle hardware back button on android
     * @returns boolean
     */
    handleAndroidBackButton = () => {
        // check current visible component, priority is with overlays
        const currentOverlay = this.getCurrentOverlay();
        const currentModal = this.getCurrentModal();
        const currentScreen = this.getCurrentScreen();

        // Ignore any back button while the app is locked, also when another overlay is over the lock
        // screen: Back must not close it or act on what is under the lock screen.
        if (this.isLockScreenUp()) {
            return true;
        }

        // dismiss any overlay
        if (currentOverlay) {
            Navigation.dismissOverlay(currentOverlay);
            return true;
        }

        // check if we are in root components and can exit the app
        if (!currentModal && this.isRootComponent(currentScreen)) {
            // increase back handler click count
            this.backHandlerClickCount += 1;

            // check if we need to exist the app
            if (this.backHandlerClickCount < 2) {
                // show toast notify
                Toast(Locale.t('global.pressBackAgainToExit'), 2000);
                // timeout for fade and exit
                if (this.backHandlerClickCountTimeout) {
                    clearTimeout(this.backHandlerClickCountTimeout);
                }
                this.backHandlerClickCountTimeout = setTimeout(() => {
                    this.backHandlerClickCount = 0;
                }, 2000);

                return true;
            }
            // kill the app if user pressed back 3 times
            this.exitApp();

            return false;
        }

        return false;
    };

    exitApp = (soft?: boolean) => {
        if (soft) {
            BackHandler.exitApp();
        } else {
            ExitApp();
        }
    };

    getCurrentScreen = (): AppScreenKeys | undefined => {
        return this.currentScreen;
    };

    setCurrentScreen = (currentScreen: AppScreenKeys) => {
        if (this.currentScreen !== currentScreen) {
            analytics().logScreenView({ screen_name: currentScreen });
            this.currentScreen = currentScreen;
            this.reportNavigation(`screen ${currentScreen}`);
        }
    };

    setCurrentModal = (modal: AppScreenKeys) => {
        if (!this.modals.includes(modal)) {
            analytics().logScreenView({ screen_name: modal });
            this.modals.push(modal);
            this.reportNavigation(`modal ${modal}`);
        }
    };

    getCurrentModal = (): string | undefined => {
        return last(this.modals);
    };

    pullCurrentModal = (): string | undefined => {
        const lastModal = last(this.modals);
        this.modals = take(this.modals, this.modals.length - 1);
        if (lastModal) {
            this.reportNavigation(`modal closed ${lastModal}`);
        }
        return lastModal;
    };

    setCurrentOverlay = (overlay: AppScreenKeys) => {
        if (!this.overlays.includes(overlay)) {
            analytics().logScreenView({ screen_name: overlay });
            this.overlays.push(overlay);
            this.reportNavigation(`overlay ${overlay}`);
        }
    };

    getCurrentOverlay = (): string | undefined => {
        return last(this.overlays);
    };

    /** This overlay is on the screen (the newest one, or under another overlay). */
    hasOverlay = (overlay: string): boolean => {
        return this.overlays.includes(overlay as AppScreenKeys) || this.getCurrentOverlay() === overlay;
    };

    /** The newest overlay that is not the lock overlay (the lock overlay can come after another overlay). */
    getCurrentOverlayUnderLock = (): string | undefined => {
        return last(this.overlays.filter((overlay) => overlay !== AppScreens.Overlay.Lock));
    };

    pullCurrentOverlay = (): string | undefined => {
        const lastOverlay = last(this.overlays);
        this.overlays = take(this.overlays, this.overlays.length - 1);
        return lastOverlay;
    };

    onRootChange = (root: RootType) => {
        if (this.currentRoot !== root) {
            this.currentRoot = root;
            CrashReporter.breadcrumb(`nav root ${root}`);
        }
        // the screens of this root come later (componentDidAppear)
        this.rootShown = false;

        this.emit('setRoot', root);
    };

    /**
     * The main screens (the tabs) are the root and one of them is on the screen. At the start of the
     * app they are not there yet, also for some time after the root was asked for.
     */
    hasMainScreens = (): boolean => {
        return this.currentRoot === RootType.DefaultRoot && this.rootShown;
    };

    getCurrentRoot = (): RootType | undefined => {
        return this.currentRoot;
    };

    getComponentType = (component: string) => {
        if (!component) return ComponentTypes.Unknown;

        if (component.startsWith('modal.')) {
            return ComponentTypes.Modal;
        }

        if (component.startsWith('overlay.')) {
            return ComponentTypes.Overlay;
        }

        if (component.startsWith('app.TabBar')) {
            return ComponentTypes.TabBar;
        }

        return ComponentTypes.Screen;
    };

    isRootComponent = (component: any) => {
        return [AppScreens.Onboarding, ...Object.values(AppScreens.TabBar)].indexOf(component) > -1;
    };
}

export default new NavigationService();
