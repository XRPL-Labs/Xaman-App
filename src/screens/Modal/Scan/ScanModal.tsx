/**
 * Scan Modal
 */

import React, { Component } from 'react';
import {
    AppState,
    View,
    ImageBackground,
    Text,
    Linking,
    BackHandler,
    NativeEventSubscription,
    Platform,
} from 'react-native';

import {
    Navigation,
    EventSubscription,
    OptionsModalPresentationStyle,
    OptionsModalTransitionStyle,
} from 'react-native-navigation';
import { StringTypeDetector, StringDecoder, StringType, XrplDestination, PayId } from 'xumm-string-decode';

import { StyleService, BackendService, NetworkService, LinkingService } from '@services';
import AuthenticationService, { LockStatus } from '@services/AuthenticationService';

import { AccountRepository, CoreRepository, NetworkRepository } from '@store/repositories';

import { AppScreens } from '@common/constants';

import { VibrateHapticFeedback, Prompt, Toast } from '@common/helpers/interface';
import { Announce } from '@common/helpers/accessibility';
import { AppScreenKeys, Navigator } from '@common/helpers/navigator';
import { Clipboard } from '@common/helpers/clipboard';
import CrashReporter from '@common/libs/crash';

import { NormalizeDestination } from '@common/utils/codec';
import { StringTypeCheck } from '@common/utils/string';

import { Payload, PayloadOrigin, XAppOrigin } from '@common/libs/payload';

import Localize from '@locale';

// components
import { Button, Spacer, Icon, LoadingIndicator } from '@components/General';

// style
import { AppStyles, AppColors } from '@theme';
import styles from './styles';

/* types ==================================================================== */
import { Props, State } from './types';
import CameraScanner from './CameraScanner';
import { isTrustedXamanUrl, isXamanTangemUrl } from './trustedUrl';
import { AccountSet, Invoke, TrustSet } from '@common/libs/ledger/transactions';
import { ReviewTransactionModalProps } from '../ReviewTransaction';

/* Component ==================================================================== */
class ScanModal extends Component<Props, State> {
    static screenName = AppScreens.Modal.Scan;

    private shouldRead: boolean;
    private screenVisible: boolean;
    private backHandler: NativeEventSubscription | undefined;
    private shouldReadTimeout: NodeJS.Timeout | undefined;
    private navigationListener?: EventSubscription;
    private mounted = false;
    private closing = false;
    private readGeneration = 0;
    private cameraActivityEpoch = 0;

    static options() {
        return {
            topBar: {
                visible: false,
            },
            statusBar: {
                style: 'light',
            },
        };
    }

    constructor(props: Props) {
        super(props);
        this.state = {
            isLoading: false,
            coreSettings: CoreRepository.getSettings(),
            torchEnabled: false,
            hasTorch: false,
            cameraVisible: false,
        };

        // flag to check if we need to read the QR
        this.shouldRead = true;

        // keep track of component visibility
        this.screenVisible = false;
    }

    componentDidMount() {
        this.mounted = true;
        AuthenticationService.on('lockStateChange', this.onAuthenticationChange);
        this.backHandler = BackHandler.addEventListener('hardwareBackPress', this.onClose);
        this.navigationListener = Navigation.events().bindComponent(this);
    }

    componentWillUnmount() {
        this.mounted = false;
        this.closing = true;
        this.screenVisible = false;
        this.shouldRead = false;
        this.readGeneration++;
        this.cameraActivityEpoch++;
        AuthenticationService.off('lockStateChange', this.onAuthenticationChange);
        if (this.backHandler) {
            this.backHandler.remove();
        }

        if (this.shouldReadTimeout) clearTimeout(this.shouldReadTimeout);

        if (this.navigationListener) {
            this.navigationListener.remove();
        }
    }

    componentDidAppear() {
        if (!this.mounted || this.closing) return;
        this.screenVisible = true;
        this.setState({ cameraVisible: !AuthenticationService.isLocked });
    }

    componentDidDisappear() {
        // disable qr code reading if component is not visible
        this.screenVisible = false;
        this.readGeneration++;
        this.cameraActivityEpoch++;
        if (this.mounted) this.setState({ cameraVisible: false });
    }

    /**
     * A dialog of the scanner. Its buttons start the reading again. When it goes with no button (the
     * app locks while it is open), the scanner reads again too: after the unlock.
     */
    prompt = (title: string, message: string, buttons: any[], options?: any) => {
        Prompt(title, message, buttons, {
            type: 'default',
            ...options,
            onDismiss: () => this.setShouldRead(true),
        });
    };

    setShouldRead = (value: boolean) => {
        this.shouldRead = value && this.mounted && !this.closing;
        if (!value) this.readGeneration++;
    };

    canUseCamera = (epoch?: number) => this.mounted && this.screenVisible && !this.closing &&
        !AuthenticationService.isLocked && (epoch === undefined || epoch === this.cameraActivityEpoch);

    onAuthenticationChange = (status: LockStatus) => {
        if (!this.mounted || this.closing) return;
        if (status === LockStatus.LOCKED) {
            // Invalidate work before React commits the paused camera view.
            this.readGeneration++;
            this.cameraActivityEpoch++;
            // (a dialog of the scanner that is open goes when the app locks: see `prompt`)
            const { isLoading } = this.state;
            if (isLoading) this.shouldRead = true;
            this.setState({ cameraVisible: false, torchEnabled: false, isLoading: false });
        } else if (status === LockStatus.UNLOCKED) {
            this.setState({ cameraVisible: this.screenVisible });
        }
    };

    canContinueRead = (generation: number) => !this.closing && !AuthenticationService.isLocked &&
        generation === this.readGeneration;

    routeUser = async (screen: AppScreenKeys, passProps?: any, options?: any) => {
        if (this.closing || AuthenticationService.isLocked) return;
        let interrupted = false;
        let queued = false;
        let released = false;
        const onLock = (status: LockStatus) => {
            if (status !== LockStatus.LOCKED) return;
            interrupted = true;
            released = true;
            AuthenticationService.off('lockStateChange', onLock);
        };
        const release = () => {
            if (released) return;
            released = true;
            AuthenticationService.off('lockStateChange', onLock);
        };
        const canRoute = () => !interrupted && !AuthenticationService.isLocked;
        AuthenticationService.on('lockStateChange', onLock);
        try {
            if (!canRoute()) return;
            // This route owns Scan's dismissal, including its normal unmount.
            await Navigator.dismissModal();
            if (!canRoute()) return;

            // go to the root, this is for fallback option
            try {
                await Navigator.popToRoot();
            } catch {
                // ignore
            }
            if (!canRoute()) return;

            setTimeout(() => {
                try {
                    if (!canRoute()) return;
                    if (screen.indexOf('modal.') !== -1) Navigator.showModal(screen, passProps, options);
                    else Navigator.push(screen, passProps, options);
                } finally {
                    release();
                }
            }, 10);
            queued = true;
        } finally {
            if (!queued) release();
        }
    };

    loadTranslation = (uuid: string) => {
        if (this.closing || AuthenticationService.isLocked) return;
        const generation = this.readGeneration;
        this.setState({
            isLoading: true,
        });

        BackendService.getTranslation(uuid)
            .then((res: any) => {
                if (!this.canContinueRead(generation)) return;
                const { meta, translation } = res;

                if (meta && meta.valid) {
                    // set the new local bundle
                    Localize.setLocaleBundle(meta.language, translation);
                    // re-render the app
                    Navigator.reRender();
                    // close scan modal
                    Navigator.dismissModal();
                } else {
                    this.prompt(
                        'Error',
                        'Unable to load the translations, the request is not valid!',
                        [{ text: 'OK', onPress: () => this.setShouldRead(true) }],
                        { cancelable: false, type: 'default' },
                    );
                }
            })
            .catch(() => {
                if (!this.canContinueRead(generation)) return;
                // ignore
                this.prompt(
                    'Error',
                    'Unable to load the translations, Please try again!',
                    [{ text: 'OK', onPress: () => this.setShouldRead(true) }],
                    { cancelable: false, type: 'default' },
                );
            })
            .finally(() => {
                if (!this.canContinueRead(generation)) return;
                this.setState({
                    isLoading: false,
                });
            });
    };

    handleTranslationBundle = async (uuid: string) => {
        // no uuid exist
        if (!uuid) {
            this.setShouldRead(true);
            return;
        }

        this.prompt(
            'Translation detected',
            'XUMM Translation Portal language file detected. Do you want to load it into the app?' +
                '(To revert to the default translation, force quit XUMM and start XUMM again)',
            [
                {
                    text: 'Cancel',
                    onPress: () => {
                        this.setShouldRead(true);
                    },
                },
                {
                    text: 'Do it',
                    onPress: () => {
                        this.loadTranslation(uuid);
                    },
                    style: 'default',
                },
            ],
            { cancelable: false, type: 'default' },
        );
    };

    handlePayloadReference = async (uuid: string) => {
        if (this.closing || AuthenticationService.isLocked) return;
        const generation = this.readGeneration;
        // double check if uuid is valid string
        if (!StringTypeCheck.isValidUUID(uuid)) {
            return;
        }

        this.setState({
            isLoading: true,
        });

        try {
            // fetch the payload
            const payload = await Payload.from(uuid, PayloadOrigin.QR);
            if (!this.canContinueRead(generation)) return;

            // review the transaction
            await this.routeUser(
                AppScreens.Modal.ReviewTransaction,
                {
                    payload,
                },
                { modalPresentationStyle: 'fullScreen' },
            );
        } catch (e: any) {
            if (!this.canContinueRead(generation)) return;
            this.prompt(
                Localize.t('global.error'),
                e.message,
                [{ text: 'OK', onPress: () => this.setShouldRead(true) }],
                { cancelable: false, type: 'default' },
            );
            this.setState({
                isLoading: false,
            });
        }
    };

    handleTransactionTemplate = (parsed: any) => {
        let errorMsg = Localize.t('scan.theQRIsNotWhatWeExpect');

        try {
            const str = Buffer.from(String(parsed?.jsonhex || ''), 'hex').toString('utf-8');
            const json = JSON.parse(str);

            // resolve the network this template is intended for, without NetworkID the template
            // targets XRPL networks (id <= 1024) as these cannot include NetworkID in txn
            let templateNetwork;

            if (typeof json?.NetworkID === 'undefined') {
                if (NetworkService.getNetwork().networkId > 1024) {
                    errorMsg = Localize.t('payload.payloadForceNetworkError');
                    throw new Error('Invalid network');
                }
            } else {
                templateNetwork = NetworkRepository.findOne({ networkId: json.NetworkID });

                if (!templateNetwork) {
                    errorMsg = Localize.t('payload.payloadForceNetworkError');
                    throw new Error('Invalid network');
                }

                // NetworkID is populated at signing time based on the connected network
                delete json.NetworkID;
            }

            if (json?.TransactionType === 'TrustSet') {
                // the template unaltered: sign() refuses a ledger field the review cannot show
                const payload = Payload.build(
                    { ...json },
                    Localize.t('asset.addingAssetReserveDescription', {
                        ownerReserve: NetworkService.getNetworkReserve().OwnerReserve,
                        nativeAsset: NetworkService.getNativeAsset(),
                    }),
                );

                if (templateNetwork) {
                    // review flow will offer switching if not connected to the declared network
                    payload.meta.force_network = templateNetwork.key;
                }

                this.setShouldRead(false);

                setTimeout(() => {
                    Navigator.showModal<ReviewTransactionModalProps<TrustSet>>(
                        AppScreens.Modal.ReviewTransaction,
                        {
                            payload,
                        },
                        { modalPresentationStyle: OptionsModalPresentationStyle.fullScreen },
                    );
                }, 800);

                this.onClose();

                return;
            }

            // AccountSet / Invoke templates: Debug/dev-client only AND developer
            // mode. Never ship this path in Release — a tricked user could enable
            // developer mode and scan a hostile QR.
            if (
                (json?.TransactionType === 'AccountSet' || json?.TransactionType === 'Invoke') &&
                __DEV__ &&
                CoreRepository.isDeveloperModeEnabled()
            ) {
                // the template unaltered: sign() refuses a ledger field the review cannot show
                const payload = Payload.build({ ...json });

                if (templateNetwork) {
                    payload.meta.force_network = templateNetwork.key;
                }

                this.setShouldRead(false);

                setTimeout(() => {
                    Navigator.showModal<ReviewTransactionModalProps<AccountSet | Invoke>>(
                        AppScreens.Modal.ReviewTransaction,
                        {
                            payload,
                        },
                        { modalPresentationStyle: OptionsModalPresentationStyle.fullScreen },
                    );
                }, 800);

                this.onClose();

                return;
            }
            
            throw new Error('Invalid transaction template');
        } catch (e) {
            //
        }

        this.prompt(
            Localize.t('global.error'),
            errorMsg,
            [{ text: 'OK', onPress: () => this.setShouldRead(true) }],
            {
                cancelable: false,
                type: 'default',
            },
        );
    };

    handleSignedTransaction = (txblob: string) => {
        // normalize input
        let cleanBlob = txblob;

        // Bithomp txBlob contains json
        try {
            const parsedBlob = JSON.parse(txblob);
            cleanBlob = parsedBlob.signedTransaction;
        } catch {
            // ignore
        }

        this.prompt(
            Localize.t('global.signedTransaction'),
            Localize.t('global.signedTransactionDetectedSubmit'),
            [
                {
                    text: Localize.t('global.cancel'),
                    onPress: () => {
                        this.setShouldRead(true);
                    },
                },
                {
                    text: Localize.t('global.submit'),
                    onPress: async () => {
                        await this.routeUser(
                            AppScreens.Modal.Submit,
                            {
                                txblob: cleanBlob,
                            },
                            { modalPresentationStyle: 'fullScreen' },
                        );
                    },
                    style: 'default',
                },
            ],
            { cancelable: false, type: 'default' },
        );
    };

    handleXrplDestination = async (destination: XrplDestination & PayId) => {
        // check if any account is configured
        const availableAccounts = AccountRepository.getSpendableAccounts();

        if (availableAccounts.length > 0) {
            // if it's payId do nothing
            if (destination.payId) {
                await this.routeUser(
                    AppScreens.Transaction.Payment,
                    {
                        scanResult: {
                            to: destination.payId,
                        },
                    },
                    {},
                );
                return;
            }

            let amount: any;

            // normal address scanned
            // try to decode X Address
            const { to, tag } = NormalizeDestination(destination);

            // unable to parse the address, probably not a valid address
            if (!to) {
                this.prompt(
                    Localize.t('global.warning'),
                    Localize.t('scan.invalidQRTryNewOneOrTryAgain'),
                    [{ text: 'OK', onPress: () => this.setShouldRead(true) }],
                    {
                        cancelable: false,
                        type: 'default',
                    },
                );
                return;
            }

            // if amount present as native pass the amount
            if (destination.amount && !destination.currency && StringTypeCheck.isValidAmount(destination.amount)) {
                amount = destination.amount;
            }

            // eslint-disable-next-line consistent-return
            const _continue = async () => {
                if (destination.amount) {
                    await Navigator.dismissModal();

                    // got to the root, this is for fallback option
                    try {
                        await Navigator.popToRoot();
                    } catch {
                        // ignore
                    }

                    return LinkingService.handleXrplDestination(destination);
                }

                await this.routeUser(
                    AppScreens.Transaction.Payment,
                    {
                        scanResult: {
                            to,
                            tag,
                        },
                        amount,
                    },
                    {},
                );
            };

            if (destination?.network) {
                const currentNetwork = NetworkService.getNetwork();
                if (destination.network !== currentNetwork?.key) {
                    const wantsNetwork = await NetworkRepository.findBy('key', destination.network.toUpperCase());
                    if (wantsNetwork?.[0]?.key) {
                        // eslint-disable-next-line consistent-return
                        return Navigator.showAlertModal({
                            type: 'warning',
                            title: Localize.t('global.switchNetwork'),
                            text: Localize.t('settings.disableDeveloperModeRevertNetworkWarning', {
                                currentNetwork: currentNetwork.name,
                                defaultNetwork: wantsNetwork[0].name,
                            }),
                            buttons: [
                                {
                                    text: Localize.t('global.cancel'),
                                    type: 'dismiss',
                                    light: true,
                                    onPress: () => this.setShouldRead(true),
                                },
                                {
                                    text: Localize.t('global.continue'),
                                    onPress: async () => {
                                        // console.log('switchnetwork, then request');
                                        await NetworkService.switchNetwork(wantsNetwork[0]);
                                        requestAnimationFrame(() => {
                                            _continue();
                                        });
                                    },
                                    type: 'continue',
                                    light: false,
                                },
                            ],
                        });
                    }
                }
            }

            _continue();
        } else {
            this.prompt(
                Localize.t('global.error'),
                Localize.t('global.noSpendableAccountIsAvailableForSendingPayment'),
                [{ text: 'OK', onPress: () => this.setShouldRead(true) }],
                { cancelable: false, type: 'default' },
            );
        }
    };

    handleXAPPLink = (content: string, parsed: { xapp: string; path: string; params: any }) => {
        this.routeUser(
            AppScreens.Modal.XAppBrowser,
            {
                identifier: parsed.xapp,
                origin: XAppOrigin.QR,
                originData: { content },
                path: parsed.path,
                params: parsed.params,
            },
            {
                modalTransitionStyle: OptionsModalTransitionStyle.coverVertical,
                modalPresentationStyle: OptionsModalPresentationStyle.fullScreen,
            },
        );
    };

    handleAlternativeSeedCodec = (parsed: {
        name: string;
        alphabet: string | boolean;
        params?: Record<string, unknown>;
    }) => {
        const { alphabet } = parsed;
        if (alphabet) {
            this.routeUser(
                AppScreens.Account.Import,
                {
                    alternativeSeedAlphabet: parsed,
                },
                {},
            );
        } else {
            this.handleUndetectedType();
        }
    };

    handleXummFeature = (parsed: { feature: string; type: string; params?: Record<string, string> }) => {
        const { feature, type } = parsed;

        // Feature: allow import of Secret Numbers without Checksum
        if (feature === 'secret' && type === 'offline-secret-numbers') {
            this.prompt(
                Localize.t('global.warning'),
                Localize.t('account.importSecretWithoutChecksumWarning'),
                [
                    {
                        text: Localize.t('global.cancel'),
                        onPress: () => this.setShouldRead(true),
                    },
                    {
                        text: Localize.t('global.continue'),
                        style: 'destructive',
                        onPress: () => {
                            this.routeUser(
                                AppScreens.Account.Import,
                                {
                                    importOfflineSecretNumber: true,
                                },
                                {},
                            );
                        },
                    },
                ],
                { type: 'default' },
            );
        }
    };

    handleUndetectedType = (content?: string, clipboard?: boolean) => {
        // some users scan QR on tangem card, navigate them to the account add screen
        if (content && isXamanTangemUrl(content)) {
            this.routeUser(AppScreens.Account.Add, {});
            return;
        }

        // Knowledge Base / site QRs: match hostname, not a URL prefix
        // (https://xaman.app.evil.example/ must not pass)
        if (content && isTrustedXamanUrl(content) && StringTypeCheck.isValidURL(content)) {
            Linking.openURL(content).catch(() => {
                // the system has nothing that opens the address: say so (the scanner is closed by then)
                Toast(Localize.t('global.cannotOpenLink'));
            });
            // The browser has the page now. The scanner closes, as after each other read that leaves it:
            // before, it stayed open and did not read again (no answer from the camera or the clipboard).
            this.onClose();
            return;
        }

        // show error message base on origin
        this.prompt(
            Localize.t('global.warning'),
            clipboard
                ? Localize.t('scan.invalidClipboardDateTryNewOneOrTryAgain')
                : Localize.t('scan.invalidQRTryNewOneOrTryAgain'),
            [{ text: 'OK', onPress: () => this.setShouldRead(true) }],
            {
                cancelable: false,
                type: 'default',
            },
        );
    };

    handle = (content: string, clipboard?: boolean) => {
        const { onRead, type, fallback, blackList } = this.props;

        const detected = new StringTypeDetector(content);

        // normalize detected type
        let detectedType = detected.getType();

        if (detectedType === StringType.PayId) {
            detectedType = StringType.XrplDestination;
        }

        // the type only: scanned content can be a secret
        CrashReporter.breadcrumb(`scan ${detectedType}${clipboard ? ' (clipboard)' : ''}`);

        // if any black list defined check in the list
        if (!type && typeof onRead === 'function' && blackList) {
            if (blackList.indexOf(detectedType) === -1) {
                Navigator.dismissModal();
                onRead(content);
            } else {
                // a type that the caller does not take. The camera reads on without a word (the code
                // stays in view); a tap on the clipboard button gets an answer.
                if (clipboard) Toast(Localize.t('scan.theClipboardDataIsNotWhatWeExpect'));
                // enable reading after 1 sec
                this.shouldReadTimeout = setTimeout(() => {
                    this.setShouldRead(true);
                }, 1000);
            }
            return;
        }

        // just return scanned content
        if (!type && typeof onRead === 'function') {
            Navigator.dismissModal();
            onRead(content);
            return;
        }

        const parsed = new StringDecoder(detected).getAny();

        // the other component wants to handle the decoded content
        if (detectedType === type && typeof onRead === 'function') {
            onRead(parsed);
            Navigator.dismissModal();
            return;
        }

        // fallback is not set
        // this is not the type we expected
        if (type && !fallback) {
            let message;

            switch (+type) {
                case StringType.XrplDestination:
                    message = clipboard
                        ? Localize.t('scan.theClipboardDataIsNotContainXamanPayload')
                        : Localize.t('scan.scannedQRIsNotAccountAddress', {
                              nativeAsset: NetworkService.getNativeAsset(),
                          });
                    break;
                case StringType.XummPayloadReference:
                    message = clipboard
                        ? Localize.t('scan.theClipboardDataIsNotContainAccountAddress', {
                              nativeAsset: NetworkService.getNativeAsset(),
                          })
                        : Localize.t('scan.scannedQRIsNotXamanPayload');
                    break;
                default:
                    message = clipboard
                        ? Localize.t('scan.theClipboardDataIsNotWhatWeExpect')
                        : Localize.t('scan.theQRIsNotWhatWeExpect');
            }

            this.prompt(
                Localize.t('global.error'),
                message,
                [{ text: 'OK', onPress: () => this.setShouldRead(true) }],
                { cancelable: false, type: 'default' },
            );
            return;
        }

        switch (detected.getType()) {
            case StringType.XummPayloadReference:
                this.handlePayloadReference(parsed.uuid);
                break;
            case StringType.XrplSignedTransaction:
                this.handleSignedTransaction(parsed.txblob);
                break;
            case StringType.XrplTransactionTemplate:
                this.handleTransactionTemplate(parsed);
                break;
            case StringType.XrplDestination:
            case StringType.PayId:
                this.handleXrplDestination(parsed);
                break;
            case StringType.XummTranslation:
                this.handleTranslationBundle(parsed.uuid);
                break;
            case StringType.XummXapp:
                this.handleXAPPLink(content, parsed);
                break;
            case StringType.XrplAltFamilySeedAlphabet:
                this.handleAlternativeSeedCodec(parsed);
                break;
            case StringType.XummFeature:
                this.handleXummFeature(parsed);
                break;
            default:
                this.handleUndetectedType(content, clipboard);
                break;
        }
    };

    onReadCode = (data: string) => {
        const { coreSettings } = this.state;

        if (data) {
            // return if we don't need to read again
            if (!this.shouldRead || !this.canUseCamera() || AppState.currentState !== 'active') return;

            // should not read anymore until we decide about detect value
            this.setShouldRead(false);

            // vibrate
            if (coreSettings.hapticFeedback) {
                VibrateHapticFeedback('impactLight');
            }

            // screen readers: the code was read; never what it says (it can be a secret)
            Announce(Localize.t('accessibility.qrCodeScanned'));

            // handle the content
            this.handle(data);
        }
    };

    /**
     * iOS asks "Allow Paste" in a system dialog. The app is 'inactive' while that dialog is open, and
     * the reply of the clipboard can reach us before the app is active again: without this wait the
     * reply was dropped and the tap got no answer at all. The wait is short, and only for 'inactive':
     * a reply for an app that went to the background is still of no use.
     */
    waitUntilAppIsActive = (timeoutMs = 2000) =>
        new Promise<void>((resolve) => {
            if (AppState.currentState !== 'inactive') {
                resolve();
                return;
            }
            let done = false;
            let timer: ReturnType<typeof setTimeout> | undefined;
            let subscription: { remove: () => void } | undefined;
            const finish = () => {
                if (done) return;
                done = true;
                if (timer) clearTimeout(timer);
                if (subscription) subscription.remove();
                resolve();
            };
            subscription = AppState.addEventListener('change', (state) => {
                if (state !== 'inactive') finish();
            });
            timer = setTimeout(finish, timeoutMs);
        });

    checkClipboardContent = async () => {
        if (!this.canUseCamera() || !this.shouldRead) return;
        const generation = this.readGeneration;
        let clipboardContent = '';
        try {
            clipboardContent = await Clipboard.getString();
        } catch {
            // no access to the clipboard: the same answer as for an empty one, below
        }

        // Android: a clipboard item without text (a picture) comes from the native side as the text "null".
        // That is an empty clipboard for us: the same answer as for an empty one, below.
        if (Platform.OS === 'android' && clipboardContent === 'null') clipboardContent = '';

        // the system question about the paste can still be on its way out (iOS)
        await this.waitUntilAppIsActive();

        // the reply came too late (the scanner closed, the app locked, another read started)
        if (!this.canUseCamera() || !this.shouldRead ||
            generation !== this.readGeneration || AppState.currentState !== 'active') return;

        // nothing to import: tell the user, a tap on the button must not end without an answer.
        // The scanner reads on: the user can copy something and tap again.
        if (typeof clipboardContent !== 'string' || !clipboardContent.trim()) {
            Toast(Localize.t('scan.clipboardHasNothingToImport'));
            return;
        }

        // should not read anymore until we decide about detect value
        this.setShouldRead(false);

        // handle the content
        this.handle(clipboardContent, true);
    };

    onHasTorchChange = (hasTorch: boolean) => {
        this.setState((state) => {
            if (state.hasTorch === hasTorch) {
                return null;
            }
            return {
                hasTorch,
                torchEnabled: hasTorch ? state.torchEnabled : false,
            };
        });
    };

    toggleTorch = () => {
        const { hasTorch, torchEnabled } = this.state;
        if (!hasTorch) {
            return;
        }
        this.setState({ torchEnabled: !torchEnabled });
    };

    onClose = () => {
        const { onClose } = this.props;
        // Native QR and clipboard replies can arrive before dismissal completes.
        this.closing = true;
        this.screenVisible = false;
        this.setShouldRead(false);
        if (this.shouldReadTimeout) clearTimeout(this.shouldReadTimeout);
        if (this.mounted) this.setState({ cameraVisible: false, torchEnabled: false });

        // close scan modal
        Navigator.dismissModal();

        // call callback function
        if (typeof onClose === 'function') {
            onClose();
        }

        return true;
    };

    renderCameraUnavailable = (retry: () => void) => {
        return (
            <ImageBackground
                testID="scan-camera-unavailable-view"
                resizeMode="cover"
                source={
                    StyleService.getImageIfLightModeIfDarkMode('BackgroundShapesLight', 'BackgroundShapes')
                }
                style={[AppStyles.container, AppStyles.paddingSml]}
            >
                <View style={[AppStyles.flex1, AppStyles.centerContent]}>
                    <Icon name="IconCamera" size={150} style={styles.scanIconTransparent} />
                </View>
                <View style={[AppStyles.flex1, AppStyles.centerAligned, AppStyles.stretchSelf]}>
                    <Text style={[AppStyles.p, AppStyles.bold, AppStyles.textCenterAligned]}>
                        {Localize.t('global.cameraPreviewUnavailable')}
                    </Text>
                    <Spacer />
                    <Text style={[AppStyles.subtext, AppStyles.bold, AppStyles.textCenterAligned]}>
                        {Localize.t('global.cameraPreviewUnavailableHint')}
                    </Text>
                    <Spacer size={50} />
                    <Button
                        testID="scan-camera-retry-button"
                        style={{ backgroundColor: AppColors.green }}
                        label={Localize.t('global.tryAgain')}
                        onPress={retry}
                        icon="IconCheck"
                    />
                    <Spacer size={15} />
                    <Button
                        secondary
                        testID="scan-camera-unavailable-close-button"
                        label={Localize.t('global.close')}
                        onPress={this.onClose}
                        icon="IconX"
                    />
                </View>
            </ImageBackground>
        );
    };

    renderNotAuthorizedView = (requestPermission: () => void, settingsRequired: boolean, requesting: boolean) => {
        return (
            <ImageBackground
                testID="scan-camera-permission-view"
                resizeMode="cover"
                source={
                    StyleService.getImageIfLightModeIfDarkMode('BackgroundShapesLight', 'BackgroundShapes')
                }
                style={[AppStyles.container, AppStyles.paddingSml]}
            >
                <View style={[AppStyles.flex1, AppStyles.centerContent]}>
                    <Icon name="IconCamera" size={150} style={styles.scanIconTransparent} />
                </View>
                <View style={[AppStyles.flex1, AppStyles.centerAligned, AppStyles.stretchSelf]}>
                    <Text style={[AppStyles.p, AppStyles.bold]}>
                        {Localize.t('global.needPermissionToAccessCamera')}
                    </Text>
                    <Spacer />
                    <Text style={[AppStyles.subtext, AppStyles.bold]}>
                        {Localize.t('global.pleaseApproveCameraPermission')}
                    </Text>
                    <Spacer size={50} />
                    <Button
                        secondary
                        testID="scan-permission-close-button"
                        label={Localize.t('global.close')}
                        onPress={this.onClose}
                        style={{ backgroundColor: AppColors.silver }}
                        icon="IconX"
                    />
                    <Spacer size={15} />
                    <Button
                        testID="scan-permission-approve-button"
                        style={{ backgroundColor: AppColors.green }}
                        label={Localize.t(settingsRequired ? 'global.settings' : 'global.approvePermissions')}
                        isDisabled={requesting}
                        isLoading={requesting}
                        onPress={requestPermission}
                        icon="IconCheck"
                    />
                </View>
            </ImageBackground>
        );
    };

    render() {
        const { type } = this.props;
        const { isLoading, torchEnabled, hasTorch, cameraVisible } = this.state;

        let description;

        switch (type) {
            case StringType.XrplDestination:
                description = Localize.t('scan.pleaseScanAccountAddress', {
                    nativeAsset: NetworkService.getNativeAsset(),
                });
                break;
            default:
                description = '';
                break;
        }

        if (isLoading) {
            return (
                <ImageBackground
                    testID="scan-loading-view"
                    resizeMode="cover"
                    source={
                        StyleService.getImageIfLightModeIfDarkMode('BackgroundShapesLight', 'BackgroundShapes')
                    }
                    style={[AppStyles.container, AppStyles.paddingSml]}
                >
                    <View style={[AppStyles.flex1, AppStyles.centerContent]}>
                        <LoadingIndicator size="large" />
                        <Spacer />
                        <Text style={[AppStyles.p, AppStyles.textCenterAligned]}>
                            {Localize.t('global.pleaseWait')}
                        </Text>
                    </View>
                </ImageBackground>
            );
        }

        return (
            <View testID="scan-modal" style={styles.container}>
                <CameraScanner
                    onRead={this.onReadCode}
                    visible={cameraVisible && !AuthenticationService.isLocked}
                    canUseCamera={this.canUseCamera}
                    activityEpoch={this.cameraActivityEpoch}
                    renderNotAuthorized={this.renderNotAuthorizedView}
                    renderUnavailable={this.renderCameraUnavailable}
                    torchEnabled={torchEnabled}
                    onHasTorchChange={this.onHasTorchChange}
                >
                    <View style={styles.rectangleContainer}>
                        <View style={styles.topLeft} />
                        <View style={styles.topRight} />
                        <View style={styles.bottomLeft} />
                        <View style={styles.bottomRight} />
                    </View>
                    {
                        description && description !== '' && (
                            <View style={[AppStyles.centerSelf, styles.tip]}>
                                <Text numberOfLines={1} style={[AppStyles.p, AppStyles.colorWhite]}>
                                    {description}
                                </Text>
                            </View>
                        )
                    }
                    <Spacer size={20} />
                    <View style={AppStyles.centerSelf}>
                        {hasTorch && (
                            <>
                                <Button
                                    numberOfLines={1}
                                    testID="scan-flashlight-button"
                                    onPress={this.toggleTorch}
                                    label={
                                        torchEnabled
                                            ? Localize.t('scan.flashlightOn')
                                            : Localize.t('scan.flashlightOff')
                                    }
                                    icon="IconStar"
                                    secondary={!torchEnabled}
                                    roundedMini
                                    style={[AppStyles.paddingHorizontal]}
                                />
                                <Spacer size={15} />
                            </>
                        )}
                        <Button
                            numberOfLines={1}
                            testID="scan-clipboard-button"
                            onPress={this.checkClipboardContent}
                            label={Localize.t('scan.importFromClipboard')}
                            // icon="IconClipboard"
                            secondary
                            roundedMini
                            style={[
                                AppStyles.paddingHorizontal,
                            ]}
                        />
                        <Spacer size={15} />
                        <Button
                            numberOfLines={1}
                            testID="scan-close-button"
                            activeOpacity={0.9}
                            label={Localize.t('global.close')}
                            onPress={this.onClose}
                            icon="IconX"
                            style={[
                                styles.close,
                                AppStyles.paddingHorizontal,
                            ]}
                        />
                    </View>
                </CameraScanner>
            </View>
        );
    }
}

/* Export Component ==================================================================== */
export default ScanModal;
