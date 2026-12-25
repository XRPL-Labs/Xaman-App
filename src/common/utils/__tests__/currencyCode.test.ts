import { canonicalCurrencyCode, isCurrencyCodeForm, isSameCurrencyCode } from '../currencyCode';

// "USD" as the 40 character form that the ledger format also takes
const USD_AS_HEX = '0000000000000000000000005553440000000000';
// "SOLO" (a code of more than three characters is always 40 hex characters)
const SOLO = '534F4C4F00000000000000000000000000000000';

describe('currency code: one form to compare', () => {
    it('a three character code in the 40 character form is that code', () => {
        expect(canonicalCurrencyCode(USD_AS_HEX)).toBe('USD');
        expect(canonicalCurrencyCode(USD_AS_HEX.toLowerCase())).toBe('USD');
        expect(isSameCurrencyCode(USD_AS_HEX, 'USD')).toBe(true);
        expect(isSameCurrencyCode('USD', USD_AS_HEX)).toBe(true);
    });

    it('a three character code keeps its letters as they are (small and capital letters differ)', () => {
        expect(canonicalCurrencyCode('USD')).toBe('USD');
        expect(isSameCurrencyCode('USD', 'usd')).toBe(false);
        expect(isSameCurrencyCode('USD', 'EUR')).toBe(false);
    });

    it('a hex code is compared in capitals', () => {
        expect(canonicalCurrencyCode(SOLO.toLowerCase())).toBe(SOLO);
        expect(isSameCurrencyCode(SOLO, SOLO.toLowerCase())).toBe(true);
        expect(isSameCurrencyCode(SOLO, USD_AS_HEX)).toBe(false);
    });

    it('the 40 character form with bytes that are no code character stays a hex code', () => {
        // the three bytes are 0x00 0x01 0x02: no characters of a three character code
        const odd = '0000000000000000000000000001020000000000';
        expect(canonicalCurrencyCode(odd)).toBe(odd);
        expect(isSameCurrencyCode(odd, odd)).toBe(true);
    });

    it('a value that is no text, or an empty text, is the same as nothing', () => {
        expect(canonicalCurrencyCode(undefined)).toBe('');
        expect(isSameCurrencyCode(undefined, undefined)).toBe(false);
        expect(isSameCurrencyCode('', '')).toBe(false);
        expect(isSameCurrencyCode({}, 'USD')).toBe(false);
    });

    it('the form of a code that can be signed: three code characters or 40 hex characters', () => {
        expect(isCurrencyCodeForm('USD')).toBe(true);
        expect(isCurrencyCodeForm(SOLO)).toBe(true);
        expect(isCurrencyCodeForm('US"')).toBe(false);
        expect(isCurrencyCodeForm('US\\')).toBe(false);
        expect(isCurrencyCodeForm('USDT')).toBe(false);
        expect(isCurrencyCodeForm('')).toBe(false);
        expect(isCurrencyCodeForm(undefined)).toBe(false);
    });
});
