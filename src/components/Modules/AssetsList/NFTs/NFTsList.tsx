import Fuse from 'fuse.js';
import { flatMap, isEmpty } from 'lodash';

import React, { Component } from 'react';
import { FlatList, InteractionManager, LayoutChangeEvent, RefreshControl, View, ViewStyle } from 'react-native';

import { glassTabScrollPadding } from '@common/helpers/glassTabBar';
import { Navigator } from '@common/helpers/navigator';
import { AppScreens } from '@common/constants';
import { Toast } from '@common/helpers/interface';

import { TransactionTypes } from '@common/libs/ledger/types/enums';

import { AccountModel, NetworkModel } from '@store/models';

import BackendService from '@services/BackendService';
import AccountService from '@services/AccountService';
import LedgerService from '@services/LedgerService';
import StyleService from '@services/StyleService';
import NetworkService from '@services/NetworkService';

import { LoadingIndicator, SearchBar } from '@components/General';

import { ListHeader } from '@components/Modules/AssetsList/NFTs/ListHeader';
import { NFTData, ListItem } from '@components/Modules/AssetsList/NFTs/ListItem';
import { GridItem } from '@components/Modules/AssetsList/NFTs/GridItem';
import { ListEmpty } from '@components/Modules/AssetsList/NFTs/ListEmpty';

import Localize from '@locale';

import { Props as NFTActionsOverlayProps } from '@screens/Overlay/NFTActions/types';

import { AppSizes } from '@theme';
import styles from './styles';
import { ASSETS_CATEGORY } from '@screens/Overlay/SwitchAssetCategory/types';
import {
    GRID_GAP,
    NFTViewMode,
    getNFTViewMode,
    nftGridColumns,
    nftGridTileSize,
    setNFTViewMode,
    showNFTViewToggle,
} from './viewMode';

/* Types ==================================================================== */
interface Props {
    style?: ViewStyle | ViewStyle[];
    account: AccountModel;
    discreetMode: boolean;
    spendable: boolean;
    network?: NetworkModel;
    onChangeCategoryPress: (selectedCategory?: ASSETS_CATEGORY) => void;
}

interface State {
    nfts: NFTData[];
    dataSource: NFTData[];
    filterText?: string;
    isLoading: boolean;
    isRefreshing: boolean;
    /** list or grid (issue 829): the choice of the running app */
    viewMode: NFTViewMode;
    /** the width of the list on screen: the width of the layout of the app */
    listWidth: number;
}

/* Component ==================================================================== */
class NFTsList extends Component<Props, State> {
    private readonly searchInputRef: React.RefObject<SearchBar>;

    constructor(props: Props) {
        super(props);

        this.state = {
            nfts: [],
            dataSource: [],
            filterText: undefined,
            isLoading: true,
            isRefreshing: false,
            viewMode: getNFTViewMode(),
            listWidth: AppSizes.screen.uncorrectedWidth,
        };

        this.searchInputRef = React.createRef();
    }

    componentDidMount() {
        // fetch NFTokens
        InteractionManager.runAfterInteractions(this.fetchAccountNFTs);

        // list of ledger transaction
        AccountService.on('transaction', this.onTransactionReceived);

        // listen for network switch
        NetworkService.on('networkChange', this.onNetworkChange);
    }

    componentWillUnmount() {
        // remove listeners
        AccountService.off('transaction', this.onTransactionReceived);
        NetworkService.off('networkChange', this.onNetworkChange);
    }

    onNetworkChange = () => {
        InteractionManager.runAfterInteractions(this.fetchAccountNFTs);
    };

    onTransactionReceived = (transaction: any, effectedAccounts: Array<string>) => {
        const { account } = this.props;

        // update the list if we received one of the transactions associated with NFTs including NFToken and URIToken
        if (account?.isValid() && effectedAccounts.includes(account.address)) {
            const { TransactionType } = transaction;
            if (
                [
                    TransactionTypes.NFTokenMint,
                    TransactionTypes.NFTokenModify,
                    TransactionTypes.NFTokenBurn,
                    TransactionTypes.NFTokenCreateOffer,
                    TransactionTypes.NFTokenAcceptOffer,
                    TransactionTypes.NFTokenCancelOffer,
                    TransactionTypes.URITokenMint,
                    TransactionTypes.URITokenBurn,
                    TransactionTypes.URITokenCreateSellOffer,
                    TransactionTypes.URITokenCancelSellOffer,
                    TransactionTypes.URITokenBuy,
                    // a Remit can move a URIToken to or from the account (issue 829: "Send")
                    TransactionTypes.Remit,
                ].includes(TransactionType)
            ) {
                this.fetchAccountNFTs();
            }
        }
    };

    fetchAccountNFTs = async (isRefreshing = false) => {
        const { account } = this.props;

        this.setState({
            [isRefreshing ? 'isRefreshing' : 'isLoading']: true,
        } as unknown as Pick<State, keyof State>);

        let nftIds: string[] | undefined;

        // fetch account NFTokens from ledger
        await LedgerService.getAccountNFTs(account.address)
            .then((items) => {
                nftIds = items.map((item) => ('NFTokenID' in item ? item.NFTokenID : item.index));
            })
            .catch(() => {
                Toast(Localize.t('account.unableToFetchAccountNFTokens'));
            });

        // an error happened
        if (typeof nftIds === 'undefined') {
            return;
        }

        // temporary set the list as we are fetching the details we can show a placeholder
        const tempNFTokens = flatMap(nftIds, (n) => {
            return { token: n };
        });

        this.setState({
            nfts: tempNFTokens,
            dataSource: tempNFTokens,
            [isRefreshing ? 'isRefreshing' : 'isLoading']: false,
        } as unknown as Pick<State, keyof State>);

        // account doesn't have any token
        if (isEmpty(nftIds)) {
            return;
        }

        // load the token details from backend and update the list
        BackendService.getNFTDetails(account.address, nftIds)
            .then((resp) => {
                const dataSource = [];
                for (const id of nftIds!) {
                    const details = resp?.tokenData[id];
                    dataSource.push({
                        token: id,
                        issuer: details?.issuer ?? '',
                        name: details?.name ?? '',
                        image: details?.image ?? '',
                    });
                }

                this.setState({
                    nfts: dataSource,
                    dataSource,
                });
            })
            .catch(() => {
                // ignore
            });
    };

    onRefresh = () => {
        this.fetchAccountNFTs(true);
    };

    onCategoryChangePress = (selectedCategory?: ASSETS_CATEGORY) => {
        const { onChangeCategoryPress } = this.props;

        if (typeof onChangeCategoryPress === 'function') {
            onChangeCategoryPress(selectedCategory);
        }
    };

    onSearchClearButtonPress = () => {
        if (this.searchInputRef.current) {
            this.searchInputRef.current.blur();
        }
    };

    onFilterTextChange = (filterText: string) => {
        this.setState(
            {
                filterText,
            },
            this.onFilterChange,
        );
    };

    onFilterChange = () => {
        const { filterText, nfts } = this.state;

        if (!filterText) {
            this.setState({
                dataSource: nfts,
            });
            return;
        }

        const tokensFilter = new Fuse(nfts, {
            keys: ['issuer', 'name', 'token'],
            shouldSort: false,
            includeScore: false,
        });

        const newDataSource = flatMap(tokensFilter.search(filterText), 'item') as any;

        this.setState({
            dataSource: newDataSource,
        });
    };

    /** A tap on an NFT, in the list and in the grid: the dialog with what the user can do with it. */
    onNFTItemPress = (item: NFTData) => {
        const { account } = this.props;

        if (!account?.isValid()) {
            return;
        }

        Navigator.showOverlay<NFTActionsOverlayProps>(AppScreens.Overlay.NFTActions, {
            account,
            nft: item,
        });
    };

    onViewModeChange = (viewMode: NFTViewMode) => {
        // for the lists that come after this one, as long as the app runs
        setNFTViewMode(viewMode);
        this.setState({ viewMode });
    };

    onLayout = (event: LayoutChangeEvent) => {
        const { listWidth } = this.state;
        const { width } = event.nativeEvent.layout;

        if (width > 0 && Math.abs(width - listWidth) >= 1) {
            this.setState({ listWidth: width });
        }
    };

    /** The grid: the tiles in a row and the side of a tile, for the width of the list. */
    getGrid = () => {
        const { listWidth } = this.state;

        const columns = nftGridColumns(listWidth);
        return { columns, size: nftGridTileSize(listWidth, columns, AppSizes.paddingSml) };
    };

    renderItem = ({ item, index }: { item: NFTData; index: number }) => {
        const { discreetMode } = this.props;
        const { nfts } = this.state;

        const { token, name, image, issuer } = item;

        return (
            <ListItem
                index={index}
                token={token}
                name={name}
                image={image}
                issuer={issuer}
                discreetMode={discreetMode}
                totalTokens={nfts.length}
                onPress={this.onNFTItemPress}
            />
        );
    };

    renderGridItem = ({ item }: { item: NFTData }) => {
        const { columns, size } = this.getGrid();
        const { token, name, image, issuer } = item;

        return (
            <View style={styles.gridCell}>
                <GridItem
                    token={token}
                    name={name}
                    image={image}
                    issuer={issuer}
                    size={size}
                    columns={columns}
                    onPress={this.onNFTItemPress}
                />
            </View>
        );
    };

    /** The rows of the grid have one height: the list knows where a row is without a measurement. */
    getGridItemLayout = (_data: unknown, rowIndex: number) => {
        const length = this.getGrid().size + GRID_GAP;

        return { length, offset: length * rowIndex, index: rowIndex };
    };

    renderEmptyList = () => {
        const { isLoading } = this.state;

        if (isLoading) {
            return <LoadingIndicator style={styles.loadingContainer} />;
        }

        return <ListEmpty />;
    };

    keyExtractor = (item: NFTData) => {
        return `nfToken-${item.token}`;
    };

    render() {
        const { style } = this.props;
        const { nfts, dataSource, isRefreshing, viewMode } = this.state;

        const grid = viewMode === 'grid' && showNFTViewToggle(nfts.length);
        const { columns } = this.getGrid();
        const bottomPadding = glassTabScrollPadding > 0 ? { paddingBottom: glassTabScrollPadding } : undefined;

        return (
            <View testID="nft-list-container" style={style} onLayout={this.onLayout}>
                <ListHeader
                    onTitlePress={this.onCategoryChangePress}
                    showViewToggle={showNFTViewToggle(nfts.length)}
                    viewMode={viewMode}
                    onViewModeChange={this.onViewModeChange}
                />
                <SearchBar
                    ref={this.searchInputRef}
                    height={AppSizes.heightPercentageToDP(4.5)}
                    onChangeText={this.onFilterTextChange}
                    onClearButtonPress={this.onSearchClearButtonPress}
                    placeholder={Localize.t('global.filter')}
                    containerStyle={styles.searchBarContainer}
                    inputStyle={styles.searchBarInput}
                    iconStyle={styles.searchBarIcon}
                    clearButtonVisibility="focus"
                    iconSize={15}
                    border
                />
                {grid ? (
                    <FlatList
                        // another count of columns is another list for React Native
                        key={`nft-grid-${columns}`}
                        testID="nft-grid"
                        data={dataSource}
                        numColumns={columns}
                        renderItem={this.renderGridItem}
                        getItemLayout={this.getGridItemLayout}
                        ListEmptyComponent={this.renderEmptyList}
                        keyExtractor={this.keyExtractor}
                        columnWrapperStyle={styles.gridRow}
                        contentContainerStyle={bottomPadding}
                        indicatorStyle={StyleService.isDarkMode() ? 'white' : 'default'}
                        refreshControl={
                            <RefreshControl
                                refreshing={isRefreshing}
                                onRefresh={this.onRefresh}
                                tintColor={StyleService.value('$contrast')}
                            />
                        }
                    />
                ) : (
                    <FlatList
                        key="nft-list"
                        testID="nft-list"
                        data={dataSource}
                        renderItem={this.renderItem}
                        ListEmptyComponent={this.renderEmptyList}
                        keyExtractor={this.keyExtractor}
                        contentContainerStyle={bottomPadding}
                        indicatorStyle={StyleService.isDarkMode() ? 'white' : 'default'}
                        refreshControl={
                            <RefreshControl
                                refreshing={isRefreshing}
                                onRefresh={this.onRefresh}
                                tintColor={StyleService.value('$contrast')}
                            />
                        }
                    />
                )}
            </View>
        );
    }
}

export default NFTsList;
