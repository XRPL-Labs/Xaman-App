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
        marginTop: 6,
        marginBottom: 9,
    },
    line: {
        fontFamily: AppFonts.base.familyMono,
        fontSize: AppFonts.small.size,
        color: '$textPrimary',
        marginHorizontal: 10,
        marginBottom: 6,
        writingDirection: 'ltr',
    },
    status: {
        fontFamily: AppFonts.base.familyBold,
        fontSize: AppFonts.base.size * 0.9,
        color: '$textPrimary',
        marginHorizontal: 10,
        marginBottom: 14,
    },
    verdict: {
        fontFamily: AppFonts.base.familyBold,
        fontSize: AppFonts.base.size * 0.9,
        color: '$textSecondary',
        marginHorizontal: 10,
        marginBottom: 10,
    },
    verdictPass: { color: '$green' },
    verdictFail: { color: '$red' },
    verdictOther: { color: '$orange' },
    buttonRow: {
        flexDirection: 'row',
        flexWrap: 'wrap',
        alignItems: 'center',
        marginHorizontal: 6,
        marginBottom: 6,
    },
    button: {
        marginHorizontal: 4,
        marginBottom: 8,
        paddingHorizontal: 16,
    },
});
