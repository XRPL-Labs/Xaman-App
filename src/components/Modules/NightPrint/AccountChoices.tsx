import React, { useEffect, useRef, useState } from 'react';
import { FlatList, Platform, StyleSheet, Text, View, ViewToken } from 'react-native';

import { accountListLabel } from '@common/helpers/accountListLabel';
import type { accountListDetails } from '@common/helpers/accountListDetails';
import { Icon, TouchableDebounce } from '@components/General';
import StyleService from '@services/StyleService';
import { AccountModel } from '@store/models';
import { AccessLevels } from '@store/types';
import { AppFonts, AppSizes, AppStyles } from '@theme';
import Localize from '@locale';

import AccountBalance from './AccountBalance';
import NightPrint, { PrintOnCard } from './NightPrint';
import type { CardShade } from './balanceInk';
import { PICKER_ROWS } from './prefetch';
import { useAccountIcons, useSwitcherBalance } from './preference';
import { printColors } from './colors';

export const ROW_ITEM_HEIGHT = AppSizes.scale(80);
// The switcher row has a second line (access level and amount): higher, so that this line stays clear of the
// address above it, also with a large amount or a name with a high character.
export const SWITCHER_ROW_HEIGHT = AppSizes.scale(88);
const strideOf = (switcher?: boolean) => (switcher ? SWITCHER_ROW_HEIGHT : ROW_ITEM_HEIGHT) + 10;
const layoutOf = (switcher: boolean) => (_: unknown, index: number) => (
    { index, length: strideOf(switcher), offset: strideOf(switcher) * index }
);
const layout = layoutOf(false);
const switcherLayout = layoutOf(true);
const keyExtractor = (item: AccountModel) => item.address;
const viewability = { itemVisiblePercentThreshold: 50 };

/**
 * The end of a list panel on Android. The list goes on to the end of the panel, behind the navigation area, as
 * it goes on behind the home indicator on an iPhone. `list` is the space after the last row, so that row can
 * come to rest above the navigation area. `fit` is what a list that is not as high as the screen needs more, so
 * its last row ends above a high navigation area (3 buttons). No change on iOS.
 */
export function listPanelEnd(inset = AppSizes.safeAreaBottomInset, android = Platform.OS === 'android') {
    return {
        panel: android ? { paddingBottom: 0 } : undefined,
        list: android ? Math.max(0, inset) : 0,
        fit: android ? Math.max(0, inset - 28) : 0,
    };
}

// Size both sheets before their first render, leaving room for at least three rows.
export function listPanelSize(count: number, switcher?: boolean) {
    const height = Math.max(3, count) * strideOf(switcher) + AppSizes.scale(33) + 90 + listPanelEnd().fit;
    const limit = AppSizes.screen.height * 0.9;
    const row = switcher ? SWITCHER_ROW_HEIGHT : ROW_ITEM_HEIGHT;
    return {
        contentHeight: Math.min(height, limit),
        paddingBottom: height > limit ? row + AppSizes.safeAreaBottomInset : 0,
    };
}

type Props = {
    accounts: AccountModel[];
    selected?: AccountModel;
    onSelect: (account: AccountModel) => void;
    paddingBottom: number;
    discreet?: boolean;
    /** Transaction pickers still display the full address for confirmation. */
    hideArtwork?: boolean;
    details?: ReturnType<typeof accountListDetails>;
    /** The switcher: changes when a stored balance changed, so the rows in view show the new amount. */
    balanceRevision?: number;
    /** The switcher: the accounts whose rows are in view, a moment after the list comes to rest. */
    onAccountsInView?: (addresses: string[]) => void;
};

// The switcher row: where its contents end in the card, and the size of the ring of a row that is not selected.
const SWITCHER_END = { right: 14, bottom: AppSizes.scale(8) };
const SWITCHER_TOP = AppSizes.scale(10.5);
const RING = AppSizes.scale(23);

const styles = StyleService.create({
    row: {
        height: ROW_ITEM_HEIGHT, marginBottom: 10, paddingRight: 20, paddingLeft: 13,
        flexDirection: 'row', alignItems: 'center',
    },
    // The switcher: name, address and the mark on top; the access level and the balance on one line below.
    // Centre the badge and balance on the same line, leaving space above and below the badge.
    switcherRow: {
        height: SWITCHER_ROW_HEIGHT, marginBottom: 10, paddingRight: SWITCHER_END.right, paddingLeft: 13,
        paddingTop: SWITCHER_TOP, paddingBottom: SWITCHER_END.bottom, justifyContent: 'space-between',
    },
    top: { flexDirection: 'row', alignItems: 'flex-start' },
    copy: { maxWidth: '75%' },
    bottom: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
    title: { fontFamily: AppFonts.h5.family, fontSize: AppFonts.p.size, color: printColors.title },
    address: {
        fontFamily: AppFonts.base.familyMonoBold, fontSize: AppFonts.small.size, color: printColors.secondary,
        marginTop: 2, marginLeft: 2, writingDirection: 'ltr',
    },
    badge: {
        flexDirection: 'row', flexShrink: 1, paddingHorizontal: 8, paddingVertical: 4, borderRadius: 8,
        alignItems: 'center', backgroundColor: printColors.badge,
    },
    badgeIcon: { tintColor: printColors.badgeText },
    badgeText: {
        flexShrink: 1, marginLeft: 5, fontSize: AppFonts.base.size * 0.7,
        fontFamily: AppFonts.base.familyBold, color: printColors.badgeText, includeFontPadding: false,
    },
    circle: {
        width: RING, height: RING, borderRadius: 100,
        borderWidth: 1, borderColor: printColors.light, alignItems: 'center', justifyContent: 'center',
    },
    mark: { marginLeft: 10 },
    selected: { backgroundColor: printColors.selected },
    ring: { ...StyleSheet.absoluteFillObject, borderRadius: 100, borderWidth: 2, borderColor: printColors.ring },
    inner: { ...StyleSheet.absoluteFillObject, borderRadius: 100, borderWidth: 1, borderColor: printColors.light },
    check: { tintColor: printColors.check },
});

// Plain rows keep the same measurements and use the current app theme throughout.
const plain = StyleService.create({
    row: { borderRadius: 18, backgroundColor: '$tint' },
    activeRow: { borderRadius: 18, backgroundColor: '$lightBlue' },
    title: { ...styles.title, color: '$textPrimary' },
    address: { ...styles.address, color: '$textSecondary' },
    badge: { ...styles.badge, backgroundColor: '$background' },
    badgeIcon: { tintColor: '$textSecondary' },
    badgeText: { ...styles.badgeText, color: '$textSecondary' },
    circle: { ...styles.circle, borderWidth: 2, borderColor: '$textSecondary' },
    selected: { backgroundColor: '$textPrimary', borderColor: '$textPrimary' },
    check: { tintColor: '$textContrast' },
});

function accessBadge(account: AccountModel, details: NonNullable<Props['details']>, icons: boolean) {
    const palette = icons ? styles : plain;
    const { isSignable, isRegularKeyFor } = details[account.address];
    const label = isRegularKeyFor ? `${Localize.t('account.regularKeyFor')} ${isRegularKeyFor}`
        : Localize.t(isSignable ? 'account.fullAccess' : 'account.readOnly');
    const key = isRegularKeyFor || (isSignable && account.accessLevel === AccessLevels.Readonly);
    const icon = key ? 'IconKey' : isSignable ? 'IconCornerLeftUp' : 'IconLock';
    return (
        <View style={palette.badge}>
            <Icon size={11} name={icon} style={palette.badgeIcon} />
            <Text numberOfLines={1} adjustsFontSizeToFit style={palette.badgeText}>{label}</Text>
        </View>
    );
}

// Both edges remain visible when the ring straddles a dark and a light patch.
const mark = (active: boolean, icons: boolean) => {
    const circle = icons ? styles.circle : plain.circle;
    const selected = icons ? styles.selected : plain.selected;
    const check = icons ? styles.check : plain.check;
    return (
        <View style={[circle, active && selected]}>
            {active ? <Icon name="IconCheck" size={16} style={check} /> : icons && (
                <View style={styles.ring}><View style={styles.inner} /></View>
            )}
        </View>
    );
};

type SwitcherRowProps = {
    account: AccountModel;
    balance?: number;
    icons: boolean;
    active: boolean;
    discreet?: boolean;
    details: NonNullable<Props['details']>;
    onSelect: Props['onSelect'];
};

const SwitcherRow = ({ account, balance, active, discreet, details, icons, onSelect }: SwitcherRowProps) => {
    const [shown, setShown] = useState<PrintOnCard>();
    const [shade, setShade] = useState<CardShade>();
    const palette = icons ? styles : plain;
    const title = accountListLabel(account);
    const address = discreet ? '••••••••••••••••••••••••••••••••' : account.address;
    return (
        <TouchableDebounce
            accessibilityRole="radio"
            accessibilityState={{ checked: active, disabled: active }}
            disabled={active}
            onPress={() => onSelect(account)}
            activeOpacity={0.9}
            style={[styles.switcherRow, !icons && (active ? plain.activeRow : plain.row)]}
        >
            {icons && (
                <NightPrint
                    address={discreet ? undefined : account.address}
                    variant="switcher"
                    onPrint={setShown}
                    shade={discreet ? undefined : shade}
                />
            )}
            <View style={styles.top}>
                <View style={AppStyles.flex1}>
                    <Text numberOfLines={1} style={[palette.title, styles.copy]}>{title}</Text>
                    <Text numberOfLines={1} adjustsFontSizeToFit style={[palette.address, styles.copy]}>{address}</Text>
                </View>
                <View style={styles.mark}>{mark(active, icons)}</View>
            </View>
            <View style={styles.bottom}>
                {accessBadge(account, details, icons)}
                <AccountBalance
                    value={balance}
                    discreet={discreet}
                    plainColor={icons ? undefined : plain.title.color}
                    fallbackColor={StyleService.isDarkMode() ? printColors.light : printColors.amount}
                    shown={icons && !discreet ? shown : undefined}
                    inset={SWITCHER_END}
                    onShade={setShade}
                />
            </View>
        </TouchableDebounce>
    );
};

const AccountChoices = ({
    accounts, selected, onSelect, paddingBottom, discreet, hideArtwork, details, balanceRevision, onAccountsInView,
}: Props) => {
    const icons = useAccountIcons();
    // The user can turn the amounts off: a row then shows what it shows for an account with no known amount.
    const amounts = useSwitcherBalance();
    const palette = icons ? styles : plain;
    // The rows in view, told to the owner of the list half a second after the last change: a fast scroll
    // through a long list asks for nothing.
    const inView = useRef<{ report?: Props['onAccountsInView']; timer?: ReturnType<typeof setTimeout> }>({});
    inView.current.report = onAccountsInView;
    useEffect(() => () => clearTimeout(inView.current.timer), []);
    const onViewableItemsChanged = useRef(({ viewableItems }: { viewableItems: ViewToken[] }) => {
        clearTimeout(inView.current.timer);
        const addresses = viewableItems.map(token => (token.item as AccountModel)?.address).filter(Boolean);
        if (!addresses.length) return;
        inView.current.timer = setTimeout(() => inView.current.report?.(addresses), 500);
    }).current;


    // The switcher shows access levels and keeps the current account inert.
    // Send and signing allow reselecting it to dismiss the picker.
    const renderItem = ({ item }: { item: AccountModel }) => {
        const active = item.address === selected?.address;
        const disabled = active && !!details;
        const title = accountListLabel(item);
        const address = discreet ? '••••••••••••••••••••••••••••••••' : item.address;
        if (details) {
            return (
                <SwitcherRow
                    account={item}
                    balance={amounts ? item.balance : undefined}
                    active={active}
                    icons={icons}
                    discreet={discreet}
                    details={details}
                    onSelect={onSelect}
                />
            );
        }
        return (
            <TouchableDebounce
                testID={`select-account-${item.address}`}
                accessibilityRole="radio"
                accessibilityState={{ checked: active, disabled }}
                disabled={disabled}
                onPress={() => onSelect(item)}
                activeOpacity={0.9}
                style={[styles.row, !icons && (active ? plain.activeRow : plain.row)]}
            >
                {icons && <NightPrint address={discreet || hideArtwork ? undefined : item.address} variant="picker" />}
                <View style={AppStyles.flex3}>
                    <Text numberOfLines={1} style={palette.title}>{title}</Text>
                    <Text numberOfLines={1} adjustsFontSizeToFit style={palette.address}>{address}</Text>
                </View>
                <View style={AppStyles.flex1}>
                    <View style={AppStyles.rightSelf}>{mark(active, icons)}</View>
                </View>
            </TouchableDebounce>
        );
    };

    return (
        <FlatList
            testID={details ? 'switch-account-scroll' : 'select-account-list'}
            style={AppStyles.flex1}
            showsVerticalScrollIndicator={!details}
            contentContainerStyle={{ paddingBottom }}
            data={accounts}
            extraData={balanceRevision}
            keyExtractor={keyExtractor}
            renderItem={renderItem}
            getItemLayout={details ? switcherLayout : layout}
            initialNumToRender={PICKER_ROWS}
            maxToRenderPerBatch={3}
            updateCellsBatchingPeriod={32}
            windowSize={5}
            viewabilityConfig={onAccountsInView ? viewability : undefined}
            onViewableItemsChanged={onAccountsInView ? onViewableItemsChanged : undefined}
            ListEmptyComponent={(
                <View style={[AppStyles.centerContent, AppStyles.centerAligned, AppStyles.paddingTop]}>
                    <Text style={[AppStyles.p, AppStyles.strong]}>{Localize.t('account.noAccountYet')}</Text>
                </View>
            )}
        />
    );
};

export default AccountChoices;
