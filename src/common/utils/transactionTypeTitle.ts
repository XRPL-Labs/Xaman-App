import Localize from '@locale';

/**
 * Titles for transaction types.
 *
 * A type that the app has a class for gets its title from the explainer of that class. This file gives the title
 * for the other types: the ones the networks know and the app does not (they go through the fallback
 * transaction), and a type that no list has yet.
 */

// A type name of the ledger: letters and digits only.
const TYPE_NAME = /^[A-Za-z][A-Za-z0-9]*$/;

// Words of a type name. "XChain", "NFToken" and "MPToken" are one word each; a run of capitals before a new word
// ("URI" in "URIToken", "MPT" in "ConfidentialMPTSend") stays together.
const TYPE_WORDS = /XChain|NFToken|MPToken|[A-Z]+(?=[A-Z][a-z])|[A-Z]?[a-z]+|[A-Z]+|[0-9]+/g;

/**
 * Split the name of a transaction type into words: `XChainCreateBridge` → `XChain Create Bridge`.
 * A value that is not a type name comes back as it is.
 */
const splitTransactionTypeName = (type: string): string => {
    if (typeof type !== 'string' || !TYPE_NAME.test(type)) {
        return typeof type === 'string' ? type : '';
    }

    const words = type.match(TYPE_WORDS);

    return words ? words.join(' ') : type;
};

/**
 * The title of a transaction type in the language of the app: the text of `events.txTypeTitles.<type>`, and for
 * a type without one the name of the type split into words. Never empty for a type name.
 */
const getTransactionTypeTitle = (type: string): string => {
    if (typeof type === 'string' && TYPE_NAME.test(type)) {
        const title = Localize.t(`events.txTypeTitles.${type}`, { defaultValue: '' });
        if (typeof title === 'string' && title.trim()) {
            return title;
        }
    }

    return splitTransactionTypeName(type);
};

/**
 * The title of a transaction or ledger object in the lists and the details: the label of its explainer, and
 * without a label the title of its type.
 */
const getEventTitle = (
    item: { TransactionType?: string; Type?: string } | undefined,
    explainer?: { getEventsLabel: () => string | undefined },
): string => {
    const label = explainer?.getEventsLabel();
    if (typeof label === 'string' && label.trim()) {
        return label;
    }

    return getTransactionTypeTitle(item?.TransactionType ?? item?.Type ?? '');
};

/* Export ==================================================================== */
export { splitTransactionTypeName, getTransactionTypeTitle, getEventTitle };
