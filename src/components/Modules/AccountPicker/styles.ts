import { printColors } from '@components/Modules/NightPrint/colors';
import StyleService from '@services/StyleService';

import { AppStyles, AppFonts } from '@theme';
/* Styles ==================================================================== */
export default StyleService.create({
    pickerContainer: {
        borderRadius: 8,
        // backgroundColor: '$tint',
        height: 40,
        paddingHorizontal: 0,
        justifyContent: 'center',
    },
    printRow: { paddingLeft: 11, paddingRight: 2 },
    printTitle: { color: printColors.title },
    printAddress: { color: printColors.secondary, writingDirection: 'ltr' },
    // Before the place of the artwork is known. After that the room is measured, with this as the least.
    printLimit: { maxWidth: '78%' },
    darkIcon: { tintColor: printColors.amount },
    lightIcon: { tintColor: printColors.light },
    collapseButton: {
        // backgroundColor: '$black',
        borderRadius: 8,
        height: 25,
        width: 40,
        justifyContent: 'center',
        alignSelf: 'center',
        // marginTop: 5,
    },
    collapseIcon: {
        alignSelf: 'center',
        tintColor: '$contrast',
    },
    accountItemTitle: {
        fontSize: AppStyles.baseText.fontSize,
        fontWeight: 'bold',
        marginBottom: 3,
        color: '$textPrimary',
    },
    accountItemSub: {
        fontFamily: AppFonts.base.familyMono,
        fontSize: 16,
        color: '$grey',
    },
});
