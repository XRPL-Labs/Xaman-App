/**
 * The e2e step "the ledger should refuse the same payment" (issue 718) passes only on a VALIDATED tec result.
 *
 * The app refused a payment; the step proves that the ledger refuses it too. A ter, tef or tem answer of the node,
 * a tec answer that never gets in a validated ledger, and a fault of the script are no proof of that: the step
 * must fail on them, with a text that says which.
 */
jest.mock('../../../e2e/helpers/signRequests', () => ({
    ...jest.requireActual('../../../e2e/helpers/signRequests'),
    submitAndWait: jest.fn(),
    accountSequence: jest.fn(),
}));

const signRequests = require('../../../e2e/helpers/signRequests');
const { ledgerRefusalFault, ledgerRefusalOfTransfer } = require('../../../e2e/helpers/frozenLineLedger');

describe('ledgerRefusalFault', () => {
    it('takes a tec result in a validated ledger', () => {
        expect(ledgerRefusalFault({ preliminary: 'tecPATH_DRY', validated: 'tecPATH_DRY' })).toBeUndefined();
        expect(ledgerRefusalFault({ preliminary: 'terNO_LINE', validated: 'tecPATH_DRY' })).toBeUndefined();
    });

    it('fails when the ledger took the payment', () => {
        expect(ledgerRefusalFault({ preliminary: 'tesSUCCESS', validated: 'tesSUCCESS' })).toMatch(
            /the ledger took the payment/,
        );
    });

    it.each(['terQUEUED', 'terNO_LINE', 'tefPAST_SEQ', 'temBAD_AMOUNT', 'tecPATH_DRY'])(
        'fails on a first answer %s without a validated result, and names that answer',
        (preliminary) => {
            const fault = ledgerRefusalFault({ preliminary, validated: undefined });
            expect(fault).toMatch(/no validated result of the ledger/);
            expect(fault).toContain(preliminary);
        },
    );

    it('fails when there is no answer at all', () => {
        expect(ledgerRefusalFault()).toMatch(/no validated result of the ledger .*none/);
        expect(ledgerRefusalFault({})).toMatch(/no validated result of the ledger/);
    });

    it('fails on a validated result that is not tec', () => {
        expect(ledgerRefusalFault({ validated: 'tefPAST_SEQ' })).toMatch(/not a refusal of the ledger: tefPAST_SEQ/);
    });
});

describe('ledgerRefusalOfTransfer', () => {
    const issuer = signRequests.newAccount();
    const holder = signRequests.newAccount();
    const other = signRequests.newAccount();

    beforeEach(() => {
        signRequests.accountSequence.mockReset().mockResolvedValue(7);
        signRequests.submitAndWait.mockReset();
    });

    it('gives the validated tec result of the payment that this script signed', async () => {
        signRequests.submitAndWait.mockResolvedValue({ preliminary: 'tecPATH_DRY', validated: 'tecPATH_DRY' });
        await expect(ledgerRefusalOfTransfer(holder, issuer, other, '1')).resolves.toBe('tecPATH_DRY');
        expect(signRequests.accountSequence).toHaveBeenCalledWith(holder.address);
        expect(signRequests.submitAndWait).toHaveBeenCalledTimes(1);
        expect(typeof signRequests.submitAndWait.mock.calls[0][0]).toBe('string');
    });

    it.each([
        ['tesSUCCESS', { preliminary: 'tesSUCCESS', validated: 'tesSUCCESS' }, /the ledger took the payment/],
        ['terQUEUED only', { preliminary: 'terQUEUED', validated: undefined }, /no validated result.*terQUEUED/],
        ['tefPAST_SEQ only', { preliminary: 'tefPAST_SEQ', validated: undefined }, /no validated result.*tefPAST_SEQ/],
        ['temBAD_AMOUNT only', { preliminary: 'temBAD_AMOUNT' }, /no validated result.*temBAD_AMOUNT/],
        ['a preliminary tec only', { preliminary: 'tecPATH_DRY' }, /no validated result.*tecPATH_DRY/],
    ])('fails on %s', async (_name, answer, text) => {
        signRequests.submitAndWait.mockResolvedValue(answer);
        await expect(ledgerRefusalOfTransfer(holder, issuer, other, '1')).rejects.toThrow(text);
    });

    it('fails with a clear text on a fault of the script: no connection', async () => {
        signRequests.submitAndWait.mockRejectedValue(new Error('the Xahau Testnet node gave no answer'));
        await expect(ledgerRefusalOfTransfer(holder, issuer, other, '1')).rejects.toThrow(
            /the script could not get the answer of the ledger .*: the Xahau Testnet node gave no answer/,
        );
    });

    it('fails with a clear text on a fault of the script: no sequence of the account', async () => {
        signRequests.accountSequence.mockRejectedValue(new Error('actNotFound'));
        await expect(ledgerRefusalOfTransfer(holder, issuer, other, '1')).rejects.toThrow(
            /the script could not get the answer of the ledger .*: actNotFound/,
        );
        expect(signRequests.submitAndWait).not.toHaveBeenCalled();
    });
});
