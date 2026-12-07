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
