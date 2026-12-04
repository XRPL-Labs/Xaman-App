import React, { Component } from 'react';
import { View, Text, InteractionManager } from 'react-native';

import { Clawback } from '@common/libs/ledger/transactions';

import { AmountText } from '@components/General';

import Localize from '@locale';

import styles from '../styles';

import { TemplateProps } from '../types';
import AmountIssuer from './AmountIssuer';
import { AccountElement, MPTWidget } from '@components/Modules';
import { AppStyles } from '@theme/index';
import { ComponentTypes } from '@services/NavigationService';
import LedgerService from '@services/LedgerService';
import { MPTokenIssuance } from '@common/libs/ledger/objects';
import { settleLedgerFetches } from '@screens/Modal/ReviewTransaction/settleLedgerFetches';
/* types ==================================================================== */
export interface Props extends Omit<TemplateProps, 'transaction'> {
    transaction: Clawback;
}

export interface State {
    mptIssuanceDetails?: MPTokenIssuance;
}

/* Component ==================================================================== */
class ClawbackTemplate extends Component<Props, State> {
    constructor(props: Props) {
        super(props);

        this.state = {
            mptIssuanceDetails: undefined,
        };
    }

    isMPTAmount = () => {
        const { transaction } = this.props;
        return transaction?.Amount &&
            typeof transaction?.Amount !== 'string' &&
            transaction.Amount?.mpt_issuance_id && 
            String(transaction.Amount.mpt_issuance_id).length === 48;
    };

    fetchMPTDetails = async () => {
        const { transaction } = this.props;

        if (this.isMPTAmount()) {
            const fetched = await settleLedgerFetches([
                LedgerService.getLedgerEntry({
                    command: 'ledger_entry',
                    mpt_issuance: transaction?.Amount?.mpt_issuance_id,
                }),
            ]);

            if (!fetched.ok) {
                // leave issuance details unset; review can still continue
                return;
            }

            const [issuance] = fetched.values;

            if ((issuance as any)?.node) {
                this.setState({
                    mptIssuanceDetails: (issuance as any).node as MPTokenIssuance,
                });
            }
        }
    };

    componentDidMount() {
        InteractionManager.runAfterInteractions(() => {
            // fetch mpt details
            this.fetchMPTDetails();
        });
    }

    render() {
        const { transaction, source } = this.props;
        const {
            mptIssuanceDetails,
        } = this.state;

        // A Clawback of an issued token has no Holder field: the `issuer` of its Amount is the account that
        // holds the token, and the issuer of the token is the account of the transaction.
        const issuedAmount = !transaction.Amount?.mpt_issuance_id && !!transaction.Amount?.issuer;
        const holder = transaction.Holder ?? (issuedAmount ? transaction.Amount!.issuer : undefined);

        return (
            <>
                {holder && (
                    <>
                        <View style={styles.label}>
                            <Text style={[AppStyles.subtext, AppStyles.bold, AppStyles.colorGrey]}>
                                {Localize.t('global.holder')}
                            </Text>
                        </View>
                        <AccountElement
                            address={holder}
                            containerStyle={[styles.contentBox, styles.addressContainer]}
                        />
                    </>
                )}

                <Text style={styles.label}>{Localize.t('global.amount')}</Text>
                <View style={styles.contentBox}>
                    <AmountText
                        value={transaction.Amount!.value}
                        currency={transaction.Amount!.currency}
                        style={styles.amount}
                        immutable
                    />
                    <AmountIssuer row="amount" issuer={issuedAmount ? transaction.Account : undefined} />
                </View>

                {mptIssuanceDetails && (
                    <>
                        <Text style={[
                            styles.label,
                            AppStyles.marginTopSml,
                        ]}>{Localize.t('mptokenIssuance.explainerTitle')}</Text>
                        <MPTWidget
                            isPaymentScreen
                            labelStyle={[styles.label, styles.labelSmall]}
                            contentStyle={[
                                styles.contentBox,
                                styles.value,
                                styles.valueSmall,
                            ]}
                            item={mptIssuanceDetails!}
                            account={source}
                            componentType={ComponentTypes.Unknown}
                        />
                    </>
                )}
            </>
        );
    }
}

export default ClawbackTemplate;
