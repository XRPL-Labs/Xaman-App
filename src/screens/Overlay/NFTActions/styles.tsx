import StyleService from '@services/StyleService';

import { AppSizes, AppFonts } from '@theme';

/* Sizes ==================================================================== */
const CARD_WIDTH = AppSizes.screen.width * 0.9;
const CARD_MAX_HEIGHT = AppSizes.screen.height * 0.9;
// above and below the content of the card
const CONTENT_PADDING_TOP = AppSizes.paddingMid;
const CONTENT_PADDING_BOTTOM = AppSizes.paddingSml;
const CONTENT_PADDING = CONTENT_PADDING_TOP + CONTENT_PADDING_BOTTOM;
// the picture is a square: as wide as the card allows, and not more than a part of the window. The dialog
// makes it smaller when the content under it needs the room (see imageSize.ts)
const IMAGE_SIZE = Math.floor(Math.min(CARD_WIDTH - AppSizes.paddingSml * 2, AppSizes.screen.height * 0.3));

// the blank picture of the app is 64 points
const BLANK_IMAGE_SIZE = 64;

/* Styles ==================================================================== */
const styles = StyleService.create({
    root: {
        position: 'absolute',
        left: 0,
        top: 0,
        right: 0,
        bottom: 0,
    },
    container: {
        flex: 1,
        justifyContent: 'center',
        alignItems: 'center',
    },
    visibleContent: {
        width: CARD_WIDTH,
        maxHeight: CARD_MAX_HEIGHT,
        backgroundColor: '$tint',
        borderRadius: 20,
    },
    headerContainer: {
        backgroundColor: '$background',
        borderTopRightRadius: 20,
        borderTopLeftRadius: 20,
        flexDirection: 'row',
        alignItems: 'center',
        padding: AppSizes.paddingSml,
        borderColor: '$tint',
        borderWidth: 1,
    },
    headerTitle: {
        flex: 1,
        fontFamily: AppFonts.base.familyExtraBold,
        fontSize: AppFonts.h5.size,
        color: '$textPrimary',
    },
    contentContainer: {
        paddingHorizontal: AppSizes.paddingSml,
        paddingBottom: CONTENT_PADDING_BOTTOM,
        paddingTop: CONTENT_PADDING_TOP,
    },
    imageContainer: {
        alignSelf: 'center',
        width: IMAGE_SIZE,
        height: IMAGE_SIZE,
        borderRadius: 15,
        overflow: 'hidden',
        backgroundColor: '$lightGrey',
    },
    image: {
        width: IMAGE_SIZE,
        height: IMAGE_SIZE,
    },
    // an NFT without a picture: the blank picture of the app, at its own size, in a lower box
    imageContainerBlank: {
        height: BLANK_IMAGE_SIZE + AppSizes.paddingSml * 2,
        alignItems: 'center',
        justifyContent: 'center',
    },
    imageBlank: {
        width: BLANK_IMAGE_SIZE,
        height: BLANK_IMAGE_SIZE,
    },
    name: {
        fontFamily: AppFonts.base.familyExtraBold,
        fontSize: AppFonts.h5.size,
        color: '$textPrimary',
        textAlign: 'center',
        marginTop: 12,
    },
    idContainer: {
        flexDirection: 'row',
        alignItems: 'center',
        marginTop: 8,
        paddingVertical: 8,
        paddingHorizontal: 10,
        borderRadius: 10,
        backgroundColor: '$background',
    },
    id: {
        flex: 1,
        fontFamily: AppFonts.base.familyMono,
        fontSize: AppFonts.subtext.size,
        color: '$textPrimary',
    },
    copyIcon: {
        tintColor: '$grey',
        marginLeft: 8,
    },
    // the open offer and its button are one block, as the id above it
    offerContainer: {
        marginTop: 8,
        paddingVertical: 10,
        paddingHorizontal: 10,
        borderRadius: 10,
        backgroundColor: '$background',
    },
    offerText: {
        fontFamily: AppFonts.base.family,
        fontSize: AppFonts.subtext.size,
        color: '$textPrimary',
    },
    offerCancel: {
        alignSelf: 'flex-start',
        marginTop: 8,
    },
    blockMessage: {
        marginTop: 12,
    },
    buttonRow: {
        marginTop: 12,
    },
    buttonRowContent: {
        flexDirection: 'row',
    },
    // the raised button only fades its label: fade the whole button when the action is not possible
    buttonRowBlocked: {
        opacity: 0.45,
    },
    viewerButton: { backgroundColor: '$white' },
    viewerButtonIcon: { tintColor: '$black' },
    viewerButtonText: { fontSize: AppFonts.subtext.size, color: '$black' },
    sendButton: { backgroundColor: '$blue' },
    sendButtonIcon: { tintColor: '$white', transform: [{ rotateY: '180deg' }] },
    sendButtonText: { fontSize: AppFonts.subtext.size, color: '$white' },
    sellButton: { backgroundColor: StyleService.select({ dark: '$grey', light: '$darkBlue' }) },
    sellButtonIcon: { tintColor: '$white' },
    sellButtonText: { fontSize: AppFonts.subtext.size, color: '$white' },
});

export { CARD_MAX_HEIGHT, CONTENT_PADDING, IMAGE_SIZE };
export default styles;
