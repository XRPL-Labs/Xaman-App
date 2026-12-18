import React, { useEffect, useRef, useState } from 'react';
import { FlatList, Platform, StyleSheet, Text, View, ViewToken } from 'react-native';

import { accountListLabel } from '@common/helpers/accountListLabel';
import type { accountListDetails } from '@common/helpers/accountListDetails';
import { Icon, TouchableDebounce } from '@components/General';
import { AccountModel } from '@store/models';
import { AccessLevels } from '@store/types';
import { AppFonts, AppSizes, AppStyles } from '@theme';
import Localize from '@locale';

import AccountBalance from './AccountBalance';
import NightPrint, { cardInk, CardShade, PrintOnCard } from './NightPrint';
import { printColors } from './colors';

export const ROW_ITEM_HEIGHT = AppSizes.scale(80);
const stride = ROW_ITEM_HEIGHT + 10;
const layout = (_: unknown, index: number) => ({ index, length: stride, offset: stride * index });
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

type Props = {
    accounts: AccountModel[];
    selected?: AccountModel;
    onSelect: (account: AccountModel) => void;
    paddingBottom: number;
    discreet?: boolean;
    details?: ReturnType<typeof accountListDetails>;
    /** The switcher: changes when a stored balance changed, so the rows in view show the new amount. */
    balanceRevision?: number;
    /** The switcher: the accounts whose rows are in view, a moment after the list comes to rest. */
    onAccountsInView?: (addresses: string[]) => void;
};

// The switcher row: where its contents end in the card, and the size of the ring of a row that is not selected.
const SWITCHER_END = { right: 14, bottom: AppSizes.scale(10) };
const SWITCHER_TOP = AppSizes.scale(10.5);
const RING = AppSizes.scale(23);

const styles = StyleSheet.create({
    row: {
        height: ROW_ITEM_HEIGHT, marginBottom: 10, paddingRight: 20, paddingLeft: 13,
        flexDirection: 'row', alignItems: 'center',
    },
    // The switcher: name, address and the mark on top; the access level and the balance on one line below.
    // As in the design: the access level is as far from the end of the card as from its side, and the space
    // between the address and the access level is three quarters of that.
    switcherRow: {
        height: ROW_ITEM_HEIGHT, marginBottom: 10, paddingRight: SWITCHER_END.right, paddingLeft: 13,
        paddingTop: SWITCHER_TOP, paddingBottom: SWITCHER_END.bottom, justifyContent: 'space-between',
    },
    top: { flexDirection: 'row', alignItems: 'flex-start' },
    bottom: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
    title: { fontFamily: AppFonts.h5.family, fontSize: AppFonts.p.size, color: printColors.title },
    address: {
        fontFamily: AppFonts.base.familyMonoBold, fontSize: AppFonts.small.size, color: printColors.secondary,
        marginTop: 2, marginLeft: 2, writingDirection: 'ltr',
    },
    badge: {
        flexDirection: 'row', flexShrink: 1, paddingHorizontal: 8, paddingVertical: 4, borderRadius: 8,
        alignSelf: 'flex-start', alignItems: 'center', backgroundColor: printColors.badge,
    },
    badgeIcon: { tintColor: printColors.badgeText },
    badgeText: {
        flexShrink: 1, marginLeft: 5, fontSize: AppFonts.base.size * 0.7,
        fontFamily: AppFonts.base.familyBold, color: printColors.badgeText, includeFontPadding: false,
    },
    circle: {
        width: RING, height: RING, borderRadius: 100,
        borderWidth: 3, borderColor: printColors.ring, alignItems: 'center', justifyContent: 'center',
    },
    mark: { marginLeft: 10 },
    selected: { backgroundColor: printColors.selected, borderColor: printColors.selected },
    check: { tintColor: printColors.check },
    lightRing: { borderColor: printColors.light },
});

function accessBadge(account: AccountModel, details: NonNullable<Props['details']>) {
    const { isSignable, isRegularKeyFor } = details[account.address];
    const label = isRegularKeyFor ? `${Localize.t('account.regularKeyFor')} ${isRegularKeyFor}`
        : Localize.t(isSignable ? 'account.fullAccess' : 'account.readOnly');
    const key = isRegularKeyFor || (isSignable && account.accessLevel === AccessLevels.Readonly);
    const icon = key ? 'IconKey' : isSignable ? 'IconCornerLeftUp' : 'IconLock';
    return (
        <View style={styles.badge}>
            <Icon size={11} name={icon} style={styles.badgeIcon} />
            <Text numberOfLines={1} adjustsFontSizeToFit style={styles.badgeText}>{label}</Text>
        </View>
    );
}

const mark = (active: boolean, light = false) => (
    <View style={[styles.circle, light && styles.lightRing, active && styles.selected]}>
        {active && <Icon name="IconCheck" size={16} style={styles.check} />}
    </View>
);

type SwitcherRowProps = {
    account: AccountModel;
    balance?: number;
    active: boolean;
    discreet?: boolean;
    details: NonNullable<Props['details']>;
    onSelect: Props['onSelect'];
};

/**
 * A row of the account switcher. The amount and the ring are on the artwork of the card: each is black or white
 * as a whole, by the colours that are behind it, so both stay readable on dark and on light artwork.
 */
const SwitcherRow = ({ account, balance, active, discreet, details, onSelect }: SwitcherRowProps) => {
    const [shown, setShown] = useState<PrintOnCard>();
    const [shade, setShade] = useState<CardShade>();
    const title = accountListLabel(account);
    const address = discreet ? '••••••••••••••••••••••••••••••••' : account.address;
    const lightRing = !active && !!shown && cardInk(shown, [{
        left: shown.width - SWITCHER_END.right - RING, top: SWITCHER_TOP, width: RING, height: RING,
    }]).light;
    return (
        <TouchableDebounce
            accessibilityRole="radio"
            accessibilityState={{ checked: active, disabled: active }}
            disabled={active}
            onPress={() => onSelect(account)}
            activeOpacity={0.9}
            style={styles.switcherRow}
        >
            <NightPrint
                address={discreet ? undefined : account.address}
                variant="switcher"
                onPrint={setShown}
                shade={shade}
            />
            <View style={styles.top}>
                <View style={AppStyles.flex1}>
                    <Text numberOfLines={1} style={styles.title}>{title}</Text>
                    <Text numberOfLines={1} adjustsFontSizeToFit style={styles.address}>{address}</Text>
                </View>
                <View style={styles.mark}>{mark(active, lightRing)}</View>
            </View>
            <View style={styles.bottom}>
                {accessBadge(account, details)}
                <AccountBalance
                    value={balance}
                    discreet={discreet}
                    shown={shown}
                    inset={SWITCHER_END}
                    onShade={setShade}
                />
            </View>
        </TouchableDebounce>
    );
};

const AccountChoices = ({
    accounts, selected, onSelect, paddingBottom, discreet, details, balanceRevision, onAccountsInView,
}: Props) => {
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
                    balance={item.balance}
                    active={active}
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
                style={styles.row}
            >
                <NightPrint address={discreet ? undefined : item.address} variant="switcher" />
                <View style={AppStyles.flex3}>
                    <Text numberOfLines={1} style={styles.title}>{title}</Text>
                    <Text numberOfLines={1} adjustsFontSizeToFit style={styles.address}>{address}</Text>
                </View>
                <View style={AppStyles.flex1}>
                    <View style={AppStyles.rightSelf}>{mark(active)}</View>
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
            getItemLayout={layout}
            initialNumToRender={9}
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
