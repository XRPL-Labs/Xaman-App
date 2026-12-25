import React, { Component } from 'react';
import { Text, View, ViewStyle } from 'react-native';

import { AppScreens } from '@common/constants';

import { accountListLabel } from '@common/helpers/accountListLabel';

import { AccountModel } from '@store/models';

import { Navigator } from '@common/helpers/navigator';

import { Icon, TouchableDebounce } from '@components/General';

import Locale from '@locale';

import { Props as SwitchAccountOverlayProps } from '@screens/Overlay/SwitchAccount/types';

import { AppStyles } from '@theme';
import styles from './styles';

/* Types ==================================================================== */
interface Props {
    account: AccountModel;
    discreet?: boolean;
    onAccountSwitch?: (account: AccountModel) => void;
    onSwitcherClose?: () => void;
    showAddAccountButton?: boolean;
    containerStyle?: ViewStyle | ViewStyle[];
    noPadding?: boolean;
    nightPrint?: boolean;
    lightChevron?: boolean;
    single?: boolean;
}

interface State {
    isSwitcherOpen: boolean;
}

/* Component ==================================================================== */
class AccountSwitchElement extends Component<Props, State> {
    static defaultProps: {
        discreet: false;
        showAddButton: false;
    };

    constructor(props: Props) {
        super(props);

        this.state = {
            isSwitcherOpen: false,
        };
    }

    onSwitcherClose = () => {
        const { onSwitcherClose } = this.props;

        this.setState(
            {
                isSwitcherOpen: false,
            },
            () => {
                if (typeof onSwitcherClose === 'function') {
                    onSwitcherClose();
                }
            },
        );
    };

    onPress = () => {
        const { onAccountSwitch, showAddAccountButton, discreet } = this.props;

        // set the tracker flag to true
        this.setState(
            {
                isSwitcherOpen: true,
            },
            () => {
                // open the switcher overlay
                Navigator.showOverlay<SwitchAccountOverlayProps>(AppScreens.Overlay.SwitchAccount, {
                    discreetMode: !!discreet,
                    showAddAccountButton: !!showAddAccountButton,
                    onClose: this.onSwitcherClose,
                    onSwitch: onAccountSwitch,
                });
            },
        );
    };

    render() {
        const { account, discreet, noPadding, containerStyle, nightPrint, single, lightChevron } = this.props;
        const { isSwitcherOpen } = this.state;

        if (!account?.isValid()) {
            return (
                <View style={styles.container}>
                    <Text style={styles.accountLabelText} numberOfLines={1}>
                        {Locale.t('global.noAccountConfigured')}
                    </Text>
                </View>
            );
        }

        return (
            <TouchableDebounce
                testID="account-switch-button"
                activeOpacity={0.7}
                onPress={this.onPress}
                style={[
                    styles.container,
                    containerStyle,
                    noPadding && styles.containerNoPadding,
                ]}
            >
                <View style={AppStyles.flex1}>
                    <Text style={[styles.accountLabelText, nightPrint && styles.printLabel]} numberOfLines={1}>
                        {accountListLabel(account)}
                    </Text>
                    <Text
                        testID="account-address-text"
                        numberOfLines={1}
                        adjustsFontSizeToFit
                        style={[
                            styles.accountAddressText,
                            discreet && !nightPrint && AppStyles.colorGrey,
                            nightPrint && styles.printAddress,
                        ]}
                    >
                        {discreet ? '••••••••••••••••••••••••••••••••' : account.address}
                    </Text>
                </View>
                {!single && (
                    <Icon
                        style={[styles.iconChevron, nightPrint && styles.printChevron,
                            lightChevron !== undefined && (lightChevron ? styles.lightChevron : styles.darkChevron)]}
                        size={25}
                        name={isSwitcherOpen ? 'IconChevronUp' : 'IconChevronDown'}
                    />
                )}
            </TouchableDebounce>
        );
    }
}

export default AccountSwitchElement;
