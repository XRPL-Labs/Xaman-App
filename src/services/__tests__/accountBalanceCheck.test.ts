import AccountService from '../AccountService';
import LedgerService from '../LedgerService';
import NetworkService from '../NetworkService';
import { AccountRepository } from '@store/repositories';

jest.mock('@services/LedgerService', () => ({ __esModule: true, default: { getAccountInfo: jest.fn() } }));
jest.mock('@services/BackendService', () => ({ __esModule: true, default: {} }));
jest.mock('@services/NetworkService', () => ({ __esModule: true, default: {
    getNetwork: jest.fn(), getNetworkId: jest.fn(), isConnected: jest.fn(),
} }));
jest.mock('@services/LoggerService', () => ({ __esModule: true, default: {
    createLogger: () => ({ debug: jest.fn(), warn: jest.fn(), error: jest.fn() }),
} }));
jest.mock('@store/repositories', () => ({
    AccountRepository: { findOne: jest.fn() },
    CoreRepository: {},
    CurrencyRepository: {},
}));

const mainnet = { id: 'mainnet', key: 'MAINNET', networkId: 0 };
const xahau = { id: 'xahau', key: 'XAHAU', networkId: 21337 };
let selected = mainnet;
const info = (drops: string) => ({ account_data: { Balance: drops } });
const service = AccountService as any;
let update: jest.SpyInstance;
let now = 1_000_000;

beforeEach(() => {
    jest.clearAllMocks();
    selected = mainnet;
    now += 10 * 60 * 1000;
    jest.spyOn(Date, 'now').mockImplementation(() => now);
    service.accounts = ['rOne', 'rTwo'];
    service.balanceChecks.clear();
    jest.mocked(NetworkService.getNetwork).mockImplementation(() => selected as any);
    jest.mocked(NetworkService.isConnected).mockReturnValue(true);
    jest.mocked(LedgerService.getAccountInfo).mockResolvedValue(info('36140217') as any);
    jest.mocked(AccountRepository.findOne).mockReturnValue({ balance: 36.140217 } as any);
    update = jest.spyOn(AccountService, 'updateAccountInfo').mockResolvedValue(undefined as any);
});

afterEach(() => jest.restoreAllMocks());

it('asks one account_info per own account in view, and only once a minute per network', async () => {
    await AccountService.checkBalances(['rOne', 'rTwo', 'rNotMine']);
    expect(jest.mocked(LedgerService.getAccountInfo).mock.calls).toEqual([['rOne'], ['rTwo']]);
    // the list is opened again, the rows come into view again: nothing is asked
    await AccountService.checkBalances(['rOne', 'rTwo']);
    now += 59 * 1000;
    await AccountService.checkBalances(['rOne', 'rTwo']);
    expect(LedgerService.getAccountInfo).toHaveBeenCalledTimes(2);
    now += 2 * 1000;
    await AccountService.checkBalances(['rOne']);
    expect(LedgerService.getAccountInfo).toHaveBeenCalledTimes(3);
    // another network has its own minute
    selected = xahau;
    await AccountService.checkBalances(['rOne']);
    expect(LedgerService.getAccountInfo).toHaveBeenCalledTimes(4);
});

it('updates the stored details only when the balance is not the stored one', async () => {
    await AccountService.checkBalances(['rOne']);
    expect(update).not.toHaveBeenCalled();
    now += 61 * 1000;
    jest.mocked(LedgerService.getAccountInfo).mockResolvedValue(info('2500000000') as any);
    await AccountService.checkBalances(['rOne']);
    expect(update).toHaveBeenCalledTimes(1);
    expect(update).toHaveBeenCalledWith('rOne');
});

it('asks nothing without a connection, and leaves the stored details as they are after an error', async () => {
    jest.mocked(NetworkService.isConnected).mockReturnValue(false);
    await AccountService.checkBalances(['rOne']);
    expect(LedgerService.getAccountInfo).not.toHaveBeenCalled();
    jest.mocked(NetworkService.isConnected).mockReturnValue(true);
    jest.mocked(LedgerService.getAccountInfo)
        .mockResolvedValueOnce({ error: 'actNotFound' } as any).mockRejectedValueOnce(new Error('timeout'));
    await AccountService.checkBalances(['rOne', 'rTwo']);
    expect(LedgerService.getAccountInfo).toHaveBeenCalledTimes(2);
    expect(update).not.toHaveBeenCalled();
});

it('stops when the network changes during the check', async () => {
    jest.mocked(LedgerService.getAccountInfo).mockImplementationOnce(async () => {
        selected = xahau;
        return info('1') as any;
    });
    await AccountService.checkBalances(['rOne', 'rTwo']);
    expect(LedgerService.getAccountInfo).toHaveBeenCalledTimes(1);
    expect(update).not.toHaveBeenCalled();
});

it('asks one account at a time, also when the list comes to rest again during a check', async () => {
    let open = 0;
    let most = 0;
    jest.mocked(LedgerService.getAccountInfo).mockImplementation(async () => {
        open += 1;
        most = Math.max(most, open);
        await new Promise((resolve) => { setImmediate(resolve); });
        open -= 1;
        return info('36140217') as any;
    });
    service.accounts = ['rOne', 'rTwo', 'rThree', 'rFour'];
    await Promise.all([
        AccountService.checkBalances(['rOne', 'rTwo']),
        AccountService.checkBalances(['rTwo', 'rThree']),
        AccountService.checkBalances(['rThree', 'rFour']),
    ]);
    expect(most).toBe(1);
    expect(LedgerService.getAccountInfo).toHaveBeenCalledTimes(4);
});

it('asks again at once after a request that got no answer', async () => {
    jest.mocked(LedgerService.getAccountInfo).mockRejectedValueOnce(new Error('timeout'));
    await AccountService.checkBalances(['rOne']);
    await AccountService.checkBalances(['rOne']);
    expect(LedgerService.getAccountInfo).toHaveBeenCalledTimes(2);
});
