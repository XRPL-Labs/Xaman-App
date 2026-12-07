/**
 * Multi sign: the signed bytes of a valid request stay the same (issue 733).
 *
 * `fixtures/multiSignSameBytes.json` has the result of each request of this file as the code gave it before the
 * changes of issue 733 (release/5.5.0 at f9998648d): the signed transaction, its id, the type and the signers,
 * for a key in the app and for a card. The keys are fixed test keys and the signatures of both curves are
 * deterministic, so the same request gives the same bytes on every run.
 *
 * This test signs the same requests with the code as it is now and compares every value. A change in this
 * file's results is a change in what a signer gives out: never update the fixture to make the test pass.
 */
import * as AccountLib from 'xrpl-accountlib';

import mockTangemCard from '@common/utils/__tests__/helpers/mockTangemCard';

import { completeRawMultiSign, prepareRawMultiSign, signMultiWithKey } from '../rawMultiSign';

// eslint-disable-next-line @typescript-eslint/no-var-requires
const before: Record<string, any> = require('./fixtures/multiSignSameBytes.json');

const { classicAddressToXAddress } = AccountLib.libraries.rippleAddressCodec;

type Card = ReturnType<typeof mockTangemCard>;

const A = String(AccountLib.derive.passphrase('xaman-test-same-bytes-A').address); // transaction Account
const S = String(AccountLib.derive.passphrase('xaman-test-same-bytes-S').address); // signer with a regular key
const others = ['one', 'two', 'three', 'four', 'five', 'six'].map((name) =>
    AccountLib.derive.passphrase(`xaman-test-same-bytes-signer-${name}`),
);

const signerOf = (key: any, signAs = String(key.address)) =>
    AccountLib.derive.privatekey(String(key.keypair.privateKey)).signAs(signAs);

// a key in the app
const withKey = (json: Record<string, any>, key: any, signAs: string, definitions?: any) =>
    signMultiWithKey(json, signerOf(key, signAs), signAs, definitions);

// a card
const withCard = async (json: Record<string, any>, card: Card, signAs: string, definitions?: any) => {
    const prepared = prepareRawMultiSign(json, card.cardPublicKey, signAs, definitions);
    const { signatures } = await card.sign({
        cardId: card.cardId, walletPublicKey: card.card.wallets[0].publicKey, hashes: [prepared.hashToSign],
    });
    return completeRawMultiSign(prepared, signatures[0], definitions);
};

const xahau = () => {
    // eslint-disable-next-line @typescript-eslint/no-var-requires, global-require
    const { createNetworkDefinitions } = require('../normalizeDefinitions');
    // eslint-disable-next-line @typescript-eslint/no-var-requires, global-require
    return createNetworkDefinitions(require('../definitions/xahau.json'), 'XAH');
};

const accountSet = { TransactionType: 'AccountSet', Account: A, Sequence: 7, Fee: '200', SigningPubKey: '' };
const payment = {
    TransactionType: 'Payment', Account: A, Destination: S, Sequence: 12, Fee: '4000', Amount: '1500000',
    SendMax: { currency: 'USD', issuer: A, value: '2.5' }, SourceTag: 77, DestinationTag: 0, Flags: 2147483648,
    Memos: [{ Memo: { MemoData: 'ABCD', MemoType: '74657374' } }], SigningPubKey: '',
};
const ticket = {
    TransactionType: 'TrustSet', Account: A, Sequence: 0, TicketSequence: 41, Fee: '12',
    LimitAmount: { currency: 'EUR', issuer: S, value: '1000' }, SigningPubKey: '',
};
const xahauPayment = {
    TransactionType: 'Payment', Account: A, Destination: S, NetworkID: 21338, Sequence: 12, Fee: '4000',
    Amount: '1500000', SigningPubKey: '', HookParameters: [
        { HookParameter: { HookParameterName: 'AA', HookParameterValue: 'BB' } },
    ],
};

// the entry of another signer for a transaction: made by the signing library alone (not by the code under test)
const entryOf = (transaction: Record<string, any>, key: any, definitions?: any) => (AccountLib.binary.decode(
    AccountLib.sign(transaction, signerOf(key), definitions).signedTransaction, definitions,
) as any).Signers[0];

type Request = { name: string; json: () => Record<string, any>; signAs?: string; definitions?: () => any };

// every request is one that the app signs, and that it signed before
const requests = (card: Card): Request[] => {
    const entries = (transaction: Record<string, any>, picked: number[], definitions?: any) =>
        picked.map((index) => entryOf(transaction, others[index], definitions));
    const asX = (entry: any) => ({
        Signer: { ...entry.Signer, Account: classicAddressToXAddress(entry.Signer.Account, false, false) },
    });
    return [
        {
            name: 'no signers in the request',
            json: () => ({ TransactionType: 'AccountSet', Account: A, Sequence: 7, Fee: '200' }),
        },
        { name: 'an empty list of signers', json: () => ({ ...accountSet, Signers: [] }) },
        { name: 'one other signer', json: () => ({ ...accountSet, Signers: entries(accountSet, [0]) }) },
        { name: 'two other signers', json: () => ({ ...accountSet, Signers: entries(accountSet, [1, 2]) }) },
        {
            name: 'two other signers, the other way',
            json: () => ({ ...accountSet, Signers: entries(accountSet, [2, 1]) }),
        },
        {
            name: 'six other signers',
            json: () => ({ ...accountSet, Signers: entries(accountSet, [5, 3, 0, 4, 1, 2]) }),
        },
        {
            name: 'an entry of this signer in the request already',
            json: () => ({
                ...accountSet,
                Signers: [
                    ...entries(accountSet, [3]),
                    { Signer: { Account: card.address, SigningPubKey: card.publicKey, TxnSignature: 'ABCD' } },
                    ...entries(accountSet, [4]),
                ],
            }),
        },
        {
            name: 'another signer as an X-address without a tag',
            json: () => ({
                ...accountSet, Signers: [asX(entryOf(accountSet, others[0])), ...entries(accountSet, [5])],
            }),
        },
        {
            name: 'entries without a valid account next to a signer',
            json: () => ({
                ...accountSet,
                Signers: [
                    { Signer: { Account: '', SigningPubKey: 'AB', TxnSignature: 'CD' } },
                    ...entries(accountSet, [2]),
                    { Signer: { Account: classicAddressToXAddress(String(others[3].address), 5, false) } },
                ],
            }),
        },
        { name: 'the key is the regular key of the signer', signAs: S, json: () => ({ ...accountSet }) },
        {
            name: 'the key is the regular key of the signer, with other signers',
            signAs: S,
            json: () => ({ ...accountSet, Signers: entries(accountSet, [4, 0, 2]) }),
        },
        {
            name: 'a payment with tags, flags, a memo and amounts',
            json: () => ({ ...payment, Signers: entries(payment, [1, 5]) }),
        },
        { name: 'a transaction with a ticket', json: () => ({ ...ticket, Signers: entries(ticket, [0, 3]) }) },
        {
            name: 'Xahau, the definitions of the network',
            definitions: xahau,
            json: () => ({ ...xahauPayment, Signers: entries(xahauPayment, [2, 4], xahau()) }),
        },
    ];
};

const resultOf = (signed: any) => ({
    type: signed.type, id: signed.id, signedTransaction: signed.signedTransaction, signers: signed.signers,
});

describe.each(['secp256k1', 'ed25519'] as const)('multi sign, %s: the signed bytes of before', (curve) => {
    const card = mockTangemCard(`same-bytes-${curve}`, { curve });
    const all = requests(card);

    afterEach(() => AccountLib.nativeAsset.set('XRP'));

    it('the fixture has every request of this file, and no other', () => {
        const names = all.flatMap(({ name }) => [`${curve} / key / ${name}`, `${curve} / card / ${name}`]);
        expect(Object.keys(before).filter((name) => name.startsWith(`${curve} /`)).sort()).toStrictEqual(names.sort());
    });

    it.each(all.map((item) => [item.name, item] as const))('a key in the app: %s', (name, item) => {
        const definitions = item.definitions?.();
        const signed = withKey(item.json(), card.keyAccount, item.signAs ?? card.address, definitions);
        expect(resultOf(signed)).toStrictEqual(before[`${curve} / key / ${name}`]);
    });

    it.each(all.map((item) => [item.name, item] as const))('a card: %s', async (name, item) => {
        const definitions = item.definitions?.();
        const signed = await withCard(item.json(), card, item.signAs ?? card.address, definitions);
        expect(resultOf(signed)).toStrictEqual(before[`${curve} / card / ${name}`]);
        // a card and a key give the same transaction
        expect(signed.signedTransaction).toBe(before[`${curve} / key / ${name}`].signedTransaction);
    });
});
