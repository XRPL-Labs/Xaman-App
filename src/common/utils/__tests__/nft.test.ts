/**
 * NFT actions (issue 829): the kind of NFT of a network, what an account can do with an NFT, and the
 * transaction of each action on each kind of network.
 *
 * The ids and the rules are those of the ledgers: the NFTokens below were minted on XRPL Testnet, and each
 * rule that is named "the ledger" was seen there or on Xahau Testnet.
 */
import {
    NFTAction,
    NFTActionBlock,
    NFTActionStep,
    NFTRecipientIssue,
    isNFTPriceValid,
    nftActionBlock,
    nftActionIsDirectTransfer,
    nftActionSteps,
    nftActionTransaction,
    nftAmountField,
    nftCancelOffersTransaction,
    nftCountLabel,
    countNFTPages,
    nftHolderCanTransfer,
    nftKindOfNetwork,
    nftOfferAmount,
    nftRecipientIssue,
    nftSellsForNativeOnly,
    nftokenFacts,
    nftokenOpenOffers,
    ownedNFTsTitle,
    shortNFTId,
    uriTokenOpenOffers,
    hasOwnNFTImage,
} from '../nft';

const ACCOUNT = 'ra95XPFduGuMfru7YjcpnHLdtvrbqfLbTn';
const RECIPIENT = 'rNYwAV2gxJ8ReVqLaLPHDJRZzdwpbahLqM';
const ISSUER = 'rnacgScqhJ1khxyahT1KdDeAU7ZKVoD11G';

// NFTokens of the issuer above (flags in the first 4 characters)
const NOT_TRANSFERABLE = '000000002CF05DFC6363FAF90911CA4452F11D48F33391CEAE19756E000628D3';
const TRANSFERABLE = '000800002CF05DFC6363FAF90911CA4452F11D48F33391CEC4FF466F000628D4';
const TRANSFERABLE_ONLY_XRP = '000A00002CF05DFC6363FAF90911CA4452F11D48F33391CEDBE51770000628D5';
// minted by ACCOUNT itself
const OWN_MINT = '00080000387E9E7EE8C5F20ABE5DC15183229610484FB0095282316A000628CF';
const URITOKEN = '39C3338F44DC3540171C48ADC38348F2324D1523F33E8948D682F3ECD51A54DF';

const tfSellNFToken = 1;

describe('the kind of NFT of a network', () => {
    it('comes from the URIToken amendment of the network, not from a name', () => {
        const asked: string[] = [];
        const network = (enabled: boolean) => ({
            isFeatureEnabled: (amendment: string) => {
                asked.push(amendment);
                return enabled;
            },
        });
        expect(nftKindOfNetwork(network(true))).toBe('URIToken');
        expect(nftKindOfNetwork(network(false))).toBe('NFToken');
        expect(asked).toEqual(['URIToken', 'URIToken']);
    });
});

describe('what an NFTokenID says', () => {
    it('gives the issuer and the flags', () => {
        expect(nftokenFacts(NOT_TRANSFERABLE)).toEqual({ issuer: ISSUER, transferable: false, onlyNative: false });
        expect(nftokenFacts(TRANSFERABLE)).toEqual({ issuer: ISSUER, transferable: true, onlyNative: false });
        expect(nftokenFacts(TRANSFERABLE_ONLY_XRP)).toEqual({ issuer: ISSUER, transferable: true, onlyNative: true });
        expect(nftokenFacts(OWN_MINT)).toEqual({ issuer: ACCOUNT, transferable: true, onlyNative: false });
    });

    it('gives nothing for a text that is no NFTokenID', () => {
        expect(nftokenFacts('')).toBeUndefined();
        expect(nftokenFacts('xyz')).toBeUndefined();
        expect(nftokenFacts(`${TRANSFERABLE}00`)).toBeUndefined();
    });

    it('only an NFToken can be limited to the native asset', () => {
        expect(nftSellsForNativeOnly('NFToken', TRANSFERABLE_ONLY_XRP)).toBe(true);
        expect(nftSellsForNativeOnly('NFToken', TRANSFERABLE)).toBe(false);
        // the same characters as a URIToken id mean nothing
        expect(nftSellsForNativeOnly('URIToken', TRANSFERABLE_ONLY_XRP)).toBe(false);
    });
});

describe('who can move an NFT', () => {
    it('a holder can not move an NFToken that is not transferable; the issuer and its minter can', () => {
        // the ledger: tefNFTOKEN_IS_NOT_TRANSFERABLE for a sell offer of the holder, also one to the issuer
        expect(nftHolderCanTransfer('NFToken', NOT_TRANSFERABLE, ACCOUNT)).toBe(false);
        expect(nftHolderCanTransfer('NFToken', NOT_TRANSFERABLE, ISSUER)).toBe(true);
        expect(nftHolderCanTransfer('NFToken', NOT_TRANSFERABLE, ACCOUNT, ACCOUNT)).toBe(true);
        expect(nftHolderCanTransfer('NFToken', NOT_TRANSFERABLE, ACCOUNT, RECIPIENT)).toBe(false);
    });

    it('any holder can move a transferable NFToken and a URIToken', () => {
        expect(nftHolderCanTransfer('NFToken', TRANSFERABLE, ACCOUNT)).toBe(true);
        expect(nftHolderCanTransfer('URIToken', URITOKEN, ACCOUNT)).toBe(true);
        // a URIToken has no such flag: an id that starts with zeros is not "not transferable"
        expect(nftHolderCanTransfer('URIToken', NOT_TRANSFERABLE, ACCOUNT)).toBe(true);
    });

    it('does not refuse on an id that it can not read: the ledger decides', () => {
        expect(nftHolderCanTransfer('NFToken', 'not-an-id', ACCOUNT)).toBe(true);
    });
});

describe('why an account can not send or sell', () => {
    const facts = (change = {}) => ({
        kind: 'NFToken' as const,
        id: TRANSFERABLE,
        account: ACCOUNT,
        signable: true,
        activated: true,
        connected: true,
        ...change,
    });

    it('nothing stops an account with a key, a balance and a connection', () => {
        expect(nftActionBlock(facts())).toBeUndefined();
        expect(nftActionBlock(facts({ kind: 'URIToken', id: URITOKEN }))).toBeUndefined();
    });

    it('a read only account: Xaman has no key', () => {
        expect(nftActionBlock(facts({ signable: false }))).toBe(NFTActionBlock.ReadOnly);
    });

    it('an account that is not activated', () => {
        expect(nftActionBlock(facts({ activated: false }))).toBe(NFTActionBlock.NotActivated);
    });

    it('an NFToken that is not transferable, for a holder that is not the issuer', () => {
        expect(nftActionBlock(facts({ id: NOT_TRANSFERABLE }))).toBe(NFTActionBlock.NotTransferable);
        expect(nftActionBlock(facts({ id: NOT_TRANSFERABLE, account: ISSUER }))).toBeUndefined();
        expect(nftActionBlock(facts({ id: NOT_TRANSFERABLE, issuerMinter: ACCOUNT }))).toBeUndefined();
    });

    it('no connection to the network', () => {
        expect(nftActionBlock(facts({ connected: false }))).toBe(NFTActionBlock.Offline);
    });

    it('gives the reason that the user must solve first', () => {
        expect(nftActionBlock(facts({ signable: false, activated: false, connected: false, id: NOT_TRANSFERABLE })))
            .toBe(NFTActionBlock.ReadOnly);
        expect(nftActionBlock(facts({ connected: false, id: NOT_TRANSFERABLE }))).toBe(NFTActionBlock.NotTransferable);
    });
});

describe('a price', () => {
    it('is valid above zero', () => {
        expect(isNFTPriceValid({ value: '1' })).toBe(true);
        expect(isNFTPriceValid({ value: '0.000001' })).toBe(true);
        expect(isNFTPriceValid({ value: '2.5', currency: 'USD', issuer: ISSUER })).toBe(true);
        expect(isNFTPriceValid({ value: '0.00000001', currency: 'USD', issuer: ISSUER })).toBe(true);
    });

    it('is not valid without a value, at zero, below zero, or below one drop of the native asset', () => {
        expect(isNFTPriceValid(undefined)).toBe(false);
        expect(isNFTPriceValid({ value: '' })).toBe(false);
        expect(isNFTPriceValid({ value: '0' })).toBe(false);
        expect(isNFTPriceValid({ value: '0.0' })).toBe(false);
        expect(isNFTPriceValid({ value: '-1' })).toBe(false);
        expect(isNFTPriceValid({ value: 'abc' })).toBe(false);
        expect(isNFTPriceValid({ value: '0.0000001' })).toBe(false);
        // more decimals than a drop has: not rounded to another price, no price
        expect(isNFTPriceValid({ value: '1.0000001' })).toBe(false);
        expect(isNFTPriceValid({ value: '2.1234567' })).toBe(false);
        expect(isNFTPriceValid({ value: '1.000001' })).toBe(true);
        expect(isNFTPriceValid({ value: '1.500000' })).toBe(true);
        expect(isNFTPriceValid({ value: '0', currency: 'USD', issuer: ISSUER })).toBe(false);
    });

    it('is not valid as a token without its issuer or its currency', () => {
        expect(isNFTPriceValid({ value: '1', currency: 'USD' })).toBe(false);
        expect(isNFTPriceValid({ value: '1', issuer: ISSUER })).toBe(false);
    });

    it('is drops for the native asset and an issued amount for a token', () => {
        expect(nftAmountField({ value: '1' })).toBe('1000000');
        expect(nftAmountField({ value: '12.345678' })).toBe('12345678');
        expect(nftAmountField({ value: '0.000001' })).toBe('1');
        expect(nftAmountField({ value: '1.50', currency: 'USD', issuer: ISSUER })).toEqual({
            currency: 'USD',
            issuer: ISSUER,
            value: '1.5',
        });
        // no exponent in the value of a small amount
        expect(nftAmountField({ value: '0.00000001', currency: 'USD', issuer: ISSUER })).toEqual({
            currency: 'USD',
            issuer: ISSUER,
            value: '0.00000001',
        });
    });
});

describe('the transaction of an action', () => {
    describe('Send on an NFToken network: an offer that the recipient must accept', () => {
        it('is a sell offer for 0 to the recipient', () => {
            expect(
                nftActionTransaction({
                    kind: 'NFToken',
                    action: NFTAction.Send,
                    account: ACCOUNT,
                    id: TRANSFERABLE,
                    destination: RECIPIENT,
                }),
            ).toEqual({
                TransactionType: 'NFTokenCreateOffer',
                Account: ACCOUNT,
                NFTokenID: TRANSFERABLE,
                Amount: '0',
                Destination: RECIPIENT,
                Flags: tfSellNFToken,
            });
        });

        it('has no destination tag: the ledger format of an NFT offer has none', () => {
            const transaction = nftActionTransaction({
                kind: 'NFToken',
                action: NFTAction.Send,
                account: ACCOUNT,
                id: TRANSFERABLE,
                destination: RECIPIENT,
                destinationTag: 12,
            });
            expect(transaction).not.toHaveProperty('DestinationTag');
        });
    });

    describe('Send on a URIToken network: a direct transfer', () => {
        it('is a Remit with the URIToken and no amount', () => {
            expect(
                nftActionTransaction({
                    kind: 'URIToken',
                    action: NFTAction.Send,
                    account: ACCOUNT,
                    id: URITOKEN,
                    destination: RECIPIENT,
                }),
            ).toEqual({
                TransactionType: 'Remit',
                Account: ACCOUNT,
                Destination: RECIPIENT,
                URITokenIDs: [URITOKEN],
            });
        });

        it('takes the destination tag of the recipient', () => {
            expect(
                nftActionTransaction({
                    kind: 'URIToken',
                    action: NFTAction.Send,
                    account: ACCOUNT,
                    id: URITOKEN,
                    destination: RECIPIENT,
                    destinationTag: 4711,
                }),
            ).toEqual({
                TransactionType: 'Remit',
                Account: ACCOUNT,
                Destination: RECIPIENT,
                DestinationTag: 4711,
                URITokenIDs: [URITOKEN],
            });
        });

        it('is not a sell offer', () => {
            const transaction = nftActionTransaction({
                kind: 'URIToken',
                action: NFTAction.Send,
                account: ACCOUNT,
                id: URITOKEN,
                destination: RECIPIENT,
            });
            expect(transaction.TransactionType).not.toBe('URITokenCreateSellOffer');
            expect(transaction).not.toHaveProperty('Amount');
            expect(transaction).not.toHaveProperty('Amounts');
        });
    });

    describe('Send, both kinds', () => {
        it.each(['NFToken', 'URIToken'] as const)('%s: needs a recipient that is not the account', (kind) => {
            const input = { kind, action: NFTAction.Send, account: ACCOUNT, id: TRANSFERABLE };
            expect(() => nftActionTransaction(input)).toThrow('recipient');
            expect(() => nftActionTransaction({ ...input, destination: ACCOUNT })).toThrow('itself');
        });
    });

    describe('Sell on an NFToken network', () => {
        const input = { kind: 'NFToken' as const, action: NFTAction.Sell, account: ACCOUNT, id: TRANSFERABLE };

        it('to anyone, for the native asset', () => {
            expect(nftActionTransaction({ ...input, price: { value: '25' } })).toEqual({
                TransactionType: 'NFTokenCreateOffer',
                Account: ACCOUNT,
                NFTokenID: TRANSFERABLE,
                Amount: '25000000',
                Flags: tfSellNFToken,
            });
        });

        it('to one recipient, for the native asset', () => {
            expect(nftActionTransaction({ ...input, price: { value: '0.5' }, destination: RECIPIENT })).toEqual({
                TransactionType: 'NFTokenCreateOffer',
                Account: ACCOUNT,
                NFTokenID: TRANSFERABLE,
                Amount: '500000',
                Destination: RECIPIENT,
                Flags: tfSellNFToken,
            });
        });

        it('for a token', () => {
            expect(
                nftActionTransaction({ ...input, price: { value: '5', currency: 'USD', issuer: ISSUER } }),
            ).toEqual({
                TransactionType: 'NFTokenCreateOffer',
                Account: ACCOUNT,
                NFTokenID: TRANSFERABLE,
                Amount: { currency: 'USD', issuer: ISSUER, value: '5' },
                Flags: tfSellNFToken,
            });
        });

        it('not for a token when the issuer of the NFT allows the native asset only', () => {
            // the ledger: temBAD_AMOUNT
            expect(() =>
                nftActionTransaction({
                    ...input,
                    id: TRANSFERABLE_ONLY_XRP,
                    price: { value: '5', currency: 'USD', issuer: ISSUER },
                }),
            ).toThrow('native asset');
            expect(
                nftActionTransaction({ ...input, id: TRANSFERABLE_ONLY_XRP, price: { value: '5' } }).Amount,
            ).toBe('5000000');
        });
    });

    describe('Sell on a URIToken network', () => {
        const input = { kind: 'URIToken' as const, action: NFTAction.Sell, account: ACCOUNT, id: URITOKEN };

        it('to anyone, for the native asset', () => {
            expect(nftActionTransaction({ ...input, price: { value: '5' } })).toEqual({
                TransactionType: 'URITokenCreateSellOffer',
                Account: ACCOUNT,
                URITokenID: URITOKEN,
                Amount: '5000000',
            });
        });

        it('to one recipient', () => {
            expect(nftActionTransaction({ ...input, price: { value: '7' }, destination: RECIPIENT })).toEqual({
                TransactionType: 'URITokenCreateSellOffer',
                Account: ACCOUNT,
                URITokenID: URITOKEN,
                Amount: '7000000',
                Destination: RECIPIENT,
            });
        });

        it('for a token', () => {
            expect(
                nftActionTransaction({ ...input, price: { value: '1.25', currency: 'EUR', issuer: ISSUER } }),
            ).toEqual({
                TransactionType: 'URITokenCreateSellOffer',
                Account: ACCOUNT,
                URITokenID: URITOKEN,
                Amount: { currency: 'EUR', issuer: ISSUER, value: '1.25' },
            });
        });

        it('has no sell flag and no destination tag', () => {
            const transaction = nftActionTransaction({
                ...input,
                price: { value: '7' },
                destination: RECIPIENT,
                destinationTag: 12,
            });
            expect(transaction).not.toHaveProperty('Flags');
            expect(transaction).not.toHaveProperty('DestinationTag');
        });
    });

    describe('Sell, both kinds', () => {
        it.each(['NFToken', 'URIToken'] as const)('%s: needs a price above zero, also to one recipient', (kind) => {
            const input = { kind, action: NFTAction.Sell, account: ACCOUNT, id: TRANSFERABLE };
            expect(() => nftActionTransaction(input)).toThrow('price');
            expect(() => nftActionTransaction({ ...input, price: { value: '0' } })).toThrow('price');
            expect(() => nftActionTransaction({ ...input, price: { value: '0' }, destination: RECIPIENT }))
                .toThrow('price');
            expect(() => nftActionTransaction({ ...input, price: { value: '' } })).toThrow('price');
        });

        it.each(['NFToken', 'URIToken'] as const)('%s: not to the account itself', (kind) => {
            expect(() =>
                nftActionTransaction({
                    kind,
                    action: NFTAction.Sell,
                    account: ACCOUNT,
                    id: TRANSFERABLE,
                    price: { value: '1' },
                    destination: ACCOUNT,
                }),
            ).toThrow('itself');
        });
    });

    describe('the end of the open offers', () => {
        it('a URIToken: one transaction for the token', () => {
            expect(
                nftCancelOffersTransaction({
                    kind: 'URIToken',
                    account: ACCOUNT,
                    id: URITOKEN,
                    offers: [{ amount: '5000000' }],
                }),
            ).toEqual({ TransactionType: 'URITokenCancelSellOffer', Account: ACCOUNT, URITokenID: URITOKEN });
        });

        it('an NFToken: all offers of the account in one transaction', () => {
            expect(
                nftCancelOffersTransaction({
                    kind: 'NFToken',
                    account: ACCOUNT,
                    id: TRANSFERABLE,
                    offers: [
                        { amount: '0', destination: RECIPIENT, index: 'AAA' },
                        { amount: '1000000', index: 'BBB' },
                    ],
                }),
            ).toEqual({ TransactionType: 'NFTokenCancelOffer', Account: ACCOUNT, NFTokenOffers: ['AAA', 'BBB'] });
        });

        it('nothing without an open offer', () => {
            expect(nftCancelOffersTransaction({ kind: 'URIToken', account: ACCOUNT, id: URITOKEN, offers: [] }))
                .toBeUndefined();
            expect(nftCancelOffersTransaction({ kind: 'NFToken', account: ACCOUNT, id: TRANSFERABLE, offers: [] }))
                .toBeUndefined();
            expect(
                nftCancelOffersTransaction({
                    kind: 'NFToken',
                    account: ACCOUNT,
                    id: TRANSFERABLE,
                    offers: [{ amount: '0' }],
                }),
            ).toBeUndefined();
        });
    });
});

describe('the open sell offers of the account', () => {
    it('a URIToken holds its offer itself', () => {
        expect(uriTokenOpenOffers({ Owner: ACCOUNT, Amount: '5000000' }, ACCOUNT)).toEqual([{ amount: '5000000' }]);
        expect(uriTokenOpenOffers({ Owner: ACCOUNT, Amount: '0', Destination: RECIPIENT }, ACCOUNT)).toEqual([
            { amount: '0', destination: RECIPIENT },
        ]);
        const issued = { currency: 'USD', issuer: ISSUER, value: '2' };
        expect(uriTokenOpenOffers({ Owner: ACCOUNT, Amount: issued }, ACCOUNT)).toEqual([{ amount: issued }]);
    });

    it('a URIToken without an amount, or of another owner, has no offer of the account', () => {
        expect(uriTokenOpenOffers({ Owner: ACCOUNT }, ACCOUNT)).toEqual([]);
        expect(uriTokenOpenOffers({ Owner: RECIPIENT, Amount: '1' }, ACCOUNT)).toEqual([]);
        expect(uriTokenOpenOffers(undefined, ACCOUNT)).toEqual([]);
    });

    it('an NFToken: the offers of the account in the answer of the node', () => {
        // the form of `nft_sell_offers` on XRPL Testnet
        const answer = [
            { amount: '0', destination: RECIPIENT, flags: 1, nft_offer_index: '88D3', owner: ACCOUNT },
            { amount: '0', flags: 1, nft_offer_index: 'A1D8', owner: ACCOUNT },
            { amount: '9', flags: 1, nft_offer_index: 'FFFF', owner: ISSUER },
        ];
        expect(nftokenOpenOffers(answer, ACCOUNT)).toEqual([
            { amount: '0', destination: RECIPIENT, index: '88D3' },
            { amount: '0', destination: undefined, index: 'A1D8' },
        ]);
        expect(nftokenOpenOffers(undefined, ACCOUNT)).toEqual([]);
    });

    it('an NFToken offer past its expiration is not an open offer', () => {
        // 2026-01-01T00:00:00Z in seconds of the ledger epoch (2000-01-01)
        const ledgerNow = 820454400;
        const now = (ledgerNow + 946684800) * 1000;
        const answer = [
            { amount: '5', flags: 1, nft_offer_index: 'PAST', owner: ACCOUNT, expiration: ledgerNow - 1 },
            { amount: '6', flags: 1, nft_offer_index: 'NOW', owner: ACCOUNT, expiration: ledgerNow },
            { amount: '7', flags: 1, nft_offer_index: 'LATER', owner: ACCOUNT, expiration: ledgerNow + 60 },
            { amount: '8', flags: 1, nft_offer_index: 'NEVER', owner: ACCOUNT },
        ];

        expect(nftokenOpenOffers(answer, ACCOUNT, now).map((offer) => offer.index)).toEqual(['LATER', 'NEVER']);
    });

    it('an amount for a text: whole units of the native asset, or the token', () => {
        expect(nftOfferAmount('5000000', 'XAH')).toEqual({ value: '5', currency: 'XAH' });
        expect(nftOfferAmount('1', 'XRP')).toEqual({ value: '0.000001', currency: 'XRP' });
        expect(nftOfferAmount('0', 'XRP')).toEqual({ value: '0', currency: 'XRP' });
        expect(nftOfferAmount({ currency: 'USD', issuer: ISSUER, value: '2.5' }, 'XRP')).toEqual({
            value: '2.5',
            currency: 'USD',
            issuer: ISSUER,
        });
    });
});

describe('the input screens of an action', () => {
    it('Send asks for the recipient only', () => {
        expect(nftActionSteps(NFTAction.Send, true)).toEqual([NFTActionStep.Recipient]);
        expect(nftActionSteps(NFTAction.Send, false)).toEqual([NFTActionStep.Recipient]);
    });

    it('Sell to anyone asks for the price only; to one recipient also for the recipient', () => {
        expect(nftActionSteps(NFTAction.Sell, true)).toEqual([NFTActionStep.Price]);
        expect(nftActionSteps(NFTAction.Sell, false)).toEqual([NFTActionStep.Price, NFTActionStep.Recipient]);
    });

    it('only Send on a URIToken network moves the NFT at once', () => {
        expect(nftActionIsDirectTransfer('URIToken', NFTAction.Send)).toBe(true);
        expect(nftActionIsDirectTransfer('URIToken', NFTAction.Sell)).toBe(false);
        expect(nftActionIsDirectTransfer('NFToken', NFTAction.Send)).toBe(false);
        expect(nftActionIsDirectTransfer('NFToken', NFTAction.Sell)).toBe(false);
    });
});

describe('the recipient', () => {
    const fine = { exist: true, blackHole: false };

    describe('of an offer on an NFToken network (Send and Sell)', () => {
        const offer = (action: NFTAction, change = {}) =>
            nftRecipientIssue({ kind: 'NFToken', action, ...fine, ...change });

        it.each([NFTAction.Send, NFTAction.Sell])('%s: an account without special settings is fine', (action) => {
            expect(offer(action)).toBeUndefined();
        });

        it.each([NFTAction.Send, NFTAction.Sell])('%s: an account that does not exist is refused', (action) => {
            // the ledger: tecNO_DST
            expect(offer(action, { exist: false })).toEqual({
                issue: NFTRecipientIssue.NotActivated,
                confirmable: false,
            });
        });

        it('an account that refuses NFT offers is refused', () => {
            // the ledger: tecNO_PERMISSION
            expect(offer(NFTAction.Send, { blocksOffers: true })).toEqual({
                issue: NFTRecipientIssue.BlocksOffers,
                confirmable: false,
            });
        });

        it('a destination tag and deposit authorization do not count for an offer', () => {
            // the ledger: tesSUCCESS for an offer to an account with both settings
            expect(offer(NFTAction.Send, { requireTag: true, hasTag: false, depositAuthorized: false }))
                .toBeUndefined();
            expect(offer(NFTAction.Send, { blocksTransfers: true })).toBeUndefined();
        });
    });

    describe('of a sell offer on a URIToken network', () => {
        const offer = (change = {}) =>
            nftRecipientIssue({ kind: 'URIToken', action: NFTAction.Sell, ...fine, ...change });

        it('an account that does not exist gets a warning that the user can confirm', () => {
            // the ledger takes the offer: the account can buy after it is activated
            expect(offer({ exist: false })).toEqual({
                issue: NFTRecipientIssue.NotActivatedOffer,
                confirmable: true,
            });
            expect(offer({ exist: false, confirmed: [NFTRecipientIssue.NotActivatedOffer] })).toBeUndefined();
        });

        it('the settings for a direct transfer do not count for an offer', () => {
            expect(offer({ blocksTransfers: true, requireTag: true, depositAuthorized: false, blocksOffers: true }))
                .toBeUndefined();
        });
    });

    describe('of a direct transfer on a URIToken network (Send)', () => {
        const transfer = (change = {}) =>
            nftRecipientIssue({ kind: 'URIToken', action: NFTAction.Send, ...fine, ...change });

        it('an account without special settings is fine', () => {
            expect(transfer()).toBeUndefined();
        });

        it('an account that does not exist: the transfer makes it, the user confirms', () => {
            expect(transfer({ exist: false })).toEqual({ issue: NFTRecipientIssue.CreatesAccount, confirmable: true });
            expect(transfer({ exist: false, confirmed: [NFTRecipientIssue.CreatesAccount] })).toBeUndefined();
        });

        it('an account that refuses a direct transfer is refused', () => {
            expect(transfer({ blocksTransfers: true })).toEqual({
                issue: NFTRecipientIssue.BlocksTransfers,
                confirmable: false,
            });
        });

        it('an account that takes deposits only from accounts it named is refused', () => {
            expect(transfer({ depositAuthorized: false })).toEqual({
                issue: NFTRecipientIssue.NotAuthorized,
                confirmable: false,
            });
            expect(transfer({ depositAuthorized: true })).toBeUndefined();
        });

        it('an account that needs a destination tag gets one first', () => {
            expect(transfer({ requireTag: true, hasTag: false })).toEqual({
                issue: NFTRecipientIssue.NeedsTag,
                confirmable: false,
            });
            expect(transfer({ requireTag: true, hasTag: true })).toBeUndefined();
        });

        it('the refusals come before the tag: no tag for a transfer that the ledger refuses', () => {
            expect(transfer({ requireTag: true, hasTag: false, depositAuthorized: false })?.issue)
                .toBe(NFTRecipientIssue.NotAuthorized);
            expect(transfer({ requireTag: true, hasTag: false, blocksTransfers: true })?.issue)
                .toBe(NFTRecipientIssue.BlocksTransfers);
        });
    });

    describe('an account that no one can sign for', () => {
        it.each([
            ['NFToken', NFTAction.Send],
            ['NFToken', NFTAction.Sell],
            ['URIToken', NFTAction.Send],
            ['URIToken', NFTAction.Sell],
        ] as const)('%s %s: stops the action; developer mode can go on', (kind, action) => {
            const facts = { kind, action, exist: true, blackHole: true };
            expect(nftRecipientIssue(facts)).toEqual({ issue: NFTRecipientIssue.BlackHole, confirmable: false });
            expect(nftRecipientIssue({ ...facts, devMode: true })).toEqual({
                issue: NFTRecipientIssue.BlackHole,
                confirmable: true,
            });
            expect(nftRecipientIssue({ ...facts, devMode: true, confirmed: [NFTRecipientIssue.BlackHole] }))
                .toBeUndefined();
        });
    });
});

describe('texts', () => {
    it('the count is exact, or has a plus when the account has more', () => {
        expect(nftCountLabel(3, false)).toBe('3');
        expect(nftCountLabel(400, true)).toBe('400+');
    });

    it('the block of the "Owned" tab: not without an NFT, "1 NFT" for one', () => {
        expect(ownedNFTsTitle(0, false)).toBeUndefined();
        expect(ownedNFTsTitle(-1, false)).toBeUndefined();
        expect(ownedNFTsTitle(NaN, false)).toBeUndefined();
        expect(ownedNFTsTitle(1, false)).toEqual({ single: true, count: '1' });
        expect(ownedNFTsTitle(2, false)).toEqual({ single: false, count: '2' });
        expect(ownedNFTsTitle(400, true)).toEqual({ single: false, count: '400+' });
        // one counted, but more are there: not "1 NFT"
        expect(ownedNFTsTitle(1, true)).toEqual({ single: false, count: '1+' });
        // none counted, but the account has NFTs: a title without a number
        expect(ownedNFTsTitle(0, true)).toEqual({ single: false });
    });
});

describe('the count over the pages of a list with other objects', () => {
    const pages = (answers: Array<{ count: number; marker?: string } | undefined>) => {
        const asked: unknown[] = [];
        const nextPage = jest.fn(async (marker?: unknown) => {
            asked.push(marker);
            return answers[asked.length - 1];
        });
        return { nextPage, asked };
    };

    it('one page without a marker: the exact count, one request', async () => {
        const { nextPage } = pages([{ count: 7 }]);

        expect(await countNFTPages(nextPage, 400, 5)).toEqual({ count: 7, more: false });
        expect(nextPage).toHaveBeenCalledTimes(1);
    });

    it('a page with fewer NFTs than the limit and a marker: the next page is read, with that marker', async () => {
        const { nextPage, asked } = pages([{ count: 0, marker: 'm1' }, { count: 3, marker: 'm2' }, { count: 2 }]);

        expect(await countNFTPages(nextPage, 400, 5)).toEqual({ count: 5, more: false });
        expect(asked).toEqual([undefined, 'm1', 'm2']);
    });

    it('enough NFTs: no more requests, the count is a lower limit', async () => {
        const { nextPage } = pages([{ count: 400, marker: 'm1' }, { count: 400, marker: 'm2' }]);

        expect(await countNFTPages(nextPage, 400, 5)).toEqual({ count: 400, more: true });
        expect(nextPage).toHaveBeenCalledTimes(1);
    });

    it('not more requests than the maximum; no NFT counted and more pages: NFTs without a number', async () => {
        const { nextPage } = pages(Array.from({ length: 9 }, (_, index) => ({ count: 0, marker: `m${index}` })));

        expect(await countNFTPages(nextPage, 400, 5)).toEqual({ count: 0, more: true });
        expect(nextPage).toHaveBeenCalledTimes(5);
    });

    it('a later page without an answer: what was counted is a lower limit', async () => {
        const { nextPage } = pages([{ count: 4, marker: 'm1' }, undefined]);

        expect(await countNFTPages(nextPage, 400, 5)).toEqual({ count: 4, more: true });
    });

    it('not known when the first page gives no answer', async () => {
        const { nextPage } = pages([undefined]);

        expect(await countNFTPages(nextPage, 400, 5)).toBeUndefined();
    });

    it('an id for a tile: the first and the last characters', () => {
        expect(shortNFTId(TRANSFERABLE)).toBe('000800…0628D4');
        expect(shortNFTId(TRANSFERABLE, 5)).toBe('00080…628D4');
        expect(shortNFTId(TRANSFERABLE, 7)).toBe('0008000…00628D4');
        expect(shortNFTId('ABCDEF')).toBe('ABCDEF');
        expect(shortNFTId('')).toBe('');
        // no cut that makes the text longer than the id
        expect(shortNFTId('0123456789ABC')).toBe('0123456789ABC');
        expect(shortNFTId('0123456789ABCD')).toBe('012345…89ABCD');
    });
});

describe('an NFT with a picture of its own', () => {
    it('a picture address is a picture', () => {
        expect(hasOwnNFTImage('https://cdn.example/cdn-cgi/image/width=220/https://xumm.app/rhi/0123abcd')).toBe(true);
    });

    it('no address is no picture', () => {
        expect(hasOwnNFTImage('')).toBe(false);
        expect(hasOwnNFTImage(undefined)).toBe(false);
    });

    it('the blank picture of the details service is no picture: the app shows its own, for the theme', () => {
        const blank = 'https://cdn.xaman.app/currencies-tokens/xumm-nft-blank.png';

        expect(hasOwnNFTImage(blank)).toBe(false);
        expect(hasOwnNFTImage(`https://cdn.example/cdn-cgi/image/width=220,height=220,fit=cover/${blank}`)).toBe(false);
        expect(hasOwnNFTImage(`${blank}?v=2`)).toBe(false);
        // a picture with a name that only looks like it
        expect(hasOwnNFTImage('https://example.org/my-xumm-nft-blank.png.jpg')).toBe(true);
    });
});
