import StyleService from '@services/StyleService';

import { AppSizes, AppFonts } from '@theme';
/* Styles ==================================================================== */
export default StyleService.create({
    container: {
        flexDirection: 'row',
        // justifyContent: 'center',
        justifyContent: 'space-between',
        alignItems: 'center',
        marginBottom: 6,
        paddingHorizontal: AppSizes.paddingSml,
        backgroundColor: '$background',
    },
    // the two view buttons: one control with the chosen one marked
    viewToggle: {
        flexDirection: 'row',
        alignItems: 'center',
        borderRadius: 9,
        padding: 2,
        backgroundColor: '$tint',
    },
    viewButton: {
        minWidth: 44,
        height: 29,
        borderRadius: 7,
        alignItems: 'center',
        justifyContent: 'center',
    },
    viewButtonSelected: {
        backgroundColor: '$blue',
    },
    viewIcon: {
        tintColor: '$grey',
    },
    viewIconSelected: {
        tintColor: '$white',
    },
    tokenText: {
        fontFamily: AppFonts.base.familyBold,
        fontSize: AppFonts.h5.size,
        color: '$textPrimary',
        textAlign: 'center',
    },
    pickerIcon: {
        tintColor: '$contrast',
        marginLeft: 3,
        marginTop: 4,
    },
});
