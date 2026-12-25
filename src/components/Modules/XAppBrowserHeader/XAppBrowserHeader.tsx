import React, { Component } from 'react';
import { AccessibilityInfo, EmitterSubscription, LayoutAnimation, SafeAreaView, Text, View } from 'react-native';

import { AccountModel, NetworkModel } from '@store/models';

// components
import { AccountSwitchElement } from '@components/Modules/AccountSwitchElement';
import { NetworkLabel } from '@components/Modules/NetworkLabel';
import { NetworkSwitchButton } from '@components/Modules/NetworkSwitchButton';
import { Button, Avatar, TextPlaceholder } from '@components/General';

import Localize from '@locale';

import { AppSizes, AppStyles } from '@theme';
import styles from './styles';

/* Types ==================================================================== */
interface Props {
    identifier?: string;
    title?: string;
    icon?: string;
    account: AccountModel;
    network: NetworkModel;
    noSwitching?: boolean;
    nativeTitle?: string;
    onAccountChange?: (account: AccountModel) => void;
    onNetworkChange?: (network: any) => void;
    onClosePress?: () => void;
    onInfoPress?: () => void;
}

interface State {
    panelExpanded: boolean;
}

/* Component ==================================================================== */
class XAppBrowserHeader extends Component<Props, State> {
    public static ExpandHeight = AppSizes.scale(100);
    // The transition of the header of Home: the platform animates the layout change, and the panel fades. The
    // page below gets its new place one time. (A height that changes on each frame made the page lay out again
    // on each frame: the animation was not smooth.)
    public static Transition = {
        duration: 250,
        update: { type: LayoutAnimation.Types.easeInEaseOut },
        create: { type: LayoutAnimation.Types.easeInEaseOut, property: LayoutAnimation.Properties.opacity },
        delete: { type: LayoutAnimation.Types.easeInEaseOut, property: LayoutAnimation.Properties.opacity },
    };

    private live = false;
    private transitionActive = false;
    private reduceMotion = true;
    private motionListener?: EmitterSubscription;

    constructor(props: Props) {
        super(props);

        this.state = {
            panelExpanded: false,
        };
    }

    componentDidMount() {
        this.live = true;
        this.motionListener = AccessibilityInfo.addEventListener('reduceMotionChanged', this.onReduceMotionChange);
        AccessibilityInfo.isReduceMotionEnabled()
            .then(this.onReduceMotionChange)
            .catch(() => {});
    }

    componentWillUnmount() {
        this.live = false;
        this.motionListener?.remove();
    }

    onReduceMotionChange = (enabled: boolean) => {
        if (this.live) this.reduceMotion = enabled;
    };

    onDefaultAccountChange = (selectedAccount: AccountModel) => {
        const { account, onAccountChange } = this.props;

        // nothing has been changed
        if (selectedAccount.address === account.address) {
            return;
        }

        // callback
        if (typeof onAccountChange === 'function') {
            onAccountChange(selectedAccount);
        }
    };

    onNetworkChange = (network: NetworkModel) => {
        const { onNetworkChange } = this.props;

        if (typeof onNetworkChange === 'function') {
            onNetworkChange(network);
        }
    };

    showXAppInfo = () => {
        const { onInfoPress } = this.props;

        this.toggleExpandedBar();

        if (typeof onInfoPress === 'function') {
            onInfoPress();
        }
    };

    onClosePress = () => {
        const { onClosePress } = this.props;

        if (typeof onClosePress === 'function') {
            onClosePress();
        }
    };

    toggleExpandedBar = () => {
        // debounce: one transition at a time
        if (!this.live || this.transitionActive) {
            return;
        }

        if (!this.reduceMotion) {
            this.transitionActive = true;
            const finish = () => { this.transitionActive = false; };
            LayoutAnimation.configureNext(XAppBrowserHeader.Transition, finish, finish);
        }

        this.setState((state) => ({ panelExpanded: !state.panelExpanded }));
    };

    render() {
        const { title, icon, account, noSwitching } = this.props;
        const { panelExpanded } = this.state;

        return (
            <>
                <SafeAreaView
                    style={[styles.headerSafeArea, panelExpanded && styles.headerSafeAreaOpen]}
                >
                    <View style={styles.headerContainer}>
                        <View style={styles.headerLeftContainer}>
                            <Avatar isLoading={!icon} source={{ uri: icon }} size={30} />
                            <TextPlaceholder isLoading={!title} style={styles.titleText} length={24}>
                                {title}
                            </TextPlaceholder>
                        </View>
                        <View style={styles.headerRightContainer}>
                            { !noSwitching &&
                                <Button
                                    testID="expand-button"
                                    numberOfLines={1}
                                    roundedMini
                                    light
                                    style={styles.headerButton}
                                    onPress={this.toggleExpandedBar}
                                >
                                    <View style={[AppStyles.row, AppStyles.centerAligned]}>
                                        <NetworkLabel size={13} type="circle" onPress={this.toggleExpandedBar} />
                                        <Text style={styles.headerButtonText}>•••</Text>
                                    </View>
                                </Button>
                            }
                            <Button
                                contrast
                                testID="close-button"
                                numberOfLines={1}
                                roundedMini
                                icon="IconX"
                                iconSize={20}
                                style={[styles.headerButton, styles.headerButtonClose]}
                                onPress={this.onClosePress}
                            />
                        </View>
                    </View>
                </SafeAreaView>

                {panelExpanded && (
                    <View
                        testID="xapp-header-panel"
                        style={[styles.headerExpandedContainer, { height: XAppBrowserHeader.ExpandHeight }]}
                    >
                        {/* First Row */}
                        <View style={styles.accountSwitchContainer}>
                            <AccountSwitchElement
                                account={account}
                                noPadding
                                onAccountSwitch={this.onDefaultAccountChange}
                                onSwitcherClose={this.toggleExpandedBar}
                            />
                        </View>

                        {/* Second row */}
                        <View style={AppStyles.row}>
                            <Button
                                light
                                roundedSmallBlock
                                label={Localize.t('xapp.aboutThisXApp')}
                                onPress={this.showXAppInfo}
                                activeOpacity={0.8}
                                style={[AppStyles.flex3, styles.headerButton]}
                            />
                            <NetworkSwitchButton
                                containerStyle={[
                                    AppStyles.flex4,
                                    { marginLeft: AppSizes.paddingSml },
                                    styles.networkSwitchBtn,
                                ]}
                                loadingAnimation={false}
                                showChevronIcon
                                height="100%"
                                onNetworkChange={this.onNetworkChange}
                                onSwitcherClose={this.toggleExpandedBar}
                            />
                        </View>
                    </View>
                )}
            </>
        );
    }
}

export default XAppBrowserHeader;
