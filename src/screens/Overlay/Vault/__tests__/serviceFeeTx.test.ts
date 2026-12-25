import { binary, derive, sign } from 'xrpl-accountlib';

import { createNetworkDefinitions, normalizeDefinitions } from '@common/libs/ledger/utils/normalizeDefinitions';
import realXrpl from '@common/libs/ledger/utils/__tests__/fixtures/definitions/real-2026-12-04/xrpl-mainnet-2.json';

import { buildServiceFeePayment, getServiceFeeTx } from '../ServiceFee';
import { AuthMethods } from '../types';

describe('service fee signing', () => {
    const account = 'rfajymHqQd4K23NHG3AeEQaqUj5ZqscvWo';

    const batch = {
        ServiceFee: 8,
        NetworkID: 0,
        assertOtherNodeDetailsConfirmed: jest.fn(),
        JsonForSigning: {
            TransactionType: 'Batch',
            Account: account,
            Sequence: 76396596,
            Fee: '48',
            Flags: 65536,
            LastLedgerSequence: 107859757,
            RawTransactions: [
                {
                    RawTransaction: {
                        Account: account,
                        TransactionType: 'Payment',
                        Sequence: 76396597,
                        Fee: '0',
                    },
                },
                {
                    RawTransaction: {
                        Account: account,
                        TransactionType: 'Payment',
                        Sequence: 76396598,
                        Fee: '0',
                    },
                },
            ],
        },
    };

    it('signs the fee one sequence past the inner transactions, with a short last ledger', () => {
        const { feeTrx } = buildServiceFeePayment(batch as any, { id: 'AB'.repeat(32) });
        expect(feeTrx.Sequence).toBe(76396599);
        expect(feeTrx.LastLedgerSequence).toBe(107859777);
        expect(feeTrx.Amount).toBe('8');
        expect(feeTrx.Account).toBe(account);

        const signer = derive.passphrase('masterpassphrase');
        const signed = sign(
            {
                ...feeTrx,
                Account: signer.address,
            },
            signer,
        );

        expect(signed.txJson.Sequence).toBe(76396599);
        expect(signed.txJson.LastLedgerSequence).toBe(107859777);
        expect(signed.signedTransaction).toEqual(expect.any(String));
    });

    it('signs the fee transaction as it is made, and refuses when the bytes would lose a part of it', async () => {
        const signer = derive.passphrase('masterpassphrase');
        const transaction = { ...batch, JsonForSigning: { ...batch.JsonForSigning, Account: signer.address } };
        const definitions = createNetworkDefinitions(realXrpl);
        const signed = await getServiceFeeTx(
            transaction as any, { id: 'AB'.repeat(32) } as any, signer, definitions, AuthMethods.PASSCODE,
        );
        expect(binary.decode(signed!.signedTransaction, definitions)).toMatchObject({
            TransactionType: 'Payment', Amount: '8', InvoiceID: 'AB'.repeat(32), Account: signer.address,
        });
        // definitions without a field of the fee transaction: no signature, for a key and for a card
        const data = normalizeDefinitions(realXrpl);
        data.FIELDS = data.FIELDS.filter(([name]) => name !== 'InvoiceID');
        const lossy = createNetworkDefinitions(data);
        const signedMain = { id: 'AB'.repeat(32) } as any;
        await expect(getServiceFeeTx(transaction as any, signedMain, signer, lossy, AuthMethods.PASSCODE))
            .rejects.toThrow(': InvoiceID');
        await expect(getServiceFeeTx(transaction as any, signedMain, undefined, lossy, AuthMethods.TANGEM))
            .rejects.toThrow(': InvoiceID');
    });

    it('asks the transaction whether the user confirmed the names of the fee payment', async () => {
        const signer = derive.passphrase('masterpassphrase');
        const confirmed = jest.fn();
        const transaction = { ...batch, assertOtherNodeDetailsConfirmed: confirmed,
            JsonForSigning: { ...batch.JsonForSigning, Account: signer.address } };
        const definitions = createNetworkDefinitions(realXrpl);
        const signedMain = { id: 'AB'.repeat(32) } as any;
        await getServiceFeeTx(transaction as any, signedMain, signer, definitions, AuthMethods.PASSCODE);
        // with the payment itself
        expect(confirmed).toHaveBeenCalledTimes(1);
        expect(confirmed.mock.calls[0][0])
            .toMatchObject({ TransactionType: 'Payment', Amount: '8', InvoiceID: 'AB'.repeat(32) });
        confirmed.mockImplementation(() => { throw new Error('not confirmed'); });
        await expect(getServiceFeeTx(transaction as any, signedMain, signer, definitions, AuthMethods.PASSCODE))
            .rejects.toThrow('not confirmed');
        await expect(getServiceFeeTx(transaction as any, signedMain, undefined, definitions, AuthMethods.TANGEM))
            .rejects.toThrow('not confirmed');
    });
});
