/**
 * A button that opens an xApp (Buy, Teleport) shows only while the backend knows that xApp for the current
 * network. The service asks for each of these xApps one time, at the app start, and keeps the answer for the
 * session.
 */
import BackendService from '../BackendService';
import ApiService from '../ApiService';
import NetworkService from '../NetworkService';

jest.mock('@services/ApiService', () => ({ __esModule: true, default: { fetch: jest.fn() } }));
jest.mock('@services/NetworkService', () => ({ __esModule: true, default: {
    getConnectionDetails: jest.fn(), getNetwork: jest.fn(), on: jest.fn(), off: jest.fn(),
} }));
jest.mock('@services/LedgerService', () => ({ __esModule: true, default: { on: jest.fn(), off: jest.fn() } }));
jest.mock('@services/LoggerService', () => ({ __esModule: true, default: {
    createLogger: () => ({ debug: jest.fn(), warn: jest.fn(), error: jest.fn() }),
} }));

const onNetwork = (key: string) => jest.mocked(NetworkService.getNetwork).mockReturnValue({ key } as any);
const settle = () => new Promise((resolve) => { setImmediate(resolve); });
const gone = () => new Error('API error (non 200) 404 {"error":"xApp not found","code":404}');
const asked = () => jest.mocked(ApiService.fetch).mock.calls.map(([, , params]) => (params as any).xAppId);
let now = 1_000_000;
const pass = (ms: number) => {
    now += ms;
    jest.advanceTimersByTime(ms);
    return settle();
};

beforeEach(() => {
    jest.clearAllMocks();
    now += 24 * 60 * 60 * 1000;
    // the timer of a retry runs only when a test moves the time
    jest.useFakeTimers({ doNotFake: ['Date', 'setImmediate'] });
    jest.spyOn(Date, 'now').mockImplementation(() => now);
});

afterEach(() => {
    jest.clearAllTimers();
    jest.useRealTimers();
    jest.restoreAllMocks();
});

it('asks for the Buy and the Teleport xApp at the app start, and knows each one per network', async () => {
    onNetwork('TESTNET');
    jest.mocked(ApiService.fetch).mockImplementation((_endpoint, _method, params: any) => Promise.resolve(
        { networks: params.xAppId === 'xahau.teleport' ? ['MAINNET', 'XAHAU'] : ['MAINNET'] }));

    // the app is not set up yet: no request
    await BackendService.initialize({ initialized: false } as any);
    expect(ApiService.fetch).not.toHaveBeenCalled();

    await BackendService.initialize({ initialized: true } as any);
    expect(asked()).toEqual(['xumm.buysellxrp', 'xahau.teleport']);
    await settle();

    // one answer per xApp covers all networks: a network change needs no request
    expect(BackendService.isXAppAvailable('xumm.buysellxrp')).toBe(false);
    onNetwork('MAINNET');
    expect(BackendService.isXAppAvailable('xumm.buysellxrp')).toBe(true);
    expect(BackendService.isXAppAvailable('xahau.teleport')).toBe(true);
    onNetwork('XAHAU');
    expect(BackendService.isXAppAvailable('xumm.buysellxrp')).toBe(false);
    expect(BackendService.isXAppAvailable('xahau.teleport')).toBe(true);

    // an answer that gives a button stays for the session: no new request, also hours later and at a soft start
    now += 6 * 60 * 60 * 1000;
    BackendService.needXApp('xahau.teleport');
    onNetwork('MAINNET');
    BackendService.needXApp('xumm.buysellxrp');
    BackendService.needXApp('xahau.teleport');
    await BackendService.initialize({ initialized: true } as any);
    expect(ApiService.fetch).toHaveBeenCalledTimes(2);
});

it('takes the button away for an xApp that the backend does not have, or has for other networks only', async () => {
    onNetwork('XAHAU');
    const listener = jest.fn();
    const stop = BackendService.onXApp(listener);
    expect(BackendService.isXAppAvailable('test.gone')).toBe(false);

    jest.mocked(ApiService.fetch).mockRejectedValue(gone());
    BackendService.needXApp('test.gone');
    await settle();
    expect(BackendService.isXAppAvailable('test.gone')).toBe(false);
    expect(listener).toHaveBeenCalledTimes(1);
    // "no such xApp" is an answer: no request by a timer, and none for 10 minutes
    await pass(9 * 60 * 1000);
    BackendService.needXApp('test.gone');
    expect(ApiService.fetch).toHaveBeenCalledTimes(1);
    // after that, a button that needs it asks one more time: a short fault on the backend must not take the
    // button away for the session
    await pass(2 * 60 * 1000);
    expect(ApiService.fetch).toHaveBeenCalledTimes(1);
    jest.mocked(ApiService.fetch).mockResolvedValue({ networks: ['XAHAU'] });
    BackendService.needXApp('test.gone');
    await settle();
    expect(ApiService.fetch).toHaveBeenCalledTimes(2);
    expect(BackendService.isXAppAvailable('test.gone')).toBe(true);
    expect(listener).toHaveBeenCalledTimes(2);
    listener.mockClear();
    jest.mocked(ApiService.fetch).mockClear();

    // another 404 (a path that the backend does not have) is a fault, not an answer
    jest.mocked(ApiService.fetch).mockRejectedValue(new Error('API error (non 200) 404 {"error":"Not found"}'));
    BackendService.needXApp('test.other-404');
    await settle();
    await pass(31_000);
    expect(asked().filter((id) => id === 'test.other-404')).toHaveLength(2);
    jest.mocked(ApiService.fetch).mockClear();

    jest.mocked(ApiService.fetch).mockResolvedValue({ networks: ['MAINNET', 'TESTNET'] });
    BackendService.needXApp('test.other-network');
    await settle();
    expect(BackendService.isXAppAvailable('test.other-network')).toBe(false);

    // an answer that says "not listed" (if the backend adds that) or that has no networks: no button
    jest.mocked(ApiService.fetch).mockResolvedValue({ networks: ['XAHAU'], listed: false });
    BackendService.needXApp('test.not-listed');
    jest.mocked(ApiService.fetch).mockResolvedValue({ name: 'no networks' });
    BackendService.needXApp('test.no-networks');
    await settle();
    expect(BackendService.isXAppAvailable('test.not-listed')).toBe(false);
    expect(BackendService.isXAppAvailable('test.no-networks')).toBe(false);

    jest.mocked(ApiService.fetch).mockResolvedValue({ networks: ['XAHAU'], listed: true });
    BackendService.needXApp('test.listed');
    await settle();
    expect(BackendService.isXAppAvailable('test.listed')).toBe(true);
    expect(listener).toHaveBeenCalledTimes(4);

    stop();
    jest.mocked(ApiService.fetch).mockResolvedValue({ networks: ['XAHAU'] });
    BackendService.needXApp('test.after-stop');
    await settle();
    expect(listener).toHaveBeenCalledTimes(4);
});

it('asks again after a request that failed: by itself while a button waits, with more time each try', async () => {
    onNetwork('MAINNET');
    jest.mocked(ApiService.fetch).mockRejectedValue(new Error('no connection'));
    BackendService.needXApp('test.retry');
    BackendService.needXApp('test.retry');
    await settle();
    expect(ApiService.fetch).toHaveBeenCalledTimes(1);
    expect(BackendService.isXAppAvailable('test.retry')).toBe(false);

    // a new call within 30 seconds does not ask again
    now += 29_000;
    BackendService.needXApp('test.retry');
    expect(ApiService.fetch).toHaveBeenCalledTimes(1);

    // nothing waits for the answer: the timer does not ask
    await pass(2 * 60 * 1000);
    expect(ApiService.fetch).toHaveBeenCalledTimes(1);

    // a button waits: the service asks by itself, after 30 seconds, then 60
    const stop = BackendService.onXApp(jest.fn());
    BackendService.needXApp('test.retry');
    await settle();
    expect(ApiService.fetch).toHaveBeenCalledTimes(2);
    await pass(59_000);
    expect(ApiService.fetch).toHaveBeenCalledTimes(2);
    await pass(3_000);
    expect(ApiService.fetch).toHaveBeenCalledTimes(3);
    jest.mocked(ApiService.fetch).mockResolvedValue({ networks: ['MAINNET'] });
    await pass(122_000);
    expect(ApiService.fetch).toHaveBeenCalledTimes(4);
    expect(BackendService.isXAppAvailable('test.retry')).toBe(true);

    // with an answer there is no request without a reason
    await pass(60 * 60 * 1000);
    expect(ApiService.fetch).toHaveBeenCalledTimes(4);
    stop();
});

it('makes one request at a time for an xApp', async () => {
    onNetwork('MAINNET');
    let fail: (error: Error) => void = () => {};
    jest.mocked(ApiService.fetch).mockReturnValueOnce(new Promise((_resolve, reject) => { fail = reject; }));
    BackendService.needXApp('test.slow');
    // no answer yet: no second request, also after the 30 seconds
    now += 60_000;
    BackendService.needXApp('test.slow');
    expect(ApiService.fetch).toHaveBeenCalledTimes(1);
    // it fails: the timer of the retry asks, not each new call
    fail(new Error('timeout'));
    await settle();
    now += 20_000;
    BackendService.needXApp('test.slow');
    expect(ApiService.fetch).toHaveBeenCalledTimes(1);
});

it('starts the app also when the requests at the start give a fault', async () => {
    onNetwork('MAINNET');
    jest.mocked(ApiService.fetch).mockImplementation(() => { throw new Error('not ready'); });
    await expect(BackendService.initialize({ initialized: true } as any)).resolves.toBeUndefined();
});
