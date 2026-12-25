/**
 * The name and icon of a token are read again from the token list when the app has them for longer than
 * one hour (it was six hours: a change in the list took too long to show).
 */
import ResolverService, { TOKEN_DETAILS_MAX_AGE_HOURS } from '@services/ResolverService';
import BackendService from '@services/BackendService';

jest.mock('@store/repositories/contact', () => ({
    __esModule: true,
    default: { on: jest.fn(), off: jest.fn(), findOne: jest.fn() },
}));

jest.mock('@store/repositories/account', () => ({
    __esModule: true,
    default: { on: jest.fn(), off: jest.fn(), findOne: jest.fn(() => null) },
}));

jest.mock('@store/repositories', () => ({
    CurrencyRepository: { on: jest.fn(), off: jest.fn(), findAll: jest.fn(() => []), update: jest.fn() },
}));

jest.mock('@services/BackendService', () => ({
    __esModule: true,
    default: { getAddressInfo: jest.fn(), syncTokensDetails: jest.fn() },
}));

jest.mock('@services/LedgerService', () => ({ __esModule: true, default: {} }));

jest.mock('@services/LoggerService', () => ({
    __esModule: true,
    default: { createLogger: () => ({ error: jest.fn(), warn: jest.fn(), debug: jest.fn() }) },
}));

const Issuer = 'rhpHaFggC92ELty3n3yDEtuFgWxXWkUFET';
const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60 * 1000);

describe('ResolverService: refresh of token details', () => {
    const sync = BackendService.syncTokensDetails as jest.Mock;
    const upsert = async (updatedAt: Date) => {
        await (ResolverService as any).onCurrencyUpsert({ issuer: Issuer, updatedAt });
        // the request goes through a queue
        await new Promise((resolve) => { setImmediate(resolve); });
    };

    beforeEach(async () => {
        jest.clearAllMocks();
        sync.mockResolvedValue(undefined);
        await ResolverService.initialize();
    });

    it('the limit is one hour', () => {
        expect(TOKEN_DETAILS_MAX_AGE_HOURS).toBe(1);
    });

    it('details of less than one hour old are not read again', async () => {
        await upsert(minutesAgo(5));
        await upsert(minutesAgo(59));
        expect(sync).not.toHaveBeenCalled();
    });

    it('details of more than one hour old are read again, for the issuer of the token', async () => {
        await upsert(minutesAgo(61));
        expect(sync).toHaveBeenCalledTimes(1);
        expect(sync).toHaveBeenCalledWith(Issuer);
    });
});
