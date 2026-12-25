/* eslint-disable react-native/no-color-literals */

import StyleService from '@services/StyleService';

import { AppSizes, AppFonts } from '@theme';
/* Short screens ============================================================= */
// A short screen (a small or an old phone): less room above and below the parts of the sheet, so that the sheet
// with all its rows stays inside the screen. On the other screens nothing changes.
export const SHORT_SCREEN_HEIGHT = 760;
export const COMPACT = AppSizes.screen.height < SHORT_SCREEN_HEIGHT;
const room = (normal: number, compact: number) => (COMPACT ? compact : normal);

// the room above the first of the white buttons: on a short screen the same as between the other buttons
export const WHITE_BUTTONS_SPACER = room(10, 0);
export const BUTTONS_SPACER = room(15, 13);

/* Styles ==================================================================== */
const styles = StyleService.create({
    container: {
        flex: 1,
        justifyContent: 'center',
        alignItems: 'center',
    },
    // The transfer fee: its own line in the band, in a pill. Not on top of the other texts.
    transferFeePill: {
        marginTop: room(10, 5),
        paddingHorizontal: 12,
        paddingVertical: room(4, 2),
        borderRadius: 14,
        backgroundColor: '$background',
        borderWidth: 1,
        borderColor: '$lightGrey',
    },
    tokenTransferFee: {
        fontSize: AppFonts.small.size,
        fontFamily: AppFonts.base.family,
        color: '$grey',
        textAlign: 'center',
    },
    visibleContent: {
        width: AppSizes.screen.width * 0.9,
        backgroundColor: '$tint',
        borderRadius: 20,
    },
    contentContainerShadow: {
        shadowColor: '$black',
        shadowOffset: {
            height: 3,
            width: 0,
        },
        shadowOpacity: 0.15,
        shadowRadius: 5,
        elevation: 5,
        borderRadius: AppSizes.scale(75) / 5,
    },
    contentContainerAmount: {
        backgroundColor: '$background',
        borderRadius: 15,
        borderWidth: 0,
        borderColor: '$black',
        overflow: 'hidden',
    },
    // the amount, with room around it
    amountBox: {
        alignItems: 'center',
        justifyContent: 'center',
        paddingHorizontal: 15,
        paddingTop: room(20, 12),
        paddingBottom: room(18, 12),
    },
    amountBoxWithSend: {
        paddingBottom: room(12, 8),
    },
    // Send: between the amount and the band
    embeddedSendButton: {
        height: AppSizes.scale(38),
    },
    embeddedSendButtonContainer: {
        flexDirection: 'row',
        height: AppSizes.scale(38),
        marginHorizontal: 15,
        marginBottom: room(16, 10),
    },
    // The light band under the amount: what the token is (icon, name, issuer, transfer fee), centred.
    tokenBand: {
        alignItems: 'center',
        paddingHorizontal: 15,
        paddingTop: room(13, 9),
        paddingBottom: room(14, 9),
        backgroundColor: '$tint',
        borderTopWidth: 1,
        borderTopColor: '$lightGrey',
    },
    tokenNameRow: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        maxWidth: '100%',
    },
    issuerRow: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        marginTop: room(7, 4),
        maxWidth: '100%',
    },
    headerContainer: {
        backgroundColor: '$background',
        borderTopRightRadius: 20,
        borderTopLeftRadius: 20,
        left: 0,
        right: 0,
        flexDirection: 'row',
        alignItems: 'center',
        paddingHorizontal: AppSizes.paddingSml,
        paddingVertical: room(AppSizes.paddingSml, 12),
        borderColor: '$tint',
        borderWidth: 1,
        shadowColor: '$background',
        shadowOffset: { width: 0, height: 3 },
        shadowRadius: 3,
        shadowOpacity: 0.1,
    },
    contentContainer: {
        paddingHorizontal: AppSizes.paddingSml,
        paddingVertical: room(AppSizes.paddingSml, 14),
    },
    spaceRight: {
        marginRight: 8,
    },
    secondButtonRow: {
        marginTop: -5,
    },
    brandAvatarContainer: {
        marginRight: 10,
    },
    currencyItemLabelSmall: {
        fontSize: AppFonts.p.size,
        fontFamily: AppFonts.base.familyBold,
        flexShrink: 1,
        color: '$textPrimary',
    },
    issuerLabel: {
        flexShrink: 1,
        fontSize: AppFonts.subtext.size * 0.9,
        fontFamily: AppFonts.base.family,
        color: '$grey',
    },
    currencyAvatar: {
        width: AppSizes.screen.width * 0.035,
        height: AppSizes.screen.width * 0.035,
        resizeMode: 'contain',
        marginTop: 1,
        marginRight: 10,
    },
    buttonRow: {
        flexDirection: 'row',
        marginTop: 15,
        marginBottom: 15,
    },

    // send Button
    sendButton: {
        // marginRight: 5,
        backgroundColor: '$blue',
    },
    sendButtonIcon: { tintColor: '$white', transform: [{ rotateY: '180deg' }] },
    sendButtonText: { fontSize: AppFonts.subtext.size, color: '$white' },

    // exchange Button
    exchangeButton: {
        // marginLeft: 5,
        backgroundColor: StyleService.select({ dark: '$grey', light: '$darkBlue' }),
    },
    exchangeButtonIcon: { tintColor: '$white' },
    exchangeButtonText: { fontSize: AppFonts.subtext.size, color: '$white' },

    // withdraw Button
    withdrawButton: { marginTop: 10, marginBottom: 5, backgroundColor: '$white' },
    withdrawButtonIcon: { tintColor: '$black' },
    withdrawButtonText: { fontSize: AppFonts.subtext.size, color: '$black' },

    // deposit Button
    // on a short screen: the room that the row of the dark buttons has below it becomes the room between two buttons
    depositButton: { marginTop: room(10, -5), backgroundColor: '$white' },
    depositButtonIcon: { tintColor: '$black' },
    depositButtonText: { fontSize: AppFonts.subtext.size, color: '$black' },

    // info Button
    infoButton: {
        marginLeft: 5,
    },
    infoButtonIcon: {},
    infoButtonText: {
        fontSize: AppFonts.subtext.size,
        color: '$black',
    },

    // remove Button
    removeButton: { backgroundColor: '$lightRed' },
    removeButtonIcon: { tintColor: '$red' },
    removeButtonText: { color: '$red' },

    infoContainer: {
        backgroundColor: '$orange',
    },
    infoText: {
        color: '$dark',
    },
    removeButtonContainer: {
        flexDirection: 'row',
        justifyContent: 'center',
        paddingTop: room(15, 8),
    },
    favoriteContainer: {
        flex: 1,
        flexDirection: 'row',
        alignItems: 'center',
    },
    favoriteText: {
        fontFamily: AppFonts.pb.family,
        fontSize: AppFonts.subtext.size,
        color: '$silver',
        paddingLeft: 5,
    },
    favoriteTextActive: {
        fontFamily: AppFonts.pb.family,
        fontSize: AppFonts.subtext.size,
        color: '$orange',
        paddingLeft: 5,
    },
    favoriteIcon: {
        tintColor: '$silver',
    },
    favoriteIconActive: {
        tintColor: '$orange',
    },
    copyIcon: {
        tintColor: '$grey',
        marginLeft: 5,
        alignSelf: 'center',
    },

    tokenIconContainer: {
        marginRight: 8,
        marginTop: -4,
        borderRadius: 3,
    },
});

export default styles;
