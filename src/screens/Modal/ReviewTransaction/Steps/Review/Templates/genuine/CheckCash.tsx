import { get } from 'lodash';
import React, { Component } from 'react';
import { View, Text, TouchableOpacity, Alert, InteractionManager } from 'react-native';

import { LedgerService, NetworkService } from '@services';
import StyleService from '@services/StyleService';

import { CheckCash, CheckCreate } from '@common/libs/ledger/transactions';

import { NormalizeCurrencyCode } from '@common/utils/monetary';

import { AmountInput, AmountText, Button } from '@components/General';
import { AmountValueType } from '@components/General/AmountInput';
import { AccountElement } from '@components/Modules';

import Localize from '@locale';

import { AppStyles } from '@theme';
import styles from '../styles';

import { TemplateProps } from '../types';
import AmountIssuer, { SameCodeWarning } from './AmountIssuer';
/* types ==================================================================== */
export interface Props extends Omit<TemplateProps, 'transaction'> {
    transaction: CheckCash;
}

export interface State {
    checkObject?: CheckCreate;
    cashAmount?: string;
    editableAmount: boolean;
    amountField: 'DeliverMin' | 'Amount';
    currencyName: string;
}

/* Component ==================================================================== */
class CheckCashTemplate extends Component<Props, State> {
    amountInput: React.RefObject<typeof AmountInput | null>;

    constructor(props: Props) {
        super(props);

        const amountField = props.transaction.Amount ? 'Amount' : 'DeliverMin';
    
        const currencyName = props.transaction[amountField]?.currency
            ? NormalizeCurrencyCode(props.transaction[amountField]!.currency)
            : NetworkService.getNativeAsset();

        this.state = {
            checkObject: undefined,
            editableAmount: !props.transaction.DeliverMin?.value && !props.transaction.Amount?.value,
            cashAmount: props.transaction.DeliverMin?.value || props.transaction.Amount?.value,
            amountField,
            currencyName,
        };

        this.amountInput = React.createRef();
    }

    componentDidMount() {
        InteractionManager.runAfterInteractions(this.fetchCheckObject);
    }

    fetchCheckObject = () => {
        const { transaction } = this.props;
        const { cashAmount } = this.state;

        // assign actual check object to the CashCheck tx
        LedgerService.getLedgerEntry({ index: transaction.CheckID })
            .then((res: any) => {
                const checkEntry = get(res, 'node', undefined);

                if (checkEntry) {
                    const checkObject = new CheckCreate(checkEntry);

                    if (checkObject?.SendMax && typeof checkObject?.SendMax === 'object') {
                        const currencyName = NormalizeCurrencyCode(checkObject?.SendMax.currency);
                        this.setState({currencyName});
                    }

                    this.setState(
                        {
                            checkObject,
                        },
                        () => {
                            transaction.Check = checkObject;
                            if (
                                checkObject?.SendMax?.value &&
                                (cashAmount === '' || cashAmount === '0' || cashAmount === undefined)
                            ) {
                                this.onAmountChange(checkObject?.SendMax?.value);
                            }
                        },
                    );
                } else {
                    Alert.alert(Localize.t('global.error'), Localize.t('payload.checkObjectDoesNotExist'));
                }
            })
            .catch(() => {
                Alert.alert(Localize.t('global.error'), Localize.t('payload.unableToGetCheckObject'));
            });
    };

    onAmountChange = (amount: string) => {
        const { transaction } = this.props;
        const { amountField, currencyName, checkObject } = this.state;

        this.setState({
            cashAmount: amount,
        });

        if (currencyName === NetworkService.getNativeAsset()) {
            transaction[amountField] = {
                currency: currencyName,
                value: amount,
            };
        } else {
            transaction[amountField] = {
                currency: checkObject?.SendMax?.currency || transaction[amountField]?.currency || '',
                issuer: checkObject?.SendMax?.issuer || transaction[amountField]?.issuer || '',
                value: amount,
            };
        }
    };

    focusAmountInput = () => {
        this.amountInput.current?.focus();
    };

    render() {
        const { transaction } = this.props;
        const { checkObject, editableAmount, amountField, currencyName, cashAmount } = this.state;

        return (
            <>
                {/* the Check is for one token, the amount to cash names another: the same code, two issuers */}
                <SameCodeWarning amounts={[checkObject?.SendMax, transaction[amountField]]} />

                {checkObject && (
                    <>
                        <View style={styles.label}>
                            <Text style={[AppStyles.subtext, AppStyles.bold, AppStyles.colorGrey]}>
                                {Localize.t('global.from')}
                            </Text>
                        </View>

                        <AccountElement
                            containerStyle={[styles.contentBox, styles.addressContainer]}
                            address={checkObject?.Account}
                        />

                        {/* Check Amount */}
                        <Text style={styles.label}>{Localize.t('global.checkAmount')}</Text>
                        <View style={styles.contentBox}>
                            <AmountText
                                value={checkObject.SendMax!.value}
                                currency={checkObject.SendMax?.currency}
                                style={styles.amount}
                                immutable
                            />
                            <AmountIssuer
                                row="checkamount"
                                issuer={checkObject.SendMax?.issuer}
                                amount={checkObject.SendMax}
                            />
                        </View>
                    </>
                )}

                {/* Amount */}
                <Text style={styles.label}>{Localize.t('global.amount')}</Text>
                <View style={styles.contentBox}>
                    <TouchableOpacity activeOpacity={1} style={AppStyles.row} onPress={this.focusAmountInput}>
                        {editableAmount ? (
                            <>
                                <View style={[AppStyles.row, AppStyles.flex1]}>
                                    <AmountInput
                                        ref={this.amountInput}
                                        valueType={
                                            currencyName === NetworkService.getNativeAsset()
                                                ? AmountValueType.Native
                                                : AmountValueType.IOU
                                        }
                                        onChange={this.onAmountChange}
                                        style={styles.amountInput}
                                        value={cashAmount}
                                        editable={editableAmount}
                                        placeholderTextColor={StyleService.value('$textSecondary')}
                                    />
                                    <Text style={styles.amountInput}> {currencyName}</Text>
                                </View>
                                <Button
                                    onPress={this.focusAmountInput}
                                    style={styles.editButton}
                                    roundedMini
                                    icon="IconEdit"
                                    iconSize={13}
                                    light
                                />
                            </>
                        ) : (
                            <AmountText
                                value={cashAmount!}
                                currency={transaction[amountField]?.currency || NetworkService.getNativeAsset()}
                                style={styles.amountInput}
                                immutable
                            />
                        )}
                    </TouchableOpacity>
                    <AmountIssuer
                        row="amount"
                        issuer={transaction[amountField]?.issuer}
                        amount={transaction[amountField]}
                    />
                </View>

                {transaction.CheckID && (
                    <>
                        <Text style={styles.label}>{Localize.t('global.checkID')}</Text>
                        <View style={styles.contentBox}>
                            <Text style={styles.valueSubtext}>{transaction.CheckID}</Text>
                        </View>
                    </>
                )}
            </>
        );
    }
}

export default CheckCashTemplate;
