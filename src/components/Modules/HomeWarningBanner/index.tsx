import React, { useEffect, useState } from 'react';
import { LayoutChangeEvent, NativeSyntheticEvent, Text, TextLayoutEventData, TextStyle, View } from 'react-native';
import { TouchableDebounce } from '@components/General/TouchableDebounce';
import { Icon } from '@components/General/Icon';
import StyleService from '@services/StyleService';
import AppFonts from '@theme/fonts';
import colors from '@theme/colors';
import { HexToRgbA } from '@common/utils/color';

const styles = StyleService.create({
    banner: {
        flexDirection: 'row',
        alignItems: 'center',
        padding: 12,
        marginHorizontal: 12,
        marginBottom: 12,
        borderRadius: 14,
        gap: 10,
    },
    orange: {
        backgroundColor: StyleService.select({
            light: HexToRgbA(colors.orange, 0.16),
            dark: HexToRgbA(colors.orange, 0.2),
        }),
    },
    red: {
        backgroundColor: StyleService.select({
            light: HexToRgbA(colors.red, 0.1),
            dark: HexToRgbA(colors.red, 0.2),
        }),
    },
    orangeTitle: { color: StyleService.select({ light: '#8A591B', dark: '$orange' }) },
    redTitle: { color: StyleService.select({ light: '$darkRed', dark: '$red' }) },
    iconBox: { width: 36, height: 36, borderRadius: 11, alignItems: 'center', justifyContent: 'center' },
    orangeIcon: { tintColor: StyleService.select({ light: '#8A591B', dark: '$orange' }) },
    redIcon: { tintColor: StyleService.select({ light: '$darkRed', dark: '$red' }) },
    copy: { flex: 1, minWidth: 0 },
    title: { color: '$textPrimary', fontFamily: AppFonts.base.familyBold, fontSize: 13, lineHeight: 18 },
    subtitle: {
        color: '$textSecondary',
        fontFamily: AppFonts.base.family,
        fontSize: 11,
        lineHeight: 16,
        marginTop: 2,
    },
    chevron: { tintColor: '$textSecondary' },
    // the longer title is laid out here, out of sight, to see if it fits on one line
    measure: { position: 'absolute', left: 0, right: 0, top: 0, opacity: 0 },
    notYet: { opacity: 0 },
});

/**
 * The title of the banner. With a `longTitle`, that one is shown when it fits on one line of this banner, on
 * this screen, in this language; when it would break to a second line, the short `title` is shown. The long one
 * is never squeezed or cut off.
 */
const BannerTitle = ({ title, longTitle, style }: { title: string; longTitle?: string; style: TextStyle[] }) => {
    // undefined: not measured yet (for this text, at this width)
    const [fits, setFits] = useState<boolean | undefined>(undefined);
    const [width, setWidth] = useState(0);

    useEffect(() => {
        setFits(undefined);
    }, [title, longTitle]);

    if (!longTitle) {
        return <Text style={style}>{title}</Text>;
    }

    const onLayout = (event: LayoutChangeEvent) => {
        const next = Math.round(event.nativeEvent.layout.width);
        if (next !== width) {
            // another width (a fold, a split window): measure again
            setWidth(next);
            setFits(undefined);
        }
    };
    const onMeasured = (event: NativeSyntheticEvent<TextLayoutEventData>) => {
        setFits(event.nativeEvent.lines.length <= 1);
    };

    return (
        <View onLayout={onLayout}>
            {fits === undefined && (
                <Text
                    testID="home-backup-warning-title-measure"
                    style={[...style, styles.measure]}
                    onTextLayout={onMeasured}
                    accessible={false}
                    accessibilityElementsHidden
                    importantForAccessibility="no-hide-descendants"
                >
                    {longTitle}
                </Text>
            )}
            <Text testID="home-backup-warning-title" style={fits === undefined ? [...style, styles.notYet] : style}>
                {fits ? longTitle : title}
            </Text>
        </View>
    );
};

export const HomeWarningBanner = ({
    variant,
    title,
    longTitle,
    subtitle,
    onPress,
}: {
    variant: 'orange' | 'red';
    title: string;
    // shown in the place of the title when it fits on one line
    longTitle?: string;
    subtitle: string;
    onPress: () => void;
}) => (
    <TouchableDebounce
        testID={`home-${variant}-backup-warning`}
        accessibilityRole="button"
        onPress={onPress}
        style={[styles.banner, styles[variant]]}
    >
        <View style={[styles.iconBox, styles[variant]]}>
            <Icon
                name={variant === 'orange' ? 'IconScanCard' : 'IconFileText'}
                size={21}
                style={variant === 'orange' ? styles.orangeIcon : styles.redIcon}
            />
        </View>
        <View style={styles.copy}>
            <BannerTitle
                title={title}
                longTitle={longTitle}
                style={[styles.title, variant === 'orange' ? styles.orangeTitle : styles.redTitle]}
            />
            <Text style={styles.subtitle}>{subtitle}</Text>
        </View>
        <Icon name="IconChevronRight" size={16} style={styles.chevron} />
    </TouchableDebounce>
);
