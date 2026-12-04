import React, { useState } from 'react';
import { Text, TouchableOpacity, View } from 'react-native';
import { utils as AccountLibUtils } from 'xrpl-accountlib';

import { BaseTransaction } from '@common/libs/ledger/transactions/common';
import { InfoMessage } from '@components/General/InfoMessage';
import Localize from '@locale';
import { AppStyles } from '@theme';
import { readableHexText } from './extraFieldText';
import AmountIssuer, { IssuedAmount, SameCodeWarning } from './Templates/genuine/AmountIssuer';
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

type FieldRow = { name: string; value: unknown; token?: IssuedAmount };

/**
 * The token that an object names: a currency code with the address of an issuer (an amount, or the asset of
 * a pool). The row of its `issuer` then also gets the regular account block, so that a known issuer shows
 * with its name (issue 638).
 */
const tokenOf = (value: Record<string, unknown>): IssuedAmount => {
    const { currency, issuer } = value;
    if (typeof currency !== 'string' || typeof issuer !== 'string' || !AccountLibUtils.isValidAddress(issuer)) {
        return undefined;
    }
    return { currency, issuer };
};

/** One row per leaf. An unimplemented object or array is still shown field by field. */
const fieldRows = (name: string, value: unknown): FieldRow[] => {
    if (Array.isArray(value)) {
        if (!value.length) return [{ name, value: '[]' }];
        return value.flatMap((item, index) => fieldRows(`${name}[${index}]`, item));
    }
    if (value !== null && typeof value === 'object') {
        const entries = Object.entries(value as Record<string, unknown>);
        if (!entries.length) return [{ name, value: '{}' }];
        const token = tokenOf(value as Record<string, unknown>);
        return entries.flatMap(([key, child]) => {
            const rows = fieldRows(`${name}.${key}`, child);
            return token && key === 'issuer' ? rows.map((row) => ({ ...row, token })) : rows;
        });
    }
    return [{ name, value }];
};

/**
 * Hex that decodes as readable text can be tapped to show the original bytes.
 * An unknown transaction type already shows the no-screen warning, so it does not
 * repeat the extra-fields title or the "cannot fully decode" warning.
 */
const ExtraFields = ({ transaction, omitIntro = false }: { transaction: BaseTransaction; omitIntro?: boolean }) => {
    const fields = transaction.ExtraFields;
    if (!fields.length) return null;
    const rows = fields.flatMap(({ name, value }) => fieldRows(name, value));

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
            <SameCodeWarning amounts={rows.map((row) => row.token)} />
            {rows.map((field) => (
                <View key={field.name} style={styles.contentBox}>
                    <Text selectable style={[styles.value, AppStyles.bold]}>{field.name}</Text>
                    {displayValue(field.value)}
                    {field.token && <AmountIssuer row={`field-${field.name}`} issuer={field.token.issuer} />}
                </View>
            ))}
        </View>
    );
};

export default ExtraFields;
