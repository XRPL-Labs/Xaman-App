import React, { Component } from 'react';
import { FlatList, Text, View } from 'react-native';
import { AppScreens } from '@common/constants';
import { Navigator } from '@common/helpers/navigator';
import { ActionPanel, Button, TouchableDebounce } from '@components/General';
import { TokenItem } from '@components/Modules/AssetsList/Tokens/TokenItem';
import AccountService from '@services/AccountService';
import { holderRows } from '@components/Modules/AssetsList/Tokens/holderRows';
import type { AccountModel, NetworkModel, TrustLineModel } from '@store/models';
import { AppStyles, AppSizes } from '@theme';
import Localize from '@locale';

export interface TokenHoldersProps {
    title: string;
    account: AccountModel;
    network?: NetworkModel;
    currency: string;
    discreetMode: boolean;
    onSelect: (token: TrustLineModel) => void;
}

export default class TokenHolders extends Component<TokenHoldersProps> {
    static screenName = AppScreens.Overlay.TokenHolders;
    private panel = React.createRef<ActionPanel>();
    private selection?: TrustLineModel;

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

    select = (row: TrustLineModel) => {
        this.selection = row;
        this.close();
    };

    dismiss = async () => {
        const { onSelect } = this.props;
        await Navigator.dismissOverlay(AppScreens.Overlay.TokenHolders);
        if (this.selection?.isValid()) onSelect(this.selection);
    };

    render() {
        const { account, network, currency, title, discreetMode } = this.props;
        const group = account.isValid() && AccountService.getIssuerHolders(account.address, network)?.get(currency);
        const holders = group ? holderRows(group, account.lines ?? [], account.address) : [];
        return (
            <ActionPanel ref={this.panel} testID="token-holders-overlay" onSlideDown={this.dismiss}
                height={AppSizes.heightPercentageToDP(75)}>
                <View style={[AppStyles.row, AppStyles.centerAligned, AppStyles.paddingBottomSml]}>
                    <Text testID={`holder-count-${holders.length}`} accessibilityRole="header" style={[AppStyles.flex1, AppStyles.h5]}>
                        {Localize.t('asset.holders')} · {title}
                    </Text>
                    <Button roundedSmall light onPress={this.close} label={Localize.t('global.close')} />
                </View>
                <FlatList testID="token-holders-list" data={holders} keyExtractor={row => row.id}
                    renderItem={({ item, index }) => item.isValid() ? (
                        <TouchableDebounce onPress={() => this.select(item)}>
                            <TokenItem fitContainer index={index} token={item}
                                discreetMode={discreetMode} selfIssued={false}
                                reorderEnabled={false} onPress={this.select} />
                        </TouchableDebounce>
                    ) : null} />
            </ActionPanel>
        );
    }
}
