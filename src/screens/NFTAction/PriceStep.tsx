/**
 * NFT action / Price step (issue 829): the price of a sell offer and who can accept it.
 *
 * The same rows as the details step of Send: the asset, then the amount. The assets are the native asset
 * and the tokens of the account; an NFT that its issuer limits to the native asset has only that one.
 */
import React, { Component } from 'react';
import { Text, View } from 'react-native';

import { AccountModel, TrustLineModel } from '@store/models';

import { isNFTPriceValid, NFTKind, NFTOpenOffer, NFTPrice, nftSellsForNativeOnly } from '@common/utils/nft';

import NetworkService from '@services/NetworkService';

import { AmountInput, Button, Footer, InfoMessage, KeyboardAwareScrollView, RadioButton } from '@components/General';
import { AmountValueType } from '@components/General/AmountInput';
import { CurrencyPicker } from '@components/Modules';

import Localize from '@locale';

import { AppColors, AppStyles } from '@theme';
// the rows look as those of Send
import sendStyles from '@screens/Send/Steps/Details/styles';
import styles from './styles';

/* Types ==================================================================== */
interface Props {
    account: AccountModel;
    kind: NFTKind;
    id: string;
    offers?: NFTOpenOffer[];
    toAnyone: boolean;
    priceToken: TrustLineModel | string;
    priceValue: string;
    onToAnyoneChange: (toAnyone: boolean) => void;
    onPriceTokenChange: (token: TrustLineModel | string) => void;
    onPriceValueChange: (value: string) => void;
    onNext: () => void;
    onBack: () => void;
}

/** The price as the transaction takes it, from the asset and the value of the step. */
const priceOf = (token: TrustLineModel | string, value: string): NFTPrice => {
    if (typeof token === 'string') {
        return { value };
    }
    return { value, currency: token.currency.currencyCode, issuer: token.currency.issuer };
};

/**
 * The assets for the price: the native asset, and the tokens that the account holds on a trust line.
 * Not the total of a token that the account issues itself, a line that the account is the issuer of, an
 * asset of another kind (an MPT is no price of an NFT offer).
 */
const priceTokens = (account: AccountModel, kind: NFTKind, id: string): Array<TrustLineModel | string> => {
    const native = NetworkService.getNativeAsset();
    if (nftSellsForNativeOnly(kind, id)) {
        return [native];
    }
    const lines = account.lines ? Array.from(account.lines.sorted([['order', false]])) : [];
    return [
        native,
        ...lines.filter(
            (line) => !line.obligation && !line.isMPToken() && !line.isExternalAsset() && !line.isIssuerSide(),
        ),
    ];
};

/* Component ==================================================================== */
class PriceStep extends Component<Props> {
    private amountInput = React.createRef<typeof AmountInput | null>();

    onNextPress = () => {
        const { priceToken, priceValue, onNext } = this.props;

        if (isNFTPriceValid(priceOf(priceToken, priceValue))) {
            onNext();
        }
    };

    focusAmount = () => {
        (this.amountInput.current as any)?.focus();
    };

    render() {
        const { account, kind, id, offers, toAnyone, priceToken, priceValue } = this.props;
        const { onToAnyoneChange, onPriceTokenChange, onPriceValueChange, onBack } = this.props;

        const valid = isNFTPriceValid(priceOf(priceToken, priceValue));
        const hasOffer = !!offers && offers.length > 0;

        return (
            <View testID="nft-price-view" style={sendStyles.container}>
                <KeyboardAwareScrollView style={[AppStyles.flex1, AppStyles.stretchSelf]}>
                    <View style={sendStyles.rowItem}>
                        <InfoMessage
                            testID="nft-sell-explain"
                            type="info"
                            containerStyle={styles.notice}
                            label={Localize.t('nft.sellExplain')}
                        />
                        {hasOffer && (
                            <InfoMessage
                                testID="nft-sell-open-offer"
                                type="warning"
                                containerStyle={styles.notice}
                                label={Localize.t(
                                    kind === 'URIToken' ? 'nft.sellReplacesOffer' : 'nft.sellKeepsOffers',
                                )}
                            />
                        )}
                    </View>

                    {/* Who can accept the offer */}
                    <View style={[sendStyles.rowItem, styles.options]}>
                        <RadioButton
                            testID="nft-sell-to-anyone"
                            style={styles.option}
                            checked={toAnyone}
                            value
                            label={Localize.t('nft.toAnyone')}
                            onPress={onToAnyoneChange}
                        />
                        <RadioButton
                            testID="nft-sell-to-recipient"
                            style={styles.option}
                            checked={!toAnyone}
                            value={false}
                            label={Localize.t('nft.toRecipient')}
                            onPress={onToAnyoneChange}
                        />
                        <Text testID="nft-sell-who-hint" style={styles.optionHint}>
                            {Localize.t(toAnyone ? 'nft.toAnyoneDesc' : 'nft.toRecipientDesc')}
                        </Text>
                    </View>

                    {/* Asset */}
                    <View style={sendStyles.rowItem}>
                        <View style={sendStyles.rowTitle}>
                            <Text style={[AppStyles.subtext, AppStyles.bold, AppStyles.colorGrey]}>
                                {Localize.t('global.asset')}
                            </Text>
                        </View>
                        <CurrencyPicker
                            account={account}
                            onSelect={onPriceTokenChange}
                            currencies={priceTokens(account, kind, id)}
                            selectedItem={priceToken}
                        />
                        {nftSellsForNativeOnly(kind, id) && (
                            <Text testID="nft-price-native-only" style={styles.hint}>
                                {Localize.t('nft.onlyNativePrice', { nativeAsset: NetworkService.getNativeAsset() })}
                            </Text>
                        )}
                    </View>

                    {/* Price */}
                    <View style={sendStyles.rowItem}>
                        <View style={[sendStyles.rowTitle, styles.titleTight]}>
                            <Text style={[AppStyles.subtext, AppStyles.bold, AppStyles.colorGrey]}>
                                {Localize.t('nft.price')}
                            </Text>
                        </View>
                        <View style={sendStyles.amountContainer}>
                            <View style={AppStyles.flex1}>
                                <AmountInput
                                    ref={this.amountInput as any}
                                    testID="nft-price-input"
                                    value={priceValue}
                                    valueType={
                                        typeof priceToken === 'string' ? AmountValueType.Native : AmountValueType.IOU
                                    }
                                    fractional
                                    onChange={onPriceValueChange}
                                    style={sendStyles.amountInput}
                                    placeholderTextColor={AppColors.grey}
                                    returnKeyType="done"
                                />
                            </View>
                            <Button
                                onPress={this.focusAmount}
                                style={[sendStyles.editButton, AppStyles.marginRightSml]}
                                roundedMini
                                iconSize={15}
                                iconStyle={AppStyles.imgColorGrey}
                                light
                                icon="IconEdit"
                            />
                        </View>
                        {!valid && (
                            <Text testID="nft-price-above-zero" style={styles.hint}>
                                {Localize.t('nft.priceAboveZero')}
                            </Text>
                        )}
                    </View>
                </KeyboardAwareScrollView>

                {/* Bottom Bar */}
                <Footer style={AppStyles.row} safeArea>
                    <View style={[AppStyles.flex1, AppStyles.paddingRightSml]}>
                        <Button
                            testID="back-button"
                            light
                            label={Localize.t('global.back')}
                            icon="IconChevronLeft"
                            onPress={onBack}
                        />
                    </View>
                    <View style={AppStyles.flex2}>
                        <Button
                            testID="next-button"
                            textStyle={AppStyles.strong}
                            isDisabled={!valid}
                            label={Localize.t('global.next')}
                            icon="IconChevronRight"
                            iconPosition="right"
                            iconStyle={AppStyles.imgColorWhite}
                            onPress={this.onNextPress}
                        />
                    </View>
                </Footer>
            </View>
        );
    }
}

/* Export ==================================================================== */
export { priceOf, priceTokens };
export default PriceStep;
