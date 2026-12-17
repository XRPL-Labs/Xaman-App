import React, { Component } from 'react';
import { View, Text, ViewStyle } from 'react-native';

import { accountListLabel } from '@common/helpers/accountListLabel';
import { Navigator } from '@common/helpers/navigator';

import { AppScreens } from '@common/constants';

import { TouchableDebounce, Icon } from '@components/General';

import NightPrint from '@components/Modules/NightPrint/NightPrint';
import { SelectAccountOverlayProps } from '@screens/Overlay/SelectAccount';

import { AppStyles } from '@theme';
import styles from './styles';

/* Types ==================================================================== */
interface Props {
    accounts: any;
    nightPrint?: 'send' | 'sign';
    containerStyle?: ViewStyle;
    selectedItem?: any;
    onSelect?: (item: any) => void;
}

interface State {
    expanded: boolean;
}

/* Component ==================================================================== */
class AccountPicker extends Component<Props, State> {
    constructor(props: Props) {
        super(props);

        this.state = {
            expanded: false,
        };
    }

    onSelect = (item: any) => {
        const { onSelect } = this.props;

        if (typeof onSelect === 'function') {
            onSelect(item);
        }
    };

    onPickerClose = () => {
        this.setState({
            expanded: false,
        });
    };

    showPicker = () => {
        const { selectedItem, accounts } = this.props;
        const { expanded } = this.state;

        if (expanded || typeof accounts.length !== 'number' || accounts.length <= 1) {
            return;
        }

        this.setState({
            expanded: true,
        });

        Navigator.showOverlay<SelectAccountOverlayProps>(AppScreens.Overlay.SelectAccount, {
            selected: selectedItem,
            accounts,
            onSelect: this.onSelect,
            onClose: this.onPickerClose,
        });
    };

    render() {
        const { accounts, containerStyle, selectedItem, nightPrint } = this.props;

        const { expanded } = this.state;

        if (!accounts || accounts.length === 0 || !selectedItem) {
            return (
                <View style={[styles.pickerContainer, containerStyle]}>
                    {/* eslint-disable-next-line */}
                    <View style={AppStyles.row}>
                        <Text style={[AppStyles.p, AppStyles.strong]}>No item available</Text>
                    </View>
                </View>
            );
        }

        const canSelect = accounts.length > 1;
        const locked = !canSelect && nightPrint === 'sign';

        return (
            <TouchableDebounce
                testID="account-picker"
                activeOpacity={0.9}
                onPress={this.showPicker}
                disabled={!canSelect}
                accessibilityState={{ disabled: !canSelect, expanded }}
                style={styles.pickerContainer}
            >
                {nightPrint && <NightPrint address={selectedItem.address} variant="flow" />}
                <View style={[AppStyles.row, nightPrint && styles.printRow]}>
                    <View testID={`account-picker-selected-${selectedItem.address}`} style={AppStyles.flex1}>
                        <Text numberOfLines={1} style={[styles.accountItemTitle, nightPrint && styles.printTitle]}>
                            {accountListLabel(selectedItem)}
                        </Text>
                        <Text
                            style={[styles.accountItemSub, nightPrint && styles.printAddress]}
                            adjustsFontSizeToFit
                            numberOfLines={1}
                        >
                            {selectedItem.address}
                        </Text>
                    </View>
                    {(canSelect || locked) && (
                        <View style={styles.collapseButton}>
                            <Icon
                                name={locked ? 'IconLock' : expanded ? 'IconChevronUp' : 'IconChevronDown'}
                                size={locked ? 17 : 20}
                                style={[styles.collapseIcon, nightPrint && styles.printIcon]}
                            />
                        </View>
                    )}
                </View>
            </TouchableDebounce>
        );
    }
}

export default AccountPicker;
