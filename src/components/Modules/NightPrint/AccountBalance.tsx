import React, { memo, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { LayoutChangeEvent, StyleSheet, TextStyle, View } from 'react-native';

import { TokenIcon } from '@components/Modules/TokenElement';
import { AppFonts } from '@theme';
import Localize from '@locale';

import RollingAmount from './RollingAmount';
import { cardInk, CardShade, PrintOnCard, SHADE_FULL } from './NightPrint';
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
    /** The dark shade that the card must put behind the amount, if any. */
    onShade?: (shade?: CardShade) => void;
};

/** The native asset of the current network and how much of it the account holds, from the stored account data. */
const AccountBalance = memo(({ value, discreet, shown, inset, onShade }: Props) => {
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
        const { light, shade } = cardInk(shown, [part(end - width, ICON), ...characters]);
        const color = light ? printColors.light : printColors.title;
        // an amount that starts on the light part of the card and ends on dark artwork is white, on a dark shade
        // of the card: the shade has its full strength behind the icon and the amount, up to the end of the card
        return {
            color, text: { ...amount, color }, strength: shade, shade: shade ? (width + inset.right) / SHADE_FULL : 0,
        };
    }, [shown, inset, text, width]);
    const shadeWidth = ink?.shade || 0;
    const strength = ink?.strength || 0;
    const tell = useRef(onShade);
    tell.current = onShade;
    // before the screen shows the new colour: the white amount and its shade come in the same frame
    useLayoutEffect(() => {
        tell.current?.(shadeWidth > 0 ? { width: shadeWidth, strength } : undefined);
    }, [shadeWidth, strength]);
    if (!known) return null;
    const onLayout = ({ nativeEvent: { layout } }: LayoutChangeEvent) => {
        if (Math.abs(layout.width - width) > 0.5) setWidth(layout.width);
    };
    return (
        // Always measured: the print of the card arrives after the first layout, and a view gets no new layout
        // event when it gets a listener later. Without the width the amount stays black on dark artwork.
        <View style={styles.balance} onLayout={onLayout}>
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
