/**
 * The holder index of the selected account (issue 726): AccountService counts the lines of the holders of each
 * token that the account issues from the same ledger pages as the stored lines (no extra request), and publishes
 * the index only when every page came in. The stored lines stay as they were.
 */
import AccountService from '../AccountService';
import LedgerService from '../LedgerService';
import BackendService from '../BackendService';
import NetworkService from '../NetworkService';
import { AccountRepository, CurrencyRepository } from '@store/repositories';
import { addIssuerHolder, type IssuerHolders } from '@common/utils/issuerHolders';
import { homeTokenRows, isDisplayRow } from '@components/Modules/AssetsList/Tokens/holderRows';
import TrustLine from '@store/models/objects/trustLine';

jest.mock('@services/LedgerService', () => ({ __esModule: true, default: {
    getAccountInfo: jest.fn(), getFilteredAccountLines: jest.fn(),
    getAccountObligations: jest.fn(), getAccountMPTFullDetails: jest.fn(),
} }));
jest.mock('@services/BackendService', () => ({ __esModule: true, default: {
    getAccountExtAssets: jest.fn(),
} }));
jest.mock('@services/NetworkService', () => ({ __esModule: true, default: {
    getNetwork: jest.fn(), getNetworkId: jest.fn(),
} }));
jest.mock('@services/LoggerService', () => ({ __esModule: true, default: {
    createLogger: () => ({ debug: jest.fn(), warn: jest.fn(), error: jest.fn() }),
} }));
jest.mock('@store/repositories', () => ({
    AccountRepository: { updateDetails: jest.fn(), findOne: jest.fn() },
    CoreRepository: { getDefaultAccount: () => ({ address: 'rTheIssuingAccount' }) },
    CurrencyRepository: { upsert: jest.fn() },
}));

const ISSUER = 'rTheIssuingAccount';
const mainnet = { id: 'mainnet', key: 'MAINNET', networkId: 0, name: 'XRP Ledger' };
const testnet = { id: 'testnet', key: 'TESTNET', networkId: 1, name: 'XRPL Testnet' };

// the lines of the ledger pages: two holders of USD (one stored: the account froze it), one token it holds
const frozenHolder = { account: 'rH1', currency: 'USD', balance: '-7', limit: '0', limit_peer: '100', freeze: true };
const plainHolder = { account: 'rH2', currency: 'USD', balance: '-1', limit: '0', limit_peer: '100' };
const ownToken = { account: 'rGate', currency: 'EUR', balance: '5', limit: '100', limit_peer: '0' };
const stored = [frozenHolder, ownToken];

const pages = (complete: boolean) => async (
    _account: string, visit?: (line: any) => void, onComplete?: () => void,
) => {
    [frozenHolder, plainHolder, ownToken].forEach((line) => visit?.(line));
    if (complete) onComplete?.();
    return stored as any;
};

beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(NetworkService.getNetwork).mockReturnValue(mainnet as any);
    jest.mocked(LedgerService.getAccountInfo).mockResolvedValue({
        account_data: { Balance: '1000000', Sequence: 1 }, account_flags: { defaultRipple: true },
    } as any);
    jest.mocked(LedgerService.getAccountObligations).mockResolvedValue([]);
    jest.mocked(LedgerService.getAccountMPTFullDetails).mockResolvedValue([]);
    jest.mocked(BackendService.getAccountExtAssets).mockResolvedValue([]);
    jest.mocked(AccountRepository.updateDetails).mockResolvedValue({} as any);
    jest.mocked(CurrencyRepository.upsert).mockImplementation(async (currency) => currency as any);
});

it('counts the holders per token from the same pages, keeps the stored lines, and tells the list', async () => {
    jest.mocked(LedgerService.getFilteredAccountLines).mockImplementation(pages(true));
    const updated = jest.fn();
    AccountService.on('issuerHoldersUpdated', updated);
    await AccountService.updateAccountInfo(ISSUER);
    AccountService.off('issuerHoldersUpdated', updated);

    const groups = AccountService.getIssuerHolders(ISSUER, mainnet as any);
    expect([...groups!.keys()]).toEqual(['USD']);
    expect(groups!.get('USD')!.count).toBe(2);
    expect(groups!.get('USD')!.lines.map((line) => line.account)).toEqual(['rH1', 'rH2']);
    expect(updated).toHaveBeenCalledWith(ISSUER);
    // one request for the lines, as before; the stored lines are the ones with the own reserve
    expect(LedgerService.getFilteredAccountLines).toHaveBeenCalledTimes(1);
    const { lines } = jest.mocked(AccountRepository.updateDetails).mock.calls[0][1] as any;
    expect(lines.map((line: any) => line.currency.id)).toEqual(['rH1.USD', 'rGate.EUR']);
    // the index is for this account on this network only
    expect(AccountService.getIssuerHolders(ISSUER, testnet as any)).toBeUndefined();
    expect(AccountService.getIssuerHolders('rSomeoneElse', mainnet as any)).toBeUndefined();
});

it('a page that did not come in: no index (the list shows every stored row, as before)', async () => {
    jest.mocked(LedgerService.getFilteredAccountLines).mockImplementation(pages(true));
    await AccountService.updateAccountInfo(ISSUER);
    expect(AccountService.getIssuerHolders(ISSUER, mainnet as any)).toBeDefined();

    jest.mocked(LedgerService.getFilteredAccountLines).mockImplementation(pages(false));
    await AccountService.updateAccountInfo(ISSUER);
    expect(AccountService.getIssuerHolders(ISSUER, mainnet as any)).toBeUndefined();
});

it('an account that issues nothing: an empty index', async () => {
    jest.mocked(LedgerService.getFilteredAccountLines).mockImplementation(async (_account, visit, onComplete) => {
        visit?.(ownToken as any);
        onComplete?.();
        return [ownToken] as any;
    });
    await AccountService.updateAccountInfo(ISSUER);
    expect(AccountService.getIssuerHolders(ISSUER, mainnet as any)?.size).toBe(0);
});

/* Fix round (issue 726, third round) ==================================================================== */
describe('lines of holders only for an account that really issues', () => {
    // a line that a stranger opened to the account: the stranger trusts it, nothing is owed (not stored on our side:
    // the reserve is the stranger's); our side has No Ripple, as the ledger sets it without DefaultRipple
    const stranger = (peer: string, currency: string) => ({
        account: peer, currency, balance: '0', limit: '0', limit_peer: '1000000', no_ripple: true,
    });
    const strangerLines = [
        stranger('rStranger1', 'USD'),
        stranger('rStranger2', 'SCM'),
        stranger('rStranger3', '46524545544F4B454E5300000000000000000000'),
    ];
    const syncWith = (lines: any[], flags: any, obligations: any[] = []) => {
        jest.mocked(LedgerService.getAccountInfo).mockResolvedValue({
            account_data: { Balance: '1000000', Sequence: 1 }, account_flags: flags,
        } as any);
        jest.mocked(LedgerService.getAccountObligations).mockResolvedValue(obligations);
        jest.mocked(LedgerService.getFilteredAccountLines).mockImplementation(async (_account, visit, onComplete) => {
            lines.forEach((line) => visit?.(line));
            onComplete?.();
            return [ownToken] as any;
        });
        return AccountService.updateAccountInfo(ISSUER);
    };
    // the stored rows of Home, as Realm gives them (not an array)
    const storedRows = (rows: TrustLine[]) => ({ *[Symbol.iterator]() { yield* rows; } }) as unknown as TrustLine[];
    const row = (peer: string, currency: string, fields: Partial<TrustLine> = {}) =>
        Object.assign(Object.create(TrustLine.prototype), {
            id: `${peer}.${currency}`, currency: { id: `${peer}.${currency}`, issuer: peer, currencyCode: currency },
            balance: '5', limit: '100', limit_peer: '0', ...fields,
        }) as TrustLine;

    it.each([
        ['no DefaultRipple', { defaultRipple: false }],
        ['no flags in the reply', undefined],
    ])('an account that only holds tokens (%s) and gets lines from strangers: Home as before', async (_name, flags) => {
        // the index alone would count each stranger as a holder (one group per currency code)
        const counted: IssuerHolders = new Map();
        strangerLines.forEach((line) => addIssuerHolder(counted, line as any, flags?.defaultRipple));
        expect(counted.size).toBe(3);

        await syncWith([...strangerLines, ownToken], flags);
        const groups = AccountService.getIssuerHolders(ISSUER, mainnet as any);
        expect(groups?.size).toBe(0);
        const home = storedRows([row('rGate', 'EUR')]);
        expect(homeTokenRows(home, ISSUER, groups)).toBe(home);
    });

    it('an account with DefaultRipple and a holder at zero: the zero total of that token shows', async () => {
        await syncWith([{ ...stranger('rHolder', 'ABC'), no_ripple: false }, ownToken], { defaultRipple: true });
        const groups = AccountService.getIssuerHolders(ISSUER, mainnet as any);
        expect([...groups!.keys()]).toEqual(['ABC']);
        const rows = homeTokenRows(storedRows([row('rGate', 'EUR')]), ISSUER, groups);
        expect(rows.map((item) => [item.currency.currencyCode, item.balance, !!item.obligation])).toEqual([
            ['EUR', '5', false], ['ABC', '0', true],
        ]);
    });

    // The account issues (a token in circulation), so its index counts each line on its issuer side. A stranger's
    // line in another currency looks the same as the first holder of a new token of the account: the app can not
    // tell them apart. Home then shows a zero total of that currency, display only (no Send, no favorite), with a
    // "Holders" button to that one line. The open choice is in the PR text.
    it('one token in circulation and a stranger\'s line in another currency: a zero total of it', async () => {
        const holder = { account: 'rHolder', currency: 'USD', balance: '-10', limit: '0', limit_peer: '100' };
        const obligation = {
            account: ISSUER, currency: 'USD', balance: '-10', limit: '0', limit_peer: '0', obligation: true,
        };
        await syncWith([holder, stranger('rStranger2', 'SCM'), ownToken], { defaultRipple: false }, [obligation]);
        const groups = AccountService.getIssuerHolders(ISSUER, mainnet as any);
        expect([...groups!.keys()]).toEqual(['USD', 'SCM']);
        const total = row(ISSUER, 'USD', { balance: '-10', limit: '0', obligation: true });
        const rows = homeTokenRows(storedRows([total, row('rGate', 'EUR')]), ISSUER, groups);
        expect(rows.map((item) => [item.currency.currencyCode, item.balance])).toEqual([
            ['USD', '-10'], ['EUR', '5'], ['SCM', '0'],
        ]);
        expect(isDisplayRow(rows[2])).toBe(true);
    });
});

describe('a sync that changes nothing gives Home nothing new', () => {
    const syncs = async (count: number, flags: any) => {
        jest.mocked(LedgerService.getAccountInfo).mockResolvedValue({
            account_data: { Balance: '1000000', Sequence: 1 }, account_flags: flags,
        } as any);
        // first no index (a page that did not come in), then complete syncs
        jest.mocked(LedgerService.getFilteredAccountLines).mockImplementation(pages(false));
        await AccountService.updateAccountInfo(ISSUER);
        expect(AccountService.getIssuerHolders(ISSUER, mainnet as any)).toBeUndefined();
        jest.mocked(LedgerService.getFilteredAccountLines).mockImplementation(pages(true));
        const updated = jest.fn();
        const seen: unknown[] = [];
        AccountService.on('issuerHoldersUpdated', updated);
        for (let i = 0; i < count; i++) {
            await AccountService.updateAccountInfo(ISSUER);
            seen.push(AccountService.getIssuerHolders(ISSUER, mainnet as any));
        }
        AccountService.off('issuerHoldersUpdated', updated);
        return { updated, seen };
    };

    it('an account that issues nothing: one shared empty index, told once', async () => {
        const { updated, seen } = await syncs(3, { defaultRipple: false });
        expect((seen[0] as Map<string, unknown>).size).toBe(0);
        expect(seen[1]).toBe(seen[0]);
        expect(seen[2]).toBe(seen[0]);
        expect(updated).toHaveBeenCalledTimes(1);
    });

    it('an issuer: a new index with each sync, told each time (its list builds again)', async () => {
        const { updated, seen } = await syncs(2, { defaultRipple: true });
        expect((seen[0] as Map<string, unknown>).size).toBe(1);
        expect(seen[1]).not.toBe(seen[0]);
        expect(updated).toHaveBeenCalledTimes(2);
    });
});
