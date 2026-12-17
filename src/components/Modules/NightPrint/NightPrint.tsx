import React, { memo, useEffect, useRef, useState } from 'react';
import { Image, StyleSheet, View } from 'react-native';

import { WebLinks } from '@common/constants/endpoints';
import { cachedImagePalette, getXAppPalette, XAppPalette } from '@common/helpers/xappPalette';
import { printColors } from './colors';

// scripts/night-print-masks.js bakes the 121% zoom and 40% fade once for both platforms.
import layouts from './masks.json';

const strength = 1.55;
const opacity = 0.62;

type Props = { address?: string; variant: keyof typeof layouts };

const styles = StyleSheet.create({
    background: { ...StyleSheet.absoluteFillObject, overflow: 'hidden', justifyContent: 'center' },
    hash: { top: 9, transform: [{ scale: (1.28 * 1.17) / 1.12 }] },
    artwork: { aspectRatio: 1, opacity, flexShrink: 0 },
    mask: { ...StyleSheet.absoluteFillObject, width: '100%', height: '100%' },
    // Use the existing clear space around the 40pt picker without moving its neighbours.
    flow: { top: -3, bottom: -9 },
});

export function nightPrintColors(palette?: XAppPalette) {
    const source = palette?.dominant;
    if (!source) return { backgroundColor: '#222f54', tintColor: printColors.background };
    // Deepen pastel backgrounds before limiting their brightness. Only the
    // backing is tinted. Artwork always uses its original RGB.
    const min = Math.min(...source);
    const chroma = Math.max(...source) - min;
    const saturated = source.map(c => c - min * Math.min(.8, chroma / 120));
    const [r, g, b] = saturated;
    const scale = Math.min(0.65, 155 / Math.max(1, r, g, b), 74 / Math.max(1, .213 * r + .715 * g + .072 * b));
    const shade = saturated.map(c => c * scale);
    const mix = (base: number[], amount: number) => {
        const channels = base.map((c, i) => Math.round(c + (shade[i] - c) * Math.min(1, strength * amount)));
        return `rgb(${channels.join(',')})`;
    };
    return { backgroundColor: mix([18, 26, 54], .83), tintColor: mix([19, 28, 53], .35) };
}

const Artwork = ({ uri, variant }: { uri: string; variant: Props['variant'] }) => {
    const [palette, setPalette] = useState(() => cachedImagePalette(uri));
    const mounted = useRef(true);
    useEffect(() => {
        mounted.current = true;
        return () => { mounted.current = false; };
    }, []);

    // Sample only successfully loaded images, through the existing native image
    // cache. A memoized, keyed child isolates late callbacks from account changes.
    const onLoad = async () => {
        const result = await getXAppPalette(uri, () => mounted.current);
        if (mounted.current && result) setPalette(result);
    };

    const { center, width, size, radius, mask, hash } = layouts[variant];
    const { backgroundColor, tintColor } = nightPrintColors(palette);
    const cube = palette?.transparentEdges;
    // Scale transparent hashicons via transform, keeping the decoded image size stable.
    const diameter = size * 1.12;
    return (
        <View
            pointerEvents="none"
            accessible={false}
            accessibilityIgnoresInvertColors
            style={[styles.background, variant === 'flow' && styles.flow, { backgroundColor, borderRadius: radius }]}
        >
            {!!uri && (
                <>
                    <Image
                        source={{ uri }}
                        fadeDuration={0}
                        onLoad={palette ? undefined : onLoad}
                        style={[styles.artwork, cube && styles.hash, {
                            width: `${100 * diameter / width}%`,
                            left: `${100 * (center - diameter / 2) / width}%`,
                        }]}
                    />
                    <Image
                        source={cube ? hash : mask}
                        resizeMode="stretch"
                        fadeDuration={0}
                        style={[styles.mask, { tintColor }]}
                    />
                </>
            )}
        </View>
    );
};

const NightPrint = memo(({ address, variant }: Props) => {
    const uri = address ? `${WebLinks.AvatarURL}/${address}_180_50.png` : '';
    return <Artwork key={uri} uri={uri} variant={variant} />;
});

export default NightPrint;
