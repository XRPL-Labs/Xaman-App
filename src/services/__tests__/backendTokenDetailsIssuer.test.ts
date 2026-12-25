/**
 * The name and icon of a token come from the token list. One party of the list can have more than one issuing
 * account, and the list has one entry per code: an entry counts only for the issuer that it names.
 */
import BackendService from '../BackendService';
import ApiService from '../ApiService';
import CurrencyRepository from '@store/repositories/currency';

jest.mock('@services/ApiService', () => ({ __esModule: true, default: { fetch: jest.fn() } }));
jest.mock('@services/NetworkService', () => ({ __esModule: true, default: {
    getConnectionDetails: jest.fn(), getNetwork: jest.fn(),
} }));
jest.mock('@services/LoggerService', () => ({ __esModule: true, default: {
    createLogger: () => ({ debug: jest.fn(), warn: jest.fn(), error: jest.fn() }),
} }));
jest.mock('@store/repositories/currency', () => ({ __esModule: true, default: {
    findBy: jest.fn(), update: jest.fn(), updateCurrencyDetails: jest.fn(),
} }));

const IssuerA = 'rhpHaFggC92ELty3n3yDEtuFgWxXWkUFET';
const IssuerB = 'rUwaiErsYE5kibUUtaPczXZVVd73VNy4R9';

const stored = (currencyCode: string) => ({
    id: `${IssuerA}.${currencyCode}`, issuer: IssuerA, currencyCode,
    name: '', avatarUrl: '', issuerAvatarUrl: '', issuerName: '', shortlist: false, xappIdentifier: '',
});

const results = () => ({ isEmpty: () => false, [Symbol.iterator]: [stored('AAA'), stored('BBB')][Symbol.iterator]
    .bind([stored('AAA'), stored('BBB')]) });

describe('BackendService.syncTokensDetails', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        jest.mocked(CurrencyRepository.findBy).mockReturnValue(results() as any);
        jest.mocked(ApiService.fetch).mockResolvedValue({
            details: {
                Party: {
                    name: 'Party', avatar: 'https://example.test/party.png',
                    currencies: {
                        // this code is of this issuer
                        AAA: { issuer: IssuerA, currency: 'AAA', name: 'Token A', avatar: 'https://example.test/a.png',
                            shortlist: 1, xapp_identifier: null },
                        // this code is of the other issuing account of the party
                        BBB: { issuer: IssuerB, currency: 'BBB', name: 'Token B', avatar: 'https://example.test/b.png',
                            shortlist: 1, xapp_identifier: null },
                    },
                },
            },
        });
    });

    it('gives a token the name and icon of its own entry', async () => {
        await BackendService.syncTokensDetails(IssuerA);
        expect(CurrencyRepository.updateCurrencyDetails).toHaveBeenCalledWith(expect.objectContaining({
            id: `${IssuerA}.AAA`, name: 'Token A', avatarUrl: 'https://example.test/a.png', issuerName: 'Party',
        }));
    });

    it('does not give a token the name and icon of an entry of another issuer with the same code', async () => {
        await BackendService.syncTokensDetails(IssuerA);
        const calls = jest.mocked(CurrencyRepository.updateCurrencyDetails).mock.calls.map(([details]) => details);
        const forB = calls.find((details) => details.id === `${IssuerA}.BBB`);
        // the issuer of the party is known, the token is not
        expect(forB).toEqual(expect.objectContaining({ name: '', avatarUrl: '', issuerName: 'Party' }));
        expect(calls.some((details) => details.name === 'Token B')).toBe(false);
    });
});
