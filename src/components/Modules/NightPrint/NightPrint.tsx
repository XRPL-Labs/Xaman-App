import React, { memo, useEffect, useRef, useState } from 'react';
import { Image, StyleSheet, View } from 'react-native';

import { WebLinks } from '@common/constants/endpoints';
import { cachedImagePalette, getXAppPalette, XAppPalette } from '@common/helpers/xappPalette';
import { printColors } from './colors';

// scripts/night-print-masks.js bakes the 121% zoom and 40% fade once for both platforms.
import layouts from './masks.json';

const opacity = 0.78;

type Props = { address?: string; variant: keyof typeof layouts };

const styles = StyleSheet.create({
    background: { ...StyleSheet.absoluteFillObject, overflow: 'hidden', justifyContent: 'center' },
    hash: { top: 9, transform: [{ scale: (1.28 * 1.17) / 1.12 }] },
    artwork: { aspectRatio: 1, opacity, flexShrink: 0 },
    mask: { ...StyleSheet.absoluteFillObject, width: '100%', height: '100%' },
    // Use the existing clear space around the 40pt picker without moving its neighbours.
    // The same space above and below keeps the two lines of text in the centre of the print.
    flow: { top: -6, bottom: -6 },
});

const hex = (rgb: number[]) => `rgb(${rgb.map(c => Math.round(c)).join(',')})`;

export function nightPrintColors(palette?: XAppPalette) {
    const source = palette?.dominant;
    const plain = { backgroundColor: printColors.background, tintColor: '#eef1f8' };
    if (!source) return plain;
    // Keep only the hue of the artwork. A fixed light tone keeps the dark text
    // readable on every account, and only the backing is tinted: the artwork
    // always uses its original RGB.
    const max = Math.max(...source); const min = Math.min(...source);
    const chroma = max - min;
    // A picture without a clear colour (black, white, grey) has no hue to keep.
    if (chroma < 24) return plain;
    const [r, g, b] = source;
    let hue = 0;
    if (max === r) hue = ((g - b) / chroma + 6) % 6;
    else if (max === g) hue = (b - r) / chroma + 2;
    else hue = (r - g) / chroma + 4;
    const sum = (max + min) / 255;
    const saturation = chroma / 255 / (1 - Math.abs(sum - 1) || 1);
    const s = Math.min(0.8, Math.max(0.55, saturation));
    const l = 0.86;
    const c = (1 - Math.abs(2 * l - 1)) * s;
    const x = c * (1 - Math.abs((hue % 2) - 1));
    const sector = [[c, x, 0], [x, c, 0], [0, c, x], [0, x, c], [x, 0, c], [c, 0, x]][Math.floor(hue) % 6];
    const background = sector.map(channel => (channel + l - c / 2) * 255);
    return {
        backgroundColor: hex(background),
        tintColor: hex(background.map(channel => channel + (255 - channel) * 0.25)),
    };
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
