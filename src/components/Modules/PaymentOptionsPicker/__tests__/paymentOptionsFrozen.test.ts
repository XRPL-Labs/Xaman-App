import LedgerService from '@services/LedgerService';
import PaymentOptionsPicker from '../PaymentOptionsPicker';

jest.mock('@services/NetworkService');
jest.mock('@components/General', () => ({}));
jest.mock('../PaymentOptionItem', () => ({}));
jest.mock('@common/libs/ledger/pathFinding');

afterEach(() => jest.restoreAllMocks());

it.each([
    { destination: 'holder', available: false },
    { destination: 'issuer', available: true },
])('offers a frozen balance for direct redemption only ($destination)', async ({ destination, available }) => {
    jest.spyOn(LedgerService, 'getFilteredAccountLine').mockResolvedValue({ balance: '10', freeze_peer: true } as any);
    jest.spyOn(LedgerService, 'getAccountTransferRate').mockResolvedValue(0);
    const amount = { currency: 'USD', value: '1', issuer: 'issuer' };
    const picker = new PaymentOptionsPicker({ source: 'sender', destination, amount } as any);
    const expected = available ? { source_amount: amount, paths_computed: [] } : undefined;
    expect(await picker.fetchLocalOption()).toEqual(expected);
});
