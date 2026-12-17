import React, { useEffect, useRef } from 'react';
import { FlatList, Platform, StyleSheet, Text, View, ViewToken } from 'react-native';

import { accountListLabel } from '@common/helpers/accountListLabel';
import type { accountListDetails } from '@common/helpers/accountListDetails';
import { Icon, TouchableDebounce } from '@components/General';
import { AccountModel } from '@store/models';
import { AccessLevels } from '@store/types';
import { AppFonts, AppSizes, AppStyles } from '@theme';
import Localize from '@locale';

import AccountBalance from './AccountBalance';
import NightPrint from './NightPrint';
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

const styles = StyleSheet.create({
    row: {
        height: ROW_ITEM_HEIGHT, marginBottom: 10, paddingRight: 20, paddingLeft: 13,
        flexDirection: 'row', alignItems: 'center',
    },
    // The switcher: name, address and the mark on top; the access level and the balance on one line below.
    switcherRow: {
        height: ROW_ITEM_HEIGHT, marginBottom: 10, paddingRight: 14, paddingLeft: 13, justifyContent: 'center',
    },
    top: { flexDirection: 'row', alignItems: 'flex-start' },
    bottom: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 5 },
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
        width: AppSizes.scale(23), height: AppSizes.scale(23), borderRadius: 100,
        borderWidth: 3, borderColor: printColors.ring, alignItems: 'center', justifyContent: 'center',
    },
    mark: { marginLeft: 10 },
    selected: { backgroundColor: printColors.selected, borderColor: printColors.selected },
    check: { tintColor: printColors.check },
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

    const mark = (active: boolean) => (
        <View style={[styles.circle, active && styles.selected]}>
            {active && <Icon name="IconCheck" size={16} style={styles.check} />}
        </View>
    );

    // The switcher shows access levels and keeps the current account inert.
    // Send and signing allow reselecting it to dismiss the picker.
    const renderItem = ({ item }: { item: AccountModel }) => {
        const active = item.address === selected?.address;
        const disabled = active && !!details;
        const title = accountListLabel(item);
        const address = discreet ? '••••••••••••••••••••••••••••••••' : item.address;
        if (details) {
            return (
                <TouchableDebounce
                    accessibilityRole="radio"
                    accessibilityState={{ checked: active, disabled }}
                    disabled={disabled}
                    onPress={() => onSelect(item)}
                    activeOpacity={0.9}
                    style={styles.switcherRow}
                >
                    <NightPrint address={discreet ? undefined : item.address} variant="switcher" />
                    <View style={styles.top}>
                        <View style={AppStyles.flex1}>
                            <Text numberOfLines={1} style={styles.title}>{title}</Text>
                            <Text numberOfLines={1} adjustsFontSizeToFit style={styles.address}>{address}</Text>
                        </View>
                        <View style={styles.mark}>{mark(active)}</View>
                    </View>
                    <View style={styles.bottom}>
                        {accessBadge(item, details)}
                        <AccountBalance value={item.balance} discreet={discreet} />
                    </View>
                </TouchableDebounce>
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
