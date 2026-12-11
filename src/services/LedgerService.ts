/**
 * LedgerService service
 * fetching details from ledger - submit/verify transaction
 */
import EventEmitter from 'events';
import BigNumber from 'bignumber.js';
import { MPT_MAX_AMOUNT, mptRawToDisplay } from '@common/utils/mptAmount';
import { has, map, isEmpty, assign, startsWith } from 'lodash';

import { NetworkConfig } from '@common/constants';

import { SubmitResultType, VerifyResultType } from '@common/libs/ledger/types';

import { NetworkType } from '@store/types';

import { AmountParser } from '@common/libs/ledger/parser/common';
import { RippleStateToTrustLine } from '@common/libs/ledger/parser/entry';

import { LedgerEntryFlags } from '@common/constants/flags';

import NetworkService from '@services/NetworkService';
import { recoverSubmitAfterSendError, submitNetworkFromConnection } from '@services/submitRecovery';
import { submittedBlobHash } from '@services/submittedBlobHash';
import LoggerService, { LoggerInstance } from '@services/LoggerService';
import {
    AccountInfoRequest,
    AccountLinesTrustline,
    AccountNFToken,
    AccountNFTsRequest,
    AccountObjectsRequest,
    AccountObjectsResponse,
    AccountTxRequest,
    AccountTxResponse,
    GatewayBalancesRequest,
    GatewayBalancesResponse,
    LedgerDataRequest,
    LedgerDataResponse,
    LedgerEntryRequest,
    LedgerEntryResponse,
    ServerInfoRequest,
    TxRequest,
    TxResponse,
    ServerInfoResponse,
    AccountInfoResponse,
    SubmitRequest,
    AccountNFTsResponse,
    SubmitResponse,
    AMMInfoRequest,
    AMMInfoResponse,
    NFTSellOffersRequest,
    NFTSellOffersResponse,
} from '@common/libs/ledger/types/methods';
import { LedgerEntry, MPToken, MPTokenIssuance, RippleState, URIToken } from '@common/libs/ledger/types/ledger';
import { IssuedCurrency } from '@common/libs/ledger/types/common';
import { LedgerEntryTypes } from '@common/libs/ledger/types/enums';
import { SimulateRequest } from '@common/libs/ledger/types/methods/submit';
import { TransactionJson } from '@common/libs/ledger/types/transaction';
import { DecodeMPTokenIssuanceToIssuer } from '@common/utils/codec';
import { NFTOpenOffer, countNFTPages, nftokenOpenOffers, uriTokenOpenOffers } from '@common/utils/nft';

/* Types  ==================================================================== */
export type LedgerServiceEvent = {
    submitTransaction: (
        blob: string,
        hash: string,
        network: { id: number; node: string; type: NetworkType; key: string },
        feeBlob?: string,
        feeHash?: string,
    ) => void;
};

/** The line of an account to a peer, or why there is none (getFilteredAccountLineState). */
export type AccountLineState =
    | { state: 'line'; line: AccountLinesTrustline }
    | { state: 'none' }
    | { state: 'unknown' };

declare interface LedgerService {
    on<U extends keyof LedgerServiceEvent>(event: U, listener: LedgerServiceEvent[U]): this;
    off<U extends keyof LedgerServiceEvent>(event: U, listener: LedgerServiceEvent[U]): this;
    emit<U extends keyof LedgerServiceEvent>(event: U, ...args: Parameters<LedgerServiceEvent[U]>): boolean;
}

/* Helpers  ==================================================================== */
/**
 * What an account issued, per currency, from an answer to `gateway_balances`.
 *
 * The ledger gives the total of the lines that are not frozen as `obligations`. The amount on a line that the
 * account froze is not in that total: it comes apart, per holder, as `frozen_balances` (positive values). The
 * issued total of a currency is the two together. A currency without a frozen line keeps the text of the ledger.
 */
const issuedTotals = (
    obligations: GatewayBalancesResponse['obligations'],
    frozenBalances: GatewayBalancesResponse['frozen_balances'],
): { [currency: string]: string } => {
    const totals: { [currency: string]: string } = { ...obligations };
    if (!frozenBalances || typeof frozenBalances !== 'object') {
        return totals;
    }
    Object.values(frozenBalances).forEach((balances) => {
        if (!Array.isArray(balances)) return;
        balances.forEach((balance) => {
            if (typeof balance?.currency !== 'string' || !balance.currency) return;
            const frozen = new BigNumber(balance.value);
            if (!frozen.isFinite() || !frozen.isGreaterThan(0)) return;
            const total = frozen.plus(has(totals, balance.currency) ? totals[balance.currency] : 0);
            if (!total.isFinite()) return;
            totals[balance.currency] = total.toFixed();
        });
    });
    return totals;
};

/* Service  ==================================================================== */
// how long a verification waits for the transaction in a validated ledger: time with a connection, and in all
const VERIFY_SECONDS = 30;
const VERIFY_MAX_SECONDS = 90;

class LedgerService extends EventEmitter {
    logger: LoggerInstance;

    constructor() {
        super();

        // create logger
        this.logger = LoggerService.createLogger('Ledger');
    }

    /**
     * Update network reserve
     */

    /**
     * Get Current ledger status
     */
    getLedgerStatus = (): { Fee: number; LastLedger: number } => {
        if (NetworkService.connection) {
            const { fee, ledger } = NetworkService.connection.getState();
            if (fee?.avg && ledger) {
                return {
                    Fee: fee.avg,
                    LastLedger: ledger.last,
                };
            }
        }

        return {
            Fee: NetworkConfig.netFee,
            LastLedger: 0,
        };
    };

    /**
     * Get ledger entry
     */
    getLedgerEntry = <T>(options?: any) => {
        const request: LedgerEntryRequest = {
            command: 'ledger_entry',
            ledger_index: 'validated',
        };
        if (typeof options === 'object') {
            Object.assign(request, options);
        }
        return NetworkService.send<LedgerEntryRequest, LedgerEntryResponse<T>>(request);
    };

    /**
     * Get account info
     */
    getGatewayBalances = (account: string) => {
        return NetworkService.send<GatewayBalancesRequest, GatewayBalancesResponse>({
            command: 'gateway_balances',
            account,
            strict: true,
            ledger_index: 'validated',
            hotwallet: [account],
        });
    };

    /**
     * Get account info
     */
    getAccountInfo = (account: string) => {
        return NetworkService.send<AccountInfoRequest, AccountInfoResponse>({
            command: 'account_info',
            account,
            ledger_index: 'validated',
            signer_lists: false,
        });
    };

    /**
     * The accounts in the signer list of an account (the accounts that can multi sign for it).
     * @returns the addresses; an empty list when the account has no signer list; undefined when it is
     * not known (no answer, an error, the account is not on this ledger)
     */
    getAccountSignerList = async (account: string): Promise<string[] | undefined> => {
        try {
            const resp: any = await NetworkService.send<AccountInfoRequest, AccountInfoResponse>({
                command: 'account_info',
                account,
                ledger_index: 'validated',
                signer_lists: true,
            });

            if (!resp || 'error' in resp || !resp.account_data) {
                return undefined;
            }

            // inside account_data (API v1), or next to it (API v2)
            const signerLists = resp.account_data.signer_lists ?? resp.signer_lists;
            if (!Array.isArray(signerLists)) {
                return undefined;
            }

            const signers: string[] = [];
            signerLists.forEach((signerList: any) => {
                (Array.isArray(signerList?.SignerEntries) ? signerList.SignerEntries : []).forEach((entry: any) => {
                    if (typeof entry?.SignerEntry?.Account === 'string') {
                        signers.push(entry.SignerEntry.Account);
                    }
                });
            });
            return signers;
        } catch {
            return undefined;
        }
    };

    simulateTransaction = (tx: TransactionJson) => {
        return NetworkService.send<SimulateRequest, SubmitResponse>({
            command: 'simulate',
            tx_json: tx,
        });
    };

    /**
     * Get account objects
     */
    getAccountObjects = (account: string, options?: any) => {
        const request: AccountObjectsRequest = {
            command: 'account_objects',
            account,
            ledger_index: 'validated',
            limit: 200,
        };
        if (typeof options === 'object') {
            Object.assign(request, options);
        }
        return NetworkService.send<AccountObjectsRequest, AccountObjectsResponse>(request);
    };

    /**
     * Get single transaction by providing transaction id
     */
    getTransaction = (txId: string) => {
        return NetworkService.send<TxRequest, TxResponse>({
            command: 'tx',
            transaction: txId,
            binary: false,
        });
    };

    /**
     * Get account transactions
     */
    getTransactions = (account: string, marker?: any, limit?: number) => {
        const request: AccountTxRequest = {
            command: 'account_tx',
            account,
            limit: limit || 200,
            binary: false,
        };
        if (marker) {
            Object.assign(request, { marker });
        }
        return NetworkService.send<AccountTxRequest, AccountTxResponse>(request);
    };

    /**
     * Retrieves the NFTs associated with the specified account.
     */
    getAccountNFTs = (account: string) => {
        const network = NetworkService.getNetwork();

        if (network.isFeatureEnabled('URIToken')) {
            return this.getAccountURITokens(account);
        }

        return this.getAccountNFTokens(account);
    };

    /**
     * Get account XLS20 NFTokens
     */
    getAccountNFTokens = async (
        account: string,
        marker?: string,
        combined = [] as AccountNFToken[],
    ): Promise<AccountNFToken[]> => {
        const request: AccountNFTsRequest = {
            command: 'account_nfts',
            account,
            limit: 200,
        };
        if (marker) {
            Object.assign(request, { marker });
        }
        const resp = await NetworkService.send<AccountNFTsRequest, AccountNFTsResponse>(request);

        if ('error' in resp) {
            this.logger.warn('getAccountNFTokens', resp.error);
            return combined;
        }

        const { account_nfts, marker: _marker } = resp;
        if (_marker && _marker !== marker) {
            return this.getAccountNFTokens(account, _marker, account_nfts.concat(combined));
        }
        return account_nfts.concat(combined);
    };

    /**
     * Get account URI tokens
     */
    getAccountURITokens = async (
        account: string,
        marker?: string,
        combined = [] as URIToken[],
    ): Promise<URIToken[]> => {
        const resp = await this.getAccountObjects(account, { type: 'uri_token', marker });

        if ('error' in resp) {
            this.logger.error('getAccountURITokens', resp.error);
            return combined;
        }

        const { account_objects, marker: _marker } = resp as { account_objects: URIToken[]; marker: string };

        if (_marker && _marker !== marker) {
            return this.getAccountURITokens(account, _marker, account_objects.concat(combined));
        }
        return account_objects.concat(combined);
    };

    /**
     * The count of the NFTs of an account for the block on the "Owned" tab (issue 829).
     *
     * `more`: the account has more NFTs than were counted, so `count` is a lower limit. A count is no
     * reason for a call per page (an account can hold thousands of NFTs): one page for NFTokens. For
     * URITokens a page of `account_objects` can hold fewer NFTs than the limit, or none, while the account
     * has more (the node counts the objects it looked at): a few pages are read then, see `countNFTPages`.
     * @returns undefined when the node gave no list
     */
    getAccountNFTCount = async (account: string): Promise<{ count: number; more: boolean } | undefined> => {
        const network = NetworkService.getNetwork();

        if (network.isFeatureEnabled('URIToken')) {
            return countNFTPages(
                async (marker) => {
                    const resp = await this.getAccountObjects(account, {
                        type: 'uri_token',
                        limit: 400,
                        ...(marker ? { marker: marker as string } : {}),
                    });
                    if (!resp || 'error' in resp || !Array.isArray(resp.account_objects)) {
                        return undefined;
                    }
                    return { count: resp.account_objects.length, marker: resp.marker };
                },
                400,
                5,
            );
        }

        const resp = await NetworkService.send<AccountNFTsRequest, AccountNFTsResponse>({
            command: 'account_nfts',
            account,
            limit: 400,
        });
        if (!resp || 'error' in resp || !Array.isArray(resp.account_nfts)) {
            return undefined;
        }
        return { count: resp.account_nfts.length, more: !!resp.marker };
    };

    /**
     * The open sell offers of an account for one of its NFTs (issue 829): the offer that a URIToken holds,
     * or the NFTokenOffers of the account for an NFToken.
     * @returns undefined when the node gave no answer for it (not known)
     */
    getAccountNFTSellOffers = async (account: string, id: string): Promise<NFTOpenOffer[] | undefined> => {
        const network = NetworkService.getNetwork();

        try {
            if (network.isFeatureEnabled('URIToken')) {
                const resp = await this.getLedgerEntry<URIToken>({ index: id });
                if (!resp || 'error' in resp) {
                    return undefined;
                }
                return uriTokenOpenOffers(resp.node, account);
            }

            const resp = await NetworkService.send<NFTSellOffersRequest, NFTSellOffersResponse>({
                command: 'nft_sell_offers',
                nft_id: id,
                ledger_index: 'validated',
            });
            if (!resp) {
                return undefined;
            }
            if ('error' in resp) {
                // the node looked and the NFT has no sell offer
                return resp.error === 'objectNotFound' ? [] : undefined;
            }
            return nftokenOpenOffers(resp.offers, account);
        } catch {
            return undefined;
        }
    };

    /**
     * Retrieves the AMM information for a given amm account.
     *
     * @param {string} issuer - The AMM account address.
     */
    getAMMInfo = (issuer: string) => {
        return NetworkService.send<AMMInfoRequest, AMMInfoResponse>({
            command: 'amm_info',
            amm_account: issuer,
        });
    };

    /**
     * Check if an MPT issuance ID is a vault share and return vault info if so.
     * Returns the vault's Asset info if the MPT is a vault share, otherwise undefined.
     */
    getVaultForMPTIssuance = async (mptIssuanceId: string): Promise<{ asset: any; owner: string } | undefined> => {
        try {
            // Get the issuer from the MPT issuance ID
            const issuer = DecodeMPTokenIssuanceToIssuer(mptIssuanceId);
            if (!issuer) {
                this.logger.debug('getVaultForMPTIssuance: could not decode issuer from', mptIssuanceId);
                return undefined;
            }

            this.logger.debug('getVaultForMPTIssuance: looking up vaults for issuer', issuer);

            // Fetch account objects owned by the issuer (don't filter by type as 'vault' may not be supported)
            const resp = await this.getAccountObjects(issuer);
            if ('error' in resp) {
                this.logger.debug('getVaultForMPTIssuance: error fetching account objects', resp);
                return undefined;
            }

            const { account_objects } = resp as { account_objects: any[] };
            if (!account_objects || account_objects.length === 0) {
                this.logger.debug('getVaultForMPTIssuance: no account objects found');
                return undefined;
            }

            // Log all vault objects found for debugging
            const vaults = account_objects.filter((obj) => obj.LedgerEntryType === 'Vault');
            this.logger.debug('getVaultForMPTIssuance: found vaults', {
                count: vaults.length,
                ids: vaults.map((v) => v.ShareMPTID),
            });

            // Normalize the MPT ID for comparison (uppercase)
            const normalizedMptId = mptIssuanceId.toUpperCase();

            // Find a vault whose ShareMPTID matches the MPT issuance ID
            const vault = vaults.find(
                (obj) => obj.ShareMPTID && obj.ShareMPTID.toUpperCase() === normalizedMptId,
            );

            if (vault) {
                this.logger.debug('getVaultForMPTIssuance: found matching vault', vault.ShareMPTID);
                return {
                    asset: vault.Asset,
                    owner: vault.Owner || vault.Account,
                };
            }

            this.logger.debug('getVaultForMPTIssuance: no matching vault found for', normalizedMptId);
            return undefined;
        } catch (error) {
            this.logger.debug('getVaultForMPTIssuance error', error);
            return undefined;
        }
    };

    /**
     * Get ledger data
     */
    getLedgerData = (marker: string, limit?: number) => {
        const request: LedgerDataRequest = {
            command: 'ledger_data',
            limit: limit || 50,
        };
        if (marker) {
            Object.assign(request, { marker });
        }
        return NetworkService.send<LedgerDataRequest, LedgerDataResponse>(request);
    };

    /**
     * get server info
     */
    getServerInfo = () => {
        return NetworkService.send<ServerInfoRequest, ServerInfoResponse>({
            command: 'server_info',
        });
    };

    /**
     * Get account obligation lines
     */
    getAccountObligations = (account: string): Promise<AccountLinesTrustline[]> => {
        return new Promise((resolve) => {
            this.getGatewayBalances(account)
                .then((resp) => {
                    if ('error' in resp) {
                        this.logger.error('getAccountObligations', resp.error);
                        resolve([]);
                        return;
                    }

                    // what the account issued, per currency: also the amount on the lines that it froze
                    const obligations = issuedTotals(resp.obligations, resp.frozen_balances);

                    if (isEmpty(obligations)) {
                        resolve([]);
                        return;
                    }

                    const obligationsLines = [] as AccountLinesTrustline[];

                    map(obligations, (b, c) => {
                        obligationsLines.push({
                            account,
                            currency: c,
                            balance: new AmountParser(-b, false).toString(),
                            limit: '0',
                            limit_peer: '0',
                            quality_in: 0,
                            quality_out: 0,
                            obligation: true,
                        });
                    });

                    resolve(obligationsLines);
                })
                .catch((error) => {
                    this.logger.error('getAccountObligations', error);
                    return resolve([]);
                });
        });
    };

    /**
     * Get account obligation lines
     */
    getAccountMPTFullDetails = async (
        account: string,
        marker?: string,
        combined = [] as AccountLinesTrustline[],
    ): Promise<AccountLinesTrustline[]> => {
        return NetworkService.send({
            command: 'account_objects',
            account,
            type: 'mptoken',
            marker,
        }).then(async (resp) => {
            if ('error' in resp) {
                this.logger.error('Unable to get mpt details state', resp.error);
                return combined;
            }

            const { account_objects, marker: _marker } = resp as {
                account_objects: MPToken[];
                marker: string;
            };

            const fetchedLines = await Promise.all(
                account_objects.map(async (mpt): Promise<AccountLinesTrustline | undefined> => {
                    const mpTokenIssuance: MPTokenIssuance = (
                        (await NetworkService.send({
                            command: 'ledger_entry',
                            mpt_issuance: mpt.MPTokenIssuanceID,
                        })) as any
                    )?.node;

                    if (!mpTokenIssuance) {
                        this.logger.warn('Unable to load MPT issuance details', mpt.MPTokenIssuanceID);
                        return undefined;
                    }
                    const amount = mptRawToDisplay(mpt.MPTAmount ?? '0', mpTokenIssuance.AssetScale);
                    const maxAmount = mptRawToDisplay(
                        mpTokenIssuance.MaximumAmount ?? MPT_MAX_AMOUNT, mpTokenIssuance.AssetScale,
                    );

                    return {
                        account: DecodeMPTokenIssuanceToIssuer(mpt.MPTokenIssuanceID),
                        currency: mpt.MPTokenIssuanceID,
                        balance: String(amount),
                        limit: String(maxAmount),
                        limit_peer: `${maxAmount}|${JSON.stringify(mpTokenIssuance)}`,
                        no_ripple: true,
                        no_ripple_peer: false,
                        freeze: false,
                        obligation: false,
                        quality_in: 0,
                        quality_out: 0,
                        authorized: true,
                        peer_authorized: true,
                    };
                }),
            );

            const accountLinesFormatted = fetchedLines.filter(
                (line): line is AccountLinesTrustline => line !== undefined,
            );

            if (_marker && _marker !== marker) {
                return this.getAccountMPTFullDetails(account, _marker, accountLinesFormatted.concat(combined));
            }

            return accountLinesFormatted.concat(combined);
        });
    };

    /**
     * Get account transfer rate on percent format
     */
    getAccountTransferRate = (account: string): Promise<number | undefined> => {
        return new Promise((resolve, reject) => {
            this.getAccountInfo(account)
                .then((resp) => {
                    if ('error' in resp) {
                        throw new Error(resp.error);
                    }

                    if (!resp?.account_data?.TransferRate) {
                        resolve(undefined);
                        return;
                    }

                    const { TransferRate } = resp.account_data;
                    const transferFee = new BigNumber(TransferRate).dividedBy(10000000).minus(100).toNumber();
                    resolve(transferFee);
                })
                .catch((error) => {
                    this.logger.error('getAccountTransferRate', error);
                    reject(
                        new Error('Unable to fetch account transfer rate, please check session logs for more info!'),
                    );
                });
        });
    };

    /**
     * Get account available native balance
     */
    getAccountAvailableBalance = (account: string): Promise<number> => {
        return new Promise((resolve, reject) => {
            this.getAccountInfo(account)
                .then((resp) => {
                    if ('error' in resp) {
                        throw new Error(resp.error);
                    }

                    if (!has(resp, ['account_data', 'Balance']) || !has(resp, ['account_data', 'OwnerCount'])) {
                        throw new Error('no Balance or OwnerCount in account_data');
                    }

                    const { Balance, OwnerCount } = resp.account_data;
                    const { BaseReserve, OwnerReserve } = NetworkService.getNetworkReserve();

                    const balance = new BigNumber(Balance);

                    if (balance.isZero()) {
                        resolve(0);
                        return;
                    }

                    const availableBalance = balance
                        .dividedBy(1000000.0)
                        .minus(BaseReserve)
                        .minus(Number(OwnerCount) * OwnerReserve)
                        .decimalPlaces(8)
                        .toNumber();

                    if (availableBalance < 0) {
                        resolve(0);
                    }

                    resolve(availableBalance);
                })
                .catch((error) => {
                    this.logger.error('getAccountAvailableBalance', error);
                    reject(new Error('Unable to fetch account balance, please check session logs for more info!'));
                });
        });
    };

    /**
     * Get account last sequence
     */
    getAccountSequence = (account: string): Promise<number> => {
        return new Promise((resolve, reject) => {
            this.getAccountInfo(account)
                .then((resp) => {
                    if ('error' in resp) {
                        reject(new Error(resp.error));
                        return;
                    }

                    if (!has(resp, ['account_data', 'Sequence'])) {
                        throw new Error('no Sequence in account_data');
                    }

                    const { account_data } = resp;
                    resolve(Number(account_data.Sequence));
                })
                .catch((error) => {
                    this.logger.error('getAccountSequence', error);
                    reject(new Error('Unable to fetch account sequence, please check session logs for more info!'));
                });
        });
    };

    /**
     * Get account blocker objects
     * Note: should look for marker as it can be not in first page
     */
    getAccountBlockerObjects = async (
        account: string,
        marker?: string,
        combined = [] as LedgerEntry[],
    ): Promise<LedgerEntry[]> => {
        const resp = await this.getAccountObjects(account, { deletion_blockers_only: true, marker });

        if ('error' in resp) {
            this.logger.error('Unable to get account blocker objects', resp.error);
            return combined;
        }

        const { account_objects, marker: _marker } = resp;

        if (_marker && _marker !== marker) {
            return this.getAccountBlockerObjects(account, _marker, account_objects.concat(combined));
        }
        return account_objects.concat(combined);
    };

    /**
     * The line of the account to a peer, with the reason when there is none:
     *   line      the line as the account sees it
     *   none      the ledger has no line of the account here: no entry, or the side of the account is in the
     *             default state (such a line is not a line of the account; it has no own freeze either)
     *   unknown   no answer of the node, or an error: nothing is known about the line
     *
     * requireOwnReserve false: "line" also when the side of the account is in the default state (issue 725)
     */
    getFilteredAccountLineState = async (
        account: string, peer: IssuedCurrency, requireOwnReserve = true,
    ): Promise<AccountLineState> => {
        if (!peer?.currency || (peer?.currency || '').length === 48) {
            // MPT
            return { state: 'none' };
        }

        return this.getLedgerEntry<RippleState>({
            ripple_state: { accounts: [account, peer.issuer], currency: peer.currency },
        })
            .then((resp): AccountLineState => {
                if ('error' in resp) {
                    this.logger.debug('Unable to get account ripple_state entry', resp.error);
                    // the node looked in the validated ledger and found no such entry
                    return { state: resp.error === 'entryNotFound' ? 'none' : 'unknown' };
                }

                const { node } = resp;

                // an answer without the entry and without an error says nothing about the line
                if (!node) {
                    return { state: 'unknown' };
                }

                // the side of the account is in the default state (not checked with requireOwnReserve false: the
                // Fix of an issuer reads such a line too, issue 725)
                if (requireOwnReserve &&
                    !(
                        node.Flags &
                        LedgerEntryFlags[LedgerEntryTypes.RippleState]![
                            node.HighLimit.issuer === account ? 'lsfHighReserve' : 'lsfLowReserve'
                        ]
                    )
                ) {
                    return { state: 'none' };
                }

                return { state: 'line', line: RippleStateToTrustLine(node, account) };
            })
            .catch((error): AccountLineState => {
                this.logger.error('getFilteredAccountLine', error);
                return { state: 'unknown' };
            });
    };

    /**
     * Get account line base on provided peer
     * (undefined when there is no line of the account, and also when the node gave no answer: use
     * getFilteredAccountLineState to tell the two apart)
     */
    getFilteredAccountLine = async (
        account: string,
        peer: IssuedCurrency,
    ): Promise<AccountLinesTrustline | undefined> => {
        const result = await this.getFilteredAccountLineState(account, peer);
        return result.state === 'line' ? result.line : undefined;
    };

    /**
     * returns all outgoing account lines
     * NOTE: we use account_objects to get account lines as it's more accurate and efficient
     */
    getFilteredAccountLines = async (
        account: string,
        visit?: (line: AccountLinesTrustline) => void,
        onComplete?: () => void,
    ): Promise<AccountLinesTrustline[]> => {
        let marker: string | undefined;
        const seen = new Set<string>();
        const pages: AccountLinesTrustline[][] = [];
        do {
            // the same request as before for each page (the last validated ledger)
            const resp = await this.getAccountObjects(account, { marker, type: 'state' });
            if ('error' in resp) {
                this.logger.error('Unable to get account objects state', resp.error);
                break;
            }
            const page: AccountLinesTrustline[] = [];
            for (const node of resp.account_objects as RippleState[]) {
                const flag = node.HighLimit.issuer === account ? 'lsfHighReserve' : 'lsfLowReserve';
                const ownReserve = node.Flags & LedgerEntryFlags[LedgerEntryTypes.RippleState]![flag];
                if (!visit && !ownReserve) continue;
                const line = RippleStateToTrustLine(node, account);
                visit?.(line);
                if (ownReserve) page.push(line);
            }
            pages.push(page);
            marker = resp.marker;
            if (!marker) onComplete?.();
            else if (seen.has(marker)) break;
            else seen.add(marker);
        } while (marker);
        // Keep the original order of the stored rows (last page first).
        return pages.reverse().flat();
    };

    /**
     * Submit signed transaction to the Ledger
     */
    submitTransaction = async (
        txBlob: string,
        txHash?: string,
        failHard?: boolean,
        feeBlob?: string,
        feeHash?: string,
    ): Promise<SubmitResultType> => {
        try {
            // get connection details from network service
            const { node, type: networkType, networkId, networkKey } = NetworkService.getConnectionDetails();

            // send event about we are about to submit the transaction
            this.emit(
                'submitTransaction',
                txBlob,
                txHash ?? '',
                {
                    id: networkId,
                    node,
                    type: networkType,
                    key: networkKey,
                },
                feeBlob,
                feeHash,
            );

            // submit the tx blob to the ledger
            // the app does not go to another node while it waits for this answer
            const submitResponse = await NetworkService.keepConnectionFor(
                NetworkService.send<SubmitRequest, SubmitResponse>({
                    command: 'submit',
                    tx_blob: txBlob,
                    fail_hard: !!failHard,
                }),
            );

            // this.logger.debug('--- submitTransaction ---', submitResponse);

            // assign hash we received from submitting the transaction
            // this is necessary for verifying the transaction in case of only tx_blob is available
            // create default result
            const result = {
                hash: txHash,
                node,
                network: {
                    id: networkId,
                    node,
                    type: networkType,
                    key: networkKey,
                },
            };

            // error happened in validation of transaction
            // probably something missing
            if ('error' in submitResponse) {
                return assign(result, {
                    success: false,
                    engineResult: submitResponse.error,
                    message:
                        submitResponse.error_message ||
                        submitResponse.error_exception ||
                        submitResponse.error_code ||
                        'NO_ERROR_DESCRIPTION',
                });
            }

            const { engine_result, engine_result_message } = submitResponse;

            // Immediate rejection
            if (startsWith(engine_result, 'tem')) {
                return assign(result, {
                    success: false,
                    engineResult: engine_result,
                    message: engine_result_message,
                });
            }

            // probably successful
            return assign(result, {
                success: true,
                engineResult: engine_result,
                message: engine_result_message,
                hash: submittedBlobHash(txHash, submitResponse.tx_json?.hash),
            });
        } catch (error: any) {
            // The socket can die after the node has already accepted the blob.
            // Look the hash up on the connection we have now instead of
            // reporting telFAILED with no node.
            const details = NetworkService.getConnectionDetails();
            return recoverSubmitAfterSendError({
                hash: txHash,
                error,
                network: submitNetworkFromConnection(details),
                lookup: (id) => this.getTransaction(id),
            });
        }
    };

    /**
     * Verify transaction on Ledger
     *
     * The transaction is looked up at every validated ledger. The connection can be replaced in that time
     * (another node, a connection that died): the listener goes on with the next connection, and the
     * transaction is looked up at once when the app is connected again. The wait is 30 seconds; time in which
     * the app had no connection does not count, up to 90 seconds in all (a transaction is valid for about
     * 70 seconds after its signature).
     */
    verifyTransaction = (transactionId: string): Promise<VerifyResultType> => {
        return new Promise((resolve) => {
            const started = Date.now();
            let connectedMs = 0;
            let lastTick = started;
            let done = false;
            let timer: ReturnType<typeof setInterval> | undefined;

            let lookup: () => void = () => undefined;

            const finish = (result: VerifyResultType) => {
                if (done) {
                    return;
                }
                done = true;
                clearInterval(timer);
                NetworkService.offEvent('ledger', lookup);
                NetworkService.removeListener('connect', lookup);
                resolve(result);
            };

            lookup = () => {
                if (done) {
                    return;
                }
                this.getTransaction(transactionId)
                    .then((resp) => {
                        if ('error' in resp) {
                            return;
                        }

                        if (resp.validated) {
                            const { TransactionResult } = resp.meta;

                            finish({
                                success: TransactionResult === 'tesSUCCESS',
                                transaction: resp,
                            });
                        }
                    })
                    .catch(() => {});
            };

            // listen for ledger close events, and for a new connection
            NetworkService.onEvent('ledger', lookup);
            NetworkService.addListener('connect', lookup);

            timer = setInterval(() => {
                const now = Date.now();
                if (NetworkService.isConnected()) {
                    connectedMs += now - lastTick;
                }
                lastTick = now;
                if (connectedMs >= VERIFY_SECONDS * 1000 || now - started >= VERIFY_MAX_SECONDS * 1000) {
                    finish({ success: false });
                }
            }, 1000);
        });
    };
}

export default new LedgerService();
