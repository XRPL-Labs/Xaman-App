/**
 * Issues 831 and 832: the "Add a token" route with the real swap switch of NetworkService (hasSwap() and the
 * `network` field), not a copy of it. The backend gives the switch as a list of network keys in the profile.
 */
import ProfileRepository from '@store/repositories/profile';

import BackendService from '../BackendService';
import NetworkService from '../NetworkService';
import {
    addTokenRouteNow,
    tokensXAppAnswer,
    prefetchTokensXAppNetworks,
    forgetTokensXAppNetworks,
} from '../tokensXApp';

/* Helpers ==================================================================== */
const XRPL_ONLY = 'MAINNET,DEVNET,TESTNET';
const WITH_XAHAU = 'MAINNET,DEVNET,TESTNET,XAHAU,XAHAUTESTNET';
const ALL_KEYS = ['MAINNET', 'TESTNET', 'DEVNET', 'XAHAU', 'XAHAUTESTNET', 'CUSTOM-1'];

const service = NetworkService as any;
let networkBefore: unknown;
let getXAppInfo: jest.SpyInstance;

const connect = (key: string | undefined) => {
    service.network = key ? { key } : undefined;
};
const swapNetworks = (list: string | undefined) => {
    jest.spyOn(ProfileRepository, 'getProfile').mockReturnValue((list === undefined ? undefined : {
        swapNetworks: list,
    }) as any);
};
const settle = () => new Promise<void>((resolve) => {
    setImmediate(resolve);
});

beforeEach(() => {
    networkBefore = service.network;
    forgetTokensXAppNetworks();
    // the tokens xApp of today: the XRP Ledger main network only
    getXAppInfo = jest.spyOn(BackendService, 'getXAppInfo').mockResolvedValue({ networks: ['MAINNET'] } as any);
});
afterEach(() => {
    service.network = networkBefore;
    jest.restoreAllMocks();
});

/* Tests ==================================================================== */
describe('the swap switch of today (the XRPL networks)', () => {
    beforeEach(() => swapNetworks(XRPL_ONLY));

    it('the main network: the xApp at once, one request in the background', async () => {
        connect('MAINNET');
        expect(NetworkService.hasSwap()).toBe(true);
        expect(addTokenRouteNow()).toBe('xapp');
        await settle();
        expect(getXAppInfo).toHaveBeenCalledTimes(1);
        expect(getXAppInfo).toHaveBeenCalledWith('xaman.tokens');
    });

    it.each(['TESTNET', 'DEVNET'])('%s: the answer of the backend, then the panel of the app', async (key) => {
        connect(key);
        expect(NetworkService.hasSwap()).toBe(true);
        expect(addTokenRouteNow()).toBe('ask');
        expect(await tokensXAppAnswer()).toBe(false);
        expect(addTokenRouteNow()).toBe('panel');
        expect(getXAppInfo).toHaveBeenCalledTimes(1);
    });

    it.each(['XAHAU', 'XAHAUTESTNET', 'CUSTOM-1'])('%s: no switch, the panel of the app, no request', async (key) => {
        connect(key);
        expect(NetworkService.hasSwap()).toBe(false);
        expect(addTokenRouteNow()).toBe('panel');
        prefetchTokensXAppNetworks();
        expect(await tokensXAppAnswer()).toBe(false);
        await settle();
        expect(getXAppInfo).not.toHaveBeenCalled();
    });
});

describe('the swap switch with Xahau (issue 831), the tokens xApp of today', () => {
    beforeEach(() => swapNetworks(WITH_XAHAU));

    it.each(['XAHAU', 'XAHAUTESTNET'])('%s: the panel of the app, not the stop screen of the xApp', async (key) => {
        connect(key);
        expect(NetworkService.hasSwap()).toBe(true);
        // the list asks when it comes on screen
        prefetchTokensXAppNetworks();
        await settle();
        expect(addTokenRouteNow()).toBe('panel');
        expect(getXAppInfo).toHaveBeenCalledTimes(1);
    });

    it('the xApp gets Xahau in its list: the xApp opens on Xahau', async () => {
        getXAppInfo.mockResolvedValue({ networks: ['MAINNET', 'XAHAU'] } as any);
        connect('XAHAU');
        prefetchTokensXAppNetworks();
        await settle();
        expect(addTokenRouteNow()).toBe('xapp');
        connect('XAHAUTESTNET');
        expect(addTokenRouteNow()).toBe('panel');
    });
});

describe.each(['', undefined])('the swap switch is off for the user (stored list %p)', (list) => {
    it.each(ALL_KEYS)('%s: the panel of the app, no request', async (key) => {
        swapNetworks(list);
        connect(key);
        expect(NetworkService.hasSwap()).toBe(false);
        expect(addTokenRouteNow()).toBe('panel');
        prefetchTokensXAppNetworks();
        expect(await tokensXAppAnswer()).toBe(false);
        await settle();
        expect(getXAppInfo).not.toHaveBeenCalled();
    });
});

describe('a profile with no list', () => {
    it('the panel of the app', () => {
        jest.spyOn(ProfileRepository, 'getProfile').mockReturnValue({} as any);
        connect('MAINNET');
        expect(addTokenRouteNow()).toBe('panel');
    });
});

describe('no connected network (before the first connection)', () => {
    it.each(['', XRPL_ONLY, undefined])('stored list %p: the panel of the app, no request, no error', async (list) => {
        swapNetworks(list);
        connect(undefined);
        // the real service: there is no network to read
        expect(() => NetworkService.getNetwork()).toThrow();

        expect(() => addTokenRouteNow()).not.toThrow();
        expect(addTokenRouteNow()).toBe('panel');
        expect(() => prefetchTokensXAppNetworks()).not.toThrow();
        expect(await tokensXAppAnswer()).toBe(false);
        await settle();
        expect(getXAppInfo).not.toHaveBeenCalled();
    });

    it('hasSwap() is true for an empty stored list and no network: the key is still needed', () => {
        swapNetworks('');
        connect(undefined);
        expect(NetworkService.hasSwap()).toBe(true);
        expect(addTokenRouteNow()).toBe('panel');
    });
});
