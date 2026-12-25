/**
 * One form of a currency code, to compare two codes.
 *
 * The ledger format takes a code of three characters also as 40 hex characters (12 bytes of zero, the three
 * characters, 5 bytes of zero). Both forms are signed as the same currency. A hex code can also come in small
 * letters. Two codes are the same currency when their canonical forms are the same.
 */

// the 40 character form of a three character code
const STANDARD_CODE_AS_HEX = /^0{24}([0-9A-F]{6})0{10}$/i;
// the characters that a three character code can have (ledger format)
const STANDARD_CODE = /^[A-Za-z0-9?!@#$%^&*<>(){}[\]|]{3}$/;
const HEX_CODE = /^[0-9A-F]{40}$/i;

const canonicalCurrencyCode = (code: unknown): string => {
    if (typeof code !== 'string') {
        return '';
    }

    const standard = code.match(STANDARD_CODE_AS_HEX);
    if (standard) {
        const text = (standard[1].match(/../g) ?? []).map((byte) => String.fromCharCode(parseInt(byte, 16))).join('');
        if (STANDARD_CODE.test(text)) {
            return text;
        }
    }

    if (HEX_CODE.test(code)) {
        return code.toUpperCase();
    }

    return code;
};

/** Are these two codes the same currency? A value that is no text, or an empty text, is the same as nothing. */
const isSameCurrencyCode = (a: unknown, b: unknown): boolean => {
    const canonical = canonicalCurrencyCode(a);
    return canonical !== '' && canonical === canonicalCurrencyCode(b);
};

/** A code in a form that can be signed: three characters of the ledger format, or 40 hex characters. */
const isCurrencyCodeForm = (code: unknown): code is string => {
    return typeof code === 'string' && (STANDARD_CODE.test(code) || HEX_CODE.test(code));
};

export { canonicalCurrencyCode, isSameCurrencyCode, isCurrencyCodeForm };
