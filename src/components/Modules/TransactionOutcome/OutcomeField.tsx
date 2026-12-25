import React from 'react';
import { Animated, Image, StyleSheet, View } from 'react-native';

import Colors from '@theme/colors';

// Solid fills also give Android the correct first frame while Fresco decodes the gradient.
const fields = {
    confirmed: { source: require('./assets/green.png'), color: '#099775' },
    failed: { source: require('./assets/red.png'), color: '#D83D55' },
    queued: { source: require('./assets/blue.png'), color: '#1144E0' },
    uncertain: { source: require('./assets/amber.png'), color: '#CE760F' },
    signed: { source: require('./assets/blue.png'), color: '#1144E0' },
};
const symbols = {
    queued: require('./assets/queued.png'),
    uncertain: require('./assets/uncertain.png'),
    signed: require('./assets/signed.png'),
};

export type Outcome = keyof typeof fields;

const styles = StyleSheet.create({
    center: { alignItems: 'center', justifyContent: 'center' },
    field: { ...StyleSheet.absoluteFillObject, alignItems: 'center' },
    layer: { position: 'absolute' },
    gradient: { width: '100%', height: '100%' },
    fingerprint: { width: '152%', height: '153%', opacity: 0.96, transform: [{ rotate: '22deg' }] },
    mask: { overflow: 'hidden', direction: 'ltr' },
    dim: { ...StyleSheet.absoluteFillObject, backgroundColor: Colors.black, opacity: 0.3 },
    white: { tintColor: Colors.white },
});

// Use the two halves of the very same 284 × 140 XV mask as the waiting screen.
// Keep the original proportions and crop the whitespace between the two marks.
const Mark = ({ kind, size }: { kind: Outcome; size: number }) => {
    if (kind !== 'confirmed' && kind !== 'failed') {
        return <Image source={symbols[kind]} fadeDuration={0} style={{ width: size, height: size }} />;
    }

    const scale = size / 146;
    const check = kind === 'confirmed';
    return (
        <View style={[styles.mask, { width: (check ? 146 : 117) * scale, height: 140 * scale }]}>
            <Image
                source={require('../TransactionProgress/assets/brand.png')}
                fadeDuration={0}
                style={[
                    styles.layer,
                    styles.white,
                    { width: 284 * scale, height: 140 * scale, left: -(check ? 129 : 9) * scale },
                ]}
            />
        </View>
    );
};

type Props = {
    kind: Outcome;
    width: number;
    height: number;
    paneHeight: number;
    topInset: number;
    dark: boolean;
    previousMark?: string;
    background: string;
    progress: Animated.Value;
};

// The opaque part of each mask is the colour of the previous screen. Its
// transparent centre is cut from brand.png, with enough margin to cover the
// entire pane at the start. Only the mask moves; the fingerprint stays still.
const masks = {
    confirmed: require('./assets/check-mask.png'),
    failed: require('./assets/cross-mask.png'),
    other: require('./assets/round-mask.png'),
};

const OutcomeField = ({
    kind,
    width,
    height,
    paneHeight,
    topInset,
    dark,
    previousMark,
    background,
    progress,
}: Props) => {
    const brand = kind === 'confirmed' || kind === 'failed';
    const side = Math.max(width, paneHeight) + 60;
    const unit = Math.min(1.15, width / 393, paneHeight / 852);
    const size = Math.max(32, Math.min(98, width * 0.24, paneHeight * 0.115, height * 0.19));
    const inset = Math.min(topInset / 2, Math.max(0, (height - size) / 2 - 6));
    const center = (height - paneHeight) / 2 + inset;
    const x = kind === 'confirmed' ? 18 : kind === 'failed' ? -22 : 0;
    const tween = (inputRange: number[], outputRange: number[]) =>
        progress.interpolate({ inputRange, outputRange, extrapolate: 'clamp' });
    return (
        <View
            style={[StyleSheet.absoluteFill, styles.center]}
            pointerEvents="none"
            accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants"
        >
            <Animated.View
                style={[
                    styles.field,
                    { backgroundColor: fields[kind].color, opacity: tween([0, 0.12, 0.34], [0, 0, 1]) },
                ]}
            >
                <View style={[styles.center, { width, height: height + 94 }]}>
                    <Image source={fields[kind].source} fadeDuration={0} resizeMode="stretch" style={styles.gradient} />
                    {dark && <View style={styles.dim} />}
                    <Image
                        source={require('./assets/contours.png')}
                        resizeMode="contain"
                        fadeDuration={0}
                        style={[styles.layer, styles.fingerprint]}
                    />
                </View>
            </Animated.View>
            <Animated.Image
                source={brand ? masks[kind] : masks.other}
                resizeMode="stretch"
                fadeDuration={0}
                style={[
                    styles.layer,
                    {
                        width: side,
                        height: side,
                        tintColor: background,
                        opacity: tween([0, 0.64, 0.9], [1, 1, 0]),
                        transform: [
                            { translateX: tween([0, 0.54], [x, 0]) },
                            { translateY: tween([0.2, 0.86], [0, center]) },
                            { scale: tween([0, 0.25, 0.48, 0.72, 0.93, 1], [1, 1, 1.67, 3.8, 8, 11]) },
                        ],
                    },
                ]}
            />
            {!!previousMark && (
                <Animated.View style={[StyleSheet.absoluteFill, styles.center, { opacity: tween([0, 0.28], [1, 0]) }]}>
                    <Image
                        source={require('./assets/contours.png')}
                        resizeMode="contain"
                        fadeDuration={0}
                        style={[styles.layer, { width: 393 * unit, height: 506 * unit, tintColor: previousMark }]}
                    />
                    <Image
                        source={require('../TransactionProgress/assets/brand.png')}
                        fadeDuration={0}
                        style={{ width: 84.8 * unit, height: 41.8 * unit, tintColor: previousMark }}
                    />
                </Animated.View>
            )}
            <Animated.View
                style={{
                    opacity: tween([0.62, 0.9], [0, 1]),
                    transform: [{ translateY: center }, { scale: tween([0.58, 0.94, 1], [0.65, 1.025, 1]) }],
                }}
            >
                <Mark kind={kind} size={size} />
            </Animated.View>
        </View>
    );
};

export default OutcomeField;
