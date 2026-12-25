/**
 * Send, step "Details" (issue 718): the balance check reads the line from the ledger. The ledger gives the balance
 * WITH the amount that an escrow locks; the check must take that part out, as the token list does.
 * The line is a real one (Xahau Testnet, a token escrow of 5 of 100 ESC): fixtures/lockedBalanceCases.json.
 */
import { RippleStateToTrustLine } from '@common/libs/ledger/parser/entry';
import LedgerService from '@services/LedgerService';

import DetailsStep from '../Steps/Details/DetailsStep';

import cases from '@common/utils/__tests__/fixtures/lockedBalanceCases.json';

jest.mock('../Steps', () => ({}));
jest.mock('@components/General', () => ({}));
jest.mock('@components/Modules', () => ({}));
jest.mock('../styles', () => ({}));
jest.mock('../Steps/Details/styles', () => ({}));
jest.mock('@services/LedgerService');
jest.mock('@services/NetworkService');
jest.mock('@common/helpers/interface', () => ({ Prompt: jest.fn() }));
jest.mock('@common/helpers/navigator', () => ({ Navigator: { showAlertModal: jest.fn() } }));
jest.mock('@store/repositories', () => ({
    AccountRepository: { getSpendableAccounts: () => [] },
    CoreRepository: { getSettings: () => ({ account: {} }) },
}));

const holder = cases.accounts.find((account) => account.label === 'HL')!;
const escrowLine = RippleStateToTrustLine(holder.lines[0].state as any, holder.address);

const detailsWith = (line: object | undefined) => {
    (LedgerService.getFilteredAccountLine as jest.Mock).mockResolvedValue(line);
    const view = new DetailsStep({});
    view.context = {
        source: { address: holder.address, balance: 10 },
        token: {
            balance: 95,
            currency: { currencyCode: 'ESC', issuer: escrowLine.account },
            isMPToken: () => false,
        },
    } as any;
    return view;
};

it('the line of the ledger has 100 ESC with 5 locked', () => {
    expect(escrowLine).toMatchObject({ balance: '100', locked_balance: '5' });
});

it('can spend 95 ESC of the line with an escrow: not the 100 of the ledger balance', async () => {
    await expect(detailsWith(escrowLine).getAvailableBalance()).resolves.toBe('95');
});

it('a line without a locked amount: the balance of the ledger, as before', async () => {
    await expect(detailsWith({ ...escrowLine, locked_balance: undefined }).getAvailableBalance()).resolves.toBe('100');
});

it('no line from the ledger: the stored balance of the token list, as before', async () => {
    await expect(detailsWith(undefined).getAvailableBalance()).resolves.toBe(95);
});
