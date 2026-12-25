/**
 * Events Screen
 */
import Fuse from 'fuse.js';
import moment from 'moment-timezone';
import { has, filter, flatMap, groupBy, isEmpty, isEqual, map, orderBy, uniqBy } from 'lodash';
import React, { Component } from 'react';
import { Image, ImageBackground, InteractionManager, Text, View } from 'react-native';

import { Navigation, EventSubscription } from 'react-native-navigation';

import { AccountRepository, CoreRepository } from '@store/repositories';
import { AccountModel, CoreModel } from '@store/models';

// Constants/Helpers
import AppConfig from '@common/constants/config';
import { AppScreens } from '@common/constants';
import { glassTabBarHeight } from '@common/helpers/glassTabBar';
import { Toast } from '@common/helpers/interface';
import { Navigator } from '@common/helpers/navigator';
import { requestAssetsCategory } from '@common/helpers/assetsCategoryRequest';
import { NFTKind, nftKindOfNetwork } from '@common/utils/nft';

// Parses
import type { AccountTxTransaction } from '@common/libs/ledger/types/methods/accountTx';
import { LedgerObjectFactory, TransactionFactory } from '@common/libs/ledger/factory';
import { TransactionTypes, LedgerEntryTypes } from '@common/libs/ledger/types/enums';
import { NFTokenOffer } from '@common/libs/ledger/objects';
import { Payload } from '@common/libs/payload';

import { LedgerObjects } from '@common/libs/ledger/objects/types';
import { LedgerMarker } from '@common/libs/ledger/types/common';
import { Transactions } from '@common/libs/ledger/transactions/types';
import { LedgerEntry, MPToken as MPTokenEntry } from '@common/libs/ledger/types/ledger';

import { MixingTypes } from '@common/libs/ledger/mixin/types';
import { FilterProps } from '@screens/Modal/FilterEvents/EventsFilterModal';

import ResolverService from '@services/ResolverService';
import NetworkService from '@services/NetworkService';

import {
    AccountService,
    AppService,
    BackendService,
    LedgerService,
    PushNotificationsService,
    StyleService,
} from '@services';
import { AppStateStatus } from '@services/AppService';

import { Spacer, Button, Header, SearchBar, SegmentButtons } from '@components/General';
import { EventsFilterChip, EventsList } from '@components/Modules';

import Localize from '@locale';

import { AccountAddViewProps } from '@screens/Account/Add';
import { EventsFilterModalProps } from '@screens/Modal/FilterEvents';

import { DataSourceItem, RowItemType } from '@components/Modules/EventsList/EventsList';

import { ASSETS_CATEGORY } from '@screens/Overlay/SwitchAssetCategory/types';

import { AppSizes, AppStyles } from '@theme';
import styles from './styles';
import OwnedNFTsBlock from './OwnedNFTsBlock';
import { isRegularKeyForDestination, shouldLookupAdvisorySender } from './shouldHideAdvisoryEvent';
import { shouldFetchNextEventPage } from './loadMoreGuard';

/* types ==================================================================== */
export interface Props {
    timestamp?: number;
}

export interface State {
    isLoading: boolean;
    isLoadingMore: boolean;
    isLoadingMoreDebounced: boolean;
    canLoadMore: boolean;
    searchText?: string;
    filters?: FilterProps;
    activeSection: EventSections;
    lastMarker?: LedgerMarker;
    account: AccountModel;
    transactions: Array<Transactions>;
    hideAdvisoryTransactions: boolean;
    hideServiceFeeTransactions: boolean;
    plannedTransactions: Array<LedgerObjects>;
    pendingRequests: Array<Payload | NFTokenOffer>;
    dataSource: Array<DataSourceItem>;
    isFiltering: boolean;
    /** issue 829: the NFTs of the account, for the block on the "Owned" tab; undefined: not known */
    ownedNFTs?: { account: string; count: number; more: boolean; kind: NFTKind };
}

/** The count of the NFTs for the "Owned" tab, with the network that gave it. */
type OwnedNFTsAnswer = { networkKey: string; ownedNFTs: State['ownedNFTs'] };

/** How long the list of the "Owned" tab waits for the count of the NFTs, so the two come together. */
const OWNED_NFTS_WAIT_MS = 1000;

enum EventSections {
    ALL = 'ALL',
    PLANNED = 'PLANNED',
    REQUESTS = 'REQUESTS',
    OWNED = 'OWNED',
    AUTHORISATIONS = 'AUTHORISATIONS',
}

enum DataSourceType {
    PLANNED_TRANSACTIONS = 'PLANNED_TRANSACTIONS',
    TRANSACTIONS = 'TRANSACTIONS',
    PENDING_REQUESTS = 'PENDING_REQUESTS',
    OWNED_OBJECTS = 'OWNED_OBJECTS',
}

/* Cache ==================================================================== */

const EventCache = new Map<string, Promise<any>>();

// Cache the pending lookup too, so rows on the same page do not all fetch it.
const getEventLedgerData = (request: { command: string; ledger_index?: number | string; mpt_issuance?: string }) => {
    const network = NetworkService.getNetwork();
    const key = JSON.stringify([network.id?.toString() || network.key, NetworkService.getConnectedEndpoint(),
        request.command, request.ledger_index, request.mpt_issuance]);
    const cached = EventCache.get(key);
    if (cached) return cached;
    const lookup = LedgerService.getLedgerEntry(request).then((response) => {
        if (!response || typeof response !== 'object' || 'error' in response) EventCache.delete(key);
        return response;
    }).catch((error) => {
        EventCache.delete(key);
        throw error;
    });
    EventCache.set(key, lookup);
    return lookup;
};

/* Component ==================================================================== */
class EventsView extends Component<Props, State> {
    static screenName = AppScreens.TabBar.Events;

    private forceReload: boolean;
    private isScreenVisible: boolean;
    private navigationListener: EventSubscription | undefined;
    private isLoadingMoreDebouncedTimer?: ReturnType<typeof setTimeout>;
    private segmentButtons = React.createRef<SegmentButtons>();

    static options() {
        return {
            topBar: {
                visible: false,
            },
        };
    }

    constructor(props: Props) {
        super(props);

        const {
            hideAdvisoryTransactions,
            hideServiceFeeTransactions,
        } = CoreRepository.getSettings();

        this.state = {
            isFiltering: false,
            isLoading: false,
            isLoadingMore: false,
            isLoadingMoreDebounced: false,
            canLoadMore: true,
            searchText: undefined,
            filters: undefined,
            activeSection: EventSections.ALL,
            lastMarker: undefined,
            account: CoreRepository.getDefaultAccount(),
            hideAdvisoryTransactions,
            hideServiceFeeTransactions,
            transactions: [],
            pendingRequests: [],
            plannedTransactions: [],
            dataSource: [],
        };

        this.forceReload = false;
        this.isScreenVisible = false;
    }

    shouldComponentUpdate(nextProps: Props, nextState: State) {
        const {
            dataSource,
            account,
            isLoading,
            canLoadMore,
            isLoadingMore,
            isLoadingMoreDebounced,
            filters,
            activeSection,
            plannedTransactions,
            ownedNFTs,
        } = this.state;
        const { timestamp } = this.props;

        return (
            !isEqual(nextState.ownedNFTs, ownedNFTs) ||
            !isEqual(nextState.dataSource, dataSource) ||
            !isEqual(nextState.isLoading, isLoading) ||
            !isEqual(nextState.isLoadingMore, isLoadingMore) ||
            !isEqual(nextState.isLoadingMoreDebounced, isLoadingMoreDebounced) ||
            !isEqual(nextState.canLoadMore, canLoadMore) ||
            nextState.account !== account ||
            nextState.activeSection !== activeSection ||
            this.hasAuthorisations(nextState.plannedTransactions) !== this.hasAuthorisations(plannedTransactions) ||
            !isEqual(nextState.filters, filters) ||
            !isEqual(nextProps.timestamp, timestamp)
        );
    }

    componentDidAppear() {
        // keep track of screen visibility

        // console.log('appeared')
        this.isScreenVisible = true;
        this.segmentButtons.current?.revealActive();

        // check if we need to reload the screen
        if (this.forceReload) {
            // console.log('reloading')
            // set the flag to false
            this.forceReload = false;

            // reload the state
            this.reloadState();
        }
    }

    componentDidDisappear() {
        // keep track of screen visibility
        this.isScreenVisible = false;
        this.setState({
            isLoading: false,
        });
    }

    componentDidMount() {
        // componentDidDisappear event
        this.navigationListener = Navigation.events().bindComponent(this);

        // add listener for default account change
        CoreRepository.on('updateSettings', this.onCoreSettingsUpdate);
        // update list on transaction received
        AccountService.on('transaction', this.onTransactionReceived);
        // update list on sign request received
        PushNotificationsService.on('signRequestUpdate', this.onSignRequestReceived);
        // update the payload list when coming from background
        AppService.on('appStateChange', this.onAppStateChange);

        // update data source after component mount
        InteractionManager.runAfterInteractions(this.updateDataSource);
    }

    componentWillUnmount() {
        // remove listeners
        CoreRepository.off('updateSettings', this.onCoreSettingsUpdate);
        AccountService.off('transaction', this.onTransactionReceived);
        PushNotificationsService.off('signRequestUpdate', this.onSignRequestReceived);
        AppService.off('appStateChange', this.onAppStateChange);

        if (this.navigationListener) {
            this.navigationListener.remove();
        }
    }

    reloadState = () => {
        // reset everything and load transaction
        this.setState(
            {
                account: CoreRepository.getDefaultAccount(),
                dataSource: [],
                transactions: [],
                plannedTransactions: [],
                lastMarker: undefined,
                canLoadMore: true,
                isLoading: true,
                ownedNFTs: undefined,
            },
            this.updateDataSource,
        );
    };

    /**
     * The count of the NFTs of the account for the block on the "Owned" tab (issue 829): one request to
     * the ledger. An answer for another account or network than the one on screen now is dropped.
     */
    loadOwnedNFTs = (): Promise<OwnedNFTsAnswer | undefined> => {
        const { account } = this.state;

        if (!account?.isValid()) {
            return Promise.resolve(undefined);
        }

        const { address } = account;
        const network = NetworkService.getNetwork();
        const kind = nftKindOfNetwork(network);

        return LedgerService.getAccountNFTCount(address)
            .then((result) => ({
                networkKey: network.key,
                ownedNFTs: result ? { account: address, kind, ...result } : undefined,
            }))
            .catch(() => {
                // not known: no block
                return undefined;
            });
    };

    /** The answer is for the account and the network that are on the screen now. */
    isOwnedNFTsAnswerCurrent = (answer: OwnedNFTsAnswer, address: string): boolean => {
        const { account: current } = this.state;

        const sameAccount = !!current?.isValid() && current.address === address;

        return sameAccount && NetworkService.getNetwork()?.key === answer.networkKey;
    };

    /** To the NFTs of the account on Home. */
    onOwnedNFTsPress = () => {
        requestAssetsCategory(ASSETS_CATEGORY.NFTs);
        Navigator.navigateToTab('Home');
    };

    onCoreSettingsUpdate = (_coreSettings: CoreModel, changes: Partial<CoreModel>) => {
        // force reload existing list if show/hide spam tx
        if (has(changes, 'hideAdvisoryTransactions')) {
            this.setState({ hideAdvisoryTransactions: !!changes.hideAdvisoryTransactions }, () => {
                this.forceReload = true;
            });
        }
        if (has(changes, 'hideServiceFeeTransactions')) {
            this.setState({ hideServiceFeeTransactions: !!changes.hideServiceFeeTransactions }, () => {
                this.forceReload = true;
            });
        }
        // force reload if network or default account changed
        if (has(changes, 'network') || has(changes, 'account')) {
            this.forceReload = true;

            // in some cases account can be switched when event list is visible,
            // we need to force reload without relying on componentDidAppear event
            if (this.isScreenVisible) {
                InteractionManager.runAfterInteractions(this.reloadState);
            }
        }
    };

    onSignRequestReceived = () => {
        const { account, activeSection } = this.state;

        if (account?.isValid() && (activeSection === EventSections.ALL || activeSection === EventSections.REQUESTS)) {
            this.updateDataSource([DataSourceType.PENDING_REQUESTS]);
        }
    };

    onTransactionReceived = (_transaction: any, effectedAccounts: Array<string>) => {
        const { account } = this.state;

        if (account?.isValid()) {
            if (effectedAccounts.includes(account.address)) {
                setTimeout(() => {
                    this.updateDataSource([DataSourceType.TRANSACTIONS, DataSourceType.PLANNED_TRANSACTIONS]);
                }, 500); // Wait for node to have it
            }
        }
    };

    onAppStateChange = (status: AppStateStatus, prevStatus: AppStateStatus) => {
        if (
            status === AppStateStatus.Active &&
            [AppStateStatus.Background, AppStateStatus.Inactive].includes(prevStatus)
        ) {
            // console.log('appstate change', status)
            this.updateDataSource();
            this.onSignRequestReceived();
        }
    };

    formatDate = (date: string) => {
        const momentDate = moment(date);
        const reference = moment();

        if (momentDate.isValid()) {
            if (momentDate.isSame(reference, 'day')) {
                return Localize.t('global.today');
            }
            if (momentDate.isSame(reference.subtract(1, 'days'), 'day')) {
                return Localize.t('global.yesterday');
            }

            // same year, don't show year
            if (momentDate.isSame(reference, 'year')) {
                return momentDate.format('DD MMM');
            }

            return momentDate.format('DD MMM, Y');
        }

        return 'N/A';
    };

    enrichIncompleteObjects = async (r: LedgerEntry[] = []) => {
        if (r?.[0]) {
            await Promise.all(r.map(async (___na, ri) => {
                if (r[ri]?.LedgerEntryType === 'Credential') {
                    if (r[ri]?.PreviousTxnLgrSeq) {
                        try {
                            const o = await getEventLedgerData({
                                command: 'ledger',
                                ledger_index: r[ri].PreviousTxnLgrSeq,
                            });
                            const { close_time_iso } = (o as any)?.ledger || {};
                            Object.assign(r[ri], {
                                Date: close_time_iso,
                            });
                        } catch (e) {
                            // console.log('Error fetching Credential data', e);
                        }
                    }
                }

                if (r[ri]?.LedgerEntryType === 'MPToken') {
                    try {
                        const [issuance, ledger] = await Promise.all([
                            getEventLedgerData({
                                command: 'ledger_entry',
                                ledger_index: 'validated',
                                mpt_issuance: (r[ri] as MPTokenEntry)?.MPTokenIssuanceID,
                            }),
                            getEventLedgerData({
                                command: 'ledger',
                                ledger_index: r[ri].PreviousTxnLgrSeq,
                            }),
                        ]);

                        const { close_time_iso } = (ledger as any)?.ledger || {};
                        if (close_time_iso) {
                            // console.log('__ledger', ledger)
                            Object.assign(r[ri], {
                                Date: close_time_iso,
                            });
                        }

                        if (issuance && (issuance as any)?.node) {
                            // console.log('__issuance', issuance)
                            const _MPTokenIssuanceID = (issuance as any)?.node || {};
                            if (_MPTokenIssuanceID) {
                                Object.assign(r[ri], {
                                    _MPTokenIssuanceID,
                                });
                            }
                        }
                    } catch (e) {
                        // console.log('__Error fetching MPToken data', e);
                    }
                }

                return r[ri];
            }));
        }

        return r;
    };

    fetchPlannedObjects = async (
        account: string,
        type: string,
        marker?: string,
        combined = [] as LedgerEntry[],
    ): Promise<LedgerEntry[]> => {
        return LedgerService.getAccountObjects(account, { type, marker }).then(async (resp) => {
            // account is not found
            if ('error' in resp) {
                return [];
            }

            const { account_objects, marker: _marker } = resp;

            if (_marker && _marker !== marker) {
                return this.fetchPlannedObjects(account, type, _marker, account_objects.concat(combined));
            }

            return account_objects.concat(combined);
        }).then(this.enrichIncompleteObjects);
    };

    loadPlannedTransactions = () => {
        const { account } = this.state;

        // eslint-disable-next-line no-async-promise-executor
        return new Promise(async (resolve) => {
            // return if no account exist
            if (!account) {
                resolve([]);
                return;
            }

            // OLD SLOW!!
            // account objects we are interested in
            // const objectTypes = ['check', 'escrow', 'offer', 'nft_offer', 'ticket', 'payment_channel'];
            // let objects = [] as LedgerEntry[];
            // objectTypes
            //     .reduce(async (accumulator, type) => {
            //         return accumulator.then(async () => {
            //             return this.fetchPlannedObjects(account.address, type).then((res) => {
            //                 if (res) {
            //                     objects = [...objects, ...res];
            //                 } else {
            //                     objects = [...objects];
            //                 }
            //             });
            //         });
            //     }, Promise.resolve())
            //     .then(() => {
            //         const parsedList = objects
            //             .map(LedgerObjectFactory.fromLedger)
            //             .flat()
            //             .filter((item): item is LedgerObjects => item !== undefined);

            //         this.setState({ plannedTransactions: parsedList }, () => {
            //             resolve(parsedList);
            //         });
            //     })
            //     .catch(() => {
            //         Toast(Localize.t('events.canNotFetchTransactions'));
            //         resolve([]);
            //     });

            // NEW FAST parallel
            const objectTypes = [
                'check',
                'escrow',
                'offer',
                'nft_offer',
                'ticket',
                'payment_channel',
                'delegate',
                'mptoken',
                'permissioned_domain',
                'deposit_preauth',
                'mpt_issuance',
                'credential',
                'cron',
                'vault',
                'loan_broker',
                'loan',
            ];

            // Create an array of promises, one for each object type
            const fetchPromises = objectTypes.map(async (type) => {
                const res = await this.fetchPlannedObjects(account.address, type);
                return res || [];
            });
            
            // Execute all promises in parallel
            Promise.all(fetchPromises)
                .then((results) => {
                    // Flatten the results array and remove any undefined entries
                    const objects = results.flat();
                    
                    const parsedList = objects
                        .map(LedgerObjectFactory.fromLedger)
                        .flat()
                        .filter((item): item is LedgerObjects => item !== undefined);
                                
                    this.setState({ plannedTransactions: parsedList }, () => {
                        resolve(parsedList);
                    });
                })
                .catch(() => {
                    Toast(Localize.t('events.canNotFetchTransactions'));
                    resolve([]);
                });
        });
    };

    loadPendingRequests = () => {
        const { account, activeSection } = this.state;

        return new Promise((resolve) => {
            const promises = [BackendService.getPendingPayloads()] as any;

            // only load XLS20 offers on requests section
            if (activeSection === EventSections.REQUESTS) {
                promises.push(BackendService.getNFTOffered(account.address));
            }
            
            // TODO: also load credential requests to me, not accepted yet (flags)

            Promise.all(promises).then((result) => {
                const combined = [].concat(...result);
                this.setState({ pendingRequests: combined }, () => {
                    resolve(combined);
                });
            });
        });
    };

    loadTransactions = (loadMore?: boolean): Promise<Transactions[]> => {
        const {
            transactions,
            account,
            lastMarker,
            hideAdvisoryTransactions,
            hideServiceFeeTransactions,
         } = this.state;

        return new Promise((resolve) => {
            // return if no account exist
            if (!account) {
                resolve([]);
                return;
            }
            
            const fetchAmount = 15;

            LedgerService.getTransactions(account.address, loadMore && lastMarker, fetchAmount)
                .then(async (resp) => {
                    if ('error' in resp) {
                        resolve([]);
                        return;
                    }

                    const { transactions: txResp, marker } = resp;
                    let canLoadMore = true;

                    // if we got less than 50 transaction, means there is no transaction
                    // also only handle recent 1000 transactions
                    if (txResp.length < fetchAmount || transactions.length >= 1000) {
                        canLoadMore = false;
                    }

                    // Accounts we already imported that list this address as RegularKey.
                    const regularKeyForAddresses = AccountRepository.getRegularKeys(account.address).map(
                        (linked) => linked.address,
                    );

                    // only success transactions
                    const tesSuccessTransactions: AccountTxTransaction[] = (await Promise.all(
                        txResp.map(async transaction => {
                            let blocked = false;

                            if (hideAdvisoryTransactions) {
                                const dest = transaction?.tx?.Destination;
                                const isMyAccountThroughRegularKey =
                                    (typeof dest === 'string' && regularKeyForAddresses.includes(dest)) ||
                                    isRegularKeyForDestination(
                                        transaction?.tx,
                                        account.address,
                                        transaction.meta?.AffectedNodes,
                                    );

                                // Hide incoming Payment / CheckCreate / EscrowCreate from a
                                // blocked sender, and Check/Escrow cancel or finish they submit.
                                // Dimmed rows (opacity 0.3) stay when this setting is off.
                                if (
                                    shouldLookupAdvisorySender(
                                        transaction?.tx,
                                        account.address,
                                        isMyAccountThroughRegularKey,
                                    )
                                ) {
                                    const resolveAccount = String(transaction?.tx?.Account || '');
                                    const accountResolver = await ResolverService.getAccountName(resolveAccount);

                                    blocked = !!accountResolver?.blocked;
                                }
                            }

                            if (hideServiceFeeTransactions) {
                                if (
                                    transaction?.tx?.TransactionType === 'Payment' &&
                                    transaction?.tx?.Destination === AppConfig?.feeAccount
                                ) {
                                    blocked = true;
                                }
                            }

                            // These rows will not be displayed, so do not load their MPT details.
                            if (typeof transaction.meta !== 'object' ||
                                !['tesSUCCESS', 'tecHOOK_REJECTED'].includes(transaction.meta?.TransactionResult) ||
                                blocked) return null;

                            const mptTokenAuth =
                                transaction?.tx?.TransactionType === 'MPTokenAuthorize' &&
                                    transaction.tx?.MPTokenIssuanceID
                                    ? transaction.tx?.MPTokenIssuanceID
                                    : null;

                            const mptTokenPayment =
                                (
                                    transaction?.tx?.TransactionType === 'Payment' ||
                                    transaction?.tx?.TransactionType === 'Clawback'
                                ) &&
                                transaction.tx?.Amount &&
                                typeof transaction.tx?.Amount !== 'string' &&
                                (transaction.tx?.Amount as any)?.mpt_issuance_id
                                    ? (transaction.tx?.Amount as any)?.mpt_issuance_id
                                    : null;

                            if (mptTokenAuth || mptTokenPayment) {                                
                                const o = await getEventLedgerData({
                                    command: 'ledger_entry',
                                    ledger_index: 'validated',
                                    mpt_issuance: mptTokenAuth || mptTokenPayment,
                                });
                                if (!transaction.meta?._attachments) {
                                    Object.assign(transaction.meta, { _attachments: {} });
                                }
                                Object.assign(transaction.meta._attachments, { MPTokenIssuance: o?.node });
                            }

                            return transaction;
                        }),
                    )).filter(t => t !== null) as AccountTxTransaction[];
                    // await Promise.all(
                    //     filter(txResp, async (transaction) => {

                    //     }) as AccountTxTransaction[],
                    // );

                    let parsedList = flatMap(tesSuccessTransactions, (item) => {
                        return TransactionFactory.fromLedger(item, [MixingTypes.Mutation]);
                    });

                    // console.log('x1')

                    if (loadMore) {
                        parsedList = uniqBy([...transactions, ...parsedList], 'hash');
                    }

                    // console.log('x2')

                    this.setState({ transactions: parsedList, lastMarker: marker, canLoadMore }, () => {
                        resolve(parsedList);
                        // console.log('x4')
                    });

                    // console.log('x3')

                    // console.log('txResp.length', txResp.length)
                    // console.log('transactions.length', transactions.length)
                    // console.log('parsedList.length', parsedList.length)
                    if (parsedList.length < fetchAmount) {
                        // Initial query didn't result in full lengt list
                        if (canLoadMore && marker) {
                            // Can load more, there's a marker
                            // Immediately load one more
                            this.loadMore(true);
                        }
                    }

                    // console.log('x5')
                })
                .catch(() => {
                    // TODO: BETTER ERROR HANDLING AND ONLY SHOW WHEN SCREEN IS VISIBLE
                    Toast(Localize.t('events.canNotFetchTransactions'));
                    resolve([]);
                });
        });
    };

    loadMore = async (forced = false) => {
        //            ^^ danger: called elsewhere natively by RN adds {distanceFromEnd: float} so must be
        //               not only truthy but also boolean
        const { canLoadMore, filters, searchText, isLoadingMore, isLoading, activeSection, lastMarker } = this.state;

        // console.log('-- load more',  new Date(), {
        //     canLoadMore,
        //     isLoadingMore,
        //     forced,
        // });

        if (!canLoadMore) {
            this.setState({ isLoadingMoreDebounced: false });
        }

        // console.log('loadingmore', canLoadMore, isLoadingMore)
        // only force return if NOT forced (if forced continue)
        // or if FORCED but forced isn't bool (see fn enter comment)
        // lastMarker: ignore empty-list onEndReached before the first page exists
        if (
            !shouldFetchNextEventPage({
                forced,
                isLoading,
                isLoadingMore,
                canLoadMore,
                hasMarker: !!lastMarker,
                isAllSection: activeSection === EventSections.ALL,
            })
        ) {
            return;
        }
        // console.log('loadingmoremore', forced)
        
        this.setState({ isLoadingMore: true, isLoadingMoreDebounced: true });
        clearTimeout(this.isLoadingMoreDebouncedTimer);

        await this.loadTransactions(true);

        this.setState({ isLoadingMore: false });
        this.isLoadingMoreDebouncedTimer = setTimeout(() => {
            this.setState({ isLoadingMoreDebounced: false });
        }, 250);

        // apply any new search ad filter to the new sources
        if (searchText) {
            this.applySearch(searchText);
            // console.log('applysearch')
        } else if (filters) {
            this.applyFilters(true);
            // console.log('applyfilters', canLoadMore, isLoadingMore)
        } else {
            this.applyDefaults();
        }
    };

    buildDataSource = (transactions: any, pendingRequests: any, plannedTransactions?: any): Array<DataSourceItem> => {
        const { activeSection, account } = this.state;

        if (isEmpty(pendingRequests) && isEmpty(transactions) && isEmpty(plannedTransactions)) {
            return [];
        }

        let items: RowItemType[] = [];

        if (activeSection === EventSections.PLANNED) {
            const openItems = orderBy(
                filter(plannedTransactions, (p) => {
                    const isValidType = [
                        LedgerEntryTypes.Offer,
                        LedgerEntryTypes.NFTokenOffer,
                        LedgerEntryTypes.Check,
                        LedgerEntryTypes.Ticket,
                        LedgerEntryTypes.PayChannel,
                        LedgerEntryTypes.Credential,
                        LedgerEntryTypes.Cron,
                        // LedgerEntryTypes.Vault, // Vault is in OWNED, not PLANNED
                        // LedgerEntryTypes.SignerList,
                        // LedgerEntryTypes.DepositPreauth,
                        // LedgerEntryTypes.DID,
                    ].includes(p.Type);

                    if (p.Type === LedgerEntryTypes.Credential) {
                        if (p.Subject !== account.address) {
                            if (p.Flags.lsfAccepted) {
                                // Issued to someone else, and accepted - so counting to their reserve
                                // No longer planned - this is one for owned objects
                                return false;
                            }
                        }
                        if (p.Subject === account.address) {
                            // If I am the subject, then it's not planned: it's either a request,
                            // // or it's an owned object
                            return false;
                            // --
                            // if (p.Flags.lsfAccepted) {
                            //     // I already accepted, so it isn't planned open
                            //     return false;
                            // }
                        }
                    }

                    if (p.Type === LedgerEntryTypes.Check) {
                        // Incoming check, this belongs in Requests
                        if (p.Destination === account.address) {
                            return false;
                        }
                    }

                    return isValidType;
                }),
                ['Date'],
            );

            const plannedItems = orderBy(filter(plannedTransactions, { Type: LedgerEntryTypes.Escrow }), ['Date']);
            const dataSource: DataSourceItem[] = [];

            if (!isEmpty(openItems)) {
                dataSource.push({
                    header: Localize.t('events.eventTypeOpen'),
                    data: openItems,
                });
            }

            if (!isEmpty(plannedItems)) {
                dataSource.push({
                    header: Localize.t('events.plannedOn'),
                    data: [],
                });

                const grouped = groupBy(plannedItems, (item) => {
                    return item.Date ? moment(item.Date).format('YYYY-MM-DD') : '';
                });

                map(grouped, (v, k) => {
                    dataSource.push({
                        header: this.formatDate(k),
                        data: v,
                    });
                });
            }

            return dataSource;
        }

        if (activeSection === EventSections.REQUESTS) {
            const openRequestObjects = orderBy(
                filter(plannedTransactions, (p) => {
                    const isValidType = [
                        LedgerEntryTypes.Credential,
                        LedgerEntryTypes.Check,
                        // ...TODO?
                        // LedgerEntryTypes.SignerList,
                        // LedgerEntryTypes.DepositPreauth,
                        // LedgerEntryTypes.DID,
                    ].includes(p.Type);

                    if (p.Type === LedgerEntryTypes.Credential) {
                        if (p.Subject !== account.address) {
                            return false;
                        }
                        if (p.Subject === account.address) {
                            if (p.Flags.lsfAccepted) {
                                // I already accepted, so it isn't planned open
                                return false;
                            }
                        }
                        if (p?._object) {
                            Object.assign(p, {
                                _object: {
                                    ...p?._object || {},
                                    Date: new Date().toISOString(),
                                },
                            });
                        }
                    }

                    if (p.Type === LedgerEntryTypes.Check) {
                        // Incoming check, this belongs in Requests
                        if (p.Destination === account.address) {
                            if (p?._object) {
                                Object.assign(p, {
                                    _object: {
                                        ...p?._object || {},
                                        Date: new Date().toISOString(),
                                    },
                                });
                            }
                            return true;
                        }

                        return false;
                    }

                    return isValidType;
                }),
                ['Date'],
            );
            items = [...openRequestObjects , ...pendingRequests];
        } else if (activeSection === EventSections.AUTHORISATIONS) {
            items = orderBy(filter(plannedTransactions, (item) => item.Type === LedgerEntryTypes.Delegate),
                ['Account', 'Authorize']);
        } else if (activeSection === EventSections.OWNED) {
            const ownedObjects = orderBy(
                filter(plannedTransactions, (p) => {
                    const isValidType = [
                        LedgerEntryTypes.Credential,
                        LedgerEntryTypes.MPTokenIssuance,
                        LedgerEntryTypes.MPToken,
                        LedgerEntryTypes.PermissionedDomain,
                        LedgerEntryTypes.DepositPreauth,
                        LedgerEntryTypes.Vault,
                        LedgerEntryTypes.LoanBroker,
                        LedgerEntryTypes.Loan,
                        // LedgerEntryTypes.Cron, // Already @ Planned
                        // ...TODO?
                        // LedgerEntryTypes.SignerList,
                        // LedgerEntryTypes.DepositPreauth,
                        // LedgerEntryTypes.DID,
                    ].includes(p.Type);

                    if (p.Type === LedgerEntryTypes.Credential) {
                        if (p.Subject !== account.address) {
                            return false;
                        }
                        if (p.Subject === account.address) {
                            if (!p.Flags.lsfAccepted) {
                                // Not yet accepted, not owned
                                return false;
                            }
                        }
                    }

                    return isValidType;
                }),
                ['Date'],
            );
            items = [...ownedObjects];
        } else {
            items = [...pendingRequests, ...transactions];
        }

        // group items by month name and then get the name for each month
        const grouped = groupBy(items, (item) => {
            return item.Date
                ? moment(item.Date).format('YYYY-MM-DD')
                : (item as any)?._object?.Date
                    ? moment((item as any)?._object?.Date).format('YYYY-MM-DD')
                    : '';
        });

        const dataSource: DataSourceItem[] = [];

        map(grouped, (v, k) => {
            dataSource.push({
                header: this.formatDate(k),
                data: v,
            });
        });

        return dataSource;
    };

    updateDataSource = async (include?: DataSourceType[]) => {
        const { filters, searchText, activeSection } = this.state;

        this.setState({ isLoading: true });

        // console.log('updatedatasource')

        // Ping to update red pending icon count
        // in case push notifications are disabled

        let sourceTypes = [] as DataSourceType[];

        BackendService.ping();

        // The block of the NFTs (issue 829) comes on the screen together with the list: a block that
        // comes after the list moves the list down. An answer that takes long does not hold the list: it
        // shows its block when it is there.
        const { account: countedAccount } = this.state;
        const countedAddress = countedAccount?.isValid() ? countedAccount.address : '';
        let ownedLate = false;
        const ownedCount = activeSection === EventSections.OWNED ? this.loadOwnedNFTs() : undefined;
        ownedCount?.then((answer) => {
            if (ownedLate && answer && this.isOwnedNFTsAnswerCurrent(answer, countedAddress)) {
                this.setState({ ownedNFTs: answer.ownedNFTs });
            }
        });

        switch (activeSection) {
            case EventSections.ALL:
                sourceTypes = [DataSourceType.TRANSACTIONS, DataSourceType.PENDING_REQUESTS];
                break;
            case EventSections.PLANNED:
                sourceTypes = [DataSourceType.PLANNED_TRANSACTIONS];
                break;
            case EventSections.REQUESTS:
                sourceTypes = [DataSourceType.PENDING_REQUESTS];
                break;
            case EventSections.OWNED:
            case EventSections.AUTHORISATIONS:
                sourceTypes = [DataSourceType.PLANNED_TRANSACTIONS];
                break;
            default:
                break;
        }

        // only update the included source if it can be updated
        if (include) {
            sourceTypes = sourceTypes.filter((source) => include.includes(source));
        }

        // update data sources
        for (const source of sourceTypes) {
            if (source === DataSourceType.PENDING_REQUESTS) {
                // console.log('loadpending')
                // await this.loadPendingRequests();
                await Promise.all([
                    this.loadPendingRequests(),
                    this.loadPlannedTransactions(),
                ]);
            } else if (source === DataSourceType.TRANSACTIONS) {
                // console.log('load--transactions---', this.isScreenVisible)
                await this.loadTransactions();
            } else if (source === DataSourceType.PLANNED_TRANSACTIONS) {
                // console.log('loadplan')
                // await this.loadPlannedTransactions();
                await Promise.all([
                    this.loadPlannedTransactions(),
                    this.loadPendingRequests(),
                ]);
            } else if (source === DataSourceType.OWNED_OBJECTS) {
                // console.log('loadplan')
                await Promise.all([
                    this.loadPlannedTransactions(),
                    this.loadPendingRequests(),
                ]);
            }
        }

        let owned: Pick<State, 'ownedNFTs'> | undefined;
        if (ownedCount) {
            let timer: ReturnType<typeof setTimeout> | undefined;
            const answer = await Promise.race([
                ownedCount,
                new Promise<'late'>((resolve) => {
                    timer = setTimeout(() => resolve('late'), OWNED_NFTS_WAIT_MS);
                }),
            ]);
            if (timer) {
                clearTimeout(timer);
            }
            if (answer === 'late') {
                ownedLate = true;
            } else if (answer && this.isOwnedNFTsAnswerCurrent(answer, countedAddress)) {
                owned = { ownedNFTs: answer.ownedNFTs };
            }
        }

        this.setState({ isLoading: false, ...owned });

        // apply any new search and filter to the new sources
        if (searchText) {
            this.applySearch(searchText);
        } else if (filters) {
            this.applyFilters(filters);
        } else {
            this.applyDefaults();
        }
    };

    hasAuthorisations = (items?: State['plannedTransactions']) => {
        const { plannedTransactions } = this.state;
        return (items || plannedTransactions).some((item) => item.Type === LedgerEntryTypes.Delegate);
    };

    applyDefaults = () => {
        const { transactions, pendingRequests, plannedTransactions, activeSection } = this.state;

        if (activeSection === EventSections.AUTHORISATIONS && !this.hasAuthorisations(plannedTransactions)) {
            this.setState({ activeSection: EventSections.ALL }, this.applyDefaults);
            return;
        }

        this.setState({
            dataSource: this.buildDataSource(transactions, pendingRequests, plannedTransactions),
        });
    };

    sectionButtons = () => {
        const { activeSection } = this.state;
        const buttons = [
            { label: Localize.t('events.eventTypeAll'), value: EventSections.ALL },
            { label: Localize.t('events.eventTypePlanned'), value: EventSections.PLANNED },
            { label: Localize.t('events.eventTypeRequests'), value: EventSections.REQUESTS },
            { label: Localize.t('events.eventTypeOwned'), value: EventSections.OWNED },
        ];
        if (this.hasAuthorisations() || activeSection === EventSections.AUTHORISATIONS) {
            buttons.push({
                label: Localize.t('delegation.authorisations'),
                value: EventSections.AUTHORISATIONS,
            });
        }
        return buttons;
    };

    applyFilters = (paramFilters?: FilterProps | boolean) => {
        const {
            activeSection,
            account,
            filters: stateFilters,
            transactions,
            pendingRequests,
            plannedTransactions,
            canLoadMore,
        } = this.state;

        const filters = typeof paramFilters === 'boolean' && paramFilters
            ? stateFilters
            : paramFilters;

        // console.log('ap1')

        if (activeSection === EventSections.REQUESTS || activeSection === EventSections.AUTHORISATIONS) {
            this.setState({
                dataSource: this.buildDataSource(transactions, pendingRequests, plannedTransactions),
            });
            return;
        }

        // console.log('ap2')

        // check if filters are empty
        let isEmptyFilters = true;

        if (filters && typeof filters === 'object') {
            Object.keys(filters).map((k) => {
                if (typeof filters[k] !== 'undefined') {
                    isEmptyFilters = false;
                    return false;
                }
                return true;
            });
        }

        // console.log('ap3', {isEmptyFilters})

        if (isEmptyFilters || !filters) {
            this.setState({
                dataSource: this.buildDataSource(transactions, pendingRequests, plannedTransactions),
                filters: undefined,
                isFiltering: false,
            });
            return;
        }

        // console.log('ap4')

        this.setState({
            isFiltering: true,
        });

        let newDataSource: Array<Transactions | LedgerObjects>;

        if (activeSection === EventSections.ALL) {
            newDataSource = transactions;
        } else {
            newDataSource = plannedTransactions;
        }

        if (filters.TransactionType) {
            let includeTypes = [] as string[];
            switch (filters.TransactionType) {
                case 'Payment':
                    includeTypes = [TransactionTypes.Payment];
                    break;
                case 'TrustSet':
                    includeTypes = [TransactionTypes.TrustSet];
                    break;
                case 'Escrow':
                    includeTypes = [
                        TransactionTypes.EscrowCancel,
                        TransactionTypes.EscrowCreate,
                        TransactionTypes.EscrowFinish,
                        LedgerEntryTypes.Escrow,
                    ];
                    break;
                case 'Offer':
                    includeTypes = [
                        TransactionTypes.OfferCancel,
                        TransactionTypes.OfferCreate,
                        LedgerEntryTypes.Offer,
                        LedgerEntryTypes.NFTokenOffer,
                    ];
                    break;
                case 'Check':
                    includeTypes = [
                        TransactionTypes.CheckCancel,
                        TransactionTypes.CheckCreate,
                        TransactionTypes.CheckCash,
                        LedgerEntryTypes.Check,
                    ];
                    break;
                case 'NFT':
                    includeTypes = [
                        TransactionTypes.NFTokenMint,
                        TransactionTypes.NFTokenModify,
                        TransactionTypes.NFTokenBurn,
                        TransactionTypes.NFTokenCreateOffer,
                        TransactionTypes.NFTokenAcceptOffer,
                        TransactionTypes.NFTokenCancelOffer,
                        LedgerEntryTypes.NFTokenOffer,
                    ];
                    break;
                case 'AMM':
                    includeTypes = [
                        TransactionTypes.AMMCreate,
                        TransactionTypes.AMMDelete,
                        TransactionTypes.AMMDeposit,
                        TransactionTypes.AMMWithdraw,
                        TransactionTypes.AMMClawback,
                        TransactionTypes.AMMBid,
                        TransactionTypes.AMMVote,
                    ];
                    break;
                case 'URIToken':
                    includeTypes = [
                        TransactionTypes.URITokenMint,
                        TransactionTypes.URITokenBuy,
                        TransactionTypes.URITokenBurn,
                        TransactionTypes.URITokenCreateSellOffer,
                        TransactionTypes.URITokenCancelSellOffer,
                    ];
                    break;
                case 'Other':
                    includeTypes = [
                        TransactionTypes.AccountSet,
                        TransactionTypes.PaymentChannelClaim,
                        TransactionTypes.PaymentChannelCreate,
                        TransactionTypes.PaymentChannelFund,
                        TransactionTypes.SetRegularKey,
                        TransactionTypes.SignerListSet,
                        TransactionTypes.TicketCreate,
                        TransactionTypes.DepositPreauth,
                        TransactionTypes.AccountDelete,
                        TransactionTypes.LedgerStateFix,
                        TransactionTypes.NFTokenAcceptOffer,
                        TransactionTypes.NFTokenBurn,
                        TransactionTypes.NFTokenCancelOffer,
                        TransactionTypes.NFTokenCreateOffer,
                        TransactionTypes.NFTokenMint,
                        TransactionTypes.NFTokenModify,
                        LedgerEntryTypes.Ticket,
                        LedgerEntryTypes.PermissionedDomain,
                        LedgerEntryTypes.Cron,
                        LedgerEntryTypes.Vault,
                        LedgerEntryTypes.Credential,
                        LedgerEntryTypes.MPTokenIssuance,
                        LedgerEntryTypes.MPToken,
                        LedgerEntryTypes.LoanBroker,
                        LedgerEntryTypes.Loan,
                    ];
                    break;
                default:
                    break;
            }

            newDataSource = newDataSource.filter((element) => includeTypes.includes(element?.Type));
        }

        if (filters.Currency) {
            // @ts-ignore
            newDataSource = newDataSource.filter(({ Amount, DeliverMin, SendMax, TakerGets, TakerPays }) =>
                [Amount, DeliverMin, SendMax, TakerGets, TakerPays].some(
                    (field) => field?.currency === filters.Currency,
                ),
            );
        }

        if (filters.Amount && filters.AmountIndicator) {
            const compareAmount = (value1: string, value2: string) =>
                filters.AmountIndicator === 'Bigger'
                    ? parseFloat(value1) >= parseFloat(value2)
                    : parseFloat(value1) <= parseFloat(value2);

            // @ts-ignore
            newDataSource = filter(newDataSource, ({ Amount, DeliverMin, SendMax, TakerGets, TakerPays }) =>
                [Amount, DeliverMin, SendMax, TakerGets, TakerPays].some(
                    (field) => field && compareAmount(field.value, filters.Amount!),
                ),
            );
        }

        if (filters.ExpenseType) {
            newDataSource = newDataSource.filter((element) => {
                if ('Destination' in element) {
                    if (filters.ExpenseType === 'Income') {
                        return element?.Destination === account.address;
                    }
                    return element?.Destination !== account.address;
                }
                return false;
            });
        }

        if (activeSection === EventSections.ALL) {
            // console.log('FILTERS READY', canLoadMore)
            if (isEmpty(newDataSource) && canLoadMore) {
                // console.log('      FILTERS READY --- 1', newDataSource)
                // console.log('------thisloadmore2')
                this.setState(
                    {
                        filters,
                        // isLoading: true,
                        isFiltering: true,
                    },
                    this.loadMore,
                );
                requestAnimationFrame(() => {
                    // Rerender async
                    this.setState({
                        dataSource: this.buildDataSource(newDataSource, [], plannedTransactions),
                        // isLoading: false,
                        // isFiltering: false,
                        // filters,
                    });  
                });
            } else {
                // console.log('      FILTERS READY --- 2')
                // console.log('------thisloadmore3')
                this.setState({
                    dataSource: this.buildDataSource(newDataSource, [], plannedTransactions),
                    // isLoading: false,
                    isFiltering: false,
                    filters,
                }, canLoadMore ? this.loadMore : undefined);
            }
        } else {
            // console.log('FILTERS READY --- 3')
            this.setState({
                dataSource: this.buildDataSource(transactions, [], newDataSource),
                // isLoadingMoreDebounced: false,
                isFiltering: false,
                filters,
            });
        }
    };

    applySearch = (text: string) => {
        const { plannedTransactions, pendingRequests, transactions, activeSection, canLoadMore } = this.state;

        if (isEmpty(text)) {
            this.setState({
                searchText: '',
                dataSource: this.buildDataSource(transactions, pendingRequests, plannedTransactions),
            });
            return;
        }

        let newTransactions = transactions;
        let newPendingRequests = pendingRequests;
        let newPlannedTransactions = plannedTransactions;

        const payloadFilter = new Fuse(pendingRequests, {
            keys: ['application.name'],
            shouldSort: false,
            includeScore: false,
        });

        const transactionFilter = new Fuse(transactions, {
            keys: [
                'Account.address',
                'Account.tag',
                'Destination.address',
                'Destination.tag',
                'Amount.value',
                'Amount.currency',
                'Currency', // TrustSet currency
                'Issuer', // TrustSet issuer
                'hash',
            ],
            shouldSort: false,
            includeScore: false,
            threshold: 0.1,
            minMatchCharLength: 2,
        });

        const plannedTransactionFilter = new Fuse(plannedTransactions, {
            keys: activeSection === EventSections.AUTHORISATIONS ? [
                'Account', 'Authorize', 'Permissions.Permission.PermissionValue',
            ] : [
                'Account.address',
                'Account.tag',
                'Destination.address',
                'Destination.tag',
                'Amount.value',
                'Amount.currency',
                'Owner',
                'NFTokenID',
                'hash',
            ],
            shouldSort: false,
            includeScore: false,
            threshold: 0.1,
            minMatchCharLength: 2,
        });

        if (activeSection === EventSections.ALL) {
            newPendingRequests = flatMap(payloadFilter.search(text), 'item');
            newTransactions = flatMap(transactionFilter.search(text), 'item');
        } else if (activeSection === EventSections.PLANNED ||
            activeSection === EventSections.AUTHORISATIONS) {
            newPlannedTransactions = flatMap(plannedTransactionFilter.search(text), 'item');
        } else if (activeSection === EventSections.REQUESTS) {
            newPendingRequests = flatMap(payloadFilter.search(text), 'item');
        }

        if (activeSection === EventSections.ALL && isEmpty(newTransactions) && canLoadMore) {
            this.setState(
                {
                    searchText: text,
                    filters: undefined,
                },
                this.loadMore,
            );
        } else {
            this.setState({
                searchText: text,
                dataSource: this.buildDataSource(newTransactions, newPendingRequests, newPlannedTransactions),
                filters: undefined,
            });
        }
    };

    onFilterRemove = (keys: Array<string>) => {
        const { filters } = this.state;

        const newFilters = { ...filters };

        keys.forEach((k) => {
            newFilters[k] = undefined;
        });

        // console.log('filterremove', filters, newFilters)

        this.applyFilters(newFilters);
    };

    onSectionChange = ({ value }: { value: EventSections }) => {
        const { activeSection } = this.state;
        
        if (value === activeSection) {
            return;
        }

        this.setState(
            {
                activeSection: value,
                dataSource: [],
            },
            this.updateDataSource,
        );
    };

    onAddAccountPress = () => {
        Navigator.push<AccountAddViewProps>(AppScreens.Account.Add, {});
    };

    onFilterEventsPress = () => {
        const { filters } = this.state;

        Navigator.showModal<EventsFilterModalProps>(AppScreens.Modal.FilterEvents, {
            currentFilters: filters ?? {},
            onApply: filterProps => {
                // First make sure everything becomes invisible
                // console.log('apply filters', filterProps);
                return this.applyFilters(filterProps);
            },
        });
    };

    renderEmptyAccount = () => {
        return (
            <View testID="events-tab-empty-view" style={AppStyles.tabContainer}>
                {/* Header */}
                <Header
                    placement="left"
                    containerStyle={AppStyles.headerContainer}
                    leftComponent={{
                        text: Localize.t('global.events'),
                        textStyle: AppStyles.h3,
                    }}
                />
                <ImageBackground
                    resizeMode="cover"
                    source={
                        StyleService.getImageIfLightModeIfDarkMode('BackgroundShapesLight', 'BackgroundShapes')
                    }
                    style={[
                        AppStyles.contentContainer,
                        AppStyles.padding,
                        // the glass tab bar covers the end of the screen: keep the centre above it
                        glassTabBarHeight > 0 && { paddingBottom: AppSizes.padding + glassTabBarHeight },
                    ]}
                >
                    <Image style={AppStyles.emptyIcon} source={StyleService.getImage('ImageNoEvents')} />
                    <Spacer size={10} />
                    <Text style={[
                        AppStyles.emptyText,
                        AppStyles.p,
                    ]}>{Localize.t('events.emptyEventsNoAccount')}</Text>
                    <Button
                        testID="add-account-button"
                        label={Localize.t('home.addAccount')}
                        icon="IconPlus"
                        iconStyle={AppStyles.imgColorWhite}
                        nonBlock
                        style={[
                            AppStyles.marginBottom,
                        ]}
                        onPress={this.onAddAccountPress}
                    />
                </ImageBackground>
            </View>
        );
    };

    renderListHeader = () => {
        const { filters, activeSection } = this.state;

        // ignore to show the header for request tab
        if (activeSection === EventSections.REQUESTS) {
            return null;
        }

        if (activeSection === EventSections.OWNED || activeSection === EventSections.AUTHORISATIONS) {
            return null;
        }

        return <EventsFilterChip filters={filters} onRemovePress={this.onFilterRemove} />;
    };

    render() {
        const {
            dataSource,
            isLoading,
            isLoadingMore,
            account,
            activeSection,
            isLoadingMoreDebounced,
            canLoadMore,
            isFiltering,
            ownedNFTs,
            // filters,
        } = this.state;
        const { timestamp } = this.props;

        if (!account) {
            return this.renderEmptyAccount();
        }

        // issue 829: the NFTs of this account, on the "Owned" tab only
        const showOwnedNFTs =
            activeSection === EventSections.OWNED &&
            !!ownedNFTs &&
            // more without a count: the account has NFTs, their number is not known
            (ownedNFTs.count > 0 || ownedNFTs.more) &&
            account.isValid() &&
            ownedNFTs.account === account.address;

        return (
            <View testID="events-tab-view" style={AppStyles.tabContainer}>
                <Header
                    containerStyle={AppStyles.headerContainer}
                    leftComponent={{
                        text: Localize.t('global.events'),
                        textStyle: AppStyles.h3,
                    }}
                    rightComponent={activeSection === EventSections.AUTHORISATIONS ? undefined : {
                        icon: 'IconFilter',
                        iconSize: 25,
                        iconStyle: styles.filterIcon,
                        onPress: this.onFilterEventsPress,
                    }}
                    centerComponent={{
                        render: (): any => null,
                    }}
                />
                <SearchBar
                    containerStyle={AppStyles.marginHorizontalSml}
                    onChangeText={this.applySearch}
                    placeholder={Localize.t('global.search')}
                />
                {/* <Text>{ activeSection}</Text> */}
                <SegmentButtons
                    ref={this.segmentButtons}
                    activeButton={activeSection}
                    key={`eventsview-segmentbuttons-${timestamp}`}
                    containerStyle={[
                        AppStyles.paddingHorizontalSml,
                        AppStyles.marginTopNegativeSml,
                        AppStyles.leftSelf,
                    ]}
                    buttons={this.sectionButtons()}
                    onItemPress={this.onSectionChange}
                />
                {/* <Text>{isLoadingMore && 'isloadingmore'}</Text> */}
                {/* <Text>{isLoadingMoreDebounced && 'isloadingmoredebounced'}</Text> */}
                {/* <Text>{JSON.stringify(filters)}</Text> */}
                <View style={[
                    AppStyles.leftSelf,
                    AppStyles.paddingHorizontalSml,
                ]}>
                    {this.renderListHeader()}
                </View>
                {showOwnedNFTs && (
                    <OwnedNFTsBlock
                        count={ownedNFTs.count}
                        more={ownedNFTs.more}
                        kind={ownedNFTs.kind}
                        onPress={this.onOwnedNFTsPress}
                    />
                )}
                <EventsList
                    account={account}
                    key={`eventsview-eventslist-${timestamp}`}
                    // headerComponent={this.renderListHeader}
                    dataSource={dataSource}
                    isLoading={isLoading}
                    isFiltering={activeSection === EventSections.AUTHORISATIONS ? false : isFiltering}
                    // the block of the NFTs is information: no "nothing to show" under it
                    hideEmptyText={showOwnedNFTs}
                    // forceFullLoader={isFiltering && dataSource.length === 0}
                    isVisible={this.isScreenVisible}
                    isLoadingMore={isLoadingMore || (isLoadingMoreDebounced && canLoadMore)}
                    onEndReached={this.loadMore}
                    onRefresh={this.updateDataSource}
                    timestamp={timestamp}
                />
            </View>
        );
    }
}

/* Export Component ==================================================================== */
export default EventsView;
