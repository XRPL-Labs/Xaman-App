import React, { Component } from 'react';
import { View, Text } from 'react-native';

import { NFTokenCreateOffer } from '@common/libs/ledger/transactions';

import { FormatDate } from '@common/utils/date';

import { AmountText } from '@components/General';
import { AccountElement, NFTokenElement } from '@components/Modules';

import Localize from '@locale';

import { AppStyles } from '@theme';
import styles from '../styles';

import { TemplateProps } from '../types';
import AmountIssuer from './AmountIssuer';
/* types ==================================================================== */
export interface Props extends Omit<TemplateProps, 'transaction'> {
    transaction: NFTokenCreateOffer;
}

export interface State {}

/* Component ==================================================================== */
class NFTokenCreateOfferTemplate extends Component<Props, State> {
    constructor(props: Props) {
        super(props);

        this.state = {};
    }

    render() {
        const { transaction, source } = this.props;

        return (
            <>
                {transaction.Destination && (
                    <>
                        <View style={styles.label}>
                            <Text style={[AppStyles.subtext, AppStyles.bold, AppStyles.colorGrey]}>
                                {Localize.t('global.destination')}
                            </Text>
                        </View>
                        <AccountElement
                            address={transaction.Destination}
                            containerStyle={[styles.contentBox, styles.addressContainer]}
                        />
                    </>
                )}

                {transaction.Owner && (
                    <>
                        <View style={styles.label}>
                            <Text style={[AppStyles.subtext, AppStyles.bold, AppStyles.colorGrey]}>
                                {Localize.t('global.owner')}
                            </Text>
                        </View>
                        <AccountElement
                            address={transaction.Owner}
                            containerStyle={[styles.contentBox, styles.addressContainer]}
                        />
                    </>
                )}

                {transaction.Amount && (
                    <>
                        <Text style={styles.label}>{Localize.t('global.amount')}</Text>
                        <View style={styles.contentBox}>
                            <AmountText
                                value={transaction.Amount.value}
                                currency={transaction.Amount.currency}
                                style={styles.amount}
                                immutable
                            />
                            <AmountIssuer row="amount" issuer={transaction.Amount.issuer} amount={transaction.Amount} />
                        </View>
                    </>
                )}

                {transaction!.NFTokenID && (
                    <>
                        <Text style={styles.label}>{Localize.t('global.nft')}</Text>
                        <View style={styles.contentBox}>
                            <NFTokenElement
                                account={source.address}
                                nfTokenId={transaction!.NFTokenID}
                                truncate={false}
                                containerStyle={styles.nfTokenContainer}
                            />
                        </View>
                    </>
                )}

                {transaction.Expiration && (
                    <>
                        <Text style={styles.label}>{Localize.t('global.expireAfter')}</Text>
                        <View style={styles.contentBox}>
                            <Text style={styles.value}>{FormatDate(transaction.Expiration)}</Text>
                        </View>
                    </>
                )}
            </>
        );
    }
}

export default NFTokenCreateOfferTemplate;
