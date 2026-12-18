import { toLower, map, filter, sortBy, isEqual, has, findIndex } from 'lodash';
import React, { Component } from 'react';
import { InteractionManager, Platform, View, ViewStyle } from 'react-native';

import { AppScreens } from '@common/constants';

import { NormalizeCurrencyCode } from '@common/utils/monetary';

import { glassTabScrollPadding, tabListEndRoom } from '@common/helpers/glassTabBar';
import { Navigator } from '@common/helpers/navigator';

import { AccountRepository, CoreRepository, CurrencyRepository, TrustLineRepository } from '@store/repositories';
import { AccountModel, NetworkModel, TrustLineModel } from '@store/models';

import { InfoMessage, SortableFlatList, TouchableDebounce } from '@components/General';
import { ReorderableList } from '@components/General/ReorderableList';

import { AddTokenOverlayProps } from '@screens/Overlay/AddToken';
import { ExplainBalanceOverlayProps } from '@screens/Overlay/ExplainBalance';
import { Props as TokenSettingsOverlayProps } from '@screens/Overlay/TokenSettings/types';

import { TokenItem } from '@components/Modules/AssetsList/Tokens/TokenItem';
import { NativeItem } from '@components/Modules/AssetsList/Tokens/NativeItem';
import { ListHeader } from '@components/Modules/AssetsList/Tokens/ListHeader';
import { ListEmpty } from '@components/Modules/AssetsList/Tokens/ListEmpty';
import { FiltersType } from '@components/Modules/AssetsList/Tokens/ListFilter';
import {
    AppSizes,
    AppStyles,
} from '@theme/index';
import Localize from '@locale';
import { issuerDefaultRippleWarning } from '@common/utils/trustLineSide';
import NetworkService from '@services/NetworkService';
import NavigationService from '@services/NavigationService';
import {
    addTokenRouteNow, prefetchTokensXAppNetworks, tokensXAppAnswer, type AddTokenRoute,
} from '@services/tokensXApp';
import { ASSETS_CATEGORY } from '@screens/Overlay/SwitchAssetCategory/types';

import BigNumber from 'bignumber.js';
import { type XAppBrowserModalProps } from '@screens/Modal/XAppBrowser';
import { XAppOrigin } from '@common/libs/payload';
import { OptionsModalPresentationStyle, OptionsModalTransitionStyle } from 'react-native-navigation';
import { TokenAvatar } from '@components/Modules/TokenElement';
import AccountService from '@services/AccountService';
import { type IssuerHolders, HOLDER_LIST_LIMIT } from '@common/utils/issuerHolders';
import { homeTokenRows, isDisplayRow, reorderedPositions } from './holderRows';
import type { SendViewProps } from '@screens/Send';
import type { TokenHoldersProps } from '@screens/Overlay/TokenHolders';

/* Types ==================================================================== */
interface Props {
    style?: ViewStyle | ViewStyle[];
    account: AccountModel;
    discreetMode: boolean;
    spendable: boolean;
    experimentalUI?: boolean;
    onChangeCategoryPress: (selectedCategory?: ASSETS_CATEGORY) => void;
    network?: NetworkModel;
    addTokenPress?: () => void;
    hideTopElements: (toggle: boolean, onComplete?: () => void) => void;
    headerHidden?: boolean;
}

interface State {
    accountStateVersion: number;
    groups?: IssuerHolders;
    // an issuer's rows: a request to build them again (revision) and the request they are built for
    revision: number;
    builtRevision: number;
    lineWorthLoading?: boolean;
    account: AccountModel;
    tokens: TrustLineModel[];
    dataSource: TrustLineModel[];
    filters?: FiltersType;
    reorderEnabled: boolean;
    accWorthEnabled: boolean;
    assetPricesInList: boolean;
    tokenPrices: {
        totalValue: number;
        live: boolean;
        lineItems: {
            issuer: string;
            asset: string;
            value: number;
            rate: number;
            amount: number;
            isAMM: boolean;
        }[];
        rate: {
            code: string;
            rate: number;
            symbol: string;
            lastSync: number;
        };
    };
}

// The holder groups of the account. None for an account that issues nothing: its list is as before.
const holderGroups = (account: AccountModel, network: Props['network']) => {
    const groups = AccountService.getIssuerHolders(account.address, network);
    return groups?.size ? groups : undefined;
};

/* Component ==================================================================== */
class TokensList extends Component<Props, State> {
    private readonly dragSortableRef: React.RefObject<SortableFlatList>;
    // the "Add a token" button: the answer of the backend for one tap is awaited
    private addTokenRouteAsked = false;
    private unmounted = false;

    constructor(props: Props) {
        super(props);

        const { account } = props;
        const groups = holderGroups(account, props.network);
        const tokens = homeTokenRows(account.lines?.sorted([['order', false]]) ?? [], account.address, groups);

        const settings = CoreRepository.getSettings();

        const isValidNetwork = settings.network?.key === 'MAINNET' || settings.network?.key === 'XAHAU';
        const accWorthContext = !settings.discreetMode && isValidNetwork;

        this.state = {
            groups,
            revision: 0,
            builtRevision: 0,
            accountStateVersion: groups ? account.sequence : account.getStateVersion(),
            account,
            tokens,
            dataSource: tokens,
            filters: undefined,
            reorderEnabled: false,
            // eslint-disable-next-line react/no-unused-state
            lineWorthLoading: true,
            accWorthEnabled: settings.accountWorthActive && accWorthContext,
            assetPricesInList: settings.showPerAssetWorth && accWorthContext,
            tokenPrices: {
                totalValue: 0,
                live: false,
                lineItems: [],
                rate: {
                    code: '',
                    rate: 0,
                    symbol: '',
                    lastSync: 0,
                },
            },
        };
        
        this.dragSortableRef = React.createRef();
    }

    updateSettingsHandler = () => {
        const settings = CoreRepository.getSettings();
        // Todo: fetch new value
        const validContext = !settings.discreetMode && (
            settings.network?.key === 'MAINNET' ||
            settings.network?.key === 'XAHAU'
        );
        this.setState({
            accWorthEnabled: settings.accountWorthActive && validContext,
            assetPricesInList: settings.showPerAssetWorth && validContext,
        });
    };

    componentDidMount(): void {
        this.prefetchAddTokenRoute();

        AccountService.on('issuerHoldersUpdated', this.onHoldersUpdate);
        // listen for token updates
        // this is needed when a single token favorite status changed
        TrustLineRepository.on('trustLineUpdate', this.onTrustLineUpdate);
        // this is needed when using ResolveService to sync the currency details
        CurrencyRepository.on('currencyDetailsUpdate', this.onCurrencyDetailsUpdate);

        InteractionManager.runAfterInteractions(() => { 
            const settings = CoreRepository.getSettings();
            const validContext = !settings.discreetMode && (
                settings.network?.key === 'MAINNET' ||
                settings.network?.key === 'XAHAU'
            );
            this.setState({
                accWorthEnabled: settings.accountWorthActive && validContext,
            });
            CoreRepository.on('updateSettings', this.updateSettingsHandler);

            if (settings.filterHideZeroValue) {
                this.onFilterChange({
                    favorite: false,
                    hideZero: settings.filterHideZeroValue,
                    text: '',
                });
            }
        });
    }

    componentDidUpdate(prevProps: Props): void {
        const { network } = this.props;
        // another network can have the swap switch
        if (prevProps.network?.key !== network?.key) {
            this.prefetchAddTokenRoute();
        }
    }

    componentWillUnmount(): void {
        this.unmounted = true;
        AccountService.off('issuerHoldersUpdated', this.onHoldersUpdate);
        // remove trustLine update listener
        TrustLineRepository.off('trustLineUpdate', this.onTrustLineUpdate);
        // remove listener
        CurrencyRepository.off('currencyDetailsUpdate', this.onCurrencyDetailsUpdate);

        CoreRepository.off('updateSettings', this.updateSettingsHandler);
    }

    shouldComponentUpdate(nextProps: Props, nextState: State): boolean {
        const { discreetMode, spendable, experimentalUI, network, headerHidden } = this.props;
        const {
            dataSource,
            groups,
            builtRevision,
            accountStateVersion,
            reorderEnabled,
            filters,
            accWorthEnabled,
            assetPricesInList,
            tokenPrices,
        } = this.state;

        if (nextState && nextProps) {
            try {
                return (
                    !isEqual(nextState.tokenPrices, tokenPrices) ||
                    !isEqual(nextState.accWorthEnabled, accWorthEnabled) ||
                    !isEqual(nextState.assetPricesInList, assetPricesInList) ||
                    nextState.groups !== groups ||
                    nextState.builtRevision !== builtRevision ||
                    nextProps.headerHidden !== headerHidden ||
                    !isEqual(nextProps.spendable, spendable) ||
                    !isEqual(nextProps.network, network) ||
                    !isEqual(nextProps.discreetMode, discreetMode) ||
                    !isEqual(nextProps.experimentalUI, experimentalUI) ||
                    !isEqual(nextState.accountStateVersion, accountStateVersion) ||
                    !isEqual(nextState.reorderEnabled, reorderEnabled) ||
                    !isEqual(nextState.filters, filters) ||
                    !isEqual(map(nextState.dataSource, 'id').join(), map(dataSource, 'id').join())
                );
            } catch (e) {
                // console.log('error in shouldComponentUpdate', e);
                return false;
            }
        }

        // console.log('do not update because: ', nextState, nextProps);
        return false;
    }

    static getDerivedStateFromProps(nextProps: Props, prevState: State): Partial<State> | null {
        // on switch account or data update replace the dataSource and account
        // check if prev account is not valid anymore
        const groups = holderGroups(nextProps.account, nextProps.network);
        // The account sync publishes a new complete holder index with every line refresh.
        // Serializing thousands of hidden Realm objects here blocks every Home render.
        const accountStateVersion = groups ? nextProps.account.sequence : nextProps.account.getStateVersion();
        if (!prevState.account.isValid() || prevState.account.address !== nextProps.account.address ||
            groups !== prevState.groups || prevState.revision !== prevState.builtRevision ||
            !isEqual(accountStateVersion, prevState.accountStateVersion)) {
            // check if account switched then clear filter and reordering state
            let filtersState = {
                filters: prevState.filters,
                reorderEnabled: prevState.reorderEnabled,
            };
            if (
                (prevState.account.isValid() && !isEqual(nextProps.account.address, prevState.account.address)) ||
                !prevState.account.isValid()
            ) {
                const settings = CoreRepository.getSettings();

                filtersState = {
                    filters: settings.filterHideZeroValue ? {
                        favorite: false,
                        hideZero: settings.filterHideZeroValue,
                        text: '',
                    } : undefined,
                    reorderEnabled: false,
                };
            }

            // apply any filter if present
            const { filters, reorderEnabled } = filtersState;

            // update tokens and dataSource
            const tokens = homeTokenRows(nextProps.account.lines?.sorted([['order', false]]) ?? [],
                nextProps.account.address, groups);
            let dataSource = filters ? TokensList.getFilteredList(tokens, filters) : tokens;

            // if reorder already enabled, keep the sorting in the dataSource and update the list
            if (reorderEnabled) {
                dataSource = sortBy(dataSource, (o) => findIndex(prevState.dataSource, { id: o.id }));
            }

            return {
                groups,
                builtRevision: prevState.revision,
                accountStateVersion,
                account: nextProps.account,
                tokens,
                dataSource,
                ...filtersState,
            };
        }

        return null;
    }

    static getFilteredList = (tokens: TrustLineModel[] | undefined, filters: FiltersType): TrustLineModel[] => {
        if (!filters) {
            return tokens ?? [];
        }

        // destruct filter variables
        const { text, favorite, hideZero } = filters;

        // default dataSource
        let filtered = tokens;

        // filter base on filter text
        if (text) {
            const normalizedSearch = toLower(text);

            filtered = filter(filtered, (item: TrustLineModel) => {
                return (
                    toLower(item.currency.name).indexOf(normalizedSearch) > -1 ||
                    toLower(item.currency?.issuerName).indexOf(normalizedSearch) > -1 ||
                    toLower(NormalizeCurrencyCode(item.currency.currencyCode)).indexOf(normalizedSearch) > -1
                );
            });
        }

        // hide lines with zero balance
        if (hideZero) {
            filtered = filter(filtered, (item: TrustLineModel) => {
                return Number(item.balance) !== 0;
            });
        }

        // only show favorite lines
        if (favorite) {
            filtered = filter(filtered, { favorite: true });
        }

        return filtered ?? [];
    };

    onHoldersUpdate = (address: string) => {
        const { account } = this.props;
        // A new zero-balance holder can leave every stored field, including the version, unchanged.
        if (account.address === address) this.setState({});
    };

    // An issuer's list holds its rows (see homeTokenRows) and its version is the account sequence: build the rows
    // again, so that each row draws again with the new values.
    rebuildRows = () => {
        this.setState(({ revision }) => ({ revision: revision + 1 }));
    };

    onCurrencyDetailsUpdate = () => {
        // update the token list if any of token details changed
        const { groups } = this.state;
        if (groups) {
            this.rebuildRows();
        } else {
            this.forceUpdate();
        }
    };

    onTrustLineUpdate = (updatedToken: TrustLineModel, changes: Partial<TrustLineModel>) => {
        // update the token in the list if token favorite changed
        // An issuer: also for a change of the order (see rebuildRows). Each other account: as before.
        const { groups } = this.state;
        if (groups && (has(changes, 'favorite') || has(changes, 'order'))) {
            this.rebuildRows();
        } else if (has(changes, 'favorite')) {
            this.forceUpdate();
        }
    };

    /**
     * The list for the "Add a token" route is asked before the first tap, so that the tap does not wait. Only for
     * a list with the xApp route. The helper makes no request on a network without the swap switch, and at most
     * one per 5 minutes.
     */
    prefetchAddTokenRoute = () => {
        const { addTokenPress } = this.props;

        if (!addTokenPress) {
            return;
        }

        try {
            prefetchTokensXAppNetworks();
        } catch {
            // the tap asks
        }
    };

    // where the user is: the screen, and the modal and the overlay on top of it
    private place = () => {
        return {
            screen: NavigationService.getCurrentScreen(),
            modal: NavigationService.getCurrentModal(),
            overlay: NavigationService.getCurrentOverlay(),
        };
    };

    // Another screen, or a modal / overlay that came on top since then. One that went away does not count: the
    // filter panel closes after a tap on its "Add token" button.
    private leftSince = (before: ReturnType<TokensList['place']>): boolean => {
        const now = this.place();
        return (
            now.screen !== before.screen ||
            (!!now.modal && now.modal !== before.modal) ||
            (!!now.overlay && now.overlay !== before.overlay)
        );
    };

    /**
     * The "Add a token" button (list header, empty list, filter panel). The tokens xApp, when it can open on the
     * connected network (services/tokensXApp has the rule); else the "Add a token" panel of the app. The swap
     * switch of the network alone is not enough: on a network without the xApp the button ended on the stop
     * screen of the xApp.
     *
     * The route is known at once in all usual cases, and the screen opens in the tap, as before. Only on a
     * network with the swap switch, not the XRP Ledger main network, and with no answer of the backend yet, the
     * button waits a short time for that answer.
     */
    onTokenAddButtonPress = async () => {
        const { addTokenPress } = this.props;

        // a tap while the answer for the tap before is awaited opens nothing more
        if (this.addTokenRouteAsked) {
            return;
        }

        let toXApp = false;
        if (addTokenPress) {
            let route: AddTokenRoute;
            try {
                route = addTokenRouteNow();
            } catch {
                route = 'panel';
            }

            if (route === 'ask') {
                const goneAtTap = this.unmounted;
                const placeAtTap = this.place();

                this.addTokenRouteAsked = true;
                try {
                    toXApp = await tokensXAppAnswer();
                } catch {
                    toXApp = false;
                } finally {
                    this.addTokenRouteAsked = false;
                }

                // after the wait: the list is gone, or the user is at another place: open nothing
                if ((this.unmounted && !goneAtTap) || this.leftSince(placeAtTap)) {
                    return;
                }
            } else {
                toXApp = route === 'xapp';
            }
        }

        if (toXApp && addTokenPress) {
            addTokenPress();
            return;
        }

        const { account } = this.state;
        Navigator.showOverlay<AddTokenOverlayProps>(AppScreens.Overlay.AddToken, { account });
    };

    onTokenItemPress = (token: TrustLineModel) => {
        const { spendable } = this.props;
        const { account, groups, reorderEnabled } = this.state;

        // ignore if reordering is enabled
        if (!token || reorderEnabled || token?.id === 'native') {
            return;
        }

        if (token.isExternalAsset()) {
            try {
                const externalTokenInfo = JSON.parse(String(token.limit_peer).split('|')?.[1]);
                const identifier = externalTokenInfo?.xApp;
                const title = externalTokenInfo?.title || token.getFormattedCurrency();
                const subtitle = externalTokenInfo?.subtitle || token.currency.issuer;

                if (identifier && title && subtitle) {
                    Navigator.showModal<XAppBrowserModalProps>(
                        AppScreens.Modal.XAppBrowser,
                        {
                            identifier,
                            onClose: () => {
                                AccountService.updateAccountInfo(account.address);
                            },
                            // iOS page sheet is already below the status bar. Android full-screen
                            // xApps draw behind it, so keep the header's status-bar margin.
                            containerStyle: Platform.OS === 'android' ? undefined : { marginTop: 0 },
                            noSwitching: true,
                            altHeader: {
                                left: {
                                    // icon: 'IconChevronLeft',
                                    onPress: 'onClose',
                                    element: (
                                        <View>
                                            <TokenAvatar
                                                token={token}
                                                // border
                                                size={35}
                                            />
                                        </View>
                                    ),
                                },
                                center: {
                                    text: title,
                                    subtitle,
                                    // showNetworkLabel: true,
                                },
                                right: {
                                    onPress: 'onClose',
                                    icon: 'IconX',
                                    iconSize: 20,
                                },
                            },
                            origin: XAppOrigin.XUMM,
                            params: {
                                issuer: token.currency.issuer,
                                asset: token.currency.currencyCode,
                                action: 'SETTINGS',
                            },
                        },
                        {
                            modalTransitionStyle: OptionsModalTransitionStyle.coverVertical,
                            modalPresentationStyle: OptionsModalPresentationStyle.pageSheet,
                        },
                    );
                }
            } catch {
                // Ignore
            }

            return;
        }

        if (spendable) {
            Navigator.showOverlay<TokenSettingsOverlayProps>(
                AppScreens.Overlay.TokenSettings,
                {
                    token, account, displayOnly: isDisplayRow(token),
                    holderLinesBlock: groups?.get(token.currency.currencyCode)?.hasBlockedLine,
                    holderCount: token.obligation ? groups?.get(token.currency.currencyCode)?.count : undefined,
                },
                {
                    overlay: {
                        interceptTouchOutside: false,
                        //     ^^  Needed for tapping backdrop = close, uses onTouchStart={this.startTouch}
                    },
                },
            );
        }
    };

    /** The account settings, where an issuer turns on DefaultRipple (issue 725). */
    onIssuerSettingsPress = () => {
        const { account } = this.props;
        Navigator.push(AppScreens.Account.Edit.Settings, { account });
    };

    onHoldersPress = (token: TrustLineModel) => {
        const { discreetMode, network, spendable } = this.props;
        const { account, groups } = this.state;
        const { currencyCode } = token.currency;
        if (!groups?.get(currencyCode)?.lines.length) return;
        if (this.listTouchWasDrag()) return;
        const issuer = account.address;
        Navigator.showOverlay<TokenHoldersProps>(AppScreens.Overlay.TokenHolders, {
            title: token.getFormattedCurrency(),
            account, network, currency: currencyCode,
            discreetMode,
            onManage: spendable ? this.onTokenItemPress : undefined,
            onSend: spendable ? (to) => this.sendToHolder(issuer, network, currencyCode, to) : undefined,
        });
    };

    sendToHolder = (issuer: string, network: Props['network'], currency: string, to: string) => {
        // A sync or account switch can happen while the confirmation is open. Send normally falls
        // back to the first spendable account, which must never issue on behalf of another account.
        const settings = CoreRepository.getSettings();
        const { spendable } = this.props;
        const { tokens } = this.state;
        if (this.unmounted || !spendable || settings.account?.address !== issuer ||
            settings.network?.id?.toString() !== network?.id?.toString() ||
            !AccountRepository.getSpendableAccounts().some(item => item.address === issuer) ||
            !AccountService.getIssuerHolders(issuer, network)?.get(currency)?.lines.some(line => line.account === to)) {
            return;
        }

        // The peer row identifies the recipient. Only the issued total (including a zero total)
        // has the sending account as issuer and the original, unformatted ledger currency code.
        const token = tokens.find(item => item.isValid() && item.obligation &&
            item.currency.issuer === issuer && item.currency.currencyCode === currency);
        if (token) Navigator.push<SendViewProps>(AppScreens.Transaction.Payment, { token, scanResult: { to } });
    };

    /** A drag over a list that is too short to scroll is not a tap on a row or on a button of a row. */
    listTouchWasDrag = (): boolean => this.dragSortableRef.current?.wasDrag?.() === true;

    onNativeItemPress = () => {
        const { account } = this.state;
        if (this.listTouchWasDrag()) {
            return;
        }
        Navigator.showOverlay<ExplainBalanceOverlayProps>(AppScreens.Overlay.ExplainBalance, { account });
    };

    onCategoryChangePress = (selectedCategory?: ASSETS_CATEGORY) => {
        const { onChangeCategoryPress } = this.props;

        if (typeof onChangeCategoryPress === 'function') {
            onChangeCategoryPress(selectedCategory);
        }
    };

    toggleReordering = () => {
        const { tokens, reorderEnabled, filters } = this.state;

        // if we are enabling the re-ordering, we need to clear filters if any exist
        if (filters && (filters.text || filters.favorite || filters.hideZero)) {
            this.setState({
                dataSource: tokens,
                filters: undefined,
                reorderEnabled: !reorderEnabled,
            });
            return;
        }

        this.setState({
            reorderEnabled: !reorderEnabled,
        });
    };

    onTokenReorder = (data: Array<TrustLineModel>) => {
        this.setState({
            dataSource: data,
        });
    };

    onItemMoveTopPress = (token: TrustLineModel) => {
        const { dataSource } = this.state;

        // move the token to the top
        const sortedDataSource = sortBy(dataSource, ({ id }) => (id === token.id ? 0 : 1));

        // save the new order
        this.setState({
            dataSource: sortedDataSource,
        });
    };

    saveTokensOrder = () => {
        const { dataSource, account } = this.state;

        const stored = Array.from(account.lines?.sorted([['order', false]]) ?? []);
        for (const position of reorderedPositions(stored, dataSource)) {
            TrustLineRepository.update(position);
        }

        // toggle reordering
        this.toggleReordering();
    };

    onFilterChange = (filters?: FiltersType) => {
        const { tokens } = this.state;

        // return if no token
        if (tokens.length === 0) {
            return;
        }

        // if no filter is applied then return list
        if (!filters) {
            this.setState({
                dataSource: tokens,
                filters,
            });
            return;
        }

        // sort and update dataSource
        this.setState({
            dataSource: TokensList.getFilteredList(tokens, filters),
            filters,
        });
    };

    getTokenPrice = (tokenPrices: typeof this.state.tokenPrices, token: TrustLineModel | 'native') => {
        const { account } = this.state;

        // if (lineWorthLoading) {
        //     return '0';
        // }

        const i = token === 'native' ? {
            currency: {
                issuer: 'rrrrrrrrrrrrrrrrrrrrrrrhoLvTp',
                currencyCode: 'XRP',
            },
            balance: account.balance,
        } : token;

        const tokenValue = tokenPrices.lineItems
            .find((x) => {
                return x.issuer === i.currency.issuer && x.asset === i.currency.currencyCode;
            })?.rate;
        
        return tokenValue
            ? String(new BigNumber(tokenValue).multipliedBy(i.balance).decimalPlaces(2).toNumber())
            : '0';
    };

    renderItem = ({ item, index }: { item: TrustLineModel; index: number }) => {
        const { discreetMode, experimentalUI, network } = this.props;
        const {
            account,
            groups,
            reorderEnabled,
            assetPricesInList,
            tokenPrices,
        } = this.state;

        const asset = tokenPrices.rate.symbol && tokenPrices.rate.symbol !== ''
            ? `${tokenPrices.rate.symbol} `
            : '';
        
        if (item?.id === 'native') {
            return (
                <NativeItem
                    key={`nativeasset-${network?.key}`}
                    account={account}
                    amountInline={assetPricesInList}
                    discreetMode={discreetMode}
                    subPrice={assetPricesInList ? this.getTokenPrice(tokenPrices, 'native') : undefined}
                    subPrefix={asset}
                    reorderEnabled={reorderEnabled}
                    onPress={this.onNativeItemPress}
                />
            );
        }

        return (
            <TokenItem
                index={index}
                token={item}
                reorderEnabled={reorderEnabled}
                discreetMode={discreetMode}
                subPrice={assetPricesInList ? this.getTokenPrice(tokenPrices, item) : undefined}
                subPrefix={asset}
                saturate={experimentalUI}
                selfIssued={item.currency.issuer === account.address}
                onHoldersPress={!reorderEnabled && item.obligation &&
                    (groups?.get(item.currency.currencyCode)?.count ?? HOLDER_LIST_LIMIT) < HOLDER_LIST_LIMIT
                    ? this.onHoldersPress : undefined}
                onPress={this.onTokenItemPress}
                onMoveTopPress={this.onItemMoveTopPress}
            />
        );
    };

    renderEmptyList = () => {
        const { filters } = this.state;

        // return null if there is any filter active
        if (filters) {
            return null;
        }

        return <ListEmpty onTokenAddButtonPress={this.onTokenAddButtonPress} />;
    };

    keyExtractor = (item: TrustLineModel) => {
        return `token-${item.id}`;
    };

    hideTopElements = (state: boolean, onComplete?: () => void) => {
        const { hideTopElements } = this.props;
        hideTopElements(state, onComplete);
    };

    updateTokenPrices = (prices: typeof this.state.tokenPrices) => {
        if (typeof prices === 'object' && typeof prices?.totalValue === 'number') {
            this.setState({
                tokenPrices: prices,
            });
        }
    };

    updateLineWorthLoading = (loading: boolean) => {
        this.setState({
            // eslint-disable-next-line react/no-unused-state
            lineWorthLoading: loading,
        });
    };

    render() {
        const {
            account,
            style,
            spendable,
            discreetMode,
            experimentalUI,
            network,
            headerHidden,
        } = this.props;
        const {
            dataSource,
            reorderEnabled,
            filters,
            accWorthEnabled,
        } = this.state;

        return (
            <View key={`tokenlist-${!!accWorthEnabled}`} testID="token-list-container" style={style}>
                {/* issue 725: an issuer without DefaultRipple; never for an account that only holds. One short line: a
                    tap opens the account settings, where the full text and the switch are. */}
                {!reorderEnabled &&
                    issuerDefaultRippleWarning(
                        account.flags?.defaultRipple,
                        account.lines,
                    ) && (
                    <TouchableDebounce
                        testID="issuer-settings-button"
                        accessibilityRole="button"
                        onPress={this.onIssuerSettingsPress}
                    >
                        <InfoMessage
                            testID="issuer-default-ripple-warning"
                            type="warning"
                            flat
                            icon="IconInfo"
                            labelStyle={AppStyles.colorPrimary}
                            label={Localize.t('asset.issuerDefaultRippleOffShort')}
                        />
                    </TouchableDebounce>
                )}
                {!headerHidden && (
                    <ListHeader
                        reorderEnabled={reorderEnabled}
                        showTokenAddButton={spendable}
                        onReorderSavePress={this.saveTokensOrder}
                        onTokenAddPress={this.onTokenAddButtonPress}
                        onTitlePress={this.onCategoryChangePress}
                        hideTopElements={this.hideTopElements}
                        visible={!(typeof experimentalUI !== 'undefined' && !experimentalUI && AppSizes.scale(41))}
                        filters={filters}
                        onFilterChange={this.onFilterChange}
                        onReorderPress={this.toggleReordering}
                    />
                )}
                {/* { !reorderEnabled && (
                    <View style={{height: AppSizes.scale(41)}}>
                        <ListFilter
                            filters={filters}
                            visible={typeof experimentalUI !== 'undefined' && !experimentalUI}
                            onFilterChange={this.onFilterChange}
                            onReorderPress={this.toggleReordering}
                        />
                    </View>
                )} */}
                { reorderEnabled && (
                    <NativeItem
                        key={`nativeasset-${network?.key}`}
                        account={account}
                        network={network}
                        discreetMode={discreetMode}
                        reorderEnabled={reorderEnabled}
                        onPress={this.onNativeItemPress}
                    />
                )}
                {reorderEnabled ? (
                    <ReorderableList
                        key={`token-reorder-${account.address}-${network?.key ?? ''}`}
                        testID="token-reorder-scroll"
                        data={Array.from(dataSource).filter(token => token?.isValid() && !isDisplayRow(token))}
                        sortable
                        keyExtractor={this.keyExtractor}
                        renderItem={(item, index) => this.renderItem({ item, index })}
                        onPress={this.onTokenItemPress}
                        onReorder={this.onTokenReorder}
                        contentContainerStyle={{
                            paddingBottom: glassTabScrollPadding + AppSizes.safeAreaBottomInset + 16,
                        }}
                        emptyComponent={this.renderEmptyList()}
                    />
                ) : (
                    <SortableFlatList
                        key={`tokenlistflat-${accWorthEnabled ? 1 : 0}`}
                        ref={this.dragSortableRef}
                        itemHeight={TokenItem.Height}
                        separatorHeight={0}
                        topFade
                        updateTokenPrices={this.updateTokenPrices}
                        lineWorthLoading={this.updateLineWorthLoading}
                        accWorthEnabled={accWorthEnabled}
                        firstItemExtraHeight={reorderEnabled ? 0 : AppSizes.scale(12) + (accWorthEnabled ? 65 : 0)}
                        testID="token-list-scroll"
                        endInset={tabListEndRoom}
                        dataSource={[
                            ...(reorderEnabled ? [] : [{
                                id: 'native',
                                currency: {
                                    issuer: '',
                                },
                                getFormattedCurrency: () => NetworkService.getNativeAsset(),
                                isLiquidityPoolToken: () => false,
                                isMPToken: () => false,
                                getFormattedIssuer: () => '',
                                getLpAssetPair: () => [],
                            }]),
                            ...dataSource,
                        ]}
                        renderItem={this.renderItem}
                        renderEmptyList={this.renderEmptyList}
                        onItemPress={this.onTokenItemPress}
                        keyExtractor={this.keyExtractor}
                        onDataChange={this.onTokenReorder}
                        sortable={false}
                    />
                )}
            </View>
        );
    }
}

export default TokensList;
