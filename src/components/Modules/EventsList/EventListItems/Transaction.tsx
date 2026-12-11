import { isEmpty, isEqual } from 'lodash';

// import { NetworkService } from '@services';

import React, { Component } from 'react';
import { Text, View, InteractionManager } from 'react-native';
import type { RatesType } from '@services/BackendService';

import Localize from '@locale';

import AppConfig from '@common/constants/config';
import { AppScreens } from '@common/constants';

import { ExplainerFactory } from '@common/libs/ledger/factory';
import { CombinedTransactions, Transactions } from '@common/libs/ledger/transactions/types';
import { MutationsMixinType } from '@common/libs/ledger/mixin/types';

import { ExplainerAbstract } from '@common/libs/ledger/factory/types';
import { LedgerObjects } from '@common/libs/ledger/objects/types';

import { AccountModel } from '@store/models';
import { TokenAvatar } from '@components/Modules/TokenElement';

import ResolverService, { AccountNameResolveType } from '@services/ResolverService';
import LedgerService from '@services/LedgerService';

import { Navigator } from '@common/helpers/navigator';

import { TouchableDebounce, Badge, BadgeType, Icon } from '@components/General';

// eslint-disable-next-line import/no-cycle
import { TransactionDetailsViewProps } from '@screens/Events/Details';

import * as Blocks from './Blocks';

import { AppSizes, AppStyles } from '@theme';
import styles from './styles';
import lpStyles from '@components/Modules/AssetsList/Tokens/TokenItem/styles';
import ContactRepository from '@store/repositories/contact';
import trustLine from '@store/repositories/trustLine';
import { NormalizeCurrencyCode } from '@common/utils/monetary';

import { ContactAddressSource, createContactAddressFanout } from './contactAddressFanout';
import { hasOwnEffect, hasRightColumnContent, thirdPartyTitle } from './thirdParty';

// One subscription for the whole list. Rows compare the address themselves.
const contactAddressChanges = createContactAddressFanout(ContactRepository as unknown as ContactAddressSource);

/* types ==================================================================== */
export interface cachedTokenDetailsState {
    title?: React.JSX.Element;
    participant?: string;
    icon?: React.JSX.Element;
    account?: string;
};

export interface Props {
    account: AccountModel;
    item: Transactions & MutationsMixinType;
    timestamp?: number;
    showDespiteThirdParty?: boolean;
    onPress?: () => void;
    notFound?: boolean;
    isReplayed?: boolean;
    rates?: {
        fiatCurrency: string;
        fiatRate: RatesType | undefined;
        isLoadingRate: boolean;
    };
}

export interface State {
    isLoading: boolean;
    participant?: AccountNameResolveType;
    explainer?: ExplainerAbstract<CombinedTransactions | LedgerObjects>;
    isFeeTransaction?: boolean;
    feeText?: string;
    cachedTokenDetails: cachedTokenDetailsState;
    vaultInfo?: { asset: any; owner: string };
}

/* Component ==================================================================== */
class TransactionItem extends Component<Props, State> {
    static Height = AppSizes.heightPercentageToDP(7.5);
    static FeeHeight = AppSizes.heightPercentageToDP(4);

    private mounted = false;

    private resolveGeneration = 0;

    private unsubscribeContact?: () => void;

    constructor(props: Props) {
        super(props);

        this.state = {
            isLoading: true,
            participant: undefined,
            explainer: undefined,
            cachedTokenDetails: {
                title: undefined,
                icon: undefined,
                account: undefined,
                participant: undefined,
            },
        };
    }

    shouldComponentUpdate(nextProps: Props, nextState: State) {
        const { isLoading, cachedTokenDetails, vaultInfo, participant } = this.state;

        return (
            !isEqual(nextState.isLoading, isLoading) ||
            !isEqual(nextState.cachedTokenDetails.account, cachedTokenDetails.account) ||
            !isEqual(nextState.vaultInfo, vaultInfo) ||
            nextState.participant?.name !== participant?.name ||
            nextState.participant?.address !== participant?.address ||
            nextState.cachedTokenDetails.title !== cachedTokenDetails.title ||
            nextState.cachedTokenDetails.icon !== cachedTokenDetails.icon
        );
    }

    componentDidMount() {
        // track mounted
        this.mounted = true;

        // fetch recipient details
        InteractionManager.runAfterInteractions(this.setDetails);
        // Same function reference for the life of this row, removed on unmount.
        this.unsubscribeContact = contactAddressChanges.subscribe(this.onContactAddress);
    }

    componentDidUpdate(prevProps: Props) {
        const { item, timestamp } = this.props;

        // force the lookup if timestamp changed
        if (timestamp !== prevProps.timestamp || item?.hash !== prevProps.item?.hash) {
            InteractionManager.runAfterInteractions(this.setDetails);
        }
    }

    componentWillUnmount() {
        this.mounted = false;
        this.unsubscribeContact?.();
        this.unsubscribeContact = undefined;
    }

    private beginResolve = () => {
        this.resolveGeneration += 1;
        return this.resolveGeneration;
    };

    private isCurrentResolve = (generation: number) => {
        return this.mounted && generation === this.resolveGeneration;
    };

    // Address book add/rename/remove. Other rows keep the name they already resolved.
    private onContactAddress = (address: string) => {
        const { participant } = this.state;
        if (!this.mounted || address !== participant?.address) {
            return;
        }

        this.refreshMatchingParticipant();
    };

    private refreshMatchingParticipant = () => {
        const { participant } = this.state;
        const address = participant?.address;
        const tag = participant?.tag;
        if (!address) {
            return;
        }

        const generation = this.beginResolve();

        ResolverService.getAccountName(address, tag)
            .then((resp) => {
                if (!this.isCurrentResolve(generation) || resp?.address !== address) {
                    return;
                }

                // Compare with the previous participant before setState can commit.
                this.getTokenDetails(resp);
                this.setState({
                    participant: resp,
                    isLoading: false,
                });
            })
            .catch(() => {
                const { isLoading } = this.state;
                if (this.isCurrentResolve(generation) && isLoading) {
                    this.setState({ isLoading: false });
                }
            });
    };

    setDetails = async () => {
        if (!this.mounted) {
            return;
        }

        const generation = this.beginResolve();
        const { item, account } = this.props;
        const { isLoading } = this.state;

        // set is loading flag if not true
        if (!isLoading) {
            this.setState({
                isLoading: true,
                feeText: '',
                isFeeTransaction: false,
            });
        }

        const explainer = ExplainerFactory.fromTransaction(item, account);

        if (typeof explainer === 'undefined') {
            this.setState({
                isLoading: false,
            });
            return;
        }

        // get participants
        const participants = explainer.getParticipants();

        const otherParty =
            participants.start?.address && participants.start?.address !== account.address
                ? participants.start
                : participants.end?.address && participants.end?.address !== account.address
                  ? participants.end
                  : { address: account.address };        

        let resolved: AccountNameResolveType | undefined;

        try {
            // get participant details
            const resp = await ResolverService.getAccountName(otherParty.address, otherParty.tag);

            // A newer contact refresh or a newer item owns the row now.
            if (!this.isCurrentResolve(generation)) {
                return;
            }

            resolved = resp;

            const isFeeTransaction = resp?.address && AppConfig?.feeAccount &&
                String(resp?.address || '') === String(AppConfig?.feeAccount || '') &&
                String((item as any)?.Destination || '') === String(AppConfig?.feeAccount || '') &&
                typeof item.MetaData.delivered_amount === 'string' &&
                (item as any)?._tx?.InvoiceID;

            let feeText = '';
            
            if (isFeeTransaction) {
                const feeFactor = explainer?.getMonetaryDetails()?.factor?.[0];
                if (feeFactor) {
                    feeText = `${feeFactor?.value} ${feeFactor?.currency}`.trim();
                    // if (rates?.fiatRate?.rate && rates?.fiatRate?.symbol) {
                    // const effectiveAmount = Number(feeFactor?.value || 0) * Number(rates?.fiatRate?.rate || 0);
                    const effectiveAmount = Number(feeFactor?.value || 0);
                    if (effectiveAmount !== 0) {
                        feeText = `${Localize.formatNumber(effectiveAmount, 6)} ${feeFactor?.currency}`.trim();
                        // feeText = `${rates?.fiatRate?.symbol} ${Localize.formatNumber(effectiveAmount, 2)}`.trim();
                        // if (effectiveAmount < 0.01) {
                        //     feeText = `< ${rates?.fiatRate?.symbol} ${Localize.formatNumber(0.01, 2)}`.trim();
                        // } 
                    }
                // }
                }
            }

            if (!isEmpty(resp)) {
                this.setState({
                    explainer,
                    participant: resp,
                    isLoading: false,
                    feeText,
                    isFeeTransaction,
                });
            }
        } catch (error) {
            if (!this.isCurrentResolve(generation)) {
                return;
            }

            resolved = { ...otherParty };
            this.setState({
                explainer,
                participant: resolved,
                isLoading: false,
            });
        }

        if (!this.isCurrentResolve(generation)) {
            return;
        }

        this.getTokenDetails(resolved);
        this.checkVaultShare();
    };

    checkVaultShare = async () => {
        const { item } = this.props;

        // Only check for Payment transactions with MPT amount
        if (item.TransactionType !== 'Payment') return;

        const mptIssuanceId = (item as any)?.Amount?.mpt_issuance_id;
        if (!mptIssuanceId) return;

        try {
            const vaultInfo = await LedgerService.getVaultForMPTIssuance(mptIssuanceId);
            if (vaultInfo && this.mounted) {
                this.setState({ vaultInfo });
            }
        } catch {
            // Ignore errors - just won't show vault info
        }
    };

    onPress = () => {
        const { item, account } = this.props;
        const { cachedTokenDetails } = this.state;

        Navigator.pop();
        setTimeout(() => {
            Navigator.pop();
            Navigator.push<TransactionDetailsViewProps>(AppScreens.Transaction.Details, {
                item,
                account,
                cachedTokenDetails,
            });
        }, 100);

        // Navigator.push<TransactionDetailsViewProps>(AppScreens.Transaction.Details, {
        //     item,
        //     account,
        //     cachedTokenDetails,
        // });
    };

    getTokenDetails(resolved?: AccountNameResolveType) {
        const { item, account } = this.props;
        const { participant: shown, cachedTokenDetails } = this.state;
        const participant = resolved ?? shown;

        // The label element is created once. Rebuild it when this address's name changes.
        const shownNameChanged =
            !!resolved &&
            (resolved.name !== shown?.name ||
                resolved.address !== shown?.address ||
                resolved.kycApproved !== shown?.kycApproved ||
                resolved.blocked !== shown?.blocked);

        if (cachedTokenDetails?.icon && !shownNameChanged) return;

        let changesToAmmLine;
        let changesSwap;

        if ([
            'AMMCreate',
            'AMMDeposit',
            'AMMWithdraw',
        ].indexOf(item.TransactionType) > -1) {
            changesToAmmLine = Object.values(item.MetaData)
                .flat().filter(f => typeof f === 'object')
                .map(f => Object.values(f))
                .flat().filter(f => typeof f === 'object')
                .map(f => Object.values(f || {}) as any)
                .flat().filter(f => typeof f.AMMID === 'string' && typeof f.Account === 'string')
                .map(f => f.Account)
                .map(issuer => trustLine.findBy('currency.issuer', issuer)?.[0])
                .filter(line => typeof line === 'object' && line && line?.currency)?.[0];
        }

        if (item.TransactionType === 'Payment' && item.Account === (item as any)?.Destination) {
            // Payment to self
            const itemAsAny = (item as any);
            const fieldsToCheck = ['SendMax', 'Amount', 'DeliverMin']; // In this order for logical from/to
            const mutations = fieldsToCheck
                .map(field => itemAsAny?.[field])
                .filter(field => !!field && field?.currency)
                .map(field => `${field.currency} ${field?.issuer || ''}`.trim())
                .reduce((a: string[], v: string) => {
                    if (a.indexOf(v) < 0) a.push(v);
                    return a;
                }, []);

            if (mutations.length === 2) {
                changesSwap = mutations.map(mutation => {
                    const [currency, issuer] = mutation.split(' ');
                    return trustLine.findBy('currency.currencyCode', currency)
                        .filter(line => line.currency.issuer === issuer)?.[0] || mutation;
                });
            }
        }

        if (changesToAmmLine) {
            this.setState({cachedTokenDetails: {
                account: changesToAmmLine.currency.issuer,
                participant: changesToAmmLine.currency.issuer,
                title: (
                    <Text numberOfLines={1} ellipsizeMode="tail" style={styles.boldTitle}>
                        {changesToAmmLine.getFormattedCurrency()}
                        {
                            changesToAmmLine.isLiquidityPoolToken() && (
                                <View style={lpStyles.lpBadgeContainer}>
                                    <Badge
                                        label="LP"
                                        type={BadgeType.Planned}
                                        containerStyle={lpStyles.lpBadge}
                                    />
                                </View>
                            )
                        }
                    </Text>
                ),
                icon: (
                    <View style={styles.ammIcon}>
                        <TokenAvatar
                            token={changesToAmmLine}
                            // border
                            size={35}
                        />
                    </View>
                ),
            }});
        } else if (changesSwap) {
            const tokenNames = changesSwap.map(token => {
                return typeof token?.currency?.currencyCode === 'string'
                    ? token.getFormattedCurrency()
                    : typeof token === 'string'
                        ? ((t: string) => {
                            const tokenSplit = t.trim().split(' ');
                            if (
                                tokenSplit.length === 2 &&
                                (
                                    tokenSplit[0].match(/^[A-F0-9]{40}$/) || 
                                    tokenSplit[0].match(/^[a-zA-Z0-9]{3,}$/)
                                ) &&
                                tokenSplit[1].match(/^r/)
                            ) {
                                const normalized = NormalizeCurrencyCode(tokenSplit[0]);
                                if (normalized.length < 40) {
                                    return `${normalized} (${tokenSplit[1].slice(0, 8)}...)`;
                                }
                                return `${tokenSplit[0].slice(0, 8)}... ${tokenSplit[1].slice(0, 8)}...`;
                            }
                            return NormalizeCurrencyCode(t);
                    })(token)
                    : '?';
            }).join(' / ');

            this.setState({cachedTokenDetails: {
                account: item.Account,
                participant: participant?.address,
                title: (
                    <Text numberOfLines={1} ellipsizeMode="tail" style={styles.boldTitle}>
                        {tokenNames}
                    </Text>
                ),
                icon: (
                    <View style={styles.ammIcon}>
                        <TokenAvatar
                            tokenPair={changesSwap}
                            // border
                            size={35}
                        />
                    </View>
                ),
            }});  
        } else {
            this.setState({cachedTokenDetails: {
                account: account.address,
                participant: participant?.address,
                title: <Blocks.LabelBlock item={item} account={account} participant={participant} />,
                icon: <Blocks.AvatarBlock participant={participant} item={item} />,
            }});
        }
    }

    render() {
        const {
            item,
            account,
            showDespiteThirdParty,
            onPress,
            notFound,
            isReplayed,
        } = this.props; // , rates
        const { participant, explainer, isFeeTransaction, feeText, cachedTokenDetails, vaultInfo } = this.state;

        // if participant is block the show an overlay to reduce the visibility
        const showHalfTransparent = participant?.blocked && !isFeeTransaction;
        const opacity = { opacity: showHalfTransparent ? 0.3 : 1 };

        const isRejected = item.MetaData?.TransactionResult === 'tecHOOK_REJECTED';

        const hasBalanceChanges = hasOwnEffect(item, account.address, showDespiteThirdParty);

        const batchInfo = {
            txCount: 0,
            signerCount: 0,
        };

        if (item.Type === 'Batch') {
            batchInfo.txCount = item.RawTransactions?.length || 0;
            batchInfo.signerCount = item.BatchSigners?.length || 0;
        }

        // The right column (amount, failed texts, rejected icon, Batch count) has its width only when it has
        // something to show: in a row without it (a third party transaction) the title has the full width.
        const showRightColumn = hasRightColumnContent({
            isFeeTransaction,
            isRejected,
            hasOwnEffect: hasBalanceChanges,
            batchTxCount: batchInfo.txCount,
        });

        const press = typeof onPress === 'undefined' ? this.onPress : onPress;

        return (
            <TouchableDebounce
                onPress={press}
                activeOpacity={Math.min(0.6, 0.6 * opacity.opacity)}
                style={[
                    styles.container,
                    batchInfo.txCount > 0 && styles.batchContainer,
                    notFound && styles.notFound,
                    isReplayed && styles.isReplayed,
                    {
                        height: isFeeTransaction
                            ? TransactionItem.FeeHeight
                            : TransactionItem.Height,
                    },
                ]}
            >
                <View style={[AppStyles.flex1, AppStyles.centerContent, opacity]}>
                    { isFeeTransaction && (
                        <View style={[ styles.feeTxAvatar ]}>
                            <Text>💝</Text>
                        </View>
                    )}
                    { !isFeeTransaction && (
                        cachedTokenDetails?.icon
                    )}
                    {!isFeeTransaction && (item?.MetaData as any)?.ParentBatchID && (
                        <View style={[
                            styles.batchIconContainer,
                        ]}>
                            <Text style={[
                                styles.batchIconText,
                            ]}>Batch Tx</Text>
                        </View>
                    )}
                </View>
                <View
                    testID="transaction-row-title-column"
                    style={[showRightColumn ? AppStyles.flex3 : AppStyles.flex5, AppStyles.centerContent, opacity]}
                >
                    { !isFeeTransaction && hasBalanceChanges && vaultInfo && (
                        <Text numberOfLines={1} ellipsizeMode="tail" style={styles.boldTitle}>
                            {NormalizeCurrencyCode(vaultInfo.asset?.currency || '')}
                        </Text>
                    )}
                    { !isFeeTransaction && hasBalanceChanges && !vaultInfo && (
                        cachedTokenDetails?.title
                    )}
                    { !isFeeTransaction && !hasBalanceChanges && (
                        <Text
                            numberOfLines={1}
                            ellipsizeMode="tail"
                            style={[
                                styles.feeTxText,
                                styles.actionText,
                                styles.label,
                            ]}
                        >{thirdPartyTitle(item, account, explainer)}</Text>
                    )}
                    { isFeeTransaction && (
                        <Text numberOfLines={1} ellipsizeMode="tail" style={styles.feeTxText}>
                            {Localize.t('events.serviceFee')}
                        </Text>
                    )}
                    { !isFeeTransaction && !participant?.blocked && (
                        <View style={[AppStyles.row, AppStyles.centerAligned]}>
                            {hasBalanceChanges && vaultInfo && (
                                <Text numberOfLines={1} ellipsizeMode="tail" style={styles.actionText}>
                                    {Localize.t('vault.title')}
                                </Text>
                            )}
                            {hasBalanceChanges && !vaultInfo && (
                                <Blocks.ActionBlock item={item} explainer={explainer} participant={participant} />
                            )}
                            {!hasBalanceChanges && (
                                <Text
                                    numberOfLines={1}
                                    ellipsizeMode="tail"
                                    style={[
                                        styles.actionText,
                                    ]}
                                >{Localize.t('events.thirdPartyTx')}</Text>
                            )}
                            <Blocks.IndicatorIconBlock item={item} account={account} />
                        </View>
                    )}
                    { !isFeeTransaction && participant?.blocked && (
                        <Text numberOfLines={2} ellipsizeMode="tail" style={styles.feeTxText}>
                            {Localize.t('global.unusualTransaction')}
                        </Text>
                    )}
                </View>
                {showRightColumn && (
                    <View
                        testID="transaction-row-right-column"
                        style={[AppStyles.flex2, AppStyles.rightAligned, AppStyles.centerContent, opacity]}
                    >
                        { isFeeTransaction && (
                            <Text style={[ styles.requestTimeText, styles.naturalColor, styles.currency ]}>
                                { feeText }
                            </Text>
                        )}
                        {!isFeeTransaction && !isRejected && hasBalanceChanges && batchInfo.txCount === 0 && (
                            notFound || isReplayed ? (
                                <>
                                    <Text style={[
                                        AppStyles.pbold,
                                        isReplayed
                                            ? AppStyles.colorOrange
                                            : AppStyles.colorRed,
                                    ]}>{
                                        isReplayed
                                            ? Localize.t('global.failed')
                                            : Localize.t('global.failed')
                                        }</Text>
                                    {!isReplayed && (
                                        <Text style={[
                                            AppStyles.smalltext,
                                            AppStyles.colorRed,
                                        ]}>{Localize.t('global.notFound')}</Text>
                                    )}
                                    {isReplayed && (
                                        <Text style={[
                                            AppStyles.smalltext,
                                            AppStyles.colorOrange,
                                        ]}>{Localize.t('global.foreign')}</Text>
                                    )}
                                </>
                            ) : (
                                <Blocks.MonetaryBlock explainer={explainer} />
                            )
                        )}
                        { !isFeeTransaction && isRejected && batchInfo.txCount === 0 && (
                            <Icon name="IconAlertTriangle" size={20} style={styles.iconHookRejcted} />
                        )}
                        {!isFeeTransaction && !isRejected && batchInfo.txCount > 0 && (
                            <View style={[
                                styles.batchCountCircle,
                            ]}>
                                <Text style={[
                                    styles.batchCountText,
                                ]}>{batchInfo.txCount}</Text>
                            </View>
                        )}
                    </View>
                )}
            </TouchableDebounce>
        );
    }
}

export default TransactionItem;
