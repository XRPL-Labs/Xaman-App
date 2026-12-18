import React, { memo, useEffect, useLayoutEffect, useMemo, useState } from 'react';
import { Dimensions, Image, LayoutChangeEvent, StyleSheet, View } from 'react-native';

import type { CardShade } from './balanceInk';
import { avatarUri } from './prefetch';
import { accountIconsEnabled } from './preference';
import StyleService from '@services/StyleService';
import type { Themes } from '@store/types';
import {
    AccountPrint, accountPrintIsDue, cachedAccountPrint, getAccountPrint, luminance, Place, printBackground,
    printPixelAt,
    rgbString, themedPrint,
} from './printPalette';

// scripts/account-print-gradient.js bakes the fade and the oval once for both platforms.
import fade from './gradient.json';
import shadePicture from './shade.json';

const radius = { home: 11, single: 11, switcher: 18, picker: 18, settings: 16, detail: 16, reference: 13, flow: 13 };
type Variant = keyof typeof radius;
type Size = { width: number; height: number };
export type PrintOnCard = Size & { print: AccountPrint; place: Place };
type Props = {
    address?: string;
    variant: Variant;
    onPrint?: (shown?: PrintOnCard) => void;
    shade?: CardShade;
};

const styles = StyleSheet.create({
    background: { ...StyleSheet.absoluteFillObject, overflow: 'hidden' },
    artwork: { position: 'absolute' },
    overlay: { position: 'absolute', top: 0, bottom: 0, right: 0 },
    // Use the existing clear space around the 40pt picker without moving its neighbours.
    flow: { top: -6, bottom: -6 },
});

const SHOWN = 0.38;
const CLEAR = 50 / 180;
const PAST_END = 0.16;
const FADING = 240 / 256;

// Horizontal centre of the contained subject, leaving room for the trailing control.
const centre = { switcher: 0.795, picker: 0.795, settings: 0.83, home: 0.81, flow: 0.81,
    reference: 0.86, single: 0.86, detail: 0.86 };

function calculatePlace(width: number, height: number, print: AccountPrint | null, variant: Variant): Place {
    if (print?.hashicon) {
        // A padded hexagon must bleed 16% past the card to fill its right corners.
        const drawn = Math.max(1.5 * height, SHOWN * width / (1 - PAST_END));
        const side = drawn * (1 + 2 * CLEAR);
        const shown = drawn * (1 - PAST_END);
        return { side, left: width - shown - drawn * CLEAR, top: (height - side) / 2, fade: shown };
    }
    const switcher = variant === 'switcher';
    const settings = variant === 'settings';
    const compact = variant === 'home' || variant === 'flow' || variant === 'single' || variant === 'reference';
    if (print && !print.bounds && !compact) {
        // Full-bleed pictures. Shift their subject up, clear of the amount or Edit.
        const side = Math.max(SHOWN * width, height * 1.27);
        const top = settings ? height - side : height * (switcher ? 0.4 : 0.5) - side / 2;
        return { side, left: width - side, top, fade: side };
    }
    // Fit the visible ink, including off-centre logos. Empty margins may extend outside
    // the card. The subject stays between the address and the ring, above the amount.
    const bounds = print?.bounds ?? { x: 0.5, y: 0.5, size: 1 };
    const fit = switcher ? 0.55 : settings ? 0.47 : 0.78;
    const target = Math.min(height * fit, width * (settings ? 0.15 : 0.14));
    const side = target / Math.max(0.25, bounds.size);
    const cx = width * centre[variant];
    const cy = height * (switcher ? 0.335 : settings ? 0.31 : 0.5);
    return { side, left: cx - side * bounds.x, top: cy - side * bounds.y, fade: 0 };
}

// One measured transform per variant. Resizing replaces just that entry, and evicting
// a print releases its transforms as well as the cached contrast decisions.
const transforms = new WeakMap<AccountPrint, Partial<Record<Variant, Size & { place: Place }>>>();
export function artworkPlace(width: number, height: number, print: AccountPrint | null, variant: Variant): Place {
    if (!print) return calculatePlace(width, height, print, variant);
    const entries = transforms.get(print) ?? {};
    const cached = entries[variant];
    if (cached?.width === width && cached.height === height) return cached.place;
    const place = calculatePlace(width, height, print, variant);
    entries[variant] = { width, height, place };
    transforms.set(print, entries);
    return place;
}

// Only the two fixed-height lists have interchangeable rows. Reuse an actual measurement
// on remount and always accept a corrected measurement from native layout.
const measured: Partial<Record<Variant, Size & { windowWidth: number }>> = {};

// Only hashicons extend behind the bare chevron on compact cards. Read both arms and the tip.
export function lightChevron(shown?: PrintOnCard) {
    if (!shown?.print.hashicon) return false;
    const { print, place, width, height } = shown;
    const level = (x: number, y: number) => luminance(printPixelAt(print, width, place, width - x, height / 2 + y));
    return [level(16, -2), level(22, 3), level(28, -2)].filter(value => value < 0.18).length >= 2;
}

// How far text that starts at the left of a compact card can go, in points from the left of the card.
// A contained logo: up to its visible ink. Artwork with a fade: up to the middle of the fade at most, and
// only as far as the text colour keeps a contrast of 4.5 to the artwork behind both text lines.
const TEXT_GAP = 8;
const TEXT_ON_FADE = 0.5;
const TEXT_LINES = [0.25, 0.4, 0.6, 0.75];
export function textRoom(shown: PrintOnCard, lightText: boolean) {
    const { print, place, width, height } = shown;
    if (!place.fade) {
        // A logo that still has its white paper (the picture without paper did not arrive) shows all of its square.
        const full = { x: 0.5, y: 0.5, size: 1 };
        const bounds = (print.paper && !print.logo ? undefined : print.bounds) ?? full;
        return place.left + place.side * (bounds.x - bounds.size / 2) - TEXT_GAP;
    }
    const end = width - place.fade * (1 - TEXT_ON_FADE);
    const readable = (x: number) => TEXT_LINES.every(line => {
        const level = luminance(printPixelAt(print, width, place, x, height * line));
        return lightText ? level <= 0.18 : level >= 0.2;
    });
    let x = width - place.fade;
    while (x < end && readable(x)) x += 2;
    return Math.min(x, end) - TEXT_GAP / 2;
}

type ArtworkProps = Omit<Props, 'address'> & { uri: string; theme: Themes };
const Artwork = memo(({ uri, variant, onPrint, shade, theme }: ArtworkProps) => {
    const [source, setSource] = useState<AccountPrint | null | undefined>(() => cachedAccountPrint(uri));
    const print = source && themedPrint(source, theme);
    const [size, setSize] = useState<Size | undefined>(() => {
        const last = measured[variant];
        return last?.windowWidth === Dimensions.get('window').width ? last : undefined;
    });
    // Join any prefetch immediately. Never position a provisional image and then resize it.
    useEffect(() => {
        if (!uri || (source !== undefined && !accountPrintIsDue(uri))) return undefined;
        let live = true;
        // A print that is on the card stays there when the new request gives nothing.
        getAccountPrint(uri, () => live).then(result => {
            if (live && (result || !source)) setSource(result ?? null);
        });
        return () => { live = false; };
    }, [uri, source]);

    const onLayout = ({ nativeEvent: { layout } }: LayoutChangeEvent) => {
        if (layout.width !== size?.width || layout.height !== size?.height) {
            const next = { width: layout.width, height: layout.height };
            if (variant === 'switcher' || variant === 'picker') {
                measured[variant] = { ...next, windowWidth: Dimensions.get('window').width };
            }
            setSize(next);
        }
    };
    const place = useMemo(() => size && source !== undefined
        ? artworkPlace(size.width, size.height, source, variant) : undefined, [size, source, variant]);
    useLayoutEffect(() => {
        onPrint?.(print && size && place ? { print, place, width: size.width, height: size.height } : undefined);
    }, [onPrint, print, size, place]);

    const backgroundColor = printBackground(print ?? undefined, theme);
    const borderRadius = place && !place.fade && !print?.bounds ? place.side * 0.22 : 0;
    return (
        <View
            pointerEvents="none"
            accessible={false}
            accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants"
            accessibilityIgnoresInvertColors
            onLayout={uri ? onLayout : undefined}
            style={[
                styles.background, variant === 'flow' && styles.flow,
                { backgroundColor, borderRadius: radius[variant] },
            ]}
        >
            {!!place && (
                <Image
                    source={{ uri: print?.logo || uri }}
                    fadeDuration={0}
                    resizeMode={place.fade ? 'cover' : 'contain'}
                    style={[styles.artwork, {
                        width: place.side, height: place.side, left: place.left, top: place.top,
                        borderRadius, tintColor: print?.logoTint && rgbString(print.logoTint),
                    }]}
                />
            )}
            {!!place?.fade && (
                <Image
                    source={fade}
                    resizeMode="stretch"
                    fadeDuration={0}
                    style={[styles.overlay, { width: place.fade / FADING, tintColor: backgroundColor }]}
                />
            )}
            {!!place && !!shade && (
                <Image
                    source={shadePicture}
                    resizeMode="stretch"
                    fadeDuration={0}
                    style={[styles.overlay, { width: shade.width, opacity: shade.strength }]}
                />
            )}
        </View>
    );
});

// Navigator refreshes active screens when the user or OS changes the theme.
// Pass it through the memo boundary without remounting or reloading the image.
const NightPrint = ({ address, variant, onPrint, shade }: Props) => {
    if (!accountIconsEnabled()) {
        return (
            <View
                pointerEvents="none"
                accessible={false}
                style={[styles.background, variant === 'flow' && styles.flow, {
                    borderRadius: radius[variant],
                    backgroundColor: StyleService.value(variant === 'reference' ? '$lightGrey' : '$tint'),
                }]}
            />
        );
    }
    const uri = avatarUri(address);
    return <Artwork key={uri} uri={uri} variant={variant} onPrint={onPrint} shade={shade}
        theme={StyleService.getCurrentTheme() as Themes} />;
};

export default NightPrint;
