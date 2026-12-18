/**
 * Select Account Overlay
 */

import React, { Component } from 'react';
import { View, Text } from 'react-native';

import { AccountModel } from '@store/models';

import AccountChoices, { listPanelEnd, listPanelSize } from '@components/Modules/NightPrint/AccountChoices';
import { Navigator } from '@common/helpers/navigator';

import { AppScreens } from '@common/constants';

// components
import { Button, ActionPanel } from '@components/General';

import Localize from '@locale';

// style
import { AppStyles } from '@theme';

/* types ==================================================================== */
export interface Props {
    accounts: Array<AccountModel>;
    selected: AccountModel;
    discreet?: boolean;
    onSelect: (account: AccountModel) => void;
    onClose: () => void;
}

export interface State {
    contentHeight: number;
    paddingBottom: number;
}

/* Component ==================================================================== */
class SelectAccountOverlay extends Component<Props, State> {
    static screenName = AppScreens.Overlay.SelectAccount;

    private actionPanelRef: React.RefObject<ActionPanel>;

    static options() {
        return {
            statusBar: {
                visible: true,
                style: 'light',
            },
            topBar: {
                visible: false,
            },
        };
    }

    constructor(props: Props) {
        super(props);

        this.state = listPanelSize(props.accounts.length);
        this.actionPanelRef = React.createRef();
    }

    onSelect = (account: AccountModel) => {
        const { onSelect } = this.props;

        if (typeof onSelect === 'function') {
            onSelect(account);
        }

        this.actionPanelRef?.current?.slideDown();
    };

    onClose = () => {
        const { onClose } = this.props;

        if (typeof onClose === 'function') {
            onClose();
        }

        Navigator.dismissOverlay(AppScreens.Overlay.SelectAccount);
    };

    onCancelPress = () => {
        this.actionPanelRef?.current?.slideDown();
    };

    render() {
        const { contentHeight, paddingBottom } = this.state;
        const { accounts, selected, discreet } = this.props;

        return (
            <ActionPanel height={contentHeight} onSlideDown={this.onClose} ref={this.actionPanelRef}
                contentStyle={listPanelEnd().panel}>
                <View style={[AppStyles.row, AppStyles.centerAligned, AppStyles.paddingBottomSml]}>
                    <View style={[AppStyles.flex1, AppStyles.paddingLeftSml]}>
                        <Text numberOfLines={1} style={AppStyles.h5}>
                            {Localize.t('account.myAccounts')}
                        </Text>
                    </View>
                    <View style={[AppStyles.row, AppStyles.flex1, AppStyles.flexEnd]}>
                        <Button
                            numberOfLines={1}
                            light
                            roundedSmall
                            isDisabled={false}
                            onPress={this.onCancelPress}
                            textStyle={[AppStyles.subtext, AppStyles.bold]}
                            label={Localize.t('global.cancel')}
                        />
                    </View>
                </View>
                <AccountChoices
                    accounts={accounts}
                    selected={selected}
                    hideArtwork={discreet}
                    onSelect={this.onSelect}
                    paddingBottom={paddingBottom + listPanelEnd().list}
                />
            </ActionPanel>
        );
    }
}

/* Export Component ==================================================================== */
export default SelectAccountOverlay;
