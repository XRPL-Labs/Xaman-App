/**
 * Add Account Screen
 */
import { get, set, isEmpty } from 'lodash';

import React, { Component } from 'react';
import {
    View,
    Text,
    ImageBackground,
    Alert,
    InteractionManager,
    EventSubscription,
    SafeAreaView,
    Linking,
} from 'react-native';

import RNTangemSdk, { Card, EventCallback } from 'tangem-sdk-react-native';

import { utils } from 'xrpl-accountlib';

import StyleService from '@services/StyleService';
import LoggerService from '@services/LoggerService';

import { AccountRepository } from '@store/repositories';

import { Navigator } from '@common/helpers/navigator';
// import { Prompt } from '@common/helpers/interface';

import { GetPreferCurve, GetWalletDerivedPublicKey, DefaultDerivationPaths } from '@common/utils/tangem';
import {
    isTangemCardNotRead,
    isTangemWrongCard,
    startTangemOfflineSession,
    TangemCard,
} from '@common/utils/tangemSession';
import { showTangemWrongCard } from '@common/helpers/tangemWrongCard';
import { showTangemCardNotRead } from '@common/helpers/tangemCardNotRead';

import { AppScreens } from '@common/constants';

// components
import { Button, Header, Spacer, LoadingIndicator, InfoMessage } from '@components/General';

import Localize from '@locale';

import { Props as AccountGenerateViewProps } from '@screens/Account/Add/Generate/types';
import { Props as AccountImportViewProps } from '@screens/Account/Add/Import/types';

import { AppStyles } from '@theme';
// import styles from './styles';

/* types ==================================================================== */
export interface Props {
    DefaultTangem?: boolean;
    NavigationReadyPromise?: PromiseLike<void>;
}

export interface State {
    NFCSupported: boolean;
    NFCEnabled: boolean;
    HasLaunchedTangem: boolean;
}

/* Component ==================================================================== */
class AccountAddView extends Component<Props, State> {
    static screenName = AppScreens.Account.Add;

    private nfcChangeListener?: EventSubscription;
    private hasRendered = false;
    private tangemStartTimer?: ReturnType<typeof setTimeout>;
    private tangemStarted = false;

    // The Tangem scan starts when the push of this screen is done. That signal can be late: on the open
    // iPhone Duo it did not come until the app went to the background (issue 544). The scan then starts this
    // long after the screen is ready, so the user is never left with the spinner.
    static TANGEM_START_WAIT_MS = 2000;

    static options() {
        return {
            bottomTabs: { visible: false },
        };
    }

    constructor(props: Props) {
        super(props);

        this.state = {
            NFCSupported: false,
            NFCEnabled: false,
            HasLaunchedTangem: false,
        };
    }

    componentDidMount() {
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

    componentDidUpdate() {
        const {DefaultTangem, NavigationReadyPromise} = this.props;
        const {NFCEnabled, HasLaunchedTangem} = this.state;

        InteractionManager.runAfterInteractions(() => {
            // componentDidAppear?
            if (!HasLaunchedTangem && NFCEnabled && !this.hasRendered) {
                this.hasRendered = true;
                if (DefaultTangem && NavigationReadyPromise) {
                    NavigationReadyPromise.then(this.startDefaultTangem);
                    this.tangemStartTimer = setTimeout(
                        this.startDefaultTangem,
                        AccountAddView.TANGEM_START_WAIT_MS,
                    );
                }
            }
        });
    }

    // once: by the navigation promise or by the timer, the one that comes first
    startDefaultTangem = () => {
        clearTimeout(this.tangemStartTimer);
        this.tangemStartTimer = undefined;
        if (this.tangemStarted) {
            return;
        }
        this.tangemStarted = true;
        this.onAddTangemCardPress();
    };

    componentWillUnmount() {
        clearTimeout(this.tangemStartTimer);
        // a promise or a timer that comes after the screen is gone starts nothing
        this.tangemStarted = true;

        if (this.nfcChangeListener) {
            this.nfcChangeListener.remove();
        }

        RNTangemSdk.stopSession().catch(() => {
            // ignore
        });
    }

    onNFCStateChange = ({ enabled }: EventCallback) => {
        this.setState({
            NFCEnabled: enabled,
        });
    };

    goToImport = (props: AccountImportViewProps = {}) => {
        Navigator.push<AccountImportViewProps>(AppScreens.Account.Import, props);
    };

    goToGenerate = () => {
        Navigator.push<AccountGenerateViewProps>(AppScreens.Account.Generate, {});
    };

    validateAndImportCard = (card: Card) => {
        try {
            // get normalized public key from card data
            const publicKey = GetWalletDerivedPublicKey(card);

            // validate wallet publicKey by deriving the address before moving to the next step
            const address = utils.deriveAddress(publicKey);
            if (!address || !utils.isValidAddress(address)) {
                throw new Error('generated wallet contains invalid wallet publicKey!');
            }

            // check if account exist
            const exist = AccountRepository.findOne({ address });
            if (exist) {
                Alert.alert(Localize.t('global.error'), Localize.t('account.accountAlreadyExist', { address }));
                return;
            }

            this.goToImport({ tangemCard: card });
        } catch (error) {
            LoggerService.recordError('Unexpected error in importing tangem wallet', error);
            Alert.alert(
                Localize.t('global.unexpectedErrorOccurred'),
                Localize.t('global.pleaseCheckSessionLogForMoreInfo'),
            );
        }
    };

    createTangemWallet = async (card: Card) => {
        const { cardId, supportedCurves } = card;

        try {
            const resp = await TangemCard.createWallet({ cardId, curve: GetPreferCurve(supportedCurves) });

            // validate response
            const { wallet } = resp;

            if (!resp || !wallet) {
                throw new Error('No wallet present in createWallet response!');
            }

            // apply generated wallet to the scanned card
            set(card, 'wallets', [wallet]);

            // validate created card is apply to the card object
            if (!get(card, 'wallets[0].publicKey')) {
                throw new Error('Unable to set newly generated wallet to the card details!');
            }

            // go to import section
            this.validateAndImportCard(card);
        } catch (error: any) {
            // ignore use cancel operation
            if (error?.message && error?.message === 'The user cancelled the operation') {
                return;
            }
            // not the card of the scan before: no wallet was made. The user starts again with a new scan
            if (isTangemWrongCard(error)) {
                showTangemWrongCard();
                return;
            }
            if (isTangemCardNotRead(error)) {
                showTangemCardNotRead();
                return;
            }
            LoggerService.recordError('Unexpected error in creating tangem wallet', error);
            Alert.alert(
                Localize.t('global.unexpectedErrorOccurred'),
                Localize.t('global.pleaseCheckSessionLogForMoreInfo'),
            );
        }
    };

    scanTangemCard = async () => {
        try {
            const card = await TangemCard.scanCard();

            // get current card wallets status
            const { wallets } = card;

            if (!card || !Array.isArray(wallets)) {
                throw new Error('response is not contain card details or wallet details');
            }

            // card already contains existing wallet
            if (!isEmpty(wallets)) {
                Navigator.showAlertModal({
                    type: 'warning',
                    title: Localize.t('tangemImportMsgs.existingTitle'),
                    text: (
                        <View style={[ AppStyles.centerContent ]}>
                            <View>
                                <Text style={[ AppStyles.baseText, AppStyles.textCenterAligned ]}>
                                    {Localize.t('tangemImportMsgs.existingDescription')}
                                </Text>
                            </View>
                            <View style={[ AppStyles.column, AppStyles.marginTopSml ]}>
                                <Text style={[ AppStyles.baseText, AppStyles.textCenterAligned ]}>
                                    {Localize.t('tangemImportMsgs.existingDescriptionBoldAfter')}
                                </Text>
                            </View>
                            <View style={AppStyles.marginTopSml}>
                                <Text style={[ AppStyles.baseText, AppStyles.textCenterAligned ]}>
                                    {Localize.t('tangemImportMsgs.existingDescriptionAfter')}
                                </Text>
                            </View>
                        </View>
                    ),
                    buttons: [
                        {
                            text: Localize.t('global.cancel'),
                            onPress: () => {},
                            type: 'dismiss',
                            light: true,
                        },
                        {
                            text: Localize.t('tangemImportMsgs.existingButtonSupport'),
                            onPress: () => {
                                Linking.openURL(`mailto:support@xaman.app?subject=Tangem%20card%20imported%20before%20(${card.cardId})`);
                            },
                            light: true,
                        },
                        {
                            text: Localize.t('tangemImportMsgs.existingButtonContinue'),
                            onPress: () => {
                                this.validateAndImportCard(card);
                            },
                            type: 'continue',
                            light: false,
                        },
                    ],
                });

                return;
            }

            // no wallet exist in the card
            Navigator.showAlertModal({
                type: 'success',
                title: Localize.t('tangemImportMsgs.newTitle'),
                text: (
                    <View style={[ AppStyles.centerContent ]}>
                        <View>
                            <Text style={[ AppStyles.baseText, AppStyles.textCenterAligned ]}>
                                {Localize.t('tangemImportMsgs.newDescription')}
                            </Text>
                        </View>
                        <View style={[ AppStyles.column, AppStyles.marginTopSml ]}>
                            <InfoMessage
                                type="success"
                                labelStyle={[ AppStyles.paddingVerticalSml, AppStyles.paddingHorizontalSml ]}
                                icon="IconShield"
                                iconSize={25}
                            >
                                <Text style={[ AppStyles.pbold, AppStyles.colorGreen, AppStyles.textCenterAligned]}>
                                    {Localize.t('tangemImportMsgs.newDescriptionBoldAfter')}
                                </Text>
                            </InfoMessage>
                        </View>
                        <View style={AppStyles.marginTopSml}>
                            <Text style={[ AppStyles.baseText, AppStyles.textCenterAligned ]}>
                                {Localize.t('tangemImportMsgs.newDescriptionAfter')}
                            </Text>
                        </View>
                    </View>
                ),
                buttons: [
                    {
                        text: Localize.t('global.cancel'),
                        onPress: () => {},
                        type: 'dismiss',
                        light: true,
                    },
                    {
                        text: Localize.t('global.continue'),
                        onPress: () => {
                            this.createTangemWallet(card);
                        },
                        type: 'continue',
                        light: false,
                    },
                ],
            });
        } catch (error: any) {
            if (error?.message && error?.message === 'The user cancelled the operation') {
                return;
            }
            if (isTangemCardNotRead(error)) {
                showTangemCardNotRead();
                return;
            }
            LoggerService.recordError('Unexpected error in scanning tangem card', error);
            Alert.alert(
                Localize.t('global.unexpectedErrorOccurred'),
                Localize.t('global.pleaseCheckSessionLogForMoreInfo'),
            );
        }
    };

    onAddTangemCardPress = async () => {
        const { NFCSupported, NFCEnabled } = this.state;

        if (!NFCSupported) {
            Alert.alert(Localize.t('global.error'), Localize.t('account.tangemNFCNotSupportedDeviceAlert'));
            this.setState({ HasLaunchedTangem: true });
            return;
        }

        // start the NFC/Tangem session
        startTangemOfflineSession({
            defaultDerivationPaths: DefaultDerivationPaths,
        }).catch((e) => {
            LoggerService.recordError('Unexpected error TangemSDK startSession', e);
        });

        if (NFCEnabled) {
            await this.scanTangemCard();
        }

        this.setState({ HasLaunchedTangem: true });
    };

    render() {
        const {DefaultTangem} = this.props;
        const {HasLaunchedTangem, NFCSupported, NFCEnabled} = this.state;

        if (DefaultTangem && !HasLaunchedTangem) {
            return (
                <View style={AppStyles.container}>
                    <LoadingIndicator
                        size="large"
                    />
                </View>
            );
        }

        return (
            <View testID="account-add-screen" style={AppStyles.container}>
                <Header
                    leftComponent={{
                        icon: 'IconChevronLeft',
                        testID: 'back-button',
                        onPress: Navigator.pop,
                    }}
                    centerComponent={{ text: Localize.t('account.addAccount') }}
                />
                <View style={[AppStyles.contentContainer]}>
                    <ImageBackground
                        resizeMode="cover"
                        source={StyleService.getImageIfLightModeIfDarkMode('BackgroundShapesLight', 'BackgroundShapes')}
                        style={[
                            AppStyles.BackgroundShapesWH,
                            AppStyles.column,
                        ]}
                    >
                        <SafeAreaView style={[AppStyles.flex1]}>
                            <View style={[AppStyles.flex1, AppStyles.centerContent]}>
                                <Text style={[
                                    AppStyles.emptyText,
                                    AppStyles.baseText,
                                    AppStyles.p,
                                ]}>
                                    {Localize.t('account.addAccountDescription')}
                                </Text>
                            </View>
                            <View style={AppStyles.flexEnd}>
                                <View style={[AppStyles.centerAligned, AppStyles.centerContent]}>
                                    <Button
                                        // numberOfLines={1}
                                        testID="account-generate-button"
                                        label={Localize.t('account.generateNewAccount')}
                                        icon="IconCreate"
                                        iconStyle={AppStyles.imgColorWhite}
                                        nonBlock
                                        onPress={this.goToGenerate}
                                    />

                                    <Spacer />

                                    <Button
                                        secondary
                                        // numberOfLines={1}
                                        testID="account-import-button"
                                        label={Localize.t('account.importExisting')}
                                        icon="IconImport"
                                        iconStyle={AppStyles.imgColorWhite}
                                        nonBlock
                                        onPress={this.goToImport}
                                    />

                                    <Spacer size={
                                        NFCSupported && NFCEnabled
                                            ? 12
                                            : AppStyles.marginBottom.marginBottom
                                    }/>

                                    { 
                                        NFCSupported && NFCEnabled && (
                                            <View>
                                                <Text style={[
                                                    AppStyles.textCenterAligned,
                                                    AppStyles.smalltext,
                                                    AppStyles.bold,
                                                    AppStyles.colorGrey,
                                                ]}>{Localize.t('global.or').toUpperCase()}</Text>
                                                <Spacer size={12} />

                                                <Button
                                                    icon="IconTangem"
                                                    iconStyle={AppStyles.imgColorContrast}
                                                    nonBlock
                                                    contrast
                                                    testID="tangem-import-button"
                                                    label={Localize.t('account.addTangemCard')}
                                                    onPress={this.onAddTangemCardPress}
                                                    style={[
                                                        {backgroundColor: StyleService.value('$contrast') },
                                                        AppStyles.marginBottom,
                                                    ]}
                                                />
                                            </View>
                                        )
                                    }
                                </View>
                            </View>
                        </SafeAreaView>
                    </ImageBackground>
                </View>
            </View>
        );
    }
}

/* Export Component ==================================================================== */
export default AccountAddView;
