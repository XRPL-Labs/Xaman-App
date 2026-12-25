/**
 * NFT action screen (issue 829): the input of "Send" and "Sell" for one NFT.
 *
 * The screens are those of Send: Sell asks for the price (and for the recipient when the offer is for one
 * account), Send asks for the recipient. There is no summary step and no signing here: the last input
 * screen makes the transaction and opens the review screen that every transaction of the app goes
 * through. The user signs there, or goes back.
 */
import React, { Component } from 'react';
import { EmitterSubscription, Keyboard, Platform, Text, View } from 'react-native';
import { OptionsModalPresentationStyle } from 'react-native-navigation';

import { AppScreens } from '@common/constants';

import { Navigator } from '@common/helpers/navigator';
import { Toast } from '@common/helpers/interface';

import { Payload } from '@common/libs/payload';
import { Destination } from '@common/libs/ledger/parser/types';

import {
    NFTAction,
    NFTActionStep,
    hasOwnNFTImage,
    nftActionIsDirectTransfer,
    nftActionSteps,
    nftActionTransaction,
    shortNFTId,
} from '@common/utils/nft';

import { TrustLineModel } from '@store/models';

import LedgerService from '@services/LedgerService';
import NetworkService from '@services/NetworkService';
import StyleService from '@services/StyleService';

import { Avatar, Header, InfoMessage } from '@components/General';
import { NetworkLabel } from '@components/Modules';

import Localize from '@locale';

import { ReviewTransactionModalProps } from '@screens/Modal/ReviewTransaction';
import { StepsContext } from '@screens/Send/Context';
import RecipientStep from '@screens/Send/Steps/Recipient/RecipientStep';

import PriceStep, { priceOf } from './PriceStep';

import styles from './styles';

/* types ==================================================================== */
import { Props, State } from './types';

const noop = () => {};

/* Component ==================================================================== */
class NFTActionView extends Component<Props, State> {
    static screenName = AppScreens.Transaction.NFTAction;

    static options() {
        return {
            bottomTabs: { visible: false },
        };
    }

    private keyboardShowListener: EmitterSubscription | undefined;
    private keyboardHideListener: EmitterSubscription | undefined;
    private mounted = false;

    constructor(props: Props) {
        super(props);

        this.state = {
            keyboardOpen: false,
            currentStep: nftActionSteps(props.action, true)[0],
            toAnyone: true,
            priceToken: NetworkService.getNativeAsset(),
            priceValue: '',
            destination: undefined,
            destinationInfo: undefined,
            offers: props.offers,
        };
    }

    componentDidMount() {
        this.mounted = true;

        NetworkService.on('networkChange', this.onNetworkChange);
        this.loadOpenOffers();

        this.keyboardShowListener = Keyboard.addListener(
            Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow',
            this.onKeyboardShow,
        );
        this.keyboardHideListener = Keyboard.addListener(
            Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide',
            this.onKeyboardHide,
        );
    }

    componentWillUnmount() {
        this.mounted = false;

        NetworkService.off('networkChange', this.onNetworkChange);

        this.keyboardShowListener?.remove();
        this.keyboardHideListener?.remove();
    }

    /**
     * The open sell offers of the account for the NFT, when the dialog did not know them (the user was
     * faster than the answer of the ledger, or there was none): the screens say what a new offer does
     * with an open one.
     */
    loadOpenOffers = () => {
        const { account, nft } = this.props;
        const { offers } = this.state;

        if (offers !== undefined) {
            return;
        }

        LedgerService.getAccountNFTSellOffers(account.address, nft.token)
            .then((found) => {
                if (this.mounted && found) {
                    this.setState({ offers: found });
                }
            })
            .catch(() => {
                // not known: no text about an open offer
            });
    };

    onKeyboardShow = () => {
        this.setState({ keyboardOpen: true });
    };

    onKeyboardHide = () => {
        this.setState({ keyboardOpen: false });
    };

    /** The NFT is of the network that the screen was opened on: on another network the screen closes. */
    onNetworkChange = () => {
        Navigator.pop();
    };

    setDestination = (destination: Destination | undefined) => {
        this.setState({
            destination,
            destinationInfo: undefined,
        });
    };

    setDestinationInfo = (destinationInfo: any) => {
        this.setState({ destinationInfo });
    };

    onToAnyoneChange = (toAnyone: boolean) => {
        this.setState({ toAnyone: !!toAnyone });
    };

    onPriceTokenChange = (priceToken: TrustLineModel | string) => {
        // the value of one asset is not that of another
        this.setState({ priceToken, priceValue: '' });
    };

    onPriceValueChange = (priceValue: string) => {
        this.setState({ priceValue });
    };

    goNext = () => {
        const { action } = this.props;
        const { currentStep, toAnyone } = this.state;

        const steps = nftActionSteps(action, toAnyone);
        const next = steps[steps.indexOf(currentStep) + 1];

        if (next) {
            this.setState({ currentStep: next });
            return;
        }

        this.showReview();
    };

    goBack = () => {
        const { action } = this.props;
        const { currentStep, toAnyone } = this.state;

        const steps = nftActionSteps(action, toAnyone);
        const index = steps.indexOf(currentStep);

        if (index > 0) {
            this.setState({ currentStep: steps[index - 1], destination: undefined, destinationInfo: undefined });
            return;
        }

        Keyboard.dismiss();
        setTimeout(Navigator.pop, 10);
    };

    /** The transaction of the input, for the review screen. */
    getTransaction = () => {
        const { account, nft, action, kind } = this.props;
        const { toAnyone, priceToken, priceValue, destination } = this.state;

        const toRecipient = action === NFTAction.Send || !toAnyone;
        // only a direct transfer has a destination tag
        const tag = nftActionIsDirectTransfer(kind, action) ? Number(destination?.tag) : NaN;

        return nftActionTransaction({
            kind,
            action,
            account: account.address,
            id: nft.token,
            destination: toRecipient ? destination?.address : undefined,
            destinationTag: Number.isInteger(tag) && tag > 0 ? tag : undefined,
            price: action === NFTAction.Sell ? priceOf(priceToken, priceValue) : undefined,
        });
    };

    showReview = () => {
        let payload: Payload;

        try {
            payload = Payload.build(this.getTransaction() as any);
        } catch {
            Toast(Localize.t('global.unexpectedErrorOccurred'));
            return;
        }

        Keyboard.dismiss();

        Navigator.showModal<ReviewTransactionModalProps<any>>(
            AppScreens.Modal.ReviewTransaction,
            {
                payload,
                onResolve: this.onReviewResolve,
            },
            { modalPresentationStyle: OptionsModalPresentationStyle.fullScreen },
        );
    };

    /** The transaction went to the ledger and the user closed its result: back to the list of NFTs. */
    onReviewResolve = () => {
        Navigator.pop();
    };

    getTitle = (): string => {
        const { action } = this.props;

        return action === NFTAction.Send ? Localize.t('nft.sendFree') : Localize.t('nft.sellOffer');
    };

    /** What the choice of a recipient means, above the search field of the recipient step. */
    renderRecipientNotice = () => {
        const { action, kind } = this.props;
        const { offers } = this.state;

        if (action === NFTAction.Sell) {
            return (
                <InfoMessage
                    testID="nft-recipient-notice"
                    type="info"
                    containerStyle={styles.notice}
                    label={Localize.t('nft.toRecipientDesc')}
                />
            );
        }

        if (nftActionIsDirectTransfer(kind, action)) {
            return (
                <InfoMessage
                    testID="nft-recipient-notice"
                    type="warning"
                    containerStyle={styles.notice}
                    label={Localize.t('nft.sendExplainDirect', {
                        amount: Localize.formatNumber(NetworkService.getNetworkReserve().OwnerReserve),
                        nativeAsset: NetworkService.getNativeAsset(),
                    })}
                />
            );
        }

        return (
            <>
                <InfoMessage
                    testID="nft-recipient-notice"
                    type="info"
                    containerStyle={styles.notice}
                    label={Localize.t('nft.sendExplainOffer')}
                />
                {!!offers && offers.length > 0 && (
                    <InfoMessage
                        testID="nft-recipient-open-offer"
                        type="warning"
                        containerStyle={styles.notice}
                        label={Localize.t('nft.sellKeepsOffers')}
                    />
                )}
            </>
        );
    };

    renderSummary = () => {
        const { nft } = this.props;

        return (
            <View testID="nft-action-summary" style={styles.summary}>
                <Avatar
                    source={hasOwnNFTImage(nft.image) ? { uri: nft.image } : StyleService.getImage('ImageBlankNFT')}
                    border
                    size={35}
                />
                <View style={styles.summaryTexts}>
                    <Text style={styles.summaryName} numberOfLines={1}>
                        {nft.name || `[${Localize.t('global.noNameFound')}]`}
                    </Text>
                    <Text style={styles.summaryId} numberOfLines={1} accessibilityLabel={nft.token}>
                        {shortNFTId(nft.token, 8)}
                    </Text>
                </View>
            </View>
        );
    };

    renderStep = () => {
        const { account, nft, action, kind } = this.props;
        const { currentStep, toAnyone, priceToken, priceValue, destination, destinationInfo, offers } = this.state;

        if (currentStep === NFTActionStep.Price) {
            return (
                <PriceStep
                    account={account}
                    kind={kind}
                    id={nft.token}
                    offers={offers}
                    toAnyone={toAnyone}
                    priceToken={priceToken}
                    priceValue={priceValue}
                    onToAnyoneChange={this.onToAnyoneChange}
                    onPriceTokenChange={this.onPriceTokenChange}
                    onPriceValueChange={this.onPriceValueChange}
                    onNext={this.goNext}
                    onBack={this.goBack}
                />
            );
        }

        // The recipient step of Send, with the rules of an NFT. It reads its input from the context of
        // Send; a payment has more in it than an NFT needs.
        const context: any = {
            source: account,
            destination,
            destinationInfo,
            // no amount of the native asset moves with the NFT
            token: NetworkService.getNativeAsset(),
            amount: '',
            scanResult: undefined,
            setDestination: this.setDestination,
            setDestinationInfo: this.setDestinationInfo,
            setCredentials: noop,
            submitAsAltTxTypeTo: noop,
            setIssuerFee: noop,
            goNext: this.goNext,
            goBack: this.goBack,
        };

        return (
            <StepsContext.Provider value={context}>
                <RecipientStep nft={{ kind, action }} header={this.renderRecipientNotice()} />
            </StepsContext.Provider>
        );
    };

    render() {
        const { currentStep, keyboardOpen } = this.state;

        // on a low screen the search results of the recipient step go below the keyboard: while the user
        // types a recipient, the room of the summary goes to the results
        const hideSummary = keyboardOpen && currentStep === NFTActionStep.Recipient;

        return (
            <View onResponderRelease={() => Keyboard.dismiss()} testID="nft-action-screen" style={styles.container}>
                <Header
                    leftComponent={{
                        testID: 'nft-action-header-back-button',
                        icon: 'IconChevronLeft',
                        onPress: this.goBack,
                    }}
                    centerComponent={{ text: this.getTitle(), extraComponent: <NetworkLabel type="both" /> }}
                />
                {!hideSummary && this.renderSummary()}
                {this.renderStep()}
            </View>
        );
    }
}

/* Export Component ==================================================================== */
export default NFTActionView;
