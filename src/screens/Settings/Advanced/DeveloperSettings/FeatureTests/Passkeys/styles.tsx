import StyleService from '@services/StyleService';
import { AppFonts } from '@theme';

/* Styles ==================================================================== */
export default StyleService.create({
    note: {
        fontFamily: AppFonts.base.family,
        fontSize: AppFonts.base.size,
        color: '$textSecondary',
        marginHorizontal: 10,
        marginTop: 8,
    },
});
