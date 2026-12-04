import React, { Component } from 'react';
import { View, Text } from 'react-native';

import { EscrowCreate } from '@common/libs/ledger/transactions';

import { FormatDate } from '@common/utils/date';

import { AmountText } from '@components/General';
import { AccountElement } from '@components/Modules';

import Localize from '@locale';

import { AppStyles } from '@theme';
import styles from '../styles';

import { TemplateProps } from '../types';
import AmountIssuer from './AmountIssuer';
/* types ==================================================================== */
export interface Props extends Omit<TemplateProps, 'transaction'> {
    transaction: EscrowCreate;
}

export interface State {}

/* Component ==================================================================== */
class EscrowCreateTemplate extends Component<Props, State> {
    constructor(props: Props) {
        super(props);

        this.state = {};
    }

    render() {
        const { transaction } = this.props;

        return (
            <>
                <View style={styles.label}>
                    <Text style={[AppStyles.subtext, AppStyles.bold, AppStyles.colorGrey]}>
                        {Localize.t('global.to')}
                    </Text>
                </View>
                <AccountElement
                    address={transaction.Destination}
                    tag={transaction.DestinationTag}
                    containerStyle={[styles.contentBox, styles.addressContainer]}
                />

                <Text style={styles.label}>{Localize.t('global.amount')}</Text>
                <View style={styles.contentBox}>
                    <AmountText
                        value={transaction.Amount!.value}
                        currency={transaction.Amount!.currency}
                        style={styles.amount}
                        immutable
                    />
                    <AmountIssuer row="amount" issuer={transaction.Amount!.issuer} amount={transaction.Amount} />
                </View>

                {typeof transaction.FinishAfter !== 'undefined' && (
                    <>
                        <Text style={styles.label}>{Localize.t('global.finishAfter')}</Text>
                        <View style={styles.contentBox}>
                            <Text style={styles.value}>{FormatDate(transaction.FinishAfter)}</Text>
                        </View>
                    </>
                )}

                {typeof transaction.CancelAfter !== 'undefined' && (
                    <>
                        <Text style={styles.label}>{Localize.t('global.cancelAfter')}</Text>
                        <View style={styles.contentBox}>
                            <Text style={styles.value}>{FormatDate(transaction.CancelAfter)}</Text>
                        </View>
                    </>
                )}

                {!!transaction.Condition && (
                    <>
                        <Text style={styles.label}>{Localize.t('global.condition')}</Text>
                        <View style={styles.contentBox}>
                            <Text selectable style={styles.value}>
                                {transaction.Condition}
                            </Text>
                        </View>
                    </>
                )}
            </>
        );
    }
}

export default EscrowCreateTemplate;
