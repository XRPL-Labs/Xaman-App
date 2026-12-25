/**
 * The network calls of the e2e ledger helpers have a time limit (issue 655).
 *
 * On 2026-12-04 the faucet of XRPL Testnet gave no answer to half of its requests. The request of `fund()` had
 * no time limit, so one lost request used the whole time of the step (8 to 10 min), and the step failed with
 * "function timed out": that reads as a fault of the app.
 *
 * Here a local server takes each connection and never answers. The helpers must fail in seconds, with a text
 * that names the service.
 */
const http = require('node:http');
const net = require('node:net');
const WebSocket = require('ws');

// Each request of the helpers goes to the local servers, whatever its address. A node keeps its protocol
// (`ws:` or `wss:`), because the helper makes the agent of the connection for it.
const mockTarget = { http: '', node: '' };
jest.mock('node-fetch', () => {
    const real = jest.requireActual('node-fetch');
    return (url, init) => real(mockTarget.http, init);
});
jest.mock('xrpl-client', () => {
    const real = jest.requireActual('xrpl-client');
    return {
        XrplClient: class extends real.XrplClient {
            constructor(node, options) {
                super(mockTarget.node.replace(/^ws:/, node.startsWith('wss:') ? 'wss:' : 'ws:'), options);
            }
        },
    };
});

const { fund, accountSequence } = require('../../../e2e/helpers/batchLedger');
const {
    LIMITS,
    TestNetworkError,
    askUntilDone,
    httpRequest,
    seconds,
    socketsOf,
    withLedger,
    within,
} = require('../../../e2e/helpers/testNetwork');

const ADDRESS = 'rrrrrrrrrrrrrrrrrrrrrhoLvTp';
const FAUCET = 'https://faucet.altnet.rippletest.net/accounts';
const NODE = 'wss://s.altnet.rippletest.net:51233';
// short times for a test; the order of the steps is that of a real run
const SHORT = { attempts: 3, pauseMs: () => 40, validatedLimitMs: 300, lookEveryMs: 50 };
const REAL_LIMITS = { ...LIMITS };

/* The local servers ==================================================================== */
const sockets = new Set();
const keep = (server) =>
    server.on('connection', (socket) => {
        sockets.add(socket);
        socket.on('error', () => {});
        socket.on('close', () => sockets.delete(socket));
    });
const openSockets = (server) =>
    new Promise((resolve) => {
        server.getConnections((error, count) => resolve(count));
    });
const sleep = (ms) =>
    new Promise((resolve) => {
        setTimeout(resolve, ms);
    });
const listen = (server) =>
    new Promise((resolve) => {
        server.listen(0, '127.0.0.1', () => resolve(server.address().port));
    });

// what the faucet does with a request: 'silent' (takes it, never answers), or an HTTP status
let faucetAnswer = 'silent';
let faucetRequests = 0;
const faucet = keep(
    http.createServer((request, response) => {
        faucetRequests += 1;
        request.resume();
        if (faucetAnswer !== 'silent') {
            response.writeHead(faucetAnswer, { 'Content-Type': 'application/json' });
            response.end('{}');
        }
    }),
);

// a node that takes the connection and never speaks (not even the WebSocket handshake). It reads, so it
// sees when the other side ends the connection; it never ends one itself
const deadNode = keep(net.createServer((socket) => socket.resume()));

// a node that gives a ledger, answers what the client asks at the start, and is silent on each other command
const silentNode = new WebSocket.Server({ noServer: true });
const silentNodeHttp = keep(http.createServer());
silentNodeHttp.on('upgrade', (request, socket, head) => {
    silentNode.handleUpgrade(request, socket, head, (client) => {
        client.on('message', (data) => {
            const message = JSON.parse(String(data));
            if (message.command === 'subscribe') {
                client.send(JSON.stringify({ id: message.id, status: 'success', type: 'response', result: {} }));
            }
            if (message.command === 'server_info') {
                const info = { complete_ledgers: '1-2', validated_ledger: { seq: 2 }, build_version: 'test' };
                client.send(JSON.stringify({ id: message.id, status: 'success', type: 'response', result: { info } }));
                client.send(JSON.stringify({ type: 'ledgerClosed', ledger_index: 2, validated_ledgers: '1-2' }));
            }
        });
    });
});

const ports = {};
beforeAll(async () => {
    ports.faucet = await listen(faucet);
    ports.deadNode = await listen(deadNode);
    ports.silentNode = await listen(silentNodeHttp);
    mockTarget.http = `http://127.0.0.1:${ports.faucet}/accounts`;
});

beforeEach(() => {
    Object.assign(LIMITS, { requestMs: 300, connectMs: 400, callMs: 300, closeMs: 100 });
    faucetAnswer = 'silent';
    faucetRequests = 0;
    mockTarget.node = `ws://127.0.0.1:${ports.deadNode}`;
});

afterAll(async () => {
    Object.assign(LIMITS, REAL_LIMITS);
    // the client library keeps one timer of each connection for 2 s after the close: jest must not see it
    await new Promise((resolve) => {
        setTimeout(resolve, 2100);
    });
    sockets.forEach((socket) => socket.destroy());
    await Promise.all(
        [faucet, deadNode, silentNodeHttp].map(
            (server) =>
                new Promise((resolve) => {
                    server.close(resolve);
                }),
        ),
    );
});

const failureOf = async (work) => {
    const started = Date.now();
    try {
        await work();
    } catch (error) {
        return { message: String(error.message), ms: Date.now() - started };
    }
    throw new Error(`no failure after ${Date.now() - started} ms`);
};

/* The faucet ==================================================================== */
describe('fund(): the faucet of XRPL Testnet', () => {
    it('a faucet that never answers: fails in seconds, and the text names the faucet', async () => {
        const failure = await failureOf(() => fund(ADDRESS, SHORT));

        // 3 attempts of 0.3 s + 2 pauses: not the time of the step
        expect(failure.ms).toBeLessThan(5000);
        expect(faucetRequests).toBe(3);
        expect(failure.message).toMatch(
            new RegExp(
                `^TEST NETWORK, not the app: the XRPL Testnet faucet \\(${FAUCET}\\) did not fund ${ADDRESS} ` +
                    'in 3 attempts \\(\\d+(\\.\\d)? s\\)\\. ',
            ),
        );
        const silent = `the faucet (${FAUCET}) gave no answer in 0.3 s`;
        expect(failure.message.endsWith(`attempt 1: ${silent}; attempt 2: ${silent}; attempt 3: ${silent}`)).toBe(true);
    }, 10000);

    it('a faucet that refuses: each attempt is in the text with its HTTP status', async () => {
        faucetAnswer = 503;

        const failure = await failureOf(() => fund(ADDRESS, SHORT));

        expect(faucetRequests).toBe(3);
        expect(failure.message).toContain('did not fund');
        expect(failure.message.endsWith('attempt 1: HTTP 503; attempt 2: HTTP 503; attempt 3: HTTP 503')).toBe(true);
    }, 10000);

    it('a faucet that says yes, and a node that never speaks: the text names the node', async () => {
        faucetAnswer = 200;

        const failure = await failureOf(() => fund(ADDRESS, { ...SHORT, attempts: 1 }));

        expect(failure.ms).toBeLessThan(5000);
        expect(failure.message).toContain('did not fund');
        expect(failure.message).toContain(`attempt 1: the XRPL Testnet node (${NODE}) gave no ledger in 0.4 s`);
    }, 10000);
});

/* The node ==================================================================== */
describe('the node of a test network', () => {
    it('the helper names the address it was given, not the address behind this test', async () => {
        const failure = await failureOf(() => accountSequence(ADDRESS));

        expect(failure.message).toBe(
            `TEST NETWORK, not the app: the XRPL Testnet node (${NODE}) gave no ledger in 0.4 s ` +
                'after the start of the connection',
        );
    }, 10000);

    it('a node that never speaks: the connection has a time limit', async () => {
        let worked = false;

        const failure = await failureOf(() =>
            withLedger('the test node', 'ws://node.test', () => {
                worked = true;
            }),
        );

        expect(worked).toBe(false);
        expect(failure.ms).toBeLessThan(3000);
        expect(failure.message).toBe(
            'TEST NETWORK, not the app: the test node (ws://node.test) gave no ledger in 0.4 s ' +
                'after the start of the connection',
        );
    });

    it('a node that is silent on a command: the command has a time limit', async () => {
        mockTarget.node = `ws://127.0.0.1:${ports.silentNode}`;
        LIMITS.connectMs = 5000;

        const failure = await failureOf(() =>
            withLedger('the test node', 'ws://node.test', (send) =>
                send({ command: 'account_info', account: ADDRESS }),
            ),
        );

        expect(failure.ms).toBeLessThan(6000);
        expect(failure.message).toBe(
            'TEST NETWORK, not the app: the test node (ws://node.test) gave no answer to "account_info" in 0.3 s',
        );
    });

    it('an answer in time comes back as it is', async () => {
        mockTarget.node = `ws://127.0.0.1:${ports.silentNode}`;
        LIMITS.connectMs = 5000;
        LIMITS.callMs = 5000;

        // `server_info` is the one command this node answers
        const answer = await withLedger('the test node', 'ws://node.test', (send) => send({ command: 'server_info' }));

        expect(answer.info.complete_ledgers).toBe('1-2');
    });
});

/* The end of a connection ==================================================================== */
// The client only half-closes a connection that it gave up or closed. A node that does not end the connection
// then keeps the socket open, and the process of an e2e run can not end after its last scenario.
describe('the sockets of a connection', () => {
    it('a connection that never came up: its socket is ended after the work', async () => {
        await failureOf(() => withLedger('the test node', 'ws://node.test', () => {}));

        // the node of this test never ends a connection: only the helper can
        expect(await openSockets(deadNode)).toBeGreaterThan(0);
        await sleep(LIMITS.closeMs + 300);
        expect(await openSockets(deadNode)).toBe(0);
    });

    it('a connection that worked: its socket is ended after the work', async () => {
        mockTarget.node = `ws://127.0.0.1:${ports.silentNode}`;
        LIMITS.connectMs = 5000;
        LIMITS.callMs = 5000;

        await withLedger('the test node', 'ws://node.test', (send) => send({ command: 'server_info' }));

        await sleep(LIMITS.closeMs + 300);
        expect(await openSockets(silentNodeHttp)).toBe(0);
    });

    it('a socket that starts after the end is ended at once', async () => {
        const { agent, end, open } = socketsOf(`ws://127.0.0.1:${ports.deadNode}`);
        const first = agent.createConnection({ host: '127.0.0.1', port: ports.deadNode });
        await new Promise((resolve) => {
            first.once('connect', resolve);
        });
        expect(open()).toBe(1);

        end();
        const late = agent.createConnection({ host: '127.0.0.1', port: ports.deadNode });

        expect(late.destroyed).toBe(true);
        await sleep(LIMITS.closeMs + 300);
        expect(first.destroyed).toBe(true);
        expect(open()).toBe(0);
        expect(await openSockets(deadNode)).toBe(0);
    });
});

/* The parts ==================================================================== */
describe('the parts', () => {
    it('seconds() gives a short text', () => {
        expect(seconds(20000)).toBe('20 s');
        expect(seconds(300)).toBe('0.3 s');
        expect(seconds(112340)).toBe('112.3 s');
    });

    it('within() gives the value in time, and the failure of the work as it is', async () => {
        await expect(within(Promise.resolve(7), 200, 'too late')).resolves.toBe(7);
        await expect(within(Promise.reject(new Error('own failure')), 200, 'too late')).rejects.toThrow('own failure');
        await expect(within(new Promise(() => {}), 100, 'too late')).rejects.toThrow(
            'TEST NETWORK, not the app: too late',
        );
    });

    it('httpRequest() gives status and text of an answer', async () => {
        faucetAnswer = 429;

        await expect(httpRequest('the faucet', FAUCET, { method: 'POST' }, 2000)).resolves.toEqual({
            ok: false,
            status: 429,
            text: '{}',
        });
    });

    it('httpRequest() to a closed port: the failure names the service', async () => {
        const before = mockTarget.http;
        const closed = net.createServer();
        const port = await listen(closed);
        await new Promise((resolve) => {
            closed.close(resolve);
        });
        mockTarget.http = `http://127.0.0.1:${port}/`;
        try {
            const failure = await failureOf(() => httpRequest('the faucet', FAUCET, { method: 'POST' }, 2000));

            expect(failure.message).toMatch(/^TEST NETWORK, not the app: the faucet \(https:[^)]+\) gave no answer: /);
            expect(failure.message).toContain('ECONNREFUSED');
        } finally {
            mockTarget.http = before;
        }
    });

    it('askUntilDone() stops at the first attempt that is done', async () => {
        const asked = [];

        const value = await askUntilDone({
            service: 'the faucet',
            what: 'fund',
            attempts: 5,
            pauseMs: () => 1,
            ask: async (attempt) => {
                asked.push(attempt);
                if (attempt === 1) {
                    throw new TestNetworkError('the faucet (url) gave no answer in 20 s');
                }
                return attempt === 2 ? { done: false, last: 'HTTP 502' } : { done: true, value: 'funded' };
            },
        });

        expect(value).toBe('funded');
        expect(asked).toEqual([1, 2, 3]);
    });

    it('askUntilDone() says which service, how many attempts, how long, and what each attempt gave', async () => {
        const pauses = [];

        const failure = await failureOf(() =>
            askUntilDone({
                service: 'the faucet',
                what: 'fund rAccount',
                attempts: 3,
                pauseMs: (attempt) => {
                    pauses.push(attempt);
                    return 1;
                },
                ask: async (attempt) => {
                    if (attempt === 2) {
                        throw new Error('socket hang up');
                    }
                    return { done: false, last: `HTTP 50${attempt}` };
                },
            }),
        );

        // no pause after the last attempt
        expect(pauses).toEqual([1, 2]);
        expect(failure.message).toMatch(
            /^TEST NETWORK, not the app: the faucet did not fund rAccount in 3 attempts \(\d+(\.\d)? s\)\. /,
        );
        expect(failure.message.endsWith('attempt 1: HTTP 501; attempt 2: socket hang up; attempt 3: HTTP 503')).toBe(
            true,
        );
    });
});
