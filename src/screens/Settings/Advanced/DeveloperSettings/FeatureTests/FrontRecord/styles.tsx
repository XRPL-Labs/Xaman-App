import StyleService from '@services/StyleService';
import { AppFonts } from '@theme';

/* Styles ==================================================================== */
export default StyleService.create({
    howTo: {
        backgroundColor: '$tint',
        borderRadius: 16,
        paddingHorizontal: 15,
        paddingVertical: 13,
        marginTop: 8,
        marginBottom: 16,
    },
    howToTitle: {
        fontFamily: AppFonts.base.familyBold,
        fontSize: AppFonts.base.size * 0.9,
        color: '$textPrimary',
        marginBottom: 6,
    },
    howToLine: {
        fontFamily: AppFonts.base.family,
        fontSize: AppFonts.small.size,
        color: '$textPrimary',
        marginBottom: 4,
    },
    note: {
        fontFamily: AppFonts.base.family,
        fontSize: AppFonts.small.size,
        color: '$textSecondary',
        marginHorizontal: 10,
        marginBottom: 22,
    },
    button: { marginBottom: 8 },
    status: {
        fontFamily: AppFonts.base.family,
        fontSize: AppFonts.small.size,
        color: '$textSecondary',
        marginHorizontal: 10,
        marginBottom: 8,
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
    logEmpty: {
        fontFamily: AppFonts.base.family,
        fontSize: AppFonts.small.size,
        color: '$textSecondary',
    },
    sectionTitle: {
        fontFamily: AppFonts.base.familyBold,
        fontSize: AppFonts.small.size * 1.2,
        color: '$textSecondary',
        marginHorizontal: 10,
        marginBottom: 9,
    },
    mono: { fontFamily: AppFonts.base.familyMono },
});
