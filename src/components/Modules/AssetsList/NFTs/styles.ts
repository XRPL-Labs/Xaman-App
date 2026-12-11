import StyleService from '@services/StyleService';

import { AppFonts, AppSizes } from '@theme';
/* Styles ==================================================================== */
export default StyleService.create({
    searchBarContainer: {
        justifyContent: 'center',
        alignItems: 'center',
        marginHorizontal: AppSizes.paddingSml,
        paddingVertical: 10,
        borderWidth: 0,
    },
    searchBarInput: {
        fontFamily: AppFonts.base.family,
        fontSize: AppFonts.subtext.size,
        color: '$grey',
        paddingLeft: 30,
        fontWeight: '400',
    },
    searchBarIcon: {
        left: 8,
    },
    // the grid (issue 829): equal gaps between the tiles and at the sides; a row that is not full keeps
    // the size of its tiles
    gridRow: {
        paddingHorizontal: AppSizes.paddingSml,
        gap: 10,
    },
    gridCell: {
        marginBottom: 10,
    },
    loadingContainer: {
        flex: 1,
        paddingVertical: AppSizes.padding,
        alignItems: 'center',
        justifyContent: 'center',
    },
});
