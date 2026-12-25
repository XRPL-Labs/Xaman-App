import isEqual from 'lodash/isEqual';

import React, { PureComponent, ReactNode } from 'react';
import { View, Text, InteractionManager } from 'react-native';

import { LedgerService } from '@services';

import { NormalizeCurrencyCode } from '@common/utils/monetary';
import { trustLineWarning } from '@common/utils/trustLineSide';
import { AndroidWindowSurroundContext } from '@common/helpers/androidWindowContext';

import { Button, AmountText, Icon, Badge, BadgeType } from '@components/General';

import {
    TokenAvatar,
    // TokenIcon,
} from '@components/Modules/TokenElement';

import { TrustLineModel } from '@store/models';

import { AppStyles, AppSizes } from '@theme';
import styles from './styles';
import buyStyles from '../NativeItem/styles';
import Localize from '@locale';

const FULL_PANE_ROW = { width: '100%' as const };

/* Types ==================================================================== */
interface Props {
    token: TrustLineModel;
    index: number;
    selfIssued: boolean;
    reorderEnabled: boolean;
    discreetMode: boolean;
    saturate?: boolean;
    subPrice?: string | number;
    onPress: (token: TrustLineModel, index: number) => void;
    onHoldersPress?: (token: TrustLineModel) => void;
    onMoveTopPress?: (token: TrustLineModel, index: number) => void;
    subPrefix?: ReactNode;
}

interface State {
    balance: string;
    favorite: boolean;
    no_ripple: boolean;
    limit?: string;
    vaultInfo?: { asset: any; owner: string };
}

/* Component ==================================================================== */
class TokenItem extends PureComponent<Props, State> {
    static Height = AppSizes.scale(55);
    static contextType = AndroidWindowSurroundContext;
    declare context: React.ContextType<typeof AndroidWindowSurroundContext>;

    private mounted = false;

    constructor(props: Props) {
        super(props);

        this.state = {
            balance: props.token.balance,
            favorite: !!props.token.favorite,
            no_ripple: !!props.token.no_ripple,
            limit: props.token.limit,
            vaultInfo: undefined,
        };
    }

    componentDidMount() {
        this.mounted = true;
        InteractionManager.runAfterInteractions(this.checkVaultShare);
    }

    componentWillUnmount() {
        this.mounted = false;
    }

    checkVaultShare = async () => {
        const { token } = this.props;

        if (!token.isMPToken()) {
            return;
        }

        const mptIssuanceId = token.currency.currencyCode;
        if (!mptIssuanceId) {
            return;
        }

        try {
            const vaultInfo = await LedgerService.getVaultForMPTIssuance(mptIssuanceId);
            if (vaultInfo && this.mounted) {
                this.setState({ vaultInfo });
            }
        } catch {
            // Ignore errors
        }
    };

    static getDerivedStateFromProps(nextProps: Props, prevState: State): Partial<State> | null {
        if (
            !isEqual(nextProps.token.balance, prevState.balance) ||
            !isEqual(nextProps.token.favorite, prevState.favorite) ||
            !isEqual(nextProps.token.no_ripple, prevState.no_ripple) ||
            !isEqual(nextProps.token.limit, prevState.limit)
        ) {
            return {
                balance: nextProps.token.balance,
                favorite: !!nextProps.token.favorite,
                no_ripple: !!nextProps.token.no_ripple,
                limit: nextProps.token.limit,
            };
        }
        return null;
    }

    onPress = () => {
        const { index, token, onPress } = this.props;

        if (typeof onPress === 'function') {
            onPress(token, index);
        }
    };

    onMoveTopPress = () => {
        const { index, token, onMoveTopPress } = this.props;

        if (typeof onMoveTopPress === 'function') {
            onMoveTopPress(token, index);
        }
    };

    getTokenAvatarBadge = () => {
        const { token } = this.props;
        const { balance, favorite, no_ripple, limit } = this.state;

        // show alert on top of avatar if rippling set, or the limit is zero: only on the holding side of a
        // line (the state values are the ones the row was drawn with)
        if (
            !token.obligation &&
            !token.isLiquidityPoolToken() &&
            !token?.isMPToken() &&
            trustLineWarning({ balance, limit, limit_peer: token.limit_peer, no_ripple })
        ) {
            return <Icon name="ImageTriangle" size={15} />;
        }

        // favorite token
        if (favorite) {
            return (
                <View style={styles.iconFavoriteContainer}>
                    <Icon name="IconStarFull" size={10} style={styles.iconFavorite} />
                </View>
            );
        }

        return null;
    };

    renderReorderButtons = () => {
        const { index } = this.props;

        return (
            <View style={styles.reorderButtonContainer}>
                {index > 0 && (
                    <Button
                        onPress={this.onMoveTopPress}
                        iconSize={13}
                        iconStyle={AppStyles.imgColorGrey}
                        icon="IconSortTop"
                        roundedSmall
                        light
                        style={styles.reorderButton}
                    />
                )}
                <Button
                    iconSize={15}
                    iconStyle={AppStyles.imgColorGrey}
                    icon="IconReorderHandle"
                    roundedSmall
                    light
                    isDisabled
                    style={styles.reorderButton}
                />
            </View>
        );
    };

    renderBalance = () => {
        const {
            // token,
            discreetMode,
            // saturate,
        } = this.props;
        const { balance } = this.state;

        return (
            <AmountText
                // prefix={
                //     <TokenIcon
                //         token={token}
                //         containerStyle={styles.tokenIconContainer}
                //         style={discreetMode ? AppStyles.imgColorGrey : {}}
                //         saturate={saturate}
                //     />
                // }
                value={balance}
                style={[AppStyles.pbold, AppStyles.monoBold]}
                discreet={discreetMode}
                discreetStyle={AppStyles.colorGrey}
            />
        );
    };

    getDisplayCurrency = (): string => {
        const { token } = this.props;
        const { vaultInfo } = this.state;

        // If this is a vault share, show the vault's asset currency
        if (vaultInfo?.asset) {
            const assetCurrency = vaultInfo.asset.currency;
            if (assetCurrency) {
                return NormalizeCurrencyCode(assetCurrency);
            }
        }

        return token.getFormattedCurrency();
    };

    render() {
        const { token, saturate, reorderEnabled, subPrice, subPrefix, onHoldersPress, selfIssued } = this.props;
        const { vaultInfo } = this.state;
        const { context } = this;

        const isVaultShare = token.isMPToken() && vaultInfo;

        return (
            <View testID={`${token.currency.id}`} style={[
                styles.currencyItem,
                ...(context?.fullPane ? [FULL_PANE_ROW] : []),
                { height: TokenItem.Height },
            ]}>
                <View style={[AppStyles.flex1, AppStyles.row, AppStyles.centerAligned]}>
                    <View style={styles.tokenAvatarContainer}>
                        <TokenAvatar
                            token={token}
                            // border
                            size={35}
                            badge={this.getTokenAvatarBadge}
                            saturate={saturate}
                        />
                    </View>
                    <View style={[AppStyles.column, AppStyles.centerContent, onHoldersPress && AppStyles.flexShrink1]}>
                        <View style={[AppStyles.row, AppStyles.centerAligned]}>
                            <Text
                                numberOfLines={1}
                                style={[styles.currencyLabel, AppStyles.flexShrink1]}
                                ellipsizeMode="middle"
                            >
                                {this.getDisplayCurrency()}
                                {
                                    token.isLiquidityPoolToken() && (
                                        <View style={styles.lpBadgeContainer}>
                                            <Badge
                                                label="LP"
                                                type={BadgeType.Planned}
                                                containerStyle={styles.lpBadge}
                                            />
                                        </View>
                                    )
                                }
                                {
                                    token.isExternalAsset() && (
                                        <View style={styles.lpBadgeContainer}>
                                            <Badge
                                                label={(
                                                    <Icon
                                                        name='IconXApp'
                                                        style={styles.externalAssetxApp}
                                                        size={22}
                                                    />
                                                )}
                                                type={BadgeType.Planned}
                                                containerStyle={[
                                                    styles.lpBadge,
                                                    styles.xAppBadge,
                                                ]}
                                            />
                                        </View>
                                    )
                                }
                                {
                                    isVaultShare ? (
                                        <View style={styles.lpBadgeContainer}>
                                            <Badge
                                                label="Vault"
                                                type={BadgeType.Planned}
                                                containerStyle={styles.lpBadge}
                                            />
                                        </View>
                                    ) : token?.isMPToken() && (
                                        <View style={styles.lpBadgeContainer}>
                                            <Badge
                                                label="MPT"
                                                type={BadgeType.Planned}
                                                containerStyle={styles.lpBadge}
                                            />
                                        </View>
                                    )
                                }
                            </Text>
                            {onHoldersPress && (
                                <Button
                                    roundedMini
                                    light
                                    numberOfLines={1}
                                    adjustsFontSizeToFit
                                    testID={`holders-button-${token.currency.currencyCode}`}
                                    label={Localize.t('asset.holders')}
                                    icon="IconProfile"
                                    iconSize={14}
                                    iconStyle={buyStyles.buyIcon}
                                    onPress={() => onHoldersPress(token)}
                                    style={[buyStyles.buyButton, styles.holdersButton]}
                                    textStyle={[buyStyles.buyButtonText, AppStyles.flexShrink1]}
                                />
                            )}
                        </View>
                        <Text numberOfLines={1} style={styles.issuerLabel}>
                            {token.getFormattedIssuer(selfIssued ? token.currency.issuer : undefined, 20, 12)}
                        </Text>
                    </View>
                </View>
                <View style={[
                    onHoldersPress ? styles.issuedBalance : styles.balanceContainer,
                    AppStyles.column,
                    AppStyles.rightAligned,
                    AppStyles.centerContent,
                    AppStyles.centerSelf,
                ]}>
                    {reorderEnabled ? this.renderReorderButtons() : this.renderBalance()}
                    {subPrice && !reorderEnabled && (
                        <AmountText
                            value={subPrice}
                            hideZero
                            prefix={
                                subPrice !== '' && subPrice !== '0' &&
                                <Text style={[
                                    styles.fiatValueAmount,
                                    styles.fiatValueAmountCurrency,
                                ]}>{subPrefix}</Text>
                            }
                            style={styles.fiatValueAmount}
                            toggleDisabled
                        />
                    )}
                </View>
            </View>
        );
    }
}

export default TokenItem;
