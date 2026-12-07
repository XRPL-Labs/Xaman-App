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
    warning: {
        fontFamily: AppFonts.base.family,
        fontSize: AppFonts.small.size,
        color: '$orange',
        marginHorizontal: 10,
        marginTop: -12,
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
    mono: { fontFamily: AppFonts.base.familyMono },
});
