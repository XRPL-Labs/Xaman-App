import BackendService from '../BackendService';
import ApiService from '../ApiService';
import LedgerService from '../LedgerService';

import ownerCase from '@common/libs/ledger/transactions/__tests__/fixtures/URITokenOfferAcceptedCase.json';

jest.mock('@services/ApiService', () => ({ __esModule: true, default: { fetch: jest.fn() } }));
jest.mock('@services/NetworkService', () => ({
    __esModule: true,
    default: { getConnectionDetails: jest.fn(), getNetwork: jest.fn(), getNativeAsset: () => 'XAH' },
}));
jest.mock('@services/LedgerService', () => ({ __esModule: true, default: { getLedgerEntry: jest.fn() } }));
jest.mock('@services/LoggerService', () => ({
    __esModule: true,
    default: { createLogger: () => ({ debug: jest.fn(), warn: jest.fn(), error: jest.fn() }) },
}));

const ME = ownerCase.account;
const TOKEN = ownerCase.sellOffer.tx.URITokenID;

// what the backend lists for the account: the sell offer from the history
const listed = [
    {
        URITokenID: TOKEN,
        OfferID: ownerCase.sellOffer.tx.hash,
        Amount: '0',
        ledger_close_time: ownerCase.sellOffer.tx.date,
    },
];

const ledgerHas = (node: unknown) => {
    jest.mocked(LedgerService.getLedgerEntry).mockResolvedValue({ node } as any);
};

beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(ApiService.fetch).mockResolvedValue(listed);
});

describe('BackendService.getNFTOffered: only what is an open offer in the ledger now', () => {
    it('keeps the URIToken while the sell offer for the account is open', async () => {
        ledgerHas({ ...ownerCase.entryWhileOffered });

        const offers = await BackendService.getNFTOffered(ME);

        expect(LedgerService.getLedgerEntry).toHaveBeenCalledWith({ index: TOKEN });
        expect(offers).toHaveLength(1);
        expect((offers[0] as any).Type).toBe('URIToken');
        expect((offers[0] as any).Destination).toBe(ME);
    });

    it('drops the URIToken after the account accepted the offer (the token stays in the ledger)', async () => {
        ledgerHas({ ...ownerCase.entryAfterBuy });

        expect(await BackendService.getNFTOffered(ME)).toEqual([]);
    });

    it('drops the URIToken after the seller cancelled the offer', async () => {
        const { Amount, Destination, ...withoutOffer } = ownerCase.entryWhileOffered;
        expect(Amount).toBeDefined();
        expect(Destination).toBeDefined();
        ledgerHas(withoutOffer);

        expect(await BackendService.getNFTOffered(ME)).toEqual([]);
    });

    it('keeps an NFTokenOffer that the ledger still has', async () => {
        jest.mocked(ApiService.fetch).mockResolvedValue([{ OfferID: 'A'.repeat(64), ledger_close_time: 800000000 }]);
        ledgerHas({
            LedgerEntryType: 'NFTokenOffer',
            index: 'A'.repeat(64),
            Flags: 1,
            Owner: 'rBadgerMyWvgSMLxh87tbFVCykXqMzZzP9',
            Destination: ME,
            Amount: '0',
            NFTokenID: 'B'.repeat(64),
        });

        const offers = await BackendService.getNFTOffered(ME);

        expect(offers).toHaveLength(1);
        expect((offers[0] as any).Type).toBe('NFTokenOffer');
    });

    it('drops an entry that the ledger no longer has', async () => {
        jest.mocked(LedgerService.getLedgerEntry).mockResolvedValue({ error: 'entryNotFound' } as any);

        expect(await BackendService.getNFTOffered(ME)).toEqual([]);
    });
});
