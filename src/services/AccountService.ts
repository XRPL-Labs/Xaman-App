/**
 * AccountService
 * Subscribe to account changes and transactions
 * This is the service we use for update accounts real time details and listen for ledger transactions
 */

import BigNumber from 'bignumber.js';

import EventEmitter from 'events';
import { addIssuerHolder, type IssuerHolders } from '@common/utils/issuerHolders';
import { get, keys, map } from 'lodash';

import { CurrencyModel, TrustLineModel } from '@store/models';
import { AccountRepository, AmmPairRepository, CoreRepository, CurrencyRepository } from '@store/repositories';

import { RewardInformation } from '@store/models/objects/accountDetails';

import Meta from '@common/libs/ledger/parser/meta';
import { AmountParser } from '@common/libs/ledger/parser/common';

import NetworkService from '@services/NetworkService';
import LoggerService, { LoggerInstance } from '@services/LoggerService';
import LedgerService from '@services/LedgerService';

import {
    SubscribeRequest,
    SubscribeResponse,
    TransactionStream,
    UnsubscribeRequest,
    UnsubscribeResponse,
} from '@common/libs/ledger/types/methods';
import { AccountTypes } from '@store/types';
import BackendService from './BackendService';
import { extAssetsOrEmpty } from './extAssetsOrEmpty';
import { accountDetailsId } from '@common/helpers/accountNetwork';

// The complete holder index of an account that issues nothing: one shared empty map, so that a sync of such an
// account gives Home no new value (and no new build of its token list).
const NO_HOLDERS: IssuerHolders = new Map();

/* Events  ==================================================================== */
export type AccountServiceEvent = {
    issuerHoldersUpdated: (address: string) => void;
    transaction: (transaction: TransactionStream, effectedAccounts: Array<string>) => void;
};

declare interface AccountService {
    on<U extends keyof AccountServiceEvent>(event: U, listener: AccountServiceEvent[U]): this;
    off<U extends keyof AccountServiceEvent>(event: U, listener: AccountServiceEvent[U]): this;
    emit<U extends keyof AccountServiceEvent>(event: U, ...args: Parameters<AccountServiceEvent[U]>): boolean;
}
/* Service  ==================================================================== */
class AccountService extends EventEmitter {
    private transactionListener: any;

    private accounts?: string[];
    private logger: LoggerInstance;
    // Home needs only the selected account's most recent complete snapshot.
    private issuerHolders?: { detailsId: string; groups: IssuerHolders };

    getIssuerHolders = (address: string, network: { id: { toString(): string } } | undefined) =>
        network?.id && this.issuerHolders?.detailsId === accountDetailsId(address, network)
            ? this.issuerHolders.groups : undefined;

    private accountUpdateRequests = new Map<string, symbol>();
    private balanceChecks = new Map<string, number>();
    private balanceQueue: Promise<void> = Promise.resolve();

    constructor() {
        super();

        this.accounts = undefined;
        this.logger = LoggerService.createLogger('Account');
    }

    initialize = (): Promise<void> => {
        return new Promise<void>((resolve, reject) => {
            try {
                // set current default account
                this.loadAccounts();

                // add listeners for account changes
                AccountRepository.on('accountCreate', this.onAccountsChange);
                AccountRepository.on('accountRemove', this.onAccountsChange);

                // Account switched, selectively update account details & TrustLines
                CoreRepository.on('switchAccount', (accountAddress) => {
                    this.updateAccountsDetails([accountAddress]);
                    BackendService.action('switchaccount', accountAddress);
                });

                // on network service connect
                NetworkService.on('connect', this.onNetworkConnect);

                resolve();
            } catch (e) {
                reject(e);
            }
        });
    };

    /**
     * Load accounts from data store
     */
    loadAccounts = () => {
        // fetch accounts from store
        const accounts = AccountRepository.getAccounts();

        // no account is present in the app
        if (accounts.length === 0) {
            this.accounts = [];
            return;
        }

        // log the existent accounts in the session log
        this.logger.debug(
            `Presented accounts: ${accounts.reduce(
                (account, item) =>
                    `${account}\n${item.address}-${item.accessLevel} ${
                        item.flags?.disableMasterKey ? '[MasterDisabled]' : ''
                    } ${item.type !== AccountTypes.Regular ? `[${item.type}]` : ''}`,
                '',
            )}`,
        );

        this.accounts = accounts.flatMap((account) => account.address);
    };

    /**
     * Watch for any account added or removed in store
     */
    onAccountsChange = () => {
        // unsubscribe from old list
        this.unsubscribe();

        // reload accounts
        this.loadAccounts();

        // subscribe again on new account list
        this.subscribe();

        // update accounts info
        this.updateAccountsDetails();
    };

    /**
     * Update the details when connect to the network
     */
    onNetworkConnect = () => {
        // no account
        if (!this.accounts?.length) {
            return;
        }

        // subscribe accounts for transactions stream
        this.subscribe();

        // update all account details
        this.updateAccountsDetails();

        // register on transaction event handler
        this.setTransactionListener();
    };

    /**
     * Set transaction listener if not set
     */
    setTransactionListener = () => {
        // if already any listener remove it
        if (this.transactionListener) {
            NetworkService.offEvent('transaction', this.transactionHandler);
        }
        // create the new listener
        this.transactionListener = NetworkService.onEvent('transaction', this.transactionHandler);
    };

    /**
     * Handle stream transactions on subscribed accounts
     */
    transactionHandler = (tx: TransactionStream) => {
        const { transaction, meta } = tx;

        if (typeof transaction === 'object' && typeof meta === 'object') {
            this.logger.debug(`transactionHandler [${get(transaction, 'hash', 'NO_HASH')}]`);

            // get effected accounts
            const balanceChangesAccounts = keys(new Meta(meta).parseBalanceChanges());
            const ownerCountChangesAccounts = map(new Meta(meta).parseOwnerCountChanges(), 'address');

            const effectedAccounts = [
                ...new Set([...balanceChangesAccounts, ...ownerCountChangesAccounts, transaction.Account]),
            ];
            const effectedOwnAccounts = this.accounts?.filter((acc) => effectedAccounts.includes(acc));

            if (effectedOwnAccounts?.length) {
                // update account details only for own effected accounts
                this.updateAccountsDetails(effectedOwnAccounts);

                // emit onTransaction event
                this.emit('transaction', transaction, effectedOwnAccounts);
            }
        }
    };

    /**
     * Update account info, contain balance etc ...
     */
    updateAccountInfo = async (account: string) => {
        const network = NetworkService.getNetwork();
        const detailsId = accountDetailsId(account, network);
        const context = this.getNetworkContext(network);
        const request = Symbol(account);
        this.accountUpdateRequests.set(account, request);
        const current = () => this.accountUpdateRequests.get(account) === request && this.isCurrentNetwork(context);
        try {
            // fetch account info from ledger
            const accountInfo = await LedgerService.getAccountInfo(account);
            if (!current()) return;

            if (!accountInfo) {
                this.logger.warn(`updateAccountInfo [${account}]: got empty response`);
                return;
            }

            // if there is any error in the response return and ignore fetching the account lines
            if ('error' in accountInfo) {
                // account not found reset account to default state
                if (get(accountInfo, 'error') === 'actNotFound') {
                    if (this.issuerHolders?.detailsId === detailsId) {
                        this.issuerHolders = undefined;
                        this.emit('issuerHoldersUpdated', account);
                    }
                    // reset account details to default
                    await AccountRepository.updateDetails(account, {
                        id: detailsId,
                        network,
                        ownerCount: 0,
                        sequence: 0,
                        balance: 0,
                        flagsString: JSON.stringify({}),
                        regularKey: '',
                        domain: '',
                        emailHash: '',
                        messageKey: '',
                        importSequence: 0,
                        reward: {} as any,
                        lines: [] as any,
                    }, current);
                }

                // log the error and return
                this.logger.warn(`updateAccountInfo [${account}]:`, accountInfo?.error);
                return;
            }
            const { account_data, account_flags } = accountInfo;
            // Now fetch the Account Lines (TrustLines), but only for the currently selected accounts
            const updateAccountLinesIf = CoreRepository?.getDefaultAccount()?.address === account;
            let holders: IssuerHolders | undefined;
            const lines = updateAccountLinesIf
                ? ((await this.getNormalizedAccountLines(account, network, {
                    defaultRipple: account_flags?.defaultRipple,
                    onHolders: groups => { holders = groups; },
                })) as unknown as Realm.List<TrustLineModel>)
                : undefined;
            if (!current()) return;

            // update account info
            await AccountRepository.updateDetails(account, {
                id: detailsId,
                network,
                ownerCount: account_data?.OwnerCount ?? 0,
                sequence: account_data?.Sequence ?? 0,
                balance: new AmountParser(account_data?.Balance).dropsToNative().toNumber(),
                flagsString: JSON.stringify(account_flags),
                regularKey: account_data?.RegularKey ?? '',
                domain: account_data?.Domain ?? '',
                emailHash: account_data?.EmailHash ?? '',
                messageKey: account_data?.MessageKey ?? '',
                lines,
                accountIndex: account_data?.AccountIndex,
                reward: {
                    rewardAccumulator: account_data?.RewardAccumulator,
                    rewardLgrFirst: account_data?.RewardLgrFirst,
                    rewardLgrLast: account_data?.RewardLgrLast,
                    rewardTime: account_data?.RewardTime,
                } as unknown as RewardInformation,
            }, current);
            if (updateAccountLinesIf && current() && CoreRepository.getDefaultAccount()?.address === account) {
                const previous = this.issuerHolders?.detailsId === detailsId ? this.issuerHolders.groups : undefined;
                this.issuerHolders = holders ? { detailsId, groups: holders } : undefined;
                // An account that issues nothing gets the same empty index again: nothing to tell Home. An issuer
                // gets a new index with each sync: its list builds again (its version is the account sequence).
                if (holders !== previous) this.emit('issuerHoldersUpdated', account);
            }
        } finally {
            if (this.accountUpdateRequests.get(account) === request) this.accountUpdateRequests.delete(account);
        }
    };

    private getNetworkContext = (network = NetworkService.getNetwork()): string =>
        JSON.stringify([network.id?.toString(), network.key, network.networkId]);

    private isCurrentNetwork = (context: string): boolean => {
        try {
            return this.getNetworkContext() === context;
        } catch {
            return false;
        }
    };

    /**
     * Get normalized account lines
     */
    getNormalizedAccountLines = async (
        account: string,
        network = NetworkService.getNetwork(),
        options: { defaultRipple?: boolean; onHolders?: (index: IssuerHolders) => void } = {},
    ): Promise<Partial<TrustLineModel>[]> => {
        const context = this.getNetworkContext(network);
        const detailsId = accountDetailsId(account, network);
        const { defaultRipple, onHolders } = options;
        const index: IssuerHolders = new Map();
        let complete = false;
        const [accountLines, accountObligations, mptokens, extAssets] = await Promise.all([
            LedgerService.getFilteredAccountLines(account,
                onHolders && (line => addIssuerHolder(index, line, defaultRipple)),
                onHolders && (() => { complete = true; }),
            ),
            LedgerService.getAccountObligations(account),
            // No MPT on non-XRPL
            ...(network.name.toLowerCase().match(/xahau/)
                ? [Promise.resolve([])]
                : [LedgerService.getAccountMPTFullDetails(account)]),
            extAssetsOrEmpty(BackendService.getAccountExtAssets(account), (error) => {
                this.logger.warn('Unable to get ext assets, continuing with ledger balances', error);
            }),
        ]);
        if (!this.isCurrentNetwork(context)) return [];
        if (onHolders && complete) {
            // Lines of holders only for an account that really issues: the flag DefaultRipple, or a token of it in
            // circulation. Each account can get a line from a stranger, in a currency that the stranger picks:
            // for each other account the token list stays as it was.
            const issues = !!defaultRipple || accountObligations.length > 0;
            onHolders(issues && index.size > 0 ? index : NO_HOLDERS);
        }

        this.logger.debug('Getting Normalised Account Lines for ', account);

        const combinedLines = [...accountLines, ...accountObligations, ...mptokens, ...extAssets];

        const lines = await Promise.all(
            combinedLines.map(async (line) => {
                const currency = await CurrencyRepository.upsert({
                    id: `${line.account}.${line.currency}`,
                    issuer: line.account,
                    currencyCode: line.currency,
                });

                let { balance } = line;
                // in case of IOU Escrow we deduct the locked balance from actual balance
                if (line.locked_balance) {
                    balance = new BigNumber(balance).minus(new BigNumber(line.locked_balance)).toString();
                }

                const order = (line as unknown as any)?.order;

                return {
                    id: `${detailsId}.${currency.id}`,
                    ...(order && typeof order === 'number' ? { order } : {}),
                    currency,
                    balance,
                    no_ripple: line.no_ripple ?? false,
                    no_ripple_peer: line.no_ripple_peer ?? false,
                    limit: line.limit,
                    limit_peer: line.limit_peer,
                    quality_in: line.quality_in ?? 0,
                    quality_out: line.quality_out ?? 0,
                    authorized: line.authorized ?? false,
                    peer_authorized: line.peer_authorized ?? false,
                    freeze: line.freeze ?? false,
                    freeze_peer: line.freeze_peer ?? false,
                    obligation: line.obligation ?? false,
                };
            }),
        );
        return this.isCurrentNetwork(context) ? lines : [];
    };

    updateAMMPairs = async (address: string) => {
        const account = AccountRepository.findOne({ address });

        if (!account || !account.lines || account.lines.length === 0) {
            return;
        }

        await Promise.all(
            account.lines
                .filter((line) => line.isLiquidityPoolToken())
                .map(async (line) => {
                    const ammInfoResp = await LedgerService.getAMMInfo(line.currency.issuer);

                    if ('error' in ammInfoResp) {
                        // just ignore
                        return;
                    }

                    const { amount, amount2, lp_token } = ammInfoResp.amm;

                    // check if we are setting correct amm pair
                    if (lp_token.currency !== line.currency.currencyCode || lp_token.issuer !== line.currency.issuer) {
                        throw new Error('Mismatch on lp_token data!');
                    }

                    const pairs: Array<string | CurrencyModel> = [];

                    for (const pair of [amount, amount2]) {
                        // native currency
                        if (typeof pair === 'string') {
                            pairs.push(NetworkService.getNativeAsset());
                        } else if (typeof pair === 'object' && 'currency' in pair) {
                            // IOU
                            pairs.push(
                                await CurrencyRepository.upsert({
                                    id: `${pair.issuer}.${pair.currency}`,
                                    issuer: pair.issuer,
                                    currencyCode: pair.currency,
                                }),
                            );
                        }
                    }

                    // no pair found ??
                    if (pairs.length === 0) {
                        return;
                    }

                    await AmmPairRepository.upsert({
                        id: lp_token.currency, // using lp token currency as pair identifier
                        pairs: pairs as unknown as Realm.List<string | CurrencyModel>,
                        line,
                    });
                }),
        );
    };

    /**
     * A light check of the stored balance of some own accounts (the rows of the account switcher that are in
     * view): one `account_info` per account, one at a time, and for each account at most once a minute per
     * network. The stored details are updated only when the balance is not the stored one. The transaction
     * stream keeps the accounts up to date; this catches what the stream did not bring.
     */
    checkBalances = (addresses: string[]): Promise<void> => {
        // one queue for all calls: a list that comes to rest many times still asks one account at a time
        this.balanceQueue = this.balanceQueue.then(() => this.checkBalancesNow(addresses)).catch(() => {});
        return this.balanceQueue;
    };

    private checkBalancesNow = async (addresses: string[]) => {
        if (!this.accounts?.length || !NetworkService.isConnected()) return;
        const network = NetworkService.getNetwork();
        const context = this.getNetworkContext(network);
        for (const address of addresses) {
            if (!this.accounts?.includes(address)) continue;
            const id = accountDetailsId(address, network);
            if (Date.now() - (this.balanceChecks.get(id) ?? -Infinity) < 60000) continue;
            try {
                const info = await LedgerService.getAccountInfo(address);
                if (!this.isCurrentNetwork(context)) return;
                // an answer of the ledger, also "account not found": this account is done for a minute
                this.balanceChecks.set(id, Date.now());
                const drops = info && !('error' in info) ? info.account_data?.Balance : undefined;
                if (typeof drops !== 'string') continue;
                const balance = new AmountParser(drops).dropsToNative().toNumber();
                const stored = AccountRepository.findOne({ address })?.balance;
                if (stored !== balance) await this.updateAccountInfo(address);
            } catch (error) {
                this.logger.warn(`checkBalances [${address}]`, error);
            }
        }
    };

    /**
     * Update accounts details through socket request
     * this will contain account trustLines etc ...
     */
    updateAccountsDetails = async (include?: string[]) => {
        if (!this.accounts?.length) {
            return;
        }

        for (const account of this.accounts) {
            // check if include present
            if (Array.isArray(include) && include.length > 0) {
                if (!include.includes(account)) continue;
            }

            await this.updateAccountInfo(account).catch((error: Error) => {
                this.logger.error(`Update account info [${account}] `, error);
            });

            await this.updateAMMPairs(account).catch((error: Error) => {
                this.logger.error(`Update amm pairs [${account}] `, error);
            });
        }
    };

    /**
     * Unsubscribe for streaming
     */
    unsubscribe() {
        if (!this.accounts?.length) {
            return;
        }

        this.logger.debug(`Unsubscribe from ${this.accounts.length} accounts`, this.accounts);

        NetworkService.send<UnsubscribeRequest, UnsubscribeResponse>({
            command: 'unsubscribe',
            accounts: this.accounts,
        }).catch((error) => {
            this.logger.warn('unsubscribe', error);
        });
    }

    /**
     * Subscribe for streaming
     */
    subscribe() {
        if (!this.accounts?.length) {
            return;
        }

        this.logger.debug(`Subscribe to ${this.accounts.length} accounts`, this.accounts);

        NetworkService.send<SubscribeRequest, SubscribeResponse>({
            command: 'subscribe',
            accounts: this.accounts,
        }).catch((error: Error) => {
            this.logger.warn('subscribe', error);
        });
    }
}

export default new AccountService();
