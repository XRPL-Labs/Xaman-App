import StyleService from '@services/StyleService';
import { AppFonts } from '@theme';

/* Styles ==================================================================== */
export default StyleService.create({
    note: {
        fontFamily: AppFonts.base.family,
        fontSize: AppFonts.small.size,
        color: '$textSecondary',
        marginHorizontal: 10,
        marginBottom: 12,
    },
    sectionTitle: {
        fontFamily: AppFonts.base.familyBold,
        fontSize: AppFonts.small.size * 1.2,
        color: '$textSecondary',
        marginHorizontal: 10,
        marginTop: 8,
        marginBottom: 12,
    },
    buttons: {
        flexDirection: 'row',
        flexWrap: 'wrap',
        marginBottom: 2,
    },
    button: {
        marginRight: 8,
        marginBottom: 8,
    },
    switchRow: {
        flexDirection: 'row',
        alignItems: 'center',
        marginHorizontal: 10,
        marginBottom: 12,
    },
    switchLabel: {
        flex: 1,
        flexShrink: 1,
        fontFamily: AppFonts.base.family,
        fontSize: AppFonts.base.size * 0.9,
        color: '$textPrimary',
        paddingRight: 12,
    },
    devices: {
        marginBottom: 10,
    },
    logBox: {
        backgroundColor: '$tint',
        borderRadius: 16,
        paddingHorizontal: 15,
        paddingVertical: 13,
        marginBottom: 22,
    },
    logText: {
        fontFamily: AppFonts.base.familyMono,
        fontSize: AppFonts.small.size,
        color: '$textPrimary',
        writingDirection: 'ltr',
    },
});
