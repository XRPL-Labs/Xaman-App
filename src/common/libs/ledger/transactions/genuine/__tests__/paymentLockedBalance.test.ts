/**
 * PaymentValidation with a locked amount on the line of the sender (issue 718): the ledger gives the balance WITH
 * the amount that an escrow locks, and does not let that part go. The line is a real one (Xahau Testnet, a token
 * escrow of 5 of 100 ESC): src/common/utils/__tests__/fixtures/lockedBalanceCases.json.
 */
import Localize from '@locale';

import LedgerService from '@services/LedgerService';
import { RippleStateToTrustLine } from '@common/libs/ledger/parser/entry';
import cases from '@common/utils/__tests__/fixtures/lockedBalanceCases.json';

import { Payment, PaymentValidation } from '../Payment';

jest.mock('@services/NetworkService');

const accountOf = (label: string) => cases.accounts.find((account) => account.label === label)!;
const HOLDER = accountOf('HL');
const OTHER = accountOf('HH');
const ISSUER = accountOf('ISS').address;
const lineOf = (account: typeof HOLDER) => RippleStateToTrustLine(account.lines[0].state as any, account.address);

const payment = (value: string, extra: Record<string, unknown> = {}) =>
    new Payment({
        TransactionType: 'Payment',
        Account: HOLDER.address,
        Destination: OTHER.address,
        Amount: { currency: 'ESC', issuer: ISSUER, value },
        ...extra,
    } as any);

const TF_PARTIAL_PAYMENT = 131072;

beforeEach(() => {
    jest.spyOn(LedgerService, 'getAccountInfo').mockResolvedValue({ account_data: { Flags: 0 } } as any);
    jest.spyOn(LedgerService, 'getFilteredAccountLine').mockImplementation(async (account) =>
        account === HOLDER.address ? lineOf(HOLDER) : lineOf(OTHER),
    );
});

afterEach(() => jest.restoreAllMocks());

it('the sender holds 100 ESC, 5 of them locked', () => {
    expect(lineOf(HOLDER)).toMatchObject({ balance: '100', locked_balance: '5' });
});

it('takes a payment of what is not locked', async () => {
    await expect(PaymentValidation(payment('95'))).resolves.toBeUndefined();
});

it('refuses a payment that needs the locked part, and gives the amount that can be spent', async () => {
    const text = Localize.t('send.insufficientBalanceSpendableBalance', {
        spendable: Localize.formatNumber(95),
        currency: 'ESC',
    });
    await expect(PaymentValidation(payment('96'))).rejects.toThrow(new Error(text));
});

// A SendMax is a maximum: the ledger spends only what the delivery costs (3 ESC of the 95 that are not locked),
// so the check is the one of the balance, as before issue 718.
it('takes a payment with a SendMax of the full balance that costs less than the part that is not locked', async () => {
    const tx = payment('1000000', {
        Amount: '1000000',
        SendMax: { currency: 'ESC', issuer: ISSUER, value: '100' },
    });
    expect(tx.SendMax).toMatchObject({ currency: 'ESC', value: '100' });
    await expect(PaymentValidation(tx)).resolves.toBeUndefined();
});

// A partial payment delivers what the line can give (95 of the 100): the ledger takes it.
it('takes a partial payment of the full balance', async () => {
    const tx = payment('100', { Flags: TF_PARTIAL_PAYMENT });
    expect(tx.Flags?.tfPartialPayment).toBe(true);
    await expect(PaymentValidation(tx)).resolves.toBeUndefined();
});

it('still refuses the same full balance without a SendMax and without a partial payment (the Send flow)', async () => {
    const text = Localize.t('send.insufficientBalanceSpendableBalance', {
        spendable: Localize.formatNumber(95),
        currency: 'ESC',
    });
    await expect(PaymentValidation(payment('100'))).rejects.toThrow(new Error(text));
});

it('still refuses a SendMax over the balance itself, with the balance as before', async () => {
    const tx = payment('1000000', {
        Amount: '1000000',
        SendMax: { currency: 'ESC', issuer: ISSUER, value: '101' },
    });
    const text = Localize.t('send.insufficientBalanceSpendableBalance', {
        spendable: Localize.formatNumber(100),
        currency: 'ESC',
    });
    await expect(PaymentValidation(tx)).rejects.toThrow(new Error(text));
});
