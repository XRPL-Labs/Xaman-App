import { paymentReceivesAmount, sendMaxIssuedBySender, showSpendableNextToSendMax } from '../paymentReviewBalance';

describe('sendMaxIssuedBySender (issue 729)', () => {
    const base = { sendMaxOfSender: true, sendMaxCurrency: 'USD', amountCurrency: 'USD', amountOfSender: false };

    it('is true when the Amount is the own token of the sender with the same code', () => {
        expect(sendMaxIssuedBySender({ ...base, amountOfSender: true })).toBe(true);
    });

    it('is true when a line of the sender with that code is below zero', () => {
        expect(sendMaxIssuedBySender({
            ...base, lines: [{ currency: { currencyCode: 'USD' }, balance: '-1' }],
        })).toBe(true);
    });

    // low point of the review of PR 781
    it('is false for an issuer that also holds the code of another issuer (a line above zero)', () => {
        const lines = [
            { currency: { currencyCode: 'USD' }, balance: '-1' },
            { currency: { currencyCode: 'USD' }, balance: '2' },
        ];
        expect(sendMaxIssuedBySender({ ...base, lines })).toBe(false);
        // a line of another code above zero does not count
        expect(sendMaxIssuedBySender({
            ...base,
            lines: [
                { currency: { currencyCode: 'USD' }, balance: '-1' },
                { currency: { currencyCode: 'EUR' }, balance: '2' },
            ],
        })).toBe(true);
    });

    it('is true for an own-token Amount with that code, also when it holds the code of another issuer', () => {
        const lines = [
            { currency: { currencyCode: 'USD' }, balance: '-1' },
            { currency: { currencyCode: 'USD' }, balance: '2' },
        ];
        expect(sendMaxIssuedBySender({ ...base, amountOfSender: true, lines })).toBe(true);
    });

    it('is false for a holder (lines above zero, the Amount of another issuer)', () => {
        expect(sendMaxIssuedBySender({
            ...base, lines: [{ currency: { currencyCode: 'USD' }, balance: '3' }],
        })).toBe(false);
    });

    it('is false when the Send Max has another issuer than the sender', () => {
        expect(sendMaxIssuedBySender({ ...base, sendMaxOfSender: false, amountOfSender: true })).toBe(false);
    });

    it('is false when the own Amount has another code than the Send Max', () => {
        expect(sendMaxIssuedBySender({ ...base, amountOfSender: true, amountCurrency: 'EUR' })).toBe(false);
    });
});

describe('payment review spendable balance', () => {
    it('keeps a direct payment balance next to Amount', () => {
        expect(paymentReceivesAmount()).toBe(false);
        expect(showSpendableNextToSendMax()).toBe(false);
    });

    it('puts a cross-currency balance next to Send Max', () => {
        const sendMax = { currency: 'RLUSD', issuer: 'rIssuer' };

        expect(paymentReceivesAmount(sendMax)).toBe(true);
        expect(showSpendableNextToSendMax(sendMax)).toBe(true);
    });

    it('leaves the balance on Amount when a path hides the Send Max row', () => {
        const sendMax = { currency: 'RLUSD' };

        expect(paymentReceivesAmount(sendMax)).toBe(true);
        expect(showSpendableNextToSendMax(sendMax, true)).toBe(false);
    });
});
