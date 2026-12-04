import { StyleSheet } from 'react-native';

import StyleService from '@services/StyleService';
import { AppFonts, AppSizes } from '@theme';

/* Styles ==================================================================== */
const styles = StyleService.create({
    container: {
        flex: 1,
        backgroundColor: '$background',
    },
    // the title is long: the size of body text, so that it is whole on a small phone
    headerTitle: {
        fontFamily: AppFonts.base.familyBold,
        fontSize: AppFonts.base.size * 1.05,
    },
    listContent: {
        paddingHorizontal: AppSizes.paddingSml,
        paddingBottom: AppSizes.safeAreaBottomInset + 24,
    },
    intro: {
        fontFamily: AppFonts.base.family,
        fontSize: AppFonts.small.size * 1.1,
        color: '$textSecondary',
        marginHorizontal: 10,
        marginTop: 6,
        marginBottom: 12,
    },
    row: {
        flexDirection: 'row',
        alignItems: 'center',
        minHeight: 58,
        paddingHorizontal: 10,
        paddingVertical: 11,
        borderTopWidth: StyleSheet.hairlineWidth,
        borderTopColor: '$transparentContrast',
    },
    rowTexts: {
        flex: 1,
        paddingRight: 10,
    },
    name: {
        fontFamily: AppFonts.base.familyBold,
        fontSize: AppFonts.base.size * 0.9,
        color: '$textPrimary',
    },
    details: {
        fontFamily: AppFonts.base.family,
        fontSize: AppFonts.small.size,
        color: '$textSecondary',
        marginTop: 3,
    },
    chevron: {
        tintColor: '$textSecondary',
        flexShrink: 0,
    },
    block: {
        backgroundColor: '$tint',
        paddingHorizontal: 12,
        paddingTop: 10,
    },
    // the next part of a long paragraph: the lines go on
    blockMore: {
        paddingTop: 0,
    },
    // over the place where this row meets the row above (see renderParagraph)
    seam: {
        position: 'absolute',
        left: 0,
        right: 0,
        top: -1,
        height: 2,
        backgroundColor: '$tint',
    },
    blockFirst: {
        borderTopLeftRadius: 12,
        borderTopRightRadius: 12,
    },
    blockLast: {
        borderBottomLeftRadius: 12,
        borderBottomRightRadius: 12,
        paddingBottom: 12,
        marginBottom: 12,
    },
    copyright: {
        fontFamily: AppFonts.base.familyBold,
        fontSize: AppFonts.small.size,
        color: '$textPrimary',
    },
    textStart: {
        height: StyleSheet.hairlineWidth,
        backgroundColor: '$transparentContrast',
        marginBottom: 10,
    },
    paragraph: {
        fontFamily: AppFonts.base.family,
        fontSize: AppFonts.small.size,
        lineHeight: AppFonts.small.size * 1.4,
        color: '$textPrimary',
    },
});

export default styles;
