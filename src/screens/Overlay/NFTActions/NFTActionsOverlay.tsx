/**
 * NFT actions overlay (issue 829): what the user can do with one NFT of the account.
 *
 * A tap on an NFT of the asset list opens this dialog: the picture, the name, the id, the open sell offer
 * of the account for it, and the actions. The viewer xApp (what the tap opened before) is the first action.
 * Send and Sell open the screen of the action; the dialog closes first.
 *
 * An action that the account can not do stays visible, disabled, with the reason.
 */
import React, { Component } from 'react';
import {
    Animated,
    BackHandler,
    GestureResponderEvent,
    Image,
    LayoutChangeEvent,
    NativeEventSubscription,
    ScrollView,
    Text,
    View,
} from 'react-native';
import { OptionsModalPresentationStyle, OptionsModalTransitionStyle } from 'react-native-navigation';

import { AppConfig, AppScreens } from '@common/constants';

import { Navigator } from '@common/helpers/navigator';
import { Clipboard } from '@common/helpers/clipboard';
import { Toast } from '@common/helpers/interface';
import { OverlayEndFill, SideSafeAreaFill } from '@common/helpers/sideSafeArea';

import { Payload, XAppOrigin } from '@common/libs/payload';

import { NormalizeCurrencyCode } from '@common/utils/monetary';
import {
    NFTAction,
    NFTActionBlock,
    NFTOpenOffer,
    hasOwnNFTImage,
    nftActionBlock,
    nftCancelOffersTransaction,
    nftKindOfNetwork,
    nftOfferAmount,
    nftokenFacts,
} from '@common/utils/nft';

import { AccountRepository } from '@store/repositories';

import LedgerService from '@services/LedgerService';
import NetworkService from '@services/NetworkService';
import StyleService from '@services/StyleService';

import { AnimatedAndroidPaneCard } from '@components/General/AndroidPaneCard/AndroidPaneCard';
import { Button, Icon, InfoMessage, RaisedButton, TouchableDebounce } from '@components/General';

import Localize from '@locale';

import { XAppBrowserModalProps } from '@screens/Modal/XAppBrowser';
import { ReviewTransactionModalProps } from '@screens/Modal/ReviewTransaction';
import { NFTActionViewProps } from '@screens/NFTAction';

import { nftDialogImageSize } from './imageSize';
import styles, { CARD_MAX_HEIGHT, CONTENT_PADDING, IMAGE_SIZE } from './styles';

/* types ==================================================================== */
import { Props, State } from './types';

const OVERLAY_TEST_ID = 'nft-actions-overlay';

/* Component ==================================================================== */
class NFTActionsOverlay extends Component<Props, State> {
    static screenName = AppScreens.Overlay.NFTActions;

    private animatedColor: Animated.Value;
    private animatedOpacity: Animated.Value;
    private backHandler: NativeEventSubscription | undefined;
    private mounted = false;
    private dismissal: Promise<boolean> | undefined;
    private leaving = false;

    static options() {
        return {
            topBar: {
                visible: false,
            },
        };
    }

    constructor(props: Props) {
        super(props);

        const kind = nftKindOfNetwork(NetworkService.getNetwork());

        this.state = {
            kind,
            block: this.getBlock(kind),
            offers: undefined,
            imageFailed: false,
            headerHeight: 0,
            restHeight: 0,
        };

        this.animatedColor = new Animated.Value(0);
        this.animatedOpacity = new Animated.Value(0);
    }

    componentDidMount() {
        this.mounted = true;

        // Android: Back closes the dialog
        this.backHandler = BackHandler.addEventListener('hardwareBackPress', this.onBackPress);

        Animated.parallel([
            Animated.timing(this.animatedColor, {
                toValue: 150,
                duration: 350,
                useNativeDriver: true,
            }),
            Animated.timing(this.animatedOpacity, {
                toValue: 1,
                duration: 200,
                useNativeDriver: true,
            }),
        ]).start();

        this.loadOpenOffers();
        this.loadIssuerMinter();
    }

    componentWillUnmount() {
        this.mounted = false;
        this.backHandler?.remove();
    }

    /** Why the account can not send or sell the NFT (undefined: it can). */
    getBlock = (kind: State['kind'], issuerMinter?: string): NFTActionBlock | undefined => {
        const { account, nft } = this.props;

        return nftActionBlock({
            kind,
            id: nft.token,
            account: account.address,
            signable: AccountRepository.isSignable(account),
            activated: Number(account.balance) > 0,
            connected: NetworkService.isConnected(),
            issuerMinter,
        });
    };

    loadOpenOffers = () => {
        const { account, nft } = this.props;

        LedgerService.getAccountNFTSellOffers(account.address, nft.token)
            .then((offers) => {
                if (this.mounted && offers) {
                    this.setState({ offers });
                }
            })
            .catch(() => {
                // not known: the dialog shows no offer line
            });
    };

    /**
     * An NFToken that is not transferable: the issuer can name one other account that mints for it, and
     * that account can move the NFT too. Ask the ledger, only for such an NFT.
     */
    loadIssuerMinter = () => {
        const { nft } = this.props;
        const { kind, block } = this.state;

        if (block !== NFTActionBlock.NotTransferable) {
            return;
        }
        const issuer = nftokenFacts(nft.token)?.issuer;
        if (!issuer) {
            return;
        }

        LedgerService.getAccountInfo(issuer)
            .then((resp: any) => {
                const minter = resp?.account_data?.NFTokenMinter;
                if (this.mounted && typeof minter === 'string') {
                    this.setState({ block: this.getBlock(kind, minter) });
                }
            })
            .catch(() => {
                // not known: the NFT stays "not transferable"
            });
    };

    onBackPress = () => {
        this.dismiss();
        return true;
    };

    /**
     * Close the dialog. Every caller gets the same close: the dialog closes one time. True when the dialog
     * is gone. When the close fails the dialog is still there: it shows again and takes a next tap (a dialog
     * that no one sees and that no tap can close would block the screen under it).
     */
    dismiss = (): Promise<boolean> => {
        if (!this.dismissal) {
            this.dismissal = new Promise<boolean>((resolve) => {
                Animated.parallel([
                    Animated.timing(this.animatedColor, {
                        toValue: 0,
                        duration: 350,
                        useNativeDriver: true,
                    }),
                    Animated.timing(this.animatedOpacity, {
                        toValue: 0,
                        duration: 200,
                        useNativeDriver: true,
                    }),
                ]).start(async () => {
                    let closed = false;
                    try {
                        await Navigator.dismissOverlay(AppScreens.Overlay.NFTActions);
                        closed = true;
                    } catch {
                        // the dialog is still on the screen
                    } finally {
                        if (!closed) {
                            this.dismissal = undefined;
                            this.leaving = false;
                            if (this.mounted) {
                                this.animatedColor.setValue(150);
                                this.animatedOpacity.setValue(1);
                            }
                        }
                        resolve(closed);
                    }
                });
            });
        }
        return this.dismissal;
    };

    /**
     * Close the dialog for an action. False when an action already closes it (a second tap during the
     * close must not open a second screen), or when the dialog did not close.
     */
    closeForAction = async (): Promise<boolean> => {
        if (this.leaving) {
            return false;
        }
        this.leaving = true;
        return this.dismiss();
    };

    /** A tap beside the card closes the dialog. */
    startTouch = (event: GestureResponderEvent) => {
        const target = (event as any)?._targetInst;

        if (target?.pendingProps?.testID === OVERLAY_TEST_ID) {
            event?.preventDefault?.();
            event?.stopPropagation?.();
            this.dismiss();
        }
    };

    copyId = () => {
        const { nft } = this.props;

        Clipboard.setString(nft.token);
        Toast(Localize.t('global.copiedToClipboard'));
    };

    onImageError = () => {
        this.setState({ imageFailed: true });
    };

    onHeaderLayout = (event: LayoutChangeEvent) => {
        const headerHeight = Math.ceil(event.nativeEvent.layout.height);
        const { headerHeight: known } = this.state;

        if (headerHeight !== known) {
            this.setState({ headerHeight });
        }
    };

    /** The content under the picture: its height says how much room the picture can have. */
    onRestLayout = (event: LayoutChangeEvent) => {
        const restHeight = Math.ceil(event.nativeEvent.layout.height) + CONTENT_PADDING;
        const { restHeight: known } = this.state;

        if (restHeight !== known) {
            this.setState({ restHeight });
        }
    };

    /** The viewer xApp: what a tap on the NFT opened before this dialog was there. */
    onViewerPress = async () => {
        const { nft } = this.props;

        if (!(await this.closeForAction())) {
            return;
        }

        Navigator.showModal<XAppBrowserModalProps>(
            AppScreens.Modal.XAppBrowser,
            {
                identifier: AppConfig.xappIdentifiers.nftInfo,
                params: {
                    token: nft.token,
                },
                origin: XAppOrigin.XUMM,
            },
            {
                modalTransitionStyle: OptionsModalTransitionStyle.coverVertical,
                modalPresentationStyle: OptionsModalPresentationStyle.overFullScreen,
            },
        );
    };

    openAction = async (action: NFTAction) => {
        const { account, nft } = this.props;
        const { kind, block, offers } = this.state;

        if (block || !(await this.closeForAction())) {
            return;
        }

        Navigator.push<NFTActionViewProps>(AppScreens.Transaction.NFTAction, {
            account,
            nft,
            action,
            kind,
            offers,
        });
    };

    onSendPress = () => this.openAction(NFTAction.Send);

    onSellPress = () => this.openAction(NFTAction.Sell);

    /** End the open sell offers of the account for this NFT, through the review screen. */
    onCancelOfferPress = async () => {
        const { account, nft } = this.props;
        const { kind, offers, block } = this.state;

        if (block || !offers) {
            return;
        }

        const transaction = nftCancelOffersTransaction({ kind, account: account.address, id: nft.token, offers });
        if (!transaction || !(await this.closeForAction())) {
            return;
        }

        const payload = Payload.build(transaction as any);

        Navigator.showModal<ReviewTransactionModalProps<any>>(
            AppScreens.Modal.ReviewTransaction,
            {
                payload,
            },
            { modalPresentationStyle: OptionsModalPresentationStyle.fullScreen },
        );
    };

    getName = (): string => {
        const { nft } = this.props;

        return nft.name || `[${Localize.t('global.noNameFound')}]`;
    };

    getImageSource = () => {
        const { nft } = this.props;
        const { imageFailed } = this.state;

        if (!hasOwnNFTImage(nft.image) || imageFailed) {
            return StyleService.getImage('ImageBlankNFT');
        }
        return { uri: nft.image };
    };

    /** One line for the open sell offer of the account ("Offered for 5 XAH to anyone"). */
    getOfferText = (offers: NFTOpenOffer[]): string => {
        const [offer] = offers;
        const { value, currency } = nftOfferAmount(offer.amount, NetworkService.getNativeAsset());

        let text: string;
        if (offer.destination && Number(value) === 0) {
            // what "Send" makes on a network where the recipient must accept
            text = Localize.t('nft.sentWaitingForAccept', { address: offer.destination });
        } else {
            const amount = `${Localize.formatNumber(value)} ${NormalizeCurrencyCode(currency)}`;
            text = offer.destination
                ? Localize.t('nft.offeredToAccount', { amount, address: offer.destination })
                : Localize.t('nft.offeredToAnyone', { amount });
        }

        return offers.length > 1 ? `${text} (+${offers.length - 1})` : text;
    };

    getBlockText = (block: NFTActionBlock): string => {
        switch (block) {
            case NFTActionBlock.ReadOnly:
                return Localize.t('nft.blockReadOnly');
            case NFTActionBlock.NotActivated:
                return Localize.t('account.yourAccountIsNotActivated');
            case NFTActionBlock.NotTransferable:
                return Localize.t('nft.blockNotTransferable');
            default:
                return Localize.t('global.unableToConnectToXRPLNodePleaseCheckYourConnection');
        }
    };

    renderOffer = () => {
        const { offers, block } = this.state;

        if (!offers || offers.length === 0) {
            return null;
        }

        return (
            <View testID="nft-open-offer" style={styles.offerContainer}>
                <Text style={styles.offerText}>{this.getOfferText(offers)}</Text>
                {!block && (
                    <Button
                        testID="nft-cancel-offer-button"
                        roundedMini
                        light
                        style={styles.offerCancel}
                        label={Localize.t('events.cancelOffer')}
                        onPress={this.onCancelOfferPress}
                    />
                )}
            </View>
        );
    };

    render() {
        const { nft } = this.props;
        const { block, imageFailed, headerHeight, restHeight } = this.state;

        // the blank picture is small: at the size of the picture box it is not sharp
        const blankImage = !hasOwnNFTImage(nft.image) || imageFailed;
        // the picture leaves room for what is under it: the buttons stay on the screen of a low window
        const imageSize = nftDialogImageSize({
            max: IMAGE_SIZE,
            cardMaxHeight: CARD_MAX_HEIGHT,
            headerHeight,
            restHeight,
        });
        const imageSide = { width: imageSize, height: imageSize };

        const interpolateColor = this.animatedColor.interpolate({
            inputRange: [0, 150],
            outputRange: ['rgba(0,0,0,0)', 'rgba(0,0,0,0.8)'],
        });

        return (
            <View onTouchStart={this.startTouch} style={styles.root}>
                {/* next to the element that fades, not in it: that element cuts off what is outside it */}
                <OverlayEndFill style={{ backgroundColor: interpolateColor, opacity: this.animatedOpacity }} />
                <Animated.View
                    needsOffscreenAlphaCompositing
                    testID={OVERLAY_TEST_ID}
                    style={[
                        styles.container,
                        {
                            opacity: this.animatedOpacity,
                            backgroundColor: interpolateColor,
                        },
                    ]}
                >
                    <SideSafeAreaFill end={false} style={{ backgroundColor: interpolateColor }} />
                    <AnimatedAndroidPaneCard scrollable={false} style={styles.visibleContent}>
                        <View style={styles.headerContainer} onLayout={this.onHeaderLayout}>
                            <Text style={styles.headerTitle} numberOfLines={1} accessibilityRole="header">
                                {Localize.t('global.nft')}
                            </Text>
                            <Button
                                testID="nft-actions-close-button"
                                label={Localize.t('global.close')}
                                roundedSmall
                                light
                                onPress={this.dismiss}
                            />
                        </View>
                        <ScrollView
                            bounces={false}
                            contentContainerStyle={styles.contentContainer}
                            indicatorStyle={StyleService.isDarkMode() ? 'white' : 'default'}
                        >
                            <View
                                testID="nft-actions-image-box"
                                style={[
                                    styles.imageContainer,
                                    blankImage ? styles.imageContainerBlank : imageSide,
                                ]}
                            >
                                <Image
                                    testID="nft-actions-image"
                                    source={this.getImageSource()}
                                    style={blankImage ? styles.imageBlank : [styles.image, imageSide]}
                                    resizeMode={blankImage ? 'contain' : 'cover'}
                                    onError={this.onImageError}
                                />
                            </View>
                            <View testID="nft-actions-rest" onLayout={this.onRestLayout}>
                                <Text testID="nft-actions-name" style={styles.name} numberOfLines={2}>
                                    {this.getName()}
                                </Text>
                                <TouchableDebounce
                                    testID="nft-actions-id"
                                    accessibilityRole="button"
                                    accessibilityLabel={`${Localize.t('nft.copyId')}: ${nft.token}`}
                                    activeOpacity={0.7}
                                    style={styles.idContainer}
                                    onPress={this.copyId}
                                >
                                    <Text style={styles.id}>{nft.token}</Text>
                                    <Icon name="IconCopy" size={18} style={styles.copyIcon} />
                                </TouchableDebounce>

                                {this.renderOffer()}

                                <View style={[styles.buttonRow, styles.buttonRowContent]}>
                                    <RaisedButton
                                        small
                                        testID="nft-viewer-button"
                                        containerStyle={styles.viewerButton}
                                        icon="IconExternalLink"
                                        iconSize={18}
                                        iconStyle={styles.viewerButtonIcon}
                                        label={Localize.t('nft.openViewer')}
                                        textStyle={styles.viewerButtonText}
                                        onPress={this.onViewerPress}
                                    />
                                </View>

                                {!!block && (
                                    <InfoMessage
                                        testID="nft-actions-block"
                                        type="neutral"
                                        containerStyle={styles.blockMessage}
                                        label={this.getBlockText(block)}
                                    />
                                )}

                                <View
                                    testID="nft-send-row"
                                    style={[styles.buttonRow, !!block && styles.buttonRowBlocked]}
                                    // not possible: one disabled button for a screen reader
                                    accessible={block ? true : undefined}
                                    accessibilityRole={block ? 'button' : undefined}
                                    accessibilityState={block ? { disabled: true } : undefined}
                                    accessibilityLabel={block ? Localize.t('nft.sendFree') : undefined}
                                >
                                    {/* the row is the element then: not also the button in it (Android) */}
                                    <View
                                        style={styles.buttonRowContent}
                                        accessibilityElementsHidden={!!block}
                                        importantForAccessibility={block ? 'no-hide-descendants' : 'auto'}
                                    >
                                        <RaisedButton
                                            small
                                            testID="nft-send-button"
                                            isDisabled={!!block}
                                            containerStyle={styles.sendButton}
                                            icon="IconV2Send"
                                            iconSize={18}
                                            iconStyle={styles.sendButtonIcon}
                                            label={Localize.t('nft.sendFree')}
                                            textStyle={styles.sendButtonText}
                                            onPress={this.onSendPress}
                                        />
                                    </View>
                                </View>
                                <View
                                    testID="nft-sell-row"
                                    style={[styles.buttonRow, !!block && styles.buttonRowBlocked]}
                                    // not possible: one disabled button for a screen reader
                                    accessible={block ? true : undefined}
                                    accessibilityRole={block ? 'button' : undefined}
                                    accessibilityState={block ? { disabled: true } : undefined}
                                    accessibilityLabel={block ? Localize.t('nft.sellOffer') : undefined}
                                >
                                    {/* the row is the element then: not also the button in it (Android) */}
                                    <View
                                        style={styles.buttonRowContent}
                                        accessibilityElementsHidden={!!block}
                                        importantForAccessibility={block ? 'no-hide-descendants' : 'auto'}
                                    >
                                        <RaisedButton
                                            small
                                            testID="nft-sell-button"
                                            isDisabled={!!block}
                                            containerStyle={styles.sellButton}
                                            icon="IconCoins"
                                            iconSize={18}
                                            iconStyle={styles.sellButtonIcon}
                                            label={Localize.t('nft.sellOffer')}
                                            textStyle={styles.sellButtonText}
                                            onPress={this.onSellPress}
                                        />
                                    </View>
                                </View>
                            </View>
                        </ScrollView>
                    </AnimatedAndroidPaneCard>
                </Animated.View>
            </View>
        );
    }
}

/* Export Component ==================================================================== */
export default NFTActionsOverlay;
