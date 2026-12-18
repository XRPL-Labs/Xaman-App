import React, { ReactNode, useContext, useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, Animated, Easing, ScrollView, StyleSheet, Text, View } from 'react-native';

import { AppScreens } from '@common/constants';
import { AndroidWindowSurroundContext } from '@common/helpers/androidWindowContext';
import { AppScreenKeys, Navigator } from '@common/helpers/navigator';
import { Button, ScreenReaderAnnouncement } from '@components/General';
import { getPalette } from '@components/Modules/TransactionProgress/Fingerprint';
import Localize from '@locale';
import StyleService from '@services/StyleService';
import Colors from '@theme/colors';
import Fonts from '@theme/fonts';
import Sizes from '@theme/sizes';

import OutcomeField, { Outcome } from './OutcomeField';

const styles = StyleSheet.create({
    pane: { flex: 1, alignSelf: 'stretch', overflow: 'hidden' },
    field: { flex: 1 },
    sheet: { flexShrink: 1, maxHeight: '77%', borderTopLeftRadius: 36, borderTopRightRadius: 36, paddingTop: 12 },
    scroll: { flexGrow: 0, flexShrink: 1 },
    body: { width: '100%', maxWidth: 540, alignSelf: 'center', paddingHorizontal: 26, paddingVertical: 20 },
    compactTitle: { fontSize: 28 },
    compactSection: { marginTop: 14 },
    compactFooter: { paddingTop: 10 },
    compactBody: { paddingHorizontal: 19, paddingVertical: 10 },
    title: { fontFamily: Fonts.base.familyExtraBold, fontSize: 34, letterSpacing: -0.75 },
    subtitle: { fontFamily: Fonts.base.family, fontSize: 17, marginTop: 7 },
    section: { borderTopWidth: StyleSheet.hairlineWidth, marginTop: 24 },
    footer: { width: '100%', maxWidth: 540, alignSelf: 'center', paddingHorizontal: 20, paddingTop: 24 },
    button: { minHeight: 51, height: 'auto', borderRadius: 18, paddingVertical: 10 },
    buttonLabel: { fontSize: 18, flexShrink: 1 },
});

// Accessibility services receive this announcement. Only fixed outcome
// labels belong here, never a payload, recipient, amount or Hook response.
const titles: Record<Outcome, string> = {
    confirmed: 'send.confirmed',
    failed: 'send.submitFailed',
    queued: 'send.txResultQueued',
    uncertain: 'send.verificationFailed',
    signed: 'send.transactionSignedSuccessfully',
};

type Props = {
    screen: AppScreenKeys;
    testID: string;
    kind: Outcome;
    titleKey?: 'events.paymentSent' | 'send.sendingFailed';
    subtitle?: ReactNode;
    children?: ReactNode;
    onFinish: () => void;
    next?: boolean;
};

// Only the entrance is animated. A late accessibility response must never hide
// a result, and neither finishing nor navigating waits for this clock.
function useEntrance() {
    const progress = useRef(new Animated.Value(0)).current;
    useEffect(() => {
        let pending = true;
        let animation: Animated.CompositeAnimation | undefined;
        function finish() {
            pending = false;
            animation?.stop();
            progress.setValue(1);
        }
        const subscription = AccessibilityInfo.addEventListener('reduceMotionChanged', (reduced) => {
            if (reduced) finish();
        });
        const fallback = setTimeout(finish, 200);
        AccessibilityInfo.isReduceMotionEnabled()
            .then((reduced) => {
                if (!pending) return;
                clearTimeout(fallback);
                if (reduced) {
                    finish();
                    return;
                }
                animation = Animated.timing(progress, {
                    toValue: 1,
                    duration: 530,
                    easing: Easing.out(Easing.quad),
                    useNativeDriver: true,
                    isInteraction: false,
                });
                animation.start();
            })
            .catch(() => {
                if (pending) finish();
            });
        return () => {
            pending = false;
            clearTimeout(fallback);
            subscription.remove();
            animation?.stop();
        };
    }, [progress]);
    return progress;
}

const TransactionOutcome = ({ screen, testID, kind, titleKey, subtitle, children, onFinish, next }: Props) => {
    const title = Localize.t(titleKey ?? titles[kind]);
    const [bounds, setBounds] = useState({ width: Sizes.screen.width, height: Sizes.screen.height });
    const [fieldHeight, setFieldHeight] = useState(Sizes.screen.height / 2);
    const surround = useContext(AndroidWindowSurroundContext);
    const theme = StyleService.getCurrentTheme();
    const palette = getPalette(theme);
    const compact = bounds.height < 670 || bounds.width <= 340;
    const progress = useEntrance();
    useEffect(() => {
        // Each result is the last step on its own navigation screen.
        Navigator.mergeOptions(screen, { statusBar: { style: 'light' } });
    }, [screen]);
    const rise = (start: number, end: number) =>
        progress.interpolate({ inputRange: [0.48, 1], outputRange: [start, end], extrapolate: 'clamp' });
    return (
        <View
            testID={testID}
            style={[styles.pane, { backgroundColor: palette.background }]}
            onLayout={({ nativeEvent: { layout } }) => setBounds({ width: layout.width, height: layout.height })}
        >
            <View style={styles.field} onLayout={({ nativeEvent: { layout } }) => setFieldHeight(layout.height)} />
            <OutcomeField
                kind={kind}
                width={bounds.width}
                height={fieldHeight}
                paneHeight={bounds.height}
                topInset={surround?.topInset ?? Sizes.safeAreaTopInset}
                background={palette.background}
                previousMark={kind === 'signed' || screen === AppScreens.Modal.Submit ? undefined : palette.mark}
                dark={theme !== 'light'}
                progress={progress}
            />
            <Animated.View
                style={[
                    styles.sheet,
                    {
                        backgroundColor: palette.background,
                        opacity: progress.interpolate({ inputRange: [0, 0.45, 0.74, 1], outputRange: [0, 0, 1, 1] }),
                        transform: [{ translateY: rise(60, 0) }],
                    },
                ]}
            >
                <ScrollView
                    style={styles.scroll}
                    contentContainerStyle={[styles.body, compact && styles.compactBody]}
                    contentInsetAdjustmentBehavior="never"
                    alwaysBounceVertical={false}
                    testID="outcome-scroll"
                >
                    <Text
                        accessibilityRole="header"
                        style={[styles.title, compact && styles.compactTitle, { color: palette.primary }]}
                    >
                        {title}
                    </Text>
                    <ScreenReaderAnnouncement message={title} />
                    {!!subtitle && <Text style={[styles.subtitle, { color: palette.secondary }]}>{subtitle}</Text>}
                    {!!children && (
                        <View
                            style={[
                                styles.section,
                                compact && styles.compactSection,
                                {
                                    borderColor: theme === 'light' ? Colors.silver : Colors.grey,
                                },
                            ]}
                        >
                            {children}
                        </View>
                    )}
                </ScrollView>
                <View
                    style={[
                        styles.footer,
                        compact && styles.compactFooter,
                        { paddingBottom: Sizes.safeAreaBottomInset + 18 },
                    ]}
                >
                    <Button
                        testID="close-button"
                        onPress={onFinish}
                        style={styles.button}
                        textStyle={styles.buttonLabel}
                        label={Localize.t(next ? 'global.next' : 'global.close')}
                    />
                </View>
            </Animated.View>
        </View>
    );
};

export default TransactionOutcome;
