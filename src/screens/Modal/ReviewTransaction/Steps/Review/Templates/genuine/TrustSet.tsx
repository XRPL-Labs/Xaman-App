import React, { Component } from 'react';
import { View, Text, InteractionManager } from 'react-native';

import LedgerService from '@services/LedgerService';

import { TrustLineModel } from '@store/models';

import { TrustSet } from '@common/libs/ledger/transactions';

import { NormalizeCurrencyCode } from '@common/utils/monetary';
import { isSameCurrencyCode } from '@common/utils/currencyCode';
import { isIssuerRippleFixShape } from '@common/utils/trustLineSide';

import { AmountText, InfoMessage } from '@components/General';
import { AccountElement } from '@components/Modules';

import Localize from '@locale';

import { AppStyles } from '@theme';
import styles from '../styles';

import TokenDetails from './TokenDetails';

import { TemplateProps } from '../types';
/* types ==================================================================== */
export interface Props extends Omit<TemplateProps, 'transaction'> {
    transaction: TrustSet;
}

export interface State {
    isLoadingIssuerFee: boolean;
    issuerFee: number;
    isSetDefaultState: boolean;
}

/* Component ==================================================================== */
class TrustSetTemplate extends Component<Props, State> {
    constructor(props: Props) {
        super(props);

        this.state = {
            isLoadingIssuerFee: true,
            issuerFee: 0,
            isSetDefaultState: false,
        };
    }

    componentDidMount() {
        InteractionManager.runAfterInteractions(() => {
            this.setTokenDefaultState();
            this.setIssuerTransferFee();
        });
    }

    /**
     * issue 725: the app made this TrustSet as the repair of an issuer (it clears No Ripple on the issuer side): the
     * mark of the app AND exactly the shape of that Fix (only tfClearNoRipple, no quality field)
     */
    isIssuerLineRepair = () => {
        const { payload, transaction } = this.props;
        return payload?.issuerRepair === 'line' && isIssuerRippleFixShape(transaction.JsonRaw ?? {});
    };

    setTokenDefaultState = () => {
        const { transaction, source } = this.props;

        // the repair of an issuer keeps the line (and its limit): it is not a "Remove"
        if (this.isIssuerLineRepair()) {
            return;
        }

        // check if trustLine is setting to the default state
        const line = source.lines?.find(
            (token: TrustLineModel) =>
                token.currency.issuer === transaction.Issuer &&
                isSameCurrencyCode(token.currency.currencyCode, transaction.Currency),
        );

        if (!line) {
            return;
        }

        if (
            ((source.flags?.defaultRipple && transaction.Flags?.tfClearNoRipple) ||
                (!source.flags?.defaultRipple && transaction.Flags?.tfSetNoRipple)) &&
            (!line.freeze || (line.freeze && transaction.Flags?.tfClearFreeze)) &&
            transaction.Limit === 0
        ) {
            this.setState({
                isSetDefaultState: true,
            });
        }
    };

    setIssuerTransferFee = () => {
        const { transaction, source } = this.props;
        // get transfer rate from issuer account; for the repair of an issuer that is the account itself (the other
        // account of the line is a holder)
        LedgerService.getAccountTransferRate(this.isIssuerLineRepair() ? source.address : transaction.Issuer)
            .then((issuerFee) => {
                if (issuerFee) {
                    this.setState({
                        issuerFee,
                    });
                }
            })
            .catch(() => {
                // ignore
            })
            .finally(() => {
                this.setState({
                    isLoadingIssuerFee: false,
                });
            });
    };

    render() {
        const { transaction, payload, source } = this.props;
        const { isLoadingIssuerFee, issuerFee, isSetDefaultState } = this.state;

        const issuerLineRepair = this.isIssuerLineRepair();
        // what the dialog of the Fix told (display only, issue 725)
        const notes = issuerLineRepair ? payload?.issuerRepairNotes : undefined;
        const token = NormalizeCurrencyCode(transaction.Currency);

        return (
            <>
                {issuerLineRepair && (
                    <View style={styles.signersContainer}>
                        {notes?.exposedLines && (
                            <InfoMessage
                                testID="issuer-repair-exposed-lines"
                                type="warning"
                                containerStyle={styles.extraFieldsWarning}
                                label={Localize.t('asset.issuerLineRepairOtherLinesRisk', { token })}
                            />
                        )}
                        <InfoMessage
                            testID="issuer-repair-explanation"
                            type="info"
                            label={[
                                Localize.t('asset.issuerLineRepairReview', { token }),
                                Localize.t('asset.issuerLineRepairOtherLines', { token }),
                                notes?.reserve &&
                                    Localize.t('asset.issuerLineRepairReserve', { reserve: notes.reserve }),
                                notes?.reserveTooLow && Localize.t('asset.issuerLineRepairReserveTooLow'),
                            ]
                                .filter(Boolean)
                                .join('\n\n')}
                        />
                    </View>
                )}
                <Text style={styles.label}>{Localize.t('global.asset')}</Text>
                {/* the token first, then who issues it. In the repair of an issuer the account itself issues it */}
                <TokenDetails
                    issuer={issuerLineRepair ? source.address : transaction.Issuer}
                    currency={transaction.Currency}
                />

                <View style={styles.label}>
                    <Text
                        testID={issuerLineRepair ? 'issuer-repair-holder-label' : undefined}
                        style={[AppStyles.subtext, AppStyles.bold, AppStyles.colorGrey]}
                    >
                        {Localize.t(issuerLineRepair ? 'global.holder' : 'global.issuer')}
                    </Text>
                </View>
                <AccountElement
                    address={transaction.Issuer}
                    containerStyle={[styles.contentBox, styles.addressContainer]}
                />

                <Text style={styles.label}>{Localize.t('global.issuerFee')}</Text>
                <View style={styles.contentBox}>
                    <Text style={styles.value}>{isLoadingIssuerFee ? 'Loading...' : `${issuerFee}%`}</Text>
                </View>

                <Text style={styles.label}>{Localize.t('global.balanceLimit')}</Text>
                <View style={styles.contentBox}>
                    {isSetDefaultState ? (
                        <Text style={[styles.value, AppStyles.colorRed]}>{Localize.t('asset.removeAsset')}</Text>
                    ) : (
                        <AmountText style={styles.value} value={transaction.Limit} immutable />
                    )}
                </View>

                {typeof transaction.QualityIn === 'number' && (
                    <>
                        <Text style={styles.label}>{Localize.t('trustset.qualityIn')}</Text>
                        <View style={styles.contentBox}>
                            <Text style={styles.value}>{String(transaction.QualityIn)}</Text>
                        </View>
                    </>
                )}

                {typeof transaction.QualityOut === 'number' && (
                    <>
                        <Text style={styles.label}>{Localize.t('trustset.qualityOut')}</Text>
                        <View style={styles.contentBox}>
                            <Text style={styles.value}>{String(transaction.QualityOut)}</Text>
                        </View>
                    </>
                )}
            </>
        );
    }
}

export default TrustSetTemplate;
