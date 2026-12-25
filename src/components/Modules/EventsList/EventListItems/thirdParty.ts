import { ExplainerFactory } from '@common/libs/ledger/factory';
import { OperationActions } from '@common/libs/ledger/parser/types';

import { getEventTitle } from '@common/utils/transactionTypeTitle';

/**
 * Does a transaction row belong to the account it is shown for?
 *
 * A transaction that did not change the account's balance and is not the account's own (sender, credential issuer,
 * clawback holder) is a third party transaction: the row shows the transaction type without an amount.
 * `showDespiteThirdParty` shows the full row anyway.
 */
export const hasOwnEffect = (item: any, address: string, showDespiteThirdParty?: boolean): boolean => {
    const mutations = item.BalanceChange(address);

    if (mutations?.[OperationActions.INC]?.[0] || mutations?.[OperationActions.DEC]?.[0]) {
        return true;
    }

    return !(
        (
            !showDespiteThirdParty &&
            item?.Account !== address &&
            item?.Issuer !== address && // credential
            item?.Holder !== address
        ) // clawback
    );
};

/**
 * The first line of a third party row: what the transaction is, in the language of the app.
 *
 * The label of the explainer when there is one (the row makes its explainer after the name lookup, so before that
 * one is made here), else the title of the type. Never the raw type name, never empty for a known type name.
 */
export const thirdPartyTitle = (item: any, account: any, explainer?: { getEventsLabel: () => string }): string => {
    try {
        return getEventTitle(item, explainer ?? ExplainerFactory.fromTransaction(item, account));
    } catch {
        return getEventTitle(item);
    }
};

/**
 * Does the right column of a transaction row have something to show? One rule for the row: the right column is
 * there with its width when this is true, and the title column takes that width when it is false.
 *
 *  - a service fee row: the fee;
 *  - a rejected transaction (tecHOOK_REJECTED): the warning icon, not for a Batch;
 *  - a Batch: the count of its transactions;
 *  - a transaction with an effect for the account: the amount, or the failed / not found / foreign texts;
 *  - a third party transaction (none of these): nothing.
 */
export const hasRightColumnContent = (row: {
    isFeeTransaction?: boolean;
    isRejected?: boolean;
    hasOwnEffect: boolean;
    batchTxCount: number;
}): boolean => {
    if (row.isFeeTransaction) {
        return true;
    }
    if (row.isRejected) {
        return row.batchTxCount === 0;
    }
    return row.batchTxCount > 0 || row.hasOwnEffect;
};
