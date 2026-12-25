import React, { memo, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { LayoutChangeEvent, StyleSheet, TextStyle, View } from 'react-native';

import { TokenIcon } from '@components/Modules/TokenElement';
import { AppFonts, AppSizes } from '@theme';
import Localize from '@locale';

import RollingAmount from './RollingAmount';
import type { PrintOnCard } from './NightPrint';
import { balanceInk, CardShade } from './balanceInk';
import { printColors } from './colors';

const ICON = 12.5;
const GAP = 4;
const { size } = AppFonts.p;
const lineHeight = Math.ceil(size * 1.2);
const amount: TextStyle = { fontFamily: AppFonts.base.familyMonoBold, fontSize: size, color: printColors.amount };
const styles = StyleSheet.create({
    balance: { flexDirection: 'row', alignItems: 'center', alignSelf: 'stretch', flexShrink: 0, marginLeft: 8 },
    icon: { tintColor: printColors.amount, resizeMode: 'contain' },
    iconContainer: { marginRight: GAP },
});

/**
 * The amount as short text: always a whole number, so that a list of amounts with and without decimals reads in
 * one way, and a large amount shows in full. An amount of 1 or more goes down to its whole number. An amount
 * below 1 is not shown as 0 (the account has an amount): it shows as "~1". The exact amount is on Home.
 */
export function balanceText(value: number) {
    if (value > 0 && value < 1) return `~${Localize.formatNumber(1, 0)}`;
    return Localize.formatNumber(Math.floor(value), 0);
}

type PrintProps = {
    fallbackColor?: string;
    /** The print of the card and where the amount ends in it: one foreground for the symbol and digits. */
    shown?: PrintOnCard;
    inset?: { right: number; bottom: number };
    onShade?: (shade?: CardShade) => void;
};

type Props = PrintProps & {
    value?: number;
    discreet?: boolean;
    /** A plain row already knows its foreground colour and needs no artwork measurements. */
    plainColor?: string;
};

const renderAmount = (text: string, style: TextStyle, onLayout?: (e: LayoutChangeEvent) => void) => (
    <View style={styles.balance} onLayout={onLayout}>
        <TokenIcon
            token="Native"
            size={ICON}
            containerStyle={styles.iconContainer}
            style={[styles.icon, { tintColor: style.color }]}
        />
        <RollingAmount text={text} style={style} lineHeight={lineHeight} />
    </View>
);

const PrintedBalance = ({ text, shown, inset, onShade, fallbackColor }: PrintProps & { text: string }) => {
    const [{ width, rowHeight }, setSize] = useState({ width: 0, rowHeight: lineHeight });
    const known = !!text;
    // One colour for the icon and the whole amount, by the colours behind them: white on dark artwork.
    const ink = useMemo(() => {
        if (!shown || !inset || !known || width <= 0) return undefined;
        // The access badge can be taller than the text. Sample the glyphs at the centre of the actual row.
        const height = Math.max(AppSizes.scale(ICON), size * 0.84);
        const { light, shade } = balanceInk(shown, {
            left: shown.width - inset.right - width, top: shown.height - inset.bottom - (rowHeight + height) / 2,
            width, height,
        });
        const color = light ? printColors.light : printColors.amount;
        return { text: { ...amount, color }, shade };
    }, [shown, inset, known, width, rowHeight]);
    const tell = useRef(onShade);
    tell.current = onShade;
    // before the screen shows the new colour: the white amount and its shade come in the same frame
    useLayoutEffect(() => {
        tell.current?.(ink?.shade);
    }, [ink?.shade]);
    if (!known) return null;
    const onLayout = ({ nativeEvent: { layout } }: LayoutChangeEvent) => {
        if (Math.abs(layout.width - width) > 0.5 || Math.abs(layout.height - rowHeight) > 0.5) {
            setSize({ width: layout.width, rowHeight: layout.height });
        }
    };
    // Measure printed rows from their first layout, even when the artwork arrives later.
    return renderAmount(text, ink?.text ?? (fallbackColor ? { ...amount, color: fallbackColor } : amount), onLayout);
};

/** The native asset of the current network and how much of it the account holds, from the stored account data. */
const AccountBalance = memo(({ value, discreet, plainColor, shown, inset, onShade, fallbackColor }: Props) => {
    const known = typeof value === 'number' && Number.isFinite(value);
    const text = !known ? '' : discreet ? '••••' : balanceText(value);
    if (plainColor) return known ? renderAmount(text, { ...amount, color: plainColor }) : null;
    return <PrintedBalance text={text} shown={shown} inset={inset} onShade={onShade} fallbackColor={fallbackColor} />;
});

export default AccountBalance;
