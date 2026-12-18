/**
 * Home Screen
 */

import { find, has } from 'lodash';

import React, { Component, Fragment, ComponentType } from 'react';
import {
    View,
    Text,
    Image,
    ImageBackground,
    InteractionManager,
    Alert,
    ViewProps,
    ImageBackgroundProps,
    AccessibilityInfo,
    LayoutAnimation,
} from 'react-native';

import {
    Navigation,
    EventSubscription,
    OptionsModalPresentationStyle,
    OptionsModalTransitionStyle,
} from 'react-native-navigation';
import { AccountService, BackendService, LoggerService, StyleService } from '@services';
import NetworkService from '@services/NetworkService';
import NightPrint, { lightChevron, PrintOnCard } from '@components/Modules/NightPrint/NightPrint';
import { PICKER_ROWS, prefetchAccountPrints } from '@components/Modules/NightPrint/prefetch';
import { accountIconsEnabled, subscribeAccountIcons } from '@components/Modules/NightPrint/preference';
import { HomeWarningBanner } from '@components/Modules/HomeWarningBanner';
import { showTangemBackupWarning, tangemBackupWarningNamesNetwork } from '@common/utils/tangemBackup';
import { getDegenInfo } from '@common/utils/degenSecret';
import DegenSecrets from '@common/libs/degenSecrets';

import { AccountRepository, CoreRepository } from '@store/repositories';
import { AccountModel, CoreModel, NetworkModel } from '@store/models';

import { XAppOrigin } from '@common/libs/payload';

import { AppScreens, AppConfig } from '@common/constants';

import { XAppBrowserModalProps } from '@screens/Modal/XAppBrowser';

import { glassTabBarClearance } from '@common/helpers/glassTabBar';
import { Navigator } from '@common/helpers/navigator';
import { Prompt, Toast } from '@common/helpers/interface';

import Preferences from '@common/libs/preferences';

import RNTangemSdk, { EventCallback } from 'tangem-sdk-react-native';

import { Button, Spacer, RaisedButton, LoadingIndicator } from '@components/General';
import {
    MonetizationElement,
    NetworkSwitchButton,
    AccountSwitchElement,
    InactiveAccount,
    AssetsList,
} from '@components/Modules';

import Localize from '@locale';

import { SendViewProps } from '@screens/Send';
import { AccountAddViewProps } from '@screens/Account/Add';
import { ShareAccountOverlayProps } from '@screens/Overlay/ShareAccount';
import { AuthenticateOverlayProps } from '@screens/Overlay/Authenticate';

import { AppStyles } from '@theme';
import styles from './styles';
import NodeConnection from './NodeConnection';
import { shouldApplyAccountUpdate } from './accountUpdateGuard';
import onboardingStyles from '../Onboarding/styles';
import { AccountGenerateViewProps } from '@screens/Account/Add/Generate';
import { AccountImportViewProps } from '@screens/Account/Add/Import';

/* types ==================================================================== */
export interface Props {
    timestamp: number;
}

export interface State {
    account: AccountModel;
    isSpendable: boolean;
    isSignable: boolean;
    selectedNetwork: NetworkModel;
    developerMode: boolean;
    discreetMode: boolean;
    // "Simplicity UI" (issue 745): `undefined` while loading, then always `false`
    experimentalUI?: false;
    NFCSupported: boolean;
    NFCEnabled: boolean;
    hapticFeedback: boolean;
    hideTopElements: boolean;
    lightChevron?: boolean;
    accountIcons: boolean;
}

/* Component ==================================================================== */
class HomeView extends Component<Props, State> {
    static screenName = AppScreens.TabBar.Home;

    private navigationListener: EventSubscription | undefined;
    private nfcChangeListener?: EventSubscription;
    private live = false;
    private readonly visibleAccounts = AccountRepository.getAccounts({ hidden: false });
    private cancelPrints?: () => void;
    private unsubscribeIcons?: () => void;
    private reduceMotion = true;
    private motionRevision = 0;
    private motionListener?: ReturnType<typeof AccessibilityInfo.addEventListener>;
    private requestedHeaderHidden = false;
    private headerTransition = 0;
    private headerTransitionActive = false;
    private headerCompletions: Array<() => void> = [];

    static options() {
        return { topBar: { visible: false } };
    }

    constructor(props: Props) {
        super(props);

        const coreSettings = CoreRepository.getSettings();

        this.state = {
            NFCSupported: false,
            NFCEnabled: false,
            account: coreSettings.account,
            isSpendable: false,
            isSignable: false,
            selectedNetwork: coreSettings.network,
            developerMode: coreSettings.developerMode,
            discreetMode: coreSettings.discreetMode,
            experimentalUI: undefined,
            hapticFeedback: coreSettings.hapticFeedback,
            hideTopElements: false,
            accountIcons: accountIconsEnabled(),
        };
    }

    componentDidMount() {
        this.live = true;
        this.unsubscribeIcons = subscribeAccountIcons(() => {
            this.cancelPrints?.();
            this.setState({ accountIcons: accountIconsEnabled(), lightChevron: undefined });
        });
        this.motionListener = AccessibilityInfo.addEventListener('reduceMotionChanged', this.onReduceMotionChange);
        const revision = this.motionRevision;
        AccessibilityInfo.isReduceMotionEnabled().then(enabled => {
            if (this.live && revision === this.motionRevision) this.reduceMotion = enabled;
        }).catch(() => { /* Keep motion disabled if the accessibility setting is unavailable. */ });
        // update UI on accounts update
        AccountRepository.on('accountUpdate', this.onAccountUpdate);
        // update discreetMode and developerMode on change
        CoreRepository.on('updateSettings', this.onCoreSettingsUpdate);

        // listen for screen appear event
        this.navigationListener = Navigation.events().bindComponent(this);

        // update account status
        InteractionManager.runAfterInteractions(this.updateAccountStatus);

        // "Simplicity UI" is off for everybody (issue 745): the stored value is not used, also not a
        // stored 'true'. The read stays, so that `experimentalUI` goes from `undefined` (loading) to `false`
        // at the same moment as before.
        const simplicityOff = () => {
            this.setState({
                experimentalUI: false,
            });
        };
        Preferences.get(Preferences.keys.EXPERIMENTAL_SIMPLICITY_UI).then(simplicityOff).catch(simplicityOff);


        InteractionManager.runAfterInteractions(() => {
            this.nfcChangeListener = RNTangemSdk.addListener('NFCStateChange', this.onNFCStateChange);
            // on NFC state change (Android)

            // get current NFC status
            RNTangemSdk.getNFCStatus().then((status) => {
                const { support, enabled } = status;

                this.setState({
                    NFCSupported: support,
                    NFCEnabled: enabled,
                });
            });
        });
    }

    onNFCStateChange = ({ enabled }: EventCallback) => {
        this.setState({
            NFCEnabled: enabled,
        });
    };

    componentWillUnmount() {
        this.live = false;
        this.unsubscribeIcons?.();
        this.cancelPrints?.();
        this.headerTransition++;
        this.headerCompletions = [];
        this.motionListener?.remove();
        // remove listeners
        if (this.navigationListener) {
            this.navigationListener.remove();
        }

        AccountRepository.off('accountUpdate', this.onAccountUpdate);
        CoreRepository.off('updateSettings', this.onCoreSettingsUpdate);

        if (this.nfcChangeListener) {
            this.nfcChangeListener.remove();
        }

        RNTangemSdk.stopSession().catch(() => {
            // ignore
        });
    }

    componentDidAppear() {
        const { account, discreetMode } = this.state;
        this.cancelPrints?.();
        if (accountIconsEnabled() && !discreetMode && this.visibleAccounts.length > 1) {
            this.cancelPrints = prefetchAccountPrints(this.visibleAccounts.sorted([['order', false]]), PICKER_ROWS);
        }

        InteractionManager.runAfterInteractions(() => {
            // Update account details when component didAppear and Socket is connected
            if (account?.isValid() && NetworkService.isConnected()) {
                // only update current account details
                AccountService.updateAccountsDetails([account.address]);
            }
        });
    }

    componentDidDisappear() {
        this.cancelPrints?.();
        this.cancelHeaderTransition();
    }

    /*
        Handle events when something in CoreSettings has been changed
        Monitoring `discreetMode`, `developerMode`, `defaultNode` changes
     */
    onCoreSettingsUpdate = (coreSettings: CoreModel, changes: Partial<CoreModel>) => {
        const { discreetMode } = this.state;
        if (has(changes, 'account') || has(changes, 'network')) this.cancelHeaderTransition();

        // default account changed
        if (has(changes, 'account')) {
            this.setState(
                {
                    account: coreSettings.account,
                },
                // when default account changed update account status
                this.updateAccountStatus,
            );
        }

        // default discreetMode has changed
        if (has(changes, 'discreetMode') && discreetMode !== changes.discreetMode) {
            if (coreSettings.discreetMode) this.cancelPrints?.();
            this.setState({
                discreetMode: coreSettings.discreetMode,
            });
        }

        // developer mode or default node has been changed
        if (has(changes, 'developerMode') || has(changes, 'network')) {
            this.setState(
                {
                    developerMode: coreSettings.developerMode,
                    selectedNetwork: coreSettings.network,
                },
                this.updateAccountStatus,
            );
        }
    };

    onAccountUpdate = (updatedAccount: AccountModel) => {
        const { account } = this.state;

        if (shouldApplyAccountUpdate(updatedAccount, account)) {
            // update the UI
            this.setState(
                {
                    account: updatedAccount,
                },
                // when account balance changed update spendable accounts
                this.updateAccountStatus,
            );
        }
    };

    updateAccountStatus = () => {
        const { account } = this.state;

        if (account?.isValid()) {
            const spendableAccounts = AccountRepository.getSpendableAccounts();
            const isSignable = AccountRepository.isSignable(account);

            this.setState({
                account,
                isSignable,
                isSpendable: !!find(spendableAccounts, { address: account.address }),
            });
        }
    };

    showExchangeAccountAlert = () => {
        Alert.alert(Localize.t('global.warning'), Localize.t('home.exchangeAccountReadonlyExplain'));
    };

    onShowAccountQRPress = () => {
        const { isSignable } = this.state;

        if (isSignable) {
            this.showShareOverlay();
        } else {
            Prompt(
                Localize.t('global.warning'),
                Localize.t('home.shareReadonlyAccountWarning'),
                [
                    {
                        text: Localize.t('home.exchangeAccount'),
                        style: 'destructive',
                        onPress: this.showExchangeAccountAlert,
                    },
                    {
                        text: Localize.t('home.iOwnTheKeys'),
                        onPress: this.showShareOverlay,
                    },
                ],
                { type: 'default' },
            );
        }
    };

    showShareOverlay = () => {
        const { account } = this.state;

        if (account) {
            setTimeout(() => BackendService.action('receivebtn'), 1000);
            Navigator.showOverlay<ShareAccountOverlayProps>(AppScreens.Overlay.ShareAccount, { account });
        }
    };

    pushSendScreen = () => {
        Navigator.push<SendViewProps>(AppScreens.Transaction.Payment, {});
        setTimeout(() => BackendService.action('sendbtn'), 1000);
    };

    pushSwapScreen = () => {
        setTimeout(() => BackendService.action('swapbtn'), 1000);
        Navigator.showModal<XAppBrowserModalProps>(
            AppScreens.Modal.XAppBrowser,
            {
                identifier: AppConfig.xappIdentifiers.swap,
                noSwitching: true,
                altHeader: {
                    left: {
                        icon: 'IconChevronLeft',
                        onPress: 'onClose',
                    },
                    center: {
                        text: Localize.t('global.swap'),
                        showNetworkLabel: true,
                    },
                    right: {
                        icon: 'IconTabBarSettingsSelected',
                        iconSize: 25,
                        onPress: 'navigateTo',
                        onPressOptions: {
                            xApp: AppConfig.xappIdentifiers.swap,
                            pickSwapper: true,
                        },
                    },
                },
                origin: XAppOrigin.XUMM,
            },
            {
                modalTransitionStyle: OptionsModalTransitionStyle.coverVertical,
                modalPresentationStyle: OptionsModalPresentationStyle.overFullScreen,
            },
        );
    };

    pushTokenScreen = () => {
        setTimeout(() => BackendService.action('addtokenbtn'), 1000);
        Navigator.showModal<XAppBrowserModalProps>(
            AppScreens.Modal.XAppBrowser,
            {
                identifier: AppConfig.xappIdentifiers.tokens,
                noSwitching: true,
                altHeader: {
                    right: {
                        icon: 'IconX',
                        onPress: 'onClose',
                    },
                    center: {
                        text: Localize.t('global.assets'),
                        showNetworkLabel: true,
                    },
                },
                origin: XAppOrigin.XUMM,
            },
            {
                modalTransitionStyle: OptionsModalTransitionStyle.coverVertical,
                modalPresentationStyle: OptionsModalPresentationStyle.overFullScreen,
            },
        );
    };

    onAddAccountPress = () => {
        Navigator.push<AccountAddViewProps>(AppScreens.Account.Add, {});
    };

    onCreateAccountPress = () => {
        Navigator.push<AccountGenerateViewProps>(AppScreens.Account.Generate, {});
    };

    onImportAccountPress = () => {
        Navigator.push<AccountImportViewProps>(AppScreens.Account.Import, {});
    };

    onTangemAccountPress = () => {
        let resolveNavigationPromise: (value: void | PromiseLike<void>) => void;
        const navigationPromise = new Promise<void>((resolve) => {
            resolveNavigationPromise = resolve;
        });

        Navigator.push<AccountAddViewProps>(AppScreens.Account.Add, {
            DefaultTangem: true,
            NavigationReadyPromise: navigationPromise,
        }).then(() => resolveNavigationPromise());
    };

    renderHeader = () => {
        const { account, developerMode } = this.state;
        const { timestamp } = this.props;

        return (
            <Fragment key={`header-${timestamp}`}>
                <View style={[AppStyles.flex1, AppStyles.row, AppStyles.flexStart]}>
                    <Image style={styles.logo} source={StyleService.getImage('XamanLogo')} />
                </View>
                <NetworkSwitchButton developerMode={developerMode} hidden={!account?.isValid()} />
            </Fragment>
        );
    };

    renderMonetization = () => {};

    renderAssets = () => {
        const { timestamp } = this.props;
        const {
            account,
            hideTopElements: headerHidden,
            discreetMode,
            isSpendable,
            experimentalUI,
            selectedNetwork,
            hapticFeedback,
        } = this.state;

        if (!account?.hasLedgerDetails()) {
            // No account information loaded/cached yet, so not saying "not activated"
            return (
                <View style={[AppStyles.flex1, glassTabBarClearance]}>
                    <LoadingIndicator size='large' />
                </View>
            );
        }

        // accounts is not activated
        if (account.balance === 0) {
            return <InactiveAccount account={account} />;
        }

        return (
            <AssetsList
                hapticFeedback={hapticFeedback}
                experimentalUI={experimentalUI}
                account={account}
                hideTopElements={this.hideTopElements}
                headerHidden={headerHidden}
                network={selectedNetwork}
                discreetMode={discreetMode}
                spendable={isSpendable}
                timestamp={timestamp}
                addTokenPress={this.pushTokenScreen}
                style={styles.tokenListContainer}
            />
        );
    };

    private onReduceMotionChange = (enabled: boolean) => {
        this.motionRevision++;
        this.reduceMotion = enabled;
    };

    private cancelHeaderTransition = () => {
        if (!this.headerTransitionActive) return;
        this.headerTransition++;
        this.headerTransitionActive = false;
        this.headerCompletions = [];
        this.requestedHeaderHidden = false;
        if (this.live) this.setState({ hideTopElements: false });
    };

    hideTopElements = (toggle: boolean, onComplete?: () => void) => {
        if (!this.live) return;
        if (this.requestedHeaderHidden === toggle) {
            if (onComplete) {
                if (this.headerTransitionActive) this.headerCompletions.push(onComplete);
                else onComplete();
            }
            return;
        }
        this.requestedHeaderHidden = toggle;
        const transition = ++this.headerTransition;
        this.headerTransitionActive = true;
        this.headerCompletions = onComplete ? [onComplete] : [];
        const finish = () => {
            if (!this.live || transition !== this.headerTransition || !this.headerTransitionActive) return;
            this.headerTransitionActive = false;
            const callbacks = this.headerCompletions;
            this.headerCompletions = [];
            callbacks.forEach(callback => callback());
        };
        const animate = !this.reduceMotion;
        if (animate) {
            LayoutAnimation.configureNext({
                duration: 250,
                update: { type: LayoutAnimation.Types.easeInEaseOut },
                create: { type: LayoutAnimation.Types.easeInEaseOut, property: LayoutAnimation.Properties.opacity },
                delete: { type: LayoutAnimation.Types.easeInEaseOut, property: LayoutAnimation.Properties.opacity },
            }, finish, finish);
        }
        this.setState({
            hideTopElements: toggle,
        }, () => { if (!animate) finish(); });
    };

    renderButtons = () => {
        const { isSpendable, isSignable } = this.state;

        if (isSpendable) {
            return (
                <View style={styles.buttonRow}>
                    <RaisedButton
                        small
                        testID="send-button"
                        containerStyle={styles.sendButtonContainer}
                        icon="IconV2Send"
                        iconSize={18}
                        iconStyle={[
                            styles.sendButtonIcon,
                            styles.iconRotateY,
                        ]}
                        label={Localize.t('global.send')}
                        textStyle={styles.sendButtonText}
                        onPress={this.pushSendScreen}
                    />
                    { NetworkService.hasSwap() && isSignable &&
                        <RaisedButton
                            small
                            testID="swap-button"
                            containerStyle={styles.swapButtonContainer}
                            icon="IconV2Swap"
                            iconSize={18}
                            iconStyle={styles.sendButtonIcon}
                            label={Localize.t('global.swap')}
                            textStyle={styles.sendButtonText}
                            onPress={this.pushSwapScreen}
                        />
                    }
                    <RaisedButton
                        small
                        testID="request-button"
                        containerStyle={styles.requestButtonContainer}
                        icon="IconV2Request"
                        iconSize={18}
                        iconStyle={[
                            styles.iconRotateX,
                            styles.requestButtonIcon,
                        ]}
                        label={Localize.t('global.request')}
                        textStyle={styles.requestButtonText}
                        onPress={this.onShowAccountQRPress}
                    />
                </View>
            );
        }

        return (
            <View style={styles.buttonRow}>
                <RaisedButton
                    small
                    testID="show-account-qr-button"
                    icon="IconQR"
                    iconSize={20}
                    label={Localize.t('account.showAccountQR')}
                    textStyle={styles.QRButtonText}
                    onPress={this.onShowAccountQRPress}
                />
            </View>
        );
    };

    renderEmpty = () => {
        const { NFCSupported, NFCEnabled } = this.state;

        return (
            <View testID="home-tab-empty-view" style={AppStyles.tabContainer}>
                {/* <View style={styles.headerContainer}>{this.renderHeader()}</View> */}

                <ImageBackground
                    resizeMode="cover"
                    source={StyleService.getImageIfLightModeIfDarkMode('BackgroundShapesLight', 'BackgroundShapes')}
                    style={[AppStyles.contentContainer, AppStyles.paddingHorizontal, glassTabBarClearance]}
                >
                    <View style={[AppStyles.flex1, AppStyles.centerAligned, AppStyles.padding]}>
                        <Image
                            style={onboardingStyles.logo}
                            source={StyleService.getImageIfLightModeIfDarkMode('XamanLogo', 'XamanLogoLight')}
                        />
                    </View>
                    <View style={[
                        AppStyles.flex2,
                    ]}>
                        <View style={[AppStyles.flex1, AppStyles.paddingSml]}>
                            <View style={[AppStyles.centerAligned, AppStyles.flexEnd]}>
                                <Text style={[AppStyles.h5, AppStyles.strong]}>
                                    {Localize.t('onboarding.v2homepage_noacc1')}
                                </Text>
                                <Spacer size={10} />
                                <Text style={[AppStyles.p, AppStyles.colorGrey, AppStyles.textCenterAligned]}>
                                    {Localize.t('onboarding.v2homepage_noacc2')}
                                </Text>
                            </View>
                        </View>
                    </View>
                    <View style={[
                        AppStyles.flex5,
                        AppStyles.paddingBottom,
                    ]}>
                        <View style={[
                            onboardingStyles.container,
                        ]}>
                            <Button
                                testID="add-account-button"
                                label={Localize.t('account.generateNewAccount')}
                                icon="IconCreate"
                                iconStyle={AppStyles.imgColorWhite}
                                nonBlock
                                onPress={this.onCreateAccountPress}
                            />
                            <Spacer size={12} />
                            <Button
                                testID="add-account-button-import"
                                label={Localize.t('account.importExisting')}
                                icon="IconImport"
                                iconStyle={AppStyles.imgColorWhite}
                                nonBlock
                                secondary
                                onPress={this.onImportAccountPress}
                            />
                            { 
                                NFCSupported && NFCEnabled && (
                                    <View>
                                        <Spacer size={12}/>
                                        <Text style={[
                                            AppStyles.textCenterAligned,
                                            AppStyles.smalltext,
                                            AppStyles.bold,
                                            AppStyles.colorGrey,
                                        ]}>{Localize.t('global.or').toUpperCase()}</Text>
                                        <Spacer size={12}/>
                                        <Button
                                            testID="add-account-button-tangem"
                                            label={Localize.t('account.addTangemCard')}
                                            icon="IconTangem"
                                            iconStyle={AppStyles.imgColorContrast}
                                            nonBlock
                                            contrast
                                            onPress={this.onTangemAccountPress}
                                        />
                                    </View>
                                )
                            }

                            <Spacer size={12} />
                        </View>
                    </View>
                </ImageBackground>
            </View>
        );
    };

    renderNetworkDetails = () => {
        const { developerMode, selectedNetwork, experimentalUI } = this.state;

        if (!developerMode || !selectedNetwork || typeof experimentalUI === 'undefined' || experimentalUI) {
            return null;
        }

        return <NodeConnection fallbackEndpoint={selectedNetwork.defaultNode.endpoint} />;
    };

    private onAccountPrint = (shown?: PrintOnCard) => {
        const light = shown?.print.hashicon ? lightChevron(shown) : undefined;
        const { lightChevron: previous } = this.state;
        if (light !== previous) this.setState({ lightChevron: light });
    };

    renderAccountAddress = () => {
        const { account, discreetMode, lightChevron: light, accountIcons } = this.state;
        const single = this.visibleAccounts.length === 1;

        return (
            <View style={styles.accountSwitchConainer}>
                {accountIcons && account?.isValid() && (
                    <NightPrint
                        address={discreetMode ? undefined : account.address}
                        variant={single ? 'single' : 'home'}
                        onPrint={single ? undefined : this.onAccountPrint}
                    />
                )}
                <AccountSwitchElement
                    nightPrint
                    lightChevron={accountIcons && !discreetMode ? light : undefined}
                    single={single}
                    account={account}
                    discreet={discreetMode}
                    showAddAccountButton
                    noPadding
                    containerStyle={styles.accountSwitchElement}
                />
            </View>
        );
    };

    renderDegenWarning = () => {
        const { account } = this.state;

        if (!account) return null;
        const networkKey = NetworkService.getNetwork().key;
        if (showTangemBackupWarning(account, networkKey)) {
            // On Xahau the title names the network when that fits on one line (issue 567)
            return <HomeWarningBanner variant="orange" title={Localize.t('tangemBackup.warningTitle')}
                longTitle={tangemBackupWarningNamesNetwork(networkKey)
                    ? Localize.t('tangemBackup.warningTitleNetwork') : undefined}
                subtitle={Localize.t('tangemBackup.warningBody')}
                onPress={() => { Navigator.push(AppScreens.Account.Edit.BackupTangemCard, { account }); }} />;
        }
        if (getDegenInfo(account.additionalInfoString).kind !== 'none') {
            return <HomeWarningBanner variant="red" title={Localize.t('tangemBackup.secretsTitle')}
                subtitle={Localize.t('tangemBackup.secretsBody')} onPress={this.onDegenBackupPress} />;
        }
        return null;
    };

    onDegenBackupPress = () => {
        // the secret numbers are only shown after passcode or biometric authentication
        Navigator.showOverlay<AuthenticateOverlayProps>(AppScreens.Overlay.Auth, {
            canAuthorizeBiometrics: true,
            onSuccess: this.showDegenSecretNumbers,
        });
    };

    showDegenSecretNumbers = async () => {
        const { account } = this.state;

        let secretNumbers: string[] | undefined;
        try {
            if (account?.isValid()) {
                secretNumbers = await DegenSecrets.read(account);
            }
        } catch (error) {
            LoggerService.recordError('Unable to read degen secret numbers', error);
        }

        if (!secretNumbers?.length) {
            Toast(Localize.t('global.unexpectedErrorOccurred'));
            return;
        }

        Navigator.push<AccountGenerateViewProps>(AppScreens.Account.Generate, {
            initial: { step: 'ViewPrivateKey', secretNumbers },
        });
    };

    render() {
        const { account, hideTopElements } = this.state;

        if (!account?.isValid()) {
            return this.renderEmpty();
        }

        const Container: ComponentType<ViewProps | ImageBackgroundProps> = account.balance === 0
            ? ImageBackground
            : View;

        const containerProps = account.balance === 0
            ? {
                source: StyleService.getImageIfLightModeIfDarkMode('BackgroundShapesLight', 'BackgroundShapes'),
                resizeMode: 'cover',
                imageStyle: ['dark', 'light'].indexOf(StyleService.getCurrentTheme()) < 0
                    ? styles.backgroundShapeOpacity // Needs 0.4 to make sense visually
                    : {},
            }
            : {
                // Nada for `View`
            };

        return (
            <View testID="home-tab-view" style={AppStyles.tabContainer}>
                {/* Header */}
                <View style={styles.headerContainer}>{this.renderHeader()}</View>

                {/* Monetization */}
                <Fragment key="monetization">
                    <MonetizationElement style={styles.monetizationContainer} />
                </Fragment>

                {/* Content */}
                {/* eslint-disable-next-line react/jsx-props-no-spreading */}
                <Container style={AppStyles.contentContainer} {...containerProps}>
                    {!hideTopElements && (
                        <>
                            {this.renderNetworkDetails()}
                            {this.renderDegenWarning()}
                            {this.renderAccountAddress()}
                            {this.renderButtons()}
                        </>
                    )}
                    {this.renderAssets()}
                </Container>
            </View>
        );
    }
}

/* Export Component ==================================================================== */
export default HomeView;
