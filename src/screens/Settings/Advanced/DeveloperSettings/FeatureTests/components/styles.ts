import StyleService from '@services/StyleService';
import { AppFonts } from '@theme';

/* Styles ==================================================================== */
export default StyleService.create({
    screen: { flex: 1, backgroundColor: '$background' },
    resultBox: {
        backgroundColor: '$tint',
        borderRadius: 16,
        paddingHorizontal: 15,
        paddingVertical: 13,
        marginBottom: 22,
    },
    resultTitle: {
        fontFamily: AppFonts.base.familyBold,
        fontSize: AppFonts.base.size * 0.9,
        color: '$textPrimary',
        marginBottom: 6,
    },
    resultLabel: {
        fontFamily: AppFonts.base.familyBold,
        fontSize: AppFonts.small.size,
        color: '$textSecondary',
        marginTop: 4,
        marginBottom: 2,
    },
    resultText: {
        fontFamily: AppFonts.base.familyMono,
        fontSize: AppFonts.small.size,
        color: '$textPrimary',
        writingDirection: 'ltr',
    },
    errorText: { color: '$red' },
    resultEmpty: {
        fontFamily: AppFonts.base.family,
        fontSize: AppFonts.small.size,
        color: '$textSecondary',
    },
});
