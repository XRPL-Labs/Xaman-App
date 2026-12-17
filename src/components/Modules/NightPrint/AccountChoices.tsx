import React from 'react';
import { FlatList, StyleSheet, Text, View } from 'react-native';

import { accountListLabel } from '@common/helpers/accountListLabel';
import type { accountListDetails } from '@common/helpers/accountListDetails';
import { Icon, TouchableDebounce } from '@components/General';
import { AccountModel } from '@store/models';
import { AccessLevels } from '@store/types';
import { AppFonts, AppSizes, AppStyles } from '@theme';
import Localize from '@locale';

import NightPrint from './NightPrint';
import { printColors } from './colors';

export const ROW_ITEM_HEIGHT = AppSizes.scale(80);
const stride = ROW_ITEM_HEIGHT + 10;
const layout = (_: unknown, index: number) => ({ index, length: stride, offset: stride * index });
const keyExtractor = (item: AccountModel) => item.address;

type Props = {
    accounts: AccountModel[];
    selected?: AccountModel;
    onSelect: (account: AccountModel) => void;
    paddingBottom: number;
    discreet?: boolean;
    details?: ReturnType<typeof accountListDetails>;
};

const styles = StyleSheet.create({
    row: {
        height: ROW_ITEM_HEIGHT, marginBottom: 10, paddingRight: 20, paddingLeft: 13,
        flexDirection: 'row', alignItems: 'center',
    },
    title: { fontFamily: AppFonts.h5.family, fontSize: AppFonts.p.size, color: printColors.title },
    address: {
        fontFamily: AppFonts.base.familyMonoBold, fontSize: AppFonts.small.size, color: printColors.secondary,
        marginTop: 2, marginLeft: 2, writingDirection: 'ltr',
    },
    badge: {
        flexDirection: 'row', paddingHorizontal: 8, paddingVertical: 3, borderRadius: 10, marginTop: 7,
        alignSelf: 'flex-start', alignItems: 'center', backgroundColor: printColors.badge,
    },
    badgeIcon: { tintColor: printColors.secondary },
    badgeText: {
        flexShrink: 1, marginLeft: 5, fontSize: AppFonts.base.size * 0.7,
        fontFamily: AppFonts.base.familyBold, color: printColors.secondary, includeFontPadding: false,
    },
    circle: {
        width: AppSizes.scale(23), height: AppSizes.scale(23), borderRadius: 100,
        borderWidth: 3, borderColor: printColors.ring, alignItems: 'center', justifyContent: 'center',
    },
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

const AccountChoices = ({ accounts, selected, onSelect, paddingBottom, discreet, details }: Props) => {
    // The switcher shows access levels and keeps the current account inert.
    // Send and signing allow reselecting it to dismiss the picker.
    const renderItem = ({ item }: { item: AccountModel }) => {
        const active = item.address === selected?.address;
        const disabled = active && !!details;
        return (
            <TouchableDebounce
                testID={details ? undefined : `select-account-${item.address}`}
                accessibilityRole="radio"
                accessibilityState={{ checked: active, disabled }}
                disabled={disabled}
                onPress={() => onSelect(item)}
                activeOpacity={0.9}
                style={styles.row}
            >
                <NightPrint address={discreet ? undefined : item.address} variant="switcher" />
                <View style={AppStyles.flex3}>
                    <Text numberOfLines={1} style={styles.title}>{accountListLabel(item)}</Text>
                    <Text numberOfLines={1} adjustsFontSizeToFit style={styles.address}>
                        {discreet ? '••••••••••••••••••••••••••••••••' : item.address}
                    </Text>
                    {details && accessBadge(item, details)}
                </View>
                <View style={AppStyles.flex1}>
                    <View style={[styles.circle, AppStyles.rightSelf, active && styles.selected]}>
                        {active && <Icon name="IconCheck" size={16} style={styles.check} />}
                    </View>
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
            keyExtractor={keyExtractor}
            renderItem={renderItem}
            getItemLayout={layout}
            initialNumToRender={9}
            maxToRenderPerBatch={3}
            updateCellsBatchingPeriod={32}
            windowSize={5}
            ListEmptyComponent={(
                <View style={[AppStyles.centerContent, AppStyles.centerAligned, AppStyles.paddingTop]}>
                    <Text style={[AppStyles.p, AppStyles.strong]}>{Localize.t('account.noAccountYet')}</Text>
                </View>
            )}
        />
    );
};

export default AccountChoices;
