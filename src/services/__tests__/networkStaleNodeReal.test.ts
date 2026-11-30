/**
 * Old ledger data, with the real client (xrpl-client) and nodes on this machine (issue 571). No mock of the
 * client: this is the proof that the app, as it is wired, leaves a node whose validated ledger does not move.
 *
 * The times of the app are made short for the test (a ledger every 0.4 s in place of 4 s; stale after 3 s in
 * place of 30 s; 2 s without a judgement in place of 25 s; the watch every second in place of every 10).
 */
import { XrplClient } from 'xrpl-client';

import { Navigator } from '@common/helpers/navigator';
import AppService, { AppStateStatus, NetStateStatus } from '@services/AppService';

import NetworkService, { NetworkStateStatus } from '../NetworkService';
import LedgerService from '../LedgerService';
import { startTestNode, TestNode } from './helpers/testNode';

const service = NetworkService as any;
const Service = (NetworkService as any).constructor;
const OPTIONS = { maxConnectionAttempts: 3, assumeOfflineAfterSeconds: 10, connectAttemptTimeoutSeconds: 4 };

const sleep = (ms: number) =>
    new Promise((resolve) => {
        setTimeout(resolve, ms);
    });
const until = async (what: () => boolean, seconds: number) => {
    const end = Date.now() + seconds * 1000;
    while (Date.now() < end) {
        if (what()) return true;
        await sleep(100);
    }
    return what();
};
const quiet = (client: XrplClient) => {
    client.destroy();
    client.removeAllListeners();
    client.on('error', () => undefined);
};

jest.setTimeout(90000);

describe('what the app relies on in the real client, on a node with a validated ledger that does not move', () => {
    let node: TestNode;
    let client: XrplClient;
    const ledgers: any[] = [];
    const events: string[] = [];

    beforeAll(async () => {
        node = await startTestNode('facts');
        client = new XrplClient([node.url], OPTIONS);
        client.on('error', () => undefined);
        client.on('ledger', (message: any) => ledgers.push(message));
        ['online', 'offline'].forEach((name) => client.on(name as any, () => events.push(name)));
        await until(() => ledgers.length >= 2, 10);
    });

    afterAll(async () => {
        quiet(client);
        await node.stop();
    });

    it('a ledger event has the index and the close time of the ledger', () => {
        expect(ledgers.length).toBeGreaterThanOrEqual(2);
        expect(typeof ledgers[0].ledger_index).toBe('number');
        expect(typeof ledgers[0].ledger_time).toBe('number');
        expect(ledgers[1].ledger_index).toBeGreaterThan(ledgers[0].ledger_index);
    });

    it('server_info gives the age of the validated ledger and the time of the node', async () => {
        const response: any = await client.send({ command: 'server_info' }, { timeoutSeconds: 5 });
        expect(typeof response.info.validated_ledger.age).toBe('number');
        expect(response.info.time).toMatch(/^\d{4}-[A-Z][a-z]{2}-\d{2} \d{2}:\d{2}:\d{2}/);
    });

    it('the client does not notice the stale node: it closes once, connects to it again and says "online"', async () => {
        node.setMode('stale');
        const frozen = node.ledger();
        events.length = 0;
        // the client closes a connection without a ledger after 10 seconds, and connects again
        expect(await until(() => events.includes('offline') && events[events.length - 1] === 'online', 25)).toBe(true);
        await sleep(12000);
        // and then it stays: online, with the old ledger
        expect(events[events.length - 1]).toBe('online');
        expect(client.getState().online).toBe(true);
        expect(client.getState().ledger.last).toBe(frozen);
        const response: any = await client.send({ command: 'server_info' }, { timeoutSeconds: 5 });
        expect(response.info.validated_ledger.age).toBeGreaterThan(15);
    });
});

describe('the app with the real client: two nodes, the first one goes stale', () => {
    let first: TestNode;
    let second: TestNode;
    const saved: Record<string, number> = {};
    const statuses: string[] = [];
    const onState = (status: string) => statuses.push(status);

    beforeAll(async () => {
        first = await startTestNode('first');
        second = await startTestNode('second');
        ['_STALE_LEDGER_SECONDS', '_LEDGER_GRACE_SECONDS', '_WATCH_SECONDS', '_AVOID_NODE_SECONDS'].forEach((key) => {
            saved[key] = Service[key];
        });
        Service._STALE_LEDGER_SECONDS = 3;
        Service._LEDGER_GRACE_SECONDS = 2;
        Service._WATCH_SECONDS = 1;

        AppService.currentAppState = AppStateStatus.Active;
        AppService.netStatus = NetStateStatus.Connected;
        jest.spyOn(Navigator, 'showOverlay').mockImplementation(jest.fn() as any);
        jest.spyOn(service, 'normalizeEndpoint').mockImplementation(((endpoint: string) => endpoint) as any);
        ['updateNetworkReserve', 'updateNetworkDefinitions', 'updateNetworkFeatures'].forEach((name) =>
            jest.spyOn(service, name).mockImplementation(jest.fn()),
        );
        service.stopWatch();
        service.resetLedgerFreshness();
        service.ledgerGraceFrom = 0;
        service.clientListeners = [];
        service.network = {
            id: { equals: () => true, toHexString: () => 'network', toString: () => 'network' },
            key: 'TEST',
            networkId: 0,
            type: 'Test',
            defaultNode: { endpoint: first.url },
            nodes: [{ endpoint: first.url }, { endpoint: second.url }],
        };
        NetworkService.on('stateChange', onState as any);
        service.connect();
    });

    afterAll(async () => {
        NetworkService.removeListener('stateChange', onState as any);
        service.stopWatch();
        service.clearRetry();
        service.destroyConnection();
        Object.keys(saved).forEach((key) => {
            Service[key] = saved[key];
        });
        jest.restoreAllMocks();
        await first.stop();
        await second.stop();
    });

    it('connects to the first node, and its ledger data is fresh', async () => {
        expect(await until(() => NetworkService.isConnected() && NetworkService.isLedgerFresh(), 10)).toBe(true);
        expect(service.connection.getState().server.uri).toBe(first.url);
        expect(first.requests()).toContain('server_info');
        await expect(NetworkService.whenLedgerFresh(1)).resolves.toBeUndefined();
    });

    it('a verification that started on the first node ends on the second one', async () => {
        const verification = LedgerService.verifyTransaction('C'.repeat(64));
        await sleep(1200);

        // the first node stops; the transaction is validated, and only the second node knows
        statuses.length = 0;
        first.setMode('stale');
        second.setTransaction({ validated: true, hash: 'C'.repeat(64), meta: { TransactionResult: 'tesSUCCESS' } });

        const result = await verification;
        expect(result.success).toBe(true);
        expect(service.connection.getState().server.uri).toBe(second.url);
    });

    it('the app left the stale node by itself, said "Connecting" in between, and is "Connected" with fresh data', async () => {
        expect(await until(() => NetworkService.isConnected() && NetworkService.isLedgerFresh(), 10)).toBe(true);
        expect(statuses).toContain(NetworkStateStatus.Connecting);
        expect(statuses[statuses.length - 1]).toBe(NetworkStateStatus.Connected);
        expect(service.avoidedNodes.has(first.url)).toBe(true);
        // the last ledger the app signs with is the one of the healthy node
        expect(LedgerService.getLedgerStatus().LastLedger).toBeGreaterThanOrEqual(second.ledger() - 2);
    });

    it('both nodes stale: a signature waits and is refused, with the message of the app', async () => {
        second.setMode('stale');
        await sleep(3500);
        expect(NetworkService.isLedgerFresh()).toBe(false);
        await expect(NetworkService.whenLedgerFresh(3)).rejects.toThrow();
        expect(NetworkService.isConnected()).toBe(false);
    });

    it('a node is healthy again: the app finds it, and a signature goes on', async () => {
        const waiting = NetworkService.whenLedgerFresh(30);
        first.setMode('live');
        second.setMode('live');
        await expect(waiting).resolves.toBeUndefined();
        expect(await until(() => NetworkService.isConnected(), 10)).toBe(true);
    });
});
