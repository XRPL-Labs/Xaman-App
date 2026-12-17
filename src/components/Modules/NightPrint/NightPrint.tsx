import React, { memo, useEffect, useRef, useState } from 'react';
import { Image, LayoutChangeEvent, StyleSheet, View } from 'react-native';

import { WebLinks } from '@common/constants/endpoints';
import { AccountPrint, cachedAccountPrint, getAccountPrint, printBackground } from './printPalette';

// scripts/account-print-gradient.js bakes the fade once for both platforms.
import fade from './gradient.json';

const radius = { home: 11, single: 11, switcher: 18, settings: 16, detail: 16, flow: 13 };

type Props = { address?: string; variant: keyof typeof radius };

const styles = StyleSheet.create({
    background: { ...StyleSheet.absoluteFillObject, overflow: 'hidden' },
    artwork: { position: 'absolute' },
    // Mounted for its load event, not shown: the place of the artwork is known after the colour sample.
    // About the size it will have, so the picture is not decoded again much larger.
    waiting: { position: 'absolute', right: 0, top: 0, height: '100%', aspectRatio: 1, opacity: 0 },
    fade: { position: 'absolute', top: 0, bottom: 0, right: 0 },
    // Use the existing clear space around the 40pt picker without moving its neighbours.
    // The same space above and below keeps the two lines of text in the centre of the print.
    flow: { top: -6, bottom: -6 },
});

// The part of the card width that shows artwork.
const SHOWN = 0.38;
// The avatar service draws a hashicon of 180 pixels with 50 clear pixels on each side.
const CLEAR = 50 / 180;
// A hashicon is a hexagon with a point at the top and at the bottom: at its right end it is only half as high.
// 16% of it goes past the end of the card. At that place it is two thirds as high, so a hashicon of 1.5 times
// the card height fills the end of the card from top to bottom.
const PAST_END = 0.16;
// The part of the fade picture that fades; the part before it is solid and lies on the plain print.
const FADING = 240 / 256;

/**
 * The place of the artwork in a card: against the right end, in its own proportions, in the middle of the height.
 * `fade` is the width of the artwork that shows; the fade goes over exactly that part.
 */
export function artworkPlace(width: number, height: number, hashicon: boolean) {
    if (!hashicon) {
        const side = Math.max(SHOWN * width, height);
        return { side, left: width - side, top: (height - side) / 2, fade: side };
    }
    const drawn = Math.max(1.5 * height, SHOWN * width / (1 - PAST_END));
    const side = drawn * (1 + 2 * CLEAR);
    const shown = drawn * (1 - PAST_END);
    return { side, left: width - shown - drawn * CLEAR, top: (height - side) / 2, fade: shown };
}

const Artwork = ({ uri, variant }: { uri: string; variant: Props['variant'] }) => {
    const [print, setPrint] = useState<AccountPrint | null | undefined>(() => cachedAccountPrint(uri));
    const [size, setSize] = useState<{ width: number; height: number }>();
    const mounted = useRef(true);
    useEffect(() => {
        mounted.current = true;
        return () => { mounted.current = false; };
    }, []);

    // Sample only successfully loaded images, through the existing native image
    // cache. A memoized, keyed child isolates late callbacks from account changes.
    const onLoad = async () => {
        const result = await getAccountPrint(uri, () => mounted.current);
        // No sample: show the artwork as a picture on the plain print.
        if (mounted.current) setPrint(result ?? null);
    };
    const onLayout = ({ nativeEvent: { layout } }: LayoutChangeEvent) => {
        if (layout.width !== size?.width || layout.height !== size?.height) {
            setSize({ width: layout.width, height: layout.height });
        }
    };

    const backgroundColor = printBackground(print || undefined);
    const place = size && print !== undefined && artworkPlace(size.width, size.height, !!print?.hashicon);
    return (
        <View
            pointerEvents="none"
            accessible={false}
            accessibilityIgnoresInvertColors
            onLayout={uri ? onLayout : undefined}
            style={[
                styles.background, variant === 'flow' && styles.flow,
                { backgroundColor, borderRadius: radius[variant] },
            ]}
        >
            {!!uri && (
                <Image
                    source={{ uri }}
                    fadeDuration={0}
                    onLoad={print === undefined ? onLoad : undefined}
                    style={place
                        ? [styles.artwork, { width: place.side, height: place.side, left: place.left, top: place.top }]
                        : styles.waiting}
                />
            )}
            {!!place && !!print?.veil && (
                <View style={[styles.fade, { width: place.fade, backgroundColor, opacity: print.veil }]} />
            )}
            {!!place && (
                <Image
                    source={fade}
                    resizeMode="stretch"
                    fadeDuration={0}
                    style={[styles.fade, { width: place.fade / FADING, tintColor: backgroundColor }]}
                />
            )}
        </View>
    );
};

const NightPrint = memo(({ address, variant }: Props) => {
    const uri = address ? `${WebLinks.AvatarURL}/${address}_180_50.png` : '';
    return <Artwork key={uri} uri={uri} variant={variant} />;
});

export default NightPrint;
