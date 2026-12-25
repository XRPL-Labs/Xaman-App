/**
 * Push Notification service
 * handle push notification permission and received notifications
 */

import { get, isEqual } from 'lodash';
import EventEmitter from 'events';

import { Alert, DeviceEventEmitter, Linking, NativeModules, PermissionsAndroid, Platform } from 'react-native';
import { OptionsModalPresentationStyle, OptionsModalTransitionStyle } from 'react-native-navigation';
import { utils as AccountLibUtils } from 'xrpl-accountlib';
import { utils as firebaseUtils } from '@react-native-firebase/app';
import messaging, { FirebaseMessagingTypes } from '@react-native-firebase/messaging';

import { AccountRepository, CoreRepository, NetworkRepository } from '@store/repositories';
import { AccountModel, NetworkModel } from '@store/models';

import { AppScreenKeys, Navigator } from '@common/helpers/navigator';
import { isUserInApp, waitingLine, whenUserInApp } from '@common/helpers/lockGate';
import CrashReporter from '@common/libs/crash';
import { AppScreens } from '@common/constants';

import { Payload, PayloadOrigin, XAppOrigin } from '@common/libs/payload';

import LoggerService, { LoggerInstance } from '@services/LoggerService';
import NavigationService, { ComponentTypes, RootType } from '@services/NavigationService';
import NetworkService from '@services/NetworkService';

import { StringTypeCheck } from '@common/utils/string';
import { hasTangemIdentifyExit } from '@common/utils/tangemIdentifyNavigation';
import { captureTangemIdentifyRoute } from '@common/helpers/tangemIdentifyRoute';

import LinkingService from '@services/LinkingService';
import { pendingStartReader } from './pendingStartIntents';
import Localize from '@locale';

/* Constants  ==================================================================== */
const { LocalNotificationModule } = NativeModules;

// how many times the start asks the native side for an opened notification (see readInitialNotification)
const INITIAL_NOTIFICATION_READS = 3;

// the answer of `tokenWithin` when the push token is not there in time (issue 729)
const TOKEN_LATE: unique symbol = Symbol('push token late');

/* Types  ==================================================================== */

export enum NotificationType {
    SignRequest = 'SignRequest',
    OpenXApp = 'OpenXApp',
    OpenTx = 'OpenTx',
    Deeplink = 'Deeplink',
}

export type PushNotificationsServiceEvent = {
    signRequestUpdate: () => void;
};

declare interface PushNotificationsService {
    on<U extends keyof PushNotificationsServiceEvent>(event: U, listener: PushNotificationsServiceEvent[U]): this;
    off<U extends keyof PushNotificationsServiceEvent>(event: U, listener: PushNotificationsServiceEvent[U]): this;
    emit<U extends keyof PushNotificationsServiceEvent>(
        event: U,
        ...args: Parameters<PushNotificationsServiceEvent[U]>
    ): boolean;
}

/* Service  ==================================================================== */
class PushNotificationsService extends EventEmitter {
    private initialized: boolean;
    private initialNotification: FirebaseMessagingTypes.RemoteMessage | undefined;
    private lastOpenedMessageId: string | undefined;
    // sign requests of notifications between "asked from the backend" and "review asked for on the screen"
    private signRequestsOnTheirWay = 0;
    private logger: LoggerInstance;
    private startListener?: ReturnType<typeof DeviceEventEmitter.addListener>;
    private readAndroidStarts = pendingStartReader({
        peek: () => LocalNotificationModule.peekPendingStart!(),
        finish: (key, messageRead) => LocalNotificationModule.finishPendingStart!(key, messageRead),
        handle: async start => {
            let messageRead = !start.messageId;
            if (start.messageId) {
                const notification = await messaging().getInitialNotification();
                if (notification) {
                    messageRead = notification.messageId === start.messageId;
                    await this.handleNotificationOpen(notification);
                }
            }
            if (start.url) await LinkingService.handleDeepLink({ url: start.url });
            if (start.group) this.showOpenRequests();
            return messageRead;
        },
        // Not during the set-up of the app (and not before a root is there): a link or a tap that
        // comes then waits for the main screens (LinkingService listens for links on the same root).
        // Before this reader only the link that STARTED the app waited so; a link that came while
        // the set-up was on the screen had no listener and was dropped. Now it opens after the set-up.
        mainRoot: () => NavigationService.getCurrentRoot() === RootType.DefaultRoot,
        nextRoot: () =>
            new Promise<void>((resolve) => {
                NavigationService.once('setRoot', () => resolve());
            }),
        onError: (step, error) => this.logger.error(`pending Android start: ${step}`, error),
    });

    /**
     * How long a set-up screen waits for the push token (issue 729). On a bad network the token can take
     * minutes; after this time the set-up goes on, and the token is asked again later.
     */
    readonly SETUP_TOKEN_WAIT_MS = 10_000;

    constructor() {
        super();

        // do not double listen for notifications
        this.initialized = false;
        // first app cold lunch notifications
        this.initialNotification = undefined;
        // remember last processed messageId
        this.lastOpenedMessageId = undefined;

        this.logger = LoggerService.createLogger('Push');
    }

    initialize = async (): Promise<void> => {
        if (LocalNotificationModule.peekPendingStart && !this.startListener) {
            // Links also wake this reader on devices where notifications are disabled.
            this.startListener = DeviceEventEmitter.addListener('xamanPendingStart', this.checkInitialNotification);
        }
        // Listeners need OS permission. Obtaining an FCM token can require network retries.
        if (await this.hasNotificationPermission()) {
            this.onPermissionGranted();
        }
    };

    /**
     * Update and persists badge count
     * @param badge - badge count in number
     */
    updateBadge = async (badge?: number): Promise<void> => {
        if (typeof badge !== 'number') {
            this.logger.warn(`expected number for badge count but received "${typeof badge}"`);
            return;
        }

        // persist the badge count
        await LocalNotificationModule.setBadge(badge).catch((error): void => {
            this.logger.warn('LocalNotificationModule.setBadge', error);
        });

        // update the TabBar Events badge count
        Navigator.setBadge(AppScreens.TabBar.Events, badge === 0 ? '' : String(badge));
    };

    /**
     * Called when push notification got the right permission access
     * will create necessary notifications listeners
     */
    onPermissionGranted = (): void => {
        if (!this.initialized) {
            this.createNotificationListeners();
            this.initialized = true;
        }
    };

    /**
     * Push notifications on Android come through Google Play services. A phone without them can
     * never get a push token, and no permission or connection changes that: the screens then say so
     * and do not send the user to the notification settings.
     *
     * The state comes from @react-native-firebase/app (GoogleApiAvailability). It is read one time,
     * at the start of the app: a change while the app runs shows after the next start.
     * Only "the services are not on this phone" counts (ConnectionResult SERVICE_MISSING = 1). Every
     * other state keeps the texts from before: a state that the user can repair (update needed,
     * disabled), "not valid" (9: a phone with a replacement for the services can still get a
     * token), and a state that can not be read.
     * @returns {boolean} - false only when push notifications can never work on this phone
     */
    isAvailableOnDevice = (): boolean => {
        if (Platform.OS !== 'android') return true;
        try {
            const state = firebaseUtils().playServicesAvailability;
            return !(state?.isAvailable === false && state.status === 1);
        } catch (error) {
            this.logger.warn('isAvailableOnDevice', error);
            return true;
        }
    };

    private hasNotificationPermission = async (): Promise<boolean> => {
        const status = await messaging().hasPermission();
        return status === messaging.AuthorizationStatus.AUTHORIZED ||
            status === messaging.AuthorizationStatus.PROVISIONAL;
    };

    /**
     * Android 13 and later: a notification shows only with the runtime permission POST_NOTIFICATIONS, and
     * the messaging library does not ask for it (its `requestPermission` answers "authorized" on Android
     * without a question). Ask the system here. Before Android 13 there is no such permission, and on iOS the
     * library asks: true.
     * A user who refused two times gets no question from the system any more: the answer is "not granted" at
     * once, as on iOS, and the caller says how to enable notifications.
     */
    private requestSystemNotificationPermission = async (): Promise<boolean> => {
        if (Platform.OS !== 'android' || Number(Platform.Version) < 33) return true;
        const result = await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS);
        return result === PermissionsAndroid.RESULTS.GRANTED;
    };

    /**
     * The token, or `TOKEN_LATE` when it is not there within `waitMs` (issue 729). Without `waitMs` it waits as
     * long as the token takes. A token that comes late is not lost: the next call of `getToken` gives it.
     */
    private tokenWithin = async (waitMs?: number): Promise<string | undefined | typeof TOKEN_LATE> => {
        if (!waitMs) {
            return this.getToken();
        }

        let timer: ReturnType<typeof setTimeout> | undefined;
        const late = new Promise<typeof TOKEN_LATE>((resolve) => {
            timer = setTimeout(() => resolve(TOKEN_LATE), waitMs);
        });

        try {
            return await Promise.race([this.getToken(), late]);
        } finally {
            clearTimeout(timer);
        }
    };

    /**
     * The token, or undefined when it is not there within `waitMs` (issue 729: the Finish screen of the set-up,
     * which sends the token to the backend). Without `waitMs` it waits as long as the token takes, as `getToken`.
     * A token that comes late is sent later by the ping, which sends the token of that moment: one time per app
     * process (500 ms after the first unlock or the Finish screen, not awaited) and at each refresh of the Events
     * list.
     */
    getTokenWithin = async (waitMs?: number): Promise<string | undefined> => {
        const token = await this.tokenWithin(waitMs);
        if (token === TOKEN_LATE) {
            this.logger.warn('getTokenWithin: no push token in time, the set-up goes on');
            return undefined;
        }
        return token;
    };

    /**
     * Check if we have right notification permissions && We are able to get the FCM token
     *
     * @param options.tokenWaitMs - the set-up screens (issue 729): wait at most this long for the token. The
     *   token can take minutes on a bad network, and a set-up screen must never wait for it. A token that is
     *   late counts as "permission there": the OS permission is what the listeners need, and the token is
     *   asked again when it is sent to the backend.
     * @returns {Promise<boolean>} - result of the check in boolean
     */
    checkPermission = async (options?: { tokenWaitMs?: number }): Promise<boolean> => {
        if (await this.hasNotificationPermission()) {
            const token = await this.tokenWithin(options?.tokenWaitMs);
            if (token === TOKEN_LATE) {
                this.logger.warn('checkPermission: no push token in time, the set-up goes on');
                return true;
            }
            return !!token;
        }
        return false;
    };

    /**
     * Request permission for notifications
     *
     * @param options.tokenWaitMs - as for `checkPermission`: the time starts after the answer of the user to
     *   the question of the OS, so the question itself has no time limit.
     * @returns {Promise<boolean>} - results of permission request
     */
    requestPermission = async (options?: { tokenWaitMs?: number }): Promise<boolean> => {
        try {
            if (!(await this.requestSystemNotificationPermission())) {
                return false;
            }
            const authStatus = await messaging().requestPermission();
            const enabled =
                authStatus === messaging.AuthorizationStatus.AUTHORIZED ||
                authStatus === messaging.AuthorizationStatus.PROVISIONAL;

            if (enabled) {
                const token = await this.tokenWithin(options?.tokenWaitMs);
                if (token === TOKEN_LATE) {
                    this.logger.warn('requestPermission: no push token in time, the set-up goes on');
                }
                if (token) {
                    this.onPermissionGranted();
                    return true;
                }
            }
            return false;
        } catch (error) {
            return false;
        }
    };

    /**
     * Create listeners for incoming notifications
     */
    createNotificationListeners = (): void => {
        messaging().onMessage(this.handleNotification);
        messaging().onNotificationOpenedApp(this.handleNotificationOpen);
    };

    /**
     * Fetch FCM token from firebase
     * @returns {Promise<string>} - firebase FCM token in string
     */
    getToken = async (): Promise<string | undefined> => {
        try {
            return await messaging().getToken();
        } catch (error) {
            this.logger.error('getToken', error);
            return undefined;
        }
    };

    /**
     * Get notification type or category
     *  - Types
     *    - SIGNTX: Sign Payloads
     *    - OPENXAPP: Opening xApp
     *    - TXPUSH: Opening transaction details
     * @param notification - FirebaseMessagingTypes.RemoteMessage
     * @returns {NotificationType}
     */
    getNotificationType = (notification: FirebaseMessagingTypes.RemoteMessage): NotificationType | undefined => {
        const category = get(notification, ['data', 'category']) as 'SIGNTX' | 'OPENXAPP' | 'TXPUSH';

        if (category === 'OPENXAPP') {
            const isDeeplink = get(notification, ['data', 'deeplink']) as string;
            if (isDeeplink && typeof isDeeplink === 'string' && isDeeplink.trim() !== '') {
                return NotificationType.Deeplink;
            }
        }

        switch (category) {
            case 'SIGNTX':
                return NotificationType.SignRequest;
            case 'OPENXAPP':
                return NotificationType.OpenXApp;
            case 'TXPUSH':
                return NotificationType.OpenTx;
            default:
                return undefined;
        }
    };

    /**
     * Check if this a sign request notification
     * @param notification - FirebaseMessagingTypes.RemoteMessage
     * @returns {boolean}
     */
    isSignRequest = (notification: FirebaseMessagingTypes.RemoteMessage): boolean => {
        return this.getNotificationType(notification) === NotificationType.SignRequest;
    };

    /**
     * Check if the app was launched by a push notification and handle
     */
    checkInitialNotification = () => {
        if (LocalNotificationModule.peekPendingStart) {
            this.readAndroidStarts().catch(error => this.logger.error('read pending Android intent', error));
        } else {
            this.readInitialNotification(INITIAL_NOTIFICATION_READS);
        }
    };

    /**
     * Android 15 and later: a tap on the group of the notifications of the app (the collapsed group; the
     * native side: PushNotificationDisplay). That tap is not about one message, so no request is opened:
     * the Events tab shows the list with the open requests. The reader calls this with the user in the
     * unlocked app, over the main screens.
     */
    private showOpenRequests = () => {
        Navigator.navigateToTab('Events');
        // (the list reads the open requests again)
        this.emit('signRequestUpdate');
    };

    /**
     * The native side gives one opened notification for each question. Two can wait there: the one
     * that started the app, and one that was tapped after it while the app was still locked. Ask
     * again until there is no other one (issue 728). One message is handled one time.
     */
    private readInitialNotification = (readsLeft: number) => {
        messaging()
            .getInitialNotification()
            .then((initialNotification) => {
                if (initialNotification && !isEqual(this.initialNotification, initialNotification)) {
                    this.initialNotification = initialNotification;
                    this.handleNotificationOpen(initialNotification);
                }
                if (initialNotification && readsLeft > 1) {
                    this.readInitialNotification(readsLeft - 1);
                    return;
                }
                // What started the app is read now. Android: the launch activity is told, so that a start
                // of the same task after the system ended the process does not give the same notification
                // (or link) a second time.
                LocalNotificationModule.startIntentRead?.();
            })
            .catch((error) => {
                this.logger.error('getInitialNotification', error);
            });
    };

    /**
     * Handle notifications within the app when app is running in foreground
     * @param message - FirebaseMessagingTypes.RemoteMessage
     */
    handleNotification = (message: FirebaseMessagingTypes.RemoteMessage) => {
        CrashReporter.breadcrumb(`push received ${this.getNotificationType(message) ?? 'unknown'}`);

        // complete the notification and show the notification if necessary
        const shouldShowNotification = NavigationService.getCurrentModal() !== AppScreens.Modal.ReviewTransaction;

        if (message.messageId) {
            LocalNotificationModule.complete(message.messageId, shouldShowNotification);
        }

        // if any sign request exist then emit the event, this is needed for refreshing the events list
        if (this.isSignRequest(message)) {
            this.emit('signRequestUpdate');
        }

        // update the badge count
        const badgeCount = Platform.select({
            ios: Number(get(message, ['notification', 'ios', 'badge'], 0)),
            android: Number(get(message, ['data', '_badge_count'], 0)),
            default: undefined,
        });

        this.updateBadge(badgeCount);
    };

    /**
     * Route user base different part of the app
     * @param screen - destination screen
     * @param passProps - passed props while routing
     * @param options - screen options
     * @param screenType - screen type
     */
    routeUser = async (
        screen: AppScreenKeys,
        passProps: any,
        options: any,
        screenType?: ComponentTypes,
        presentationDelayMs?: number,
        onRouteEnd?: () => void,
    ) => {
        const presentationDelay = presentationDelayMs ?? 10;
        // The work before this route (a request to the backend) took time: the app can be locked or
        // away now. The route closes and shows nothing then: it waits for the user in the unlocked app.
        if (!isUserInApp()) await whenUserInApp();
        const currentOverlay = NavigationService.getCurrentOverlay();
        const identifyInitially = hasTangemIdentifyExit();
        const presentationAt = Date.now() + presentationDelay;
        const interruptedAddToken = currentOverlay === AppScreens.Overlay.AddToken;
        const routeRoot = interruptedAddToken ? NavigationService.getCurrentRoot() : undefined;
        let rootChanged = false;
        let identify: ReturnType<typeof captureTangemIdentifyRoute> | undefined;
        const onRootChange = () => { rootChanged = true; };
        const releaseGuard = () => {
            if (interruptedAddToken) NavigationService.off('setRoot', onRootChange);
            identify?.release();
            // (every path of this route ends here: the screen was asked for, or the route gave up)
            onRouteEnd?.();
        };
        const canRoute = () => !interruptedAddToken || (!rootChanged &&
            NavigationService.getCurrentRoot() === routeRoot &&
            NavigationService.getCurrentOverlay() !== AppScreens.Overlay.Lock);
        if (interruptedAddToken) NavigationService.on('setRoot', onRootChange);

        try {
            // Delayed routes also record context before a new Identify can open.
            if (hasTangemIdentifyExit() || presentationDelay > 0) identify = captureTangemIdentifyRoute();
            if (currentOverlay && currentOverlay !== AppScreens.Overlay.Lock) {
                // by its id: the overlay that was there at the start of this route, not the newest one of now
                await Navigator.dismissOverlay(currentOverlay as AppScreenKeys);
            }
            if (identify?.needsPreparation() && !await identify.prepare()) {
                releaseGuard();
                return;
            }
            if (interruptedAddToken) {
                // Unmount cancels AddToken's pending Review. Its own native cleanup releases this lease.
                await Navigator.waitForModalReservation(AppScreens.Modal.ReviewTransaction);
                if (!canRoute()) {
                    releaseGuard();
                    return;
                }
            }

            const type = screenType ?? NavigationService.getComponentType(screen);
            if (type === ComponentTypes.Modal || type === ComponentTypes.Screen) {
                const present = async () => {
                    try {
                        // (the delay and the work above took time: the user in the unlocked app again)
                        if (!isUserInApp()) await whenUserInApp();
                        if (!identify && hasTangemIdentifyExit()) identify = captureTangemIdentifyRoute();
                        if (identify?.needsPreparation() && !await identify.prepare()) return;
                        if (!canRoute()) return;
                        if (type === ComponentTypes.Modal) Navigator.showModal(screen, passProps, options);
                        else Navigator.push(screen, passProps, options);
                    } finally {
                        releaseGuard();
                    }
                };
                const remainingDelay = identifyInitially
                    ? Math.max(0, presentationAt - Date.now()) : presentationDelay;
                if (remainingDelay > 0) {
                    setTimeout(() => {
                        present().catch((error) => {
                            Alert.alert(Localize.t('global.error'), error?.message);
                        });
                    }, remainingDelay);
                } else await present();
            } else releaseGuard();
        } catch (error) {
            releaseGuard();
            throw error;
        }
    };

    /**
     * Handle sign request notification
     * @param notification
     */
    handleSingRequest = async (notification: FirebaseMessagingTypes.RemoteMessage) => {
        // fetch payload UUID
        const payloadUUID = get(notification, ['data', 'payload']);

        // validate if valid payload UUID
        if (typeof payloadUUID !== 'string' || !StringTypeCheck.isValidUUID(payloadUUID)) {
            this.logger.warn('received invalid sign request notification', notification?.data);
            return;
        }

        // A request is asked from the backend only when its review can be shown: the backend takes
        // the question as "opened in the app". With a review on the screen, or another request of a
        // notification on its way to the screen, this one is not asked for: it stays in the Events
        // list, not opened.
        if (this.signRequestsOnTheirWay > 0 || !Navigator.canShowReview()) {
            this.logger.warn('a review is open or on its way: the sign request of this notification stays in the list');
            return;
        }

        this.signRequestsOnTheirWay += 1;
        let over = false;
        // from here until the review is asked for on the screen (or the route gave up, or the backend said no)
        const routeEnded = () => {
            if (over) return;
            over = true;
            this.signRequestsOnTheirWay -= 1;
        };

        await Payload.from(payloadUUID, PayloadOrigin.PUSH_NOTIFICATION)
            .then((payload) => {
                // show review transaction screen
                return this.routeUser(
                    AppScreens.Modal.ReviewTransaction,
                    {
                        payload,
                    },
                    { modalPresentationStyle: 'fullScreen' },
                    ComponentTypes.Modal,
                    undefined,
                    routeEnded,
                );
            })
            .catch((error) => {
                routeEnded();
                Alert.alert(Localize.t('global.error'), error?.message);
                this.logger.error('Cannot fetch payload from backend', payloadUUID);
            });
    };

    /**
     * Resolve account and network from a push payload using the TXPUSH field names
     * (`data.account`, `data.network`). Missing, invalid, or unknown values stay undefined
     * so callers can abort (tx) or skip the switch (xApp).
     */
    resolvePushAccountAndNetwork = (
        notification: FirebaseMessagingTypes.RemoteMessage,
    ): {
        address?: string;
        networkKey?: string;
        account?: AccountModel;
        network?: NetworkModel;
    } => {
        const address = get(notification, ['data', 'account']);
        const networkKeyRaw = get(notification, ['data', 'network']);
        const networkKey = typeof networkKeyRaw === 'string' && networkKeyRaw ? networkKeyRaw : undefined;

        const account =
            typeof address === 'string' && AccountLibUtils.isValidAddress(address)
                ? AccountRepository.findOne({ address })
                : undefined;

        const network = networkKey ? NetworkRepository.findOne({ key: networkKey }) : undefined;

        return {
            address: typeof address === 'string' ? address : undefined,
            networkKey,
            account,
            network,
        };
    };

    /**
     * Switch the app to the account/network on a push, when those fields are present
     * and resolve to a local account / known network. No-ops when already selected.
     * Unknown or missing values are skipped so the destination screen can still open.
     */
    applyPushAccountAndNetwork = async (
        notification: FirebaseMessagingTypes.RemoteMessage,
    ): Promise<{ account?: AccountModel; network?: NetworkModel }> => {
        // (the work before this took time: no change of the account or the network while the user is not
        // in the unlocked app)
        if (!isUserInApp()) await whenUserInApp();

        const { account, network } = this.resolvePushAccountAndNetwork(notification);

        if (account) {
            try {
                const currentAccount = CoreRepository.getDefaultAccount();
                if (!currentAccount || currentAccount.address !== account.address) {
                    CoreRepository.setDefaultAccount(account);
                }
            } catch (error) {
                this.logger.warn('unable to switch account for push', error);
            }
        }

        if (network) {
            try {
                const currentNetwork = NetworkService.getNetwork();
                // switchNetwork never resolves when the network is already selected
                if (!currentNetwork || currentNetwork.key !== network.key) {
                    await NetworkService.switchNetwork(network);
                }
            } catch (error) {
                this.logger.warn('unable to switch network for push', error);
            }
        }

        return { account, network };
    };

    /**
     * Handle opening xApp notification
     * @param notification
     */
    handleOpenXApp = async (notification: FirebaseMessagingTypes.RemoteMessage) => {
        const xappIdentifier = get(notification, ['data', 'xappIdentifier']);
        const xappTitle = get(notification, ['data', 'xappTitle']);

        // validate
        if (
            typeof xappIdentifier !== 'string' ||
            typeof xappTitle !== 'string' ||
            !StringTypeCheck.isValidXAppIdentifier(xappIdentifier)
        ) {
            return;
        }

        // same account/network fields as TXPUSH: switch when present and available
        const { account, network } = await this.applyPushAccountAndNetwork(notification);

        let delay = 0;

        // if already in xapp try to load the xApp from notification and close the current one
        if (NavigationService.getCurrentModal() === AppScreens.Modal.XAppBrowser) {
            // (the work above took time: the xApp of the user is closed only with the user in the app)
            if (!isUserInApp()) await whenUserInApp();
            await Navigator.dismissModal();
            // looks like a bug in navigation library, need to add a delay before showing the modal
            delay = 300;
        }

        setTimeout(() => {
            this.routeUser(
                AppScreens.Modal.XAppBrowser,
                {
                    identifier: xappIdentifier,
                    title: xappTitle,
                    origin: XAppOrigin.PUSH_NOTIFICATION,
                    originData: get(notification, 'data'),
                    ...(account ? { account } : {}),
                    ...(network ? { network } : {}),
                },
                {
                    modalTransitionStyle: OptionsModalTransitionStyle.coverVertical,
                    modalPresentationStyle: OptionsModalPresentationStyle.fullScreen,
                },
                ComponentTypes.Modal,
            );
        }, delay);
    };

    /**
     * Handle opening transaction details modal screen
     * @param notification
     */
    handleOpenTx = async (notification: FirebaseMessagingTypes.RemoteMessage) => {
        const hash = get(notification, ['data', 'tx']);
        const { address, networkKey, account, network } = this.resolvePushAccountAndNetwork(notification);

        // validate inputs
        if (
            typeof address !== 'string' ||
            typeof hash !== 'string' ||
            !AccountLibUtils.isValidAddress(address) ||
            !StringTypeCheck.isValidHash(hash)
        ) {
            return;
        }

        // check if account exist in the app
        if (!account) {
            // account is not present in the app, just return
            return;
        }

        // forced network, check if we support this network
        if (networkKey && !network) {
            // we couldn't find the network object, just return
            return;
        }

        let delay = 0;

        // if already in transaction details and modal then close it
        if (NavigationService.getCurrentModal() === AppScreens.Transaction.Details) {
            await Navigator.dismissModal();
            // looks like a bug in navigation library, need to add a delay before showing the modal
            delay = 300;
        }

        // if already in transaction details and screen then pop back
        if (NavigationService.getCurrentScreen() === AppScreens.Transaction.Details) {
            await Navigator.pop();
            // looks like a bug in navigation library, need to add a delay before showing the modal
            delay = 300;
        }

        setTimeout(() => {
            this.routeUser(AppScreens.Modal.TransactionLoader, { hash, account, network }, {}, ComponentTypes.Modal);
        }, delay);
    };

    /**
     * Handle notifications when app is open from the notification
     * @param notification
     */
    handleNotificationOpen = async (notification: FirebaseMessagingTypes.RemoteMessage) => {
        // check if we already handled this notification
        if (!notification || notification.messageId === this.lastOpenedMessageId) {
            return;
        }

        // assign last message id
        this.lastOpenedMessageId = notification.messageId;

        // An opened notification shows nothing and changes nothing (the default account, the network)
        // while the app is locked or away, or before the lock check of a return has passed: it waits
        // for the user in the unlocked app and is handled then, one time. Notifications that waited are
        // handled one after the other, in the order they came. (With the user in the app there is no
        // wait at all.)
        if (!isUserInApp()) {
            await this.opensInOrder(() => this.handleOpenNow(notification));
            return;
        }

        this.handleOpenNow(notification);
    };

    // the notifications that were opened while the user was not in the unlocked app
    private opensInOrder = waitingLine();

    /**
     * @returns the work of the notification that goes on after this call, if there is such work
     */
    private handleOpenNow = (notification: FirebaseMessagingTypes.RemoteMessage): Promise<void> | undefined => {
        CrashReporter.breadcrumb(`push opened ${this.getNotificationType(notification) ?? 'unknown'}`);

        const url = get(notification, ['data', 'deeplink']) as string;

        switch (this.getNotificationType(notification)) {
            case NotificationType.Deeplink:
                if (!StringTypeCheck.isValidURL(url)) {
                    break;
                }

                Linking.openURL(url).catch(() => {
                    // Do nothing
                });
                break;
            case NotificationType.SignRequest:
                return this.handleSingRequest(notification);
            case NotificationType.OpenXApp:
                return this.handleOpenXApp(notification);
            case NotificationType.OpenTx:
                return this.handleOpenTx(notification);
            default:
                break;
        }
        return undefined;
    };
}

export default new PushNotificationsService();
