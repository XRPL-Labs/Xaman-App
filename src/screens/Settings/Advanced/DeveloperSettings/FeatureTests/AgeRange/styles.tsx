import StyleService from '@services/StyleService';
import { AppFonts } from '@theme';

/* Styles ==================================================================== */
export default StyleService.create({
    note: {
        fontFamily: AppFonts.base.family,
        fontSize: AppFonts.base.size * 0.9,
        color: '$textSecondary',
        marginHorizontal: 10,
        marginTop: 8,
        marginBottom: 22,
    },
    verdict: {
        fontFamily: AppFonts.base.familyBold,
        fontSize: AppFonts.base.size * 0.9,
        color: '$textPrimary',
        marginHorizontal: 10,
        marginBottom: 12,
    },
    // the same look as the title of a settings section
    title: {
        fontFamily: AppFonts.base.familyBold,
        fontSize: AppFonts.small.size * 1.2,
        color: '$textSecondary',
        marginHorizontal: 10,
        marginBottom: 9,
    },
    line: {
        fontFamily: AppFonts.base.family,
        fontSize: AppFonts.small.size,
        color: '$textSecondary',
        marginHorizontal: 10,
        marginBottom: 12,
    },
    // the line under a result box: the box has its own space below it, the line goes into that space
    facts: {
        fontFamily: AppFonts.base.family,
        fontSize: AppFonts.small.size,
        color: '$textSecondary',
        marginHorizontal: 10,
        marginTop: -14,
        marginBottom: 22,
    },
});
