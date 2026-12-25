/**
 * LedgerService.getFilteredAccountLineState: the line of an account to a peer, or why there is none.
 *
 * "Unfreeze" in the token sheet (issue 746) must tell two things apart: the ledger has no line of the account
 * (nothing is frozen: no button), and the node gave no answer (nothing is known: an error, the button stays).
 * The entries are those of a test network (fixtures/unfreezeCases.json, labels in place of addresses).
 */
import unfreezeCases from '@common/utils/__tests__/fixtures/unfreezeCases.json';

import LedgerService from '../LedgerService';
import NetworkService from '../NetworkService';

const snapshot = (label: string) => (unfreezeCases.networks.xahau.snapshots as any)[label];
const PEER = (who: string) => ({ issuer: who, currency: 'UNF' });

describe('LedgerService.getFilteredAccountLineState', () => {
    let send: jest.SpyInstance;

    beforeEach(() => {
        send = jest.spyOn(NetworkService, 'send');
    });
    afterEach(() => jest.restoreAllMocks());

    it('asks the validated ledger for the entry of the two accounts and the currency', async () => {
        send.mockResolvedValue({ node: snapshot('A1-frozen').node });

        await LedgerService.getFilteredAccountLineState('ISS', PEER('H1'));

        expect(send).toHaveBeenCalledWith({
            command: 'ledger_entry',
            ledger_index: 'validated',
            ripple_state: { accounts: ['ISS', 'H1'], currency: 'UNF' },
        });
    });

    it('a line of the account: the line as the account sees it', async () => {
        send.mockResolvedValue({ node: snapshot('A1-frozen').node });

        const result = await LedgerService.getFilteredAccountLineState('ISS', PEER('H1'));

        expect(result).toMatchObject({
            state: 'line',
            line: { account: 'H1', balance: '-10', limit: '0', limit_peer: '1234567.891', freeze: true },
        });
        // the other account of the same entry has its own line, with the freeze of its peer
        expect(await LedgerService.getFilteredAccountLineState('H1', PEER('ISS'))).toMatchObject({
            state: 'line',
            line: { account: 'ISS', balance: '10', limit: '1234567.891', freeze: false, freeze_peer: true },
        });
    });

    it('the side of the account is in the default state: no line of the account ("none"), not an error', async () => {
        // the issuer lifted its freeze and has no other setting on the line; the holder still has its line
        send.mockResolvedValue({ node: snapshot('C2-unfrozen').node });

        expect(await LedgerService.getFilteredAccountLineState('ISS', PEER('H2'))).toEqual({ state: 'none' });
        expect(await LedgerService.getFilteredAccountLineState('H2', PEER('ISS'))).toMatchObject({ state: 'line' });
    });

    it('issue 725: with requireOwnReserve false, also the line whose own side is in the default state', async () => {
        // an issuer without DefaultRipple has No Ripple on its side of each line as the default state: the Fix of
        // the issuer must read that line too
        send.mockResolvedValue({ node: snapshot('C2-unfrozen').node });

        expect(await LedgerService.getFilteredAccountLineState('ISS', PEER('H2'), false)).toMatchObject({
            state: 'line',
            line: { account: 'H2' },
        });
        // without the argument: as before
        expect(await LedgerService.getFilteredAccountLineState('ISS', PEER('H2'))).toEqual({ state: 'none' });
    });

    it('the node found no such entry: "none"', async () => {
        // the answer of the two test networks for two accounts without a line
        send.mockResolvedValue({ error: 'entryNotFound', status: 'error' });

        expect(await LedgerService.getFilteredAccountLineState('ISS', PEER('H1'))).toEqual({ state: 'none' });
    });

    it.each([
        ['another error of the node', () => Promise.resolve({ error: 'noNetwork', status: 'error' })],
        ['a malformed request', () => Promise.resolve({ error: 'malformedAddress', status: 'error' })],
        ['an answer without the entry', () => Promise.resolve({})],
        ['no answer', () => Promise.reject(new Error('no connection'))],
    ])('%s: "unknown" (nothing is known about the line)', async (_, answer) => {
        send.mockImplementation(answer);

        expect(await LedgerService.getFilteredAccountLineState('ISS', PEER('H1'))).toEqual({ state: 'unknown' });
    });

    it('an MPT is not a trust line: "none", and the node is not asked', async () => {
        const mpt = { issuer: 'H1', currency: 'A'.repeat(48) };
        const result = await LedgerService.getFilteredAccountLineState('ISS', mpt);

        expect(result).toEqual({ state: 'none' });
        expect(send).not.toHaveBeenCalled();
    });
});

describe('LedgerService.getFilteredAccountLine: as before, the line or undefined', () => {
    let send: jest.SpyInstance;

    beforeEach(() => {
        send = jest.spyOn(NetworkService, 'send');
    });
    afterEach(() => jest.restoreAllMocks());

    it('the line of the account', async () => {
        send.mockResolvedValue({ node: snapshot('A1-frozen').node });
        expect(await LedgerService.getFilteredAccountLine('ISS', PEER('H1'))).toMatchObject({
            account: 'H1',
            freeze: true,
        });
    });

    it.each([
        ['the side of the account is in the default state', () => Promise.resolve(snapshot('C2-unfrozen'))],
        ['no such entry', () => Promise.resolve({ error: 'entryNotFound' })],
        ['another error', () => Promise.resolve({ error: 'noNetwork' })],
        ['no answer', () => Promise.reject(new Error('no connection'))],
    ])('undefined when %s', async (_, answer) => {
        send.mockImplementation(answer);
        expect(await LedgerService.getFilteredAccountLine('ISS', PEER('H2'))).toBeUndefined();
    });
});

describe('the Home holder index and the stored trust lines', () => {
    afterEach(() => jest.restoreAllMocks());

    it('visits peer-owned lines without storing them, with the same page requests as before', async () => {
        const rpc = jest.spyOn(NetworkService, 'send');
        rpc.mockResolvedValueOnce({ account_objects: [snapshot('C2-unfrozen').node], marker: 'next', ledger_index: 42 })
            .mockResolvedValueOnce({ account_objects: [snapshot('A1-frozen').node], ledger_index: 43 });
        const visit = jest.fn();
        const done = jest.fn();
        const stored = await LedgerService.getFilteredAccountLines('ISS', visit, done);
        expect(visit.mock.calls.map(([line]) => line.account)).toEqual(['H2', 'H1']);
        expect(stored.map(line => line.account)).toEqual(['H1']);
        // each page asks the last validated ledger, as the release does (no ledger pinned to the first page)
        expect(rpc.mock.calls.map(([request]) => request)).toEqual([
            { command: 'account_objects', account: 'ISS', ledger_index: 'validated', limit: 200, type: 'state' },
            {
                command: 'account_objects', account: 'ISS', ledger_index: 'validated', limit: 200, type: 'state',
                marker: 'next',
            },
        ]);
        expect(done).toHaveBeenCalledTimes(1);
    });

    it('without a visitor: only the lines with the own reserve, last page first, as before', async () => {
        const rpc = jest.spyOn(NetworkService, 'send');
        rpc.mockResolvedValueOnce({ account_objects: [snapshot('A1-frozen').node], marker: 'next' })
            .mockResolvedValueOnce({ account_objects: [snapshot('C2-unfrozen').node, snapshot('A1-frozen').node] });
        const stored = await LedgerService.getFilteredAccountLines('ISS');
        // page 2 (H1) then page 1 (H1); the line to H2 has no reserve of the account
        expect(stored.map(line => line.account)).toEqual(['H1', 'H1']);
        expect(rpc).toHaveBeenCalledTimes(2);
    });

    it('does not publish a partial holder count after a failed page', async () => {
        const rpc = jest.spyOn(NetworkService, 'send');
        rpc.mockResolvedValueOnce({ account_objects: [snapshot('A1-frozen').node], marker: 'next' })
            .mockResolvedValueOnce({ error: 'lgrNotFound' });
        const done = jest.fn();
        const stored = await LedgerService.getFilteredAccountLines('ISS', jest.fn(), done);
        expect(stored.map(line => line.account)).toEqual(['H1']);
        expect(done).not.toHaveBeenCalled();
    });
});
