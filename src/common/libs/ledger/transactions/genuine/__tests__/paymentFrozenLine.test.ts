/**
 * The check "frozen by the issuer" of the send flow (issue 718), with real ledger entries.
 *
 * The line of the sender comes from `LedgerService.getFilteredAccountLine`, which reads the RippleState entry
 * and gives it to `RippleStateToTrustLine`. Before issue 718 that parser never set `freeze_peer`, so the check
 * was dead. The entries here are the ones of src/common/utils/__tests__/fixtures/trustLineCases.json
 * (Xahau Testnet): the issuer ISS froze the FRZ line of H2; HOLD holds FRZ too and is not frozen.
 */

import Localize from '@locale';

import LedgerService from '@services/LedgerService';

import { Payment, PaymentValidation } from '../Payment';

import cases from '../../../../../utils/__tests__/fixtures/trustLineCases.json';

jest.mock('@services/NetworkService');

const view = (label: string) => {
    const found = cases.accounts.find(
        (a) => a.network === 'xahau' && a.snapshot === 'freeze-cases' && a.label === label,
    );
    if (!found) {
        throw new Error(`no fixture for ${label}`);
    }
    return found;
};

const ISSUER = view('ISS').address;
const FROZEN = view('H2').address;
const NOT_FROZEN = view('HOLD').address;
const FROZEN_TEXT = 'send.trustLineIsFrozenByIssuer';

// the RippleState entry between two accounts, as `ledger_entry` gives it
const entryOf = (account: string, peer: string, currency: string) => {
    const owner = cases.accounts.find(
        (a) => a.network === 'xahau' && a.snapshot === 'freeze-cases' && a.address === account,
    );
    const line = owner?.lines.find((l) => l.currency === currency && view(l.peer).address === peer);
    return line ? { node: line.state } : { error: 'entryNotFound' };
};

const payment = (Account: string, Destination: string, value = '1') =>
    new Payment({
        TransactionType: 'Payment',
        Account,
        Destination,
        Amount: { currency: 'FRZ', issuer: ISSUER, value },
    } as any);

describe('PaymentValidation: a token that the issuer froze', () => {
    let frozenText: string;

    beforeAll(() => {
        frozenText = Localize.t(FROZEN_TEXT, { currency: 'FRZ' });
    });

    beforeEach(() => {
        jest.spyOn(LedgerService, 'getAccountInfo').mockResolvedValue({ account_data: { Flags: 0 } } as any);
        jest.spyOn(LedgerService, 'getLedgerEntry').mockImplementation((request: any) => {
            const [account, peer] = request.ripple_state.accounts;
            return Promise.resolve(entryOf(account, peer, request.ripple_state.currency) as any);
        });
    });

    afterEach(() => jest.restoreAllMocks());

    it('reads the freeze of the issuer from the ledger entry', async () => {
        const frozen = await LedgerService.getFilteredAccountLine(FROZEN, { issuer: ISSUER, currency: 'FRZ' });
        const notFrozen = await LedgerService.getFilteredAccountLine(NOT_FROZEN, { issuer: ISSUER, currency: 'FRZ' });

        expect(frozen).toMatchObject({ balance: '10', freeze_peer: true, freeze: false });
        expect(notFrozen).toMatchObject({ freeze_peer: false, freeze: false });
    });

    it('refuses a payment of the frozen holder to another holder, with the text about the freeze', async () => {
        await expect(PaymentValidation(payment(FROZEN, NOT_FROZEN))).rejects.toThrow(new Error(frozenText));
    });

    it('takes a payment of the frozen holder to the issuer itself: the ledger takes that too', async () => {
        await expect(PaymentValidation(payment(FROZEN, ISSUER))).resolves.toBeUndefined();
    });

    it('takes a payment of a holder that is not frozen, as before', async () => {
        // to the frozen holder (its line has a limit: the ledger takes this payment on Xahau Testnet)
        await expect(PaymentValidation(payment(NOT_FROZEN, FROZEN))).resolves.toBeUndefined();
        await expect(PaymentValidation(payment(NOT_FROZEN, ISSUER))).resolves.toBeUndefined();
    });

    it('blocks transfers during a global freeze and allows direct redemption', async () => {
        jest.spyOn(LedgerService, 'getAccountInfo').mockResolvedValue({ account_data: { Flags: 0x00400000 } } as any);
        const text = Localize.t('send.issuerHasGlobalFreeze', { currency: 'FRZ' });
        // the text says what the issuer did and what it means; it does not repeat an address
        expect(text).toContain('Global Freeze');
        expect(text).not.toContain(ISSUER);
        await expect(PaymentValidation(payment(NOT_FROZEN, FROZEN))).rejects.toThrow(new Error(text));
        await expect(PaymentValidation(payment(NOT_FROZEN, ISSUER))).resolves.toBeUndefined();
    });

    it('asks the ledger for the issuer of the token, not for the sender', async () => {
        const info = jest.spyOn(LedgerService, 'getAccountInfo');
        await PaymentValidation(payment(NOT_FROZEN, FROZEN));
        expect(info).toHaveBeenCalledTimes(1);
        expect(info).toHaveBeenCalledWith(ISSUER);
    });

    it.each([
        ['an error of the node', () => Promise.resolve({ error: 'actNotFound' } as any)],
        ['no answer', () => Promise.resolve(undefined as any)],
        ['an answer without the account', () => Promise.resolve({} as any)],
        ['a call that fails', () => Promise.reject(new Error('timeout'))],
    ])('does not refuse a payment when the state of the issuer is not known: %s', async (_name, answer) => {
        jest.spyOn(LedgerService, 'getAccountInfo').mockImplementation(answer);
        // as before the Global Freeze check: the payment goes on, and the freeze of the line is still read
        await expect(PaymentValidation(payment(NOT_FROZEN, FROZEN))).resolves.toBeUndefined();
        await expect(PaymentValidation(payment(FROZEN, NOT_FROZEN))).rejects.toThrow(new Error(frozenText));
    });

    it('refuses receipt on a deeply frozen destination line', async () => {
        const original = LedgerService.getFilteredAccountLine;
        jest.spyOn(LedgerService, 'getFilteredAccountLine').mockImplementation(async (address, peer) => {
            const line = await original(address, peer);
            return address === FROZEN ? { ...line!, deep_freeze_peer: true } : line;
        });
        const text = Localize.t('send.recipientTrustLineIsDeepFrozenByIssuer', { currency: 'FRZ' });
        expect(text).not.toContain(FROZEN);
        await expect(PaymentValidation(payment(NOT_FROZEN, FROZEN))).rejects.toThrow(new Error(text));
    });

    it('says that the recipient set the deep freeze, when it is on the own side of the destination', async () => {
        const original = LedgerService.getFilteredAccountLine;
        jest.spyOn(LedgerService, 'getFilteredAccountLine').mockImplementation(async (address, peer) => {
            const line = await original(address, peer);
            return address === FROZEN ? { ...line!, deep_freeze: true } : line;
        });
        const text = Localize.t('send.recipientTrustLineIsDeepFrozenByRecipient', { currency: 'FRZ' });
        expect(text).not.toBe(Localize.t('send.recipientTrustLineIsDeepFrozenByIssuer', { currency: 'FRZ' }));
        await expect(PaymentValidation(payment(NOT_FROZEN, FROZEN))).rejects.toThrow(new Error(text));
    });

    it('says that the account set the deep freeze itself, and where it lifts it', async () => {
        const original = LedgerService.getFilteredAccountLine;
        jest.spyOn(LedgerService, 'getFilteredAccountLine').mockImplementation(async (address, peer) => {
            const line = await original(address, peer);
            return address === NOT_FROZEN ? { ...line!, deep_freeze: true } : line;
        });
        const text = Localize.t('send.trustLineIsDeepFrozenByYou', {
            currency: 'FRZ',
            unfreeze: Localize.t('asset.unfreeze'),
        });
        expect(text).toContain(`'${Localize.t('asset.unfreeze')}'`);
        expect(text).not.toContain('%{');
        await expect(PaymentValidation(payment(NOT_FROZEN, FROZEN))).rejects.toThrow(new Error(text));
        // to the issuer itself: still possible
        await expect(PaymentValidation(payment(NOT_FROZEN, ISSUER))).resolves.toBeUndefined();
    });

    it('gives the text about the issuer when the issuer froze the line, also with an own deep freeze', async () => {
        const original = LedgerService.getFilteredAccountLine;
        jest.spyOn(LedgerService, 'getFilteredAccountLine').mockImplementation(async (address, peer) => {
            const line = await original(address, peer);
            return address === FROZEN ? { ...line!, deep_freeze: true } : line;
        });
        // FROZEN has `freeze_peer` in the fixture: the account cannot lift that one
        await expect(PaymentValidation(payment(FROZEN, NOT_FROZEN))).rejects.toThrow(new Error(frozenText));
    });

    it('explains each refusal in plain words: what, why, and who can lift it', () => {
        const texts = [
            'send.trustLineIsFrozenByIssuer', 'send.trustLineIsDeepFrozenByYou',
            'send.recipientTrustLineIsDeepFrozenByIssuer', 'send.recipientTrustLineIsDeepFrozenByRecipient',
            'send.issuerHasGlobalFreeze',
        ].map((key) => Localize.t(key, { currency: 'FRZ', unfreeze: 'Unfreeze' }));
        texts.forEach((text) => {
            expect(text).toContain('FRZ');
            expect(text).toContain('\n\n');
            expect(text).not.toContain('%{');
            expect(text).not.toMatch(/\br[1-9A-HJ-NP-Za-km-z]{24,34}\b/);
        });
        expect(new Set(texts).size).toBe(texts.length);
    });

    it('still refuses more than the balance of a holder that is not frozen: the text about the balance', async () => {
        await expect(PaymentValidation(payment(NOT_FROZEN, FROZEN, '1000'))).rejects.toThrow(
            /spendable|balance/i,
        );
        await expect(PaymentValidation(payment(NOT_FROZEN, FROZEN, '1000'))).rejects.not.toThrow(
            new Error(frozenText),
        );
    });
});
