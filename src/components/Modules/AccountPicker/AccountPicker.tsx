import React, { Component } from 'react';
import { View, Text, ViewStyle } from 'react-native';

import { accountListLabel } from '@common/helpers/accountListLabel';
import { Navigator } from '@common/helpers/navigator';

import { AppScreens } from '@common/constants';

import { TouchableDebounce, Icon } from '@components/General';

import NightPrint, { lightChevron, PrintOnCard } from '@components/Modules/NightPrint/NightPrint';
import { PICKER_ROWS, prefetchAccountPrints } from '@components/Modules/NightPrint/prefetch';
import { accountIconsEnabled, subscribeAccountIcons } from '@components/Modules/NightPrint/preference';
import plain from '@components/Modules/NightPrint/plainStyles';
import { SelectAccountOverlayProps } from '@screens/Overlay/SelectAccount';

import { AppStyles } from '@theme';
import styles from './styles';

/* Types ==================================================================== */
interface Props {
    accounts: any;
    nightPrint?: 'send' | 'sign';
    discreet?: boolean;
    containerStyle?: ViewStyle;
    selectedItem?: any;
    onSelect?: (item: any) => void;
}

interface State {
    expanded: boolean;
    accountIcons: boolean;
    lightChevron?: boolean;
}

/* Component ==================================================================== */
class AccountPicker extends Component<Props, State> {
    private cancelPrints?: () => void;
    private unsubscribeIcons?: () => void;

    constructor(props: Props) {
        super(props);

        this.state = {
            expanded: false,
            accountIcons: accountIconsEnabled(),
        };
    }

    componentDidMount() {
        this.unsubscribeIcons = subscribeAccountIcons(() => {
            this.setState({ accountIcons: accountIconsEnabled(), lightChevron: undefined });
            this.preparePicker();
        });
        this.preparePicker();
    }

    componentDidUpdate(previous: Props) {
        const { accounts, discreet } = this.props;
        if (previous.accounts !== accounts || previous.discreet !== discreet) this.preparePicker();
    }

    componentWillUnmount() {
        this.cancelPrints?.();
        this.unsubscribeIcons?.();
    }

    private preparePicker() {
        this.cancelPrints?.();
        const { accounts, discreet } = this.props;
        if (accountIconsEnabled() && !discreet && accounts?.length > 1) {
            this.cancelPrints = prefetchAccountPrints(accounts, PICKER_ROWS);
        }
    }

    private onPrint = (shown?: PrintOnCard) => {
        const light = shown?.print.hashicon ? lightChevron(shown) : undefined;
        const { lightChevron: previous } = this.state;
        if (light !== previous) this.setState({ lightChevron: light });
    };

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
        const { selectedItem, accounts, discreet } = this.props;
        const { expanded } = this.state;

        if (expanded || typeof accounts.length !== 'number' || accounts.length <= 1) {
            return;
        }

        this.setState({
            expanded: true,
        });

        Navigator.showOverlay<SelectAccountOverlayProps>(AppScreens.Overlay.SelectAccount, {
            selected: selectedItem,
            discreet,
            accounts,
            onSelect: this.onSelect,
            onClose: this.onPickerClose,
        });
    };

    render() {
        const { accounts, containerStyle, selectedItem, nightPrint, discreet } = this.props;

        const { expanded, lightChevron: light, accountIcons } = this.state;
        const artwork = nightPrint && accountIcons;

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
                {nightPrint && (
                    <NightPrint address={!accountIcons || discreet ? undefined : selectedItem.address}
                        variant="flow" onPrint={accountIcons ? this.onPrint : undefined} />
                )}
                <View style={[AppStyles.row, nightPrint && styles.printRow]}>
                    <View testID={`account-picker-selected-${selectedItem.address}`} style={AppStyles.flex1}>
                        <Text numberOfLines={1} style={[styles.accountItemTitle, artwork && styles.printTitle]}>
                            {accountListLabel(selectedItem)}
                        </Text>
                        <Text
                            style={[styles.accountItemSub, artwork && styles.printAddress,
                                nightPrint && !accountIcons && plain.secondary]}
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
                                style={[styles.collapseIcon, artwork && !discreet && light !== undefined &&
                                    (light ? styles.lightIcon : styles.darkIcon)]}
                            />
                        </View>
                    )}
                </View>
            </TouchableDebounce>
        );
    }
}

export default AccountPicker;
