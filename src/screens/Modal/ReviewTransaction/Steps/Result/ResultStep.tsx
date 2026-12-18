/* eslint-disable react/jsx-props-no-spreading */
import React, { Component } from 'react';

import { AppScreens } from '@common/constants';
import { ExplainerFactory } from '@common/libs/ledger/factory';
import { SignableMutatedTransaction } from '@common/libs/ledger/transactions/types';
import { InstanceTypes, TransactionTypes } from '@common/libs/ledger/types/enums';
import { formatHookReturnMessages } from '@common/libs/ledger/utils/hookReturnMessages';
import TransactionOutcome, {
    Application,
    Guidance,
    ResultMessage,
    TransactionID,
    TransactionSummary,
} from '@components/Modules/TransactionOutcome';
import Localize from '@locale';
import NetworkService from '@services/NetworkService';

import { StepsContext } from '../../Context';

function errorMessage(transaction: SignableMutatedTransaction) {
    switch (transaction.FinalResult?.code) {
        case 'tecPATH_PARTIAL':
            return Localize.t('errors.tecPATH_PARTIAL');
        case 'tecPATH_DRY':
            return Localize.t('errors.tecPATH_DRY');
        case 'tecHOOK_REJECTED':
            return Localize.t('errors.tecHOOK_REJECTED', {
                hookReturnString: formatHookReturnMessages(
                    transaction.HookExecution() || transaction.MetaData?.HookExecutions,
                ),
            });
        default:
            return transaction.FinalResult?.message || Localize.t('global.noInformationToShow');
    }
}

class ResultStep extends Component {
    static contextType = StepsContext;
    declare context: React.ContextType<typeof StepsContext>;

    getTransactionLabel = () => {
        const { source, transaction } = this.context;
        return ExplainerFactory.fromInstance(transaction!, source!)?.getEventsLabel();
    };

    render() {
        const { transaction, submitResult, payload, onFinish } = this.context;
        const props = { screen: AppScreens.Modal.ReviewTransaction, next: !!payload.getReturnURL(), onFinish };
        const pseudo = transaction?.InstanceType === InstanceTypes.PseudoTransaction;
        if (!submitResult || pseudo) {
            const showApp =
                pseudo ||
                (transaction?.Type === TransactionTypes.Batch &&
                    !transaction.SubmitResult &&
                    !transaction.TxnSignature);
            return (
                <TransactionOutcome
                    {...props}
                    testID="signed-result-view"
                    kind="signed"
                    subtitle={pseudo ? undefined : Localize.t('send.signedOnly')}
                >
                    {showApp ? (
                        <Application name={payload.getApplicationName()} uri={payload.getApplicationIcon()} />
                    ) : transaction?.hash ? (
                        <TransactionID hash={transaction.hash} />
                    ) : null}
                </TransactionOutcome>
            );
        }

        const network = NetworkService.getNetwork().name;
        const queued =
            submitResult.engineResult === 'terQUEUED' || transaction?.MetaData?.TransactionResult === 'terQUEUED';
        if (queued || (transaction?.FinalResult?.success && transaction.VerifyResult?.success === false)) {
            return (
                <TransactionOutcome
                    {...props}
                    testID={queued ? 'failed-result-view' : 'verification-failed-result-view'}
                    kind={queued ? 'queued' : 'uncertain'}
                    subtitle={queued ? Localize.t('send.waitingForConfirmation', { network }) : network}
                >
                    <Guidance queued={queued} />
                </TransactionOutcome>
            );
        }

        if (transaction?.FinalResult?.success) {
            const label = this.getTransactionLabel();
            return (
                <TransactionOutcome {...props} testID="success-result-view" kind="confirmed">
                    <TransactionSummary label={label} network={network} />
                </TransactionOutcome>
            );
        }

        return (
            <TransactionOutcome {...props} testID="failed-result-view" kind="failed" subtitle={network}>
                <ResultMessage
                    code={transaction?.FinalResult?.code}
                    message={transaction ? errorMessage(transaction) : Localize.t('global.noInformationToShow')}
                    copy
                />
            </TransactionOutcome>
        );
    }
}

export default ResultStep;
