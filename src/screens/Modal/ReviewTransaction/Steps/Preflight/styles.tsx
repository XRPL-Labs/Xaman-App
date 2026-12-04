import StyleService from '@services/StyleService';

import { AppFonts, AppSizes } from '@theme';

/* Styles ==================================================================== */
const styles = StyleService.create({
    container: {
        flex: 1,
        backgroundColor: '$tint',
    },
    contentContainer: {
        flex: 1,
        padding: AppSizes.paddingSml,
        paddingBottom: AppSizes.padding * 5,
        alignItems: 'center',
        justifyContent: 'center',
    },
    actionContainer: {
        backgroundColor: StyleService.select({ light: '$darkGrey', dark: '$black' }),
        borderColor: '$background',
        borderWidth: StyleService.hairlineWidth,
    },
    actionDescription: {
        fontFamily: AppFonts.base.familyBold,
        fontSize: AppFonts.base.size,
        color: '$white',
    },
    // The message with an account list: the bottom room of contentContainer (padding * 5) is split in a fixed
    // part and a spacer under the box. When all fits, the content is at the same position as before. When it
    // does not fit, the spacer gives its room first (its flexShrink is much larger than that of the box), and
    // only then the box and its account list get smaller.
    accountsContentContainer: {
        paddingBottom: AppSizes.paddingSml,
    },
    accountsBottomRoom: {
        height: AppSizes.padding * 5 - AppSizes.paddingSml,
        flexShrink: 100000,
    },
    // same look as the InfoMessage box, but it can get smaller: only the account list in it scrolls
    messageContainer: {
        alignSelf: 'stretch',
        alignItems: 'stretch',
        flexShrink: 1,
        borderRadius: 15,
        paddingHorizontal: 20,
        paddingVertical: 10,
    },
    messageText: {
        fontFamily: AppFonts.base.familyBold,
        fontSize: AppFonts.base.size,
        color: '$white',
        textAlign: 'center',
        paddingVertical: 5,
    },
    accountsListContainer: {
        flexShrink: 1,
        marginVertical: 5,
    },
    accountsList: {
        flexGrow: 0,
        flexShrink: 1,
    },
    // the fade at an edge of the list when there are more accounts in that direction: one line for each pixel row
    // (SignerAccountList gives the height of the fade and of a line)
    accountsFade: {
        position: 'absolute',
        left: 0,
        right: 0,
        overflow: 'hidden',
    },
    accountsFadeTop: {
        top: 0,
    },
    accountsFadeBottom: {
        bottom: 0,
    },
    accountsFadeLine: {
        backgroundColor: StyleService.select({ light: '$darkGrey', dark: '$black' }),
    },
    accountsCount: {
        fontFamily: AppFonts.subtext.family,
        fontSize: AppFonts.subtext.size,
        color: '$silver',
        textAlign: 'center',
        paddingTop: 2,
    },
    accountsListContent: {
        gap: 6,
    },
    accountBlock: {
        backgroundColor: '$tint',
        paddingHorizontal: 10,
    },
    addAccountButton: {
        marginVertical: 8,
    },
    infoIcon: {
        tintColor: '$red',
    },
    errorContainer: {
        flex: 1,
        paddingHorizontal: AppSizes.paddingSml,
    },
    arrowUpImage: {
        resizeMode: 'contain',
        alignSelf: 'flex-start',
        tintColor: '$silver',
        marginTop: AppSizes.paddingSml,
        marginLeft: AppSizes.moderateScale(30),
        width: AppSizes.moderateScale(25),
        height: AppSizes.moderateScale(55),
        transform: [{ rotateY: '180deg' }],
    },
    networkSwitchSubtext: {
        fontFamily: AppFonts.subtext.family,
        fontSize: AppFonts.subtext.size,
        color: '$textSecondary',
        textAlign: 'center',
    },
});

export default styles;
