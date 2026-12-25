import { printColors } from '@components/Modules/NightPrint/colors';
import StyleService from '@services/StyleService';
import { AppSizes, AppFonts } from '@theme';

export default StyleService.create({
    list: { flex: 1, alignSelf: 'stretch' },
    listContent: { paddingHorizontal: AppSizes.paddingSml, paddingBottom: AppSizes.safeAreaBottomInset + 16 },
    listItem: { paddingBottom: 10, zIndex: 0 },
    draggedItem: { zIndex: 10, elevation: 8 },
    rowContainer: { paddingHorizontal: 15, paddingTop: 15, borderRadius: 16, backgroundColor: '$tint' },
    accountHeading: { flex: 1, paddingRight: 8, paddingBottom: 14 },
    // Reserve room for the artwork above Edit and the full tap target around its smaller visible button.
    editContainer: {
        alignSelf: 'flex-end', justifyContent: 'center', minHeight: 44, minWidth: '24%', maxWidth: '36%',
    },
    editButton: {
        height: 'auto',
        alignSelf: 'flex-end',
        minHeight: 30,
        minWidth: 44,
        maxWidth: '100%',
        paddingHorizontal: 10,
        paddingVertical: 4,
        backgroundColor: printColors.badge,
        borderRadius: 10,
    },
    buttonEditText: { fontSize: AppFonts.small.size, paddingHorizontal: 2, flexShrink: 1, color: printColors.title },
    reorderHandle: {
        alignSelf: 'flex-end', alignItems: 'center', justifyContent: 'center',
        width: 44, height: 30, borderRadius: 10, backgroundColor: printColors.badge,
    },
    accountLabel: {
        fontFamily: AppFonts.base.familyExtraBold,
        fontSize: AppFonts.p.size,
        color: printColors.title,
    },
    statusIcon: { tintColor: printColors.secondary, flexShrink: 0 },
    accessLevelContainer: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', marginTop: 5 },
    trait: { flexDirection: 'row', alignItems: 'center', flexShrink: 0, maxWidth: '100%', paddingEnd: 8 },
    accessLevelLabel: {
        flexShrink: 1,
        marginLeft: 5,
        fontSize: AppFonts.small.size,
        fontFamily: AppFonts.base.family,
        color: printColors.secondary,
    },
    address: {
        fontFamily: AppFonts.base.familyMono,
        fontSize: AppFonts.small.size,
        color: printColors.secondary,
        marginTop: 16,
        writingDirection: 'ltr',
    },
    rowAddContainer: { paddingHorizontal: AppSizes.paddingSml, paddingTop: 6, paddingBottom: 16 },
    addButton: { height: 'auto', minHeight: 48, borderRadius: 13, paddingVertical: 12 },
    rowMigrationContainer: {
        marginHorizontal: AppSizes.paddingSml,
        padding: 16,
        marginBottom: 14,
        borderWidth: 1,
        borderColor: '$blue',
        borderRadius: 16,
        backgroundColor: '$lightBlue',
    },
});
