/**
 * An NFT as a tile of the grid view (issue 829).
 *
 * The picture fills the tile. The name and the id are on a band at the bottom that takes its colour from
 * the picture, with what the tiles of the xApps use for that: the main colour of the picture from a small
 * sample (xappPalette), and black or white text, the one with the most contrast to that colour. Behind
 * the band is the picture again, blurred, so the band is part of the picture and not a bar on top of it.
 * Without a colour (no picture, a picture that did not load, a sample that failed) the band has the
 * surface and the text colour of the theme.
 *
 * A tile that waits for its details has the same outer size as a loaded one.
 */
import React, { PureComponent } from 'react';
import { Animated, Image, PixelRatio, Text, View } from 'react-native';

import StyleService from '@services/StyleService';

import { Images } from '@common/helpers/images';
import { getXAppPalette, XAppPalette } from '@common/helpers/xappPalette';
import { hasOwnNFTImage, shortNFTId } from '@common/utils/nft';

import { TouchableDebounce } from '@components/General';

import Localize from '@locale';

import { NFTData } from '../ListItem';

import styles, { FADE_HEIGHT } from './styles';

/* Types ==================================================================== */
interface Props extends NFTData {
    /** the side of the square tile */
    size: number;
    /** the tiles in a row: with three the texts are smaller */
    columns: number;
    onPress: (item: NFTData) => void;
}

interface State {
    imageFailed: boolean;
    palette?: XAppPalette & { uri: string };
}

/* Colours ==================================================================== */
// how much of the band is the colour of the NFT; the rest is the blurred picture behind it
const TINT_ALPHA = 'e0';
// the same share as a number: the soft edge above the band ends in the colour of the band
const TINT_OPACITY = 0xe0 / 0xff;

/**
 * The colours of the band: the main colour of the picture with the text colour that reads on it, or
 * those of the theme without a colour of the picture.
 */
const gridCaptionColors = (
    palette: Pick<XAppPalette, 'background' | 'foreground'> | undefined,
    theme: { surface: string; text: string },
): { tint: string; solid: string; text: string; fromImage: boolean } => {
    if (palette && /^#[0-9a-f]{6}$/i.test(palette.background)) {
        return {
            tint: `${palette.background}${TINT_ALPHA}`,
            solid: palette.background,
            text: palette.foreground,
            fromImage: true,
        };
    }
    return { tint: theme.surface, solid: theme.surface, text: theme.text, fromImage: false };
};

/* Component ==================================================================== */
class GridItem extends PureComponent<Props, State> {
    private readonly animatedPlaceholder = new Animated.Value(1);
    private placeholderLoop?: Animated.CompositeAnimation;
    private mounted = false;
    private paletteRequest = 0;

    constructor(props: Props) {
        super(props);

        this.state = { imageFailed: false, palette: undefined };
    }

    componentDidMount() {
        this.mounted = true;
        this.updatePlaceholderAnimation();
    }

    componentDidUpdate(prevProps: Props) {
        const { image, name } = this.props;

        if (prevProps.image !== image) {
            // the colour and the failure are of the picture before
            this.paletteRequest += 1;
            this.setState({ imageFailed: false, palette: undefined });
        }
        if ((prevProps.name === undefined) !== (name === undefined)) {
            this.updatePlaceholderAnimation();
        }
    }

    componentWillUnmount() {
        this.mounted = false;
        this.placeholderLoop?.stop();
        this.placeholderLoop = undefined;
    }

    updatePlaceholderAnimation = () => {
        const { name } = this.props;

        if (name !== undefined) {
            this.placeholderLoop?.stop();
            this.placeholderLoop = undefined;
            return;
        }
        if (!this.mounted || this.placeholderLoop) {
            return;
        }
        this.placeholderLoop = Animated.loop(
            Animated.sequence([
                Animated.timing(this.animatedPlaceholder, { toValue: 0.4, duration: 1000, useNativeDriver: true }),
                Animated.timing(this.animatedPlaceholder, { toValue: 1, duration: 1000, useNativeDriver: true }),
            ]),
        );
        this.placeholderLoop.start();
    };

    onPress = () => {
        const { onPress, token, name, issuer, image } = this.props;

        if (typeof onPress === 'function') {
            onPress({ token, name, issuer, image });
        }
    };

    onImageError = () => {
        this.paletteRequest += 1;
        this.setState({ imageFailed: true, palette: undefined });
    };

    /** The picture is there: take its main colour for the band. */
    onImageLoad = async () => {
        const { image } = this.props;

        if (!image) {
            return;
        }
        this.paletteRequest += 1;
        const request = this.paletteRequest;

        const palette = await getXAppPalette(image).catch(() => undefined);

        const { image: current } = this.props;
        if (this.mounted && request === this.paletteRequest && current === image && palette) {
            this.setState({ palette: { ...palette, uri: image } });
        }
    };

    getName = (): string => {
        const { name } = this.props;

        return name || `[${Localize.t('global.noNameFound')}]`;
    };

    /** The height of the band: two lines of text, higher with a larger text size of the device. */
    getCaptionHeight = (): number => {
        const { columns, size } = this.props;

        const fontScale = Math.min(Math.max(1, PixelRatio.getFontScale()), 1.3);
        const height = Math.ceil((columns >= 3 ? 44 : 50) * fontScale);
        // the picture keeps at least half of the tile
        return Math.min(height, Math.floor(size / 2));
    };

    /**
     * The blank NFT picture, for a tile without a picture of its own: whole, in the middle of the room
     * above the texts, on the surface of the tile. (As the picture of an NFT it would fill the tile, and
     * only a part of its sign would show.)
     */
    renderBlankImage = () => {
        const { size } = this.props;

        const room = size - this.getCaptionHeight();
        const side = Math.round(room * 0.72);

        return (
            <Image
                testID="nft-tile-image"
                source={StyleService.getImage('ImageBlankNFT')}
                style={[
                    styles.blankImage,
                    { width: side, height: side, top: Math.round((room - side) / 2), left: (size - side) / 2 },
                ]}
                resizeMode="contain"
                accessible={false}
            />
        );
    };

    renderPlaceholder = () => {
        const { size, columns } = this.props;
        const small = columns >= 3;

        return (
            <Animated.View
                testID="nft-tile-placeholder"
                accessible={false}
                style={[styles.tile, { width: size, height: size, opacity: this.animatedPlaceholder }]}
            >
                {this.renderBlankImage()}
                <View
                    style={[
                        styles.caption,
                        small && styles.captionSmall,
                        { top: size - this.getCaptionHeight(), height: this.getCaptionHeight() },
                    ]}
                >
                    <View style={styles.placeholderTitle} />
                    <View style={styles.placeholderId} />
                </View>
            </Animated.View>
        );
    };

    render() {
        const { token, name, image, size, columns } = this.props;
        const { imageFailed, palette } = this.state;

        if (name === undefined) {
            return this.renderPlaceholder();
        }

        const small = columns >= 3;
        const hasImage = hasOwnNFTImage(image) && !imageFailed;
        const captionHeight = this.getCaptionHeight();
        const colors = gridCaptionColors(hasImage && palette?.uri === image ? palette : undefined, {
            surface: StyleService.value('$tint'),
            text: StyleService.value('$textPrimary'),
        });
        const title = this.getName();
        const shortId = shortNFTId(token, small ? 5 : 7);

        return (
            <View testID={`nft-tile-${token}`} style={[styles.tile, { width: size, height: size }]}>
                {/* a screen reader gets one element per tile: the button over it (its label has the texts) */}
                <View
                    testID="nft-tile-picture"
                    pointerEvents="none"
                    accessibilityElementsHidden
                    importantForAccessibility="no-hide-descendants"
                >
                    {hasImage ? (
                        <Image
                            testID="nft-tile-image"
                            source={{ uri: image }}
                            style={[styles.image, { width: size, height: size }]}
                            resizeMode="cover"
                            accessible={false}
                            accessibilityIgnoresInvertColors
                            onError={this.onImageError}
                            onLoad={this.onImageLoad}
                        />
                    ) : (
                        this.renderBlankImage()
                    )}
                </View>
                {colors.fromImage && (
                    <Image
                        source={Images.ImageXAppTileScrim}
                        resizeMode="stretch"
                        style={[
                            styles.fade,
                            { top: size - captionHeight - FADE_HEIGHT, tintColor: colors.solid, opacity: TINT_OPACITY },
                        ]}
                        accessible={false}
                        accessibilityElementsHidden
                        importantForAccessibility="no"
                    />
                )}
                <View
                    testID="nft-tile-caption"
                    pointerEvents="none"
                    accessibilityElementsHidden
                    importantForAccessibility="no-hide-descendants"
                    style={[
                        styles.caption,
                        small && styles.captionSmall,
                        // from the top, as the soft edge above it: the two meet without a gap
                        { top: size - captionHeight, height: captionHeight },
                    ]}
                >
                    {hasImage && colors.fromImage && (
                        <Image
                            source={{ uri: image }}
                            resizeMode="cover"
                            blurRadius={18}
                            // the place of the picture of the tile: the texts are on its lower part
                            style={[styles.captionImage, { width: size, height: size }]}
                            accessible={false}
                        />
                    )}
                    {colors.fromImage && <View style={[styles.captionTint, { backgroundColor: colors.tint }]} />}
                    <Text
                        testID="nft-tile-title"
                        style={[styles.title, small && styles.titleSmall, { color: colors.text }]}
                        numberOfLines={1}
                        maxFontSizeMultiplier={1.3}
                    >
                        {title}
                    </Text>
                    <Text
                        testID="nft-tile-id"
                        style={[styles.id, small && styles.idSmall, { color: colors.text }]}
                        numberOfLines={1}
                        maxFontSizeMultiplier={1.3}
                    >
                        {shortId}
                    </Text>
                </View>
                <TouchableDebounce
                    testID={`nft-tile-open-${token}`}
                    style={styles.target}
                    activeOpacity={0.85}
                    accessibilityRole="button"
                    // with the id: two NFTs with the same name (or without one) are not the same for the ear
                    accessibilityLabel={`${title}, ${shortId}`}
                    accessibilityHint={Localize.t('nft.tileHint')}
                    onPress={this.onPress}
                />
            </View>
        );
    }
}

export { gridCaptionColors };
export default GridItem;
