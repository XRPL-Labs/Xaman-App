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
    warning: {
        fontFamily: AppFonts.base.familyBold,
        fontSize: AppFonts.small.size,
        color: '$red',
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
    optionLabel: {
        fontFamily: AppFonts.base.family,
        fontSize: AppFonts.small.size,
        color: '$textPrimary',
        marginHorizontal: 10,
        marginBottom: 6,
    },
    howTo: {
        marginBottom: 12,
    },
    howToLine: {
        fontFamily: AppFonts.base.family,
        fontSize: AppFonts.small.size,
        color: '$textPrimary',
        marginHorizontal: 10,
        marginBottom: 6,
    },
    buttons: {
        flexDirection: 'row',
        flexWrap: 'wrap',
        alignItems: 'center',
        marginBottom: 6,
    },
    button: {
        marginRight: 8,
        marginBottom: 8,
    },
});
