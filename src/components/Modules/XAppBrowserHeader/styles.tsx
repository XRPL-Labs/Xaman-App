import { Platform } from 'react-native';

import StyleService from '@services/StyleService';

import { AppFonts, AppSizes } from '@theme';

/* Styles ==================================================================== */
const styles = StyleService.create({
    headerSafeArea: {
        backgroundColor: '$background',
        zIndex: 2,
        borderBottomColor: '$tint',
        borderBottomWidth: 1,
        // iOS SafeAreaView already insets. Android SafeAreaView is a no-op.
        paddingTop: Platform.OS === 'android' ? AppSizes.statusBarHeight : 0,
    },
    // the open panel has the line under it
    headerSafeAreaOpen: {
        borderBottomWidth: 0,
    },
    headerContainer: {
        flexDirection: 'row',
        backgroundColor: '$background',
        height:
            AppSizes.heightPercentageToDP(6) +
            Platform.select({ ios: 0, default: AppSizes.paddingExtraSml }),
        paddingTop: Platform.select({ ios: 0, default: AppSizes.paddingExtraSml }),
        paddingBottom: 5,
    },
    headerLeftContainer: {
        flex: 1,
        flexDirection: 'row',
        paddingLeft: AppSizes.paddingExtraSml,
        paddingRight: AppSizes.paddingSml,
        justifyContent: 'flex-start',
        alignItems: 'center',
    },
    headerRightContainer: {
        flex: 1,
        flexDirection: 'row',
        paddingRight: AppSizes.paddingExtraSml,
        justifyContent: 'flex-end',
    },
    headerExpandedContainer: {
        paddingLeft: AppSizes.paddingExtraSml,
        paddingRight: AppSizes.paddingExtraSml,
        backgroundColor: '$background',
        borderBottomColor: '$tint',
        borderBottomWidth: 1,
        zIndex: 1,
        overflow: 'hidden',
    },
    expandableButton: {
        flexDirection: 'row',
        justifyContent: 'center',
        alignItems: 'center',
    },
    titleText: {
        color: '$textPrimary',
        fontFamily: AppFonts.base.familyBold,
        fontSize: AppFonts.base.size,
        marginLeft: AppSizes.paddingExtraSml,
    },
    headerButtonClose: {
        marginLeft: AppSizes.paddingExtraSml,
    },
    headerButton: {
        borderRadius: 10,
    },
    headerButtonText: {
        color: '$textPrimary',
        textAlign: 'center',
        fontFamily: AppFonts.base.family,
        fontSize: AppFonts.h5.size,
        paddingLeft: AppSizes.paddingExtraSml,
    },
    iconChevronDown: {
        tintColor: '$contrast',
    },
    networkSwitchBtn: {
        backgroundColor: '$tint',
        paddingRight: 4,
    },
    accountSwitchContainer: {
        marginBottom: AppSizes.paddingExtraSml,
        paddingTop: 7,
        paddingBottom: 4,
        paddingLeft: 10,
        paddingRight: 6,
        borderRadius: 11,
        backgroundColor: '$tint',
    },
});

export default styles;
