import React, { Component } from 'react';
import { FlatList, Text, View } from 'react-native';

import { AppScreens } from '@common/constants';
import { WebLinks } from '@common/constants/endpoints';
import { Navigator } from '@common/helpers/navigator';
import { NormalizeCurrencyCode } from '@common/utils/monetary';
import { ActionPanel, Avatar, Button, SegmentButtons, TouchableDebounce } from '@components/General';
import { hasOwnSide, holderRows } from '@components/Modules/AssetsList/Tokens/holderRows';
import AccountService from '@services/AccountService';
import StyleService from '@services/StyleService';
import type { AccountModel, NetworkModel, TrustLineModel } from '@store/models';
import { AppFonts, AppStyles, AppSizes } from '@theme';
import Localize from '@locale';

export interface TokenHoldersProps {
    title: string;
    account: AccountModel;
    network?: NetworkModel;
    currency: string;
    discreetMode: boolean;
    onSend?: (address: string) => void;
    onManage?: (token: TrustLineModel) => void;
}

const styles = StyleService.create({
    // ActionPanel already pads for the safe area, but extends 40 points below its resting edge.
    // The list goes 12 points into the padding of the panel, so that the scroll bar is to the right of the balances.
    list: { marginRight: -12 },
    listContent: { paddingBottom: 40 + AppSizes.paddingSml, paddingRight: 12 },
    filters: { flexShrink: 0 },
    row: { flexDirection: 'row', alignItems: 'center', minHeight: 44 },
    details: {
        flex: 1, flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center',
        marginLeft: 8, columnGap: 8, rowGap: 3, paddingVertical: 8,
    },
    address: {
        fontFamily: AppFonts.base.familyMono, fontSize: AppFonts.small.size,
        color: '$textPrimary', writingDirection: 'ltr',
    },
    recipient: { marginTop: 16, textAlign: 'center', fontSize: AppFonts.subtext.size },
    balance: {
        fontFamily: AppFonts.base.familyMonoBold, fontSize: AppFonts.subtext.size,
        color: '$textPrimary', marginLeft: 'auto', textAlign: 'right', writingDirection: 'ltr',
    },
});

export default class TokenHolders extends Component<TokenHoldersProps, { withBalance: boolean }> {
    static screenName = AppScreens.Overlay.TokenHolders;
    private panel = React.createRef<ActionPanel>();
    private afterClose?: () => void;

    constructor(props: TokenHoldersProps) {
        super(props);
        this.state = { withBalance: false };
    }

    componentDidMount() {
        AccountService.on('issuerHoldersUpdated', this.updateHolders);
    }

    componentWillUnmount() {
        AccountService.off('issuerHoldersUpdated', this.updateHolders);
    }

    updateHolders = (address: string) => {
        const { account, network, currency } = this.props;
        if (!account.isValid() || address !== account.address ||
            !AccountService.getIssuerHolders(address, network)?.get(currency)?.lines.length) this.close();
        else this.forceUpdate();
    };

    close = () => this.panel.current?.slideDown();

    dismiss = async () => {
        await Navigator.dismissOverlay(AppScreens.Overlay.TokenHolders);
        this.afterClose?.();
    };

    confirmSend = (item: TrustLineModel) => {
        const { title, currency, onSend, onManage } = this.props;
        if (!onSend || !item.isValid()) return;
        const { issuer: address, id } = item.currency;
        const code = NormalizeCurrencyCode(currency);
        const token = code === title ? title : `${title} (${code})`;
        // The row opens its options. Settings needs no button in the row, so the balance column keeps its place.
        // A line that only the holder set up has nothing for the account to change: Send and Cancel only.
        const settings = onManage && hasOwnSide(item) ? [{
            text: Localize.t('global.settings'),
            testID: `holder-settings-${id}`,
            light: true,
            onPress: () => {
                this.afterClose = () => { if (item.isValid()) onManage(item); };
                this.close();
            },
        }] : [];
        Navigator.showAlertModal({
            testID: 'holder-send-alert',
            type: 'info',
            title: token,
            text: Localize.t('asset.issueToHolder', { token }),
            textDetail: <Text style={[styles.address, styles.recipient]}>{address}</Text>,
            dismissOnBackdropPress: true,
            // Send on top, Cancel at the bottom, in each language and with or without Settings
            stackedButtons: true,
            buttons: [
                {
                    text: Localize.t('global.send'),
                    testID: 'holder-send',
                    onPress: () => {
                        this.afterClose = () => onSend(address);
                        this.close();
                    },
                },
                ...settings,
                { text: Localize.t('global.cancel'), light: true, testID: 'holder-cancel' },
            ],
        });
    };

    renderHolder = ({ item }: { item: TrustLineModel }) => {
        if (!item.isValid()) return null;
        const { discreetMode, onSend } = this.props;
        const { issuer: address, id } = item.currency;
        return (
            <TouchableDebounce
                testID={id}
                style={styles.row}
                disabled={!onSend}
                accessibilityRole={onSend ? 'button' : 'text'}
                onPress={() => this.confirmSend(item)}
            >
                <Avatar size={22} source={{ uri: `${WebLinks.AvatarURL}/${address}_180_50.png` }} />
                <View style={styles.details}>
                    <Text style={styles.address}>{address}</Text>
                    <Text
                        style={[styles.balance, discreetMode && AppStyles.colorGrey]}
                        accessibilityLabel={discreetMode ? Localize.t('accessibility.amountHidden') : undefined}
                    >
                        {discreetMode ? '••••••••' : Localize.formatNumber(item.balance, 0, false)}
                    </Text>
                </View>
            </TouchableDebounce>
        );
    };

    render() {
        const { account, network, currency, title } = this.props;
        const { withBalance } = this.state;
        const group = account.isValid() && AccountService.getIssuerHolders(account.address, network)?.get(currency);
        const holders = group ? holderRows(group, account.lines ?? [], account.address) : [];
        const visible = withBalance ? holders.filter(row => row.isValid() && Number(row.balance) !== 0) : holders;
        return (
            <ActionPanel
                ref={this.panel}
                testID="token-holders-overlay"
                onSlideDown={this.dismiss}
                height={AppSizes.heightPercentageToDP(75)}
            >
                <View style={[AppStyles.row, AppStyles.centerAligned]}>
                    <Text
                        testID={`holder-count-${holders.length}`}
                        accessibilityRole="header"
                        style={[AppStyles.flex1, AppStyles.h5]}
                    >
                        {Localize.t('asset.holders')} · {title}
                    </Text>
                    <Button
                        testID="holders-close" roundedSmall light onPress={this.close}
                        label={Localize.t('global.close')}
                    />
                </View>
                <SegmentButtons
                    containerStyle={styles.filters}
                    buttons={[
                        { label: Localize.t('asset.showAllHolders'), value: 'all', testID: 'holders-all' },
                        { label: Localize.t('asset.onlyWithBalance'), value: 'balance', testID: 'holders-balance' },
                    ]}
                    activeButton={withBalance ? 'balance' : 'all'}
                    onItemPress={({ value }) => this.setState({ withBalance: value === 'balance' })}
                />
                <FlatList
                    testID="token-holders-list"
                    style={styles.list}
                    contentContainerStyle={styles.listContent}
                    data={visible}
                    keyExtractor={row => row.id}
                    renderItem={this.renderHolder}
                    ListEmptyComponent={(
                        <Text style={[AppStyles.p, AppStyles.colorGrey]}>{Localize.t('global.noResultFound')}</Text>
                    )}
                />
            </ActionPanel>
        );
    }
}
