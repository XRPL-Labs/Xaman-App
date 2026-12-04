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
 * A native amount and an MPT amount have no issuer field: nothing is shown for them.
 */
import React, { PureComponent } from 'react';
import { Text, View } from 'react-native';

import { NormalizeCurrencyCode } from '@common/utils/monetary';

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
    | `field-${string}`;

interface Props {
    row: AmountIssuerRow;
    issuer?: string;
    currency?: string;
    // set when the issuer value means "any issuer": of the tokens the sender holds, or the destination accepts
    anyIssuerOf?: 'sender' | 'destination';
}

// an amount, or the two names of a token without a value (the `Asset` of an AMM)
export type IssuedAmount = { currency?: string; issuer?: string; mpt_issuance_id?: string } | undefined;

interface WarningProps {
    // only amounts that are on screen and whose issuer names one issuer
    amounts: IssuedAmount[];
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

/**
 * The currency codes (as the review shows them) that these amounts have from more than one issuer.
 * The amounts look the same by their code, but they are different tokens.
 * Pass only amounts whose issuer names one issuer (not the "any issuer" values).
 */
export const currencyCodesWithMoreIssuers = (amounts: IssuedAmount[]): string[] => {
    const byCode = new Map<string, { shown: string; issuers: Set<string> }>();

    for (const amount of amounts) {
        if (!amount || amount.mpt_issuance_id || !amount.currency || !amount.issuer) {
            continue;
        }
        const key = comparableCode(amount.currency);
        if (!byCode.has(key)) {
            // in the sentence of the warning: the visible characters only
            const shown = withoutInvisible(NormalizeCurrencyCode(amount.currency)) || key;
            byCode.set(key, { shown, issuers: new Set() });
        }
        byCode.get(key)!.issuers.add(amount.issuer);
    }

    return Array.from(byCode.values())
        .filter(({ issuers }) => issuers.size > 1)
        .map(({ shown }) => shown);
};

/**
 * Does this issuer value of a Payment mean "any issuer"?
 * SendMax: the sending account. Amount and DeliverMin: the destination.
 */
export const anyIssuerOfPayment = (
    row: 'amount' | 'sendmax' | 'delivermin' | 'limit',
    issuer: string | undefined,
    sender: string | undefined,
    destination: string | undefined,
): 'sender' | 'destination' | undefined => {
    if (!issuer) {
        return undefined;
    }
    if (row === 'sendmax') {
        return sender && issuer === sender ? 'sender' : undefined;
    }
    return destination && issuer === destination ? 'destination' : undefined;
};

/* Components ==================================================================== */
/**
 * The warning for one currency code from more than one issuer, for the amounts of one review.
 * Nothing when each code has one issuer.
 */
export class SameCodeWarning extends PureComponent<WarningProps> {
    render() {
        const { amounts } = this.props;
        const codes = currencyCodesWithMoreIssuers(amounts);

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
    }
}

class AmountIssuer extends PureComponent<Props> {
    render() {
        const { row, issuer, currency, anyIssuerOf } = this.props;

        if (!issuer) {
            return null;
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
