import React, { Component } from 'react';
import { requireNativeComponent, StyleProp, StyleSheet, View, ViewStyle } from 'react-native';

import { AndroidWindowSurroundContext } from '@common/helpers/androidWindowContext';
import { supportsAndroidMultiWindowLayout } from '@common/helpers/androidMultiWindow';
import { AppSizes } from '@theme';

const NativeBlurView: any = requireNativeComponent('BlurView');
const FILL: ViewStyle = { position: 'absolute', left: 0, right: 0, top: 0, bottom: 0 };

/* Types ==================================================================== */
interface Props {
    children: React.ReactNode;
    blurType?: 'xlight' | 'light' | 'dark';
    blurAmount?: number;
    style?: StyleProp<ViewStyle>;
    /** Content style before backdrop bleed; used only in adaptive Android windows. */
    contentStyle?: StyleProp<ViewStyle>;
    /**
     * Android: nothing of the app is behind this view yet (the start of the app). The backdrop is
     * this plain colour, not a blur of the launch background.
     */
    plainColor?: string;
}

/* Component ==================================================================== */
class BlurView extends Component<Props> {
    static contextType = AndroidWindowSurroundContext;

    declare context: React.ContextType<typeof AndroidWindowSurroundContext>;

    render() {
        const { blurType, blurAmount, style, contentStyle, plainColor, children } = this.props;
        const plain = plainColor ? { backgroundColor: plainColor } : undefined;
        const surround = this.context;
        if (!surround && supportsAndroidMultiWindowLayout()) {
            const normal = StyleSheet.flatten(style) ?? {};
            const fallback: ViewStyle = {};
            // Keep edge-filled roots tied to their actual parent allocation.
            // Only intrinsic roots (CriticalProcessing) need the screen-size fallback.
            if (normal.width == null && !(normal.position === 'absolute' &&
                normal.left != null && normal.right != null)) fallback.width = AppSizes.screen.width;
            if (normal.height == null && !(normal.position === 'absolute' &&
                normal.top != null && normal.bottom != null)) fallback.height = AppSizes.screen.height;
            // Keep the same React parents through split entry/return. The root
            // style applies once; the legacy native layout still fills its child.
            return (
                <View style={[style, fallback]}>
                    <NativeBlurView blurType={blurType} blurAmount={blurAmount}
                        preserveReactChildLayout={false} style={plain ? [FILL, plain] : FILL}>
                        <View style={FILL}>{children}</View>
                    </NativeBlurView>
                </View>
            );
        }
        if (surround) {
            // Bound the native bitmap to this window, not the large iOS bleed.
            // Its adaptive layout flag preserves Yoga's child positions, and
            // keeps controls inside the blur's capture exclusion subtree.
            const frame: ViewStyle = { width: surround.columnWidth, height: surround.height };
            const width = surround.width * surround.scale;
            const height = surround.height * surround.scale;
            const backdrop: ViewStyle = {
                position: 'absolute', width, height,
                left: -surround.left + (width * (1 - surround.scale)) / (2 * surround.scale),
                top: (height * (1 - surround.scale)) / (2 * surround.scale),
            };
            // BlurView samples the root using its measured size. Cancel the
            // column transform, including its centre offset, so that sampling
            // and bitmap size match the visible window even in a small split.
            if (surround.scale !== 1) backdrop.transform = [{ scale: 1 / surround.scale }];
            const content: ViewStyle = {
                position: 'absolute',
                width: surround.columnWidth,
                height: surround.height,
                left: surround.left * surround.scale - (surround.columnWidth * (1 - surround.scale)) / 2,
                top: (height - surround.height) / 2,
            };
            if (surround.scale !== 1) content.transform = [{ scale: surround.scale }];
            return (
                <View style={[contentStyle, frame]}>
                    <NativeBlurView blurType={blurType} blurAmount={blurAmount}
                        preserveReactChildLayout style={plain ? [backdrop, plain] : backdrop}>
                        <View style={content}>{children}</View>
                    </NativeBlurView>
                </View>
            );
        }
        return (
            <NativeBlurView blurType={blurType} blurAmount={blurAmount} style={plain ? [style, plain] : style}>
                {children}
            </NativeBlurView>
        );
    }
}

export default BlurView;
