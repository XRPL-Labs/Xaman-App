import { printColors } from '@components/Modules/NightPrint/colors';
import StyleService from '@services/StyleService';
import { AppFonts } from '@theme';

export default StyleService.create({
    container: { flex: 1, backgroundColor: '$background' },
    identity: { padding: 17, marginBottom: 22, backgroundColor: printColors.background, borderRadius: 16 },
    accountName: {
        fontFamily: AppFonts.base.familyExtraBold,
        fontSize: AppFonts.h5.size,
        color: printColors.title,
    },
    addressLabel: {
        fontFamily: AppFonts.base.family,
        fontSize: AppFonts.small.size,
        color: printColors.secondary,
        marginTop: 12,
    },
    address: {
        fontFamily: AppFonts.base.familyMono,
        fontSize: AppFonts.small.size,
        color: printColors.secondary,
        marginTop: 4,
        writingDirection: 'ltr',
    },
    cardRow: { padding: 15 },
    cardIdLabel: {
        fontFamily: AppFonts.base.family,
        fontSize: AppFonts.small.size,
        color: '$textSecondary',
        marginBottom: 10,
    },
    cardControls: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center' },
    // No wrap in the column: with it Android gives the card ID less height than its line (cut off).
    cardControlsStacked: { flexDirection: 'column', flexWrap: 'nowrap', alignItems: 'flex-start' },
    cardDetailValue: {
        flexGrow: 1,
        flexShrink: 1,
        fontFamily: AppFonts.base.familyMono,
        fontSize: AppFonts.small.size,
        color: '$textPrimary',
        writingDirection: 'ltr',
        paddingVertical: 8,
        marginRight: 10,
    },
    identifyButton: { height: 'auto', minHeight: 44, paddingVertical: 9, marginVertical: 2 },
    identifyButtonStacked: { alignSelf: 'flex-start' },
    cardDetailValueStacked: { alignSelf: 'stretch', flexGrow: 0, flexShrink: 0, marginRight: 0, marginBottom: 6 },
    // The flow print extends 6 points above and below this 40 point row.
    reference: { minHeight: 40, justifyContent: 'center', marginVertical: 6, paddingLeft: 11, paddingRight: 2 },
    referenceName: {
        fontFamily: AppFonts.base.familyBold, fontSize: AppFonts.base.size, color: printColors.title, marginBottom: 3,
    },
    referenceAddress: {
        fontFamily: AppFonts.base.familyMono, fontSize: AppFonts.base.size, color: printColors.secondary,
        writingDirection: 'ltr',
    },
    backupNotSet: { fontFamily: AppFonts.base.family, fontSize: AppFonts.small.size,
        color: StyleService.select({ light: '#8A591B', dark: '$orange' }) },
    backupControls: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center',
        justifyContent: 'space-between', columnGap: 10, rowGap: 6, marginBottom: 10 },
    backupHeadingLabel: { flexGrow: 1, flexShrink: 1, minWidth: 0, marginBottom: 0 },
    backupButton: { height: 'auto', minHeight: 28, paddingVertical: 3, paddingHorizontal: 12,
        borderRadius: 8, maxWidth: '100%' },
    backupButtonText: { fontSize: 12, lineHeight: 16, paddingHorizontal: 0 },
    backupValue: { alignSelf: 'stretch' },
    // a second card that this card is the back-up card of
    backupOfNext: { marginTop: 10 },
    backupNote: { fontFamily: AppFonts.base.family, fontSize: AppFonts.small.size,
        color: '$textSecondary', marginTop: 6 },
    inlineLoader: { marginRight: 10 },
    removeButton: {
        height: 'auto',
        backgroundColor: '$tint',
        minHeight: 50,
        paddingVertical: 14,
        borderRadius: 13,
        marginTop: 8,
        marginBottom: 12,
    },
    removeText: { color: '$red', fontSize: AppFonts.base.size },
    removeIcon: { tintColor: '$red' },
});
