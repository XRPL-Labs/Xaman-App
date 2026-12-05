/**
 * Network service
 */

import { find, isPlainObject } from 'lodash';
import { v4 as uuidv4 } from 'uuid';
import EventEmitter from 'events';
import Realm from 'realm';

import { InteractionManager, Platform } from 'react-native';

import { binary, XrplDefinitions } from 'xrpl-accountlib';

import { XrplClient } from 'xrpl-client';

import CoreRepository from '@store/repositories/core';
import NetworkRepository from '@store/repositories/network';
import ProfileRepository from '@store/repositories/profile';

import CoreModel from '@store/models/objects/core';
import NetworkModel from '@store/models/objects/network';

import { NetworkType } from '@store/types';

import { Navigator } from '@common/helpers/navigator';
import { isUserInApp, whenUserInApp } from '@common/helpers/lockGate';
import { GetAppVersionCode } from '@common/helpers/app';
import CrashReporter from '@common/libs/crash';

import { NormalizeFeeDataSet, PrepareTxForHookFee } from '@common/utils/fee';

import { AppScreens, NetworkConfig } from '@common/constants';

import AppService, { AppStateStatus, NetStateStatus } from '@services/AppService';
import NavigationService, { RootType } from '@services/NavigationService';
import LoggerService, { LoggerInstance } from '@services/LoggerService';

import Localize from '@locale';

import {
    ErrorResponse,
    FeeRequest,
    FeeResponse,
    LedgerEntryRequest,
    LedgerEntryResponse,
    Request,
    Response,
    ServerDefinitionsRequest,
    ServerDefinitionsResponse,
    ServerInfoRequest,
    ServerInfoResponse,
} from '@common/libs/ledger/types/methods';

import { Amendments } from '@common/libs/ledger/types/ledger';
import {
    createNetworkDefinitions, DEFINITION_CACHE_VERSION, NetworkDefinitions, normalizeDefinitions,
} from '@common/libs/ledger/utils/normalizeDefinitions';
import {
    builtInDefinitions, compareDefinitions, definitionFamily, DefinitionsCheck, DefinitionsMismatchError,
    differencesWithNearestTable, flagNamesWithKnownValue, withBuiltInFlagNames,
} from '@common/libs/ledger/utils/checkDefinitions';

/* Types  ==================================================================== */
// the ledger close time counts from 2000-01-01 (the "Ripple epoch")
const RIPPLE_EPOCH_SECONDS = 946684800;

const NODE_TIME_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/**
 * The time in a server_info answer ("2026-Nov-30 10:12:33.123456 UTC") in milliseconds, or undefined.
 */
export const parseNodeTime = (value: unknown): number | undefined => {
    const match = /^(\d{4})-([A-Za-z]{3})-(\d{2}) (\d{2}):(\d{2}):(\d{2})(?:\.(\d+))? UTC$/.exec(String(value ?? ''));
    if (!match) {
        return undefined;
    }
    const month = NODE_TIME_MONTHS.indexOf(match[2]);
    if (month < 0) {
        return undefined;
    }
    const time = Date.UTC(
        Number(match[1]), month, Number(match[3]), Number(match[4]), Number(match[5]), Number(match[6]),
        Number(`0.${match[7] ?? '0'}`) * 1000,
    );
    return Number.isFinite(time) ? time : undefined;
};

export enum NetworkStateStatus {
    Connected = 'Connected',
    Connecting = 'Connecting',
    Disconnected = 'Disconnected',
}

export type NetworkServiceEvent = {
    connect: (network: NetworkModel) => void;
    stateChange: (networkStatus: NetworkStateStatus) => void;
    networkChange: (network: NetworkModel) => void;
    // the app knows of a validated ledger that is new now (see isLedgerFresh)
    ledgerFresh: () => void;
    preSubmitTxEvent: (txhash: string, txblob: string, feehash: string, feeblob: string, network: string) => void;
};

declare interface NetworkService {
    on<U extends keyof NetworkServiceEvent>(event: U, listener: NetworkServiceEvent[U]): this;
    off<U extends keyof NetworkServiceEvent>(event: U, listener: NetworkServiceEvent[U]): this;
    emit<U extends keyof NetworkServiceEvent>(event: U, ...args: Parameters<NetworkServiceEvent[U]>): boolean;
}
type DefinitionSnapshot = {
    source: unknown;
    nativeAsset: string;
    definitions: NetworkDefinitions;
    version?: number;
    checkedAt?: number;
    endpoint?: string;
};

const DEFINITIONS_TTL_MS = 60 * 60 * 1000;
const DEFINITIONS_RETRY_MS = 60 * 1000;

// What the client (xrpl-client) reports when it stops for good after its last connection attempt.
// The test networkClientContract.test.ts holds this against the real client.
export const CLIENT_GAVE_UP = /max\. connection attempts exceeded/i;

/* Service  ==================================================================== */
class NetworkService extends EventEmitter {
    public network?: NetworkModel;
    public connection?: XrplClient;
    private userId?: string;
    private status: NetworkStateStatus;
    private networkReserve?: { base: number; owner: number };
    private lastNetworkErrorId?: Realm.BSON.ObjectId;
    private connectedEndpoint?: string;
    private definitionsCache = new Map<string, DefinitionSnapshot>();
    private definitionsPreparation = new Map<string, Promise<DefinitionSnapshot | undefined>>();
    private definitionsRequests = new Map<string, {
        connection?: XrplClient;
        endpoint: string;
        promise: Promise<void>;
    }>();
    private definitionsRefreshTimer?: ReturnType<typeof setTimeout>;
    // Per network: the nodes (endpoints) whose definitions do not agree with the built-in table. The app
    // keeps the last good definitions of the network and does not sign on such a node (issue 627). The marks
    // are in memory only. A mark goes away when that node gives definitions that agree (it is asked again
    // each minute, and at each new connection to it); it does not apply to another node of the network, and
    // not after a start of the app, when each node is checked again.
    private definitionsRejected = new Map<string, Set<string>>();
    // The connection never gives up. The client (xrpl-client) can end in a state that it does not leave by
    // itself, and that `reinstate` does not end either:
    //   - it stops for good after its last connection attempt when the network has one node (`onError`)
    //   - its socket is open but silent: no answer, no ledger, and no close (a network that lost its way)
    //   - its socket opened and the node never answered
    // The app then makes a new client, again and again, with a pause that doubles each time. A watch looks
    // at the connection every few seconds while the app is in use and the phone has a network.
    // One retry timer and one watch timer at most; a client that is replaced is destroyed and loses its
    // listeners.
    private connectionGaveUp = false;
    private retryTimer?: ReturnType<typeof setTimeout>;
    private retryCount = 0;
    private watchTimer?: ReturnType<typeof setInterval>;
    // when the client in use started to connect (a new client, or a reconnect of it)
    private connectStartedAt = 0;

    // when the app last knew of a validated ledger that was new at that moment (0: never, on this network)
    private ledgerFreshAt = 0;
    // from when the ledger data is judged (see _LEDGER_GRACE_SECONDS)
    private ledgerGraceFrom = 0;
    // the highest validated ledger the client in use told about
    private clientLedgerIndex = 0;
    // the time of the node of the client in use, and when the app got it: the age of a ledger without the
    // clock of the phone
    private nodeClock?: { node: number; at: number };
    // a stale node was left: "Connected" again only with fresh ledger data
    private waitingForFreshLedger = false;
    // how many times in a row a node was left for old ledger data, and the pauses after every node was tried
    private staleRounds = 0;
    private staleRetryCount = 0;
    // nodes that were left for old ledger data (endpoint as in the network's list), and until when
    private avoidedNodes = new Map<string, number>();
    // the endpoint of the network's list for each address the client connects to
    private endpointOf = new Map<string, string>();
    // requests that must not lose their connection (a submit that waits for its answer)
    private connectionHolds = 0;
    // what other parts of the app listen to on the client: a new client gets them too
    private clientListeners: Array<{ event: string; fn: (...args: any[]) => void }> = [];

    // the pause before a new client: 2, 4, 8, 16 seconds, then 30 seconds every time
    private static _RETRY_FIRST_SECONDS = 2;
    private static _RETRY_MAX_SECONDS = 30;
    // how often the watch looks, and how long a connection may be silent or not there before a new client
    private static _WATCH_SECONDS = 10;
    private static _SILENT_SECONDS = 30;
    private static _NOT_CONNECTED_SECONDS = 30;

    // The ledger data of the node has to be fresh (issue 571). A node can keep answering while its validated
    // ledger does not move any more, or is far behind. The app then signed with an old Sequence and an old
    // LastLedgerSequence: the transaction failed (tefPAST_SEQ, tefMAX_LEDGER), and every new try gave the same
    // bytes again. Such a node is treated as no connection: the app goes to the next node of the network (or
    // connects again when there is one node), does not say "Connected" in that time, and does not sign.
    // A validated ledger comes about every 4 seconds; the longest gap measured on a healthy node was 9.
    private static _STALE_LEDGER_SECONDS = 30;
    // No judgement in this time after a connect that the app or the user started (the first connect, another
    // network, back in the app, Wi-Fi to cellular) and after a move to another node: time to catch up.
    private static _LEDGER_GRACE_SECONDS = 25;
    // a node that was left for old ledger data is tried last for this long
    private static _AVOID_NODE_SECONDS = 5 * 60;
    // how long a signature waits for fresh ledger data before it says that there is none
    private static _FRESH_LEDGER_WAIT_SECONDS = 25;
    // a client that only just started to connect is left alone by `reconnect`
    private static _JUST_STARTED_SECONDS = 15;
    private static _ORIGIN = `/xaman/${GetAppVersionCode()}/${Platform.OS}`;
    private static _TIMEOUT_SECONDS = 40;

    onEvent: (event: string, fn: any) => any;
    offEvent: (event: string, fn: any) => any;

    private logger: LoggerInstance;

    constructor() {
        super();

        this.network = undefined;
        this.connection = undefined;
        this.status = NetworkStateStatus.Disconnected;
        this.networkReserve = undefined;
        this.userId = undefined;
        this.lastNetworkErrorId = undefined;
        this.connectedEndpoint = undefined;

        this.logger = LoggerService.createLogger('Network');

        // Events of the client (ledger, transaction, path). The listener stays when the client is replaced
        // by a new one (another node, a connection that died): a verification that waits for a ledger goes on
        // with the next connection.
        this.onEvent = (event: string, fn: any) => {
            if (!this.clientListeners.some((listener) => listener.event === event && listener.fn === fn)) {
                this.clientListeners.push({ event, fn });
                if (this.connection) {
                    this.connection.addListener(event, fn);
                }
            }
            return this.connection;
        };

        this.offEvent = (event: string, fn: any) => {
            this.clientListeners = this.clientListeners.filter(
                (listener) => !(listener.event === event && listener.fn === fn),
            );
            if (this.connection) {
                return this.connection.removeListener(event, fn);
            }
            return undefined;
        };
    }

    initialize = (coreSettings: CoreModel) => {
        return new Promise<void>((resolve, reject) => {
            try {
                // set the current network
                this.network = coreSettings.network;
                this.prepareNetworkDefinitions(this.network);
                CrashReporter.setKeys({ network: this.network?.key, network_id: this.network?.networkId });

                // set current network reserve
                this.networkReserve = {
                    base: this.network?.baseReserve,
                    owner: this.network?.ownerReserve,
                };

                this.logger.debug(
                    `Current Network Base/Owner reserve: ${this.networkReserve.base}/${this.networkReserve.owner}`,
                );

                // set the origin
                const profile = ProfileRepository.getProfile();
                if (profile && profile.deviceUUID) {
                    this.setUserId(profile.deviceUUID);
                }

                // listen on navigation root change
                NavigationService.on('setRoot', this.onRootChange);

                // resolve
                resolve();
            } catch (e) {
                reject(e);
            }
        });
    };

    public get Origin(): string {
        return NetworkService._ORIGIN;
    }

    /**
     * Sets the user ID for the current instance.
     *
     * @param {string} userId - The user ID to set.
     * @return {void}
     */
    public setUserId(userId: string) {
        this.userId = userId;
    }

    /**
     * on navigation root changed
     */
    onRootChange = (root: RootType) => {
        // we just need to connect to socket when we are in DefaultStack not Onboarding
        if (root === RootType.DefaultRoot) {
            // connect to the node
            this.connect();
            // listen for net/app state change
            this.setAppStateListeners();
        } else {
            // reinstate the service
            // this will destroy the connection and remove the listeners
            this.reinstate();
        }
    };

    /**
     * reinstate service
     */
    reinstate = () => {
        this.stopWatch();
        this.clearRetry();
        this.resetLedgerFreshness();
        this.ledgerGraceFrom = 0;
        this.connectionGaveUp = false;
        this.destroyConnection();
        this.removeAppStateListeners();
    };

    setAppStateListeners = () => {
        AppService.addListener('netStateChange', this.onNetStateChange);
        AppService.addListener('appStateChange', this.onAppStateChange);
    };

    removeAppStateListeners = () => {
        AppService.removeListener('netStateChange', this.onNetStateChange);
        AppService.removeListener('appStateChange', this.onAppStateChange);
    };

    /**
     * On network state changes
     */
    onNetStateChange = (newState: NetStateStatus) => {
        // if new network state is connected, reconnect the socket
        this.logger.debug('onNetStateChange', newState);

        if (newState === NetStateStatus.Connected) {
            this.logger.debug('onNetStateChange - Reconnect');
            // another network of the phone (Wi-Fi to cellular): the node gets its time again
            this.ledgerGraceFrom = Date.now();
            this.reconnect();
        } else {
            // no network connection, close the connection
            this.closeConnection();
        }
    };

    hasSwap = () => {
        return (ProfileRepository.getProfile()?.swapNetworks?.split(',') || []).indexOf(this.network?.key || '') > -1;
    };

    /**
     * on AppState change
     */
    onAppStateChange = (newState: AppStateStatus, prevState: AppStateStatus) => {
        this.logger.debug('onAppStateChange', newState);

        // reconnect when app comes from idle state to active
        if (newState === AppStateStatus.Active && prevState === AppStateStatus.Inactive) {
            this.logger.debug('onAppStateChange - Reconnect');
            // back in the app: the connection was closed, the node gets its time again
            this.ledgerGraceFrom = Date.now();
            this.reconnect();
        } else if (newState === AppStateStatus.Active) {
            // back after a short time: the connection was not closed, but it can be dead (a retry that
            // came due in the background was not done). Look at once, not at the next turn of the watch.
            this.retryCount = 0;
            this.watchConnection();
        }

        // disconnect socket when app is come to idle state
        if (newState === AppStateStatus.Inactive) {
            this.closeConnection();
        }
    };

    /**
     * Set current connection state
     */
    setConnectionStatus = (status: NetworkStateStatus) => {
        this.status = status;
        if (status !== NetworkStateStatus.Connected) {
            clearTimeout(this.definitionsRefreshTimer);
            this.definitionsRefreshTimer = undefined;
        }

        // send event
        this.emit('stateChange', status);
    };

    /**
     * Returns current connection status
     * @returns {NetworkStateStatus}
     */
    getConnectionStatus = (): NetworkStateStatus => {
        return this.status;
    };

    /**
     * Returns true if socket is connected
     * @returns {boolean}
     */
    isConnected = (): boolean => {
        return this.status === NetworkStateStatus.Connected;
    };

    /**
     * Get connected network nativeAsset
     * @returns {string}
     */
    getNativeAsset = (): string => {
        return this.getNetwork().nativeAsset.asset;
    };

    /**
     * Get connected network native asset icons
     * @returns {string}
     */
    getNativeAssetIcons = (): { currency: string; asset: string } => {
        let asset = this.getNetwork().nativeAsset.iconSquare;
        // ^^ Regular for all networks
        if (this.getNetwork().key === 'MAINNET') {
            // Overrule network icon for Mainnet
            const mainnetIcon = NetworkConfig.networks.find((n) => n.key === 'MAINNET')?.nativeAsset?.iconSquare;
            if (mainnetIcon) {
                asset = mainnetIcon;
            }
        }
        return {
            currency: this.getNetwork().nativeAsset.icon,
            asset,
        };
    };

    preSubmitTx = (txhash: string, txblob: string, feehash: string, feeblob: string, network: string) => {
        this.emit('preSubmitTxEvent', txhash, txblob, feehash, feeblob, network);
    };

    /**
     * Get connected network id
     * @returns {number}
     */
    getNetworkId = (): number => {
        return this.getNetwork().networkId;
    };

    /**
     * Get connected network instance
     * @returns {NetworkModel}
     */
    getNetwork = (): NetworkModel => {
        if (!this.network) {
            throw new Error('Network instance is not initiated in the NetworkService class!');
        }
        return this.network;
    };

    /**
     * Get current network definitions
     */
    getRawNetworkDefinitions = () => this.getDefinitionSnapshot(this.network).definitions.rawDefinitions;

    private getDefinitionSnapshot = (network?: NetworkModel): DefinitionSnapshot => {
        const key = network?.id?.toString() || 'bundled';
        const nativeAsset = network?.nativeAsset?.asset || 'XRP';
        // A network of the app configuration starts with the built-in table of its family, and its stored
        // definitions are held against that table too: they can be from a version of the app that did not
        // check them. If they fail, the built-in table is used, with no freshness record, so the next check
        // asks the node for its full definitions.
        const family = definitionFamily(network);
        const builtIn = family ? builtInDefinitions(family) : binary.DEFAULT_DEFINITIONS;
        const source = network?.definitionsString || network?.definitions || builtIn;
        const cached = this.definitionsCache.get(key);
        if (cached?.source === source && cached.nativeAsset === nativeAsset) return cached;
        let definitions = createNetworkDefinitions(
            typeof source === 'string' ? JSON.parse(source) : source, nativeAsset,
        );
        if (family && source !== builtIn) {
            const mismatches = compareDefinitions(definitions.rawDefinitions, family);
            if (mismatches.length) {
                this.logger.warn(
                    DefinitionsCheck.mode === 'enforce' ? 'Stored network definitions are not used'
                        : 'Stored network definitions do not agree with the built-in table (log only)',
                    new DefinitionsMismatchError(mismatches),
                );
            }
            if (mismatches.length && DefinitionsCheck.mode === 'enforce') {
                definitions = createNetworkDefinitions(builtIn, nativeAsset);
            } else {
                // also for definitions that do not agree: the flag names of the table, and the list of the
                // known names with other details (for the warning of a request that uses one)
                definitions = this.withFlagNames(definitions, family, nativeAsset);
            }
        } else if (!family) {
            this.withoutChangedNames(definitions);
        }
        const raw = definitions.rawDefinitions;
        const snapshot = { source, nativeAsset, definitions, version: raw.__xamanDefinitionVersion,
            checkedAt: raw.__xamanDefinitionsCheckedAt, endpoint: raw.__xamanDefinitionsEndpoint };
        this.definitionsCache.set(key, snapshot);
        return snapshot;
    };

    // Definitions that agree with the built-in table, with the flag names of that table (a name that the
    // node leaves out is still read by the review). The same object when nothing is added.
    // A network without a built-in table has no list of names with other details: nothing in the definitions
    // of its node can make one.
    private withoutChangedNames = (definitions: NetworkDefinitions) => {
        delete (definitions.rawDefinitions as Record<string, unknown>).__xamanChangedNames;
    };

    private withFlagNames = (definitions: NetworkDefinitions, family: 'xrpl' | 'xahau', nativeAsset?: string) => {
        const named = withBuiltInFlagNames(definitions.rawDefinitions, family);
        return JSON.stringify(named) === JSON.stringify(definitions.rawDefinitions)
            ? definitions : createNetworkDefinitions(named, nativeAsset);
    };

    /**
     * The connected node gave definitions that do not agree with the built-in table of its network.
     * The app does not sign on this node.
     */
    hasRejectedDefinitions = (): boolean => {
        const key = this.network?.id?.toString();
        return !!key && !!this.definitionsRejected.get(key)?.has(this.getConnectedEndpoint());
    };

    private markDefinitions = (key: string, endpoint: string, rejected: boolean) => {
        const marks = this.definitionsRejected.get(key);
        if (rejected) this.definitionsRejected.set(key, (marks ?? new Set<string>()).add(endpoint));
        else if (marks?.delete(endpoint) && !marks.size) this.definitionsRejected.delete(key);
    };

    /** Keep parsed schemas for every visited network, including when switching back. */
    getNetworkDefinitions = (): XrplDefinitions => this.getDefinitionSnapshot(this.network).definitions;

    /** Preparation is deferred past interactions; it does not run on a separate JS worker. */
    private prepareNetworkDefinitions = (network?: NetworkModel): Promise<DefinitionSnapshot | undefined> => {
        const key = network?.id?.toString() || 'bundled';
        const pending = this.definitionsPreparation.get(key);
        if (pending) return pending;
        const promise = new Promise<DefinitionSnapshot | undefined>((resolve) => {
            InteractionManager.runAfterInteractions(() => {
                try {
                    resolve(this.getDefinitionSnapshot(network));
                } catch (error) {
                    this.logger.warn('Unable to prepare cached network definitions', error);
                    resolve(undefined);
                }
            });
        }).finally(() => this.definitionsPreparation.delete(key));
        this.definitionsPreparation.set(key, promise);
        return promise;
    };

    private scheduleDefinitionsRefresh = (delay: number) => {
        clearTimeout(this.definitionsRefreshTimer);
        if (this.status !== NetworkStateStatus.Connected || !this.connection) return;
        const network = this.network?.id.toString();
        const { connection } = this;
        this.definitionsRefreshTimer = setTimeout(() => {
            if (this.network?.id.toString() === network && this.connection === connection &&
                this.status === NetworkStateStatus.Connected) this.updateNetworkDefinitions();
        }, Math.max(1, delay));
    };

    /**
     * Get current network base and owner reserve
     */
    getNetworkReserve = (): { BaseReserve: number; OwnerReserve: number } => {
        const { base, owner } = this.networkReserve!;

        return {
            BaseReserve: base,
            OwnerReserve: owner,
        };
    };

    /**
     * Get available fees on network
     * NOTE: values are in drop
     */
    getAvailableNetworkFee = (
        txJson?: any | undefined,
    ): Promise<{
        availableFees: { type: string; value: string }[];
        feeHooks: number;
        suggested: string;
    }> => {
        // eslint-disable-next-line no-async-promise-executor
        return new Promise(async (resolve) => {
            const defaultFee = () => {
                this.logger.debug('Default fee fallback');

                this.closeConnection();
                this.reconnect();

                resolve(
                    NormalizeFeeDataSet({
                        drops: {
                            base_fee: '20',
                        },
                        fee_hooks_feeunits: '20',
                    }),
                );
            };

            try {
                const request = {
                    command: 'fee',
                } as FeeRequest;

                if (typeof txJson === 'object') {
                    Object.assign(request, {
                        tx_blob: PrepareTxForHookFee(txJson, this.getNetworkDefinitions(), this.getNetworkId()),
                    });
                }

                const t = setTimeout(defaultFee, 8_000);
                // await new Promise((r) => {
                //     setTimeout(r, 11_000);
                // });
                const resp = await this.send<FeeRequest, FeeResponse>(request);

                if ('error' in resp) {
                    this.logger.error('getAvailableNetworkFee (pre)', resp.error);
                    clearTimeout(t);
                    defaultFee();
                    throw new Error(
                        `Could not reliably detect fees (${resp.error || 'unknown error type'}), message: ${resp.error_exception || 'unknown error message'}`,
                    );
                }

                clearTimeout(t);

                resolve(NormalizeFeeDataSet(resp));
            } catch (error) {
                this.logger.error('getAvailableNetworkFee', error);
                defaultFee();
                // reject(error);
            }
        });
    };

    /**
     * Strip proxy / origin / user_id so a live socket URI matches the stored node address.
     */
    displayEndpoint = (uri: string): string => {
        return uri
            .replace(`${NetworkConfig.customNodeProxy}/`, '')
            .replace(NetworkService._ORIGIN, '')
            .replace(`?user_id=${this.userId}`, '');
    };

    /**
     * Node the socket is actually on. Falls back to the network default before the first
     * successful connect (and after the connection is destroyed).
     */
    getConnectedEndpoint = (): string => {
        return this.connectedEndpoint || this.network?.defaultNode?.endpoint || '';
    };

    /**
     * Get connection details
     * @returns {object}
     */
    getConnectionDetails = (): { networkId: number; networkKey: string; node: string; type: NetworkType } => {
        return {
            networkKey: this.getNetwork().key,
            networkId: this.getNetwork().networkId,
            node: this.getConnectedEndpoint(),
            type: this.getNetwork().type,
        };
    };

    /**
     * Switch network
     * @param network
     */
    switchNetwork = (network: NetworkModel): Promise<void> => {
        return new Promise((resolve, reject) => {
            try {
                // nothing has been changed
                if (network.id.equals(this.getNetwork().id) && network.defaultNode === this.getNetwork().defaultNode) {
                    resolve();
                    return;
                }

                this.logger.debug(
                    `Switch network ${network.name} [id-${network.networkId}][node-${network.defaultNode.endpoint}]`,
                );

                // change network
                this.connectedEndpoint = undefined;
                this.network = network;
                this.prepareNetworkDefinitions(network);

                // update cached reserve
                this.networkReserve = {
                    base: network.baseReserve,
                    owner: network.ownerReserve,
                };

                // set the default network on the store
                CoreRepository.setDefaultNetwork(network);

                CrashReporter.breadcrumb(`network switch ${network.key}`);
                CrashReporter.setKeys({ network: network.key, network_id: network.networkId });

                // emit the event
                this.emit('networkChange', network);

                // destroy prev connection
                this.destroyConnection();

                // another network: its first problem starts with the short pause
                this.retryCount = 0;
                this.resetLedgerFreshness();

                // reconnect
                this.connect();

                // resolve
                resolve();
            } catch (error: any) {
                reject(error);
            }
        });
    };

    // the connection problem overlay waits for the user in the unlocked app
    private connectionProblemWaits = false;

    /**
     * Show's connection problem overlay
     */
    showConnectionProblem = () => {
        // not over the lock screen and not while the app is away: when the user is in the app again,
        // one time, and only if there is still no connection
        if (isUserInApp()) {
            Navigator.showOverlay<{}>(AppScreens.Overlay.ConnectionIssue, {});
            return;
        }
        if (this.connectionProblemWaits) return;
        this.connectionProblemWaits = true;
        whenUserInApp().then(() => {
            this.connectionProblemWaits = false;
            if (!this.isConnected()) Navigator.showOverlay<{}>(AppScreens.Overlay.ConnectionIssue, {});
        });
    };

    /**
     * Attempts to destroy the current socket connection.
     */
    destroyConnection = () => {
        try {
            // destroy the connection if exist
            if (this.connection) {
                const previous = this.connection;
                previous.destroy();
                // Nothing of the app stays on a client that is gone. It can still report an error (a socket
                // that closes late), and an "error" that nobody listens to is thrown: one empty listener.
                previous.removeAllListeners();
                previous.on('error', () => undefined);
            }

            this.connectedEndpoint = undefined;

            // set the new connection status
            this.setConnectionStatus(NetworkStateStatus.Disconnected);
        } catch (error) {
            this.logger.error('Unable to destroy the connection', error);
        }
    };

    /**
     * Attempts to close the current socket connection.
     */
    closeConnection = () => {
        try {
            if (this.connection) {
                this.connection.close();
                this.logger.debug('Closed connection to node');
            }
        } catch (error) {
            this.logger.error('Unable to close the connection', error);
        }
    };

    /**
     * Attempts to reinstate the current socket connection.
     */
    reinstateConnection = () => {
        try {
            if (this.connection) {
                this.connection.reinstate();
                this.logger.debug('Reinstated connection to node');
            }
        } catch (error) {
            this.logger.error('Unable to reinstate the connection', error);
        }
    };

    /**
     * Re-establishes the current network connection.
     */
    reconnect = () => {
        try {
            this.logger.debug('Reconnecting network service...');
            // asked from outside (the network is back, the user is back, a lookup): the short pause again
            this.retryCount = 0;
            // a client that gave up can not be reinstated: a new one
            if (this.connectionGaveUp) {
                this.renewConnection();
                return;
            }
            // A new client that only just started to connect is left alone: a close and a reinstate now
            // give it two sockets at once, and it then gives up sooner or reports the node twice.
            if (
                this.status === NetworkStateStatus.Connecting &&
                Date.now() - this.connectStartedAt < NetworkService._JUST_STARTED_SECONDS * 1000
            ) {
                this.logger.debug('Connecting already, not reconnecting');
                return;
            }
            this.connectStartedAt = Date.now();
            // close current connection
            this.closeConnection();
            // reinstate
            this.reinstateConnection();
        } catch (error) {
            this.logger.error('Unable to reconnect', error);
        }
    };

    /**
     * Account lookups that decide a curve need a live socket. A quiet
     * connection hangs until the 40s call timeout and the answer is lost.
     */
    prepareForAccountLookup = async (): Promise<void> => {
        try {
            const state = this.connection?.getState?.();
            const quietFor = state?.secLastContact;
            const stale = !state?.online || (typeof quietFor === 'number' && quietFor > 8);
            if (!stale) {
                return;
            }
            this.reconnect();
            await new Promise((resolve) => {
                setTimeout(resolve, 1500);
            });
        } catch (error) {
            this.logger.error('Unable to prepare the connection for an account lookup', error);
        }
    };

    /**
     * Asynchronously sends a payload to the connected node and ensures that the response is valid by
     * matching the network ID.
     *
     * @param {Request} payload - The data object that needs to be sent to the connected node. Should contain an 'id'
     * property or it will be automatically assigned a unique identifier.
     * @returns {Promise<Response>} The response from the node. If the response is an object, it is augmented with
     * the original ID and network ID before being returned.
     * @throws {Error} Throws an error if the network ID in the response does not match the current network ID.
     *
     * @todo refining the error handling to distinguish between network issues and ID mismatches.
     */
    send = async <T extends Request, U extends Response>(payload: T): Promise<U | ErrorResponse> => {
        // check if connection is initiated
        if (!this.connection) {
            throw new Error('connection instance is not initiated in NetworkService class.');
        }

        // A client that gave up answers nothing: say so at once. A request that waits in it only ends at its
        // time-out, and is lost when the client is replaced.
        if (this.connectionGaveUp) {
            throw new Error('Not connected to the node.');
        }

        // TODO: reconnect stale connection
        if (!this.connection) {
            this.logger.debug('Sending to node - but no connection!?');
        } else {
            const latencyMax = Math.max(
                this.connection?.getState()?.secLastContact || 0,
                this.connection?.getState()?.latencyMs?.secAgo || 0,
                this.connection?.getState()?.fee?.secAgo || 0,
            );
            if (latencyMax > 5) {
                this.logger.debug('Sending to node, [high] latency max', latencyMax);
            }
        }

        const payloadWithNetworkId = {
            ...payload,
            id: `${payload.id || uuidv4()}.${this.network?.id.toHexString()}`,
        };

        const res = (await this.connection.send(payloadWithNetworkId, {
            timeoutSeconds: NetworkService._TIMEOUT_SECONDS,
        })) as Response;

        const [resId, resNetworkId] = res.id?.split('.') || [];

        if (resNetworkId !== this.network?.id.toHexString()) {
            throw new Error('Mismatched network ID in response.');
        }

        return { ...res, id: resId, __networkId: this.getNetwork().networkId } as U;
    };

    /**
     * Updates the network definitions and persists them to the `NetworkRepository`.
     */
    updateNetworkDefinitions = (force = false): Promise<void> => {
        const network = this.getNetwork();
        const key = network.id.toString();
        const endpoint = this.getConnectedEndpoint();
        const { connection } = this;
        const pending = this.definitionsRequests.get(key);
        if (pending?.connection === connection && pending?.endpoint === endpoint) return pending.promise;
        const isCurrent = () => this.network?.id.toString() === key && this.connection === connection &&
            this.getConnectedEndpoint() === endpoint;
        const promise = (async () => {
            try {
                const cached = await this.prepareNetworkDefinitions(network);
                if (!isCurrent()) return;
                const now = Date.now();
                const validCache = cached?.version === DEFINITION_CACHE_VERSION;
                const currentCache = validCache && cached.endpoint === endpoint;
                const age = now - (cached?.checkedAt ?? NaN);
                // a node that failed the check is asked again, also when the stored definitions are fresh
                const rejected = !!this.definitionsRejected.get(key)?.has(endpoint);
                if (!force && !rejected && currentCache && age >= 0 && age < DEFINITIONS_TTL_MS) {
                    this.scheduleDefinitionsRefresh(DEFINITIONS_TTL_MS - age);
                    return;
                }
                // The hash check ("unchanged") is for the node that gave the stored definitions. Another node
                // is asked for its full definitions (issue 627).
                const hash = validCache && cached.endpoint === endpoint
                    ? cached.definitions.rawDefinitions.hash : undefined;
                const request: ServerDefinitionsRequest = { command: 'server_definitions' };
                if (hash) request.hash = hash;
                const response = await this.send<ServerDefinitionsRequest, ServerDefinitionsResponse>(request);
                if (!isCurrent()) return;
                const envelope = response as ServerDefinitionsResponse;
                const reply = isPlainObject(envelope?.result) ? envelope.result : response;
                if (!isPlainObject(reply) || response?.error || reply.error || reply.status === 'error' ||
                    typeof reply.hash !== 'string' || !reply.hash) throw new Error('Invalid server definitions reply');
                const unchanged = hash && reply.hash === hash && !reply.FIELDS;
                // Network I/O is async. Defer the remaining schema work past screen interactions as well.
                await new Promise<void>((resolve) => { InteractionManager.runAfterInteractions(resolve); });
                if (!isCurrent()) return;
                const family = definitionFamily(network);
                // Definitions that do not agree with the built-in table are not stored and not used: the
                // last good ones stay, and the node is marked. Checked before the codec gets the table.
                const mismatches = family && !(unchanged && cached)
                    ? compareDefinitions(normalizeDefinitions(reply, network.nativeAsset?.asset), family) : [];
                if (mismatches.length && DefinitionsCheck.mode === 'enforce') {
                    this.markDefinitions(key, endpoint, true);
                    throw new DefinitionsMismatchError(mismatches);
                }
                let definitions = unchanged && cached ? cached.definitions
                    : createNetworkDefinitions(reply, network.nativeAsset?.asset);
                if (definitions !== cached?.definitions) {
                    if (family) {
                        if (mismatches.length) {
                            this.logger.warn('Network definitions do not agree with the built-in table (log only)',
                                new DefinitionsMismatchError(mismatches));
                        } else {
                            // for information: a bit with a built-in name that the node gives a second name
                            const second = flagNamesWithKnownValue(definitions.rawDefinitions, family);
                            if (second.length) {
                                this.logger.warn('Flag names of the network for bits with a built-in name',
                                    new DefinitionsMismatchError(second));
                            }
                        }
                        // the flag names of the table, and the list of the known names with other details
                        definitions = this.withFlagNames(definitions, family, network.nativeAsset?.asset);
                    } else {
                        this.withoutChangedNames(definitions);
                        // A network without a built-in table (a custom network, a network of a new amendment):
                        // its definitions are used as before. Only a log line when they agree with no table.
                        const differences = differencesWithNearestTable(definitions.rawDefinitions);
                        if (differences.length) {
                            this.logger.warn('Definitions of a network without a built-in table are used as given',
                                new DefinitionsMismatchError(differences));
                        }
                    }
                }
                this.markDefinitions(key, endpoint, false);
                const checkedAt = Date.now();
                const data = { ...definitions.rawDefinitions, __xamanDefinitionVersion: DEFINITION_CACHE_VERSION,
                    __xamanDefinitionsCheckedAt: checkedAt, __xamanDefinitionsEndpoint: endpoint };
                const source = JSON.stringify(data);
                // Persist the complete schema and freshness record together. Expiry never deletes usable data.
                NetworkRepository.update({ id: network.id, definitionsString: source });
                this.definitionsCache.set(key, { source, nativeAsset: network.nativeAsset?.asset || 'XRP',
                    definitions, version: DEFINITION_CACHE_VERSION, checkedAt, endpoint });
                this.scheduleDefinitionsRefresh(DEFINITIONS_TTL_MS);
            } catch (error) {
                this.logger.warn('Unable to refresh network definitions; keeping cached schema', error);
                if (isCurrent()) this.scheduleDefinitionsRefresh(DEFINITIONS_RETRY_MS);
            }
        })().finally(() => {
            if (this.definitionsRequests.get(key)?.promise === promise) this.definitionsRequests.delete(key);
        });
        this.definitionsRequests.set(key, { connection, endpoint, promise });
        return promise;
    };

    /**
     * Updates the network's enabled amendments by fetching and persisting them.
     */
    updateNetworkFeatures = () => {
        this.send<LedgerEntryRequest, LedgerEntryResponse<Amendments>>({
            command: 'ledger_entry',
            index: '7DB0788C020F02780A673DC74757F23823FA3014C1866E72CC4CD8B226CD6EF4',
        })
            .then((resp) => {
                // ignore if error happened
                if ('error' in resp || !resp.node || !Array.isArray(resp?.node?.Amendments)) {
                    return;
                }

                // persist the details
                NetworkRepository.update({
                    id: this.getNetwork().id,
                    amendments: resp.node.Amendments,
                });
            })
            .catch((error) => {
                this.logger.error('updateNetworkFeatures: ', error);
            });
    };

    /**
     * Updates the network reserve state by querying the server for current values and
     * persists any changes locally and to the `NetworkRepository`.
     */
    updateNetworkReserve = () => {
        this.send<ServerInfoRequest, ServerInfoResponse>({ command: 'server_info' })
            .then(async (resp) => {
                // ignore if error happened
                if ('error' in resp || typeof resp?.info?.validated_ledger !== 'object') {
                    return;
                }

                const { reserve_base_xrp, reserve_inc_xrp } = resp.info.validated_ledger;
                const { base, owner } = this.networkReserve!;

                if (reserve_base_xrp !== base || reserve_inc_xrp !== owner) {
                    this.logger.debug(`Network Base/Owner reserve changed to ${reserve_base_xrp}/${reserve_inc_xrp}`);

                    // store the changes locally
                    this.networkReserve = {
                        base: reserve_base_xrp,
                        owner: reserve_inc_xrp,
                    };

                    // persist new network base/owner reserve
                    NetworkRepository.update({
                        id: this.getNetwork().id,
                        baseReserve: reserve_base_xrp,
                        ownerReserve: reserve_inc_xrp,
                    });
                }
            })
            .catch((error) => {
                this.logger.error('updateNetworkReserve', error);
            });
    };

    /**
     * Normalizes the given endpoint URL based on predefined network configurations.
     *
     * This function performs the following operations:
     * - For cluster endpoints listed in the NetworkConfig, it appends the origin and user ID if they exist.
     * - For endpoints not listed in the default network list, it uses a custom proxy and includes the user ID.
     * - Otherwise, it returns the endpoint as is.
     *
     * @param {string} endpoint - The endpoint URL to be normalized.
     * @returns {string} The normalized endpoint URL.
     */
    normalizeEndpoint = (endpoint: string): string => {
        // for cluster endpoints, we add origin and userId if exist
        if (NetworkConfig.clusterEndpoints.includes(endpoint)) {
            return `${endpoint}${NetworkService._ORIGIN}${this.userId ? `?user_id=${this.userId}` : ''}`;
        }

        // if endpoint is not in the default white listed network list then use custom proxy for it
        const isDefaultNode = !!find(NetworkConfig.networks, (network) => network.nodes.includes(endpoint));
        const isDirectRpc = NetworkConfig.directRpcEndpoints.includes(endpoint);
        if (!isDefaultNode && !isDirectRpc) {
            // remove 'ws://' and 'wss://' from custom endpoint and add user id
            return `${NetworkConfig.customNodeProxy}/${endpoint.replace(/^wss?:\/\//, '')}${this.userId ? `?user_id=${this.userId}` : ''}`;
        }

        return endpoint;
    };

    /**
     * A new client for the current network, in the place of one that gave up.
     */
    renewConnection = () => {
        try {
            this.logger.debug('Connecting again with a new client');
            this.destroyConnection();
            this.connect();
        } catch (error) {
            this.logger.error('Unable to renew the connection', error);
        }
    };

    /**
     * Why the client in use has to be replaced, or undefined when it is fine or still has time.
     */
    private connectionProblem = (): string | undefined => {
        if (!this.connection) {
            return undefined;
        }
        if (this.connectionGaveUp) {
            return 'the client gave up';
        }

        let online: boolean | undefined;
        let silentFor: number | undefined;
        try {
            const state = this.connection.getState();
            online = state?.online;
            silentFor = typeof state?.secLastContact === 'number' ? state.secLastContact : undefined;
        } catch {
            // no state: decided on the time below
        }

        if (this.status === NetworkStateStatus.Connected) {
            if (online === false) {
                return 'connected, but the socket is not open';
            }
            if (typeof silentFor === 'number' && silentFor > NetworkService._SILENT_SECONDS) {
                return `connected, but nothing from the node for ${Math.round(silentFor)} seconds`;
            }
            return undefined;
        }

        const waiting = (Date.now() - this.connectStartedAt) / 1000;
        if (waiting > NetworkService._NOT_CONNECTED_SECONDS) {
            return `not connected ${Math.round(waiting)} seconds after the last try`;
        }
        return undefined;
    };

    private inUseWithNetwork = (): boolean =>
        AppService.currentAppState === AppStateStatus.Active && AppService.netStatus === NetStateStatus.Connected;

    /**
     * The watch: a connection with a problem gets a new client after the pause of the moment. Nothing is done
     * while the app is not in use or the phone has no network; the next look after that takes it up again.
     */
    watchConnection = () => {
        if (this.retryTimer || !this.inUseWithNetwork()) {
            return;
        }
        const stale = this.staleLedgerProblem();
        if (stale) {
            this.leaveStaleNode(stale);
            return;
        }
        if (this.connectionProblem()) {
            this.scheduleRetry();
        }
    };

    /* The ledger data of the node is fresh ============================================================ */

    /**
     * True when the app knew of a new validated ledger a short time ago: the data to sign with is not old.
     */
    isLedgerFresh = (): boolean => {
        return (
            this.ledgerFreshAt > 0 && Date.now() - this.ledgerFreshAt <= NetworkService._STALE_LEDGER_SECONDS * 1000
        );
    };

    /**
     * Resolves when the ledger data is fresh. When it is not, the app does not wait for the watch: a node with
     * old data is left at once. Rejects when no node gave fresh data in the time of the wait.
     */
    whenLedgerFresh = (waitSeconds: number = NetworkService._FRESH_LEDGER_WAIT_SECONDS): Promise<void> => {
        if (this.isLedgerFresh()) {
            return Promise.resolve();
        }
        return new Promise<void>((resolve, reject) => {
            let timer: ReturnType<typeof setTimeout> | undefined;
            const done = () => {
                clearTimeout(timer);
                this.removeListener('ledgerFresh', done);
                resolve();
            };
            timer = setTimeout(() => {
                this.removeListener('ledgerFresh', done);
                reject(new Error(Localize.t('global.unableToGetLastClosedLedger')));
            }, waitSeconds * 1000);
            this.addListener('ledgerFresh', done);

            // look now, not at the next turn of the watch
            if (!this.retryTimer) {
                const stale = this.staleLedgerProblem();
                if (stale) {
                    this.leaveStaleNode(stale);
                }
            }
        });
    };

    /**
     * The connection is not replaced for another node while this request waits for its answer (a submit: its
     * answer is the result the user sees).
     */
    keepConnectionFor = <T>(request: Promise<T>): Promise<T> => {
        this.connectionHolds += 1;
        const release = () => {
            this.connectionHolds = Math.max(0, this.connectionHolds - 1);
        };
        request.then(release, release);
        return request;
    };

    private resetLedgerFreshness = () => {
        this.ledgerFreshAt = 0;
        this.ledgerGraceFrom = Date.now();
        this.clientLedgerIndex = 0;
        this.nodeClock = undefined;
        this.waitingForFreshLedger = false;
        this.staleRounds = 0;
        this.staleRetryCount = 0;
        this.avoidedNodes.clear();
    };

    /**
     * The app knows of a validated ledger that is new now, or that closed `age` seconds ago.
     */
    private markLedgerFresh = (age: number = 0) => {
        const at = Date.now() - Math.max(0, age) * 1000;
        if (at > this.ledgerFreshAt) {
            this.ledgerFreshAt = at;
        }
        if (!this.isLedgerFresh()) {
            return;
        }
        this.staleRounds = 0;
        this.staleRetryCount = 0;
        if (this.waitingForFreshLedger) {
            this.waitingForFreshLedger = false;
            if (this.connection?.getState()?.online) {
                this.setConnectionStatus(NetworkStateStatus.Connected);
            }
        }
        this.emit('ledgerFresh');
    };

    /**
     * A validated ledger from the client in use. It counts as fresh when it is a new one for this client and,
     * when the time of the node is known, it closed a short time ago (a node that is far behind and catches
     * up sends new ledgers too).
     */
    private onLedger = (message: any) => {
        const index = Number(message?.ledger_index);
        if (!Number.isFinite(index) || index <= this.clientLedgerIndex) {
            return;
        }
        this.clientLedgerIndex = index;

        const closed = Number(message?.ledger_time);
        if (this.nodeClock && Number.isFinite(closed) && closed > 0) {
            const nodeNow = this.nodeClock.node + (Date.now() - this.nodeClock.at);
            const age = (nodeNow - (closed + RIPPLE_EPOCH_SECONDS) * 1000) / 1000;
            if (age > NetworkService._STALE_LEDGER_SECONDS) {
                return;
            }
            this.markLedgerFresh(age);
            return;
        }
        this.markLedgerFresh();
    };

    /**
     * What the node says about itself, once for each connect: how old its validated ledger is, and its time.
     * A node that is behind is left at once; a healthy node is known as fresh without the wait for a ledger.
     */
    private askNodeLedgerAge = (client: XrplClient) => {
        Promise.resolve()
            .then(() => client.send({ command: 'server_info' }, { timeoutSeconds: 10 }))
            .then((response: any) => {
                if (this.connection !== client) {
                    return;
                }
                const info = response?.info;
                const nodeTime = parseNodeTime(info?.time);
                if (nodeTime) {
                    this.nodeClock = { node: nodeTime, at: Date.now() };
                }
                const age = Number(info?.validated_ledger?.age);
                if (!info?.validated_ledger || !Number.isFinite(age)) {
                    return;
                }
                if (age > NetworkService._STALE_LEDGER_SECONDS) {
                    if (this.inUseWithNetwork() && !this.retryTimer) {
                        this.leaveStaleNode(`the node says that its validated ledger is ${Math.round(age)} seconds old`);
                    }
                    return;
                }
                const seq = Number(info.validated_ledger.seq);
                if (Number.isFinite(seq) && seq > this.clientLedgerIndex) {
                    this.clientLedgerIndex = seq;
                }
                this.markLedgerFresh(age);
            })
            .catch(() => undefined);
    };

    /**
     * Why the ledger data of the node is old, or undefined when it is fresh or the node still has its time.
     */
    private staleLedgerProblem = (): string | undefined => {
        if (!this.connection) {
            return undefined;
        }
        let online: boolean | undefined;
        try {
            online = this.connection.getState()?.online;
        } catch {
            online = undefined;
        }
        // a socket that is not open is the other problem (connectionProblem)
        if (!online) {
            return undefined;
        }
        const now = Date.now();
        if (now - this.ledgerGraceFrom < NetworkService._LEDGER_GRACE_SECONDS * 1000) {
            return undefined;
        }
        if (this.isLedgerFresh()) {
            return undefined;
        }
        return this.ledgerFreshAt
            ? `connected, but no new validated ledger for ${Math.round((now - this.ledgerFreshAt) / 1000)} seconds`
            : 'connected, but the node gave no new validated ledger';
    };

    /**
     * The node has old ledger data: a new client, on the next node of the network when there is one. The node
     * that is left comes last in the list for a while. When every node was tried, the tries go on with a
     * pause that doubles (as for a connection that died), and the app says "Disconnected".
     */
    private leaveStaleNode = (reason: string) => {
        const leave = () => {
            // a submit waits for its answer on this connection: after it
            if (this.connectionHolds > 0) {
                this.retryTimer = setTimeout(() => {
                    this.retryTimer = undefined;
                    if (this.inUseWithNetwork() && !this.isLedgerFresh()) {
                        leave();
                    }
                }, 1000);
                return;
            }
            this.logger.warn(`New connection to the node: ${reason}`);
            CrashReporter.breadcrumb('network stale ledger');
            let current: string | undefined;
            try {
                current = this.endpointOf.get(String(this.connection?.getState()?.server?.uri));
            } catch {
                current = undefined;
            }
            if (current) {
                this.avoidedNodes.set(current, Date.now() + NetworkService._AVOID_NODE_SECONDS * 1000);
            }
            this.waitingForFreshLedger = true;
            this.staleRounds += 1;
            // the next node gets its time
            this.ledgerGraceFrom = Date.now();
            this.renewConnection();
        };

        const nodes = this.getNetwork().nodes.length;
        if (this.staleRounds < nodes - 1) {
            // a node of this network that was not tried yet
            leave();
            return;
        }

        // every node was tried
        this.waitingForFreshLedger = true;
        this.setConnectionStatus(NetworkStateStatus.Disconnected);
        const seconds = Math.min(
            NetworkService._RETRY_FIRST_SECONDS * 2 ** Math.min(this.staleRetryCount, 10),
            NetworkService._RETRY_MAX_SECONDS,
        );
        this.staleRetryCount += 1;
        this.retryTimer = setTimeout(() => {
            this.retryTimer = undefined;
            if (!this.inUseWithNetwork() || this.isLedgerFresh()) {
                return;
            }
            leave();
        }, seconds * 1000);
    };

    private startWatch = () => {
        if (!this.watchTimer) {
            this.watchTimer = setInterval(this.watchConnection, NetworkService._WATCH_SECONDS * 1000);
        }
    };

    private stopWatch = () => {
        clearInterval(this.watchTimer);
        this.watchTimer = undefined;
    };

    /**
     * A new client after a pause that doubles each time (exponential backoff), for as long as it takes.
     * When the pause is over and the app is not in use, or the phone has no network, nothing is done: the
     * watch, or the return of the network or the user (`reconnect`), takes it up again.
     */
    private scheduleRetry = () => {
        if (this.retryTimer) {
            return;
        }

        // exponential backoff with a ceiling (the exponent has a ceiling too: no huge number after days)
        const seconds = Math.min(
            NetworkService._RETRY_FIRST_SECONDS * 2 ** Math.min(this.retryCount, 10),
            NetworkService._RETRY_MAX_SECONDS,
        );
        this.retryCount += 1;

        this.retryTimer = setTimeout(() => {
            this.retryTimer = undefined;

            if (!this.inUseWithNetwork()) {
                return;
            }
            const problem = this.connectionProblem();
            if (!problem) {
                return;
            }

            this.logger.warn(`New connection to the node: ${problem}`);
            this.renewConnection();
        }, seconds * 1000);
    };

    private clearRetry = () => {
        clearTimeout(this.retryTimer);
        this.retryTimer = undefined;
    };

    /**
     * Logs socket errors
     * @param error
     */
    onError = (error?: any) => {
        // set connection status
        this.setConnectionStatus(NetworkStateStatus.Disconnected);

        // The last attempt of the client failed and it closed itself (a network with one node; with more
        // nodes it goes on to the next node by itself). Nothing starts it again, so the app does.
        if (CLIENT_GAVE_UP.test(String(error?.message ?? ''))) {
            this.connectionGaveUp = true;
            this.scheduleRetry();
        } else {
            // the client goes on by itself (the next attempt, the next node): it gets its time again
            this.connectStartedAt = Date.now();
        }

        // show error if necessary
        if (!this.lastNetworkErrorId || !this.network?.id.equals(this.lastNetworkErrorId)) {
            this.showConnectionProblem();
            this.lastNetworkErrorId = this.getNetwork().id;
        }

        this.logger.error('Socket Error: ', error || 'Tried all nodes!');
        CrashReporter.breadcrumb('network error');
    };

    /**
     * xrpl-client moved to the next node in the network's endpoint list.
     * The label updates on `online` (onConnect) once that uplink is actually up.
     */
    onNodeSwitch = (endpoint: string) => {
        this.logger.debug(`Switching uplink to ${this.displayEndpoint(endpoint)}`);
    };

    /**
     * Triggers when socket connected
     */
    onConnect = () => {
        // fetch connected node from connection
        const { uri, publicKey } = this.connection!.getState().server;

        // clean up before print
        const connectedNode = this.displayEndpoint(uri);
        this.connectedEndpoint = connectedNode;

        // change network status. After a node with old ledger data: "Connected" comes with fresh data.
        this.setConnectionStatus(
            this.waitingForFreshLedger ? NetworkStateStatus.Connecting : NetworkStateStatus.Connected,
        );
        // the ledgers of this connection are counted from here
        this.clientLedgerIndex = 0;
        this.nodeClock = undefined;
        this.askNodeLedgerAge(this.connection!);

        // connected: the next problem starts with a short pause again
        this.connectionGaveUp = false;
        this.retryCount = 0;
        this.clearRetry();

        // log the connection
        this.logger.debug(`Connected to node ${connectedNode} [${publicKey}]`);
        CrashReporter.breadcrumb('network connected');

        // run post connect functions
        [this.updateNetworkReserve, this.updateNetworkDefinitions, this.updateNetworkFeatures].forEach((fn) => fn());

        // emit on connect event
        this.emit('connect', this.getNetwork());
    };

    /**
     * Triggers when socket close
     */
    onClose = () => {
        // change socket status
        this.setConnectionStatus(NetworkStateStatus.Disconnected);

        // the client connects again by itself: it gets its time before the watch replaces it
        this.connectStartedAt = Date.now();

        // log that socked is closed
        this.logger.warn('Socket closed');
        CrashReporter.breadcrumb('network closed');
    };

    /**
     * Establishes a network connection using predefined or custom nodes.
     *
     * This method initiates the connection by:
     * - Setting the connection status to 'Connecting'.
     * - Determining the nodes to connect based on the network type.
     * - Instantiating a new `XrplClient` with specified nodes and configuration.
     * - Setting up event listeners for various connection states ('online', 'offline', and 'error').
     *
     * @throws Will log an error if connection instantiation fails or event listeners encounter an issue.
     *
     */
    connect = () => {
        // set the connection status to connecting
        this.connectedEndpoint = undefined;
        this.setConnectionStatus(NetworkStateStatus.Connecting);

        // get default node for selected network
        const { defaultNode, nodes } = this.getNetwork();

        const now = Date.now();
        const avoidedUntil = (endpoint: string) => {
            const until = this.avoidedNodes.get(endpoint) ?? 0;
            return until > now ? until : 0;
        };
        const listed = nodes
            .flatMap((node) => node.endpoint)
            .sort((x, y) => {
                return x === defaultNode.endpoint ? -1 : y === defaultNode.endpoint ? 1 : 0;
            });
        // a node that was left for old ledger data comes last (the one that was left first is tried first)
        const ordered = [
            ...listed.filter((endpoint) => !avoidedUntil(endpoint)),
            ...listed.filter((endpoint) => avoidedUntil(endpoint)).sort((x, y) => avoidedUntil(x) - avoidedUntil(y)),
        ];
        this.endpointOf.clear();
        const endpoints = ordered.map((endpoint) => {
            const address = this.normalizeEndpoint(endpoint);
            this.endpointOf.set(address, endpoint);
            return address;
        });

        // the first connect on this network: the node gets its time
        if (!this.ledgerGraceFrom) {
            this.ledgerGraceFrom = now;
        }

        // a new client: it has not given up yet (the number of retries stays, for the length of the pause)
        this.connectionGaveUp = false;
        this.clearRetry();
        this.connectStartedAt = Date.now();
        this.startWatch();

        const client = new XrplClient(endpoints, {
            maxConnectionAttempts: 3,
            assumeOfflineAfterSeconds: 10,
            connectAttemptTimeoutSeconds: 4,
        });
        this.connection = client;

        this.logger.debug('Connection created');
        // setInterval(() => {
        //     this.logger.debug('Connection status', this.connection?.getState().server.publicKey);
        // }, 2000);

        // only the client in use speaks: a client that was replaced can still report that it closed
        const whenCurrent = <A extends unknown[]>(handler: (...args: A) => void) => (...args: A) => {
            if (this.connection === client) {
                handler(...args);
            }
        };

        client.on('online', whenCurrent(this.onConnect));
        client.on('offline', whenCurrent(this.onClose));
        client.on('error', whenCurrent(this.onError));
        client.on('round', whenCurrent(this.onError));
        client.on('nodeswitch', whenCurrent(this.onNodeSwitch));
        client.on('ledger', whenCurrent(this.onLedger));

        // what other parts of the app listen to goes on with this client
        this.clientListeners.forEach(({ event, fn }) => client.addListener(event, fn));
    };
}

export default new NetworkService();
