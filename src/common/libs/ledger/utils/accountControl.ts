import { TransactionTypes } from '@common/libs/ledger/types/enums';

/**
 * The transaction types that change who can sign for the account: another key, a list of signers, or
 * permissions for another account. (A DelegateSet with a critical permission also has its own check and
 * question: see delegationDetails.)
 */
const ACCOUNT_CONTROL_TYPES: string[] = [
    TransactionTypes.SetRegularKey,
    TransactionTypes.SignerListSet,
    TransactionTypes.DelegateSet,
];

// a Batch does not hold a Batch; the limit only stops input that is made to loop
const MAX_DEPTH = 3;

const changesAccountControl = (transaction: any, depth: number): boolean => {
    if (depth > MAX_DEPTH) {
        return false;
    }

    // a transaction class has Type, raw JSON has TransactionType
    let types: unknown[];
    let inner: unknown;
    try {
        types = [transaction.Type, transaction.TransactionType];
        inner = types.includes(TransactionTypes.Batch) ? transaction.RawTransactions : undefined;
    } catch {
        // no object, or a field that can not be read
        return false;
    }

    if (types.some((type) => ACCOUNT_CONTROL_TYPES.includes(type as string))) {
        return true;
    }

    if (!Array.isArray(inner)) {
        return false;
    }

    // a transaction class gives the inner transactions as they are, raw JSON has them in { RawTransaction }
    return inner.some((entry: any) => changesAccountControl(entry?.RawTransaction || entry, depth + 1));
};

/**
 * Does this sign request change who controls the account: a SetRegularKey, a SignerListSet or a DelegateSet,
 * also as an inner transaction of a Batch? Takes a transaction class instance or raw transaction JSON.
 */
export const isAccountControlRequest = (transaction: unknown): boolean => changesAccountControl(transaction, 0);
