/**
 * Review Step
 */

import { get } from 'lodash';
import React, { Component } from 'react';
import { ImageBackground, Text, View } from 'react-native';
import { Navigation, OptionsModalPresentationStyle } from 'react-native-navigation';

import { BackendService, LedgerService, PushNotificationsService, ResolverService } from '@services';
import StyleService from '@services/StyleService';

import { AppScreens } from '@common/constants';
import { Navigator } from '@common/helpers/navigator';
import { Payload } from '@common/libs/payload';
import { TransactionJson } from '@common/libs/ledger/types/transaction';

// components
import {
    Button,
    InfoMessage,
    JsonTree,
    KeyboardAwareScrollView,
    ScreenReaderAnnouncement,
    Spacer,
    SwipeButton,
} from '@components/General';
import { AccountPicker } from '@components/Modules';

import { InstanceTypes, TransactionTypes } from '@common/libs/ledger/types/enums';
import { signerAccountError } from '@common/libs/ledger/utils/rawMultiSign';
import { isAccountControlRequest } from '@common/libs/ledger/utils/accountControl';
import { transactionHasCriticalDelegation } from '@common/libs/ledger/utils/delegationDetails';

import { AppInfo, SignerLabel, SignForAccount } from '@components/Modules/ReviewTransaction';
import { ReviewHeader } from '@screens/Modal/ReviewTransaction/Shared';

import Localize from '@locale';

import { AppStyles } from '@theme';
import styles from './styles';
import {
    canSlideToAccept, CancelCraft, resolveScamSignRequest, SCAM_ACCEPT_CONFIRM_BUTTONS,
} from '../../scamRejectAction';

// transaction templates
import * as GenuineTransactionTemplates from './Templates/genuine';
import * as PseudoTransactionTemplates from './Templates/pseudo';
import { FallbackTemplate } from './Templates/fallback';
import ExtraFields from './ExtraFields';
import NodeDetailsWarning from './NodeDetailsWarning';
import RemitCostsCaution from './RemitCostsCaution';
import { Remit } from '@common/libs/ledger/transactions';
import { AmountInputEditingContext } from '@components/General/AmountInput/EditingContext';

import { StepsContext } from '../../Context';
/* types ==================================================================== */
export interface Props {
}

export interface State {
    canScroll: boolean;
    timestamp?: number;
    canSendFee: boolean;
    riskMustWarnUser: boolean;
    riskUserWarnedAccepted?: boolean;
    riskQuestionStage?: number;
    isScamCounterpart: boolean;
    scamCheckPending: boolean;
    cancelCraft?: CancelCraft;
}

/* Component ==================================================================== */
class ReviewStep extends Component<Props, State> {
    static contextType = StepsContext;
    declare context: React.ContextType<typeof StepsContext>;

    private mounted = false;

    private scamGeneration = 0;

    private scamCancelPending = false;

    private scamSourceAddress: string | undefined;

    constructor(props: Props) {
        super(props);

        // console.log('Reviewstep')

        this.state = {
            canScroll: true,
            canSendFee: true,
            riskMustWarnUser: false,
            isScamCounterpart: false,
            scamCheckPending: true,
        };
    }

    componentDidMount(): void {
        const { payload, coreSettings, source } = this.context;
        const { riskUserWarnedAccepted } = this.state;

        this.mounted = true;

        try {
            const isDevBuildingMode = String(process?.env?.NODE_ENV || '').toLowerCase() === 'development';
            if (!coreSettings?.developerMode || isDevBuildingMode) {
            // if (!coreSettings?.developerMode) {
                // ^^ do not warn appdevs
                if (payload?.risk?.__warn_user && typeof riskUserWarnedAccepted === 'undefined') {
                    this.setState({
                        riskMustWarnUser: true,
                        riskUserWarnedAccepted: false,
                        riskQuestionStage: 0,
                    });
                }
            }
        } catch (error) {
            // ignore
        }

        this.scamSourceAddress = source?.address;
        this.detectScamAndCancel();
    }

    componentDidUpdate(): void {
        const { source } = this.context;
        const address = source?.address;
        if (address === this.scamSourceAddress) {
            return;
        }
        this.scamSourceAddress = address;
        this.detectScamAndCancel();
    }

    componentWillUnmount(): void {
        this.mounted = false;
        this.scamGeneration += 1;
    }

    scamLookup = () => ({
        getLedgerEntry: async (spec: string | Record<string, unknown>) => {
            const response = await LedgerService.getLedgerEntry(typeof spec === 'string' ? { index: spec } : spec);
            return response && 'node' in response ? { node: response.node } : undefined;
        },
        getNFTDetails: BackendService.getNFTDetails,
        getAccountAdvisory: BackendService.getAccountAdvisory,
        getAccountName: ResolverService.getAccountName,
    });

    detectScamAndCancel = async () => {
        const { transaction, source } = this.context;
        const generation = ++this.scamGeneration;

        if (!transaction) {
            if (this.mounted) {
                this.setState({ scamCheckPending: false });
            }
            return;
        }

        this.setState({
            scamCheckPending: true,
            isScamCounterpart: false,
            cancelCraft: undefined,
        });

        const { isScam, cancelCraft } = await resolveScamSignRequest(
            transaction,
            source?.address,
            this.scamLookup(),
        );

        if (!this.mounted || generation !== this.scamGeneration) {
            return;
        }

        this.setState({
            isScamCounterpart: isScam,
            cancelCraft,
            scamCheckPending: false,
        });
    };

    onDangerTypeAcceptSwipe = () => {
        const { onAccept } = this.context;

        Navigator.showAlertModal({
            type: 'warning',
            title: Localize.t('global.alertDanger'),
            text: Localize.t('payload.dangerTypeConfirm'),
            buttons: SCAM_ACCEPT_CONFIRM_BUTTONS.map((button) =>
                button.action === 'continue'
                    ? {
                          testID: 'danger-type-accept-continue-button',
                          text: Localize.t('global.continue'),
                          onPress: onAccept,
                          light: button.light,
                      }
                    : {
                          testID: 'danger-type-accept-cancel-button',
                          text: Localize.t('global.cancel'),
                          type: 'dismiss' as const,
                          light: button.light,
                      },
            ),
        });
    };

    onScamAcceptSwipe = () => {
        const { onAccept } = this.context;

        Navigator.showAlertModal({
            type: 'warning',
            title: Localize.t('global.alertDanger'),
            text: Localize.t('payload.scamAcceptConfirm'),
            buttons: SCAM_ACCEPT_CONFIRM_BUTTONS.map((button) =>
                button.action === 'continue'
                    ? {
                          testID: button.testID,
                          text: Localize.t('global.continue'),
                          onPress: onAccept,
                          light: button.light,
                      }
                    : {
                          testID: button.testID,
                          text: Localize.t('global.cancel'),
                          type: 'dismiss' as const,
                          light: button.light,
                      },
            ),
        });
    };

    onScamCancelPress = async () => {
        const { payload, source, transaction, isLoading, setLoading } = this.context;
        if (!this.mounted || !source || !transaction || isLoading || this.scamCancelPending) return;
        const generation = this.scamGeneration;
        const { address } = source;
        const modal = Navigator.currentModal();
        if (!modal) return;
        const current = () => {
            const { source: currentSource, transaction: currentTransaction, payload: currentPayload } = this.context;
            return this.mounted && Navigator.currentModal() === modal && generation === this.scamGeneration &&
                currentSource?.address === address && currentTransaction === transaction && currentPayload === payload;
        };
        this.scamCancelPending = true;
        setLoading(true);
        try {
            const { cancelCraft } = await resolveScamSignRequest(
                transaction,
                address,
                this.scamLookup(),
            );
            if (!current() || !cancelCraft) return;
            payload.reject('USER');
            setTimeout(() => PushNotificationsService.emit('signRequestUpdate'), 1000);
            await Navigation.dismissModal(modal);
            const activeModal = Navigator.currentModal();
            if (activeModal && activeModal !== modal) return;
            Navigator.showModal(
                AppScreens.Modal.ReviewTransaction,
                { payload: Payload.build({ ...cancelCraft.txJson, Account: address } as TransactionJson) },
                { modalPresentationStyle: OptionsModalPresentationStyle.fullScreen },
            );
        } catch {
            // The initiating modal may have been dismissed while navigation was settling.
        } finally {
            this.scamCancelPending = false;
            if (this.mounted) setLoading(false);
        }
    };

    toggleCanScroll = () => {
        this.setState({ canScroll: true });
    };

    toggleCannotScroll = () => {
        this.setState({ canScroll: false });
    };

    /**
     * The "Security sensitive" warning, the red slider and the extra question at the swipe: only for a sign
     * request that the platform marks as one that needs more care AND that changes who controls the account
     * (a key change or a delegation). The platform marks a request for more reasons than that; the risk
     * questions cover every marked request.
     */
    isMarkedAccountControlRequest = (): boolean => {
        const { transaction, payload } = this.context;
        return !!payload?.risk?.__warn_user && isAccountControlRequest(transaction);
    };

    getSwipeButtonColor = (): string | undefined => {
        const { coreSettings, transaction } = this.context;
        const { isScamCounterpart } = this.state;
        const dangerousType = this.isMarkedAccountControlRequest();

        if (isScamCounterpart || dangerousType || transactionHasCriticalDelegation(transaction)) {
            return StyleService.value('$red');
        }

        if (coreSettings?.developerMode && coreSettings?.network) {
            return coreSettings.network.color;
        }

        return undefined;
    };

    forceRender = () => {
        this.setState({
            // eslint-disable-next-line react/no-unused-state
            timestamp: +new Date(),
        });
    };

    renderDetails = () => {
        const {
            payload,
            transaction,
            source,
            setLoading,
            setReady,
            setServiceFee,
            serviceFee,
            setTransaction,
        } = this.context;

        if (!transaction) {
            return null;
        }

        const Components = [];
        const Props = {
            source,
            transaction,
            payload,
            forceRender: this.forceRender,
            setLoading,
            setReady,
            setServiceFee,
        } as any;

        // TODO: add logic for checking if template is exist before calling React.createElement

        switch (transaction.InstanceType) {
            case InstanceTypes.PseudoTransaction:
                Components.push(
                    React.createElement(get(PseudoTransactionTemplates, String(transaction.Type)), {
                        ...Props,
                        key: `${transaction.Type}Template`,
                    }),
                );
                break;
            case InstanceTypes.GenuineTransaction:
                if (!get(GenuineTransactionTemplates, String(transaction.Type))) {
                    Components.push(React.createElement(FallbackTemplate, { ...Props, key: 'UniversalTemplate' }));
                    break;
                }
                Components.push(
                    React.createElement(get(GenuineTransactionTemplates, String(transaction.Type)), {
                        ...Props,
                        key: `${transaction!.Type}Template`,
                    }),
                    React.createElement(get(GenuineTransactionTemplates, 'Global'), {
                        ...Props,
                        serviceFee,
                        setTransaction,
                        canSendFee: (canSend: boolean) => {
                            const { canSendFee } = this.state;
                            if (canSend !== canSendFee) {
                                requestAnimationFrame(() => {
                                    this.setState({
                                        canSendFee: canSend,
                                    });
                                });
                            }
                        },
                        key: 'GlobalTemplate',
                    }),
                );
                break;
            case InstanceTypes.FallbackTransaction:
                Components.push(
                    React.createElement(FallbackTemplate, {
                        ...Props,
                        key: `${transaction!.Type}Template`,
                    }),
                );
                break;
            default:
                break;
        }

        return Components;
    };

    render() {
        const {
            accounts,
            payload,
            transaction,
            source,
            isReady,
            isLoading,
            canEditAmount,
            setSource,
            onAccept,
            onClose,
            coreSettings,
            serviceFee,
        } = this.context;

        const {
            canScroll,
            canSendFee,
            riskMustWarnUser,
            riskUserWarnedAccepted,
            riskQuestionStage,
            isScamCounterpart,
            scamCheckPending,
            cancelCraft,
        } = this.state;

        // waiting for accounts / transaction to be initiated
        if (typeof accounts === 'undefined' || !source || !transaction) {
            return null;
        }

        const signerError = payload?.isMultiSign?.() && transaction.InstanceType !== InstanceTypes.PseudoTransaction
            ? signerAccountError(transaction.JsonForSigning, source.address)
            : undefined;
        const mustStillWarn = riskMustWarnUser && !riskUserWarnedAccepted;
        const accountControlWarning = this.isMarkedAccountControlRequest();

        return (
            <ImageBackground
                testID="review-transaction-modal"
                source={StyleService.getImageIfLightModeIfDarkMode('BackgroundShapesLight', 'BackgroundShapes')}
                imageStyle={styles.xamanAppBackground}
                resizeMode="cover"
                style={styles.container}
            >
                <ReviewHeader transaction={transaction} onClose={onClose} />
                <KeyboardAwareScrollView
                    testID="review-content-container"
                    contentContainerStyle={styles.keyboardAvoidContainerStyle}
                    style={AppStyles.flex1}
                    scrollEnabled={canScroll}
                >
                    {/* the node gives other details for a name of this request: a warning at the top */}
                    <NodeDetailsWarning transaction={transaction} serviceFee={Number(serviceFee || 0) > 0} />
                    {mustStillWarn && (
                        <View style={[
                            AppStyles.paddingHorizontalSml,
                            AppStyles.marginTopSml,
                        ]}>
                            <AppInfo source={source} transaction={transaction} payload={payload} />
                            {Number(riskQuestionStage || 0) > -1 && (
                                <Text style={[
                                    AppStyles.baseText,
                                    AppStyles.marginTopSml,
                                ]}>{Localize.t('payloadRiskWarning.beforeTransactionSomeQuestions')}</Text>
                            )}
                            <View style={[
                                AppStyles.marginTopSml,
                            ]}>
                                {riskQuestionStage === 0 && (
                                    <Text style={[
                                        AppStyles.h5,
                                        AppStyles.bold,
                                    ]}>{Localize.t('payloadRiskWarning.isSomeonePromising')}</Text>
                                )}
                                {riskQuestionStage === 1 && (
                                    <Text style={[
                                        AppStyles.h5,
                                        AppStyles.bold,
                                    ]}>{Localize.t('payloadRiskWarning.isSomeoneSupport')}</Text>
                                )}
                                {riskQuestionStage === 2 && (
                                    <Text style={[
                                        AppStyles.h5,
                                        AppStyles.bold,
                                    ]}>{Localize.t('payloadRiskWarning.isSomeoneTeam')}</Text>
                                )}
                                {riskQuestionStage === 3 && (
                                    <Text style={[
                                        AppStyles.h5,
                                        AppStyles.bold,
                                    ]}>{Localize.t('payloadRiskWarning.areYouAwareThatNonReversible')}</Text>
                                )}
                                {Number(riskQuestionStage || 0) > -1 && (
                                    <View style={[
                                        AppStyles.row,
                                        AppStyles.marginTopSml,
                                        AppStyles.marginBottom,
                                        AppStyles.paddingBottom,
                                    ]}>
                                        <View style={[
                                            AppStyles.flex1,
                                            AppStyles.paddingRightExtraSml,
                                        ]}>
                                            <Button
                                                onPress={
                                                    () => {
                                                        this.setState({
                                                            riskQuestionStage: Number(riskQuestionStage || 0) + 1,
                                                            riskUserWarnedAccepted:
                                                                Number(riskQuestionStage || 0) + 1 === 4, // 3 questions
                                                        });
                                                        try {
                                                            BackendService.auditTrail(
                                                                source.address,
                                                                {
                                                                    riskInfo: payload?.risk,
                                                                    payload: payload.meta.uuid,
                                                                    question: Number(riskQuestionStage || 0),
                                                                    answer: 'NO',
                                                                },
                                                            );
                                                        } catch (error) {
                                                            // ignore
                                                        }
                                                    }
                                                }
                                                style={[
                                                    AppStyles.buttonGrey,
                                                ]}
                                                label={Localize.t('payloadRiskWarning.no')}
                                            />
                                        </View>
                                        <View style={[
                                            AppStyles.flex1,
                                            AppStyles.paddingLeftExtraSml,
                                        ]}>
                                            <Button
                                                onPress={
                                                    () => {
                                                        this.setState({
                                                            riskQuestionStage: -1,
                                                        });
                                                        try {
                                                            BackendService.auditTrail(
                                                                source.address,
                                                                {
                                                                    riskInfo: payload?.risk,
                                                                    payload: payload.meta.uuid,
                                                                    question: Number(riskQuestionStage || 0),
                                                                    answer: 'YES (!!!)',
                                                                },
                                                            );
                                                        } catch (error) {
                                                            // ignore
                                                        }
                                                    } 
                                                }
                                                style={[
                                                    AppStyles.buttonBlue,
                                                ]}
                                                label={Localize.t('payloadRiskWarning.yes')}
                                            />
                                        </View>
                                    </View>
                                )}
                                {riskQuestionStage === -1 && (
                                    <InfoMessage
                                        type="error"
                                    >
                                        <Text style={[
                                            AppStyles.subtext,
                                            AppStyles.colorRed,
                                        ]}>
                                            {Localize.t('payloadRiskWarning.postAcceptedHeader')}
                                        </Text>
                                        <Text style={[
                                            AppStyles.marginTopSml,
                                            AppStyles.subtext,
                                            AppStyles.bold,
                                            AppStyles.colorRed,
                                            // eslint-disable-next-line react-native/no-inline-styles
                                            { textDecorationLine: 'underline' },
                                        ]}>
                                            {Localize.t('payloadRiskWarning.ifSomeoneThenScam')}
                                        </Text>
                                        <Text style={[
                                            AppStyles.marginTopSml,
                                            AppStyles.subtext,
                                            AppStyles.bold,
                                            AppStyles.colorRed,
                                        ]}>
                                            {Localize.t('payloadRiskWarning.onlyProceedIf')}
                                        </Text>
                                    </InfoMessage>
                                )}
                            </View>
                        </View>
                    )}
                    { !mustStillWarn && (
                        <>
                            {/* App info */}
                            <AppInfo source={source} transaction={transaction} payload={payload} />

                            {/* transaction info content */}
                            <View style={styles.shadow}>
                                <View style={styles.shadow}>
                                    {/* Need more for Android shadow */}
                                    <View style={styles.transactionContent}>
                                        {riskMustWarnUser && (
                                            <View style={[
                                                AppStyles.paddingHorizontalSml,
                                                AppStyles.marginBottomSml,
                                            ]}>
                                                <InfoMessage
                                                    type="error"
                                                >
                                                    <Text style={[
                                                        AppStyles.subtext,
                                                        AppStyles.colorRed,
                                                    ]}>
                                                        {Localize.t('payloadRiskWarning.postAcceptedHeader')}
                                                    </Text>
                                                    <Text style={[
                                                        AppStyles.marginTopSml,
                                                        AppStyles.subtext,
                                                        AppStyles.bold,
                                                        AppStyles.colorRed,
                                                        // eslint-disable-next-line react-native/no-inline-styles
                                                        {textDecorationLine: 'underline'},
                                                    ]}>
                                                        {Localize.t('payloadRiskWarning.ifSomeoneThenScam')}
                                                    </Text>
                                                    <Text style={[
                                                        AppStyles.marginTopSml,
                                                        AppStyles.subtext,
                                                        AppStyles.bold,
                                                        AppStyles.colorRed,
                                                    ]}>
                                                        {Localize.t('payloadRiskWarning.onlyProceedIf')}
                                                    </Text>
                                                </InfoMessage>
                                            </View>
                                        )}
                                        <View style={AppStyles.paddingHorizontalSml}>
                                            <SignerLabel payload={payload} />
                                            <View style={styles.accountPickerPadding}>
                                                <AccountPicker
                                                    nightPrint="sign"
                                                    discreet={coreSettings?.discreetMode}
                                                    onSelect={setSource}
                                                    accounts={accounts}
                                                    selectedItem={source}
                                                />
                                            </View>
                                        </View>

                                        {/* in multi-sign transactions and in some cases in Import transaction */}
                                        {/* the Account can be different than the signing account */}
                                        <SignForAccount transaction={transaction} source={source} />

                                        {
                                            transaction.InstanceType === InstanceTypes.GenuineTransaction &&
                                            coreSettings?.developerMode && (
                                            <View style={styles.jsonContainer}>
                                                <Text style={styles.label}>Transaction JSON (Developer mode)</Text>
                                                <JsonTree noDefaultCollapse={
                                                        transaction?.JsonForSigning?.TransactionType === 'Batch'
                                                            ? 0
                                                            : 2
                                                    } data={transaction.JsonForSigning} />
                                            </View>
                                        )}

                                        {/* transaction details */}
                                        <View style={styles.detailsContainer}>
                                            <AmountInputEditingContext.Provider value={() =>
                                                !isLoading && (canEditAmount?.() ?? true)}>
                                                {this.renderDetails()}
                                            </AmountInputEditingContext.Provider>
                                        </View>
                                        {transaction.InstanceType !== InstanceTypes.FallbackTransaction &&
                                            transaction.ExtraFields.length > 0 && (
                                            <View style={[styles.detailsContainer, styles.extraFieldsContainer]}>
                                                <ExtraFields transaction={transaction} />
                                            </View>
                                        )}

                                        {signerError && (
                                            <View
                                                testID="multi-sign-refusal"
                                                accessible
                                                accessibilityRole="alert"
                                                accessibilityLabel={Localize.t(`global.${signerError}`)}
                                            >
                                                {/* screen readers hear at once why this request can not be signed */}
                                                <ScreenReaderAnnouncement
                                                    message={Localize.t(`global.${signerError}`)}
                                                />
                                                <InfoMessage type="error" label={Localize.t(`global.${signerError}`)} />
                                            </View>
                                        )}

                                        {/* accept button */}
                                        {(canSendFee || isScamCounterpart) && (
                                            <View style={styles.acceptButtonContainer}>
                                                {isScamCounterpart && (
                                                    <>
                                                        <View testID="scam-danger-warning">
                                                            {/* screen readers hear the warning at once */}
                                                            <ScreenReaderAnnouncement
                                                                message={Localize.t('payload.scamSignDanger')}
                                                            />
                                                            <InfoMessage type="error">
                                                                <Text style={[
                                                                    AppStyles.subtext,
                                                                    AppStyles.bold,
                                                                    AppStyles.colorRed,
                                                                ]}>
                                                                    {Localize.t('payload.scamSignDanger')}
                                                                </Text>
                                                                <Text style={[
                                                                    AppStyles.marginTopSml,
                                                                    AppStyles.subtext,
                                                                    AppStyles.colorRed,
                                                                ]}>
                                                                    {cancelCraft
                                                                        ? Localize.t('payload.scamPreferCancel')
                                                                        : Localize.t('payload.scamDoNotAccept')}
                                                                </Text>
                                                            </InfoMessage>
                                                        </View>
                                                        <Spacer size={15} />
                                                    </>
                                                )}
                                                {!isScamCounterpart && accountControlWarning && (
                                                    <>
                                                        <View testID="danger-type-warning">
                                                            <InfoMessage type="error">
                                                                <Text style={[
                                                                    AppStyles.subtext,
                                                                    AppStyles.bold,
                                                                    AppStyles.colorRed,
                                                                ]}>
                                                                    {Localize.t('payload.dangerTypeTitle')}
                                                                </Text>
                                                                <Text style={[
                                                                    AppStyles.marginTopSml,
                                                                    AppStyles.subtext,
                                                                    AppStyles.colorRed,
                                                                ]}>
                                                                    {Localize.t('payload.dangerTypeBody')}
                                                                </Text>
                                                            </InfoMessage>
                                                        </View>
                                                        <Spacer size={15} />
                                                    </>
                                                )}
                                                {canSendFee && isScamCounterpart && cancelCraft && (
                                                    <>
                                                        <Button
                                                            testID="scam-cancel-object-button"
                                                            label={Localize.t(`events.${cancelCraft.labelKey}`)}
                                                            onPress={this.onScamCancelPress}
                                                        />
                                                        <Spacer size={15} />
                                                    </>
                                                )}
                                                {/* a Remit also pays for what it makes at the destination */}
                                                {transaction.Type === TransactionTypes.Remit && (
                                                    <RemitCostsCaution transaction={transaction as Remit} />
                                                )}
                                                {canSendFee && (
                                                    <SwipeButton
                                                        testID="accept-button"
                                                        color={this.getSwipeButtonColor()}
                                                        isLoading={isLoading}
                                                        isDisabled={!!signerError ||
                                                            !canSlideToAccept(!!isReady, scamCheckPending)}
                                                        onSwipeSuccess={
                                                            isScamCounterpart
                                                                ? this.onScamAcceptSwipe
                                                                : accountControlWarning
                                                                    ? this.onDangerTypeAcceptSwipe
                                                                    : onAccept
                                                        }
                                                        label={Localize.t('global.slideToAccept')}
                                                        accessibilityLabel={Localize.t('global.accept')}
                                                        onPanResponderGrant={this.toggleCannotScroll}
                                                        onPanResponderRelease={this.toggleCanScroll}
                                                        shouldResetAfterSuccess
                                                    />
                                                )}
                                            </View>
                                        )}
                                    </View>
                                </View>
                            </View>
                        </>
                    )}
                </KeyboardAwareScrollView>
            </ImageBackground>
        );
    }
}

/* Export Component ==================================================================== */
export default ReviewStep;
