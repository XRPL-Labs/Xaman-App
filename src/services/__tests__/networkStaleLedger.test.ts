/**
 * The ledger data of the node has to be fresh (issue 571).
 *
 * A node can keep answering while its validated ledger does not move any more, or is far behind. The app
 * signed with an old Sequence and an old LastLedgerSequence: the transaction failed (tefPAST_SEQ,
 * tefMAX_LEDGER) and every new try gave the same bytes. The client (xrpl-client) says "online" in that state.
 *
 * Such a node is treated as no connection:
 *   - the app goes to the next node of the network, and tries the node it left last for 5 minutes;
 *   - with one node it connects again, with a pause that doubles to 30 seconds;
 *   - it does not say "Connected" until a node gives fresh ledger data;
 *   - a signature waits for fresh data, and is not made without it.
 * With margins: 25 seconds without a judgement after a connect, a network switch, the return to the app or
 * another network of the phone, and 30 seconds without a new validated ledger (one comes every 4 seconds).
 */
import { EventEmitter } from 'events';

import { Navigator } from '@common/helpers/navigator';
import AppService, { AppStateStatus, NetStateStatus } from '@services/AppService';

import NetworkService, { NetworkStateStatus, parseNodeTime } from '../NetworkService';

/* The client ==================================================================== */
const RIPPLE_EPOCH = 946684800;
const nodeTime = (ms: number) => {
    const d = new Date(ms);
    const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    const two = (n: number) => String(n).padStart(2, '0');
    return `${d.getUTCFullYear()}-${months[d.getUTCMonth()]}-${two(d.getUTCDate())} ${two(d.getUTCHours())}:${two(
        d.getUTCMinutes(),
    )}:${two(d.getUTCSeconds())}.000000 UTC`;
};

class FakeNode extends EventEmitter {
    static made: FakeNode[] = [];
    // how old the validated ledger of each node is (seconds), by address; a node that is not here is healthy
    static validatedAge: Record<string, number> = {};

    online = false;
    ledger = 1000;

    close = jest.fn();
    destroy = jest.fn();
    reinstate = jest.fn();
    send = jest.fn(async (request: any) => {
        if (request?.command === 'server_info') {
            const age = FakeNode.validatedAge[this.endpoints[0]] ?? 2;
            return { info: { time: nodeTime(Date.now()), validated_ledger: { age, seq: this.ledger } } };
        }
        return { id: 'x.network' };
    });
    getState = jest.fn(() => ({
        online: this.online,
        secLastContact: 1,
        server: { uri: this.endpoints[0], publicKey: 'NODE' },
        ledger: { last: this.ledger },
    }));

    constructor(public endpoints: string[], public options: unknown) {
        super();
        FakeNode.made.push(this);
    }

    comeOnline() {
        this.online = true;
        this.emit('online');
    }

    // a validated ledger that closed `age` seconds ago
    closeLedger(age = 0) {
        this.ledger += 1;
        this.emit('ledger', {
            type: 'ledgerClosed',
            ledger_index: this.ledger,
            ledger_time: Math.floor(Date.now() / 1000) - RIPPLE_EPOCH - age,
        });
    }
}

jest.mock('xrpl-client', () => ({
    __esModule: true,
    XrplClient: jest.fn((endpoints: string[], options: unknown) => new FakeNode(endpoints, options)),
}));

const service = NetworkService as any;
const nodes = () => FakeNode.made;
const latest = () => nodes()[nodes().length - 1];
const wait = async (seconds: number) => {
    await jest.advanceTimersByTimeAsync(seconds * 1000);
};
// a healthy node: a validated ledger every 4 seconds
const healthyFor = async (node: FakeNode, seconds: number) => {
    for (let passed = 0; passed < seconds; passed += 4) {
        await wait(4);
        node.closeLedger();
    }
};
const id = { equals: () => true, toHexString: () => 'network', toString: () => 'network' };
const threeNodes = {
    id,
    key: 'MAINNET',
    networkId: 0,
    defaultNode: { endpoint: 'wss://one.example' },
    nodes: [{ endpoint: 'wss://one.example' }, { endpoint: 'wss://two.example' }, { endpoint: 'wss://three.example' }],
};
const oneNode = {
    id,
    key: 'XAHAU',
    networkId: 21337,
    defaultNode: { endpoint: 'wss://only.example' },
    nodes: [{ endpoint: 'wss://only.example' }],
};

const start = (network: unknown) => {
    service.network = network;
    service.connect();
};

beforeEach(() => {
    jest.useFakeTimers();
    FakeNode.made = [];
    FakeNode.validatedAge = {};
    service.stopWatch();
    service.clearRetry();
    service.connection = undefined;
    service.connectionGaveUp = false;
    service.retryCount = 0;
    service.lastNetworkErrorId = undefined;
    service.connectionHolds = 0;
    service.clientListeners = [];
    service.resetLedgerFreshness();
    service.ledgerGraceFrom = 0;
    AppService.currentAppState = AppStateStatus.Active;
    AppService.netStatus = NetStateStatus.Connected;
    jest.spyOn(Navigator, 'showOverlay').mockImplementation(jest.fn() as any);
    // the address the client connects to is the endpoint of the list here
    jest.spyOn(service, 'normalizeEndpoint').mockImplementation(((endpoint: string) => endpoint) as any);
    ['updateNetworkReserve', 'updateNetworkDefinitions', 'updateNetworkFeatures'].forEach((name) =>
        jest.spyOn(service, name).mockImplementation(jest.fn()),
    );
});

afterEach(() => {
    service.stopWatch();
    service.clearRetry();
    jest.clearAllTimers();
    jest.restoreAllMocks();
    jest.useRealTimers();
});

describe('a healthy node', () => {
    it('is fresh as soon as it says that its validated ledger is new, and stays the one node for minutes', async () => {
        start(threeNodes);
        expect(service.isLedgerFresh()).toBe(false);
        latest().comeOnline();
        await wait(0.1);
        expect(service.isLedgerFresh()).toBe(true);
        expect(service.getConnectionStatus()).toBe(NetworkStateStatus.Connected);

        await healthyFor(latest(), 300);
        expect(nodes()).toHaveLength(1);
        expect(service.getConnectionStatus()).toBe(NetworkStateStatus.Connected);
        expect(service.isLedgerFresh()).toBe(true);
    });

    it('a gap of 20 seconds between two ledgers (a short drop) changes nothing', async () => {
        start(threeNodes);
        latest().comeOnline();
        await healthyFor(latest(), 40);
        await wait(20);
        expect(service.isLedgerFresh()).toBe(true);
        latest().closeLedger();
        await wait(11);
        expect(nodes()).toHaveLength(1);
        expect(service.getConnectionStatus()).toBe(NetworkStateStatus.Connected);
    });
});

describe('the validated ledger of the node does not move any more', () => {
    it('after 30 seconds the app goes to the next node, and says "Connected" again with fresh data only', async () => {
        start(threeNodes);
        const first = latest();
        first.comeOnline();
        await healthyFor(first, 40);
        expect(first.endpoints[0]).toBe('wss://one.example');

        // the node stops: it stays online and answers, no new ledger
        FakeNode.validatedAge['wss://one.example'] = 999;
        await wait(29);
        expect(nodes()).toHaveLength(1);
        expect(service.getConnectionStatus()).toBe(NetworkStateStatus.Connected);
        // the watch looks every 10 seconds
        await wait(12);
        expect(nodes()).toHaveLength(2);
        expect(first.destroy).toHaveBeenCalledTimes(1);
        expect(latest().endpoints).toEqual(['wss://two.example', 'wss://three.example', 'wss://one.example']);
        expect(service.getConnectionStatus()).toBe(NetworkStateStatus.Connecting);
        expect(service.isLedgerFresh()).toBe(false);

        // the next node is up: not "Connected" before it gave fresh data
        latest().online = true;
        latest().emit('online');
        expect(service.getConnectionStatus()).toBe(NetworkStateStatus.Connecting);
        await wait(0.1);
        expect(service.getConnectionStatus()).toBe(NetworkStateStatus.Connected);
        expect(service.isLedgerFresh()).toBe(true);
    });

    it('a client that connects again by itself to the same stale node does not start the count again', async () => {
        start(threeNodes);
        const first = latest();
        first.comeOnline();
        await healthyFor(first, 40);

        // 12 seconds after the last ledger the client closes and connects again (what xrpl-client does)
        await wait(12);
        FakeNode.validatedAge['wss://one.example'] = 12;
        first.emit('offline');
        first.emit('online');
        await wait(0.1);
        // the node says 12 seconds: still fresh, but no new start
        expect(service.isLedgerFresh()).toBe(true);
        await wait(20);
        expect(service.isLedgerFresh()).toBe(false);
        await wait(10);
        expect(nodes()).toHaveLength(2);
    });

    it('the node that was left is tried last for 5 minutes, then it is the first again', async () => {
        start(threeNodes);
        latest().comeOnline();
        await healthyFor(latest(), 40);
        await wait(41);
        expect(latest().endpoints[0]).toBe('wss://two.example');
        latest().comeOnline();
        await healthyFor(latest(), 60);

        // a new client for another reason inside the 5 minutes: still not the node that was left
        service.renewConnection();
        expect(latest().endpoints).toEqual(['wss://two.example', 'wss://three.example', 'wss://one.example']);
        latest().comeOnline();
        await healthyFor(latest(), 300);
        service.renewConnection();
        expect(latest().endpoints).toEqual(['wss://one.example', 'wss://two.example', 'wss://three.example']);
    });
});

describe('a node that is far behind', () => {
    it('says so itself at the connect: it is left at once, without the wait', async () => {
        FakeNode.validatedAge['wss://one.example'] = 3600;
        start(threeNodes);
        latest().comeOnline();
        await wait(0.1);
        expect(nodes()).toHaveLength(2);
        expect(latest().endpoints[0]).toBe('wss://two.example');
        expect(service.isLedgerFresh()).toBe(false);
        latest().comeOnline();
        await wait(0.1);
        expect(service.getConnectionStatus()).toBe(NetworkStateStatus.Connected);
    });

    it('new ledgers that closed minutes ago (the node catches up) do not count as fresh', async () => {
        start(threeNodes);
        const first = latest();
        first.comeOnline();
        await healthyFor(first, 20);
        // from here every ledger it sends is 10 minutes old
        for (let i = 0; i < 12; i += 1) {
            await wait(4);
            first.closeLedger(600);
        }
        expect(nodes()).toHaveLength(2);
    });
});

describe('every node of the network has old ledger data', () => {
    it('all are tried at once, then with a pause that doubles; the app says "Disconnected"', async () => {
        FakeNode.validatedAge = { 'wss://one.example': 900, 'wss://two.example': 900, 'wss://three.example': 900 };
        start(threeNodes);
        latest().comeOnline();
        await wait(0.1);
        latest().comeOnline();
        await wait(0.1);
        // the third node: every node was tried
        expect(nodes()).toHaveLength(3);
        latest().comeOnline();
        await wait(0.1);
        expect(nodes()).toHaveLength(3);
        expect(service.getConnectionStatus()).toBe(NetworkStateStatus.Disconnected);

        // 2 seconds, then 4, then 8
        const tries = [];
        for (const pause of [2, 4, 8]) {
            await wait(pause + 0.1);
            tries.push(nodes().length);
            latest().comeOnline();
            await wait(0.1);
        }
        expect(tries).toEqual([4, 5, 6]);
        expect(service.isLedgerFresh()).toBe(false);

        // one node is healthy again: connected
        FakeNode.validatedAge = { 'wss://one.example': 900, 'wss://two.example': 900 };
        for (let i = 0; i < 6 && !service.isLedgerFresh(); i += 1) {
            await wait(31);
            latest().comeOnline();
            await wait(0.1);
        }
        expect(service.isLedgerFresh()).toBe(true);
        expect(service.getConnectionStatus()).toBe(NetworkStateStatus.Connected);
    });
});

describe('a network with one node', () => {
    it('the app connects to it again, with a pause, and says "Disconnected" in that time', async () => {
        start(oneNode);
        const first = latest();
        first.comeOnline();
        await healthyFor(first, 40);
        FakeNode.validatedAge['wss://only.example'] = 999;
        await wait(41);
        expect(service.getConnectionStatus()).toBe(NetworkStateStatus.Disconnected);
        expect(nodes()).toHaveLength(1);
        await wait(2.1);
        expect(nodes()).toHaveLength(2);
        expect(first.destroy).toHaveBeenCalledTimes(1);
        expect(latest().endpoints).toEqual(['wss://only.example']);

        // healthy again
        delete FakeNode.validatedAge['wss://only.example'];
        latest().comeOnline();
        await wait(0.1);
        expect(service.getConnectionStatus()).toBe(NetworkStateStatus.Connected);
    });
});

describe('margins: no judgement while a connection finds its feet', () => {
    it('the first 25 seconds after a connect: a node without a ledger yet is not left', async () => {
        start(threeNodes);
        latest().online = true;
        // online, and no answer to the question about its ledger yet
        latest().send.mockImplementation(
            () =>
                new Promise(() => {
                    // never answers
                }),
        );
        latest().emit('online');
        await wait(24);
        expect(nodes()).toHaveLength(1);
        await wait(20);
        expect(nodes()).toHaveLength(2);
    });

    it('back in the app after a long time: the old data is not held against the node', async () => {
        start(threeNodes);
        latest().comeOnline();
        await healthyFor(latest(), 20);

        // 10 minutes in the background: nothing is judged there (the app is not in use)
        AppService.currentAppState = AppStateStatus.Inactive;
        latest().online = false;
        await wait(600);
        expect(nodes()).toHaveLength(1);

        AppService.currentAppState = AppStateStatus.Active;
        service.onAppStateChange(AppStateStatus.Active, AppStateStatus.Inactive);
        expect(service.isLedgerFresh()).toBe(false);
        const client = latest();
        client.comeOnline();
        await wait(0.1);
        expect(service.isLedgerFresh()).toBe(true);
        expect(nodes().length).toBeLessThanOrEqual(2);
    });

    it('Wi-Fi to cellular: the node gets 25 seconds again', async () => {
        start(threeNodes);
        latest().comeOnline();
        await healthyFor(latest(), 20);
        await wait(28);
        service.onNetStateChange(NetStateStatus.Connected);
        const count = nodes().length;
        await wait(20);
        expect(nodes()).toHaveLength(count);
        latest().closeLedger();
        await wait(15);
        expect(nodes()).toHaveLength(count);
    });

    it('nothing is done while the app is not in use or the phone has no network', async () => {
        start(threeNodes);
        latest().comeOnline();
        await healthyFor(latest(), 20);
        AppService.netStatus = NetStateStatus.Disconnected;
        await wait(300);
        expect(nodes()).toHaveLength(1);
    });
});

describe('a signature waits for fresh ledger data', () => {
    it('no wait at all on a healthy node', async () => {
        start(threeNodes);
        latest().comeOnline();
        await healthyFor(latest(), 20);
        let done = false;
        service.whenLedgerFresh().then(() => {
            done = true;
        });
        await wait(0);
        expect(done).toBe(true);
    });

    it('on a stale node it does not wait for the watch: the node is left at once, then it goes on', async () => {
        start(threeNodes);
        latest().comeOnline();
        await healthyFor(latest(), 40);
        FakeNode.validatedAge['wss://one.example'] = 999;
        await wait(31);
        expect(nodes()).toHaveLength(1);

        let result = 'waiting';
        service.whenLedgerFresh().then(
            () => {
                result = 'fresh';
            },
            () => {
                result = 'refused';
            },
        );
        expect(nodes()).toHaveLength(2);
        await wait(3);
        expect(result).toBe('waiting');
        latest().comeOnline();
        await wait(0.1);
        expect(result).toBe('fresh');
    });

    it('with no fresh data in 25 seconds nothing is signed: the wait ends with a message', async () => {
        FakeNode.validatedAge = { 'wss://only.example': 900 };
        start(oneNode);
        latest().comeOnline();
        await wait(0.1);

        let message = '';
        service.whenLedgerFresh().catch((error: Error) => {
            message = error.message;
        });
        await wait(24);
        expect(message).toBe('');
        await wait(2);
        expect(message).not.toBe('');
    });

    it('just back in the app: it waits for the answer of the node, not for a ledger', async () => {
        start(threeNodes);
        let done = false;
        service.whenLedgerFresh().then(() => {
            done = true;
        });
        await wait(1);
        expect(done).toBe(false);
        latest().comeOnline();
        await wait(0.1);
        expect(done).toBe(true);
    });
});

describe('a submit that waits for its answer keeps its connection', () => {
    it('the node is left after the answer, not in the middle', async () => {
        start(threeNodes);
        latest().comeOnline();
        await healthyFor(latest(), 40);
        FakeNode.validatedAge['wss://one.example'] = 999;

        let answer: (value: unknown) => void = () => undefined;
        const submit = service.keepConnectionFor(
            new Promise((resolve) => {
                answer = resolve;
            }),
        );
        await wait(60);
        expect(nodes()).toHaveLength(1);
        answer({ engine_result: 'tesSUCCESS' });
        await submit;
        await wait(2);
        expect(nodes()).toHaveLength(2);
    });
});

describe('what the app listens to on the client goes on with the next client', () => {
    it('a ledger listener (a verification that waits) hears the ledgers of the node the app went to', async () => {
        start(threeNodes);
        latest().comeOnline();
        await healthyFor(latest(), 40);

        const heard: number[] = [];
        const listener = (message: any) => heard.push(message.ledger_index);
        service.onEvent('ledger', listener);
        latest().closeLedger();
        expect(heard).toHaveLength(1);

        await wait(41);
        expect(nodes()).toHaveLength(2);
        latest().comeOnline();
        latest().closeLedger();
        expect(heard).toHaveLength(2);

        // and not any more after it is removed, also on a later client
        service.offEvent('ledger', listener);
        latest().closeLedger();
        service.renewConnection();
        latest().comeOnline();
        latest().closeLedger();
        expect(heard).toHaveLength(2);
    });

    it('the same listener twice is one listener', () => {
        start(threeNodes);
        const listener = jest.fn();
        service.onEvent('transaction', listener);
        service.onEvent('transaction', listener);
        latest().emit('transaction', {});
        expect(listener).toHaveBeenCalledTimes(1);
    });
});

describe('another network', () => {
    it('starts clean: no node of the old network is held against the new one', async () => {
        start(threeNodes);
        latest().comeOnline();
        await healthyFor(latest(), 40);
        await wait(41);
        expect(service.avoidedNodes.size).toBe(1);

        service.resetLedgerFreshness();
        start(oneNode);
        expect(service.avoidedNodes.size).toBe(0);
        expect(service.isLedgerFresh()).toBe(false);
        latest().comeOnline();
        await wait(0.1);
        expect(service.getConnectionStatus()).toBe(NetworkStateStatus.Connected);
    });
});

describe('the time of a node', () => {
    it('is read from a server_info answer', () => {
        expect(parseNodeTime('2026-Nov-30 10:12:33.123456 UTC')).toBe(Date.UTC(2026, 10, 30, 10, 12, 33, 123));
        expect(parseNodeTime('2026-Jan-01 00:00:00 UTC')).toBe(Date.UTC(2026, 0, 1));
    });

    it.each([undefined, '', '2026-13-01 00:00:00 UTC', '2026-Foo-01 00:00:00.000000 UTC', 'soon'])(
        'is undefined for %p',
        (value) => {
            expect(parseNodeTime(value)).toBeUndefined();
        },
    );
});
