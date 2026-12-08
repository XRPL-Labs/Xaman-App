/**
 * Token Settings Overlay
 */
import { get, has } from 'lodash';
import BigNumber from 'bignumber.js';

import React, { Component } from 'react';
import { AnimatedAndroidPaneCard } from '@components/General/AndroidPaneCard/AndroidPaneCard';
import { Platform, Alert, Animated, InteractionManager, Text, View, GestureResponderEvent } from 'react-native';
import { OptionsModalPresentationStyle, OptionsModalTransitionStyle } from 'react-native-navigation';

import { TrustLineRepository } from '@store/repositories';

import { Payload, XAppOrigin } from '@common/libs/payload';

import { MPTokenAuthorize, Payment, TrustSet } from '@common/libs/ledger/transactions';
import { TransactionTypes } from '@common/libs/ledger/types/enums';
import { MutationsMixinType, SignMixinType } from '@common/libs/ledger/mixin/types';

// import DropShadow from 'react-native-drop-shadow';

import { HOLDER_LIST_LIMIT } from '@common/utils/issuerHolders';
import { NormalizeCurrencyCode } from '@common/utils/monetary';
import {
    canRemoveTrustLine,
    canUnfreezeTrustLine,
    trustLineRemoveTransaction,
    trustLineUnfreezeTransaction,
    unfreezeDialogFacts,
    UnfreezeDialogFacts,
    spendableLineBalance,
} from '@common/utils/trustLineSide';

import { Prompt, Toast } from '@common/helpers/interface';
import { Navigator } from '@common/helpers/navigator';
import { Clipboard } from '@common/helpers/clipboard';

import { AppScreens, AppConfig } from '@common/constants';

import LedgerService, { AccountLineState } from '@services/LedgerService';
import NetworkService from '@services/NetworkService';

// components
import { AmountText, Button, Icon, InfoMessage, RaisedButton, Spacer, TouchableDebounce } from '@components/General';
import {
    TokenAvatar,
    // TokenIcon,
} from '@components/Modules/TokenElement';

import Localize from '@locale';

import { SendViewProps } from '@screens/Send';
import { ExchangeViewProps } from '@screens/Exchange';
import { XAppBrowserModalProps } from '@screens/Modal/XAppBrowser';
import { ReviewTransactionModalProps } from '@screens/Modal/ReviewTransaction';

import { AppStyles } from '@theme';
import { SideSafeAreaFill } from '@common/helpers/sideSafeArea';

import styles from './styles';

/* types ==================================================================== */
import { Props, State } from './types';
import { removingFlagAfterDustFailure } from './dustRemoveBusyFlag';
import BackendService from '@services/BackendService';
import {
    AccountLinesTrustline,
    DepositAuthorizedRequest,
    DepositAuthorizedResponse,
} from '@common/libs/ledger/types/methods';

/* Component ==================================================================== */
class TokenSettingsOverlay extends Component<Props, State> {
    static screenName = AppScreens.Overlay.TokenSettings;
    private animatedColor: Animated.Value;
    private animatedOpacity: Animated.Value;
    private mounted: boolean;

    static options() {
        return {
            topBar: {
                visible: false,
            },
        };
    }

    constructor(props: Props) {
        super(props);

        this.state = {
            isFavorite: !!props.token.favorite,
            hasXAppIdentifier: !!props.token.currency.xappIdentifier,
            isRemoving: false,
            isLoading: false,
            isReviewScreenVisible: false,
            latestLineBalance: 0,
            latestLine: undefined,
            canRemove: false,
            // from the stored row until the ledger gives the line (no jump of the sheet for a frozen line);
            // the row of an issued total and an MPT are not one trust line
            canUnfreeze: !props.token.obligation && !props.token.isMPToken() && !!props.token.freeze,
            isUnfreezing: false,
            issuerTransferFee: undefined,
        };

        this.animatedColor = new Animated.Value(0);
        this.animatedOpacity = new Animated.Value(0);

        this.mounted = false;
    }

    componentDidMount() {
        const { account, token } = this.props;
        this.mounted = true;

        // The fee of the issuer of what this line holds. On the issuing side of a line that is the account
        // itself: the other account of the line is a holder, and its own transfer fee says nothing here.
        LedgerService.getAccountTransferRate(token.isIssuerSide() ? account.address : token.currency.issuer)
            .then((resp) => {
                this.setState({
                    issuerTransferFee: resp,
                });
            })
            .catch(() => {
                //
            });

        Animated.parallel([
            Animated.timing(this.animatedColor, {
                toValue: 150,
                duration: 350,
                useNativeDriver: true,
            }),
            Animated.timing(this.animatedOpacity, {
                toValue: 1,
                duration: 200,
                useNativeDriver: true,
            }),
        ]).start();

        this.getLatestLineBalance();
    }

    componentWillUnmount() {
        this.mounted = false;
    }

    dismiss = () => {
        return new Promise<void>((resolve) => {
            Animated.parallel([
                Animated.timing(this.animatedColor, {
                    toValue: 0,
                    duration: 350,
                    useNativeDriver: true,
                }),
                Animated.timing(this.animatedOpacity, {
                    toValue: 0,
                    duration: 200,
                    useNativeDriver: true,
                }),
            ]).start(async () => {
                await Navigator.dismissOverlay(AppScreens.Overlay.TokenSettings);
                return resolve();
            });
        });
    };

    copyIssuerAddress = () => {
        const { token } = this.props;

        Clipboard.setString(token.currency.issuer);
        Toast(Localize.t('asset.issuerAddressCopiedToClipboard'));
    };

    copyHolderAddress = () => {
        const { token } = this.props;

        Clipboard.setString(token.currency.issuer);
        Toast(Localize.t('asset.holderAddressCopiedToClipboard'));
    };

    onCopyIssuerAddressPress = () => {
        const { token } = this.props;

        // the account is the issuer on this line: the address is the one of a holder, and the caution about
        // the address of an issuer does not apply
        if (token.isIssuerSide()) {
            this.copyHolderAddress();
            return;
        }

        Navigator.showAlertModal({
            type: 'warning',
            text: Localize.t('asset.copyIssuerAddressWarning', {
                issuerAddress: token.currency.issuer,
            }),
            buttons: [
                {
                    text: Localize.t('global.cancel'),
                    type: 'dismiss',
                    light: true,
                },
                {
                    text: Localize.t('global.IUnderstand'),
                    onPress: this.copyIssuerAddress,
                    type: 'continue',
                    light: false,
                },
            ],
        });
    };

    getLatestLineBalance = (): Promise<void> => {
        const { account, token } = this.props;

        // ignore obligation lines
        if (token.obligation) return Promise.resolve();

        if (token?.isMPToken()) {
            return new Promise(resolve => {
                const balance = Number(token.balance);
                this.setState({ latestLineBalance: balance, canRemove: balance === 0 });
                resolve();
            });
        }

        return new Promise((resolve) => {
            LedgerService.getFilteredAccountLine(account.address, {
                issuer: token.currency.issuer,
                currency: token.currency.currencyCode,
            })
                .then((line) => {
                    if (line) {
                        // what can go back to the issuer: without the amount that an escrow locks (issue 718)
                        const balance = new BigNumber(spendableLineBalance(line));

                        if (this.mounted) {
                            this.setState(
                                {
                                    latestLineBalance: balance.toNumber(),
                                    // the line as the ledger has it now: Remove builds its TrustSet from it
                                    latestLine: line,
                                    // not with a balance (a balance below zero is what the account issued
                                    // on this line), and not on a line that the account itself froze
                                    canRemove: canRemoveTrustLine(line),
                                    // only the account that set a freeze can lift it
                                    canUnfreeze: canUnfreezeTrustLine(line),
                                },
                                resolve,
                            );
                        }
                    } else {
                        resolve();
                    }
                })
                .catch(() => {
                    resolve();
                });
        });
    };

    clearDustAmounts = async () => {
        const { latestLineBalance } = this.state;
        const { token, account } = this.props;

        try {
            this.setState({
                isRemoving: true,
            });

            const paymentJson = {
                TransactionType: TransactionTypes.Payment,
                Account: account.address,
                Destination: token.currency.issuer,
                DestinationTag: 0,
                Amount: {
                    currency: token.currency.currencyCode,
                    issuer: token.currency.issuer,
                    value: String(latestLineBalance),
                },
            };

            // add PartialPayment flag if issuer have transferFee
            const issuerAccountInfo = await LedgerService.getAccountInfo(token.currency.issuer);
            // eslint-disable-next-line max-len
            if (has(issuerAccountInfo, ['account_data', 'TransferRate'])) {
                Object.assign(paymentJson, {
                    Flags: 131072, // PartialPayment Flag
                });
            }

            // TODO: test me
            const payload = Payload.build(paymentJson);

            this.setState(
                {
                    isReviewScreenVisible: true,
                },
                () => {
                    Animated.parallel([
                        Animated.timing(this.animatedColor, {
                            toValue: 0,
                            duration: 350,
                            useNativeDriver: true,
                        }),
                        Animated.timing(this.animatedOpacity, {
                            toValue: 0,
                            duration: 200,
                            useNativeDriver: true,
                        }),
                    ]).start(() => {
                        Navigator.showModal<ReviewTransactionModalProps<Payment>>(
                            AppScreens.Modal.ReviewTransaction,
                            {
                                payload,
                                onResolve: this.onClearDustResolve,
                                onClose: this.onReviewScreenClose,
                            },
                            { modalPresentationStyle: OptionsModalPresentationStyle.fullScreen },
                        );
                    });
                },
            );
        } catch (e) {
            this.setState(removingFlagAfterDustFailure());
            Alert.alert(Localize.t('global.error'), Localize.t('asset.failedRemove'));
        }
    };

    onClearDustResolve = (transaction: Payment & MutationsMixinType & SignMixinType) => {
        this.setState({
            isRemoving: false,
            isReviewScreenVisible: false,
        });

        if (transaction.TransactionResult?.success === false) {
            Alert.alert(Localize.t('global.error'), Localize.t('asset.failedRemove'));
            return;
        }

        Prompt(
            Localize.t('global.success'),
            Localize.t('asset.dustAmountRemovedYouCanRemoveTrustLineNow'),
            [
                { text: Localize.t('global.cancel') },
                {
                    text: Localize.t('global.continue'),
                    onPress: () => {
                        this.getLatestLineBalance().then(this.removeTrustLine);
                    },
                    style: 'destructive',
                },
            ],
            { type: 'default' },
        );
    };

    onOpenXAppPress = () => {      
        const { token } = this.props;

        this.dismiss().then(() => {
            Navigator.showModal<XAppBrowserModalProps>(
                AppScreens.Modal.XAppBrowser,
                {
                    identifier: AppConfig.xappIdentifiers.tokentrasher,
                    origin: XAppOrigin.TOKEN_REMOVE,
                    originData: {
                        token: token.currency.currencyCode,
                        issuer: token.currency.issuer,
                    },
                },
                {
                    modalTransitionStyle: OptionsModalTransitionStyle.coverVertical,
                    modalPresentationStyle: OptionsModalPresentationStyle.overFullScreen,
                },
            );
        });
    };    

    removeTrustLine = async () => {
        const { token, account } = this.props;
        const { latestLineBalance, latestLine } = this.state;

        try {
            // there is dust balance in the account
            if (latestLineBalance !== 0 && !token?.isMPToken()) {

                // Check if deposit auth is blocking this
                const isAuthorized = await NetworkService.send<DepositAuthorizedRequest, DepositAuthorizedResponse>({
                    command: 'deposit_authorized',
                    source_account: account.address,
                    destination_account: token.currency.issuer,
                });

                const hasNoAuth = ((isAuthorized as any) || {})?.deposit_authorized === false;
                const isMainnet = await NetworkService?.getNetwork()?.key === 'MAINNET';
                
                const localizeArgs = {
                    balance: new BigNumber(latestLineBalance).toFixed(),
                    currency: NormalizeCurrencyCode(token.currency.currencyCode),
                };

                const title = [
                    Localize.t(hasNoAuth
                        ? 'asset.trustlineDustNoDepositAuth'
                        : 'asset.trustLineDustRemoveWarning'
                    , localizeArgs),
                ];

                if (hasNoAuth && isMainnet) {
                    title.push(Localize.t('asset.trustlineDustNoDepositAuthTrasherXapp', localizeArgs));
                }

                let secondaryButton: {
                    text: string;
                    onPress: () => void;
                    style: 'destructive' | 'primary';
                } | undefined = {
                    text: Localize.t('global.continue'),
                    onPress: this.clearDustAmounts,
                    style: 'destructive',
                };

                if (hasNoAuth) {
                    if (isMainnet) {
                        secondaryButton = {
                            text: Localize.t('global.openXApp'),
                            onPress: async () => { 
                                this.onOpenXAppPress();
                            },
                            style: 'destructive',
                        };
                    } else {
                        // Not mainnet, has deposit auth, we can't do anything
                        secondaryButton = undefined;
                    }
                }

                Prompt(
                    Localize.t('global.warning'),
                    title.join('\n\n'),
                    [
                        { text: Localize.t('global.cancel') },
                        secondaryButton,
                    ],
                    { type: 'default' },
                );
                return;
            }

            this.setState({
                isRemoving: true,
            });

            // Limit 0 and No Ripple as the default of the account, from the line as the ledger has it now.
            // Nothing for a line that the account itself froze: Remove does not lift a freeze.
            const removeTransaction =
                !token?.isMPToken() && latestLine
                    ? trustLineRemoveTransaction({
                        account: account.address,
                        currency: token.currency.currencyCode,
                        peer: token.currency.issuer,
                        defaultRipple: !!account.flags?.defaultRipple,
                        line: latestLine,
                    })
                    : undefined;

            if (!token?.isMPToken() && !removeTransaction) {
                this.setState({ isRemoving: false });
                Alert.alert(Localize.t('global.error'), Localize.t('asset.failedRemove'));
                return;
            }

            const trustSet = token?.isMPToken()
                ? new MPTokenAuthorize({
                    TransactionType: TransactionTypes.MPTokenAuthorize,
                    Account: account.address,
                    Flags: 1,
                    MPTokenIssuanceID: token.currency.currencyCode,
                })
                : new TrustSet(removeTransaction!);

            const payload = Payload.build(trustSet.JsonForSigning);

            this.setState(
                {
                    isReviewScreenVisible: true,
                },
                () => {
                    Animated.parallel([
                        Animated.timing(this.animatedColor, {
                            toValue: 0,
                            duration: 350,
                            useNativeDriver: true,
                        }),
                        Animated.timing(this.animatedOpacity, {
                            toValue: 0,
                            duration: 200,
                            useNativeDriver: true,
                        }),
                    ]).start(() => {
                        Navigator.showModal<ReviewTransactionModalProps<TrustSet>>(
                            AppScreens.Modal.ReviewTransaction,
                            {
                                payload,
                                onResolve: this.onRemoveLineResolve,
                                onClose: this.onReviewScreenClose,
                            },
                            { modalPresentationStyle: OptionsModalPresentationStyle.overCurrentContext },
                        );
                    });
                },
            );
        } catch (e: any) {
            this.setState({ isRemoving: false });
            if (e) {
                InteractionManager.runAfterInteractions(() => {
                    Alert.alert(Localize.t('global.error'), e.message);
                });
            }
        }
    };

    /**
     * The line as the ledger has it now, when it has a freeze of the account to lift. The sheet goes with what
     * the ledger says. When there is nothing to lift, the user gets the reason and the answer is undefined:
     *   no answer of the node                          an alert; the button stays (nothing is known)
     *   no line of the account, or no own freeze       "not frozen"; the button goes away
     */
    readOwnFrozenLine = async (): Promise<AccountLinesTrustline | undefined> => {
        const { token, account } = this.props;

        const result = await LedgerService.getFilteredAccountLineState(account.address, {
            issuer: token.currency.issuer,
            currency: token.currency.currencyCode,
        }).catch((): AccountLineState => ({ state: 'unknown' }));

        if (!this.mounted) {
            return undefined;
        }

        if (result.state === 'unknown') {
            this.setState({ isUnfreezing: false });
            Alert.alert(Localize.t('global.error'), Localize.t('asset.failedUnfreeze'));
            return undefined;
        }

        // the side of the account is in the default state again, or the line is gone: no freeze of the account
        if (result.state === 'none') {
            this.setState({ isUnfreezing: false, canUnfreeze: false });
            Toast(Localize.t('asset.trustLineIsNotFrozen'));
            return undefined;
        }

        const { line } = result;

        this.setState({
            latestLineBalance: new BigNumber(spendableLineBalance(line)).toNumber(),
            latestLine: line,
            canRemove: canRemoveTrustLine(line),
            canUnfreeze: canUnfreezeTrustLine(line),
        });

        // the freeze is gone since the sheet opened
        if (!canUnfreezeTrustLine(line)) {
            this.setState({ isUnfreezing: false });
            Toast(Localize.t('asset.trustLineIsNotFrozen'));
            return undefined;
        }

        return line;
    };

    /**
     * Does the account have the No Freeze setting now? From the ledger; from the stored account when the node
     * gives no answer.
     */
    readNoFreeze = async (): Promise<boolean> => {
        const { account } = this.props;

        try {
            const info = await LedgerService.getAccountInfo(account.address);
            if (info && !('error' in info) && info.account_flags) {
                return !!info.account_flags.noFreeze;
            }
        } catch {
            // the stored value below
        }

        return !!account.flags?.noFreeze;
    };

    /**
     * "Unfreeze": the explanation first, with Cancel / Proceed. The line is read from the ledger before the
     * dialog shows, so the dialog tells the facts of the ledger of this moment (a deep freeze, the side of the
     * account), not those of the stored row. Nothing is made or sent before Proceed.
     */
    onUnfreezePress = async () => {
        const { isUnfreezing, isRemoving } = this.state;

        if (isUnfreezing || isRemoving) {
            return;
        }

        this.setState({ isUnfreezing: true });

        try {
            const [line, noFreeze] = await Promise.all([this.readOwnFrozenLine(), this.readNoFreeze()]);

            if (!line || !this.mounted) {
                return;
            }

            this.setState({ isUnfreezing: false });
            this.showUnfreezeDialog(line, noFreeze);
        } catch (e: any) {
            this.setState({ isUnfreezing: false });
            Alert.alert(Localize.t('global.error'), Localize.t('asset.failedUnfreeze'));
        }
    };

    /**
     * The dialog of "Unfreeze" for `line` (the line as the ledger has it). Proceed gets the facts that this
     * dialog told: the TrustSet is made only when the line still has them.
     */
    showUnfreezeDialog = (line: AccountLinesTrustline, noFreeze: boolean) => {
        const { token } = this.props;

        const currency = NormalizeCurrencyCode(token.currency.currencyCode);
        const facts = unfreezeDialogFacts(line);

        // what the freeze does is not the same on the two sides of a line
        const explanation = [
            Localize.t(
                facts.side === 'issuer' ? 'asset.unfreezeExplanation' : 'asset.unfreezeExplanationHolder',
                { currency, address: token.currency.issuer },
            ),
        ];

        // a deep freeze is lifted with the freeze, in the same transaction
        if (facts.deepFreeze) {
            explanation.push(
                Localize.t(
                    facts.side === 'issuer'
                        ? 'asset.unfreezeExplanationDeepFreeze'
                        : 'asset.unfreezeExplanationDeepFreezeHolder',
                    { currency },
                ),
            );
        }

        // the ledger takes no new freeze from an account with No Freeze: there is no way back
        if (noFreeze) {
            explanation.push(Localize.t('asset.unfreezeExplanationNoFreeze'));
        }

        Navigator.showAlertModal({
            testID: 'token-unfreeze-alert',
            type: 'warning',
            title: Localize.t('asset.unfreezeTrustLine'),
            text: explanation.join('\n\n'),
            buttons: [
                {
                    testID: 'token-unfreeze-cancel-button',
                    text: Localize.t('global.cancel'),
                    type: 'dismiss',
                    light: true,
                },
                {
                    testID: 'token-unfreeze-proceed-button',
                    text: Localize.t('global.proceed'),
                    onPress: () => this.unfreezeTrustLine(facts, noFreeze),
                    type: 'continue',
                    light: false,
                },
            ],
        });
    };

    /**
     * The TrustSet that lifts the own freeze of this line, into the review screen. The line is read from the
     * ledger again here: the answer "is there an own freeze to lift?" and the values of the TrustSet (the
     * limit that stays, a deep freeze) come from that one line.
     *
     * `shown` is what the dialog told. When the line has other facts now (a deep freeze came or went, the
     * side of the account changed), the dialog shows again with the facts of now: the user never signs a
     * transaction that the dialog did not explain.
     */
    unfreezeTrustLine = async (shown: UnfreezeDialogFacts, noFreeze: boolean) => {
        const { token, account } = this.props;
        const { isUnfreezing, isRemoving } = this.state;

        if (isUnfreezing || isRemoving) {
            return;
        }

        this.setState({ isUnfreezing: true });

        try {
            const line = await this.readOwnFrozenLine();

            if (!line || !this.mounted) {
                return;
            }

            const facts = unfreezeDialogFacts(line);
            if (facts.side !== shown.side || facts.deepFreeze !== shown.deepFreeze) {
                this.setState({ isUnfreezing: false });
                this.showUnfreezeDialog(line, noFreeze);
                return;
            }

            const unfreezeTransaction = trustLineUnfreezeTransaction({
                account: account.address,
                currency: token.currency.currencyCode,
                peer: token.currency.issuer,
                line,
            });

            // a row without a limit to keep is not a trust line: nothing to sign
            if (!unfreezeTransaction) {
                this.setState({ isUnfreezing: false });
                Toast(Localize.t('asset.trustLineIsNotFrozen'));
                return;
            }

            const trustSet = new TrustSet(unfreezeTransaction);
            const payload = Payload.build(trustSet.JsonForSigning);

            this.setState(
                {
                    isReviewScreenVisible: true,
                },
                () => {
                    Animated.parallel([
                        Animated.timing(this.animatedColor, {
                            toValue: 0,
                            duration: 350,
                            useNativeDriver: true,
                        }),
                        Animated.timing(this.animatedOpacity, {
                            toValue: 0,
                            duration: 200,
                            useNativeDriver: true,
                        }),
                    ]).start(() => {
                        Navigator.showModal<ReviewTransactionModalProps<TrustSet>>(
                            AppScreens.Modal.ReviewTransaction,
                            {
                                payload,
                                onResolve: this.onUnfreezeResolve,
                                onClose: this.onReviewScreenClose,
                            },
                            { modalPresentationStyle: OptionsModalPresentationStyle.overCurrentContext },
                        );
                    });
                },
            );
        } catch (e: any) {
            this.setState({ isUnfreezing: false });
            InteractionManager.runAfterInteractions(() => {
                Alert.alert(Localize.t('global.error'), e?.message || Localize.t('asset.failedUnfreeze'));
            });
        }
    };

    onUnfreezeResolve = (transaction: TrustSet & MutationsMixinType & SignMixinType) => {
        this.setState(
            {
                isUnfreezing: false,
            },
            () => {
                Animated.parallel([
                    Animated.timing(this.animatedColor, {
                        toValue: 150,
                        duration: 350,
                        useNativeDriver: true,
                    }),
                    Animated.timing(this.animatedOpacity, {
                        toValue: 1,
                        duration: 200,
                        useNativeDriver: true,
                    }),
                ]).start();
            },
        );

        if (transaction.TransactionResult?.success === false) {
            // the freeze is still there: the sheet comes back as it was
            this.setState({ isReviewScreenVisible: false });
            InteractionManager.runAfterInteractions(() => {
                Alert.alert(Localize.t('global.error'), Localize.t('asset.failedUnfreeze'));
            });
            return;
        }

        InteractionManager.runAfterInteractions(() => {
            Toast(Localize.t('asset.successUnfrozen'));
        });

        // The line can leave the list of the account with this result (the own side is in the default state
        // again): the sheet closes, as after Remove. The token list gets the new state of the line.
        this.setState(
            {
                canUnfreeze: false,
                isReviewScreenVisible: false,
            },
            () => {
                this.dismiss();
            },
        );
    };

    onReviewScreenClose = () => {
        this.setState(
            {
                isRemoving: false,
                isUnfreezing: false,
                isReviewScreenVisible: false,
            },
            () => {
                Animated.parallel([
                    Animated.timing(this.animatedColor, {
                        toValue: 150,
                        duration: 350,
                        useNativeDriver: true,
                    }),
                    Animated.timing(this.animatedOpacity, {
                        toValue: 1,
                        duration: 200,
                        useNativeDriver: true,
                    }),
                ]).start();
            },
        );
    };

    onRemoveLineResolve = (transaction: TrustSet & MutationsMixinType & SignMixinType) => {
        this.setState(
            {
                isRemoving: false,
            },
            () => {
                Animated.parallel([
                    Animated.timing(this.animatedColor, {
                        toValue: 150,
                        duration: 350,
                        useNativeDriver: true,
                    }),
                    Animated.timing(this.animatedOpacity, {
                        toValue: 1,
                        duration: 200,
                        useNativeDriver: true,
                    }),
                ]).start();
            },
        );

        if (transaction.TransactionResult?.success === false) {
            InteractionManager.runAfterInteractions(() => {
                Alert.alert(Localize.t('global.error'), Localize.t('asset.failedRemove'));
            });
            return;
        }

        InteractionManager.runAfterInteractions(() => {
            Toast(Localize.t('asset.successRemoved'));
        });

        this.setState({
            isReviewScreenVisible: false,
        }, () => {
            this.dismiss();
        });
    };

    onSendPress = async () => {
        const { token } = this.props;

        this.dismiss().then(() => {
            Navigator.push<SendViewProps>(AppScreens.Transaction.Payment, { token });
        });
    };

    onSwapPress = () => {
        const { token } = this.props;

        this.dismiss().then(() => {
            if (NetworkService.hasSwap()) {
                setTimeout(() => BackendService.action('assetswap', `${token.currency.currencyCode}.${token.currency.issuer}`), 1000);
                Navigator.showModal<XAppBrowserModalProps>(
                    AppScreens.Modal.XAppBrowser,
                    {
                        identifier: AppConfig.xappIdentifiers.swap,
                        noSwitching: true,
                        altHeader: {
                            left: {
                                icon: 'IconChevronLeft',
                                onPress: 'onClose',
                            },
                            center: {
                                text: Localize.t('global.swap'),
                                showNetworkLabel: true,
                            },
                            right: {
                                icon: 'IconTabBarSettingsSelected',
                                iconSize: 25,
                                onPress: 'navigateTo',
                                onPressOptions: {
                                    xApp: AppConfig.xappIdentifiers.swap,
                                    pickSwapper: true,
                                },
                            },
                        },
                        origin: XAppOrigin.XUMM,
                        params: {
                            issuer: token.currency.issuer,
                            asset: token.currency.currencyCode,
                            action: 'SWAP',
                        },    
                    },
                    {
                        modalTransitionStyle: OptionsModalTransitionStyle.coverVertical,
                        modalPresentationStyle: OptionsModalPresentationStyle.overFullScreen,
                    },
                );
            } else {
                this.onExchangePress();
            }
        });
    };

    onExchangePress = () => {
        const { account, token } = this.props;

        this.dismiss().then(() => {
            setTimeout(() => BackendService.action('assetexchange', `${token.currency.currencyCode}.${token.currency.issuer}`), 1000);
            Navigator.push<ExchangeViewProps>(AppScreens.Transaction.Exchange, { account, token });
        });
    };

    onDepositPress = async () => {
        const { token } = this.props;

        this.dismiss().then(() => {
            Navigator.showModal<XAppBrowserModalProps>(
                AppScreens.Modal.XAppBrowser,
                {
                    identifier: token.currency.xappIdentifier!,
                    params: {
                        issuer: token.currency.issuer,
                        asset: token.currency.currencyCode,
                        action: 'DEPOSIT',
                    },
                    origin: XAppOrigin.XUMM,
                },
                {
                    modalTransitionStyle: OptionsModalTransitionStyle.coverVertical,
                    modalPresentationStyle: OptionsModalPresentationStyle.overFullScreen,
                },
            );
        });
    };

    onWithdrawPress = async () => {
        const { token } = this.props;

        this.dismiss().then(() => {
            Navigator.showModal<XAppBrowserModalProps>(
                AppScreens.Modal.XAppBrowser,
                {
                    identifier: token.currency.xappIdentifier!,
                    params: {
                        issuer: token.currency.issuer,
                        asset: token.currency.currencyCode,
                        action: 'WITHDRAW',
                    },
                    origin: XAppOrigin.XUMM,
                },
                {
                    modalTransitionStyle: OptionsModalTransitionStyle.coverVertical,
                    modalPresentationStyle: OptionsModalPresentationStyle.overFullScreen,
                },
            );
        });
    };

    onFavoritePress = () => {
        const { token } = this.props;

        this.setState({
            isFavorite: !token.favorite,
        });

        // update the trustline
        TrustLineRepository.update({
            id: token.id,
            favorite: !token.favorite,
        });
    };

    disableRippling = async () => {
        const { account, token } = this.props;

        const trustSetJson = {
            TransactionType: TransactionTypes.TrustSet,
            Account: account.address,
            LimitAmount: {
                currency: token.currency.currencyCode,
                issuer: token.currency.issuer,
                value: token.limit,
            },
            Flags: 131072, // tfSetNoRipple
        };

        const payload = Payload.build(trustSetJson);

        await this.dismiss();

        Navigator.showModal<ReviewTransactionModalProps<TrustSet>>(
            AppScreens.Modal.ReviewTransaction,
            {
                payload,
            },
            { modalPresentationStyle: OptionsModalPresentationStyle.fullScreen },
        );
    };

    updateLineLimit = async () => {
        const { account, token } = this.props;

        this.setState({
            isLoading: true,
        });
        // set the default line limit
        let lineLimit = '1000000000';

        try {
            // set the trustline limit by gateway balance if it's more than our default value
            const resp = await LedgerService.getGatewayBalances(token.currency.issuer);
            const gatewayBalances = get(resp, ['obligations', token.currency.currencyCode]);

            if (gatewayBalances && Number(gatewayBalances) > Number(lineLimit)) {
                lineLimit = gatewayBalances;
            }
        } catch {
            // ignore
        } finally {
            this.setState({
                isLoading: false,
            });
        }

        const trustSetJson = {
            TransactionType: TransactionTypes.TrustSet,
            Account: account.address,
            LimitAmount: {
                currency: token.currency.currencyCode,
                issuer: token.currency.issuer,
                value: lineLimit,
            },
            Flags: 131072, // tfSetNoRipple
        };

        const payload = Payload.build(trustSetJson);

        await this.dismiss();

        Navigator.showModal<ReviewTransactionModalProps<TrustSet>>(
            AppScreens.Modal.ReviewTransaction,
            {
                payload,
            },
            { modalPresentationStyle: OptionsModalPresentationStyle.fullScreen },
        );
    };

    showConfigurationAlert = () => {
        const { token } = this.props;

        let explanation;
        let fixMethod;

        const warning = token.getConfigurationWarning();

        // no warning for this line (the account is on its issuing side, for example): no Fix
        if (!warning) {
            return;
        }

        if (warning === 'rippling') {
            explanation = Localize.t('asset.ripplingMisconfigurationWarning2', {
                token: NormalizeCurrencyCode(token.currency.currencyCode),
            });
            // fixMethod = this.disableRippling;
            fixMethod = this.updateLineLimit; // This both sets the limit and disables rippling
        } else {
            explanation = Localize.t('asset.lineLimitMisconfigurationWarning');
            fixMethod = this.updateLineLimit;
        }

        Navigator.showAlertModal({
            type: 'warning',
            title: Localize.t('global.warning'),
            text: explanation,
            buttons: [
                {
                    text: Localize.t('global.back'),
                    type: 'dismiss',
                    light: true,
                },
                {
                    testID: 'token-configuration-fix-button',
                    text: 'Fix',
                    onPress: fixMethod,
                    light: false,
                },
            ],
        });
    };

    canSend = () => {
        const { token, displayOnly } = this.props;
        // a row only for the list of holders (not a stored line of the account): nothing to send from here
        if (displayOnly) return false;
        return Number(token.balance) >= 0.00000001 || token.obligation;
    };

    canExchange = () => {
        const { token } = this.props;
        // on the issuing side of a line the other account is a holder: there is no token of that account
        // to exchange
        return (
            !token.obligation && !token.isLiquidityPoolToken() && !token?.isMPToken() && !token.isIssuerSide()
        );
    };

    startTouch = (event: GestureResponderEvent) => {
        const targetInstance = event && typeof event === 'object'
            ? (event as any)?._targetInst
            : {};
        
        if (
            targetInstance &&
            typeof targetInstance === 'object' &&
            targetInstance?.pendingProps
        ) {
            if (
                targetInstance.pendingProps?.testID &&
                targetInstance.pendingProps?.testID === 'currency-settings-overlay' &&
                targetInstance.pendingProps?.style &&
                typeof targetInstance.pendingProps?.style === 'object' &&
                Number(targetInstance.pendingProps?.style?.opacity || 0) < 0.5
            ) {
                event?.preventDefault();
                event?.stopPropagation();
                this.dismiss();
            }
        }
    };

    render() {
        const { token, holderCount, displayOnly } = this.props;
        const {
            isFavorite,
            isReviewScreenVisible,
            isRemoving,
            isLoading,
            canRemove,
            canUnfreeze,
            isUnfreezing,
            hasXAppIdentifier,
            issuerTransferFee,
        } = this.state;

        if (Platform.OS === 'ios' && isReviewScreenVisible) {
            // IOS will be at the back
            return null;
        }

        // Android is screwed and needs fixes
        const visibilityAndPointer: {
            pointerEvents: 'auto' | 'none';
            display?: 'flex' | 'none';
            position: 'absolute';
            left: number;
            top: number;
            right: number;
            bottom: number;
        } =
            {
                position: 'absolute', left: 0, top: 0, right: 0, bottom: 0,
                ...isReviewScreenVisible && Platform.OS === 'android'
                    ? { pointerEvents: 'none', display: 'none' }
                    : { pointerEvents: 'auto' },
            };

        const interpolateColor = this.animatedColor.interpolate({
            inputRange: [0, 150],
            outputRange: ['rgba(0,0,0,0)', 'rgba(0,0,0,0.8)'],
        });

        // the warning comes with a Fix (a TrustSet with a limit and tfSetNoRipple): only on the holding side
        // of a line, where the ledger takes that Fix
        const configurationWarning = token.getConfigurationWarning();
        const needsTlFix = !!configurationWarning;

        const showTransferFee = issuerTransferFee && issuerTransferFee > 0;

        return (
            <View
                onTouchStart={this.startTouch}
                style={visibilityAndPointer}
            >
                <Animated.View
                    needsOffscreenAlphaCompositing
                    testID="currency-settings-overlay"
                    style={[
                        styles.container,
                        {
                            opacity: this.animatedOpacity,
                            backgroundColor: interpolateColor,
                        },
                    ]}
                >
                    <SideSafeAreaFill style={{ backgroundColor: interpolateColor }} />
                    <AnimatedAndroidPaneCard scrollable={false} style={[
                        styles.visibleContent,
                    ]}>
                        <View style={styles.headerContainer}>
                            {!displayOnly && <TouchableDebounce
                                style={styles.favoriteContainer} onPress={this.onFavoritePress}>
                                <Icon
                                    size={20}
                                    name="IconStarFull"
                                    style={[styles.favoriteIcon, isFavorite && styles.favoriteIconActive]}
                                />
                                <Text style={[styles.favoriteText, isFavorite && styles.favoriteTextActive]}>
                                    {isFavorite ? Localize.t('global.favorite') : Localize.t('global.addToFavorites')}
                                </Text>
                            </TouchableDebounce>}
                            <View style={[AppStyles.row, AppStyles.flex1, AppStyles.flexEnd]}>
                                <Button label={Localize.t('global.close')} roundedSmall light onPress={this.dismiss} />
                            </View>
                        </View>
                        {token.obligation && holderCount !== undefined && holderCount >= HOLDER_LIST_LIMIT && (
                            <Text testID="holder-list-limit" style={[AppStyles.p, AppStyles.paddingHorizontalSml]}>
                                {Localize.t('asset.holderListLimit', { count: holderCount })}
                            </Text>
                        )}
                        <View style={[
                            styles.contentContainer,
                        ]}>
                            <Animated.View style={[
                                styles.contentContainerShadow,
                            ]}>
                                <View style={[
                                    styles.contentContainerAmount,
                                    !this.canSend() && styles.contentContainerAmountNoSend,
                                    this.canSend() && styles.contentContainerAmountSend,
                                ]}>
                                    <View style={[
                                        // AppStyles.flex4,
                                        // AppStyles.row,
                                        AppStyles.column,
                                        // AppStyles.centerAligned,
                                        // AppStyles.flexEnd,
                                        // AppStyles.borderGreen,
                                        AppStyles.centerAligned,
                                    ]}>
                                        <AmountText
                                            testID="token-settings-balance"
                                            value={token.balance}
                                            valueContainerStyle={[
                                                // AppStyles.borderRed,
                                                AppStyles.centerAligned,
                                                AppStyles.centerContent,
                                                AppStyles.centerSelf,
                                            ]}
                                            style={[
                                                AppStyles.pbold,
                                                AppStyles.h3,
                                                AppStyles.textCenterAligned,
                                                AppStyles.monoBold,
                                            ]}
                                            // prefix={<TokenIcon token={token} style={styles.tokenIconContainer} />}
                                        />
                                    </View>
                                    <View style={[
                                        styles.tokenElement,
                                        // AppStyles.borderGreen,
                                        AppStyles.column,
                                        AppStyles.centerAligned,
                                    ]}>
                                        <View style={[AppStyles.row, AppStyles.centerAligned]}>
                                            <View style={[
                                                styles.brandAvatarContainer,
                                                showTransferFee
                                                    ? styles.brandAvatarContainerWithTransferFee
                                                    : {},
                                            ]}>
                                                <TokenAvatar token={token} size={35} />
                                            </View>
                                            <View style={[AppStyles.column, AppStyles.centerContent]}>
                                                <Text
                                                    numberOfLines={1}
                                                    style={[
                                                        styles.currencyItemLabelSmall,
                                                        showTransferFee
                                                            ? styles.currencyItemLabelSmallWithTransferFee
                                                            : {},
                                                    ]}
                                                    ellipsizeMode="middle"
                                                >
                                                    {token.getFormattedCurrency()}
                                                </Text>
                                                { showTransferFee && (
                                                    <Text testID="token-settings-transfer-fee" style={[
                                                        styles.tokenTransferFee,
                                                        Number(token.balance) > 0 && AppStyles.colorRed,
                                                    ]}>
                                                        {Localize.t('global.transferFee')}:{' '}
                                                        {JSON.stringify(issuerTransferFee, null, 2)}%
                                                    </Text>
                                                )}
                                                <TouchableDebounce
                                                    onPress={this.onCopyIssuerAddressPress}
                                                    style={AppStyles.row}
                                                    activeOpacity={1}
                                                >
                                                    <Text
                                                        testID="token-settings-issuer-label"
                                                        style={styles.issuerLabel}
                                                    >
                                                        {token.getFormattedIssuer(undefined, 19)}
                                                    </Text>
                                                    <Icon style={styles.copyIcon} name="IconCopy" size={15} />
                                                </TouchableDebounce>
                                            </View>
                                        </View>
                                    </View>
                                    {
                                        this.canSend() && (
                                            <View style={[
                                                styles.buttonRow,
                                                styles.embeddedSendButtonContainer,
                                            ]}>
                                                <RaisedButton
                                                    testID="token-settings-send-button"
                                                    // small
                                                    containerStyle={[
                                                        styles.sendButton,
                                                        styles.embeddedSendButton,
                                                    ]}
                                                    icon="IconV2Send"
                                                    iconSize={18}
                                                    iconStyle={styles.sendButtonIcon}
                                                    label={Localize.t('global.send')}
                                                    textStyle={styles.sendButtonText}
                                                    onPress={this.onSendPress}
                                                />
                                            </View>
                                        )
                                    }
                                </View>
                            </Animated.View>

                            { needsTlFix && (
                                <>
                                    <Spacer />
                                    <InfoMessage
                                        testID="token-configuration-warning"
                                        actionButtonTestID="token-configuration-info-button"
                                        type="warning"
                                        containerStyle={styles.infoContainer}
                                        labelStyle={styles.infoText}
                                        label={
                                            configurationWarning === 'rippling'
                                                ? Localize.t('asset.suboptimalConfigurationDetected')
                                                // ^^ dangerousConfigurationDetected
                                                : Localize.t('asset.restrictingConfigurationDetected')
                                        }
                                        actionButtonLabel={Localize.t('asset.moreInfoAndFix')}
                                        actionButtonIcon="IconInfo"
                                        isActionButtonLoading={isLoading}
                                        onActionButtonPress={this.showConfigurationAlert}
                                    />
                                </>
                            )}

                            { canUnfreeze && (
                                <>
                                    <Spacer />
                                    <InfoMessage
                                        testID="token-frozen-by-account"
                                        actionButtonTestID="token-unfreeze-button"
                                        type="info"
                                        label={Localize.t('asset.youFrozeThisTrustLine')}
                                        actionButtonLabel={Localize.t('asset.unfreeze')}
                                        actionButtonIcon="IconInfo"
                                        isActionButtonLoading={isUnfreezing}
                                        onActionButtonPress={this.onUnfreezePress}
                                    />
                                </>
                            )}

                            <Spacer size={15} />

                            { !token?.isMPToken() && (
                                <View style={[
                                    styles.buttonRow,
                                    styles.secondButtonRow,
                                ]}>
                                    <RaisedButton
                                        small
                                        isDisabled={!this.canExchange()}
                                        containerStyle={[
                                            styles.exchangeButton,
                                        ]}
                                        icon="IconSwitchAccount"
                                        iconSize={17}
                                        iconPosition="left"
                                        iconStyle={styles.exchangeButtonIcon}
                                        label={Localize.t('global.exchange')}
                                        textStyle={styles.exchangeButtonText}
                                        onPress={this.onExchangePress}
                                    />
                                </View>
                            )}
                            {
                                NetworkService.hasSwap() && !token?.isMPToken() && (
                                    <View style={[
                                        styles.buttonRow,
                                        styles.secondButtonRow,
                                    ]}>
                                        <RaisedButton
                                            small
                                            isDisabled={!this.canExchange()}
                                            containerStyle={[
                                                styles.exchangeButton,
                                            ]}
                                            icon="IconV2Swap"
                                            iconSize={17}
                                            iconPosition="left"
                                            iconStyle={styles.exchangeButtonIcon}
                                            label={Localize.t('global.swap3p')}
                                            textStyle={styles.exchangeButtonText}
                                            onPress={this.onSwapPress}
                                        />
                                    </View>
                                )
                            }
                            
                            {/* <Spacer size={20} /> */}

                            {hasXAppIdentifier && !needsTlFix && (
                                <>
                                    <Spacer size={10} />
                                    <View style={AppStyles.row}>
                                        <RaisedButton
                                            small
                                            containerStyle={styles.depositButton}
                                            icon="IconCoins"
                                            iconSize={22}
                                            iconStyle={styles.depositButtonIcon}
                                            label={`${Localize.t('global.add')} ${token.getFormattedCurrency()}`}
                                            textStyle={styles.depositButtonText}
                                            onPress={this.onDepositPress}
                                        />
                                    </View>
                                    <View style={AppStyles.row}>
                                        <RaisedButton
                                            small
                                            containerStyle={styles.withdrawButton}
                                            icon="IconWallet"
                                            iconPosition="left"
                                            iconSize={22}
                                            iconStyle={styles.withdrawButtonIcon}
                                            label={`${Localize.t('global.withdraw')} ${token.getFormattedCurrency()}`}
                                            textStyle={styles.withdrawButtonText}
                                            onPress={this.onWithdrawPress}
                                        />
                                    </View>
                                </>
                            )}

                            <View style={styles.removeButtonContainer}>
                                <Button
                                    roundedMini
                                    testID="line-remove-button"
                                    loadingIndicatorStyle="dark"
                                    style={styles.removeButton}
                                    isLoading={isRemoving}
                                    isDisabled={!canRemove}
                                    icon="IconTrash"
                                    iconSize={18}
                                    iconStyle={styles.removeButtonIcon}
                                    label={Localize.t('asset.removeAsset')}
                                    textStyle={styles.removeButtonText}
                                    onPress={this.removeTrustLine}
                                />
                            </View>
                        </View>
                    </AnimatedAndroidPaneCard>
                </Animated.View>
            </View>
        );
    }
}

/* Export Component ==================================================================== */
export default TokenSettingsOverlay;
