import { isOpenOfferRequest } from '../offerRequest';

import ownerCase from '@common/libs/ledger/transactions/__tests__/fixtures/URITokenOfferAcceptedCase.json';

const ME = 'rwietsevLFg8XSmG3bEZzFein1g8RBqWDZ';
const SELLER = 'rBadgerMyWvgSMLxh87tbFVCykXqMzZzP9';
const OTHER = 'rrrrrrrrrrrrrrrrrrrrrholvtp';

const token = (fields: Record<string, unknown>) => ({
    LedgerEntryType: 'URIToken',
    Flags: 0,
    Issuer: SELLER,
    URI: '697066733A2F2F',
    ...fields,
});

describe('isOpenOfferRequest', () => {
    describe('the case from the ledger (Xahau Mainnet): an offer for the account that the account accepted', () => {
        it('is a request while the offer is open', () => {
            expect(ownerCase.entryWhileOffered.Owner).toBe(SELLER);
            expect(ownerCase.entryWhileOffered.Destination).toBe(ME);
            expect(ownerCase.entryWhileOffered.Amount).toBe('0');
            expect(isOpenOfferRequest(ownerCase.entryWhileOffered, ME)).toBe(true);
        });

        it('is no request after the URITokenBuy: the account owns the token, the offer is gone', () => {
            expect(ownerCase.entryAfterBuy.Owner).toBe(ME);
            expect('Amount' in ownerCase.entryAfterBuy).toBe(false);
            expect('Destination' in ownerCase.entryAfterBuy).toBe(false);
            expect(isOpenOfferRequest(ownerCase.entryAfterBuy, ME)).toBe(false);
        });
    });

    describe('URIToken', () => {
        it('open offer for the account, also for the amount 0 and for a token amount', () => {
            expect(isOpenOfferRequest(token({ Owner: SELLER, Destination: ME, Amount: '0' }), ME)).toBe(true);
            expect(isOpenOfferRequest(token({ Owner: SELLER, Destination: ME, Amount: '1000000' }), ME)).toBe(true);
            expect(
                isOpenOfferRequest(
                    token({ Owner: SELLER, Destination: ME, Amount: { currency: 'USD', issuer: OTHER, value: '1' } }),
                    ME,
                ),
            ).toBe(true);
        });

        it('cancelled offer: the seller still owns the token, no Amount and no Destination', () => {
            expect(isOpenOfferRequest(token({ Owner: SELLER }), ME)).toBe(false);
        });

        it('accepted offer: the account owns the token', () => {
            expect(isOpenOfferRequest(token({ Owner: ME }), ME)).toBe(false);
        });

        it('offer for another account, or for anyone', () => {
            expect(isOpenOfferRequest(token({ Owner: SELLER, Destination: OTHER, Amount: '1' }), ME)).toBe(false);
            expect(isOpenOfferRequest(token({ Owner: SELLER, Amount: '1' }), ME)).toBe(false);
        });

        it('the token moved to a third account after the offer', () => {
            expect(isOpenOfferRequest(token({ Owner: OTHER }), ME)).toBe(false);
        });

        it('the own offer of the account for another account stays (the account can cancel it)', () => {
            expect(isOpenOfferRequest(token({ Owner: ME, Destination: OTHER, Amount: '1' }), ME)).toBe(true);
        });

        it('the own token of the account without an offer, or with an offer for anyone', () => {
            expect(isOpenOfferRequest(token({ Owner: ME }), ME)).toBe(false);
            expect(isOpenOfferRequest(token({ Owner: ME, Amount: '1' }), ME)).toBe(false);
        });

        it('a Destination without an Amount is no open offer', () => {
            expect(isOpenOfferRequest(token({ Owner: SELLER, Destination: ME }), ME)).toBe(false);
            expect(isOpenOfferRequest(token({ Owner: SELLER, Destination: ME, Amount: null }), ME)).toBe(false);
        });
    });

    describe('other entries', () => {
        it('an NFTokenOffer that exists in the ledger is an open offer', () => {
            expect(isOpenOfferRequest({ LedgerEntryType: 'NFTokenOffer', Owner: SELLER, Destination: ME }, ME)).toBe(
                true,
            );
            expect(isOpenOfferRequest({ LedgerEntryType: 'NFTokenOffer', Owner: SELLER }, ME)).toBe(true);
        });

        it('another entry type, no entry, no account', () => {
            expect(isOpenOfferRequest({ LedgerEntryType: 'Check', Destination: ME }, ME)).toBe(false);
            expect(isOpenOfferRequest(null, ME)).toBe(false);
            expect(isOpenOfferRequest(undefined, ME)).toBe(false);
            expect(isOpenOfferRequest(token({ Owner: SELLER, Destination: ME, Amount: '0' }), '')).toBe(false);
        });
    });
});
