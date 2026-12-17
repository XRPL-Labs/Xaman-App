import React, { memo } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { TokenIcon } from '@components/Modules/TokenElement';
import { AppFonts } from '@theme';
import Localize from '@locale';

import RollingAmount from './RollingAmount';
import { printColors } from './colors';

const size = AppFonts.h5.size * 0.92;
const lineHeight = Math.ceil(size * 1.2);
const styles = StyleSheet.create({
    balance: { flexDirection: 'row', alignItems: 'center', flexShrink: 0, marginLeft: 8 },
    icon: { tintColor: printColors.title, resizeMode: 'contain' },
    iconContainer: { marginRight: 5 },
    amount: { fontFamily: AppFonts.base.familyMonoBold, fontSize: size, color: printColors.title },
});

/**
 * The amount as short text: at most 8 digits, so a large amount has fewer decimals. Decimals are cut, not rounded
 * up: the text never shows more than the account holds.
 */
export function balanceText(value: number) {
    const whole = Math.trunc(Math.abs(value)).toString().length;
    return Localize.formatNumber(value, Math.max(0, Math.min(6, 8 - whole)));
}

type Props = { value?: number; discreet?: boolean };

/** The native asset of the current network and how much of it the account holds, from the stored account data. */
const AccountBalance = memo(({ value, discreet }: Props) => {
    if (typeof value !== 'number' || !Number.isFinite(value)) return null;
    return (
        <View style={styles.balance}>
            <TokenIcon token="Native" size={14} containerStyle={styles.iconContainer} style={styles.icon} />
            {discreet
                ? <Text style={[styles.amount, { lineHeight }]}>••••</Text>
                : <RollingAmount text={balanceText(value)} style={styles.amount} lineHeight={lineHeight} />}
        </View>
    );
});

export default AccountBalance;
