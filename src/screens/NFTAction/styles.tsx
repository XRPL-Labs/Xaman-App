import StyleService from '@services/StyleService';

import { AppFonts, AppSizes } from '@theme';

/* Styles ==================================================================== */
const styles = StyleService.create({
    container: {
        flex: 1,
        justifyContent: 'center',
        alignItems: 'center',
        backgroundColor: '$background',
    },
    summary: {
        alignSelf: 'stretch',
        flexDirection: 'row',
        alignItems: 'center',
        marginHorizontal: AppSizes.paddingSml + 5,
        marginBottom: 5,
        paddingVertical: 8,
        paddingHorizontal: 10,
        borderRadius: 12,
        backgroundColor: '$tint',
    },
    summaryTexts: {
        flex: 1,
        marginLeft: 10,
    },
    summaryName: {
        fontFamily: AppFonts.base.familyBold,
        fontSize: AppFonts.subtext.size,
        color: '$textPrimary',
        marginBottom: 2,
    },
    summaryId: {
        fontFamily: AppFonts.base.familyMono,
        fontSize: AppFonts.small.size,
        color: '$grey',
    },
    notice: {
        marginBottom: 10,
    },
    options: {
        paddingTop: 0,
    },
    option: {
        marginBottom: 8,
        paddingVertical: 10,
    },
    optionHint: {
        fontFamily: AppFonts.base.family,
        fontSize: AppFonts.subtext.size,
        color: '$grey',
        marginTop: 2,
    },
    titleTight: {
        paddingBottom: 0,
    },
    hint: {
        fontFamily: AppFonts.base.family,
        fontSize: AppFonts.subtext.size,
        color: '$grey',
        marginTop: 10,
    },
});

export default styles;
