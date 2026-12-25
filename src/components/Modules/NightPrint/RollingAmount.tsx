import React, { memo, useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, Animated, Easing, StyleSheet, Text, TextStyle, View } from 'react-native';

type Props = { text: string; style: TextStyle; lineHeight: number };

const DIGITS = '0123456789';
const styles = StyleSheet.create({
    row: { flexDirection: 'row' },
    column: { overflow: 'hidden' },
});

/** The faces a place shows on its way to a new character: the old one, three digits, the new one. */
export function rollFaces(from: string, to: string, place: number) {
    if (!DIGITS.includes(to)) return [from, to];
    const start = DIGITS.includes(from) ? Number(from) : place;
    return [from, ...[1, 2, 3].map(step => DIGITS[(start + step * (3 + (place % 3) * 2)) % 10]), to];
}

const Column = ({ from, to, place, style, lineHeight }: {
    from: string; to: string; place: number; style: TextStyle; lineHeight: number;
}) => {
    const faces = rollFaces(from, to, place);
    const move = useRef(new Animated.Value(0)).current;
    useEffect(() => {
        const roll = Animated.timing(move, {
            toValue: 1,
            // the last digit starts first, each place to the left a little later
            delay: place * 30,
            duration: 420,
            easing: Easing.out(Easing.cubic),
            useNativeDriver: true,
        });
        roll.start();
        return () => roll.stop?.();
    }, [move, place]);
    const translateY = move.interpolate({ inputRange: [0, 1], outputRange: [0, -lineHeight * (faces.length - 1)] });
    return (
        <View style={[styles.column, { height: lineHeight }]}>
            <Animated.View style={{ transform: [{ translateY }] }}>
                {faces.map((face, i) => (
                    // eslint-disable-next-line react/no-array-index-key
                    <Text key={i} style={[style, { lineHeight, height: lineHeight }]}>{face}</Text>
                ))}
            </Animated.View>
        </View>
    );
};

/**
 * An amount in a fixed-width font. When the text changes, each place that changes flaps over to its new
 * character, as on a departure board. The first text shows at once, and so does a change with Reduce Motion on.
 */
const RollingAmount = memo(({ text, style, lineHeight }: Props) => {
    const reduceMotion = useRef(false);
    useEffect(() => {
        let live = true;
        Promise.resolve(AccessibilityInfo.isReduceMotionEnabled())
            .then(enabled => { if (live) reduceMotion.current = !!enabled; })
            .catch(() => {});
        const listener = AccessibilityInfo.addEventListener('reduceMotionChanged', enabled => {
            reduceMotion.current = enabled;
        });
        return () => { live = false; listener?.remove?.(); };
    }, []);

    // The change is found during the render, so the old text is never on the screen for one frame.
    const shown = useRef({ text, from: text, change: 0 });
    if (shown.current.text !== text) {
        shown.current = { text, from: shown.current.text, change: shown.current.change + 1 };
    }
    const { from, change } = shown.current;
    const length = Math.max(from.length, text.length);
    // After the last place came to rest the amount is one text again.
    const [rested, setRested] = useState(0);
    useEffect(() => {
        if (!change) return undefined;
        const timer = setTimeout(() => setRested(change), 420 + length * 30 + 80);
        return () => clearTimeout(timer);
    }, [change, length]);
    if (!change || rested === change || reduceMotion.current) {
        return <Text numberOfLines={1} style={[style, { lineHeight }]}>{text}</Text>;
    }
    const before = from.padStart(length);
    const after = text.padStart(length);
    return (
        // A screen reader gets the amount, not the separate characters.
        <View style={styles.row} accessibilityLabel={text}>
            {after.split('').map((character, i) => (before[i] === character
                // eslint-disable-next-line react/no-array-index-key
                ? <Text key={`same-${i}`} style={[style, { lineHeight }]}>{character}</Text>
                : <Column key={`${change}-${i}`} from={before[i]} to={character} place={length - 1 - i}
                    style={style} lineHeight={lineHeight} />
            ))}
        </View>
    );
});

export default RollingAmount;
