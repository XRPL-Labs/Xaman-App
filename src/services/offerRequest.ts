import { LedgerEntryTypes } from '@common/libs/ledger/types/enums';

/* Types ==================================================================== */
type OfferNode = {
    LedgerEntryType?: string;
    Owner?: string;
    Destination?: string;
    Amount?: unknown;
};

/**
 * Is an entry of the "offered to the account" list a request for the account now?
 *
 * The list of the backend comes from the history of the account. The app reads each entry again from the ledger,
 * and only that present state counts:
 *
 * - NFTokenOffer: the ledger deletes the entry when the offer is accepted or cancelled. An entry that exists is
 *   an open offer.
 * - URIToken: the entry is the token itself, it stays after the offer is gone. A sell offer is open only while
 *   the token has an `Amount`. It is a request when the account can act on it: the offer is for the account (it
 *   can buy the token), or the account made the offer for another account (it can cancel the offer). After the
 *   offer is accepted the account owns the token and `Amount` and `Destination` are gone: no request.
 */
const isOpenOfferRequest = (node: OfferNode | null | undefined, account: string): boolean => {
    if (!node || !account) {
        return false;
    }

    if (node.LedgerEntryType === LedgerEntryTypes.NFTokenOffer) {
        return true;
    }

    if (node.LedgerEntryType === LedgerEntryTypes.URIToken) {
        const hasSellOffer = typeof node.Amount !== 'undefined' && node.Amount !== null;
        if (!hasSellOffer || !node.Destination || !node.Owner) {
            return false;
        }

        // offered to the account by another account
        if (node.Destination === account) {
            return node.Owner !== account;
        }

        // the account's own offer for another account
        return node.Owner === account;
    }

    return false;
};

/* Export ==================================================================== */
export { isOpenOfferRequest };
