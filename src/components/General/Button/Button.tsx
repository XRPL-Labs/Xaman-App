/* eslint-disable react/jsx-props-no-spreading */
import React, { Component, PropsWithChildren } from 'react';
import { isEqual } from 'lodash';

import { View, Text, TextStyle, ViewStyle, ImageStyle, StyleProp } from 'react-native';

import { Images } from '@common/helpers/images';
import { IconAccessibilityLabel } from '@common/helpers/accessibility';

import { TouchableDebounce } from '@components/General/TouchableDebounce';
import { LoadingIndicator } from '@components/General/LoadingIndicator';
import { Icon } from '@components/General/Icon';

import styles from './styles';

/* Types ==================================================================== */
interface Props extends PropsWithChildren {
    style?: StyleProp<ViewStyle>;
    textStyle?: StyleProp<TextStyle>;
    disabledStyle?: StyleProp<TextStyle>;
    iconStyle?: StyleProp<ImageStyle>;
    transparent?: boolean;
    secondary?: boolean;
    light?: boolean;
    contrast?: boolean;
    rounded?: boolean;
    nonBlock?: boolean;
    roundedSmall?: boolean;
    roundedMini?: boolean;
    roundedSmallBlock?: boolean;
    accessibilityLabel?: string;
    testID?: string;
    activeOpacity?: number;
    allowFontScaling?: boolean;
    adjustsFontSizeToFit?: boolean;
    numberOfLines?: number;
    isLoading?: boolean;
    isDisabled?: boolean;
    // screen readers: this button is the selected one of a group
    isSelected?: boolean;
    loadingIndicatorStyle?: 'light' | 'dark' | 'default';
    onPress?: () => void;
    onLongPress?: () => void;
    label?: string;
    icon?: Extract<keyof typeof Images, string>;
    iconPosition?: 'right' | 'left';
    iconSize?: number;
    hitSlop?: any;
}

/* Component ==================================================================== */
export default class Button extends Component<Props> {
    declare readonly props: Props & Required<Pick<Props, keyof typeof Button.defaultProps>>;

    static defaultProps: Partial<Props> = {
        iconPosition: 'left',
        iconSize: 20,
        activeOpacity: 0.6,
        allowFontScaling: false,
        adjustsFontSizeToFit: false,
        numberOfLines: 2,
    };

    // this button loads now, or has loaded before: see the name of the button in render()
    private hasBeenBusy = false;

    shouldComponentUpdate(nextProps: Props) {
        return !isEqual(nextProps, this.props);
    }

    renderInnerContent() {
        const {
            children,
            isLoading,
            label,
            icon,
            iconPosition,
            secondary,
            light,
            contrast,
            rounded,
            nonBlock,
            roundedSmall,
            roundedSmallBlock,
            roundedMini,
            allowFontScaling,
            adjustsFontSizeToFit,
            numberOfLines,
            textStyle,
            iconStyle,
            iconSize,
            isDisabled,
            loadingIndicatorStyle,
        } = this.props;

        // loading indicator
        if (isLoading) {
            return (
                <LoadingIndicator
                    size="small"
                    style={styles.spinner}
                    color={loadingIndicatorStyle ?? (light ? 'default' : 'light')}
                />
            );
        }

        // if children provided
        if (children) {
            return children;
        }

        return (
            <View style={styles.buttonWrapper}>
                {icon && iconPosition === 'left' && (
                    <Icon
                        name={icon}
                        size={iconSize}
                        style={[
                            styles.iconLeft,
                            light ? styles.iconButtonLight : {},
                            contrast ? styles.iconButtonContrast : {},
                            iconStyle,
                        ]}
                    />
                )}
                {label && (
                    <Text
                        style={[
                            styles.textButton,
                            secondary && styles.textButtonSecondary,
                            light && styles.textButtonLight,
                            contrast && styles.textButtonContrast,
                            nonBlock && styles.textButtonNonBlock,
                            rounded && styles.textButtonRounded,
                            roundedSmall && styles.textButtonRoundedSmall,
                            roundedMini && styles.textButtonRoundedMini,
                            roundedSmallBlock && styles.textButtonRoundedSmallBlock,
                            isDisabled && styles.textButtonDisabled,
                            textStyle,
                        ]}
                        numberOfLines={numberOfLines}
                        allowFontScaling={allowFontScaling}
                        adjustsFontSizeToFit={adjustsFontSizeToFit}
                    >
                        {label}
                    </Text>
                )}
                {icon && iconPosition === 'right' && (
                    <Icon
                        name={icon}
                        size={iconSize}
                        style={[
                            styles.iconRight,
                            light ? styles.iconButtonLight : {},
                            contrast ? styles.iconButtonContrast : {},
                            iconStyle,
                        ]}
                    />
                )}
            </View>
        );
    }

    onPress = () => {
        const { onPress, isLoading } = this.props;

        if (!isLoading && typeof onPress === 'function') {
            onPress();
        }
    };

    onLongPress = () => {
        const { onLongPress, isLoading } = this.props;

        if (!isLoading && typeof onLongPress === 'function') {
            onLongPress();
        }
    };

    render() {
        const {
            isDisabled,
            style,
            transparent,
            secondary,
            light,
            contrast,
            rounded,
            nonBlock,
            roundedSmall,
            roundedSmallBlock,
            roundedMini,
            disabledStyle,
            accessibilityLabel,
            activeOpacity,
            testID,
            hitSlop,
            label,
            icon,
            children,
            isLoading,
            isSelected,
        } = this.props;

        // Keep a native disabled host. A plain View reports enabled=true, so
        // e2e wait-for-enabled passed while Confirm still ignored presses
        // (ToS version not posted yet).
        // Android: React Native writes the description of a view (its name, then "busy") only when that text is
        // not empty. A text button has no name of its own: a screen reader reads its text. While it loads, the
        // text is not there and the description is "busy" alone, and after the loading nothing takes "busy" away
        // (an empty description is never written). So a text button that loads, or has loaded, gets its label
        // as its name: "Send, busy" while it loads, then "Send". A button that never loads is not changed.
        if (isLoading) {
            this.hasBeenBusy = true;
        }
        const nameOfLoadedButton = label && this.hasBeenBusy ? label : undefined;

        const touchableProps = {
            testID,
            // a button that only shows an icon is named after what the icon does
            accessibilityLabel:
                accessibilityLabel ??
                nameOfLoadedButton ??
                (!label && !children ? IconAccessibilityLabel(icon) : undefined),
            activeOpacity,
            hitSlop,
        };

        return (
            <TouchableDebounce
                accessibilityRole="button"
                accessibilityState={{ disabled: !!isDisabled, busy: !!isLoading, selected: isSelected }}
                delayPressIn={0}
                style={[
                    styles.button,
                    transparent && styles.buttonTransparent,
                    secondary && styles.buttonSecondary,
                    light && styles.buttonLight,
                    contrast && styles.buttonContrast,
                    rounded && styles.buttonRounded,
                    nonBlock && styles.buttonNonBlock,
                    roundedSmall && styles.buttonRoundedSmall,
                    roundedSmallBlock && styles.buttonRoundedSmallBlock,
                    roundedMini && styles.buttonRoundedMini,
                    isDisabled && (disabledStyle || styles.buttonDisabled),
                    style,
                ]}
                onPress={this.onPress}
                onLongPress={this.onLongPress}
                disabled={isDisabled}
                {...touchableProps}
            >
                {this.renderInnerContent()}
            </TouchableDebounce>
        );
    }
}
