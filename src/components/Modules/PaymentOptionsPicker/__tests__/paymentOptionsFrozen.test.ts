import LedgerService from '@services/LedgerService';
import { RippleStateToTrustLine } from '@common/libs/ledger/parser/entry';

import lockedCases from '@common/utils/__tests__/fixtures/lockedBalanceCases.json';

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

/**
 * The amount that an escrow locks on a line (a token escrow on Xahau) can not be spent (issue 718). The line is a
 * REAL escrow line of Xahau Testnet (fixtures/lockedBalanceCases.json): a balance of 100 ESC, 5 of them locked,
 * read through the parser as the Send flow reads it.
 */
describe('the direct option with a locked amount on the line (real escrow line)', () => {
    const holder = lockedCases.accounts.find((a) => a.label === 'HL')!;
    const escrowLine = holder.lines.find((l) => l.peer === 'ISS')!;
    const issuer = lockedCases.accounts.find((a) => a.label === 'ISS')!.address;

    const option = async (value: string, transferRate = 0) => {
        jest.spyOn(LedgerService, 'getFilteredAccountLine').mockResolvedValue(
            RippleStateToTrustLine(escrowLine.state as any, holder.address),
        );
        jest.spyOn(LedgerService, 'getAccountTransferRate').mockResolvedValue(transferRate);
        const amount = { currency: 'ESC', value, issuer };
        const picker = new PaymentOptionsPicker({ source: holder.address, destination: 'rOther', amount } as any);
        return picker.fetchLocalOption();
    };

    it('offers the amount that is not locked (95 of 100)', async () => {
        expect(await option('95')).toEqual({
            source_amount: { currency: 'ESC', value: '95', issuer },
            paths_computed: [],
        });
    });

    it('does not offer more than that: the locked 5 can not go', async () => {
        expect(await option('96')).toBeUndefined();
        expect(await option('100')).toBeUndefined();
    });

    it('with a transfer fee of the issuer, the amount with the fee must fit in what is not locked', async () => {
        // 1%: 94 needs 94.94, 95 needs 95.95 (above the 95 that can go)
        expect(await option('94', 1)).toMatchObject({ source_amount: { value: '94.94' } });
        expect(await option('95', 1)).toBeUndefined();
    });
});
