import { isUndefined } from 'lodash';

import React, { Component } from 'react';
import { View, Text } from 'react-native';

import { AMMVote } from '@common/libs/ledger/transactions';

import { CurrencyElement } from '@components/Modules';

import Localize from '@locale';

import styles from '../styles';

import { TemplateProps } from '../types';
import { SameCodeWarning } from './AmountIssuer';
/* types ==================================================================== */
export interface Props extends Omit<TemplateProps, 'transaction'> {
    transaction: AMMVote;
}

export interface State {}

/* Component ==================================================================== */
class AMMVoteTemplate extends Component<Props, State> {
    constructor(props: Props) {
        super(props);

        this.state = {};
    }

    render() {
        const { transaction } = this.props;

        return (
            <>
                {/* the same currency code from two issuers: two different tokens that look the same */}
                <SameCodeWarning amounts={[transaction.Asset, transaction.Asset2]} />

                {!isUndefined(transaction.Asset) && (
                    <>
                        <Text style={styles.label}>{Localize.t('events.asset')}</Text>
                        <View style={styles.contentBox}>
                            <CurrencyElement issuer={transaction.Asset.issuer} currency={transaction.Asset.currency} />
                        </View>
                    </>
                )}

                {!isUndefined(transaction.Asset2) && (
                    <>
                        <Text style={styles.label}>{Localize.t('events.asset2')}</Text>
                        <View style={styles.contentBox}>
                            <CurrencyElement
                                issuer={transaction.Asset2.issuer}
                                currency={transaction.Asset2.currency}
                            />
                        </View>
                    </>
                )}

                {!isUndefined(transaction.TradingFee) && (
                    <>
                        <Text style={styles.label}>{Localize.t('events.tradingFee')}</Text>
                        <View style={styles.contentBox}>
                            <Text style={styles.value}>{transaction.TradingFee}%</Text>
                        </View>
                    </>
                )}
            </>
        );
    }
}

export default AMMVoteTemplate;
