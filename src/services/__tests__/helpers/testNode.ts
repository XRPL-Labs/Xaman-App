/**
 * A node for tests: a websocket server on this machine that talks like a ledger node as far as the client
 * (xrpl-client) and the app need it. It closes a validated ledger every `ledgerMs`, and it can go
 *   stale   it keeps answering, its validated ledger does not move any more (issue 571);
 *   silent  the socket stays open, it says nothing.
 * Nothing in here is used by the app.
 */
import http from 'http';
import { AddressInfo } from 'net';

// the websocket package the client itself uses
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { server: WebSocketServer } = require('websocket');

const RIPPLE_EPOCH = 946684800;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export type TestNodeMode = 'live' | 'stale' | 'silent';

export type TestNode = {
    url: string;
    name: string;
    setMode: (mode: TestNodeMode) => void;
    // what the node answers to a `tx` request (default: not found)
    setTransaction: (answer: Record<string, unknown> | undefined) => void;
    ledger: () => number;
    connections: () => number;
    requests: () => string[];
    stop: () => Promise<void>;
};

const nodeTime = (ms: number) => {
    const d = new Date(ms);
    const two = (n: number) => String(n).padStart(2, '0');
    return `${d.getUTCFullYear()}-${MONTHS[d.getUTCMonth()]}-${two(d.getUTCDate())} ${two(d.getUTCHours())}:${two(
        d.getUTCMinutes(),
    )}:${two(d.getUTCSeconds())}.000000 UTC`;
};

export const startTestNode = async (name: string, ledgerMs = 400): Promise<TestNode> => {
    let mode: TestNodeMode = 'live';
    let ledger = 5000;
    let closedAt = Date.now();
    let transaction: Record<string, unknown> | undefined;
    let made = 0;
    const seen: string[] = [];
    const open = new Set<any>();

    const httpServer = http.createServer();
    await new Promise<void>((resolve) => {
        httpServer.listen(0, '127.0.0.1', resolve);
    });
    const { port } = httpServer.address() as AddressInfo;
    const sockets = new WebSocketServer({ httpServer, autoAcceptConnections: true });

    const serverInfo = () => ({
        info: {
            build_version: '2.0.0-test',
            complete_ledgers: `1-${ledger}`,
            pubkey_node: `n9Test${name}`,
            server_state: 'full',
            network_id: 0,
            uptime: 1000,
            time: nodeTime(Date.now()),
            load_factor: 1,
            validated_ledger: {
                age: Math.round((Date.now() - closedAt) / 1000),
                seq: ledger,
                base_fee_xrp: 0.00001,
                reserve_base_xrp: 1,
                reserve_inc_xrp: 0.2,
                hash: 'A'.repeat(64),
            },
        },
    });

    const closed = () => ({
        type: 'ledgerClosed',
        fee_base: 10,
        ledger_hash: 'B'.repeat(64),
        ledger_index: ledger,
        ledger_time: Math.floor(closedAt / 1000) - RIPPLE_EPOCH,
        reserve_base: 1000000,
        reserve_inc: 200000,
        txn_count: 0,
        validated_ledgers: `1-${ledger}`,
    });

    const answer = (request: any): Record<string, unknown> => {
        switch (request.command) {
            case 'server_info':
                return serverInfo();
            case 'subscribe':
                return { ledger_index: ledger, validated_ledgers: `1-${ledger}`, ledger_time: closed().ledger_time };
            case 'tx':
                return transaction ?? { error: 'txnNotFound' };
            case 'fee':
                return { drops: { base_fee: '10', median_fee: '5000', minimum_fee: '10', open_ledger_fee: '10' } };
            default:
                return {};
        }
    };

    sockets.on('connect', (connection: any) => {
        made += 1;
        open.add(connection);
        connection.on('close', () => open.delete(connection));
        connection.on('message', (message: any) => {
            if (mode === 'silent' || message.type !== 'utf8') {
                return;
            }
            const request = JSON.parse(message.utf8Data);
            seen.push(request.command);
            const result = answer(request);
            const failed = typeof result.error === 'string';
            connection.sendUTF(
                JSON.stringify(
                    failed
                        ? { id: request.id, status: 'error', type: 'response', ...result, request }
                        : { id: request.id, status: 'success', type: 'response', result },
                ),
            );
        });
    });

    const timer = setInterval(() => {
        if (mode !== 'live') {
            return;
        }
        ledger += 1;
        closedAt = Date.now();
        const text = JSON.stringify(closed());
        open.forEach((connection) => connection.sendUTF(text));
    }, ledgerMs);

    return {
        url: `ws://127.0.0.1:${port}`,
        name,
        setMode: (next) => {
            mode = next;
        },
        setTransaction: (next) => {
            transaction = next;
        },
        ledger: () => ledger,
        connections: () => made,
        requests: () => seen,
        stop: () =>
            new Promise<void>((resolve) => {
                clearInterval(timer);
                open.forEach((connection) => connection.drop());
                sockets.shutDown();
                httpServer.close(() => resolve());
            }),
    };
};
