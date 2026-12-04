import React, { Component } from 'react';
import { View, Text, InteractionManager } from 'react-native';

import { Clawback } from '@common/libs/ledger/transactions';

import { AmountText } from '@components/General';

import Localize from '@locale';

import styles from '../styles';

import { TemplateProps } from '../types';
import AmountIssuer, { classicIssuer } from './AmountIssuer';
import { AccountElement, MPTWidget } from '@components/Modules';
import { AppStyles } from '@theme/index';
import { ComponentTypes } from '@services/NavigationService';
import LedgerService from '@services/LedgerService';
import NetworkService from '@services/NetworkService';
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

        // Who holds the token that is taken back (ledger rule):
        // - an issued token: the `issuer` of the Amount, always. The issuer of the token is the account of the
        //   transaction. A Holder field next to an issued amount does not change that: it shows as a field
        //   of its own below, not as the holder.
        // - an MPT: the Holder field.
        const isMPT = !!transaction.Amount?.mpt_issuance_id;
        // also an amount with the native code and an issuer: the `issuer` is on screen as the holder
        const issuedAmount =
            !!transaction.Amount &&
            !isMPT &&
            (transaction.Amount.issuer !== undefined ||
                transaction.Amount.currency !== NetworkService.getNativeAsset());
        const holderValue: unknown = issuedAmount ? transaction.Amount!.issuer : transaction.Holder;
        const holder = classicIssuer(holderValue);
        // a request can leave the Account out: the account that signs is the account of the transaction
        const issuer = transaction.Account ?? source?.address;

        return (
            <>
                {(issuedAmount || isMPT || holderValue !== undefined) && (
                    <>
                        <View style={styles.label}>
                            <Text style={[AppStyles.subtext, AppStyles.bold, AppStyles.colorGrey]}>
                                {Localize.t('global.holder')}
                            </Text>
                        </View>
                        {holder ? (
                            <AccountElement
                                address={holder}
                                containerStyle={[styles.contentBox, styles.addressContainer]}
                            />
                        ) : (
                            // no account to take the token from: the review says so, it does not hide the row
                            <View testID="clawback-holder-invalid" style={styles.contentBox}>
                                <Text style={styles.amountIssuerNoAddress}>{Localize.t('global.invalidAddress')}</Text>
                                {typeof holderValue === 'string' && !!holderValue && (
                                    <Text selectable style={styles.amountIssuerRaw}>
                                        {holderValue}
                                    </Text>
                                )}
                            </View>
                        )}
                    </>
                )}

                <Text style={styles.label}>{Localize.t('global.amount')}</Text>
                <View style={styles.contentBox}>
                    {transaction.Amount ? (
                        <AmountText
                            value={transaction.Amount.value}
                            currency={transaction.Amount.currency}
                            style={styles.amount}
                            immutable
                        />
                    ) : (
                        // a request without an Amount: the review says so, it does not stop
                        <Text testID="clawback-no-amount" style={styles.value}>
                            {Localize.t('global.empty')}
                        </Text>
                    )}
                    <AmountIssuer
                        row="amount"
                        issuer={issuedAmount ? issuer : undefined}
                        amount={isMPT ? transaction.Amount : undefined}
                    />
                </View>

                {issuedAmount && transaction.Holder !== undefined && (
                    // not the holder of an issued token (that is the `issuer` of the amount): a field of its own
                    <View testID="clawback-holder-field">
                        <Text style={styles.label}>{Localize.t('payload.extraFields')}</Text>
                        <View style={styles.contentBox}>
                            <Text selectable style={[styles.value, AppStyles.bold]}>
                                Holder
                            </Text>
                            <Text selectable style={styles.value}>
                                {String(transaction.Holder)}
                            </Text>
                        </View>
                    </View>
                )}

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
