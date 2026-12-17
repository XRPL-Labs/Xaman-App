import React, { useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, Animated, AppState, Easing, ScrollView, StyleSheet, Text, View } from 'react-native';

import Localize from '@locale';
import Fonts from '@theme/fonts';

import Fingerprint, { getPalette } from './Fingerprint';

const styles = StyleSheet.create({
    fill: { flex: 1, alignSelf: 'stretch' },
    copy: { width: '100%', maxWidth: 460, paddingHorizontal: 20, alignSelf: 'center' },
    track: { width: 90, height: 4, alignSelf: 'center', marginBottom: 16, direction: 'ltr' },
    dash: { position: 'absolute', left: 0, width: 40, height: 4, borderRadius: 2 },
    title: { fontFamily: Fonts.base.familyExtraBold, fontSize: 28, textAlign: 'center' },
    caption: { fontFamily: Fonts.base.family, fontSize: 16.5, textAlign: 'center', marginTop: 4 },
});

type Props = {
    verifying: boolean;
    network: string;
    theme: string;
    topInset: number;
    bottomInset: number;
};

const titles = ['send.signing', 'send.submitting', 'send.verifying'];

// These timers only pace the labels. The parent starts verification and replaces
// this entire view as soon as there is a result, even during the first two seconds.
function useStep(verifying: boolean) {
    const [elapsed, setElapsed] = useState(0);
    useEffect(() => {
        const signing = setTimeout(() => setElapsed(1), 1000);
        const submitting = setTimeout(() => setElapsed(2), 2000);
        return () => {
            clearTimeout(signing);
            clearTimeout(submitting);
        };
    }, []);
    return elapsed === 2 && !verifying ? 1 : elapsed;
}

function useMotionAllowed() {
    const [reduced, setReduced] = useState(true);
    const [foreground, setForeground] = useState(AppState.currentState !== 'background');
    useEffect(() => {
        let pending = true;
        const motion = AccessibilityInfo.addEventListener('reduceMotionChanged', (value) => {
            pending = false;
            setReduced(value);
        });
        AccessibilityInfo.isReduceMotionEnabled()
            .then((value) => {
                if (pending) setReduced(value);
            })
            .catch(() => undefined);
        const focus = AppState.addEventListener('change', (state) => setForeground(state !== 'background'));
        return () => {
            pending = false;
            motion.remove();
            focus.remove();
        };
    }, []);
    return foreground && !reduced;
}

// Keep the mark centred in the actual app pane. Reserve space for the measured
// translation first, moving the art up only when unusually large text needs it.
export function progressLayout(
    width: number,
    height: number,
    copyHeight: number,
    topInset: number,
    bottomInset: number,
) {
    const top = Math.max(topInset + 145, Math.min(0.798 * height, height - bottomInset - 20 - copyHeight));
    const center = Math.max((topInset + top) / 2, Math.min(height / 2, top - 102));
    const unit = Math.max(0, Math.min(1.15, width / 393, (top - center) / 253, (center - topInset) / 253));
    return { top, center, unit };
}

const offsets = [
    [0, -11, -11],
    [36, 25, 14],
    [61, 61, 50],
];
const inputRange = [0, 1, 2];

const StepBars = ({ position, color }: { position: Animated.Value; color: string }) => {
    return (
        <View style={styles.track}>
            {offsets.map((outputRange, i) => (
                <Animated.View
                    key={outputRange[0]}
                    style={[
                        styles.dash,
                        {
                            backgroundColor: color,
                            opacity: position.interpolate({
                                inputRange,
                                outputRange: inputRange.map((j) => (j === i ? 1 : j > i ? 0.5 : 0.12)),
                            }),
                            transform: [
                                { translateX: position.interpolate({ inputRange, outputRange }) },
                                {
                                    scaleX: position.interpolate({
                                        inputRange,
                                        outputRange: inputRange.map((j) => (i === j ? 1 : 0.45)),
                                    }),
                                },
                            ],
                        },
                    ]}
                />
            ))}
        </View>
    );
};

const TransactionProgress = ({ verifying, network, theme, topInset, bottomInset }: Props) => {
    const [{ width, height }, setBounds] = useState({ width: 0, height: 0 });
    const [copyHeight, setCopyHeight] = useState(80);
    const moving = useMotionAllowed();
    const step = useStep(verifying);
    const position = useRef(new Animated.Value(0)).current;
    useEffect(() => {
        if (!moving) {
            position.setValue(step);
            return undefined;
        }
        const move = Animated.timing(position, {
            toValue: step,
            duration: 220,
            easing: Easing.out(Easing.cubic),
            useNativeDriver: true,
            isInteraction: false,
        });
        move.start();
        return () => move.stop();
    }, [position, moving, step]);

    const colors = getPalette(theme);
    const title = Localize.t(titles[step]);
    // Keep a trailing qualifier (e.g. "Xahau Testnet") together while allowing
    // longer custom network names to wrap at earlier spaces.
    const displayName = network.replace(/ (?=\S+$)/, '\u00a0');
    const caption = step === 2 ? Localize.t('send.waitingForConfirmation', { network: displayName }) : displayName;
    const { top, center, unit } = progressLayout(width, height, copyHeight, topInset, bottomInset);
    const transition = (from: number, to: number) =>
        position.interpolate({
            inputRange: [step - 1, step],
            outputRange: [from, to],
            extrapolate: 'clamp',
        });

    return (
        <ScrollView
            testID="submitting-view"
            style={[styles.fill, { backgroundColor: colors.background }]}
            contentContainerStyle={{ paddingTop: top, paddingBottom: bottomInset + 20 }}
            contentInsetAdjustmentBehavior="never"
            bounces={false}
            overScrollMode="never"
            onLayout={({ nativeEvent: { layout } }) => setBounds({ width: layout.width, height: layout.height })}
        >
            {unit > 0 && <Fingerprint theme={theme} unit={unit} center={center} moving={moving} />}
            <View
                style={styles.copy}
                accessible
                accessibilityLiveRegion="polite"
                accessibilityLabel={`${title}. ${caption}`}
                onLayout={({ nativeEvent: { layout } }) => setCopyHeight(layout.height)}
            >
                <StepBars position={position} color={colors.ink} />
                <Animated.View
                    style={moving && { opacity: transition(0, 1), transform: [{ translateX: transition(12, 0) }] }}
                >
                    <Text style={[styles.title, { color: colors.primary }]}>{title}</Text>
                    <Text
                        style={[styles.caption, { color: colors.secondary }]}
                        textBreakStrategy="balanced"
                        lineBreakStrategyIOS="standard"
                    >
                        {caption}
                    </Text>
                </Animated.View>
            </View>
        </ScrollView>
    );
};

export default TransactionProgress;
