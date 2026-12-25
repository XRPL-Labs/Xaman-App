/**
 * Backend service
 * Interact with Xaman backend
 */

import { get, isEmpty } from 'lodash';
import moment from 'moment-timezone';
import { Platform } from 'react-native';
import { OptionsModalPresentationStyle } from 'react-native-navigation';

import { AppConfig, AppScreens } from '@common/constants';
import { Endpoints } from '@common/constants/endpoints';

import { Navigator } from '@common/helpers/navigator';
import { GetDeviceUniqueId } from '@common/helpers/device';
import { GetAppReadableVersion } from '@common/helpers/app';

import { NetworkType } from '@store/types';

import CoreRepository from '@store/repositories/core';
import ProfileRepository from '@store/repositories/profile';
import CurrencyRepository from '@store/repositories/currency';

import { Payload, PayloadType } from '@common/libs/payload';
import { InAppPurchaseReceipt } from '@common/libs/iap';

import { LedgerObjectFactory } from '@common/libs/ledger/factory';
import { NFTokenOffer, URIToken } from '@common/libs/ledger/objects';
import { NFTokenOffer as LedgerNFTokenOffer, URIToken as LedgerURIToken } from '@common/libs/ledger/types/ledger';

// services
import PushNotificationsService from '@services/PushNotificationsService';
import ApiService from '@services/ApiService';
import LoggerService, { LoggerInstance } from '@services/LoggerService';
import LedgerService from '@services/LedgerService';
import type { CoreModel } from '@store/models';
import NetworkService from '@services/NetworkService';
import UpdateService from '@services/UpdateService';

import Localize from '@locale';

import { Props as TermOfUseViewProps } from '@screens/Settings/TermOfUse/types';
import { AccountLinesTrustline } from '@common/libs/ledger/types/methods';
import { AccountRepository } from '@store/repositories';
import { EXTERNAL_ASSET_LIMIT, supportsExternalAssets } from '@common/helpers/externalAssets';
import { startDeviceAttestation } from '@services/deviceAttestation';
import { isOpenOfferRequest } from '@services/offerRequest';

/* Types  ==================================================================== */
export interface RatesType {
    rate: number;
    code: string;
    symbol: string;
    lastSync: number;
}

const lastHashes: { [key: string]: [string, any] } = {};

/* Service  ==================================================================== */
/**
 * Service that handles interactions with the backend, including syncing curated IOUs,
 * managing user payloads, and device activation and updates.
 */
const XAPP_RETRY_MS = 30 * 1000;
const XAPP_RETRY_MAX_MS = 5 * 60 * 1000;
// An answer without the current network (no button) is asked again after this time, when a button needs it.
const XAPP_NO_BUTTON_MS = 10 * 60 * 1000;
// The xApps that a button on Home opens: Buy on the XRPL main network, Teleport on the Xahau main network.
const XAPPS_AT_START = [AppConfig.xappIdentifiers.buysell, AppConfig.xappIdentifiers.teleport];

class BackendService {
    private rates: Map<string, RatesType>;
    private rateRequests: Map<string, Promise<RatesType>>;
    private rateGeneration = 0;
    // For the buttons that open an xApp: the networks of each xApp, from the backend. No networks: no such xApp.
    // An answer that gives a button is kept for the session.
    private xAppNetworks: Map<string, string[]> = new Map();
    private xAppAnswered: Map<string, number> = new Map();
    private xAppAsked: Map<string, number> = new Map();
    private xAppPending: Set<string> = new Set();
    private xAppRetries: Map<string, { timer?: ReturnType<typeof setTimeout>; delay: number }> = new Map();
    private xAppListeners: Set<() => void> = new Set();

    private logger: LoggerInstance;

    constructor() {
        this.logger = LoggerService.createLogger('Backend');
        this.rates = new Map();
        this.rateRequests = new Map();
    }

    public initialize = (coreSettings?: CoreModel) => {
        return new Promise<void>((resolve, reject) => {
            try {
                this.needXAppsAtStart(coreSettings);

                // listen for ledger transaction submit
                LedgerService.on('submitTransaction', this.onLedgerTransactionSubmit);
                NetworkService.on('preSubmitTxEvent', this.addSignedTxBlob);
                NetworkService.off('networkChange', this.onNetworkChange);
                NetworkService.on('networkChange', this.onNetworkChange);

                // resolve
                resolve();
            } catch (e) {
                reject(e);
            }
        });
    };

    /**
    On Ledger submit transaction
    */
    onLedgerTransactionSubmit = (
        blob: string,
        hash: string,
        network: { id: number; node: string; type: NetworkType; key: string },
        feeBlob?: string,
        feeHash?: string,
    ) => {
        // only if hash is provided
        if (!hash) {
            return;
        }

        this.addTransaction(hash, network).catch((error) => {
            this.logger.error('addTransaction', error);
        });

        if (feeHash && feeBlob) {
            try {
                // This is redundant, event based as well, but in case of network disconnect... Twice won't harm
                this.addSignedTxBlob(hash, blob, feeHash, feeBlob, network.key);
            } catch (error) {
                this.logger.error('addTransaction(fee)', error);
            }
        }
    };

    syncTokensDetails = async (issuer: string): Promise<void> => {
        try {
            // get all issued currencies from this issuer
            const issuedCurrencies = CurrencyRepository.findBy('issuer', issuer);

            // no currencies ?
            if (issuedCurrencies.isEmpty()) {
                return;
            }

            // get issuer details and token details from backend
            const { details } = await this.getCuratedIOUs({ issuer });

            // try to find issuer details in the response
            const issuerDetails = Object.values(details).find((cp) =>
                Object.values(cp.currencies).some((c) => c.issuer === issuer),
            );

            for (const currency of issuedCurrencies) {
                // only the entry of this code AND this issuer: one party can have more than one issuing
                // account, and the list has one entry per code
                const listed = issuerDetails?.currencies[currency.currencyCode];
                const currencyDetails = listed?.issuer === issuer ? listed : undefined;

                const updatedDetails = {
                    name: currencyDetails?.name ?? '',
                    avatarUrl: currencyDetails?.avatar ?? '',
                    issuerAvatarUrl: issuerDetails?.avatar ?? '',
                    issuerName: issuerDetails?.name ?? '',
                    shortlist: currencyDetails?.shortlist === 1,
                    xappIdentifier: currencyDetails?.xapp_identifier ?? '',
                };

                // check if the details has been changed
                const hasChanges = Object.entries(updatedDetails).some(
                    ([key, value]) => (currency as any)[key] !== value,
                );

                // only update if the data has been changed
                if (hasChanges) {
                    await CurrencyRepository.updateCurrencyDetails({
                        id: currency.id,
                        ...updatedDetails,
                        updatedAt: new Date(),
                    });
                } else {
                    // update the time
                    await CurrencyRepository.update({
                        id: currency.id,
                        updatedAt: new Date(),
                    });
                }
            }
        } catch (error) {
            this.logger.error('syncTokensDetails', error);
        }
    };

    /**
     * Gets pending payloads from the backend.
     * @returns {Promise<Payload[]>} A promise that resolves with an array of pending payloads.
     */
    getPendingPayloads = async (): Promise<Payload[]> => {
        return ApiService.fetch(Endpoints.PendingPayloads, 'GET')
            .then((res: { payloads: PayloadType[] }) => {
                const { payloads } = res;

                if (!isEmpty(payloads)) {
                    return Promise.all(payloads.map((payload) => Payload.from(payload)));
                }

                return [];
            })
            .catch((error) => {
                this.logger.error('getPendingPayloads', error);
                return [];
            });
    };

    /**
     * Initiates or adds a user to the Xaman.
     * @returns {Promise<any>} A promise that resolves with the result of initiating or adding a user.
     */
    initUser = async (): Promise<XamanBackend.AddUserResponse> => {
        return new Promise((resolve, reject) => {
            ApiService.fetch(Endpoints.AddUser, 'POST')
                .then((res: XamanBackend.AddUserResponse) => {
                    if (!res) {
                        throw new Error('Cannot add the device to the Xaman');
                    }

                    // set the user id to the network service for socket auth on cluster
                    const { device } = res;
                    NetworkService.setUserId(device.uuid);

                    // resolve
                    return resolve(res);
                })
                .catch((e: any) => {
                    return reject(e);
                });
        });
    };

    /**
     * Activates a device in Xaman.
     * @param {any} user - The user object.
     * @param {any} device - The device object.
     * @param options.tokenWaitMs - the Finish screen of the set-up (issue 729): wait at most this long for the push
     *   token. With no token in that time the device is activated without it (as on a phone with no push service),
     *   and the ping sends the token later: one time per app process (500 ms after the first unlock or the Finish
     *   screen, not awaited) and at each refresh of the Events list. Without it, the wait has no limit (as before).
     * @returns {Promise<string>} A promise that resolves with an access token.
     */
    activateDevice = async (
        user: { uuid: string },
        device: { uuid: string },
        options?: { tokenWaitMs?: number },
    ): Promise<string> => {
        /* eslint-disable-next-line */
        return new Promise(async (resolve, reject) => {
            ApiService.fetch(
                Endpoints.ActivateDevice,
                'POST',
                null,
                {
                    uniqueDeviceIdentifier: GetDeviceUniqueId(),
                    devicePlatform: Platform.OS,
                    devicePushToken: await PushNotificationsService.getTokenWithin(options?.tokenWaitMs),
                },
                { Authorization: `${user.uuid}.${device.uuid}` },
            )
                .then((res: XamanBackend.ActivateDeviceResponse) => {
                    const { accessToken } = res;

                    // set the new token to the api service
                    ApiService.setToken(accessToken);

                    resolve(accessToken);
                })
                .catch(() => {
                    reject(new Error('Cannot active the device!'));
                });
        });
    };

    /**
     * Update device information
     *
     * @param {{ devicePushToken: string }} params - An object containing the device push token.
     * @param {string} params.devicePushToken - The push token of the device to be updated.
     * @returns {Promise<string>} The response from the server after updating the device information.
     *
     * @throws Will throw an error if the network request fails.
     */
    updateDevice = async ({ devicePushToken }: { devicePushToken: string }): Promise<string> => {
        return ApiService.fetch(Endpoints.UpdateDevice, 'POST', null, {
            devicePushToken,
        });
    };

    /**
     * Pings the backend and updates the user profile.
     */
    ping = async () => {
        const settings = CoreRepository.getSettings();
        return ApiService.fetch(Endpoints.Ping, 'POST', null, {
            appVersion: GetAppReadableVersion(),
            // over-the-air update this device runs (0 = store version); appVersion stays as it was
            otaUpdateId: UpdateService.getOtaUpdateId(),
            appLanguage: Localize.getCurrentLocale(),
            appCurrency: CoreRepository.getAppCurrency(),
            devicePushToken: await PushNotificationsService.getToken(),
            developerMode: CoreRepository.isDeveloperModeEnabled(),
            hideSpamEvents: settings.hideAdvisoryTransactions,
            hideServiceFeeEvents: settings.hideServiceFeeTransactions,
            reserveOnHomescreen: settings.showReservePanel,
            assetPricesOnHomescreen: settings.showPerAssetWorth,
            accountWorthOnHomescreen: settings.accountWorthActive,
            accounts: AccountRepository.getAccounts().map((a) => {
                return {
                    address: a.address,
                    publicKey: a.publicKey,
                    accessLevel: a.accessLevel,
                    encryptionLevel: a.encryptionLevel,
                    hidden: a.hidden,
                    label: a.label,
                    type: a.type,
                    regularKey: a.regularKey,
                    order: a.order,
                    card: {
                        serial: a.additionalInfo?.cardId,
                        cardFirmwareVersion: a.additionalInfo?.firmwareVersion?.stringValue,
                        isAccessCodeSet: a.additionalInfo?.isAccessCodeSet,
                        isPasscodeSet: a.additionalInfo?.isPasscodeSet,
                        securityDelay: a.additionalInfo?.settings?.securityDelay,
                    },
                };
            }),
        })
            .then((res: XamanBackend.PingResponse) => {
                const { auth, badge, env, monetization, tosAndPrivacyPolicyVersion } = res;

                if (auth) {
                    const { user, device } = auth;
                    const { hasPro } = env;
                    const { monetizationType, monetizationStatus, productForPurchase } = monetization;

                    // update the profile
                    ProfileRepository.saveProfile({
                        username: user.name,
                        slug: user.slug,
                        uuid: user.uuidv4,
                        swapNetworks: env.swapNetworks,
                        deviceUUID: device.uuidv4,
                        lastSync: new Date(),
                        hasPro,
                        monetization: {
                            monetizationStatus,
                            monetizationType,
                            productForPurchase,
                        },
                    });

                    startDeviceAttestation(res.deviceAttestation, device.uuidv4);

                    // check for tos version
                    const profile = ProfileRepository.getProfile();

                    if (profile && profile.signedTOSVersion < Number(tosAndPrivacyPolicyVersion)) {
                        // show the modal to check new policy and confirm new agreement
                        Navigator.showModal<TermOfUseViewProps>(
                            AppScreens.Settings.TermOfUse,
                            { asModal: true },
                            {
                                modalPresentationStyle: OptionsModalPresentationStyle.fullScreen,
                                modal: {
                                    swipeToDismiss: false,
                                },
                            },
                        );
                    }
                }

                if (typeof badge !== 'undefined') {
                    PushNotificationsService.updateBadge(badge);
                }
            })
            .catch((error) => {
                this.logger.error('ping', error);
            });
    };

    /**
     * Debug trace action
     */
    action = async (action: string, param?: string): Promise<any> => {
        const data = {
            action,
            param,
        };
        return ApiService.fetch(Endpoints.Actions, 'POST', null, data).then().catch();
    };

    getCuratedIOUs = (params: { promoted?: boolean; issuer?: string }): Promise<XamanBackend.CuratedIOUsResponse> => {
        return ApiService.fetch(Endpoints.CuratedIOUs, 'GET', params);
    };

    /**
     * Developer mode: the over-the-air updates published for this store build, each with a
     * short-lived install token. The backend answers 403 when developer mode is off.
     */
    getOtaUpdates = (runtime: string): Promise<XamanBackend.OtaUpdatesResponse> => {
        return ApiService.fetch(Endpoints.OtaUpdates, 'GET', { runtime });
    };

    /**
     * Gets a list of authorized third-party apps.
     * @returns {Promise} A promise that resolves with a list of authorized third-party app.
     */
    getThirdPartyApps = (): Promise<XamanBackend.ThirdPartyPermissionResponse> => {
        return ApiService.fetch(Endpoints.ThirdPartyApps, 'GET');
    };

    /**
     * Revokes a third-party app permission.
     * @param {string} appId - The ID of the third-party app.
     * @returns {Promise} A promise that resolves when the permission is revoked.
     */
    revokeThirdPartyPermission = (appId: string): Promise<XamanBackend.RevokeThirdPartyPermissionResponse> => {
        return ApiService.fetch(Endpoints.ThirdPartyApp, 'DELETE', { appId });
    };

    /**
     * Reports a submitted transaction for security checks.
     * @param {string} hash - The hash of the transaction.
     * @param {object} network - The network information for the transaction.
     * @returns {Promise} A promise that resolves when the transaction is reported.
     */
    addTransaction = (
        hash: string,
        network: {
            node: string;
            type: string;
            key: string;
        },
    ): Promise<XamanBackend.AddTransactionResponse> => {
        return ApiService.fetch(Endpoints.AddTransaction, 'POST', null, {
            hash,
            node: network.node,
            nodeType: network.key,
        });
    };

    /**
     * Reports a signed transaction.
     * @param {string} hash - The hash of the transaction.
     * @param {string} blob - The signed tx blob.
     * @param {string} network - The network key.
     * @returns {Promise} A promise that resolves when the transaction is reported.
     */
    addSignedTxBlob = (
        txhash: string,
        txblob: string,
        feehash: string,
        feeblob: string,
        network: string,
    ): Promise<XamanBackend.AddTransactionResponse> => {
        return ApiService.fetch(Endpoints.AddSignedTxBlob, 'POST', null, {
            txhash,
            txblob,
            feehash,
            feeblob,
            network,
        });
    };

    /**
     * Reports an added account for security checks.
     * @param {string} account - The account to report.
     * @param {string} txblob - The signed transaction blob associated with the account.
     * @param {string} cid - The CID associated with the signed transaction.
     * @returns {Promise} A promise that resolves when the account is reported.
     */
    addAccount = (account: string, txblob: string, cid?: string): Promise<XamanBackend.AddAccountResponse> => {
        return ApiService.fetch(Endpoints.AddAccount, 'POST', null, {
            account,
            txblob,
            cid,
        });
    };

    /**
     * Retrieve/Persist account information
     * @param {string} account - The account to report.
     * @param {string} name - The name of the account as present in Xaman
     * @param {boolean} push - Enable or disable push notifications
     * @returns {Promise} A promise that resolves when the account information persisted.
     */
    privateAccountInfo = (
        account?: string,
        name?: string,
        push?: boolean,
    ): Promise<XamanBackend.PrivateAccountInfoResponse> => {
        return ApiService.fetch(Endpoints.PrivateAccountInfo, 'POST', null, {
            account,
            name,
            push,
        });
    };

    /**
     * Get native account specific info for multiple addresses
     * @param {string[]} address - The account address.
     * @returns {Promise} A promise that resolves with an object with account as key, and native account information.
     */
    getMultiAddressNativeInfo = (addresses: string[]): Promise<XamanBackend.MultiAddressNativeInfoResponse> => {
        return ApiService.fetch(Endpoints.MultiAccountNativeInfo, 'POST', {}, addresses);
    };

    /**
     * Gets details for an account address.
     * @param {string} address - The account address.
     * @returns {Promise} A promise that resolves with account information.
     */
    getAddressInfo = (address: string): Promise<XamanBackend.AccountInfoResponse> => {
        return ApiService.fetch(Endpoints.AddressInfo, 'GET', address);
    };

    /**
     * Looks up usernames and addresses.
     * @param {string} content - The content to look up.
     * @returns {Promise} A promise that resolves with lookup results.
     */
    lookup = (content: string): Promise<XamanBackend.HandleLookupResponse> => {
        return ApiService.fetch(Endpoints.Lookup, 'GET', content);
    };

    /**
     * Gets account risks on account advisory.
     * @param {string} address - The account address.
     * @returns {Promise} A promise that resolves with account advisory information.
     */
    getAccountAdvisory = (address: string): Promise<XamanBackend.AccountAdvisoryResponse> => {
        return ApiService.fetch(Endpoints.AccountAdvisory, 'GET', address);
    };

    /**
     * Gets XApp store listings by category.
     * @param {string} category - The category of XApp listings to retrieve.
     * @returns {Promise} A promise that resolves with the XApp store listings.
     */
    getXAppStoreListings = (category: string): Promise<XamanBackend.XAppStoreListingsResponse> => {
        return ApiService.fetch(Endpoints.XAppsStore, 'GET', { category });
    };

    /**
     * Gets a short list of featured XApps.
     * @returns {Promise} A promise that resolves with the short list of featured XApps.
     */
    getXAppShortList = (): Promise<XamanBackend.XAppShortListResponse> => {
        return ApiService.fetch(Endpoints.XAppsShortList, 'GET', {
            featured: true,
        });
    };

    /**
     * Gets a launch token for an XApp.
     * @param {string} xAppId - The ID of the XApp.
     * @param {any} data - Data associated with the launch request.
     * @returns {Promise} A promise that resolves with the launch token.
     */
    getXAppLaunchToken = (
        xAppId: string,
        data: XamanBackend.XappLunchDataType,
    ): Promise<XamanBackend.XappLunchTokenResponse> => {
        return ApiService.fetch(Endpoints.XAppLaunch, 'POST', { xAppId }, data);
    };

    /**
     * Gets information about an XApp.
     * @param {string} xAppId - The identifier of the XApp.
     * @returns {Promise} A promise that resolves with information about the XApp.
     */
    getXAppInfo = (xAppId: string): Promise<XamanBackend.XappInfoResponse> => {
        return ApiService.fetch(Endpoints.XAppInfo, 'GET', { xAppId });
    };

    /**
     * At the app start, before Home shows: asks the backend for the xApps that a button on Home opens, so the
     * button is there, or not, from the first view of Home, on each network. A fault here must not stop the app
     * start.
     */
    private needXAppsAtStart = (coreSettings?: CoreModel) => {
        try {
            if (coreSettings?.initialized) XAPPS_AT_START.forEach(this.needXApp);
        } catch {
            // the row on Home asks when it needs the answer
        }
    };

    /**
     * True when the backend knows the xApp for the current network: a button can open it. Not known yet (no
     * answer, no connection): false. A button to an xApp uses this, so the button goes away when the xApp is
     * removed (disabled, or not for this network): no button that goes nowhere.
     */
    isXAppAvailable = (identifier: string): boolean => {
        const network = NetworkService.getNetwork()?.key;
        return !!network && !!this.xAppNetworks.get(identifier)?.includes(network);
    };

    /**
     * Asks the backend for the xApp (one small request for this xApp, not the xApp list) when the app has no
     * answer that gives a button here.
     * - An answer with the current network stays in use for the session: if the xApp is removed later, the button
     *   goes away after the next app start.
     * - An answer without it ("no such xApp", or not for this network) is asked again after 10 minutes, when a
     *   button needs it: a short fault on the backend must not take a button away for the session.
     * - One request at a time for an xApp, and at least 30 seconds between two. A request that failed is done
     *   again by `retryXApp`; while that timer runs, nothing else asks.
     */
    needXApp = (identifier: string) => {
        if (!identifier || this.isXAppAvailable(identifier)) return;
        const now = Date.now();
        const answered = this.xAppAnswered.get(identifier);
        if (answered !== undefined && Math.abs(now - answered) < XAPP_NO_BUTTON_MS) return;
        if (this.xAppPending.has(identifier) || this.xAppRetries.get(identifier)?.timer) return;
        const asked = this.xAppAsked.get(identifier);
        if (asked !== undefined && Math.abs(now - asked) < XAPP_RETRY_MS) return;
        this.xAppAsked.set(identifier, now);
        this.xAppPending.add(identifier);
        this.getXAppInfo(identifier).then(
            (info: XamanBackend.XappInfoResponse & { listed?: boolean }) => {
                // `listed`: if the backend gives it, an xApp that is not listed has no button
                const networks = info?.listed !== false && Array.isArray(info?.networks) ? info.networks : [];
                this.rememberXApp(identifier, networks.filter((network) => typeof network === 'string'));
            },
            (error) => {
                this.xAppPending.delete(identifier);
                // the backend has no such xApp (removed or disabled): that is an answer too
                if (/non 200\) 404\b.*xApp not found/.test(String(error?.message))) this.rememberXApp(identifier, []);
                else this.retryXApp(identifier);
            },
        );
    };

    private rememberXApp = (identifier: string, networks: string[]) => {
        const retry = this.xAppRetries.get(identifier);
        if (retry?.timer) clearTimeout(retry.timer);
        this.xAppRetries.delete(identifier);
        this.xAppPending.delete(identifier);
        this.xAppNetworks.set(identifier, networks);
        this.xAppAnswered.set(identifier, Date.now());
        this.xAppListeners.forEach((listener) => {
            try {
                listener();
            } catch {
                // a listener must not stop the others
            }
        });
    };

    /**
     * After a request that failed (no connection): asks again later by itself, while a button waits for the
     * answer (a quiet Home screen gives no other moment). The time between two tries doubles, up to 5 minutes.
     */
    private retryXApp = (identifier: string) => {
        const before = this.xAppRetries.get(identifier);
        if (before?.timer) clearTimeout(before.timer);
        const delay = before?.delay || XAPP_RETRY_MS;
        const retry: { timer?: ReturnType<typeof setTimeout>; delay: number } = {
            delay: Math.min(delay * 2, XAPP_RETRY_MAX_MS),
        };
        retry.timer = setTimeout(() => {
            retry.timer = undefined;
            if (this.xAppListeners.size > 0) this.needXApp(identifier);
        }, delay + 1000);
        this.xAppRetries.set(identifier, retry);
    };

    /**
     * Calls the listener when an answer for an xApp arrives. Returns the function that stops it.
     */
    onXApp = (listener: () => void) => {
        this.xAppListeners.add(listener);
        return () => {
            this.xAppListeners.delete(listener);
        };
    };

    /**
     * Gets a list of currencies supported in the app.
     * @returns {Promise} A promise that resolves with the list of currencies.
     */
    getCurrenciesList = (): Promise<XamanBackend.CurrenciesResponse> => {
        return ApiService.fetch(Endpoints.Currencies, 'GET', { locale: Localize.getCurrentLocale() });
    };

    /**
     * Performs an audit trail action for and XRP Ledger account.
     * @param {string} destination - The destination account of the audit trail.
     * @param {{ reason: string }} reason - The reason for the audit trail action.
     * @returns {Promise} A promise that resolves when the audit trail action is completed.
     */
    auditTrail = (destination: string, reason: { [key: string]: any }): Promise<XamanBackend.AuditTrailResponse> => {
        return ApiService.fetch(
            Endpoints.AuditTrail,
            'POST',
            {
                destination,
            },
            reason,
        );
    };

    /**
     * Get service fee
     * NOTE: values are in drops
     */
    getServiceFee = async (
        txJson?: any | undefined,
        payloadUuid?: string,
    ): Promise<{
        availableFees: { type: string; value: string }[];
        feeHooks: number;
        feePercentage: number;
        suggested: string;
        submitCondition?: {
            minMovedShare?: number;
            field?: string;
            amount?: string | { currency: string; issuer: string; value: string };
            allRequiredInnerSucceeded?: boolean;
            requiredInner?: number[];
            inner?: Array<{
                index: number;
                minMovedShare: number;
                field: string;
                amount: string | { currency: string; issuer: string; value: string };
            }>;
        };
    }> => {
        const body = {
            txJson,
            network: NetworkService.network?.key,
            payload: payloadUuid,
        };

        this.logger.warn(`Fetching service fee for ${txJson?.Account} @ ${payloadUuid}`);

        let timeoutId: ReturnType<typeof setTimeout> | undefined;

        try {
            const pr = await Promise.race([
                ApiService.fetch(Endpoints.ServiceFee, 'POST', null, body),
                new Promise((resolve) => {
                    timeoutId = setTimeout(() => {
                        resolve({});
                    }, 6_000);
                }),
            ]);

            if (pr && (pr as any)?.availableFees) {
                return pr;
            }
        } catch (error) {
            // No fee
        } finally {
            if (timeoutId) {
                clearTimeout(timeoutId);
            }
        }

        // Default, so we know if we get a 0 drop Fee payment there has been a timeout on
        // fetching the available fee.
        // This will fail but that's fine.

        return {
            availableFees: [{ type: 'LOW', value: '0' }],
            feeHooks: 0,
            feePercentage: 0,
            suggested: 'LOW',
        };
    };

    /**
     * Gets translation data based on a UUID.
     * @param {string} uuid - The UUID for translation data.
     * @returns {Promise} A promise that resolves with translation json data.
     */
    getTranslation = (uuid: string): Promise<any> => {
        return ApiService.fetch(Endpoints.Translation, 'GET', { uuid });
    };

    /**
     * Gets details about a list of NFT tokens.
     * @param {string} account - The account associated with the NFT token.
     * @param {string[]} tokens - An array of NFT token IDs.
     * @returns {Promise<XamanBackend.NFTDetailsResponse>} A promise that resolves with details about the NFT tokens.
     */
    getNFTDetails = (account: string, tokens: string[]): Promise<XamanBackend.NFTDetailsResponse> => {
        return ApiService.fetch(Endpoints.NftDetails, 'POST', null, { account, tokens });
    };

    /**
     * Gets a list of XLS20 tokens offered by users.
     * @param {string} account - The account of the user offering XLS20 tokens.
     * @returns {Promise} A promise that resolves with the list of offered XLS20 tokens.
     */
    getNFTOffered = (account: string): Promise<NFTokenOffer[]> | Promise<URIToken[]> => {
        return ApiService.fetch(Endpoints.NftOffered, 'GET', { account })
            .then(async (res: XamanBackend.NFTOfferedResponse) => {
                if (isEmpty(res)) {
                    return [];
                }

                // fetch the offer objects from ledger
                const ledgerOffers = await Promise.all(
                    res
                        .map(({ OfferID, URITokenID, ledger_close_time }) => {
                            return LedgerService.getLedgerEntry<LedgerNFTokenOffer | LedgerURIToken>({
                                index: URITokenID || OfferID,
                            })
                                .then((resp) => {
                                    // something went wrong ?
                                    if ('error' in resp) {
                                        return null;
                                    }

                                    const { node } = resp;
                                    if (node) {
                                        // Only what is an open offer in the ledger now: a URIToken stays
                                        // after its sell offer is accepted or cancelled.
                                        if (isOpenOfferRequest(node, account) && ledger_close_time) {
                                            // combine ledger time with the object so we have some dates to show
                                            return Object.assign(node, {
                                                LedgerCloseTime: ledger_close_time,
                                            });
                                        }
                                    }

                                    return null;
                                })
                                .catch(() => {
                                    return null;
                                });
                        })
                        .filter(Boolean) as unknown as LedgerNFTokenOffer[],
                );

                return ledgerOffers.map(LedgerObjectFactory.fromLedger).filter(Boolean) as NFTokenOffer[];
            })
            .catch((error) => {
                this.logger.error('getNFTOffered', error);
                return [];
            });
    };

    /**
     * Gets network rails data.
     * @returns {Promise} A promise that resolves with network rails data.
     */
    getNetworkRails = (): Promise<XamanBackend.NetworkRailsResponse> => {
        return ApiService.fetch(Endpoints.NetworkRails, 'GET');
    };

    /**
     * Get liquidity boundaries for a specific issuer and currency.
     *
     * @param {string} issuer - The issuer's identifier.
     * @param {string} currency - The currency's identifier.
     * @returns {Promise} - A promise that resolves to an object containing liquidity boundaries.
     */
    getLiquidityBoundaries = (issuer: string, currency: string): Promise<XamanBackend.LiquidityBoundaries> => {
        return ApiService.fetch(Endpoints.LiquidityBoundaries, 'GET', {
            issuer,
            currency,
        });
    };

    /**
     * Drop cached fiat rates. A network switch must not keep another native asset's price.
     */
    onNetworkChange = () => {
        this.rateGeneration++;
        this.rates.clear();
        this.rateRequests.clear();
    };

    /**
     * Gets the exchange rate for a currency against the current native asset.
     * @param {string} currencyCode - The currency code.
     * @returns {Promise} A promise that resolves with the exchange rate data.
     */
    getCurrencyRate = (currencyCode: string): Promise<RatesType> => {
        // Captured once. ApiService reads X-Xaman-Net after an await, and the response can
        // arrive after a switch. The cache entry and the field we read must stay this asset.
        const nativeAsset = NetworkService.getNativeAsset();
        const networkKey = NetworkService.getNetwork()?.key ?? '';
        const cacheKey = `${currencyCode}-${networkKey}-${nativeAsset}`;

        const cached = this.rates.get(cacheKey);
        if (cached) {
            const passedSeconds = moment().diff(moment.unix(cached.lastSync), 'second');
            if (passedSeconds <= 60) {
                return Promise.resolve(cached);
            }
        }

        // Each consumer keeps its own UI callback, but shares the same network request.
        const pending = this.rateRequests.get(cacheKey);
        if (pending) return pending;
        const generation = this.rateGeneration;

        const headers: { [key: string]: string } = {
            'Cache-Control': 'no-cache',
        };
        if (networkKey) {
            headers['X-Xaman-Net'] = networkKey;
        }

        const request = ApiService.fetch(Endpoints.Rates, 'GET', { currency: currencyCode }, undefined, headers).then(
            (response: XamanBackend.CurrencyRateResponse) => {
                const rate = {
                    rate: get(response, nativeAsset, 0),
                    code: currencyCode,
                    symbol: get(response, '__meta.currency.symbol'),
                    lastSync: moment().unix(),
                };
                // A reply from before a network switch still resolves for its original callers.
                if (generation === this.rateGeneration) this.rates.set(cacheKey, rate);
                return rate;
            },
        ).finally(() => {
            // An old reply must not remove a newer request after switching away and back.
            if (this.rateRequests.get(cacheKey) === request) this.rateRequests.delete(cacheKey);
        });
        this.rateRequests.set(cacheKey, request);
        return request;
    };

    /**
     * Checks whether a specific currency issued by a given issuer is vetted.
     *
     * This function retrieves a list of curated IOUs associated with the issuer
     * and determines if the specified currency is vetted based on the presence of its name
     *
     * @param {string} issuer - The unique identifier of the issuer.
     * @param {string} currency - The currency to check for vetting.
     * @returns {Promise<boolean>} A promise that resolves to a boolean indicating whether the currency is vetted.
     */
    isVettedCurrency = (issuer: string, currency: string): Promise<boolean> => {
        return new Promise((resolve, reject) => {
            this.getCuratedIOUs({
                issuer,
            })
                .then(({ details }) => {
                    const vettedCurrency =
                        typeof details === 'object' &&
                        Object.values(details).find((detail) => {
                            return detail?.currencies?.[currency]?.name;
                        });
                    resolve(!!vettedCurrency);
                })
                .catch(reject);
        });
    };

    verifyPurchase = (purchases: InAppPurchaseReceipt) => {
        return ApiService.fetch(Endpoints.VerifyPurchase, 'POST', null, purchases);
    };

    acknowledgePurchase = (purchases: InAppPurchaseReceipt) => {
        return ApiService.fetch(Endpoints.VerifyPurchase, 'PATCH', null, purchases);
    };

    getExtAssets = (account: string, network: string) => {
        return ApiService.fetch(Endpoints.ExtAssets, 'GET', {
            account,
            network,
        });
    };

    /**
     * Get account external assets
     */
    getAccountExtAssets = async (
        account: string,
        marker?: string,
        combined = [] as AccountLinesTrustline[],
    ): Promise<AccountLinesTrustline[]> => {
        const network = NetworkService.getConnectionDetails().networkKey;
        if (!supportsExternalAssets(network)) return [];

        return this.getExtAssets(account, network).then(async (resp) => {
            if (NetworkService.getConnectionDetails().networkKey !== network ||
                (resp?.network && resp.network !== network)) return [];
            if ('error' in resp) {
                this.logger.error('Unable to get ext assets state', resp.error);
                return combined;
            }

            if (resp?.assets?.length) {
                return resp.assets.map(
                    (
                        asset: {
                            account: string;
                            currency: string;
                            balance: string;
                            limit_peer: string;
                            order?: number;
                        },
                        index: number,
                    ) => {
                        return {
                            order: asset.order || -5000 + index,
                            account: asset.account,
                            currency: asset.currency,
                            balance: asset.balance,
                            limit: EXTERNAL_ASSET_LIMIT,
                            limit_peer: asset.limit_peer,
                            no_ripple: true,
                            no_ripple_peer: false,
                            freeze: false,
                            obligation: false,
                            quality_in: 0,
                            quality_out: 0,
                            authorized: true,
                            peer_authorized: true,
                        };
                    },
                );
            }

            return [];
        });
    };

    getAccountWorth = async (account: string, network: string, currency: string, origin: string = '') => {
        const hashKey = `accountworth_${account}_${network}_${currency}`;
        if (typeof lastHashes?.[hashKey] === 'undefined') {
            lastHashes[hashKey] = ['', {}];
        }
        // console.log('getAccountWorth', account, network, currency, origin);

        const data = await ApiService.fetch(Endpoints.AccountWorth, 'GET', {
            account,
            network,
            currency,
            hash: (lastHashes[hashKey][1]?.lineItems || []).length > 0 ? lastHashes[hashKey][0] : '',
            origin,
        });

        if (data?.hash) {
            if (lastHashes[hashKey][0] === data.hash && (lastHashes[hashKey][1]?.lineItems || []).length > 0) {
                // console.log('Skipping accountworth', data.hash);
                // Return from cache
                // console.log('Account worth from local cache hash', hashKey, data.hash); // , lastHashes[hashKey][1]
                return lastHashes[hashKey][1];
            }

            // console.log('Account worth from live, remote hash', hashKey, data.hash); // , data

            if ((data?.lineItems || []).length > 0) {
                // Only cache if we have something
                if (!data?.lineItemsCacheSuppressed) {
                    lastHashes[hashKey][0] = data.hash;
                    lastHashes[hashKey][1] = data;
                }
            }
        }

        if ((data?.lineItems || []).length < 1) {
            if ((lastHashes[hashKey][1]?.lineItems || []).length > 0) {
                // Reponse had no line items, but we have them in cache
                // console.log('[FALLBACK] account worth from local cache hash', hashKey, data.hash);
                // lastHashes[hashKey][1],
                this.logger.warn('[Fallback] AccountWorth fallback from local cache', {
                    hashKey,
                });

                return lastHashes[hashKey][1];
            }
        }

        return data;
    };
}

export default new BackendService();
