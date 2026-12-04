import React, { useState } from 'react';
import { Text, TouchableOpacity, View } from 'react-native';

import { BaseTransaction } from '@common/libs/ledger/transactions/common';
import { Amount, Issue } from '@common/libs/ledger/parser/fields';
import { InfoMessage } from '@components/General/InfoMessage';
import Localize from '@locale';
import { AppStyles } from '@theme';
import { readableHexText } from './extraFieldText';
import AmountIssuer, { anyIssuerOfPayment, IssuedAmount, SameCodeWarning } from './Templates/genuine/AmountIssuer';
import styles from './Templates/styles';

const ExtraFieldValue = ({ value }: { value: string }) => {
    const readable = readableHexText(value);
    const [showHex, setShowHex] = useState(false);
    if (!readable) {
        return <Text selectable style={styles.value}>{value}</Text>;
    }
    return (
        <TouchableOpacity
            accessibilityRole="button"
            onPress={() => setShowHex((current) => !current)}
            testID={`extra-field-toggle-${value}`}
        >
            <Text selectable style={styles.value}>{showHex ? value : readable}</Text>
        </TouchableOpacity>
    );
};

const displayValue = (value: unknown) => (
    typeof value === 'string' ? <ExtraFieldValue value={value} /> : (
        <Text selectable style={styles.value}>{JSON.stringify(value)}</Text>
    )
);

// `token`: the row is the issuer (or the MPT issuance id) of this token. `counts`: the token is an amount or
// an asset of the transaction, so it counts for the same-code warning (a step of a payment path does not).
type FieldRow = { name: string; value: unknown; token?: IssuedAmount; counts?: boolean };

/**
 * The token that an object names: a currency code with an issuer (an amount, or the asset of a pool), or the id
 * of an MPT issuance. The row of its `issuer` then also gets the regular account block, so that a known issuer
 * shows with its name; an issuer value that is no address gets a row that says so (issue 638).
 */
const tokenOf = (value: Record<string, unknown>): { key: string; token: IssuedAmount } | undefined => {
    if ('mpt_issuance_id' in value) {
        return { key: 'mpt_issuance_id', token: { mpt_issuance_id: value.mpt_issuance_id } };
    }
    if (typeof value.currency === 'string' && 'issuer' in value) {
        return { key: 'issuer', token: { currency: value.currency, issuer: value.issuer } };
    }
    return undefined;
};

/** One row per leaf. An unimplemented object or array is still shown field by field. */
const fieldRows = (name: string, value: unknown, counts: boolean): FieldRow[] => {
    if (Array.isArray(value)) {
        if (!value.length) return [{ name, value: '[]' }];
        return value.flatMap((item, index) => fieldRows(`${name}[${index}]`, item, counts));
    }
    if (value !== null && typeof value === 'object') {
        const entries = Object.entries(value as Record<string, unknown>);
        if (!entries.length) return [{ name, value: '{}' }];
        const found = tokenOf(value as Record<string, unknown>);
        return entries.flatMap(([key, child]) => {
            const rows = fieldRows(`${name}.${key}`, child, counts);
            if (!found || key !== found.key || !rows.length) return rows;
            // the first row of the value: a value that is no text has more rows than one
            return [{ ...rows[0], token: found.token, counts }, ...rows.slice(1)];
        });
    }
    return [{ name, value }];
};

// the amount rows of a Payment whose issuer value can mean "any issuer" (see AmountIssuer)
const PAYMENT_ROWS: Record<string, 'amount' | 'sendmax' | 'delivermin'> = {
    Amount: 'amount',
    SendMax: 'sendmax',
    DeliverMin: 'delivermin',
};

/**
 * The amounts and assets that the screen of the transaction type shows itself. A token of an extra field can
 * have the same code as one of these from another issuer: the warning looks at both. The "any issuer" values
 * of a Payment are left out, by the rule of the Payment screen: they name no issuer.
 */
const amountsOfScreen = (transaction: BaseTransaction): IssuedAmount[] => {
    const tx = transaction as any;
    const declared = (tx?.constructor?.Fields ?? {}) as Record<string, { type?: unknown }>;
    const amounts: IssuedAmount[] = [];
    for (const name of Object.keys(declared)) {
        if (declared[name]?.type !== Amount && declared[name]?.type !== Issue) continue;
        let value: any;
        try {
            value = tx[name];
        } catch {
            value = undefined;
        }
        if (value === null || typeof value !== 'object') continue;
        const row = tx.TransactionType === 'Payment' ? PAYMENT_ROWS[name] : undefined;
        if (row && anyIssuerOfPayment(row, value.issuer, tx.Account, tx.Destination)) continue;
        amounts.push(value as IssuedAmount);
    }
    return amounts;
};

/**
 * Hex that decodes as readable text can be tapped to show the original bytes.
 * An unknown transaction type already shows the no-screen warning, so it does not
 * repeat the extra-fields title or the "cannot fully decode" warning.
 */
const ExtraFields = ({ transaction, omitIntro = false }: { transaction: BaseTransaction; omitIntro?: boolean }) => {
    const fields = transaction.ExtraFields;
    if (!fields.length) return null;
    // the steps of a payment path name tokens too, but they are no amounts: no warning for those
    const rows = fields.flatMap(({ name, value }) => fieldRows(name, value, name !== 'Paths'));
    const ofScreen = amountsOfScreen(transaction);
    const ofFields = rows.filter((row) => row.counts).map((row) => row.token);

    return (
        <View testID="payload-extra-fields">
            {!omitIntro && (
                <>
                    <Text style={styles.label}>{Localize.t('payload.extraFields')}</Text>
                    <View style={styles.extraFieldsWarning}>
                        <InfoMessage type="warning" label={Localize.t('payload.extraFieldsWarning')} />
                    </View>
                </>
            )}
            {/* the same currency code from two issuers: two different tokens that look the same */}
            {/* for the codes of these fields, with the issuers of the whole review. The screen above has a warning
                of its own for its own amounts; when both see the same code, both say it. */}
            <SameCodeWarning amounts={[...ofScreen, ...ofFields]} onlyCodesOf={ofFields} />
            {rows.map((field) => (
                <View key={field.name} style={styles.contentBox}>
                    <Text selectable style={[styles.value, AppStyles.bold]}>{field.name}</Text>
                    {displayValue(field.value)}
                    {field.token && <AmountIssuer row={`field-${field.name}`} amount={field.token} mptIdShown />}
                </View>
            ))}
        </View>
    );
};

export default ExtraFields;
