/**
 * Switch Account Overlay
 */

import React, { Component } from 'react';
import { View, Text } from 'react-native';

import { AccountRepository, CoreRepository } from '@store/repositories';
import AccountService from '@services/AccountService';
import { AccountModel } from '@store/models';

import { accountListDetails } from '@common/helpers/accountListDetails';
import AccountChoices, { listPanelEnd, listPanelSize } from '@components/Modules/NightPrint/AccountChoices';
import { Navigator } from '@common/helpers/navigator';

import { AppScreens } from '@common/constants';

import { Button, ActionPanel } from '@components/General';

import Localize from '@locale';

import { AccountAddViewProps } from '@screens/Account/Add';

import { AppStyles } from '@theme';

/* types ==================================================================== */
import { Props, State } from './types';

/* Component ==================================================================== */
class SwitchAccountOverlay extends Component<Props, State> {
    static screenName = AppScreens.Overlay.SwitchAccount;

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

        const accounts = Array.from(AccountRepository.getAccounts({ hidden: false }).sorted([['order', false]]));
        this.state = {
            defaultAccount: CoreRepository.getDefaultAccount(),
            accounts,
            details: accountListDetails(accounts, AccountRepository.getSignableAccounts()),
            ...listPanelSize(accounts.length, true),
            balanceRevision: 0,
        };
        this.actionPanelRef = React.createRef();
    }

    componentDidMount() {
        AccountRepository.on('accountUpdate', this.onAccountUpdate);
    }

    componentWillUnmount() {
        AccountRepository.off('accountUpdate', this.onAccountUpdate);
    }

    // A stored balance changed (a transaction, or the check of the rows in view): the rows show the new amount.
    onAccountUpdate = (_account: AccountModel, changes: object) => {
        if (changes && 'balance' in changes) this.setState(state => ({ balanceRevision: state.balanceRevision + 1 }));
    };

    onPanelSlideDown = () => {
        const { onClose } = this.props;

        // call the onClose callback
        if (typeof onClose === 'function') {
            onClose();
        }

        // dismiss the modal
        Navigator.dismissOverlay(AppScreens.Overlay.SwitchAccount);
    };

    onAddPressed = () => {
        this.actionPanelRef?.current?.slideDown();

        setTimeout(() => {
            Navigator.push<AccountAddViewProps>(AppScreens.Account.Add, {});
        }, 300);
    };

    changeDefaultAccount = (account: AccountModel) => {
        const { onSwitch } = this.props;

        // change default account
        CoreRepository.setDefaultAccount(account);

        // callback
        if (typeof onSwitch === 'function') {
            onSwitch(account);
        }

        // slide down
        this.actionPanelRef?.current?.slideDown();
    };

    render() {
        const { showAddAccountButton, discreetMode } = this.props;
        const { accounts, contentHeight, paddingBottom, defaultAccount, details, balanceRevision } = this.state;

        return (
            <ActionPanel
                testID="switch-account-overlay"
                height={contentHeight}
                contentStyle={listPanelEnd().panel}
                onSlideDown={this.onPanelSlideDown}
                ref={this.actionPanelRef}
            >
                <View style={[
                    AppStyles.row,
                    AppStyles.centerAligned,
                    AppStyles.paddingBottomSml,
                    AppStyles.paddingLeftExtraSml,
                ]}>
                    <View style={[AppStyles.flex1]}>
                        <Text numberOfLines={1} style={[ AppStyles.h5, AppStyles.textLeftAligned ]}>
                            {Localize.t('global.accounts')}
                        </Text>
                    </View>
                    {showAddAccountButton && (
                        <View style={[AppStyles.row, AppStyles.flex1, AppStyles.flexEnd]}>
                            <Button
                                light
                                roundedSmall
                                label={Localize.t('home.addAccount')}
                                icon="IconPlus"
                                isDisabled={false}
                                onPress={this.onAddPressed}
                            />
                        </View>
                    )}
                </View>
                <AccountChoices
                    accounts={accounts}
                    selected={defaultAccount}
                    onSelect={this.changeDefaultAccount}
                    details={details}
                    discreet={discreetMode}
                    paddingBottom={paddingBottom + listPanelEnd().list}
                    balanceRevision={balanceRevision}
                    onAccountsInView={AccountService.checkBalances}
                />
            </ActionPanel>
        );
    }
}

/* Export Component ==================================================================== */
export default SwitchAccountOverlay;
