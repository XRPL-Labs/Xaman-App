import React, { memo, useEffect, useMemo, useRef } from 'react';
import { Animated, Easing, Image, StyleSheet, View } from 'react-native';

import Colors, { ColorsTheme } from '@theme/colors';

// Alpha masks of the splash fingerprint, cropped to the visible part of each contour.
const ridges = [
    { source: require('./assets/ridge-01.png'), width: 120, height: 192 },
    { source: require('./assets/ridge-02.png'), width: 140, height: 224 },
    { source: require('./assets/ridge-03.png'), width: 160, height: 254 },
    { source: require('./assets/ridge-04.png'), width: 180, height: 286 },
    { source: require('./assets/ridge-05.png'), width: 200, height: 316 },
    { source: require('./assets/ridge-06.png'), width: 220, height: 346 },
    { source: require('./assets/ridge-07.png'), width: 240, height: 378 },
    { source: require('./assets/ridge-08.png'), width: 260, height: 412 },
    { source: require('./assets/ridge-09.png'), width: 278, height: 446 },
    { source: require('./assets/ridge-10.png'), width: 298, height: 478 },
    { source: require('./assets/ridge-11.png'), width: 318, height: 500 },
    { source: require('./assets/ridge-12.png'), width: 338, height: 500 },
    { source: require('./assets/ridge-13.png'), width: 358, height: 500 },
    { source: require('./assets/ridge-14.png'), width: 378, height: 500 },
];

const { blue } = Colors;
const palettes = {
    light: { mark: blue, ink: blue, rings: [blue, blue, blue] },
    dark: { mark: '#F6F9FF', ink: '#80A9FF', rings: ['#76ABFF', '#477DFF', '#3264EB'] },
    moonlight: { mark: '#B5C7FF', ink: '#A7B9FF', rings: ['#B5C6FF', '#899EFF', '#7A8EDC'] },
    royal: { mark: Colors.white, ink: '#86B8FF', rings: ['#97DFFF', '#397AFF', '#3564FF'] },
};

export function getPalette(theme: string) {
    switch (theme) {
        case 'dark':
        case 'moonlight':
        case 'royal':
            return {
                ...palettes[theme],
                background: ColorsTheme[theme].background,
                primary: Colors.white,
                secondary: Colors.silver,
            };
        default:
            return { ...palettes.light, background: '#FAFBFF', primary: '#0C1537', secondary: '#535F7E' };
    }
}

// One native clock drives all ridges. Sample the travelling wave once, with a slower
// fade behind the crest and a small expansion following the change in brightness.
const inputRange = Array.from({ length: 61 }, (_, i) => i / 60);
const wave = ridges.map(({ width }, i) => {
    const distance = i / (ridges.length - 1);
    const crest = 0.091 + 0.832 * distance;
    const pulse = (t: number, attack: number, decay: number) => Math.exp(-0.5 * (t / (t > 0 ? decay : attack)) ** 2);
    const times = inputRange.map((t) => ((t - crest + 1.5) % 1) - 0.5);
    const base = 0.019 + 0.167 * (1 - distance) ** 1.37;
    const peak = 0.735 * (1 - distance) ** 0.91;
    return {
        opacity: times.map((t) => base + peak * pulse(t, 0.045, 0.091)),
        scale: times.map((t) => 1 + ((5.05 - 2.4 * distance) / width) * pulse(t - 0.047, 0.071, 0.137)),
    };
});

const styles = StyleSheet.create({
    layer: { position: 'absolute' },
    center: { position: 'absolute', width: '100%', alignItems: 'center', justifyContent: 'center' },
});

type Props = { theme: string; unit: number; center: number; moving: boolean };

const Fingerprint = ({ theme, unit, center, moving }: Props) => {
    const clock = useRef(new Animated.Value(0.32)).current;
    useEffect(() => {
        if (!moving) {
            clock.setValue(0.32);
            return undefined;
        }
        clock.setValue(0);
        const cycle = Animated.loop(
            Animated.timing(clock, {
                toValue: 1,
                duration: 2190,
                easing: Easing.linear,
                useNativeDriver: true,
                isInteraction: false,
            }),
        );
        cycle.start();
        return () => cycle.stop();
    }, [clock, moving]);

    const layers = useMemo(() => {
        const { rings } = getPalette(theme);
        return ridges.map(({ source, width, height }, i) => (
            <Animated.Image
                key={width}
                source={source}
                fadeDuration={0}
                resizeMode="stretch"
                style={[
                    styles.layer,
                    {
                        width: width * unit,
                        height: height * unit,
                        tintColor: rings[Math.floor((i * rings.length) / ridges.length)],
                        opacity: clock.interpolate({ inputRange, outputRange: wave[i].opacity }),
                        transform: [{ scale: clock.interpolate({ inputRange, outputRange: wave[i].scale }) }],
                    },
                ]}
            />
        ));
    }, [clock, theme, unit]);

    return (
        <View
            pointerEvents="none"
            accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants"
            style={[styles.center, { top: center - 250 * unit, height: 500 * unit }]}
        >
            {theme === 'royal' && (
                <Image
                    source={require('./assets/field.png')}
                    fadeDuration={0}
                    style={[styles.layer, { width: 360 * unit, height: 480 * unit }]}
                />
            )}
            {layers}
            <Image
                source={require('./assets/brand.png')}
                fadeDuration={0}
                style={{ width: 84.8 * unit, height: 41.8 * unit, tintColor: getPalette(theme).mark }}
            />
        </View>
    );
};

export default memo(Fingerprint);
