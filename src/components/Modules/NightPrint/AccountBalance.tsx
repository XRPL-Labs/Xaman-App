import React, { memo, useMemo, useState } from 'react';
import { LayoutChangeEvent, StyleSheet, TextStyle, View } from 'react-native';

import { TokenIcon } from '@components/Modules/TokenElement';
import { AppFonts } from '@theme';
import Localize from '@locale';

import RollingAmount from './RollingAmount';
import { cardInk, PrintOnCard } from './NightPrint';
import { printColors } from './colors';

const ICON = 14;
const GAP = 5;
const size = AppFonts.h5.size * 0.92;
const lineHeight = Math.ceil(size * 1.2);
const amount: TextStyle = { fontFamily: AppFonts.base.familyMonoBold, fontSize: size, color: printColors.title };
const styles = StyleSheet.create({
    balance: { flexDirection: 'row', alignItems: 'center', flexShrink: 0, marginLeft: 8 },
    icon: { tintColor: printColors.title, resizeMode: 'contain' },
    iconContainer: { marginRight: GAP },
});

/**
 * The amount as short text: at most 8 digits, so a large amount has fewer decimals. Decimals are cut, not rounded
 * up: the text never shows more than the account holds.
 */
export function balanceText(value: number) {
    const whole = Math.trunc(Math.abs(value)).toString().length;
    return Localize.formatNumber(value, Math.max(0, Math.min(6, 8 - whole)));
}

type Props = {
    value?: number;
    discreet?: boolean;
    /** The print of the card and where the amount ends in it: each character is black or white by what is behind it. */
    shown?: PrintOnCard;
    inset?: { right: number; bottom: number };
};

/** The native asset of the current network and how much of it the account holds, from the stored account data. */
const AccountBalance = memo(({ value, discreet, shown, inset }: Props) => {
    const [width, setWidth] = useState(0);
    const known = typeof value === 'number' && Number.isFinite(value);
    const text = !known ? '' : discreet ? '••••' : balanceText(value);
    // One colour for the icon and the whole amount, by the colours behind them: white on dark artwork.
    const ink = useMemo(() => {
        const textWidth = width - ICON - GAP;
        if (!shown || !inset || !text || textWidth <= 0) return undefined;
        const top = shown.height - inset.bottom - lineHeight;
        const end = shown.width - inset.right;
        const each = textWidth / text.length;
        const part = (left: number, wide: number) => ({ left, top, width: wide, height: lineHeight });
        const characters = text.split('').map((_, i) => part(end - textWidth + i * each, each));
        const { light, halo } = cardInk(shown, [part(end - width, ICON), ...characters]);
        const color = light ? printColors.light : printColors.title;
        // an amount that starts on the light part of the card and ends on dark artwork: a soft shadow behind it
        const shadow: TextStyle = halo ? {
            textShadowColor: light ? printColors.title : printColors.light,
            textShadowRadius: 4,
            textShadowOffset: { width: 0, height: 0 },
        } : {};
        return { color, text: { ...amount, ...shadow, color } };
    }, [shown, inset, text, width]);
    if (!known) return null;
    const onLayout = ({ nativeEvent: { layout } }: LayoutChangeEvent) => {
        if (Math.abs(layout.width - width) > 0.5) setWidth(layout.width);
    };
    return (
        <View style={styles.balance} onLayout={shown ? onLayout : undefined}>
            <TokenIcon
                token="Native"
                size={ICON}
                containerStyle={styles.iconContainer}
                style={ink ? [styles.icon, { tintColor: ink.color }] : styles.icon}
            />
            <RollingAmount text={text} style={ink?.text || amount} lineHeight={lineHeight} />
        </View>
    );
});

export default AccountBalance;
