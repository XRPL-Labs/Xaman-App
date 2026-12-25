import BigNumber from 'bignumber.js';
import React, { Component } from 'react';
import { View, Text, TouchableOpacity, InteractionManager } from 'react-native';

import SummaryStepStyle from '@screens/Send/Steps/Summary/styles';
import { BackendService, LedgerService, NetworkService } from '@services';
import StyleService from '@services/StyleService';
import { RatesType } from '@services/BackendService';

import { CoreRepository } from '@store/repositories';

import { Payment } from '@common/libs/ledger/transactions';
import { PathFindPathOption } from '@common/libs/ledger/types/methods';

import { CalculateAvailableBalance } from '@common/utils/balance';
import { MPT_MAX_AMOUNT, mptRawToDisplay } from '@common/utils/mptAmount';

import { TrustLineModel } from '@store/models';

import { NormalizeCurrencyCode } from '@common/utils/monetary';

import { AmountInput, AmountText, Button, InfoMessage } from '@components/General';
import { AmountValueType } from '@components/General/AmountInput';
import { AccountElement, MPTWidget, PaymentOptionsPicker } from '@components/Modules';

import Localize from '@locale';

import { AppStyles } from '@theme';
import styles from '../styles';

import { TemplateProps } from '../types';
import { MPToken, MPTokenIssuance } from '@common/libs/ledger/objects';
import { ComponentTypes } from '@services/NavigationService';
import { paymentReceivesAmount, sendMaxIssuedBySender, showSpendableNextToSendMax } from './paymentReviewBalance';
import { showMinimumReceiveFirst } from './paymentAmountPresentation';
import AmountIssuer, {
    anyIssuerOfPayment, classicAccount, classicIssuer, currencyCodesWithMoreIssuers, issuerOfMptIssuance,
} from './AmountIssuer';
import { settleLedgerFetches } from '@screens/Modal/ReviewTransaction/settleLedgerFetches';

/* types ==================================================================== */
export interface Props extends Omit<TemplateProps, 'transaction'> {
    transaction: Payment;
}

export interface State {
    account?: string;
    amount?: string;
    currencyName: string;
    editableAmount: boolean;
    currencyRate?: RatesType;
    isLoadingRate: boolean;
    shouldShowIssuerFee: boolean;
    isLoadingIssuerFee: boolean;
    issuerFee: number;
    selectedPath?: PathFindPathOption;
    mptLoading: boolean;
    mptLookupKey: string;
    mptDetails?: MPToken;
    mptIssuanceDetails?: MPTokenIssuance;
    mptIssuanceError?: { error: string };
}

const mptLookupKey = (props: Props) =>
    JSON.stringify([props.source?.address, props.transaction.Amount?.mpt_issuance_id]);

/* Component ==================================================================== */
class PaymentTemplate extends Component<Props, State> {
    amountInput: React.RefObject<typeof AmountInput | null>;

    private currentCurrency: TrustLineModel | undefined;
    private mounted = false;
    private mptGeneration = 0;

    constructor(props: Props) {
        super(props);
        const { source } = this.props;

        const { transaction } = props;

        // console.log('transactiontransaction', transaction)

        this.bindCurrentCurrency(source, transaction);

        this.state = {
            account: undefined,
            editableAmount: !transaction.Amount?.value || transaction.Amount?.value === '0',
            amount: transaction.Amount?.value,
            currencyName: transaction.Amount?.currency
                ? NormalizeCurrencyCode(transaction.Amount.currency)
                : NetworkService.getNativeAsset(),
            currencyRate: undefined,
            isLoadingRate: false,
            shouldShowIssuerFee: false,
            isLoadingIssuerFee: false,
            issuerFee: 0,
            selectedPath: undefined,
            mptLoading: !!this.isMPTAmount(),
            mptLookupKey: mptLookupKey(props),
            mptDetails: undefined,
            mptIssuanceDetails: undefined,
        };

        this.amountInput = React.createRef();
    }

    componentDidMount() {
        this.mounted = true;
        InteractionManager.runAfterInteractions(() => {
            if (!this.mounted) return;
            // if native currency then show equal amount in selected currency
            this.fetchCurrencyRate();

            // check issuer fee if IOU payment
            this.fetchIssuerFee();

            // fetch mpt details
            this.fetchMPTDetails();

            // set isReady to false if payment options are required
            this.setIsReady();
        });
    }

    componentWillUnmount() {
        this.mounted = false;
        this.mptGeneration += 1;
    }

    static getDerivedStateFromProps(nextProps: Props, prevState: State) {
        const key = mptLookupKey(nextProps);
        if (key !== prevState.mptLookupKey) {
            const id = nextProps.transaction.Amount?.mpt_issuance_id;
            return {
                account: nextProps.source?.address,
                mptLookupKey: key,
                mptLoading: typeof id === 'string' && id.length === 48,
                mptDetails: undefined,
                mptIssuanceDetails: undefined,
                mptIssuanceError: undefined,
            };
        }
        if (nextProps.source?.address !== prevState.account) return { account: nextProps.source?.address };
        return null;
    }

    bindCurrentCurrency = (source: Props['source'], transaction: Props['transaction']) => {
        if (transaction.Amount?.currency && transaction.Amount?.issuer) {
            this.currentCurrency = (source?.lines || []).filter((l) => {
                return (
                    l.currency.currencyCode === transaction.Amount?.currency &&
                    l.currency.issuer === transaction.Amount?.issuer
                );
            })?.[0];
        } else {
            this.currentCurrency = undefined;
        }
    };

    componentDidUpdate(prevProps: Props, prevState: State) {
        const { source, transaction } = this.props;
        if (prevProps.source?.address !== source?.address) {
            this.bindCurrentCurrency(source, transaction);
        }
        const { mptLookupKey: key } = this.state;
        if (prevState.mptLookupKey !== key) {
            this.fetchMPTDetails();
        }
    }

    isMPTAmount = () => {
        const { transaction } = this.props;
        return transaction?.Amount &&
            typeof transaction?.Amount !== 'string' &&
            transaction.Amount?.mpt_issuance_id && 
            String(transaction.Amount.mpt_issuance_id).length === 48;
    };

    fetchMPTDetails = async () => {
        const generation = ++this.mptGeneration;
        const key = mptLookupKey(this.props);
        const { transaction, source, setReady } = this.props;
        if (!this.mounted || !this.isMPTAmount() || !source?.address) return;
        setReady(false);
        this.setState({
            mptLoading: true, mptDetails: undefined, mptIssuanceDetails: undefined, mptIssuanceError: undefined,
        });
        const fetched = await settleLedgerFetches([
            LedgerService.getLedgerEntry({
                command: 'ledger_entry', mpt_issuance: transaction.Amount?.mpt_issuance_id,
            }),
            LedgerService.getLedgerEntry({
                command: 'ledger_entry',
                mptoken: { mpt_issuance_id: transaction.Amount?.mpt_issuance_id, account: source.address },
            }),
        ]);
        if (!this.mounted || generation !== this.mptGeneration || key !== mptLookupKey(this.props)) return;
        if (!fetched.ok) {
            this.setState({
                mptLoading: false, mptIssuanceError: { error: 'fetch_failed' },
            }, this.setIsReady);
            return;
        }
        const [issuance, holding] = fetched.values as any[];
        // Issuers/new holders can legitimately have no MPToken object yet.
        const holdingKnown = !!holding?.node || holding?.error === 'entryNotFound';
        if (!issuance?.node || !holdingKnown) {
            this.setState({
                mptLoading: false,
                mptIssuanceError: { error: (issuance?.node ? holding?.error : issuance?.error) || 'fetch_failed' },
            }, this.setIsReady);
            return;
        }
        this.setState({
            mptLoading: false,
            mptDetails: holding.node,
            mptIssuanceDetails: issuance.node,
            mptIssuanceError: undefined,
        }, this.setIsReady);
    };

    setIsReady = () => {
        const { payload, setReady, transaction } = this.props;
        const { mptLoading, mptIssuanceDetails, mptLookupKey: key } = this.state;
        if (payload.isPathFinding()) {
            setReady(false);
            return;
        }
        if (this.isMPTAmount()) {
            try {
                mptRawToDisplay(transaction.Amount?.value ?? '0', mptIssuanceDetails?.AssetScale);
                setReady(!mptLoading && !!mptIssuanceDetails && key === mptLookupKey(this.props));
            } catch {
                setReady(false);
            }
        }
    };

    fetchIssuerFee = () => {
        const { transaction } = this.props;
        const { account } = this.state;

        const issuer = transaction.SendMax?.issuer || transaction.Amount?.issuer;

        // ignore if not sending IOU or sender is issuer or Destination is issuer
        if (!issuer || account === issuer || transaction.Destination === issuer) {
            return;
        }

        this.setState({ isLoadingIssuerFee: true, shouldShowIssuerFee: true });

        // get transfer rate from issuer account
        LedgerService.getAccountTransferRate(issuer)
            .then((issuerFee) => {
                if (issuerFee) {
                    this.setState({
                        issuerFee,
                    });
                }
            })
            .catch(() => {
                this.setState({
                    shouldShowIssuerFee: false,
                });
            })
            .finally(() => {
                this.setState({
                    isLoadingIssuerFee: false,
                });
            });
    };

    fetchCurrencyRate = () => {
        const { transaction } = this.props;

        // only for native payments
        if (transaction.Amount && transaction.Amount.currency !== NetworkService.getNativeAsset()) {
            return;
        }

        this.setState({
            isLoadingRate: true,
        });

        const { currency } = CoreRepository.getSettings();

        BackendService.getCurrencyRate(currency)
            .then((r) => {
                this.setState({
                    currencyRate: r,
                    isLoadingRate: false,
                });
            })
            .catch(() => {
                this.setState({
                    isLoadingRate: false,
                });
                // Alert.alert(
                //     Localize.t('global.warning'),
                //     Localize.t('global.unableToFetchCurrencyRate'),
                //     [
                //         { text: Localize.t('global.ok') },
                //     ],
                // );
            });
    };

    onAmountChange = (amount: string) => {
        const {
            transaction,
            forceRender,
        } = this.props;

        this.setState({
            amount,
        });

        if (amount) {
            if (!transaction.Amount || transaction.Amount.currency === NetworkService.getNativeAsset()) {
                transaction.Amount = {
                    currency: NetworkService.getNativeAsset(),
                    value: amount,
                };
                if (typeof forceRender === 'function') {
                    forceRender();
                }
            } else {
                const payAmount = { ...transaction.Amount };
                Object.assign(payAmount, { value: amount });
                transaction.Amount = payAmount;
                if (typeof forceRender === 'function') {
                    forceRender();
                }
            }
        }
    };

    onPathSelect = (path?: PathFindPathOption) => {
        const { transaction, setReady } = this.props;

        if (path) {
            if (typeof path.source_amount === 'string') {
                transaction.SendMax = {
                    currency: NetworkService.getNativeAsset(),
                    value: path.source_amount,
                };
            } else {
                transaction.SendMax = 'currency' in path.source_amount
                    ? path.source_amount
                    : undefined;
            }
            // SendMax is not allowed for native to native
            if (
                transaction.SendMax?.currency === NetworkService.getNativeAsset() &&
                transaction.Amount?.currency === NetworkService.getNativeAsset()
            ) {
                transaction.SendMax = undefined;
                // If native asset and destination is native asset it can't be partial
            }

            // set the transaction path
            if (path.paths_computed.length === 0) {
                transaction.Paths = undefined!;
            } else {
                transaction.Paths = path.paths_computed;
            }

            // user can continue signing the transaction
            setReady(true);
        } else {
            // clear any set value
            transaction.SendMax = undefined;
            transaction.Paths = undefined!;

            // user cannot continue
            setReady(false);
        }

        this.setState({
            selectedPath: path,
        });
    };

    onAmountEditPress = () => {
        const { editableAmount } = this.state;

        if (editableAmount && !this.isMPTAmount()) {
            this.amountInput?.current?.focus();
        }
    };


    renderSpendableBalance = (currency?: string, issuer?: string, anyIssuer = false) => {
        const { source } = this.props;

        if (!source) {
            return null;
        }

        if (!currency || currency === NetworkService.getNativeAsset()) {
            return (
                <Text style={[AppStyles.monoBold]}>
                    {Localize.formatNumber(CalculateAvailableBalance(source))}{' '}
                    {NetworkService.getNativeAsset()}
                </Text>
            );
        }

        const lines = Array.from(source.lines || []);
        const line = lines.find((item) => item.currency.currencyCode === currency && item.currency.issuer === issuer);
        // "any issuer": every token with this code that the account holds counts
        const held = anyIssuer
            ? lines
                .filter((item) => item.currency.currencyCode === currency)
                .reduce((sum, item) => sum + Math.max(Number(item.balance || 0), 0), 0)
            : Number(line?.balance || 0);
        const balance = Math.floor(held * 100_000_000) / 100_000_000;

        return (
            <AmountText
                value={balance}
                style={[AppStyles.monoBold]}
                currency={line?.getFormattedCurrency() || NormalizeCurrencyCode(currency)}
                immutable
            />
        );
    };

    renderAmountRate = (displayAmount?: string) => {
        const { amount, isLoadingRate, currencyRate, currencyName } = this.state;
        const amountToDisplay = displayAmount ?? amount;

        if (isLoadingRate) {
            return (
                <View style={styles.rateContainer}>
                    <Text style={styles.rateText}>Loading ...</Text>
                </View>
            );
        }

        // only show rate for native asset
        if (currencyRate && (amountToDisplay || currencyName === NetworkService.getNativeAsset())) {
            const rate = Number(amountToDisplay || 1) * currencyRate.rate;
            if (rate > 0) {
                return (
                    <View style={styles.rateContainer}>
                        <Text style={styles.rateText}>
                            ~{currencyRate.code} {Localize.formatNumber(rate, 2)}
                        </Text>
                    </View>
                );
            }
        }

        return null;
    };

    renderPaymentParties = () => {
        const { transaction } = this.props;
        const mptIssuer = issuerOfMptIssuance(transaction.Amount?.mpt_issuance_id);
        return (
            <>
                {transaction.Amount?.mpt_issuance_id && (
                    <View testID="payment-mpt-issuer">
                        <View style={styles.label}>
                            <Text style={[AppStyles.subtext, AppStyles.bold, AppStyles.colorGrey]}>
                                {Localize.t('global.issuer')}
                            </Text>
                        </View>

                        {mptIssuer ? (
                            <AccountElement
                                address={mptIssuer}
                                containerStyle={[styles.contentBox, styles.addressContainer]}
                            />
                        ) : (
                            // an id that has not the form of one: no issuer can be read from it
                            <View testID="payment-mpt-issuer-invalid" style={styles.contentBox}>
                                <Text style={styles.amountIssuerNoAddress}>{Localize.t('global.invalidAddress')}</Text>
                            </View>
                        )}
                    </View>
                )}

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
            </>
        );
    };

    render() {
        const { transaction, payload, source } = this.props;
        const {
            account,
            editableAmount,
            amount,
            currencyName,
            shouldShowIssuerFee,
            isLoadingIssuerFee,
            issuerFee,
            selectedPath,
            currencyRate,
            mptDetails,
            mptIssuanceDetails,
            mptIssuanceError,
        } = this.state;

        const mptAmount = {
            holding: '0',
            transaction: '0',
            availableForIssuance: '0',
        };

        if (this.isMPTAmount()) {
            if (mptIssuanceError && !mptIssuanceDetails) {
                const reason = mptIssuanceError.error === 'entryNotFound'
                    ? `${Localize.t('global.mpTokenIssuanceID')}: ${Localize.t('global.notFound')}`
                    : Localize.t('mptoken.errorLoading');
                return (
                    <>
                        {this.renderPaymentParties()}
                        <Text style={styles.label}>{Localize.t('global.amount')} (JSON)</Text>
                        <View style={styles.contentBox}>
                            <Text selectable style={styles.amountIssuerRaw} testID="payment-mpt-requested-amount">
                                {JSON.stringify(transaction.Amount, null, 2)}
                            </Text>
                        </View>
                        <InfoMessage type="error" label={reason} />
                    </>
                );
            }
            try {
                const scale = mptIssuanceDetails?.AssetScale;
                mptAmount.holding = mptRawToDisplay(mptDetails?.MPTAmount ?? '0', scale);
                mptAmount.transaction = mptRawToDisplay(transaction.Amount?.value ?? '0', scale);
                mptAmount.availableForIssuance = mptRawToDisplay(
                    new BigNumber(mptIssuanceDetails?.MaximumAmount ?? MPT_MAX_AMOUNT)
                        .minus(mptIssuanceDetails?.OutstandingAmount ?? '0'), scale,
                );
            } catch {
                return <InfoMessage type="error" label={Localize.t('mptoken.errorLoading')} />;
            }

            if (!mptIssuanceDetails && !mptIssuanceError) {
                return (
                    <>
                        <Text style={styles.label}>{Localize.t('mptoken.event')}</Text>
                        <View style={styles.contentBox}>
                            <Text style={styles.value}>{Localize.t('mptoken.loading')}</Text>
                        </View>
                    </>
                );
            }
        }

        const isNativeAsset = (currencyRate && amount) ||
            (currencyRate && !this.isMPTAmount() && currencyName === NetworkService.getNativeAsset());
        const receivesAmount = paymentReceivesAmount(transaction.SendMax);
        // Keep a user-entered amount editable; this presentation is for fixed receive caps.
        const minimumReceiveFirst = !editableAmount && showMinimumReceiveFirst(transaction);
        const displayAmount = minimumReceiveFirst ? transaction.DeliverMin!.value : amount;
        const spendableNextToSendMax =
            minimumReceiveFirst || showSpendableNextToSendMax(transaction.SendMax, Boolean(selectedPath));
        // the issuer of the amount that is delivered (an MPT amount has its issuer block above)
        const amountIssuer = this.isMPTAmount() ? undefined : transaction.Amount?.issuer;
        // issuer values that mean "any issuer": SendMax with the sender, Amount / DeliverMin with the destination
        const sender = transaction.Account || account;
        const canonicalIssuer = classicIssuer(amountIssuer);
        const senderIsIssuer = !!canonicalIssuer && canonicalIssuer === classicAccount(sender);
        const anyOfAmount = anyIssuerOfPayment('amount', amountIssuer, sender, transaction.Destination);
        const anyOfSendMax = anyIssuerOfPayment(
            'sendmax', transaction.SendMax?.issuer, sender, transaction.Destination,
        );
        const anyOfDeliverMin = anyIssuerOfPayment(
            'delivermin', transaction.DeliverMin?.issuer, sender, transaction.Destination,
        );
        // the Send Max row is not on screen when the user chose a payment option (the picker shows it)
        const sendMaxRowShown = !!transaction.SendMax && (!selectedPath || minimumReceiveFirst);
        // an issuer that pays with its own token: no "Available" in the Send Max row (it issues, it holds none)
        const sendMaxOfIssuer = sendMaxIssuedBySender({
            sendMaxOfSender: anyOfSendMax === 'sender',
            sendMaxCurrency: transaction.SendMax?.currency,
            amountCurrency: transaction.Amount?.currency,
            amountOfSender: senderIsIssuer,
            lines: source?.lines,
        });
        // the same currency code from two issuers, in the rows that are on screen and name one issuer:
        // two different tokens that look the same
        const sameCodeOtherIssuer = currencyCodesWithMoreIssuers([
            anyOfAmount || this.isMPTAmount() ? undefined : transaction.Amount,
            sendMaxRowShown && !anyOfSendMax ? transaction.SendMax : undefined,
            anyOfDeliverMin ? undefined : transaction.DeliverMin,
        ]);

        // TODO: better handling this part
        if (!account) {
            return null;
        }
    
        return (
            <>
                {this.renderPaymentParties()}

                {sameCodeOtherIssuer.length > 0 && (
                    <View testID="amount-same-code-warning" style={AppStyles.paddingBottomSml}>
                        <InfoMessage
                            type="warning"
                            label={Localize.t('payload.sameCurrencyCodeDifferentIssuers', {
                                currency: sameCodeOtherIssuer.join(', '),
                            })}
                        />
                    </View>
                )}

                {/* Amount */}
                <>
                    <Text style={styles.label}>
                        {minimumReceiveFirst
                            ? Localize.t('global.deliverMin')
                            : Localize.t(receivesAmount ? 'global.amountToReceive' : 'global.amount')}
                    </Text>
                    <View style={[
                        styles.contentBox,
                        // AppStyles.borderGreen,
                    ]}>
                        <TouchableOpacity activeOpacity={1} style={[
                            AppStyles.row,
                            // AppStyles.borderRed,
                        ]} onPress={this.onAmountEditPress}>
                            {editableAmount && !this.isMPTAmount() ? (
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
                                            value={amount}
                                            editable={editableAmount}
                                            placeholderTextColor={StyleService.value('$textSecondary')}
                                        />
                                        <Text style={styles.amountInput}> {currencyName}</Text>
                                    </View>
                                    <Button
                                        onPress={this.onAmountEditPress}
                                        style={[
                                            // styles.editButton,
                                        ]}
                                        roundedMini
                                        icon="IconEdit"
                                        iconSize={13}
                                        light
                                    />
                                </>
                            ) : (
                                <View>
                                    <AmountText
                                        value={this.isMPTAmount() ? mptAmount.transaction : displayAmount!}
                                        currency={transaction.Amount?.currency}
                                        style={styles.amountInput}
                                        immutable
                                    />
                                </View>
                            )}
                        </TouchableOpacity>
                        <AmountIssuer
                            row="amount"
                            issuer={amountIssuer}
                            amount={this.isMPTAmount() ? undefined : transaction.Amount}
                            currency={transaction.Amount?.currency}
                            anyIssuerOf={anyOfAmount}
                        />
                        {/* <!-- 
                            Todo: native shows equivalent = right
                            non native = show below
                        --> */}
                        <View style={[
                            !isNativeAsset
                                ? AppStyles.column
                                : AppStyles.row,
                            AppStyles.stretchSelf,
                        ]}>
                            <View style={[
                                AppStyles.flex1,
                                AppStyles.flexStart,
                            ]}>{this.renderAmountRate(displayAmount)}</View>
                            {!spendableNextToSendMax && !senderIsIssuer && (
                            <View style={[AppStyles.flex2, AppStyles.flexEnd]}>
                                <Text style={[
                                    !isNativeAsset
                                        ? AppStyles.textLeftAligned
                                        : AppStyles.textRightAligned,
                                    SummaryStepStyle.currencyBalance,
                                ]}>
                                    {Localize.t('global.available')}{': '}
                                    {
                                        !isNativeAsset && !this.isMPTAmount()
                                            ? <AmountText
                                                value={
                                                    Math.floor(
                                                        Number(this.currentCurrency?.balance || 0) * 100_000_000,
                                                    ) / 100_000_000
                                                }
                                                style={[AppStyles.monoBold]}
                                                currency={this.currentCurrency?.getFormattedCurrency() ||
                                                    (amountIssuer && transaction.Amount?.currency)}
                                                immutable
                                            />
                                            : this.isMPTAmount() ? (
                                                <Text style={[AppStyles.monoBold]}>
                                                    {
                                                        source.address === mptIssuanceDetails?.Issuer
                                                            ? mptAmount.availableForIssuance
                                                            : mptAmount.holding
                                                    }{' '}
                                                </Text>
                                            ) : (
                                                <Text style={[AppStyles.monoBold]}>
                                                    {Localize.formatNumber(CalculateAvailableBalance(source!))}{' '}
                                                    {NetworkService.getNativeAsset()}
                                                </Text>
                                            )
                                    }
                                </Text>
                            </View>
                            )}
                        </View>
                    </View>
                </>

                {this.isMPTAmount() && (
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

                {transaction.SendMax && sendMaxRowShown && (
                    <>
                        <Text style={styles.label}>{Localize.t('global.sendMax')}</Text>
                        <View style={styles.contentBox}>
                            <AmountText
                                value={transaction.SendMax.value}
                                currency={transaction.SendMax.currency}
                                style={styles.amount}
                                immutable
                            />
                            <AmountIssuer
                                row="sendmax"
                                issuer={transaction.SendMax.issuer}
                                amount={transaction.SendMax}
                                currency={transaction.SendMax.currency}
                                anyIssuerOf={anyOfSendMax}
                            />
                            {!sendMaxOfIssuer && (
                                <View style={[AppStyles.flexEnd, AppStyles.stretchSelf]}>
                                    <Text style={[AppStyles.textRightAligned, SummaryStepStyle.currencyBalance]}>
                                        {Localize.t('global.available')}{': '}
                                        {this.renderSpendableBalance(
                                            transaction.SendMax.currency,
                                            transaction.SendMax.issuer,
                                            Boolean(anyOfSendMax),
                                        )}
                                    </Text>
                                </View>
                            )}
                        </View>
                    </>
                )}

                {transaction.DeliverMin && !minimumReceiveFirst && (
                    <>
                        <Text style={styles.label}>{Localize.t('global.deliverMin')}</Text>
                        <View style={styles.contentBox}>
                            <AmountText
                                value={transaction.DeliverMin.value}
                                currency={transaction.DeliverMin.currency}
                                style={styles.amount}
                                immutable
                            />
                            <AmountIssuer
                                row="delivermin"
                                issuer={transaction.DeliverMin.issuer}
                                amount={transaction.DeliverMin}
                                currency={transaction.DeliverMin.currency}
                                anyIssuerOf={anyOfDeliverMin}
                            />
                        </View>
                    </>
                )}

                {minimumReceiveFirst && (
                    <>
                        <Text style={styles.label}>{Localize.t('global.maximumReceiveLimit')}</Text>
                        <View style={styles.contentBox}>
                            <AmountText
                                value={transaction.Amount!.value}
                                currency={transaction.Amount!.currency}
                                style={styles.value}
                                immutable
                            />
                            <AmountIssuer
                                row="limit"
                                issuer={amountIssuer}
                                amount={this.isMPTAmount() ? undefined : transaction.Amount}
                                currency={transaction.Amount?.currency}
                                anyIssuerOf={anyOfAmount}
                            />
                        </View>
                    </>
                )}

                {shouldShowIssuerFee && (
                    <>
                        <Text style={styles.label}>{Localize.t('global.issuerFee')}</Text>
                        <View style={styles.contentBox}>
                            <Text style={styles.value}>{isLoadingIssuerFee ? 'Loading...' : `${issuerFee}%`}</Text>
                        </View>
                    </>
                )}

                {payload.isPathFinding() && transaction.Amount! && transaction.Amount?.value && (
                    <>
                        <Text style={styles.label}>{Localize.t('global.payWith')}</Text>
                        <PaymentOptionsPicker
                            key={`dpick${account}${transaction.Destination}${JSON.stringify(transaction.Amount!)}`}
                            source={account}
                            destination={transaction.Destination}
                            // TODO: make sure the Amount is set as it's required for payment options
                            amount={transaction.Amount!}
                            containerStyle={AppStyles.paddingBottomSml}
                            onSelect={this.onPathSelect}
                        />
                    </>
                )}

                {transaction.InvoiceID && (
                    <>
                        <Text style={styles.label}>{Localize.t('global.invoiceID')}</Text>
                        <View style={styles.contentBox}>
                            <Text style={styles.value}>{transaction.InvoiceID}</Text>
                        </View>
                    </>
                )}

                {transaction.DomainID && (
                    <>
                        <Text style={styles.label}>{Localize.t('global.domainID')}</Text>
                        <View style={styles.contentBox}>
                            <Text style={styles.value}>{transaction.DomainID}</Text>
                        </View>
                    </>
                )}

                {transaction.CredentialIDs && (
                    <>
                        <Text style={styles.label}>{Localize.t('global.credentialIDs')}</Text>
                        <View style={styles.contentBox}>
                            {transaction.CredentialIDs.map((id, index) => (
                                <Text key={`credential-${index}`} style={styles.value}>
                                    {id}
                                </Text>
                            ))}
                        </View>
                    </>
                )}
            </>
        );
    }
}

export default PaymentTemplate;
