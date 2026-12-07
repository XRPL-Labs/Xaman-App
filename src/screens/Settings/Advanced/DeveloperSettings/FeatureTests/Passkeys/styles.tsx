import StyleService from '@services/StyleService';
import { AppFonts } from '@theme';

/* Styles ==================================================================== */
export default StyleService.create({
    note: {
        fontFamily: AppFonts.base.family,
        fontSize: AppFonts.small.size,
        color: '$textSecondary',
        marginHorizontal: 10,
        marginTop: 8,
        marginBottom: 14,
    },
    // the line of the page under a result box: it goes into the space under that box
    boxNote: {
        fontFamily: AppFonts.base.family,
        fontSize: AppFonts.small.size,
        color: '$textSecondary',
        marginHorizontal: 10,
        marginTop: -14,
        marginBottom: 22,
    },
});
