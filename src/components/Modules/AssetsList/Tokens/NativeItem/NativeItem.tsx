import has from 'lodash/has';
import React, { Component, ReactNode } from 'react';
import { View, Text, InteractionManager } from 'react-native';

import BackendService, { RatesType } from '@services/BackendService';
import NetworkService from '@services/NetworkService';

import { CalculateAvailableBalance, CalculateTotalReserve } from '@common/utils/balance';
import { Toast } from '@common/helpers/interface';

import { AccountRepository, CoreRepository } from '@store/repositories';
import { AccountModel, CoreModel, NetworkModel } from '@store/models';

import {
    AmountText,
    Button,
    Icon,
    // RaisedButton,
    TouchableDebounce,
} from '@components/General';

import { TokenAvatar, TokenIcon } from '@components/Modules/TokenElement';

import Localize from '@locale';

import { AppStyles, AppSizes } from '@theme';
import styles from './styles';
import BigNumber from 'bignumber.js';
// import { ButtonItem } from '@components/General/SegmentButtons/ButtonItem';
import { Navigator } from '@common/helpers/navigator';
import { AppConfig, AppScreens } from '@common/constants';
import type { XAppBrowserModalProps } from '@screens/Modal/XAppBrowser';
import { XAppOrigin } from '@common/libs/payload';
import { OptionsModalPresentationStyle, OptionsModalTransitionStyle } from 'react-native-navigation';

// Leave room for six-digit XAH balances on narrow screens.
const TELEPORT_BALANCE_LIMIT = 100_000;

/* Types ==================================================================== */
interface Props {
    account: AccountModel;
    discreetMode: boolean;
    reorderEnabled: boolean;
    onPress?: () => void;
    network?: NetworkModel;
    amountInline?: boolean;
    subPrice?: number | string;
    subPrefix?: ReactNode;
}

interface State {
    showReservePanel: boolean;
    fiatCurrency: string;
    fiatRate: RatesType | undefined;
    showFiatRate: boolean;
    isLoadingRate: boolean;
}

/* Component ==================================================================== */
class NativeItem extends Component<Props, State> {
    static Height = AppSizes.scale(45);

    constructor(props: Props) {
        super(props);

        const coreSettings = CoreRepository.getSettings();

        this.state = {
            showReservePanel: coreSettings.showReservePanel,
            fiatCurrency: coreSettings.currency,
            fiatRate: undefined,
            showFiatRate: false,
            isLoadingRate: false,
        };
    }

    private stopXApp?: () => void;

    componentDidMount() {
        // add listener for changes on currency and showReservePanel setting
        CoreRepository.on('updateSettings', this.onCoreSettingsUpdate);
        // the shortcut button shows only while the backend knows its xApp for this network
        this.stopXApp = BackendService.onXApp(this.onXApp);
        this.keepShortcutCurrent();
    }

    componentDidUpdate() {
        this.keepShortcutCurrent();
    }

    componentWillUnmount() {
        CoreRepository.off('updateSettings', this.onCoreSettingsUpdate);
        this.stopXApp?.();
        this.stopXApp = undefined;
    }

    onXApp = () => {
        if (this.stopXApp) this.forceUpdate();
    };

    /**
     * The xApp that the button next to the native asset opens here, if this network, asset and balance can have
     * one: Buy for XRP on the XRPL main network, Teleport for XAH on the Xahau main network.
     */
    getShortcut = (): 'buysell' | 'teleport' | undefined => {
        const { account } = this.props;
        const wanted = this.getShortcutHere();
        // Only for an account that the user can sign for (full access, a Tangem card, or its regular key is in
        // the app): no button to buy or move funds to an account that the user cannot use.
        return wanted && AccountRepository.isSignable(account) ? wanted : undefined;
    };

    /** The shortcut of this network and balance, before the check of the account. */
    getShortcutHere = (): 'buysell' | 'teleport' | undefined => {
        const { account, discreetMode, reorderEnabled, network } = this.props;
        if (reorderEnabled || !NetworkService.hasSwap()) return undefined;
        const nativeAsset = NetworkService.getNativeAsset();
        const networkKey = NetworkService.getNetwork().key;
        if (nativeAsset === 'XRP' && (networkKey === 'MAINNET' || network?.key === 'MAINNET')) return 'buysell';
        // A visible shortcut must not reveal which side of the cutoff a hidden balance is on.
        if (
            !discreetMode &&
            nativeAsset === 'XAH' &&
            networkKey === 'XAHAU' &&
            CalculateAvailableBalance(account, true) < TELEPORT_BALANCE_LIMIT
        ) {
            return 'teleport';
        }
        return undefined;
    };

    /** Where a shortcut is possible, the app needs the answer of the backend for its xApp. */
    keepShortcutCurrent = () => {
        const shortcut = this.getShortcut();
        if (shortcut) BackendService.needXApp(AppConfig.xappIdentifiers[shortcut]);
    };

    onCoreSettingsUpdate = (coreSettings: CoreModel, changes: Partial<CoreModel>) => {
        const { showFiatRate, fiatCurrency, showReservePanel } = this.state;

        // currency changed
        if (has(changes, 'currency') && fiatCurrency !== changes.currency) {
            this.setState({
                showFiatRate: false,
                fiatRate: undefined,
                fiatCurrency: coreSettings.currency,
            });
        }

        // show reserve panel changed
        if (has(changes, 'showReservePanel') && showReservePanel !== changes.showReservePanel) {
            this.setState({
                showFiatRate: false,
                fiatRate: undefined,
                showReservePanel: coreSettings.showReservePanel,
            });
        }

        // default network changed
        if (has(changes, 'network')) {
            // clean up rate
            this.setState({
                fiatRate: undefined,
            });

            // if already show rate re-fetch the rate with new native asset
            if (showFiatRate) {
                InteractionManager.runAfterInteractions(this.fetchCurrencyRate);
            }
        }
    };

    fetchCurrencyRate = () => {
        const { fiatCurrency, isLoadingRate } = this.state;

        if (!isLoadingRate) {
            this.setState({
                isLoadingRate: true,
            });
        }

        BackendService.getCurrencyRate(fiatCurrency)
            .then((rate: any) => {
                this.setState({
                    fiatRate: rate,
                    isLoadingRate: false,
                });
            })
            .catch(() => {
                Toast(Localize.t('global.unableToFetchCurrencyRate'));
                this.setState({
                    isLoadingRate: false,
                });
            });
    };

    toggleBalance = () => {
        const { showFiatRate } = this.state;

        this.setState({
            showFiatRate: !showFiatRate,
        });

        // fetch the rate again if show rate is true
        if (!showFiatRate) {
            this.fetchCurrencyRate();
        }
    };

    onPress = () => {
        const { onPress } = this.props;

        if (typeof onPress === 'function') {
            onPress();
        }
    };

    getTokenAvatar = () => {
        const { network } = this.props;
        
        return <TokenAvatar
            token="Native"
            key={`tokenavatar-${network?.key}`}
            networkKey={network?.key}
            networkService={NetworkService}
            size={35}
        />;
    };

    getTokenIcon = () => {
        const { discreetMode } = this.props;

        return (
            <TokenIcon
                token="Native"
                containerStyle={styles.tokenIconContainer}
                style={[styles.tokenIcon, discreetMode ? AppStyles.imgColorGrey : {}]}
            />
        );
    };

    getReserveTokenIcon = () => {
        return (
            <TokenIcon
                token="Native"
                size={8.2}
                // containerStyle={styles.reserveCurrencyAvatarContainer}
                containerStyle={styles.reserveCurrencyAvatarContainerInline}
                style={AppStyles.imgColorGrey}
            />
        );
    };

    renderBalance = () => {
        const { account, discreetMode } = this.props;
        const { showFiatRate, fiatRate, isLoadingRate } = this.state;

        const nativeAsset = NetworkService.getNativeAsset();
        const availableBalance = CalculateAvailableBalance(account, true);
        // A button to an xApp shows only while the backend knows that xApp here: no button that goes nowhere.
        const wanted = this.getShortcut();
        const known = wanted && BackendService.isXAppAvailable(AppConfig.xappIdentifiers[wanted]);
        const shortcut = known ? wanted : undefined;
        const showBuy = shortcut === 'buysell';
        const showTeleport = shortcut === 'teleport';

        let balance: number;
        let prefix: any;

        if (showFiatRate && fiatRate) {
            balance = new BigNumber(availableBalance).multipliedBy(fiatRate.rate).decimalPlaces(2).toNumber();
            prefix = `${fiatRate.symbol} `;
        } else {
            balance = availableBalance;
            prefix = this.getTokenIcon;
        }

        return (
            <View style={styles.balanceRow}>
                {/* Let the full Teleport button own its taps, even when it extends past the midpoint. */}
                <View style={[!showTeleport && AppStyles.flex1, AppStyles.row, AppStyles.centerAligned]}>
                    <View style={styles.tokenAvatarContainer}>{this.getTokenAvatar()}</View>
                    <View style={[AppStyles.row, AppStyles.centerContent]}>
                        <Text numberOfLines={1} style={styles.currencyItemLabel}>
                            {nativeAsset}
                        </Text>
                        {(showBuy || showTeleport) && (
                            <Button
                                roundedMini
                                light
                                textStyle={styles.buyButtonText}
                                numberOfLines={1}
                                testID={showTeleport ? 'teleport-btn' : 'buy-btn'}
                                label={Localize.t(showTeleport ? 'global.teleport' : 'global.buy')}
                                onPress={() => {
                                    BackendService.action(showTeleport ? 'teleportbtn' : 'buybtn');
                                    Navigator.showModal<XAppBrowserModalProps>(
                                        AppScreens.Modal.XAppBrowser,
                                        {
                                            identifier: showTeleport
                                                ? AppConfig.xappIdentifiers.teleport
                                                : AppConfig.xappIdentifiers.buysell,
                                            origin: XAppOrigin.XUMM,
                                        },
                                        {
                                            modalTransitionStyle: OptionsModalTransitionStyle.coverVertical,
                                            modalPresentationStyle: OptionsModalPresentationStyle.overFullScreen,
                                        },
                                    );
                                }}
                                icon="IconWallet"
                                iconSize={14}
                                iconStyle={styles.buyIcon}
                                style={styles.buyButton}
                            />
                        )}
                    </View>
                </View>
                <TouchableDebounce activeOpacity={0.7} onPress={this.toggleBalance} style={styles.rightContainer}>
                    <AmountText
                        testID="account-native-balance"
                        prefix={prefix}
                        value={balance}
                        style={styles.balanceText}
                        discreet={discreetMode}
                        isLoading={isLoadingRate}
                        discreetStyle={AppStyles.colorGrey}
                        toggleDisabled
                    />
                </TouchableDebounce>
            </View>
        );
    };

    renderReservePanel = () => {
        const { account, reorderEnabled, discreetMode, amountInline, subPrice, subPrefix } = this.props;
        const { showFiatRate, showReservePanel, fiatRate, isLoadingRate } = this.state;

        // show fiat panel
        if (!showReservePanel || reorderEnabled) {
            return null;
        }

        let totalReserve: number;
        let prefix: any;

        const accountReserve = CalculateTotalReserve(account);

        // let prefixIsNativeAsset = false;

        if (showFiatRate && fiatRate) {
            totalReserve = new BigNumber(accountReserve).multipliedBy(fiatRate.rate).decimalPlaces(2).toNumber();
            prefix = `${fiatRate.symbol} `;
        } else {
            // prefixIsNativeAsset = true;
            totalReserve = accountReserve;
            prefix = this.getReserveTokenIcon;
        }

        return (
            <View style={styles.reserveRow}>
                <View style={[AppStyles.flex1, AppStyles.row, AppStyles.centerAligned]}>
                    <View style={styles.reserveInfoIconContainer}>
                        <Icon name="IconLock" size={8.5} style={AppStyles.imgColorGrey} />
                    </View>
                    <View style={[
                        styles.reserveTextContainer,
                        AppStyles.row,
                    ]}>
                        <Text numberOfLines={1} style={styles.reserveTextLabel}>
                            {Localize.t('global.reserved')}
                        </Text>
                        {amountInline && (
                            <AmountText
                                discreet={discreetMode}
                                value={totalReserve}
                                prefix={prefix}
                                isLoading={isLoadingRate}
                                style={styles.reserveTextValue}
                                toggleDisabled
                            />
                        )}
                    </View>
                </View>
                <TouchableDebounce activeOpacity={0.7} style={styles.rightContainer} onPress={this.toggleBalance}>
                    {!amountInline && (
                        <AmountText
                            discreet={discreetMode}
                            value={totalReserve}
                            prefix={prefix}
                            isLoading={isLoadingRate}
                            style={styles.reserveTextValue}
                            toggleDisabled
                        />
                    )}
                    {amountInline && subPrice && (
                        <AmountText
                            discreet={discreetMode}
                            value={subPrice}
                            hideZero
                            prefix={
                                subPrice !== '' && subPrice !== '0' &&
                                <Text style={[
                                    styles.reserveTextValue,
                                    styles.reserveTextValueNonBold,
                                    styles.reserveTextValueCurrency,
                                ]}>{subPrefix}</Text>
                            }
                            isLoading={isLoadingRate}
                            style={[
                                styles.reserveTextValue,
                                styles.reserveTextValueNonBold,
                            ]}
                            toggleDisabled
                        />
                    )}
                </TouchableDebounce>
            </View>
        );
    };

    render() {
        return (
            <TouchableDebounce
                testID="native-currency"
                style={styles.currencyItem}
                onPress={this.onPress}
                activeOpacity={0.7}
            >
                {this.renderBalance()}
                {this.renderReservePanel()}
            </TouchableDebounce>
        );
    }
}

export default NativeItem;
