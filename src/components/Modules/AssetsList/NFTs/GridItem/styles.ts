import { StyleSheet } from 'react-native';

import StyleService from '@services/StyleService';

import { AppFonts } from '@theme';

// the height of the soft edge between the picture and the texts
export const FADE_HEIGHT = 22;

const placeholder = StyleService.select({ light: '#d9dce7', dark: '#343747' });

/* Styles ==================================================================== */
export default StyleService.create({
    // the look of a tile of the xApps: the same corner and surface
    tile: {
        borderRadius: 15,
        backgroundColor: '$tint',
        overflow: 'hidden',
    },
    image: {
        ...StyleSheet.absoluteFillObject,
        width: '100%',
        height: '100%',
    },
    blankImage: {
        position: 'absolute',
        borderRadius: 10,
    },
    caption: {
        position: 'absolute',
        left: 0,
        right: 0,
        overflow: 'hidden',
        justifyContent: 'center',
        paddingHorizontal: 10,
    },
    captionSmall: {
        paddingHorizontal: 8,
    },
    // the picture again, behind the texts: it is blurred there, so the texts are on the colours of the NFT
    captionImage: {
        position: 'absolute',
        left: 0,
        bottom: 0,
    },
    captionTint: {
        ...StyleSheet.absoluteFillObject,
    },
    // the soft edge between the picture and the texts
    fade: {
        position: 'absolute',
        left: 0,
        right: 0,
        width: '100%',
        // 2 more, under the texts: a stretched picture can end in a row that is not solid, and the
        // picture of the NFT would show there as a thin line
        height: FADE_HEIGHT + 2,
    },
    title: {
        fontFamily: AppFonts.base.familyBold,
        fontSize: 16,
        lineHeight: 19,
    },
    titleSmall: {
        fontSize: 14,
        lineHeight: 17,
    },
    id: {
        fontFamily: AppFonts.base.familyMono,
        fontSize: 11.5,
        lineHeight: 14,
        marginTop: 2,
        opacity: 0.85,
    },
    idSmall: {
        fontSize: 10.5,
        lineHeight: 13,
    },
    target: {
        ...StyleSheet.absoluteFillObject,
        borderRadius: 15,
    },
    placeholderTitle: {
        height: 12,
        borderRadius: 4,
        width: '70%',
        backgroundColor: placeholder,
    },
    placeholderId: {
        height: 9,
        borderRadius: 3,
        width: '50%',
        marginTop: 7,
        backgroundColor: placeholder,
    },
});
