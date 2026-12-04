/**
 * Who issued an amount: shown under an issued amount in a review (issue 613).
 *
 * A currency code alone does not say which token an amount is: two issuers can both issue "USD", and those are
 * two different tokens. The signed transaction names the issuer of each amount, so the review shows it too, as
 * the regular account block of the app: avatar, the name that Xaman knows for the address, and the address.
 *
 * Two issuer values do not name one issuer (XRP Ledger, Payment):
 * - SendMax with the sending account as issuer: any token with this code that the account holds (or issues
 *   itself) can be spent, up to the amount.
 * - Amount / DeliverMin with the destination as issuer: any token with this code that the destination accepts.
 * For those the review says so in words, in place of an account block that would look like one issuer.
 *
 * A native amount has no issuer: nothing is shown for it. An MPT amount has no issuer field either, but it is
 * a token of one issuance: the review shows the id of the issuance and the issuer that the id holds, so that the
 * amount is not a bare number (issue 638).
 *
 * The ledger format takes an issuer in three forms: a classic address, its 40 character hex form, and an
 * X-address without a tag. Each of them is shown as the classic address. An issued amount whose issuer is none
 * of these (an empty text, another value) says so in the row: it is not shown as a clean amount.
 */
import React, { PureComponent } from 'react';
import { Text, View } from 'react-native';

import { libraries } from 'xrpl-accountlib';

import NetworkService from '@services/NetworkService';

import { NormalizeCurrencyCode } from '@common/utils/monetary';
import { DecodeMPTokenIssuanceToIssuer } from '@common/utils/codec';

import { InfoMessage } from '@components/General';
import { AccountElement } from '@components/Modules';

import Localize from '@locale';

import { AppStyles } from '@theme';
import styles from '../styles';

/* Types ==================================================================== */
// the row of the review that the amount is in: part of the test id, so that a test can tell the rows apart
export type AmountIssuerRow =
    // Payment and OfferCreate (issue 613)
    | 'amount'
    | 'sendmax'
    | 'delivermin'
    | 'limit'
    | 'takergets'
    | 'takerpays'
    // the other transaction types (issue 638)
    | 'amount2'
    | 'checkamount'
    | 'balance'
    | 'eprice'
    | 'lptoken'
    | 'bidmin'
    | 'bidmax'
    | 'brokerfee'
    | 'offeramount'
    // a field of a transaction that has no screen of its own: the path of the field
    | `field-${string}`
    // one amount of a Remit: the key of its block
    | `remit-${string}`;

// an amount, or the two names of a token without a value (the `Asset` of an AMM). The values are as the sign
// request has them: an issuer can be in another form than a classic address, or no address at all.
export type IssuedAmount = { currency?: unknown; issuer?: unknown; mpt_issuance_id?: unknown } | undefined | null;

interface Props {
    row: AmountIssuerRow;
    // the issuer to show. Without it: the issuer of `amount`.
    issuer?: unknown;
    // The amount of the row. With it the row also knows an MPT amount (the id of its issuance and the issuer
    // show) and an issued amount that names no issuer.
    amount?: IssuedAmount;
    currency?: string;
    // set when the issuer value means "any issuer": of the tokens the sender holds, or the destination accepts
    anyIssuerOf?: 'sender' | 'destination';
    // the id of the MPT issuance is on screen already, right above this row
    mptIdShown?: boolean;
}

interface WarningProps {
    // only amounts that are on screen and whose issuer names one issuer
    amounts: IssuedAmount[];
    // The warning is only for the codes that one of these has (they are in `amounts` too). For a part of the
    // review that adds amounts to the amounts of the screen above it: it warns for its own codes, with the
    // issuers of the whole review.
    onlyCodesOf?: IssuedAmount[];
}

/* Helpers ==================================================================== */
// Characters that take no room on screen or only change the direction of the text. Two codes that differ in
// these only look the same in the review. Written as code points, so that this file has no such character.
const INVISIBLE_RANGES: Array<[number, number]> = [
    [0x0000, 0x0020], // controls and the space
    [0x007f, 0x00a0], // delete, C1 controls, no-break space
    [0x00ad, 0x00ad], // soft hyphen
    [0x034f, 0x034f], // combining grapheme joiner
    [0x061c, 0x061c], // Arabic letter mark
    [0x115f, 0x1160], // Hangul fillers
    [0x1680, 0x1680], // Ogham space
    [0x17b4, 0x17b5], // Khmer inherent vowels
    [0x180b, 0x180e], // Mongolian selectors and separator
    [0x2000, 0x200f], // spaces, zero width characters, direction marks
    [0x2028, 0x202f], // separators, direction overrides, narrow no-break space
    [0x205f, 0x206f], // medium space, invisible operators, direction isolates
    [0x3000, 0x3000], // ideographic space
    [0x3164, 0x3164], // Hangul filler
    [0xfe00, 0xfe0f], // variation selectors
    [0x2800, 0x2800], // braille blank
    [0xfeff, 0xfeff], // byte order mark
    [0xffa0, 0xffa0], // halfwidth Hangul filler
    [0xfff9, 0xfffb], // interlinear annotation marks
    [0x1bca0, 0x1bca3], // shorthand format controls
    [0x1d173, 0x1d17a], // musical format controls
    [0xe0000, 0xe0fff], // tag characters and variation selectors
];

const isInvisible = (code: number): boolean => INVISIBLE_RANGES.some(([from, to]) => code >= from && code <= to);

const withoutInvisible = (text: string): string => {
    let out = '';
    // by code point: some of these characters are outside the first plane
    for (const character of text) {
        const code = character.codePointAt(0);
        if (code === undefined || !isInvisible(code)) {
            out += character;
        }
    }
    return out;
};

/**
 * The code as the review shows it, without what the eye does not see. Two codes that are both invisible
 * compare as the same (an empty text). Letters of another alphabet that look like Latin letters are NOT
 * seen as the same: the issuer blocks under the amounts are the answer for those.
 */
const comparableCode = (currency: string): string => {
    const shown = NormalizeCurrencyCode(currency);
    let comparable = shown;
    try {
        comparable = shown.normalize('NFKC');
    } catch {
        // no normalisation in this engine: compare the text as it is
    }
    return withoutInvisible(comparable);
};

// the 40 character form of an account in the ledger format (the format takes capitals only)
const ACCOUNT_HEX = /^[A-F0-9]{40}$/;
const MPT_ISSUANCE_ID = /^[A-Fa-f0-9]{48}$/;

/**
 * The classic address of an account value, in one canonical form: the address that the 20 bytes of the account
 * give. The ledger format takes an account as a classic address, as 40 characters of hex and as an X-address;
 * each of them gives the same canonical text, so that accounts are compared in one form. Undefined for each
 * other value.
 */
const canonicalAccount = (value: unknown, tagAllowed: boolean): string | undefined => {
    if (typeof value !== 'string' || !value) {
        return undefined;
    }
    const { rippleAddressCodec } = libraries;
    try {
        if (rippleAddressCodec.isValidClassicAddress(value)) {
            // from the bytes, not the text as it came: two texts can give the same account
            return rippleAddressCodec.encodeAccountID(rippleAddressCodec.decodeAccountID(value));
        }
        if (ACCOUNT_HEX.test(value)) {
            return rippleAddressCodec.encodeAccountID(Buffer.from(value, 'hex'));
        }
        if (rippleAddressCodec.isValidXAddress(value)) {
            const { classicAddress, tag } = rippleAddressCodec.xAddressToClassicAddress(value);
            if (tag !== false && !tagAllowed) {
                return undefined;
            }
            return rippleAddressCodec.encodeAccountID(rippleAddressCodec.decodeAccountID(classicAddress));
        }
    } catch {
        // no address
    }
    return undefined;
};

/**
 * The issuer of an amount, in the canonical form. An issuer has no tag in the ledger format: an X-address
 * with a tag is no issuer (such a value can not be signed).
 */
export const classicIssuer = (issuer: unknown): string | undefined => canonicalAccount(issuer, false);

/** An account of the transaction itself (the sender, the destination), in the same canonical form. */
export const classicAccount = (account: unknown): string | undefined => canonicalAccount(account, true);

/** The issuer that the id of an MPT issuance holds, or undefined when the id has not the form of one. */
export const issuerOfMptIssuance = (id: unknown): string | undefined => {
    if (typeof id !== 'string' || !MPT_ISSUANCE_ID.test(id)) {
        return undefined;
    }
    try {
        return DecodeMPTokenIssuanceToIssuer(id);
    } catch {
        return undefined;
    }
};

// a value as text for the row that says it is no address
const shownValue = (value: unknown): string => {
    if (value === undefined || value === null || value === '') {
        return '';
    }
    if (typeof value === 'string') {
        return value;
    }
    try {
        return JSON.stringify(value) ?? String(value);
    } catch {
        return String(value);
    }
};

// the issuers of each currency code, by the code as the eye sees it
const issuersByCode = (amounts: IssuedAmount[]): Map<string, { shown: string; issuers: Set<string> }> => {
    const byCode = new Map<string, { shown: string; issuers: Set<string> }>();

    for (const amount of amounts) {
        if (!amount || amount.mpt_issuance_id || typeof amount.currency !== 'string' || !amount.currency) {
            continue;
        }
        // issuers are compared in one canonical form: one account in two forms is one issuer
        const issuer = classicIssuer(amount.issuer);
        if (!issuer) {
            continue;
        }
        const key = comparableCode(amount.currency);
        if (!byCode.has(key)) {
            // in the sentence of the warning: the visible characters only
            const shown = withoutInvisible(NormalizeCurrencyCode(amount.currency)) || key;
            byCode.set(key, { shown, issuers: new Set() });
        }
        byCode.get(key)!.issuers.add(issuer);
    }

    return byCode;
};

/**
 * The currency codes (as the review shows them) that these amounts have from more than one issuer.
 * The amounts look the same by their code, but they are different tokens.
 * Pass only amounts whose issuer names one issuer (not the "any issuer" values).
 * `onlyCodesOf`: only the codes that one of these amounts has (they are part of `amounts` too).
 */
export const currencyCodesWithMoreIssuers = (amounts: IssuedAmount[], onlyCodesOf?: IssuedAmount[]): string[] => {
    const only = onlyCodesOf ? issuersByCode(onlyCodesOf) : undefined;

    return Array.from(issuersByCode(amounts).entries())
        .filter(([key, { issuers }]) => issuers.size > 1 && (!only || only.has(key)))
        .map(([, { shown }]) => shown);
};

/**
 * Does this issuer value of a Payment mean "any issuer"?
 * SendMax: the sending account. Amount and DeliverMin: the destination.
 */
export const anyIssuerOfPayment = (
    row: 'amount' | 'sendmax' | 'delivermin' | 'limit',
    issuerValue: unknown,
    senderValue: unknown,
    destinationValue: unknown,
): 'sender' | 'destination' | undefined => {
    // both sides of each comparison in the one canonical form
    const issuer = classicIssuer(issuerValue);
    if (!issuer) {
        return undefined;
    }
    if (row === 'sendmax') {
        return issuer === classicAccount(senderValue) ? 'sender' : undefined;
    }
    return issuer === classicAccount(destinationValue) ? 'destination' : undefined;
};

/* Components ==================================================================== */
/**
 * The warning for one currency code from more than one issuer, for the amounts of one review.
 * Nothing when each code has one issuer.
 */
export const SameCodeWarning = ({ amounts, onlyCodesOf }: WarningProps) => {
    const codes = currencyCodesWithMoreIssuers(amounts, onlyCodesOf);

    if (!codes.length) {
        return null;
    }

    return (
        <View testID="amount-same-code-warning" style={AppStyles.paddingBottomSml}>
            <InfoMessage
                type="warning"
                label={Localize.t('payload.sameCurrencyCodeDifferentIssuers', { currency: codes.join(', ') })}
            />
        </View>
    );
};

class AmountIssuer extends PureComponent<Props> {
    // the row for a value that is no address: the review does not show a clean amount, and does not stop
    renderNoAddress = (value: unknown, testID: string) => {
        const shown = shownValue(value);
        return (
            <View testID={testID} style={styles.amountIssuer}>
                <Text style={styles.amountIssuerLabel}>{Localize.t('global.issuer')}</Text>
                <Text style={styles.amountIssuerNoAddress}>{Localize.t('global.invalidAddress')}</Text>
                {!!shown && (
                    <Text selectable style={styles.amountIssuerRaw}>
                        {shown}
                    </Text>
                )}
            </View>
        );
    };

    renderMpt = (id: unknown) => {
        const { row, mptIdShown } = this.props;
        const issuer = issuerOfMptIssuance(id);

        return (
            <View testID={`amount-mpt-${row}`} style={styles.amountIssuer}>
                {!mptIdShown && (
                    <>
                        <Text style={styles.amountIssuerLabel}>{Localize.t('global.mpTokenIssuanceID')}</Text>
                        <Text selectable style={styles.amountIssuerRaw}>
                            {shownValue(id)}
                        </Text>
                    </>
                )}
                {issuer ? (
                    <>
                        <Text style={styles.amountIssuerLabel}>{Localize.t('global.issuer')}</Text>
                        <AccountElement address={issuer} containerStyle={styles.amountIssuerAccount} />
                    </>
                ) : (
                    // an id that has not the form of one: no issuer can be read from it
                    <Text style={styles.amountIssuerNoAddress}>{Localize.t('global.invalidAddress')}</Text>
                )}
            </View>
        );
    };

    render() {
        const { row, issuer: issuerProp, amount, currency, anyIssuerOf } = this.props;

        // an MPT amount: the issuance and its issuer (only when the row has the amount, and no issuer of its own)
        if (issuerProp === undefined && amount?.mpt_issuance_id) {
            return this.renderMpt(amount.mpt_issuance_id);
        }

        const value = issuerProp !== undefined ? issuerProp : amount?.issuer;

        if (value === undefined || value === null) {
            // A native amount has no issuer. An amount with another currency code and no issuer is an issued
            // amount that names no issuer: known only when the row has the amount.
            const code = amount?.currency;
            if (!amount || typeof code !== 'string' || !code || code === NetworkService.getNativeAsset()) {
                return null;
            }
            return this.renderNoAddress(value, `amount-issuer-invalid-${row}`);
        }

        const issuer = classicIssuer(value);

        if (!issuer) {
            return this.renderNoAddress(value, `amount-issuer-invalid-${row}`);
        }

        if (anyIssuerOf) {
            return (
                <View testID={`amount-any-issuer-${row}`} style={styles.amountIssuer}>
                    <Text style={styles.amountIssuerLabel}>{Localize.t('global.issuer')}</Text>
                    <Text style={styles.amountIssuerAny}>
                        {Localize.t(
                            anyIssuerOf === 'sender'
                                ? 'payload.amountIssuerAnySender'
                                : 'payload.amountIssuerAnyDestination',
                            { currency: currency ? withoutInvisible(NormalizeCurrencyCode(currency)) : '' },
                        )}
                    </Text>
                </View>
            );
        }

        return (
            <View testID={`amount-issuer-${row}-${issuer}`} style={styles.amountIssuer}>
                <Text style={styles.amountIssuerLabel}>{Localize.t('global.issuer')}</Text>
                <AccountElement address={issuer} containerStyle={styles.amountIssuerAccount} />
            </View>
        );
    }
}

/* Export Component ==================================================================== */
export default AmountIssuer;
