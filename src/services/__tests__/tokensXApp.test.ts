/**
 * Issues 831 and 832: which screen the "Add a token" button opens. The tokens xApp only when the backend has the
 * swap switch on for the connected network AND lists that network for the tokens xApp; else the panel of the app.
 * The button does not wait for the backend when it can do without (an old list, the request at the start, the
 * XRP Ledger main network).
 */
import BackendService from '../BackendService';
import NetworkService from '../NetworkService';
import {
    addTokenRoute,
    addTokenRouteNow,
    tokensXAppAnswer,
    prefetchTokensXAppNetworks,
    forgetTokensXAppNetworks,
    NETWORKS_VALID_MS,
    ANSWER_LIMIT_MS,
} from '../tokensXApp';

jest.mock('@services/BackendService', () => ({ __esModule: true, default: { getXAppInfo: jest.fn() } }));
// as the real service: `network` is not set before the first connection, hasSwap reads the stored switch
jest.mock('@services/NetworkService', () => ({
    __esModule: true,
    default: { network: undefined, hasSwap: jest.fn() },
}));

/* Helpers ==================================================================== */
const ALL_KEYS = ['MAINNET', 'TESTNET', 'DEVNET', 'XAHAU', 'XAHAUTESTNET', 'CUSTOM-1'];
const OTHER_KEYS = ALL_KEYS.filter((key) => key !== 'MAINNET');
// what the backend gives today: the tokens xApp is for the XRP Ledger only
const TODAY = ['MAINNET'];

let swapKeys: string[];
let now: number;

const connect = (network: string | undefined, swap: string[] = ALL_KEYS) => {
    (NetworkService as any).network = network ? { key: network } : undefined;
    swapKeys = swap;
};
const backendLists = (networks: unknown) => {
    jest.mocked(BackendService.getXAppInfo).mockResolvedValue({ networks } as any);
};
const backendFails = () => {
    jest.mocked(BackendService.getXAppInfo).mockRejectedValue(new Error('offline'));
};
// let the request of the background end
const settle = () => new Promise<void>((resolve) => {
    setImmediate(resolve);
});
const requests = () => jest.mocked(BackendService.getXAppInfo).mock.calls.length;
const later = (ms: number) => {
    now += ms;
};

beforeEach(() => {
    jest.clearAllMocks();
    forgetTokensXAppNetworks();
    now = 1_000_000;
    jest.spyOn(Date, 'now').mockImplementation(() => now);
    connect('MAINNET', []);
    jest.mocked(NetworkService.hasSwap).mockImplementation(() => {
        const key = NetworkService.network?.key;
        return !!key && swapKeys.includes(key);
    });
    backendLists(TODAY);
});
afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
});

/* Tests ==================================================================== */
describe('the rule: network key, swap switch, known list', () => {
    const lists: [string, string[] | undefined][] = [
        ['the list of today', TODAY],
        ['a list with all networks', ALL_KEYS],
        ['an empty list', []],
        ['no list', undefined],
    ];

    describe.each(lists)('swap switch off, %s', (_name, networks) => {
        it.each([...ALL_KEYS, undefined])('%s: the panel of the app', (key) => {
            expect(addTokenRoute(key, false, networks)).toBe('panel');
        });
    });

    describe.each(lists)('swap switch on, no network, %s', (_name, networks) => {
        it('the panel of the app', () => {
            expect(addTokenRoute(undefined, true, networks)).toBe('panel');
            expect(addTokenRoute('', true, networks)).toBe('panel');
        });
    });

    it.each(ALL_KEYS)('swap switch on, the list of today, %s', (key) => {
        expect(addTokenRoute(key, true, TODAY)).toBe(key === 'MAINNET' ? 'xapp' : 'panel');
    });

    it.each(ALL_KEYS)('swap switch on, a list with all networks, %s: the xApp', (key) => {
        expect(addTokenRoute(key, true, ALL_KEYS)).toBe('xapp');
    });

    it.each(ALL_KEYS)('swap switch on, an empty list, %s: the panel of the app', (key) => {
        expect(addTokenRoute(key, true, [])).toBe('panel');
    });

    it('swap switch on, no list, the XRP Ledger main network: the xApp at once, as before the rule', () => {
        expect(addTokenRoute('MAINNET', true, undefined)).toBe('xapp');
    });

    it.each(OTHER_KEYS)('swap switch on, no list, %s: ask', (key) => {
        expect(addTokenRoute(key, true, undefined)).toBe('ask');
    });

    it('a list with Xahau and without the main network', () => {
        expect(addTokenRoute('XAHAU', true, ['XAHAU'])).toBe('xapp');
        expect(addTokenRoute('MAINNET', true, ['XAHAU'])).toBe('panel');
    });
});

describe('the route at once, per state of the list', () => {
    it.each(ALL_KEYS)('swap switch off on %s: the panel, no request (new, old, no list, failed)', async (key) => {
        connect(key, []);
        backendLists(ALL_KEYS);
        expect(addTokenRouteNow()).toBe('panel');
        expect(await tokensXAppAnswer()).toBe(false);
        prefetchTokensXAppNetworks();
        later(NETWORKS_VALID_MS * 3);
        expect(addTokenRouteNow()).toBe('panel');
        await settle();
        expect(requests()).toBe(0);
    });

    it('no list yet, the main network: the xApp at once, the request goes on in the background', async () => {
        connect('MAINNET');
        let answer!: (value: unknown) => void;
        jest.mocked(BackendService.getXAppInfo).mockReturnValueOnce(
            new Promise((resolve) => {
                answer = resolve;
            }) as any,
        );

        expect(addTokenRouteNow()).toBe('xapp');
        await settle();
        expect(requests()).toBe(1);

        // a slow answer: the next taps open the xApp too, with no more requests
        expect(addTokenRouteNow()).toBe('xapp');
        await settle();
        expect(requests()).toBe(1);

        // the answer says: not on the main network. The next tap follows it.
        answer({ networks: ['XAHAU'] });
        await settle();
        expect(addTokenRouteNow()).toBe('panel');
    });

    it.each(OTHER_KEYS)('no list yet, %s: ask', (key) => {
        connect(key);
        expect(addTokenRouteNow()).toBe('ask');
    });

    it.each(ALL_KEYS)('a new list, %s: at once from the list, no request', async (key) => {
        connect('MAINNET');
        prefetchTokensXAppNetworks();
        await settle();
        expect(requests()).toBe(1);

        connect(key);
        later(NETWORKS_VALID_MS - 1);
        expect(addTokenRouteNow()).toBe(key === 'MAINNET' ? 'xapp' : 'panel');
        await settle();
        expect(requests()).toBe(1);
    });

    it.each(ALL_KEYS)('an old list, %s: at once from the old list, one request in the background', async (key) => {
        connect('MAINNET');
        prefetchTokensXAppNetworks();
        await settle();

        connect(key);
        later(NETWORKS_VALID_MS);
        // the backend has a new list now
        backendLists(ALL_KEYS);
        expect(addTokenRouteNow()).toBe(key === 'MAINNET' ? 'xapp' : 'panel');
        expect(addTokenRouteNow()).toBe(key === 'MAINNET' ? 'xapp' : 'panel');
        await settle();
        expect(requests()).toBe(2);

        // the next tap has the new list
        expect(addTokenRouteNow()).toBe('xapp');
        await settle();
        expect(requests()).toBe(2);
    });

    it('an old list and a request that fails: the old list stays, the next request after 5 minutes', async () => {
        connect('MAINNET');
        backendLists(['MAINNET', 'XAHAU']);
        prefetchTokensXAppNetworks();
        await settle();

        later(NETWORKS_VALID_MS);
        backendFails();
        connect('XAHAU');
        expect(addTokenRouteNow()).toBe('xapp');
        await settle();
        expect(requests()).toBe(2);

        // the old list is still there, and there is no request for each tap
        connect('TESTNET');
        expect(addTokenRouteNow()).toBe('panel');
        connect('XAHAU');
        expect(addTokenRouteNow()).toBe('xapp');
        later(NETWORKS_VALID_MS - 1);
        expect(addTokenRouteNow()).toBe('xapp');
        await settle();
        expect(requests()).toBe(2);

        later(1);
        expect(addTokenRouteNow()).toBe('xapp');
        await settle();
        expect(requests()).toBe(3);
    });

    it.each([
        ['no list', undefined],
        ['a text', 'MAINNET'],
        ['an object', { MAINNET: true }],
        ['null', null],
    ])('an old list and an answer with %s for the networks: the old list stays', async (_name, networks) => {
        connect('MAINNET');
        prefetchTokensXAppNetworks();
        await settle();

        later(NETWORKS_VALID_MS);
        backendLists(networks);
        expect(addTokenRouteNow()).toBe('xapp');
        await settle();
        connect('TESTNET');
        expect(addTokenRouteNow()).toBe('panel');
    });

    it('a failed first request: the main network opens the xApp, another network asks', async () => {
        backendFails();
        connect('MAINNET');
        prefetchTokensXAppNetworks();
        await settle();
        expect(requests()).toBe(1);

        expect(addTokenRouteNow()).toBe('xapp');
        connect('TESTNET');
        expect(addTokenRouteNow()).toBe('ask');
        // no request for each tap after a failure
        await settle();
        expect(requests()).toBe(1);
    });

    it('values in the list that are not a text do not count', async () => {
        connect('XAHAU');
        backendLists([null, 7, 'MAINNET', { key: 'XAHAU' }]);
        prefetchTokensXAppNetworks();
        await settle();
        expect(addTokenRouteNow()).toBe('panel');
        connect('MAINNET');
        expect(addTokenRouteNow()).toBe('xapp');
    });

    it('the clock of the phone went back: the list is asked again', async () => {
        connect('MAINNET');
        prefetchTokensXAppNetworks();
        await settle();
        later(-60_000);
        expect(addTokenRouteNow()).toBe('xapp');
        await settle();
        expect(requests()).toBe(2);
    });
});

describe('the answer for the route "ask"', () => {
    it.each(OTHER_KEYS)('%s, the list of today: the panel of the app; the next tap needs no answer', async (key) => {
        connect(key);
        expect(addTokenRouteNow()).toBe('ask');
        expect(await tokensXAppAnswer()).toBe(false);
        expect(requests()).toBe(1);
        expect(addTokenRouteNow()).toBe('panel');
    });

    it.each(OTHER_KEYS)('%s, a list with the network: the xApp', async (key) => {
        connect(key);
        backendLists(ALL_KEYS);
        expect(await tokensXAppAnswer()).toBe(true);
        expect(addTokenRouteNow()).toBe('xapp');
    });

    it('no answer (an error): the panel of the app, and the next tap asks again', async () => {
        connect('TESTNET');
        backendFails();
        expect(await tokensXAppAnswer()).toBe(false);
        expect(addTokenRouteNow()).toBe('ask');
        backendLists(ALL_KEYS);
        expect(await tokensXAppAnswer()).toBe(true);
        expect(requests()).toBe(2);
    });

    it('a request that throws at once is no answer', async () => {
        connect('TESTNET');
        jest.mocked(BackendService.getXAppInfo).mockImplementationOnce(() => {
            throw new Error('not ready');
        });
        expect(await tokensXAppAnswer()).toBe(false);
    });

    it('an answer without a body: the panel of the app', async () => {
        connect('TESTNET');
        jest.mocked(BackendService.getXAppInfo).mockResolvedValueOnce(undefined as any);
        expect(await tokensXAppAnswer()).toBe(false);
    });

    it('an answer that comes too late: the panel for this tap; the answer counts for the next', async () => {
        jest.useFakeTimers();
        jest.spyOn(Date, 'now').mockImplementation(() => now);
        connect('TESTNET');
        let answer!: (value: unknown) => void;
        jest.mocked(BackendService.getXAppInfo).mockReturnValueOnce(
            new Promise((resolve) => {
                answer = resolve;
            }) as any,
        );

        const first = tokensXAppAnswer();
        let done = false;
        first.then(() => {
            done = true;
        });
        await jest.advanceTimersByTimeAsync(ANSWER_LIMIT_MS - 1);
        expect(done).toBe(false);

        await jest.advanceTimersByTimeAsync(1);
        expect(await first).toBe(false);

        answer({ networks: ['TESTNET'] });
        await jest.advanceTimersByTimeAsync(0);
        expect(addTokenRouteNow()).toBe('xapp');
        expect(requests()).toBe(1);
    });

    it('the limit is short: 1.5 seconds', () => {
        expect(ANSWER_LIMIT_MS).toBe(1500);
    });

    it('a late error after the time limit is not an unhandled rejection', async () => {
        jest.useFakeTimers();
        jest.spyOn(Date, 'now').mockImplementation(() => now);
        connect('TESTNET');
        let fail!: (error: Error) => void;
        jest.mocked(BackendService.getXAppInfo).mockReturnValueOnce(
            new Promise((_resolve, reject) => {
                fail = reject;
            }) as any,
        );
        const first = tokensXAppAnswer();
        await jest.advanceTimersByTimeAsync(ANSWER_LIMIT_MS);
        expect(await first).toBe(false);
        fail(new Error('late'));
        await jest.advanceTimersByTimeAsync(0);
        expect(addTokenRouteNow()).toBe('ask');
    });

    it('one request for taps at the same time, and for a tap while the first request runs', async () => {
        connect('TESTNET');
        backendLists(ALL_KEYS);
        prefetchTokensXAppNetworks();
        const answers = await Promise.all([tokensXAppAnswer(), tokensXAppAnswer(), tokensXAppAnswer()]);
        expect(answers).toEqual([true, true, true]);
        expect(requests()).toBe(1);
    });

    it('the swap switch went off or the network went away: no, and no request', async () => {
        connect('TESTNET', []);
        expect(await tokensXAppAnswer()).toBe(false);
        connect(undefined);
        expect(await tokensXAppAnswer()).toBe(false);
        expect(requests()).toBe(0);
    });
});

describe('the request before the tap', () => {
    it('one request on a network with the swap switch, the next not before 5 minutes', async () => {
        connect('MAINNET');
        prefetchTokensXAppNetworks();
        prefetchTokensXAppNetworks();
        await settle();
        prefetchTokensXAppNetworks();
        later(NETWORKS_VALID_MS - 1);
        prefetchTokensXAppNetworks();
        await settle();
        expect(requests()).toBe(1);
        expect(BackendService.getXAppInfo).toHaveBeenCalledWith('xaman.tokens');

        later(1);
        prefetchTokensXAppNetworks();
        prefetchTokensXAppNetworks();
        await settle();
        expect(requests()).toBe(2);
    });

    it('also after a request that failed: the next not before 5 minutes', async () => {
        connect('TESTNET');
        backendFails();
        prefetchTokensXAppNetworks();
        await settle();
        later(NETWORKS_VALID_MS - 1);
        prefetchTokensXAppNetworks();
        await settle();
        expect(requests()).toBe(1);

        later(1);
        prefetchTokensXAppNetworks();
        await settle();
        expect(requests()).toBe(2);
    });

    it.each(ALL_KEYS)('no request on %s without the swap switch', async (key) => {
        connect(key, ALL_KEYS.filter((other) => other !== key));
        prefetchTokensXAppNetworks();
        await settle();
        expect(requests()).toBe(0);
    });

    it('the list is for all networks: a network change needs no new request', async () => {
        backendLists(['MAINNET', 'XAHAU']);
        connect('MAINNET');
        prefetchTokensXAppNetworks();
        await settle();
        connect('XAHAU');
        prefetchTokensXAppNetworks();
        expect(addTokenRouteNow()).toBe('xapp');
        connect('XAHAUTESTNET');
        prefetchTokensXAppNetworks();
        expect(addTokenRouteNow()).toBe('panel');
        await settle();
        expect(requests()).toBe(1);
    });
});

describe('no connected network', () => {
    // The real service before the first connection: `network` is not set (getNetwork() throws), and hasSwap()
    // compares an empty key with the stored list: true when that list is empty.
    it.each([true, false])('hasSwap() gives %s: the panel of the app, no request, no error', async (swap) => {
        connect(undefined);
        jest.mocked(NetworkService.hasSwap).mockReturnValue(swap);

        expect(addTokenRouteNow()).toBe('panel');
        expect(await tokensXAppAnswer()).toBe(false);
        expect(() => prefetchTokensXAppNetworks()).not.toThrow();
        await settle();
        expect(requests()).toBe(0);
    });

    it('the swap switch is read first: a network without it is not read at all', () => {
        const service = NetworkService as any;
        const read = jest.fn(() => ({ key: 'MAINNET' }));
        Object.defineProperty(service, 'network', { get: read, configurable: true });
        try {
            jest.mocked(NetworkService.hasSwap).mockReturnValue(false);
            expect(addTokenRouteNow()).toBe('panel');
            prefetchTokensXAppNetworks();
            expect(read).not.toHaveBeenCalled();
        } finally {
            Object.defineProperty(service, 'network', { value: undefined, writable: true, configurable: true });
        }
    });
});
