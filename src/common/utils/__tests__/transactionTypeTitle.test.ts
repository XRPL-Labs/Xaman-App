import Localize from '@locale';

import { getEventTitle, getTransactionTypeTitle, splitTransactionTypeName } from '../transactionTypeTitle';

describe('splitTransactionTypeName', () => {
    it.each([
        ['XChainCreateBridge', 'XChain Create Bridge'],
        ['XChainCreateClaimID', 'XChain Create Claim ID'],
        ['XChainAddAccountCreateAttestation', 'XChain Add Account Create Attestation'],
        ['URITokenCreateSellOffer', 'URI Token Create Sell Offer'],
        ['NFTokenAcceptOffer', 'NFToken Accept Offer'],
        ['AMMBid', 'AMM Bid'],
        ['DIDSet', 'DID Set'],
        ['ConfidentialMPTSend', 'Confidential MPT Send'],
        ['MPTokenIssuanceCreate', 'MPToken Issuance Create'],
        ['MPTokenAuthorize', 'MPToken Authorize'],
        ['SignIn', 'Sign In'],
        ['UNLModify', 'UNL Modify'],
        ['UNLReport', 'UNL Report'],
        ['SetFee', 'Set Fee'],
        ['LedgerStateFix', 'Ledger State Fix'],
        ['Payment', 'Payment'],
        ['Cron', 'Cron'],
        ['SomeNewType2Go', 'Some New Type 2 Go'],
    ])('%s → %s', (type, title) => {
        expect(splitTransactionTypeName(type)).toBe(title);
    });

    it('gives back a value that is not a type name', () => {
        expect(splitTransactionTypeName('__fallback_transactions')).toBe('__fallback_transactions');
        expect(splitTransactionTypeName('')).toBe('');
        expect(splitTransactionTypeName(undefined as any)).toBe('');
    });
});

describe('getTransactionTypeTitle', () => {
    it('gives the text of the locale files for a type that has one', () => {
        expect(getTransactionTypeTitle('XChainCreateBridge')).toBe(
            Localize.t('events.txTypeTitles.XChainCreateBridge'),
        );
        expect(getTransactionTypeTitle('XChainCreateBridge')).toBe('XChain Create Bridge');
        expect(getTransactionTypeTitle('SetFee')).toBe('Set Fee');
    });

    it('uses the language of the app', () => {
        const locale = Localize.getCurrentLocale();
        Localize.setLocaleBundle('xx', { events: { txTypeTitles: { SetFee: 'Translated title' } } });
        try {
            expect(getTransactionTypeTitle('SetFee')).toBe('Translated title');
            // not in this language: the English text
            expect(getTransactionTypeTitle('UNLReport')).toBe('UNL Report');
        } finally {
            Localize.instance.locale = locale;
            delete Localize.instance.translations.xx;
        }
    });

    it('splits the name of a type that no list has', () => {
        expect(getTransactionTypeTitle('FutureTypeCreate')).toBe('Future Type Create');
        expect(getTransactionTypeTitle('NFTokenFutureThing')).toBe('NFToken Future Thing');
    });

    it('never gives a missing-translation text or a value that is not a text', () => {
        ['constructor', 'toString', 'hasOwnProperty', '__proto__', 'a.b', ''].forEach((type) => {
            const title = getTransactionTypeTitle(type);
            expect(typeof title).toBe('string');
            expect(title).not.toMatch(/missing/i);
        });
        expect(getTransactionTypeTitle('constructor')).toBe('constructor');
    });
});

describe('getEventTitle', () => {
    it('uses the label of the explainer', () => {
        expect(getEventTitle({ TransactionType: 'Payment' }, { getEventsLabel: () => 'Payment received' })).toBe(
            'Payment received',
        );
    });

    it('uses the title of the type when there is no explainer or no label', () => {
        expect(getEventTitle({ TransactionType: 'XChainCommit', Type: '__fallback_transactions' })).toBe(
            'XChain Commit',
        );
        expect(getEventTitle({ TransactionType: 'URITokenBuy' }, { getEventsLabel: () => '' })).toBe('URI Token Buy');
        expect(getEventTitle({ TransactionType: 'URITokenBuy' }, { getEventsLabel: () => undefined })).toBe(
            'URI Token Buy',
        );
        // a ledger object has no TransactionType
        expect(getEventTitle({ Type: 'PayChannel' })).toBe('Pay Channel');
        expect(getEventTitle(undefined)).toBe('');
    });
});
