/**
 * A signature is made with fresh ledger data only (issue 571).
 *
 * Sequence and LastLedgerSequence come from the node. With a node whose validated ledger was old, the app
 * signed a transaction that could not succeed (tefPAST_SEQ, tefMAX_LEDGER). Now the transaction waits for
 * fresh ledger data before it asks for its Sequence, and it is not prepared without it.
 */
import LedgerService from '@services/LedgerService';
import NetworkService from '@services/NetworkService';

import { Payment } from '@common/libs/ledger/transactions/genuine/Payment';
import { SignMixin } from '../Sign.mixin';

jest.mock('@services/NetworkService');
jest.mock('@services/LedgerService');

const MixedPayment = SignMixin(Payment);
const ACCOUNT = 'rrrrrrrrrrrrrrrrrrrrrhoLvTp';
const payment = () =>
    new MixedPayment({
        TransactionType: 'Payment',
        Account: ACCOUNT,
        Destination: 'rrrrrrrrrrrrrrrrrrrrBZbvji',
        Amount: '1',
        Fee: '12',
    } as any);

beforeEach(() => {
    jest.restoreAllMocks();
    jest.clearAllMocks();
});

describe('prepare (the Sequence of the transaction)', () => {
    it('waits for fresh ledger data, and asks for the Sequence after it', async () => {
        const order: string[] = [];
        let fresh: () => void = () => undefined;
        jest.spyOn(NetworkService, 'whenLedgerFresh').mockImplementation(
            () =>
                new Promise<void>((resolve) => {
                    order.push('wait for fresh ledger data');
                    fresh = () => {
                        order.push('fresh');
                        resolve();
                    };
                }),
        );
        jest.spyOn(LedgerService, 'getAccountSequence').mockImplementation(async () => {
            order.push('account sequence');
            return 77;
        });

        const transaction = payment();
        const prepared = transaction.prepare({ address: ACCOUNT } as any);
        await Promise.resolve();
        await Promise.resolve();
        expect(order).toEqual(['wait for fresh ledger data']);
        expect(transaction.Sequence).toBeUndefined();

        fresh();
        await prepared;
        expect(order).toEqual(['wait for fresh ledger data', 'fresh', 'account sequence']);
        expect(transaction.Sequence).toBe(77);
    });

    it('with no fresh ledger data the transaction is not prepared, and the node is not asked for a Sequence', async () => {
        jest.spyOn(NetworkService, 'whenLedgerFresh').mockRejectedValue(new Error('no fresh ledger data'));
        const sequence = jest.spyOn(LedgerService, 'getAccountSequence');

        const transaction = payment();
        await expect(transaction.prepare({ address: ACCOUNT } as any)).rejects.toThrow('no fresh ledger data');
        expect(sequence).not.toHaveBeenCalled();
        expect(transaction.Sequence).toBeUndefined();
    });

    it('a transaction that has its Sequence already still waits: its LastLedgerSequence comes from the node too', async () => {
        const wait = jest.spyOn(NetworkService, 'whenLedgerFresh').mockResolvedValue(undefined);
        const sequence = jest.spyOn(LedgerService, 'getAccountSequence');
        const transaction = payment();
        transaction.Sequence = 5;
        await transaction.prepare({ address: ACCOUNT } as any);
        expect(wait).toHaveBeenCalledTimes(1);
        expect(sequence).not.toHaveBeenCalled();
        expect(transaction.Sequence).toBe(5);
    });
});
