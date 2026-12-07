/* eslint-disable react/jsx-props-no-spreading */
import React, { useContext, useRef } from 'react';
import { Animated, StyleSheet, View, ViewProps } from 'react-native';

import { supportsAndroidMultiWindowLayout } from '@common/helpers/androidMultiWindow';
import { AndroidWindowSurroundContext } from '@common/helpers/androidWindowContext';
import { useAndroidPaneKeyboard } from '@common/helpers/androidPaneKeyboard';
import KeyboardAwareScrollView from '@components/General/KeyboardAwareScrollView/KeyboardAwareScrollView';

const SCROLL_STYLE = { flexGrow: 0, flexShrink: 1, alignSelf: 'stretch' as const };
const FILL_STYLE = { flexGrow: 1, flexShrink: 1, flexBasis: 0 };
const FILL_CONTENT_STYLE = { flex: 1 };
const VIEWPORT_STYLE = {
    position: 'absolute' as const, left: 0, right: 0, top: 0, bottom: 0,
    justifyContent: 'center' as const, alignItems: 'center' as const,
};

type Props = ViewProps & { scrollable?: boolean; normalWidth?: number; normalFill?: boolean };

/**
 * True when the card puts its children in its own scroll view (a new Android build, and `scrollable`). Layout
 * gives such a scroll view no more height than the room of the card, and gives its children all the height
 * that they ask for: the height of the card then says nothing about the height of its content. A child that
 * must know the full height of the content works it out from its own places in that scroll view.
 */
export const androidPaneCardWrapsChildren = (scrollable = true): boolean => (
    supportsAndroidMultiWindowLayout() && scrollable
);

/** Keep the same input subtree while a new Android build enters or leaves a split pane. */
const AndroidPaneCard = React.forwardRef<View, Props>(({
    children, style, scrollable = true, normalWidth, normalFill = false, ...props
}, ref) => {
    const pane = useContext(AndroidWindowSurroundContext);
    const viewport = useRef<View>(null);
    const fullPane = supportsAndroidMultiWindowLayout() && pane?.fullPane === true;
    const bounds = useAndroidPaneKeyboard(fullPane, viewport, pane?.columnWidth ?? 0, pane?.height ?? 0);
    if (!supportsAndroidMultiWindowLayout()) {
        // iOS and older Android binaries retain their original native tree.
        return <View {...props} ref={ref} style={style}>{children}</View>;
    }

    const cardStyle = StyleSheet.flatten(style);
    return (
        <View ref={viewport} pointerEvents="box-none"
            style={fullPane ? VIEWPORT_STYLE : normalFill ? FILL_STYLE : undefined}
            onLayout={bounds.onLayout}>
            <View {...props} ref={ref} style={[
                style,
                !fullPane && normalFill ? FILL_STYLE : undefined,
                !fullPane && normalWidth !== undefined ? { width: normalWidth } : undefined,
                fullPane ? {
                    width: bounds.width * 0.9,
                    maxHeight: Math.max(1, bounds.availableHeight - 20),
                    // Center in the visible area. Legacy whole-card displacement
                    // cannot move the header outside this bounded viewport.
                    marginBottom: bounds.height - bounds.availableHeight,
                } : undefined,
            ]}>
                {scrollable ? <KeyboardAwareScrollView
                    style={!fullPane && normalFill ? FILL_STYLE : SCROLL_STYLE}
                    // The children keep the full card width and the card's own alignment. An
                    // alignItems on the scroll content would make their parent as narrow as its
                    // widest child: a centred card then lost its centre and its full-width rows.
                    contentContainerStyle={!fullPane && normalFill ? FILL_CONTENT_STYLE : undefined}
                    contentStyle={cardStyle?.alignItems ? { alignItems: cardStyle.alignItems } : undefined}
                    enabled={fullPane}
                    observeKeyboard={fullPane}
                    scrollEnabled={fullPane}
                    keyboardShouldPersistTaps="handled"
                    keyboardDismissMode="none"
                    showsVerticalScrollIndicator={fullPane}
                >
                    {children}
                </KeyboardAwareScrollView> : children}
            </View>
        </View>
    );
});
AndroidPaneCard.displayName = 'AndroidPaneCard';

export const AnimatedAndroidPaneCard = Animated.createAnimatedComponent(AndroidPaneCard);
export default AndroidPaneCard;
