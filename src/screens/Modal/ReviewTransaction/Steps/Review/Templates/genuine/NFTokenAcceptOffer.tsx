import React, { Component } from 'react';
import { View, Text } from 'react-native';

import { NFTokenAcceptOffer } from '@common/libs/ledger/transactions';
import { AmountType } from '@common/libs/ledger/parser/types';

import { AmountText, ExpandableView } from '@components/General';

import Localize from '@locale';

import NFTokenOfferTemplate from '../objects/NFTokenOffer';

import styles from '../styles';

import { TemplateProps } from '../types';
import AmountIssuer, { SameCodeWarning } from './AmountIssuer';
/* types ==================================================================== */
export interface Props extends Omit<TemplateProps, 'transaction'> {
    transaction: NFTokenAcceptOffer;
}

export interface State {
    // the amount of each offer, once the offer is read from the ledger
    sellAmount?: AmountType;
    buyAmount?: AmountType;
}
/* Component ==================================================================== */
class NFTokenAcceptOfferTemplate extends Component<Props, State> {
    constructor(props: Props) {
        super(props);

        this.state = {};
    }

    onSellOfferAmount = (sellAmount?: AmountType) => this.setState({ sellAmount });

    onBuyOfferAmount = (buyAmount?: AmountType) => this.setState({ buyAmount });

    renderOffer = (id: string, side: 'buy' | 'sell') => {
        const { transaction, source, innerBatch, batchCreatedNFTokenOffers } = this.props;
        return (
            <ExpandableView
                expanded
                title={id}
                titleStyle={styles.value}
                containerStyle={styles.objectTemplateContainer}
                contentContainerStyle={styles.objectTemplateChildContainer}
            >
                <NFTokenOfferTemplate
                    transaction={transaction}
                    source={source}
                    nfTokenOffer={id}
                    createdInBatch={Boolean(innerBatch && batchCreatedNFTokenOffers?.get(id.toUpperCase()) === side)}
                    onAmount={side === 'sell' ? this.onSellOfferAmount : this.onBuyOfferAmount}
                />
            </ExpandableView>
        );
    };

    render() {
        const { transaction } = this.props;
        const { sellAmount, buyAmount } = this.state;

        return (
            <>
                {/* the two offers and the broker fee are for one token: the same code, two issuers */}
                <SameCodeWarning amounts={[sellAmount, buyAmount, transaction.NFTokenBrokerFee]} />

                {transaction.NFTokenSellOffer && (
                    <>
                        <Text style={styles.label}>
                            {Localize.t('global.accept')}: {Localize.t('global.sellOffer')}
                        </Text>
                        {this.renderOffer(transaction.NFTokenSellOffer, 'sell')}
                    </>
                )}

                {transaction.NFTokenBuyOffer && (
                    <>
                        <Text style={styles.label}>
                            {Localize.t('global.accept')}: {Localize.t('global.buyOffer')}
                        </Text>
                        {this.renderOffer(transaction.NFTokenBuyOffer, 'buy')}
                    </>
                )}

                {transaction.NFTokenBrokerFee && (
                    <>
                        <Text style={styles.label}>{Localize.t('global.brokerFee')}</Text>
                        <View style={styles.contentBox}>
                            <AmountText
                                value={transaction.NFTokenBrokerFee.value}
                                currency={transaction.NFTokenBrokerFee.currency}
                                style={styles.amount}
                                immutable
                            />
                            <AmountIssuer
                                row="brokerfee"
                                issuer={transaction.NFTokenBrokerFee.issuer}
                                amount={transaction.NFTokenBrokerFee}
                            />
                        </View>
                    </>
                )}
            </>
        );
    }
}

export default NFTokenAcceptOfferTemplate;
