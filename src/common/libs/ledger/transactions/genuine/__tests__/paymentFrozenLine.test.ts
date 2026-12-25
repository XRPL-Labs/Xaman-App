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

import { Payment, PaymentFreezeWarning, PaymentValidation } from '../Payment';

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
// the texts for a payment that a freeze of each side of one line stops (issue 718)
const BOTH_SIDES_TEXTS = [
    'send.trustLineIsFrozenByIssuerAndYou',
    'send.frozenByIssuerAndYouOnlyBackWithoutExchange',
    'send.issuerHasGlobalFreezeAndDeepFrozenByYou',
    'send.globalFreezeAndDeepFrozenByYouOnlyBackWithoutExchange',
    'send.recipientTrustLineIsFrozenByIssuerAndRecipient',
    'send.ownTrustLineIsFrozenByIssuerAndYouPaymentToYourself',
];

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

    it('names both freezes: a Global Freeze, and an own deep freeze on the line (718)', async () => {
        jest.spyOn(LedgerService, 'getAccountInfo').mockResolvedValue({ account_data: { Flags: 0x00400000 } } as any);
        const original = LedgerService.getFilteredAccountLine;
        jest.spyOn(LedgerService, 'getFilteredAccountLine').mockImplementation(async (address, peer) => {
            const line = await original(address, peer);
            return address === NOT_FROZEN ? { ...line!, freeze: true, deep_freeze: true } : line;
        });
        const both = Localize.t('send.issuerHasGlobalFreezeAndDeepFrozenByYou', {
            currency: 'FRZ',
            unfreeze: Localize.t('asset.unfreeze'),
        });
        await expect(PaymentValidation(payment(NOT_FROZEN, FROZEN))).rejects.toThrow(new Error(both));
        expect(both).toMatch(/Global Freeze[\s\S]*Only the issuer can lift the Global Freeze/);
        expect(both).toContain(`'${Localize.t('asset.unfreeze')}'`);
        await expect(PaymentValidation(payment(NOT_FROZEN, ISSUER))).resolves.toBeUndefined();
    });

    it('names only the Global Freeze when the own freeze is an ordinary one: it does not stop a send', async () => {
        jest.spyOn(LedgerService, 'getAccountInfo').mockResolvedValue({ account_data: { Flags: 0x00400000 } } as any);
        const original = LedgerService.getFilteredAccountLine;
        jest.spyOn(LedgerService, 'getFilteredAccountLine').mockImplementation(async (address, peer) => {
            const line = await original(address, peer);
            return address === NOT_FROZEN ? { ...line!, freeze: true } : line;
        });
        const text = Localize.t('send.issuerHasGlobalFreeze', { currency: 'FRZ' });
        await expect(PaymentValidation(payment(NOT_FROZEN, FROZEN))).rejects.toThrow(new Error(text));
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

    it('names both freezes when the issuer froze the line and the account put a deep freeze on it (718)', async () => {
        const original = LedgerService.getFilteredAccountLine;
        jest.spyOn(LedgerService, 'getFilteredAccountLine').mockImplementation(async (address, peer) => {
            const line = await original(address, peer);
            return address === FROZEN ? { ...line!, freeze: true, deep_freeze: true } : line;
        });
        // FROZEN has `freeze_peer` in the fixture: the account cannot lift that one, it can lift its own
        const text = Localize.t('send.trustLineIsFrozenByIssuerAndYou', {
            currency: 'FRZ',
            unfreeze: Localize.t('asset.unfreeze'),
        });
        await expect(PaymentValidation(payment(FROZEN, NOT_FROZEN))).rejects.toThrow(new Error(text));
        // what to do for each freeze: the issuer for its freeze, "Unfreeze" for the own one
        expect(text).toMatch(/Only the issuer can lift its freeze[\s\S]*contact the issuer/);
        expect(text).toContain(`'${Localize.t('asset.unfreeze')}'`);
        // to the issuer itself: still possible
        await expect(PaymentValidation(payment(FROZEN, ISSUER))).resolves.toBeUndefined();
    });

    it('names only the issuer freeze when the own freeze is an ordinary one: it does not stop a send', async () => {
        const original = LedgerService.getFilteredAccountLine;
        jest.spyOn(LedgerService, 'getFilteredAccountLine').mockImplementation(async (address, peer) => {
            const line = await original(address, peer);
            return address === FROZEN ? { ...line!, freeze: true, deep_freeze_peer: true } : line;
        });
        await expect(PaymentValidation(payment(FROZEN, NOT_FROZEN))).rejects.toThrow(new Error(frozenText));
    });

    it('explains each refusal in plain words: what, why, and who can lift it', () => {
        const texts = [
            'send.trustLineIsFrozenByIssuer', 'send.trustLineIsDeepFrozenByYou',
            'send.recipientTrustLineIsDeepFrozenByIssuer', 'send.recipientTrustLineIsDeepFrozenByRecipient',
            'send.issuerHasGlobalFreeze',
            // issue 718, the cases that the app let through and the ledger refuses
            'send.recipientTrustLineIsFrozenByRecipient', 'send.ownTrustLineIsFrozenPaymentToYourself',
            'send.frozenByIssuerOnlyBackWithoutExchange', 'send.globalFreezeOnlyBackWithoutExchange',
            'send.deepFrozenByYouOnlyBackWithoutExchange',
            // the warning (not a refusal) of the same issue
            'send.amountIssuerHasGlobalFreezeWarning',
            // both sides froze the line: one text names the two freezes (issue 718)
            ...BOTH_SIDES_TEXTS,
        ].map((key) => Localize.t(key, { currency: 'FRZ', unfreeze: 'Unfreeze' }));
        texts.forEach((text) => {
            expect(text).toContain('FRZ');
            expect(text).toContain('\n\n');
            expect(text).not.toContain('%{');
            expect(text).not.toMatch(/\br[1-9A-HJ-NP-Za-km-z]{24,34}\b/);
        });
        expect(new Set(texts).size).toBe(texts.length);
    });

    describe('the cases that the ledger refuses for certain (issue 718)', () => {
        const withLine = (address: string, values: object) => {
            const original = LedgerService.getFilteredAccountLine;
            jest.spyOn(LedgerService, 'getFilteredAccountLine').mockImplementation(async (account, peer) => {
                const line = await original(account, peer);
                return account === address ? { ...line!, ...values } : line;
            });
        };
        // a payment to the issuer that spends FRZ and delivers another asset
        const exchangeToIssuer = (Account: string, Amount: unknown, SendMaxValue = '1') =>
            new Payment({
                TransactionType: 'Payment',
                Account,
                Destination: ISSUER,
                Amount,
                SendMax: { currency: 'FRZ', issuer: ISSUER, value: SendMaxValue },
            } as any);
        // the text of the cause: who froze the token, and who can lift the freeze
        const exchangeText = (key: string) =>
            Localize.t(key, { currency: 'FRZ', unfreeze: Localize.t('asset.unfreeze') });
        const BY_ISSUER = 'send.frozenByIssuerOnlyBackWithoutExchange';
        const GLOBAL_FREEZE = 'send.globalFreezeOnlyBackWithoutExchange';
        const DEEP_BY_YOU = 'send.deepFrozenByYouOnlyBackWithoutExchange';
        // a payment of the account to itself: FRZ in, paid with the native asset (an exchange)
        const toYourself = (Account: string) =>
            new Payment({
                TransactionType: 'Payment',
                Account,
                Destination: Account,
                Amount: { currency: 'FRZ', issuer: ISSUER, value: '1' },
                SendMax: '2000000',
            } as any);
        const ownFreezeText = () =>
            Localize.t('send.ownTrustLineIsFrozenPaymentToYourself', {
                currency: 'FRZ',
                unfreeze: Localize.t('asset.unfreeze'),
            });

        it('refuses a payment to a recipient that froze its own side of the line (ordinary freeze)', async () => {
            withLine(FROZEN, { freeze: true });
            const text = Localize.t('send.recipientTrustLineIsFrozenByRecipient', { currency: 'FRZ' });
            expect(text).not.toContain(FROZEN);
            await expect(PaymentValidation(payment(NOT_FROZEN, FROZEN))).rejects.toThrow(new Error(text));
        });

        it.each([
            ['an ordinary freeze', { freeze: true }],
            ['a deep freeze', { freeze: true, deep_freeze: true }],
        ])('a payment to yourself with %s of your own: the text says "you", and where you lift it', async (
            _name,
            values,
        ) => {
            withLine(NOT_FROZEN, values);
            expect(ownFreezeText()).toContain(`'${Localize.t('asset.unfreeze')}'`);
            expect(ownFreezeText()).not.toMatch(/recipient/i);
            await expect(PaymentValidation(toYourself(NOT_FROZEN))).rejects.toThrow(new Error(ownFreezeText()));
        });

        it.each([
            ['an ordinary freeze', { freeze: true }],
            ['a deep freeze', { freeze: true, deep_freeze: true }],
        ])('a payment to yourself with %s of your own and a deep freeze of the issuer: both freezes (718)', async (
            _name,
            values,
        ) => {
            withLine(NOT_FROZEN, { ...values, deep_freeze_peer: true });
            const text = Localize.t('send.ownTrustLineIsFrozenByIssuerAndYouPaymentToYourself', {
                currency: 'FRZ',
                unfreeze: Localize.t('asset.unfreeze'),
            });
            await expect(PaymentValidation(toYourself(NOT_FROZEN))).rejects.toThrow(new Error(text));
            expect(text).toMatch(/Only the issuer can lift its deep freeze/);
            expect(text).toContain(`'${Localize.t('asset.unfreeze')}'`);
            expect(text).not.toMatch(/recipient/i);
        });

        it('a payment to yourself with only a deep freeze of the issuer: the issuer text, as before', async () => {
            withLine(NOT_FROZEN, { deep_freeze_peer: true });
            const text = Localize.t('send.recipientTrustLineIsDeepFrozenByIssuer', { currency: 'FRZ' });
            await expect(PaymentValidation(toYourself(NOT_FROZEN))).rejects.toThrow(new Error(text));
        });

        it.each([
            ['an ordinary freeze', { freeze: true }],
            ['a deep freeze', { freeze: true, deep_freeze: true }],
        ])('a recipient with %s of its own and a deep freeze of the issuer: both freezes (718)', async (
            _name,
            values,
        ) => {
            withLine(FROZEN, { ...values, deep_freeze_peer: true });
            const text = Localize.t('send.recipientTrustLineIsFrozenByIssuerAndRecipient', { currency: 'FRZ' });
            await expect(PaymentValidation(payment(NOT_FROZEN, FROZEN))).rejects.toThrow(new Error(text));
            expect(text).toMatch(/Only the issuer can lift its deep freeze[\s\S]*Only the recipient can lift/);
        });

        it('a recipient with a deep freeze of its own and a freeze of the issuer: only its own (receipt)', async () => {
            // FROZEN: `freeze_peer` in the fixture (an ordinary freeze of the issuer does not stop receipt)
            withLine(FROZEN, { freeze: true, deep_freeze: true });
            const text = Localize.t('send.recipientTrustLineIsDeepFrozenByRecipient', { currency: 'FRZ' });
            await expect(PaymentValidation(payment(NOT_FROZEN, FROZEN))).rejects.toThrow(new Error(text));
        });

        it('takes a payment to yourself without a freeze of your own, as before', async () => {
            // the Send Max is the native asset: 2 of 100 that can be spent
            jest.spyOn(LedgerService, 'getAccountAvailableBalance').mockResolvedValue(100 as any);
            await expect(PaymentValidation(toYourself(NOT_FROZEN))).resolves.toBeUndefined();
        });

        it('takes the payment of the issuer itself to that recipient: one direct step', async () => {
            withLine(NOT_FROZEN, { freeze: true });
            await expect(PaymentValidation(payment(ISSUER, NOT_FROZEN))).resolves.toBeUndefined();
        });

        it('a freeze of the ISSUER on the line of the recipient still lets it receive (as before)', async () => {
            // FROZEN: `freeze_peer` in the fixture, no own freeze
            await expect(PaymentValidation(payment(NOT_FROZEN, FROZEN))).resolves.toBeUndefined();
        });

        it.each([
            ['the native asset', '1000000'],
            ['another token of the issuer', { currency: 'USD', issuer: 'ISSUER', value: '1' }],
        ])('refuses FRZ that the issuer froze to the issuer, exchanged for %s', async (_name, amount) => {
            const Amount = typeof amount === 'object' ? { ...amount, issuer: ISSUER } : amount;
            // FROZEN: `freeze_peer` in the fixture
            await expect(PaymentValidation(exchangeToIssuer(FROZEN, Amount))).rejects.toThrow(
                new Error(exchangeText(BY_ISSUER)),
            );
        });

        it('says the issuer froze it also for a deep freeze of the issuer, and only the issuer lifts it', async () => {
            withLine(NOT_FROZEN, { freeze_peer: true, deep_freeze_peer: true });
            await expect(PaymentValidation(exchangeToIssuer(NOT_FROZEN, '1000000'))).rejects.toThrow(
                new Error(exchangeText(BY_ISSUER)),
            );
            expect(exchangeText(BY_ISSUER)).toMatch(/Only the issuer can lift this freeze/);
        });

        it('takes frozen FRZ to the issuer as FRZ itself, also with a Send Max (one direct step)', async () => {
            await expect(
                PaymentValidation(exchangeToIssuer(FROZEN, { currency: 'FRZ', issuer: ISSUER, value: '1' })),
            ).resolves.toBeUndefined();
        });

        it('exchange to the issuer, a freeze of the issuer and an own deep freeze: both freezes (718)', async () => {
            withLine(NOT_FROZEN, { freeze: true, deep_freeze: true, freeze_peer: true });
            const text = exchangeText('send.frozenByIssuerAndYouOnlyBackWithoutExchange');
            await expect(PaymentValidation(exchangeToIssuer(NOT_FROZEN, '1000000'))).rejects.toThrow(new Error(text));
            expect(text).toMatch(/only go back to the issuer[\s\S]*direct payment/);
            expect(text).toMatch(/Only the issuer can lift its freeze/);
            expect(text).toContain(`'${Localize.t('asset.unfreeze')}'`);
        });

        it('exchange to the issuer, a Global Freeze and an own deep freeze: both freezes (718)', async () => {
            jest.spyOn(LedgerService, 'getAccountInfo').mockResolvedValue(
                { account_data: { Flags: 0x00400000 } } as any,
            );
            withLine(NOT_FROZEN, { freeze: true, deep_freeze: true });
            const text = exchangeText('send.globalFreezeAndDeepFrozenByYouOnlyBackWithoutExchange');
            await expect(PaymentValidation(exchangeToIssuer(NOT_FROZEN, '1000000'))).rejects.toThrow(new Error(text));
            expect(text).toMatch(/Global Freeze[\s\S]*Only the issuer can lift the Global Freeze/);
            expect(text).toContain(`'${Localize.t('asset.unfreeze')}'`);
        });

        it('refuses the exchange to the issuer with an own deep freeze too, and says where you lift it', async () => {
            withLine(NOT_FROZEN, { freeze: true, deep_freeze: true });
            await expect(PaymentValidation(exchangeToIssuer(NOT_FROZEN, '1000000'))).rejects.toThrow(
                new Error(exchangeText(DEEP_BY_YOU)),
            );
            expect(exchangeText(DEEP_BY_YOU)).toContain(`'${Localize.t('asset.unfreeze')}'`);
        });

        it('refuses the exchange to the issuer during a Global Freeze of the issuer', async () => {
            jest.spyOn(LedgerService, 'getAccountInfo').mockResolvedValue(
                { account_data: { Flags: 0x00400000 } } as any,
            );
            await expect(PaymentValidation(exchangeToIssuer(NOT_FROZEN, '1000000'))).rejects.toThrow(
                new Error(exchangeText(GLOBAL_FREEZE)),
            );
            expect(exchangeText(GLOBAL_FREEZE)).toMatch(/Global Freeze[\s\S]*Only the issuer can lift this freeze/);
        });

        it('gives the Global Freeze text also to an account without a line: it does not say "your" token', async () => {
            jest.spyOn(LedgerService, 'getAccountInfo').mockResolvedValue(
                { account_data: { Flags: 0x00400000 } } as any,
            );
            jest.spyOn(LedgerService, 'getFilteredAccountLine').mockResolvedValue(undefined);
            await expect(PaymentValidation(exchangeToIssuer(NOT_FROZEN, '1000000'))).rejects.toThrow(
                new Error(exchangeText(GLOBAL_FREEZE)),
            );
            expect(exchangeText(GLOBAL_FREEZE)).not.toMatch(/\byour\b/i);
        });

        it('each cause has its own text, and each says FRZ goes back only in a direct payment', () => {
            const texts = [BY_ISSUER, GLOBAL_FREEZE, DEEP_BY_YOU].map(exchangeText);
            expect(new Set(texts).size).toBe(3);
            texts.forEach((text) => expect(text).toMatch(/only go back to the issuer[\s\S]*direct payment/));
        });

        it('takes the exchange to the issuer of a holder that is not frozen, as before', async () => {
            await expect(PaymentValidation(exchangeToIssuer(NOT_FROZEN, '1000000'))).resolves.toBeUndefined();
        });
    });

    describe('PaymentFreezeWarning: a Global Freeze of the issuer of the Amount, paid with another asset', () => {
        const GLOBAL = { account_data: { Flags: 0x00400000 } } as any;
        const crossPayment = (values: object = {}) =>
            new Payment({
                TransactionType: 'Payment',
                Account: NOT_FROZEN,
                Destination: FROZEN,
                Amount: { currency: 'FRZ', issuer: ISSUER, value: '1' },
                SendMax: '2000000',
                ...values,
            } as any);
        const warningText = () => Localize.t('send.amountIssuerHasGlobalFreezeWarning', { currency: 'FRZ' });

        it('warns when the Send Max is the native asset or another token', async () => {
            const info = jest.spyOn(LedgerService, 'getAccountInfo').mockResolvedValue(GLOBAL);
            await expect(PaymentFreezeWarning(crossPayment())).resolves.toBe(warningText());
            await expect(
                PaymentFreezeWarning(crossPayment({ SendMax: { currency: 'USD', issuer: NOT_FROZEN, value: '2' } })),
            ).resolves.toBe(warningText());
            // the issuer of the Amount, not the sender
            expect(info).toHaveBeenCalledWith(ISSUER);
            expect(warningText()).not.toContain(ISSUER);
        });

        it('does not hold the user up: no answer of the node within 5 seconds = no warning', async () => {
            jest.useFakeTimers();
            try {
                jest.spyOn(LedgerService, 'getAccountInfo').mockImplementation(() => new Promise(() => {}));
                let result: string | undefined = 'pending';
                const check = PaymentFreezeWarning(crossPayment()).then((value) => {
                    result = value;
                });
                await Promise.resolve();
                jest.advanceTimersByTime(4_999);
                await Promise.resolve();
                expect(result).toBe('pending');
                jest.advanceTimersByTime(1);
                await check;
                expect(result).toBeUndefined();
            } finally {
                jest.useRealTimers();
            }
        });

        it('is a warning, not a refusal: the text says the user can go on', () => {
            expect(warningText()).toMatch(/Continue only if/);
        });

        it('does not warn without a Global Freeze, or when the state of the issuer is not known', async () => {
            await expect(PaymentFreezeWarning(crossPayment())).resolves.toBeUndefined();
            jest.spyOn(LedgerService, 'getAccountInfo').mockRejectedValue(new Error('timeout'));
            await expect(PaymentFreezeWarning(crossPayment())).resolves.toBeUndefined();
            jest.spyOn(LedgerService, 'getAccountInfo').mockResolvedValue({ error: 'actNotFound' } as any);
            await expect(PaymentFreezeWarning(crossPayment())).resolves.toBeUndefined();
        });

        it.each([
            ['no Send Max (PaymentValidation refuses it)', () => ({ SendMax: undefined })],
            ['a Send Max in the same token (PaymentValidation refuses it)', () => ({
                SendMax: { currency: 'FRZ', issuer: ISSUER, value: '2' },
            })],
            ['a payment to the issuer itself', () => ({ Destination: ISSUER })],
            ['a payment of the issuer itself', () => ({ Account: ISSUER })],
            ['a native Amount', () => ({
                Amount: '1000000', SendMax: { currency: 'FRZ', issuer: ISSUER, value: '1' },
            })],
        ])('does not warn for %s', async (_name, values) => {
            const info = jest.spyOn(LedgerService, 'getAccountInfo').mockResolvedValue(GLOBAL);
            await expect(PaymentFreezeWarning(crossPayment(values()))).resolves.toBeUndefined();
            expect(info).not.toHaveBeenCalled();
        });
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

/**
 * A deep freeze through the parser, with real ledger data (issue 718): on XRPL Testnet the issuer ISS put a deep
 * freeze on the FRZ line of H2 (the RippleState entry of the "freeze-cases" snapshot, not changed in the test).
 * The payments of the fixture were sent to that ledger with their validated result; the check of the app reads
 * the same entries through `LedgerService.getFilteredAccountLine` and `RippleStateToTrustLine`.
 */
describe('PaymentValidation: a real deep freeze of the issuer (XRPL Testnet), through the parser', () => {
    const xrpl = (label: string) => {
        const found = cases.accounts.find(
            (a) => a.network === 'xrpl' && a.snapshot === 'freeze-cases' && a.label === label,
        );
        if (!found) {
            throw new Error(`no XRPL fixture for ${label}`);
        }
        return found;
    };
    const xrplEntryOf = (account: string, peer: string, currency: string) => {
        const owner = cases.accounts.find(
            (a) => a.network === 'xrpl' && a.snapshot === 'freeze-cases' && a.address === account,
        );
        const line = owner?.lines.find((l) => l.currency === currency && xrpl(l.peer).address === peer);
        return line ? { node: line.state } : { error: 'entryNotFound' };
    };

    beforeEach(() => {
        jest.spyOn(LedgerService, 'getAccountInfo').mockResolvedValue({ account_data: { Flags: 0 } } as any);
        jest.spyOn(LedgerService, 'getLedgerEntry').mockImplementation((request: any) => {
            const [account, peer] = request.ripple_state.accounts;
            return Promise.resolve(xrplEntryOf(account, peer, request.ripple_state.currency) as any);
        });
    });

    afterEach(() => jest.restoreAllMocks());

    it('reads the deep freeze of the issuer from the entry, as the side of the holder', async () => {
        const line = await LedgerService.getFilteredAccountLine(xrpl('H2').address, {
            issuer: xrpl('ISS').address,
            currency: 'FRZ',
        });
        expect(line).toMatchObject({ freeze: false, deep_freeze: false, freeze_peer: true, deep_freeze_peer: true });
    });

    const payments = cases.payments.filter((p) => p.network === 'xrpl');

    it('has the three payments of the ledger: out of the line, into the line, back to the issuer', () => {
        expect(payments.map((p) => `${p.from}>${p.to}:${p.result}`)).toEqual([
            'H2>HOLD:tecPATH_DRY',
            'HOLD>H2:tecPATH_DRY',
            'H2>ISS:tesSUCCESS',
        ]);
    });

    it.each(payments)('$from pays $currency to $to, the ledger gave $result: the app does the same', async (p) => {
        const result = PaymentValidation(
            new Payment({
                TransactionType: 'Payment',
                Account: xrpl(p.from).address,
                Destination: xrpl(p.to).address,
                Amount: { currency: p.currency, issuer: xrpl(p.issuer).address, value: '1' },
            } as any),
        );
        if (p.result === 'tesSUCCESS') {
            await expect(result).resolves.toBeUndefined();
            return;
        }
        // the text of the side that the deep freeze stops: out of the line of the sender, or into the line of
        // the recipient; each one says that only the issuer can lift it
        const key = p.from === 'H2' ? 'send.trustLineIsFrozenByIssuer' : 'send.recipientTrustLineIsDeepFrozenByIssuer';
        await expect(result).rejects.toThrow(new Error(Localize.t(key, { currency: 'FRZ' })));
    });
});
