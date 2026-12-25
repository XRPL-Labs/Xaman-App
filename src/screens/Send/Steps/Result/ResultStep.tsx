/* eslint-disable react/jsx-props-no-spreading */
import React, { useContext } from 'react';

import { AppScreens } from '@common/constants';
import { Navigator } from '@common/helpers/navigator';
import { formatHookReturnMessages } from '@common/libs/ledger/utils/hookReturnMessages';
import { AmountText } from '@components/General';
import TransactionOutcome, { Guidance, Recipient, ResultMessage } from '@components/Modules/TransactionOutcome';
import Localize from '@locale';
import { AddContactViewProps } from '@screens/Settings/AddressBook/Add';
import NetworkService from '@services/NetworkService';
import { AccountRepository, ContactRepository } from '@store/repositories';

import { StepsContext } from '../../Context';

const Destination = () => {
    const { destination } = useContext(StepsContext);
    if (!destination?.address) return null;
    const { address, name } = destination;
    const tag = String(destination.tag ?? '');
    // Match AddContactView's duplicate check. Two tags at an exchange can be
    // two different recipients, and the literal tag zero is meaningful.
    const saved = ContactRepository.query({ address, destinationTag: tag })[0];
    const canAdd = !saved && AccountRepository.findBy('address', address).isEmpty();
    const add = () => {
        Navigator.popToRoot();
        setTimeout(() => {
            Navigator.push<AddContactViewProps>(AppScreens.Settings.AddressBook.Add, { address, tag, name });
        }, 1000);
    };
    return <Recipient address={address} name={saved?.name || name} tag={tag} onAdd={canAdd ? add : undefined} />;
};

const ResultStep = () => {
    const { payment, check, remit, altTxTypeTo, amount, token } = useContext(StepsContext);
    const type = altTxTypeTo?.split(':')[0].toLowerCase();
    const tx = type === 'remit' ? remit : type === 'check' ? check : payment;
    const network = NetworkService.getNetwork().name;
    const props = {
        testID: 'send-result-view',
        screen: AppScreens.Transaction.Payment,
        onFinish: () => Navigator.popToRoot(),
    };

    // Manual Send prefers the final ledger result over the provisional submit code.
    const queued = tx.MetaData?.TransactionResult === 'terQUEUED' || tx.FinalResult?.code === 'terQUEUED';
    if (queued || (tx.FinalResult?.success && tx.VerifyResult?.success === false)) {
        return (
            <TransactionOutcome
                {...props}
                kind={queued ? 'queued' : 'uncertain'}
                subtitle={queued ? Localize.t('send.waitingForConfirmation', { network }) : network}
            >
                <Guidance queued={queued} />
            </TransactionOutcome>
        );
    }

    if (tx.FinalResult?.success) {
        const currency = typeof token === 'string' ? NetworkService.getNativeAsset() : token.currency.currencyCode;
        return (
            <TransactionOutcome
                {...props}
                kind="confirmed"
                titleKey={type === 'check' || type === 'remit' ? undefined : 'events.paymentSent'}
                subtitle={
                    <>
                        <AmountText immutable value={amount} currency={currency} /> · {network}
                    </>
                }
            >
                <Destination />
            </TransactionOutcome>
        );
    }

    const message =
        formatHookReturnMessages(tx.MetaData?.HookExecutions) ||
        tx.FinalResult?.message ||
        tx.SubmitResult?.message ||
        Localize.t('global.noInformationToShow');
    const code =
        tx.MetaData?.TransactionResult ||
        tx.FinalResult?.code ||
        tx.SubmitResult?.engineResult ||
        Localize.t('global.error');
    return (
        <TransactionOutcome {...props} kind="failed" titleKey="send.sendingFailed" subtitle={network}>
            <ResultMessage code={code} message={message} copy />
        </TransactionOutcome>
    );
};

export default ResultStep;
