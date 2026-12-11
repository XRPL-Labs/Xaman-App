/* eslint-disable max-len */
import Localize from '@locale';

import { ExplainerFactory, TransactionFactory } from '@common/libs/ledger/factory';
import { MixingTypes } from '@common/libs/ledger/mixin/types';
import { InstanceTypes, PseudoTransactionTypes, TransactionTypes } from '@common/libs/ledger/types/enums';

import { getEventTitle, getTransactionTypeTitle, splitTransactionTypeName } from '@common/utils/transactionTypeTitle';
import { hasOwnEffect } from '@components/Modules/EventsList/EventListItems/thirdParty';

import networkTypes from './fixtures/networkTransactionTypes.json';
import offerCreateCases from './fixtures/OfferCreateThirdPartyCases.json';
import trustSetCases from './fixtures/TrustSetThirdPartyCases.json';
import uriTokenOfferCase from './fixtures/URITokenOfferAcceptedCase.json';
import paymentFixtures from '../genuine/__tests__/fixtures/PaymentTx.json';
import uriTokenMintFixture from '../genuine/__tests__/fixtures/URITokenMintTx.json';
import nfTokenCreateOfferFixtures from '../genuine/__tests__/fixtures/NFTokenCreateOfferTx.json';

jest.mock('@services/NetworkService');

const VIEWER = { address: 'rrrrrrrrrrrrrrrrrrrrBZbvji' } as any;
const SENDER = 'rrrrrrrrrrrrrrrrrrrrrholvtp';

const english = require('@locale/en.json');

// every text of the English locale file, to prove that a title is a text of the locale files
const englishTexts = new Set<string>();
const collect = (messages: any) =>
    Object.values(messages).forEach((value) => {
        if (typeof value === 'string') englishTexts.add(value);
        else if (value && typeof value === 'object') collect(value);
    });
collect(english);

// The fields without which the explainer of a type has no label to give.
const FIELDS: Record<string, Record<string, unknown>> = {
    OfferCreate: { TakerGets: '1000000', TakerPays: { currency: 'USD', issuer: SENDER, value: '1' } },
    TrustSet: { LimitAmount: { currency: 'USD', issuer: VIEWER.address, value: '10' } },
    DepositPreauth: { AuthorizeCredentials: [{ Credential: { Issuer: SENDER, CredentialType: 'AB' } }] },
};

const isSingleWord = (type: string) => !splitTransactionTypeName(type).includes(' ');

const titleOf = (type: string, pseudo = false) => {
    const json: any = { TransactionType: type, Account: SENDER, ...FIELDS[type] };
    const item: any = pseudo
        ? TransactionFactory.getPseudoTransaction(json, type as PseudoTransactionTypes, [MixingTypes.Mutation])
        : TransactionFactory.getTransaction(json, {} as any, [MixingTypes.Mutation]);
    const explainer = ExplainerFactory.fromTransaction(item, VIEWER);

    return { title: getEventTitle(item, explainer), label: explainer.getEventsLabel(), item };
};

const expectHumanTitle = (type: string, title: string) => {
    expect(typeof title).toBe('string');
    expect(title.trim()).not.toBe('');
    expect(title).not.toMatch(/missing|\[|\]|__fallback/i);
    // not the raw name of the type (a one word type has the same word as its title in English)
    if (!isSingleWord(type)) {
        expect(title).not.toBe(type);
    }
};

describe('a title for every transaction type', () => {
    describe('the types that the app has a class for', () => {
        it.each(Object.values(TransactionTypes))('%s', (type) => {
            const { title, label, item } = titleOf(type);

            expect(item.InstanceType).toBe(InstanceTypes.GenuineTransaction);
            expectHumanTitle(type, title);
            // the label of the explainer itself is the title: no fall-back needed
            expect(label).toBe(title);
        });

        it.each(Object.values(PseudoTransactionTypes))('%s (pseudo)', (type) => {
            const { title, label } = titleOf(type, true);

            expectHumanTitle(type, title);
            expect(label).toBe(title);
        });

        it('the labels are texts of the locale files', () => {
            const notFromLocale = Object.values(TransactionTypes).filter((type) => {
                // Batch puts numbers in its text
                if (type === TransactionTypes.Batch) return false;
                return !englishTexts.has(titleOf(type).title);
            });

            expect(notFromLocale).toEqual([]);
        });
    });

    describe.each(Object.entries(networkTypes.networks))('the types of %s', (_network, types) => {
        it('has types', () => {
            expect(types.length).toBeGreaterThan(50);
        });

        it.each(types)('%s', (type) => {
            const { title, item } = titleOf(type);

            expectHumanTitle(type, title);
            if (!(type in TransactionTypes)) {
                // no class: the fallback transaction, with a title from the locale files
                expect(item.InstanceType).toBe(InstanceTypes.FallbackTransaction);
                expect(title).toBe(getTransactionTypeTitle(type));
            }
        });
    });

    describe('the types that the app has no class for', () => {
        const unknown = [...new Set(Object.values(networkTypes.networks).flat())]
            .filter((type) => !(type in TransactionTypes))
            .sort();

        it('is this list (a change of it = a new type on a network, or a new class in the app)', () => {
            expect(unknown).toEqual([
                'ConfidentialMPTClawback',
                'ConfidentialMPTConvert',
                'ConfidentialMPTConvertBack',
                'ConfidentialMPTHolderKeyUpdate',
                'ConfidentialMPTMergeInbox',
                'ConfidentialMPTMirrorUpdate',
                'ConfidentialMPTSend',
                'Cron',
                'EmitFailure',
                'Entropy',
                'SetFee',
                'SetManifest',
                'SponsorshipSet',
                'SponsorshipTransfer',
                'TransactionProposalCancel',
                'TransactionProposalCreate',
                'UNLModify',
                'UNLReport',
                'XChainAccountCreateCommit',
                'XChainAddAccountCreateAttestation',
                'XChainAddClaimAttestation',
                'XChainClaim',
                'XChainCommit',
                'XChainCreateBridge',
                'XChainCreateClaimID',
                'XChainModifyBridge',
            ]);
        });

        it('each has a title in the locale files, and the locale files have no title for another type', () => {
            expect(Object.keys(english.events.txTypeTitles).sort()).toEqual(unknown);
        });

        it('none uses the generic fall-back (the name split into words)', () => {
            const generic = unknown.filter(
                (type) => Localize.t(`events.txTypeTitles.${type}`, { defaultValue: '' }) === '',
            );

            expect(generic).toEqual([]);
        });
    });

    it('a type that no list has gets the generic title, not the raw name', () => {
        const { title, item } = titleOf('XChainFutureThing');

        expect(item.InstanceType).toBe(InstanceTypes.FallbackTransaction);
        expect(title).toBe('XChain Future Thing');
    });
});

// The label of these explainers depends on the account that looks at the transaction. A row of a transaction of
// another account shows that label (the account is not the sender and its balance does not change), so in that
// view the label must state nothing that is not true for the account. Real transactions with their real results
// where the result decides the label.
describe('the third party view of the explainers with a label that depends on the viewer', () => {
    // an account that no transaction of the fixtures names
    const NOBODY = 'rHb9CJAWyB4rj91VRWn96DkukG4bwdtyTh';
    const entryOf = (tx: any, meta: any, more: object = {}) => ({ tx: { ...tx, ...more }, meta });

    const { issuer, holder } = trustSetCases;
    const uriMint = uriTokenMintFixture as any;
    const nftSell = nfTokenCreateOfferFixtures.sellOffer as any;
    const nftBuy = nfTokenCreateOfferFixtures.buyOffer as any;
    const payment = paymentFixtures.XRP2XRP as any;
    const SELLER = 'rrrrrrrrrrrrrrrrrrrrrholvtp';

    const cases: [string, string, { tx: any; meta: any }, string, string][] = [
        // type, what, transaction, viewer, the key of the label that is true for the viewer
        ['Payment', 'of two other accounts', payment, NOBODY, 'global.payment'],

        ['OfferCreate', 'only removes an offer of the viewer', offerCreateCases.removesOnly, offerCreateCases.removesOnly.viewerRemoved, 'events.createOffer'],
        ['OfferCreate', 'trades with another account, removes an offer of the viewer', offerCreateCases.tradesAndRemoves, offerCreateCases.tradesAndRemoves.viewerRemoved, 'events.createOffer'],
        ['OfferCreate', 'of other accounts', offerCreateCases.removesOnly, NOBODY, 'events.createOffer'],

        ['TrustSet', 'the holder makes the line, the issuer looks', trustSetCases.create, issuer, 'events.incomingTrustLineAdded'],
        ['TrustSet', 'the issuer sets a freeze (limit 0), the holder looks', trustSetCases.freeze, holder, 'events.updatedATrustLine'],
        ['TrustSet', 'the issuer clears the freeze (limit 0), the holder looks', trustSetCases.clearFreeze, holder, 'events.updatedATrustLine'],
        ['TrustSet', 'the holder changes its limit, the issuer looks', trustSetCases.raise, issuer, 'events.updatedATrustLine'],
        ['TrustSet', 'the holder sets limit 0 and the line stays, the issuer looks', trustSetCases.giveUp, issuer, 'events.updatedATrustLine'],
        ['TrustSet', 'the ledger deletes the line, the other side looks', trustSetCases.remove, trustSetCases.remove.tx.LimitAmount.issuer, 'events.incomingTrustLineRemoved'],

        ['URITokenMint', 'of other accounts', uriMint, NOBODY, 'events.mintURIToken'],
        ['URITokenMint', 'with an amount, for the viewer (an offer)', uriMint, uriMint.tx.Destination, 'events.uriTokenOfferedToYou'],
        ['URITokenMint', 'without an amount, for the viewer (a delivery)', entryOf(uriMint.tx, uriMint.meta, { Amount: undefined }), uriMint.tx.Destination, 'events.uriTokenSentToYou'],

        ['URITokenCreateSellOffer', 'for the viewer', uriTokenOfferCase.sellOffer, uriTokenOfferCase.account, 'events.uriTokenOfferedToYou'],
        ['URITokenCreateSellOffer', 'of other accounts', uriTokenOfferCase.sellOffer, NOBODY, 'events.createURITokenSellOffer'],

        ['NFTokenCreateOffer', 'a sell offer for the viewer', entryOf(nftSell.tx, nftSell.meta, { Account: SELLER, Destination: NOBODY }), NOBODY, 'events.nftOfferedToYou'],
        ['NFTokenCreateOffer', 'a sell offer for another account', entryOf(nftSell.tx, nftSell.meta, { Account: SELLER, Destination: issuer }), NOBODY, 'events.createNFTOffer'],
        ['NFTokenCreateOffer', 'a buy offer on a token of the viewer', entryOf(nftBuy.tx, nftBuy.meta, { Account: SELLER, Owner: NOBODY }), NOBODY, 'events.offerOnYouNFT'],
        ['NFTokenCreateOffer', 'a buy offer on a token of another account', entryOf(nftBuy.tx, nftBuy.meta, { Account: SELLER, Owner: issuer }), NOBODY, 'events.createNFTOffer'],
    ];

    it('has a case for every such explainer', () => {
        expect([...new Set(cases.map(([type]) => type))].sort()).toEqual([
            'NFTokenCreateOffer',
            'OfferCreate',
            'Payment',
            'TrustSet',
            'URITokenCreateSellOffer',
            'URITokenMint',
        ]);
    });

    it.each(cases)('%s %s', (type, _what, entry, viewer, key) => {
        const item: any = TransactionFactory.getTransaction(entry.tx, entry.meta, [MixingTypes.Mutation]);

        expect(item.Type).toBe(type);
        // the view of an account that is not the sender and has no balance change
        expect(item.Account).not.toBe(viewer);
        const changes = item.BalanceChange(viewer);
        expect([...changes.INC, ...changes.DEC]).toEqual([]);
        // The row is a third party row, but not for the other side of a trust line: that row is a full row
        // (the label is in its second line), and it was one before the third party row had a label.
        expect(hasOwnEffect(item, viewer)).toBe(type === 'TrustSet');

        const label = ExplainerFactory.fromTransaction(item, { address: viewer } as any).getEventsLabel();
        expect(label).toBe(Localize.t(key));
        expect(englishTexts.has(label!)).toBe(true);
    });
});
