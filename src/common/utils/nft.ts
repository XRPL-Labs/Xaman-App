/**
 * NFT actions (issue 829): the kind of NFT of a network, what an account can do with an NFT and why not,
 * and the transaction of each action.
 *
 * Two kinds of NFT exist. A network with the URIToken amendment (Xahau) has URITokens, the other networks
 * (XRPL) have NFTokens. The rules differ:
 *
 * - "Send" on an NFToken network is a sell offer for 0 to one account: the recipient must accept it, and
 *   until then the NFT stays with the sender. The ledger has no direct transfer of an NFToken.
 * - "Send" on a URIToken network is a Remit: the URIToken moves at once and the recipient does not accept.
 * - "Sell" is a sell offer on both: an amount above 0, to anyone or to one account.
 *
 * Each action has ONE small function per kind that makes the transaction, so a change of one rule is small.
 */
import BigNumber from 'bignumber.js';

import { AmountParser } from '@common/libs/ledger/parser/common';
import { TransactionTypes } from '@common/libs/ledger/types/enums';

import { DecodeNFTokenID } from '@common/utils/codec';

/* Types ==================================================================== */
export type NFTKind = 'URIToken' | 'NFToken';

export enum NFTAction {
    Send = 'Send',
    Sell = 'Sell',
}

/** A price as the user gave it: the native asset in whole units (no issuer), or an issued token. */
export type NFTPrice = {
    value: string;
    currency?: string;
    issuer?: string;
};

/** An open sell offer of the account for one NFT, as the ledger has it. */
export type NFTOpenOffer = {
    /** drops for the native asset, else an issued amount */
    amount: string | { currency: string; issuer: string; value: string };
    destination?: string;
    /** the NFTokenOffer (NFToken only: a URIToken holds its offer itself) */
    index?: string;
};

/** Why the account can not send or sell an NFT. */
export enum NFTActionBlock {
    /** Xaman has no key for this account */
    ReadOnly = 'ReadOnly',
    NotActivated = 'NotActivated',
    /** NFToken without lsfTransferable, and the account is not its issuer (or the minter of the issuer) */
    NotTransferable = 'NotTransferable',
    Offline = 'Offline',
}

/* Flags ==================================================================== */
// NFToken flags (the first 16 bits of the NFTokenID)
const lsfOnlyXRP = 0x0002;
const lsfTransferable = 0x0008;
// NFTokenCreateOffer
const tfSellNFToken = 0x00000001;

/* Kind ==================================================================== */
/**
 * The kind of NFT of a network: the same decision as the NFT list makes (LedgerService.getAccountNFTs),
 * from the amendments of the network, not from its name.
 */
const nftKindOfNetwork = (network: { isFeatureEnabled: (amendment: 'URIToken') => boolean }): NFTKind =>
    network.isFeatureEnabled('URIToken') ? 'URIToken' : 'NFToken';

/* Facts of an NFToken ==================================================================== */
/** The issuer and the flags that an NFTokenID carries; undefined for a text that is no NFTokenID. */
const nftokenFacts = (id: string): { issuer: string; transferable: boolean; onlyNative: boolean } | undefined => {
    try {
        if (!/^[0-9A-Fa-f]{64}$/.test(id)) {
            return undefined;
        }
        const { Flags, Issuer } = DecodeNFTokenID(id);
        return {
            issuer: Issuer,
            // eslint-disable-next-line no-bitwise
            transferable: (Flags & lsfTransferable) !== 0,
            // eslint-disable-next-line no-bitwise
            onlyNative: (Flags & lsfOnlyXRP) !== 0,
        };
    } catch {
        return undefined;
    }
};

/**
 * An NFToken without lsfTransferable can only be moved by its issuer (or by the minter that the issuer
 * named). Another holder can not make a sell offer for it, also not to the issuer: the ledger answers
 * tefNFTOKEN_IS_NOT_TRANSFERABLE (seen on XRPL Testnet). A URIToken has no such flag.
 */
const nftHolderCanTransfer = (kind: NFTKind, id: string, account: string, issuerMinter?: string): boolean => {
    if (kind !== 'NFToken') {
        return true;
    }
    const facts = nftokenFacts(id);
    // not readable: the ledger decides (no refusal on a guess)
    if (!facts || facts.transferable) {
        return true;
    }
    return facts.issuer === account || (!!issuerMinter && issuerMinter === account);
};

/** The issuer of an NFToken allows a sale for the native asset only (lsfOnlyXRP). */
const nftSellsForNativeOnly = (kind: NFTKind, id: string): boolean =>
    kind === 'NFToken' && !!nftokenFacts(id)?.onlyNative;

/* Can the account act ==================================================================== */
/**
 * Why the account can not send or sell the NFT, or undefined when it can. One reason, the one the user
 * must solve first. The dialog shows the reason; it does not hide the buttons.
 */
const nftActionBlock = (facts: {
    kind: NFTKind;
    id: string;
    account: string;
    /** Xaman can sign for the account (the rule of the Send button on Home) */
    signable: boolean;
    activated: boolean;
    connected: boolean;
    /** the NFTokenMinter of the issuer, when it is known */
    issuerMinter?: string;
}): NFTActionBlock | undefined => {
    if (!facts.signable) {
        return NFTActionBlock.ReadOnly;
    }
    if (!facts.activated) {
        return NFTActionBlock.NotActivated;
    }
    if (!nftHolderCanTransfer(facts.kind, facts.id, facts.account, facts.issuerMinter)) {
        return NFTActionBlock.NotTransferable;
    }
    if (!facts.connected) {
        return NFTActionBlock.Offline;
    }
    return undefined;
};

/* Amounts ==================================================================== */
/** A price above zero. A sale needs one: "for free" is Send. */
const isNFTPriceValid = (price?: NFTPrice): price is NFTPrice => {
    if (!price || typeof price.value !== 'string' || price.value === '') {
        return false;
    }
    const value = new BigNumber(price.value);
    if (!value.isFinite() || !value.isGreaterThan(0)) {
        return false;
    }
    // an issued token needs its currency and issuer
    if (price.issuer || price.currency) {
        return !!price.issuer && !!price.currency;
    }
    // the native asset: whole drops (six decimals), at least one. A value with more decimals is not
    // rounded to another price than the user typed: it is no price.
    return value.isGreaterThanOrEqualTo('0.000001') && (value.decimalPlaces() ?? 0) <= 6;
};

/** The Amount field: drops for the native asset, else the issued amount. */
const nftAmountField = (price: NFTPrice): string | { currency: string; issuer: string; value: string } => {
    if (price.issuer && price.currency) {
        return { currency: price.currency, issuer: price.issuer, value: new BigNumber(price.value).toFixed() };
    }
    return new AmountParser(price.value, false).nativeToDrops().toString();
};

/* Transactions ==================================================================== */
type TxJson = Record<string, any>;

/**
 * Send an NFToken (XRPL): a sell offer for 0 that only the recipient can accept. The NFT moves when the
 * recipient accepts (NFTokenAcceptOffer); until then the sender can cancel the offer.
 */
const nftokenSendTransaction = (input: { account: string; id: string; destination: string }): TxJson => ({
    TransactionType: TransactionTypes.NFTokenCreateOffer,
    Account: input.account,
    NFTokenID: input.id,
    Amount: '0',
    Destination: input.destination,
    Flags: tfSellNFToken,
});

/** Sell an NFToken (XRPL): a sell offer for a price, to anyone or to one account. */
const nftokenSellTransaction = (input: {
    account: string;
    id: string;
    price: NFTPrice;
    destination?: string;
}): TxJson => ({
    TransactionType: TransactionTypes.NFTokenCreateOffer,
    Account: input.account,
    NFTokenID: input.id,
    Amount: nftAmountField(input.price),
    ...(input.destination ? { Destination: input.destination } : {}),
    Flags: tfSellNFToken,
});

/**
 * Send a URIToken (Xahau): a Remit. The URIToken moves at once, the recipient does not accept, and the
 * sender pays the reserve of the object at the recipient (and the account reserve when the Remit
 * creates the account). Seen on Xahau Testnet: an open sell offer of the URIToken ends with the Remit.
 */
const uriTokenSendTransaction = (input: {
    account: string;
    id: string;
    destination: string;
    destinationTag?: number;
}): TxJson => ({
    TransactionType: TransactionTypes.Remit,
    Account: input.account,
    Destination: input.destination,
    ...(typeof input.destinationTag === 'number' ? { DestinationTag: input.destinationTag } : {}),
    URITokenIDs: [input.id],
});

/**
 * Sell a URIToken (Xahau): a sell offer for a price, to anyone or to one account. A URIToken holds one
 * offer: a new one replaces the open one.
 */
const uriTokenSellTransaction = (input: {
    account: string;
    id: string;
    price: NFTPrice;
    destination?: string;
}): TxJson => ({
    TransactionType: TransactionTypes.URITokenCreateSellOffer,
    Account: input.account,
    URITokenID: input.id,
    Amount: nftAmountField(input.price),
    ...(input.destination ? { Destination: input.destination } : {}),
});

/** End the open sell offers of the account for an NFToken. */
const nftokenCancelOffersTransaction = (input: { account: string; offers: string[] }): TxJson => ({
    TransactionType: TransactionTypes.NFTokenCancelOffer,
    Account: input.account,
    NFTokenOffers: input.offers,
});

/** End the open sell offer of a URIToken. */
const uriTokenCancelOfferTransaction = (input: { account: string; id: string }): TxJson => ({
    TransactionType: TransactionTypes.URITokenCancelSellOffer,
    Account: input.account,
    URITokenID: input.id,
});

/** The transaction of an action for the kind of NFT of the network. */
const nftActionTransaction = (input: {
    kind: NFTKind;
    action: NFTAction;
    account: string;
    id: string;
    destination?: string;
    destinationTag?: number;
    price?: NFTPrice;
}): TxJson => {
    const { kind, action, account, id, destination, destinationTag, price } = input;

    if (action === NFTAction.Send) {
        if (!destination) {
            throw new Error('Send needs a recipient');
        }
        if (destination === account) {
            throw new Error('The recipient is the account itself');
        }
        return kind === 'URIToken'
            ? uriTokenSendTransaction({ account, id, destination, destinationTag })
            : nftokenSendTransaction({ account, id, destination });
    }

    // a sale for nothing to anyone gives the NFT to the first account that takes it, and a URIToken network
    // refuses it (temMALFORMED): a sale always has a price
    if (!isNFTPriceValid(price)) {
        throw new Error('Sell needs a price above zero');
    }
    if (destination && destination === account) {
        throw new Error('The recipient is the account itself');
    }
    if (price.issuer && nftSellsForNativeOnly(kind, id)) {
        throw new Error('This NFT can only be sold for the native asset');
    }
    return kind === 'URIToken'
        ? uriTokenSellTransaction({ account, id, price, destination })
        : nftokenSellTransaction({ account, id, price, destination });
};

/** The transaction that ends the open sell offers of the account for the NFT. */
const nftCancelOffersTransaction = (input: {
    kind: NFTKind;
    account: string;
    id: string;
    offers: NFTOpenOffer[];
}): TxJson | undefined => {
    if (input.offers.length === 0) {
        return undefined;
    }
    if (input.kind === 'URIToken') {
        return uriTokenCancelOfferTransaction({ account: input.account, id: input.id });
    }
    const offers = input.offers.map((offer) => offer.index).filter((index): index is string => !!index);
    return offers.length > 0 ? nftokenCancelOffersTransaction({ account: input.account, offers }) : undefined;
};

/* Steps of an action ==================================================================== */
export enum NFTActionStep {
    Price = 'Price',
    Recipient = 'Recipient',
}

/**
 * The input screens of an action, in order. After the last one comes the review of the transaction.
 * Send asks only for the recipient. Sell asks for the price, and for the recipient only when the offer is
 * for one account.
 */
const nftActionSteps = (action: NFTAction, toAnyone: boolean): NFTActionStep[] => {
    if (action === NFTAction.Send) {
        return [NFTActionStep.Recipient];
    }
    return toAnyone ? [NFTActionStep.Price] : [NFTActionStep.Price, NFTActionStep.Recipient];
};

/**
 * "Send" moves the NFT at once (a URIToken, by Remit) or makes an offer that the recipient must accept
 * (an NFToken). "Sell" is an offer on both.
 */
const nftActionIsDirectTransfer = (kind: NFTKind, action: NFTAction): boolean =>
    kind === 'URIToken' && action === NFTAction.Send;

/* The recipient ==================================================================== */
/** What is wrong with a recipient, or needs a word of the user first. */
export enum NFTRecipientIssue {
    /** no one can sign for the account */
    BlackHole = 'BlackHole',
    /** an offer on a network that refuses an offer to an account that is not there (NFToken: tecNO_DST) */
    NotActivated = 'NotActivated',
    /** an offer on a network that takes it (URIToken): the account can only accept after it is activated */
    NotActivatedOffer = 'NotActivatedOffer',
    /** a direct transfer makes the account: the sender pays the reserves */
    CreatesAccount = 'CreatesAccount',
    /** the account refuses NFT offers of others (NFToken: tecNO_PERMISSION) */
    BlocksOffers = 'BlocksOffers',
    /** the account refuses a direct transfer (Remit: tecNO_PERMISSION) */
    BlocksTransfers = 'BlocksTransfers',
    /** the account takes deposits only from accounts it named (Remit: tecNO_PERMISSION) */
    NotAuthorized = 'NotAuthorized',
    /** a direct transfer to this account needs a destination tag (Remit: tecDST_TAG_NEEDED) */
    NeedsTag = 'NeedsTag',
}

/**
 * The first thing about a recipient that stops the action or that the user must confirm; undefined when
 * the recipient is fine. `confirmable`: the user can go on after a warning (`confirmed` then holds the
 * issue). The rules are those of the ledgers, seen on XRPL Testnet and Xahau Testnet:
 *
 * - An offer has no destination tag and no check of deposit authorization: an account with those
 *   settings can accept an offer as any other.
 * - A Remit is a deposit: the tag and the deposit authorization of the recipient count.
 */
const nftRecipientIssue = (facts: {
    kind: NFTKind;
    action: NFTAction;
    exist: boolean;
    blackHole: boolean;
    blocksOffers?: boolean;
    blocksTransfers?: boolean;
    requireTag?: boolean;
    hasTag?: boolean;
    /** the answer of the ledger for sender and recipient; undefined: not asked or not known */
    depositAuthorized?: boolean;
    devMode?: boolean;
    confirmed?: NFTRecipientIssue[];
}): { issue: NFTRecipientIssue; confirmable: boolean } | undefined => {
    const confirmed = facts.confirmed ?? [];
    const open = (issue: NFTRecipientIssue) => confirmed.indexOf(issue) === -1;

    // the rule of a payment: only developer mode can go on
    if (facts.blackHole && open(NFTRecipientIssue.BlackHole)) {
        return { issue: NFTRecipientIssue.BlackHole, confirmable: !!facts.devMode };
    }

    if (!nftActionIsDirectTransfer(facts.kind, facts.action)) {
        if (!facts.exist) {
            if (facts.kind === 'NFToken') {
                return { issue: NFTRecipientIssue.NotActivated, confirmable: false };
            }
            return open(NFTRecipientIssue.NotActivatedOffer)
                ? { issue: NFTRecipientIssue.NotActivatedOffer, confirmable: true }
                : undefined;
        }
        if (facts.kind === 'NFToken' && facts.blocksOffers) {
            return { issue: NFTRecipientIssue.BlocksOffers, confirmable: false };
        }
        return undefined;
    }

    if (!facts.exist) {
        // the transfer makes the account: its settings do not exist yet
        return open(NFTRecipientIssue.CreatesAccount)
            ? { issue: NFTRecipientIssue.CreatesAccount, confirmable: true }
            : undefined;
    }
    if (facts.blocksTransfers) {
        return { issue: NFTRecipientIssue.BlocksTransfers, confirmable: false };
    }
    if (facts.depositAuthorized === false) {
        return { issue: NFTRecipientIssue.NotAuthorized, confirmable: false };
    }
    if (facts.requireTag && !facts.hasTag) {
        return { issue: NFTRecipientIssue.NeedsTag, confirmable: false };
    }
    return undefined;
};

/* Open offers ==================================================================== */
/** The open sell offer that a URIToken object of the account holds (the `Amount` field), if any. */
const uriTokenOpenOffers = (node: any, account: string): NFTOpenOffer[] => {
    if (!node || typeof node !== 'object' || node.Owner !== account) {
        return [];
    }
    if (typeof node.Amount === 'undefined' || node.Amount === null) {
        return [];
    }
    return [{ amount: node.Amount, destination: node.Destination || undefined }];
};

/** The seconds between the Unix epoch and the epoch of the ledger (2000-01-01). */
const LEDGER_EPOCH_OFFSET = 946684800;

/**
 * The sell offers of the account in the answer of `nft_sell_offers`.
 *
 * An offer past its expiration is still an object of the ledger, but no one can accept it: it is not an
 * open offer. `now` is in milliseconds (the clock of the phone, as for a Check or an Escrow).
 */
const nftokenOpenOffers = (offers: any, account: string, now: number = Date.now()): NFTOpenOffer[] => {
    if (!Array.isArray(offers)) {
        return [];
    }
    const ledgerNow = Math.floor(now / 1000) - LEDGER_EPOCH_OFFSET;
    return offers
        .filter((offer) => offer && offer.owner === account && typeof offer.nft_offer_index === 'string')
        .filter((offer) => !(typeof offer.expiration === 'number' && offer.expiration <= ledgerNow))
        .map((offer) => ({
            amount: offer.amount ?? '0',
            destination: offer.destination || undefined,
            index: offer.nft_offer_index,
        }));
};

/** An offer amount for a text: the value in whole units and the currency code as the ledger has it. */
const nftOfferAmount = (
    amount: NFTOpenOffer['amount'],
    nativeAsset: string,
): { value: string; currency: string; issuer?: string } => {
    if (typeof amount === 'string') {
        return { value: new AmountParser(amount).dropsToNative().toFixed(), currency: nativeAsset };
    }
    return { value: String(amount.value), currency: amount.currency, issuer: amount.issuer };
};

/* Texts ==================================================================== */
/**
 * The count of the "Owned" block. The ledger gives the NFTs of an account in pages; the block asks for one
 * page only. With more pages the exact count is not known: "400+", never a number that looks exact.
 */
const nftCountLabel = (count: number, more: boolean): string => (more ? `${count}+` : `${count}`);

/**
 * The title of the "Owned" block: nothing without an NFT; "1 NFT" for one; else the count, with a plus
 * when the account has more than were counted. `count` undefined: the account has NFTs, but the ledger
 * gave none of them in the pages that were read (the title then has no number).
 */
const ownedNFTsTitle = (count: number, more: boolean): { single: boolean; count?: string } | undefined => {
    if (!Number.isFinite(count) || count < 0) {
        return undefined;
    }
    if (count < 1) {
        return more ? { single: false } : undefined;
    }
    return { single: count === 1 && !more, count: nftCountLabel(count, more) };
};

/**
 * The count of the NFTs of an account from the pages of a list that also has other objects (URIToken:
 * `account_objects` with a type). A node can count the objects that it looked at against the limit, not
 * the ones that match: a page then has fewer NFTs than the account holds, or none, and a marker.
 *
 * `nextPage(marker)` reads one page (undefined: no answer). The pages are read until one of: no more
 * pages, `enough` NFTs (the count is then shown as "N+"), `maxPages` requests.
 * @returns undefined when the first page gave no answer
 */
const countNFTPages = async (
    nextPage: (marker?: unknown) => Promise<{ count: number; marker?: unknown } | undefined>,
    enough: number,
    maxPages: number,
): Promise<{ count: number; more: boolean } | undefined> => {
    let count = 0;
    let marker: unknown;

    for (let page = 0; page < maxPages; page++) {
        // eslint-disable-next-line no-await-in-loop
        const answer = await nextPage(marker);
        if (!answer) {
            // a later page gave no answer: what was counted is a lower limit
            return page === 0 ? undefined : { count, more: true };
        }
        count += answer.count;
        marker = answer.marker;
        if (!marker) {
            return { count, more: false };
        }
        if (count >= enough) {
            break;
        }
    }
    return { count, more: true };
};

/** The first and the last characters of an id, for a tile: "00080000…0628CF". */
const shortNFTId = (id: string, edge = 6): string => {
    const text = String(id || '');
    if (text.length <= edge * 2 + 1) {
        return text;
    }
    return `${text.slice(0, edge)}…${text.slice(-edge)}`;
};

/**
 * True for an NFT that has no picture of its own. The details service gives a URIToken without a picture
 * the address of its blank picture (a light one, through the picture CDN). The app has that picture
 * itself, for the light and for the dark theme.
 */
const hasOwnNFTImage = (image?: string): boolean => {
    return !!image && !/\/xumm-nft-blank\.png(\?.*)?$/i.test(image);
};

/* Export ==================================================================== */
export {
    nftKindOfNetwork,
    nftokenFacts,
    nftHolderCanTransfer,
    nftSellsForNativeOnly,
    nftActionBlock,
    isNFTPriceValid,
    nftAmountField,
    nftokenSendTransaction,
    nftokenSellTransaction,
    uriTokenSendTransaction,
    uriTokenSellTransaction,
    nftokenCancelOffersTransaction,
    uriTokenCancelOfferTransaction,
    nftActionTransaction,
    nftCancelOffersTransaction,
    nftActionSteps,
    nftActionIsDirectTransfer,
    nftRecipientIssue,
    uriTokenOpenOffers,
    nftokenOpenOffers,
    nftOfferAmount,
    nftCountLabel,
    ownedNFTsTitle,
    countNFTPages,
    shortNFTId,
    hasOwnNFTImage,
};
