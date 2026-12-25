/**
 * Submit Modal
 * Modal to submit the transaction to the ledger
 * and show status of submitting the transaction to the ledger
 */

import React, { Component } from 'react';
import {
    View,
    Text,
    SafeAreaView,
    Image,
    InteractionManager,
    BackHandler,
    NativeEventSubscription,
} from 'react-native';

import { AppScreens } from '@common/constants';

import { Navigator } from '@common/helpers/navigator';

import { LedgerService, StyleService, NetworkService } from '@services';
import { SubmitResultType, VerifyResultType } from '@common/libs/ledger/types';

// components
import { Icon, Spacer, LoadingIndicator } from '@components/General';
import TransactionOutcome, { ResultMessage, TransactionID } from '@components/Modules/TransactionOutcome';

import Localize from '@locale';

// style
import { AppStyles } from '@theme';
import styles from './styles';

/* types ==================================================================== */
export interface Props {
    txblob: string;
}

export interface State {
    step: 'submitting' | 'verifying' | 'result';
    submitResult?: SubmitResultType;
    verifyResult?: VerifyResultType;
}

/* Component ==================================================================== */
class SubmitModal extends Component<Props, State> {
    static screenName = AppScreens.Modal.Submit;

    private backHandler: NativeEventSubscription | undefined;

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
            step: 'submitting',
            submitResult: undefined,
            verifyResult: undefined,
        };
    }

    componentDidMount() {
        this.backHandler = BackHandler.addEventListener('hardwareBackPress', () => true);

        InteractionManager.runAfterInteractions(() => {
            this.submit();
        });
    }

    componentWillUnmount() {
        if (this.backHandler) {
            this.backHandler.remove();
        }
    }

    submit = async () => {
        const { txblob } = this.props;

        const submitResult = await LedgerService.submitTransaction(txblob);

        // submitted verify
        if (submitResult.success) {
            this.setState({ step: 'verifying', submitResult });

            const verifyResult = await LedgerService.verifyTransaction(submitResult.hash!);

            this.setState({
                step: 'result',
                verifyResult,
            });
        } else {
            this.setState({
                step: 'result',
                submitResult,
                verifyResult: { success: false },
            });
        }
    };

    handleClose = () => {
        Navigator.dismissModal();
    };

    renderSubmitting = () => {
        const { step } = this.state;
        return (
            <SafeAreaView style={[AppStyles.container, AppStyles.paddingSml]}>
                <View style={[AppStyles.flex5, AppStyles.centerContent]}>
                    <Image style={styles.backgroundImageStyle} source={StyleService.getImage('IconSend')} />
                </View>

                <View style={AppStyles.flex4}>
                    <View style={[AppStyles.flex1, AppStyles.centerContent]}>
                        {step === 'submitting' ? (
                            <Text style={[AppStyles.h4, AppStyles.textCenterAligned]}>
                                {step === 'submitting' ? Localize.t('send.sending') : Localize.t('send.verifying')}
                            </Text>
                        ) : (
                            <Text style={[AppStyles.h5, AppStyles.textCenterAligned, AppStyles.colorGreen]}>
                                {Localize.t('send.sent')}{' '}
                                <Icon name="IconCheck" size={20} style={AppStyles.imgColorGreen} />
                            </Text>
                        )}

                        <Spacer size={10} />
                        {step === 'verifying' && (
                            <Text style={[AppStyles.h4, AppStyles.textCenterAligned]}>
                                {Localize.t('send.verifying')}
                            </Text>
                        )}
                    </View>
                    <View style={AppStyles.flex2}>
                        <LoadingIndicator size="large" />
                        <Spacer size={20} />
                        <Text style={[AppStyles.subtext, AppStyles.textCenterAligned]}>
                            {Localize.t('send.submittingToLedger', { network: NetworkService.getNetwork().name })}
                        </Text>
                        <Text style={[AppStyles.subtext, AppStyles.textCenterAligned]}>
                            {Localize.t('global.thisMayTakeFewSeconds')}
                        </Text>
                    </View>
                </View>
            </SafeAreaView>
        );
    };

    renderResult = () => {
        const { verifyResult, submitResult } = this.state;

        // A pre-signed submission has its own precedence: verification wins over a queued submit.
        const kind = verifyResult?.success
            ? 'confirmed'
            : submitResult?.engineResult === 'terQUEUED'
              ? 'queued'
              : 'failed';
        const hash = verifyResult?.transaction?.hash;

        return (
            <TransactionOutcome
                screen={AppScreens.Modal.Submit}
                testID="result-view"
                kind={kind}
                subtitle={NetworkService.getNetwork().name}
                onFinish={this.handleClose}
            >
                <ResultMessage code={submitResult?.engineResult} message={submitResult?.message} />
                {!!hash && <TransactionID hash={hash} />}
            </TransactionOutcome>
        );
    };

    render() {
        const { step } = this.state;

        // THIS IS TX/DEEPLINK PRE-SIGNED TX SUBMISSION

        if (step === 'submitting' || step === 'verifying') {
            return this.renderSubmitting();
        }

        return this.renderResult();
    }
}

/* Export Component ==================================================================== */
export default SubmitModal;
