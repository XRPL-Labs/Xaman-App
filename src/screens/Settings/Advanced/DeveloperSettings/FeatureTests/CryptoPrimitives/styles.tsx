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
        marginBottom: 22,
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
        marginBottom: 6,
    },
    button: { marginBottom: 8 },
    status: {
        fontFamily: AppFonts.base.familyBold,
        fontSize: AppFonts.base.size * 0.9,
        color: '$textSecondary',
        marginHorizontal: 10,
        marginBottom: 14,
    },
    statusPass: { color: '$green' },
    statusFail: { color: '$red' },
    mono: { fontFamily: AppFonts.base.familyMono },
});
