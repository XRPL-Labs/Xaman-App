/**
 * Multi sign, the hardening points of issue 733:
 * - the account to sign as comes from the caller, not from a value inside the signer instance;
 * - the bytes of the given transaction are made before the call of the signing library;
 * - the forms of an address (classic, X-address) of the account to sign as and of the transaction account;
 * - the order of the signers against a list that is written by hand.
 */
import * as AccountLib from 'xrpl-accountlib';
import { verify } from 'ripple-keypairs';

import mockTangemCard from '@common/utils/__tests__/helpers/mockTangemCard';

import {
    accountOfTransaction, completeRawMultiSign, prepareRawMultiSign, signerAccountError, signMultiWithKey,
} from '../rawMultiSign';

const { classicAddressToXAddress, decodeAccountID } = AccountLib.libraries.rippleAddressCodec;

const A = String(AccountLib.derive.passphrase('xaman-test-raw-multisign-A').address); // transaction Account
const S = String(AccountLib.derive.passphrase('xaman-test-raw-multisign-S').address); // signer list member
const OTHER = String(AccountLib.derive.passphrase('xaman-test-raw-multisign-733-other').address);

type Card = ReturnType<typeof mockTangemCard>;

const tx = () => ({ TransactionType: 'AccountSet', Account: A, Sequence: 7, Fee: '200' });
const request = (Signers?: unknown) =>
    ({ ...tx(), SigningPubKey: '', ...(Signers === undefined ? {} : { Signers }) });
const entry = (Account: string) => ({ Signer: { Account, SigningPubKey: 'AB', TxnSignature: 'CD' } });
const signersOf = (blob: string): any[] =>
    ((AccountLib.binary.decode(blob) as any).Signers ?? []).map((item: any) => item.Signer);

const signOnCard = async (card: Card, hash: string) => {
    const { signatures } = await card.sign({
        cardId: card.cardId, walletPublicKey: card.card.wallets[0].publicKey, hashes: [hash],
    });
    return signatures[0];
};
const withCard = async (card: Card, json: Record<string, any>, signAs: string) => {
    const prepared = prepareRawMultiSign(json, card.cardPublicKey, signAs);
    return completeRawMultiSign(prepared, await signOnCard(card, prepared.hashToSign));
};
// a signer instance of the key of a card account, without an account to sign as
const plainSigner = (card: Card) => AccountLib.derive.privatekey(String(card.keyAccount.keypair.privateKey));

describe('multi sign with a key: the account to sign as and the bytes before the call', () => {
    const card = mockTangemCard('issue-733-key');
    // the result for the classic address of S, with a signer instance that names S (the call of before)
    const asS = () => signMultiWithKey(request(), plainSigner(card).signAs(S), S);

    it('the account to sign as is the one that the caller gives, not a value of the signer instance', () => {
        // an instance that names no account, and an instance that names another account
        for (const signer of [plainSigner(card), plainSigner(card).signAs(OTHER)]) {
            const signed = signMultiWithKey(request(), signer, S);
            const signers = signersOf(signed.signedTransaction);

            expect(signers).toHaveLength(1);
            expect(signers[0].Account).toBe(S);
            expect(verify(
                AccountLib.binary.encodeForMultisigning(request(), S), signers[0].TxnSignature,
                signers[0].SigningPubKey,
            )).toBe(true);
            expect(signed.signedTransaction).toBe(asS().signedTransaction);
            expect(signed.signers).toStrictEqual([S]);
        }
    });

    it('no account to sign as from the caller: nothing comes out, also when the instance names one', () => {
        const sign = jest.spyOn(AccountLib, 'sign');
        try {
            for (const signAs of ['', undefined, null, 5]) {
                expect(() => signMultiWithKey(request(), plainSigner(card).signAs(S), signAs as any))
                    .toThrow('no account to sign as');
            }
            expect(sign).not.toHaveBeenCalled();
        } finally {
            sign.mockRestore();
        }
    });

    it('a result that the library made as another account does not come out', () => {
        const real = AccountLib.sign;
        // a library that signs as an account of its own choice
        const sign = jest.spyOn(AccountLib, 'sign').mockImplementation(((json: any, _signer: any, ...rest: any[]) =>
            (real as any)(json, plainSigner(card).signAs(OTHER), ...rest)) as any);
        try {
            expect(() => signMultiWithKey(request(), plainSigner(card), S)).toThrow(`is not made as ${S}`);
            expect(() => signMultiWithKey(request([entry(OTHER)]), plainSigner(card), S))
                .toThrow(`is not made as ${S}`);
            expect(sign).toHaveBeenCalledTimes(2);
        } finally {
            sign.mockRestore();
        }
    });

    it('the bytes of the given transaction are made before the call of the library', () => {
        const real = AccountLib.sign;
        // a library that changes the transaction that it got, and signs that
        const changing = (change: Record<string, any>) => jest.spyOn(AccountLib, 'sign').mockImplementation(((
            json: any, ...rest: any[]
        ) => {
            Object.assign(json, change);
            return (real as any)(json, ...rest);
        }) as any);

        for (const Signers of [undefined, [entry(OTHER)]]) {
            for (const change of [{ Fee: '999' }, { Sequence: 8 }, { Account: OTHER }, { SetFlag: 4 }]) {
                const sign = changing(change);
                try {
                    expect(() => signMultiWithKey(request(Signers), plainSigner(card), S))
                        .toThrow('is not the transaction that');
                    expect(sign).toHaveBeenCalledTimes(1);
                } finally {
                    sign.mockRestore();
                }
            }
            // the same request with the library as it is: signed
            expect(signersOf(signMultiWithKey(request(Signers), plainSigner(card), S).signedTransaction))
                .toHaveLength((Signers?.length ?? 0) + 1);
        }
    });
});

describe('multi sign: the forms of an address', () => {
    const card = mockTangemCard('issue-733-forms');

    it('the account to sign as, as an X-address without a tag: the result of its classic address', async () => {
        const classicKey = signMultiWithKey(request(), plainSigner(card), S);
        const classicCard = await withCard(card, request(), S);
        for (const test of [false, true]) {
            const xAddress = classicAddressToXAddress(S, false, test);
            expect(signMultiWithKey(request(), plainSigner(card), xAddress)).toStrictEqual(classicKey);
            expect(await withCard(card, request(), xAddress)).toStrictEqual(classicCard);
            expect(prepareRawMultiSign(request(), card.cardPublicKey, xAddress).signAs).toBe(S);
        }
        expect(signersOf(classicKey.signedTransaction).map((signer) => signer.Account)).toStrictEqual([S]);
    });

    it('the account to sign as with a tag, or not an address: a refusal that says so, and no signature', () => {
        const sign = jest.spyOn(AccountLib, 'sign');
        try {
            const refused = [classicAddressToXAddress(S, 0, false), classicAddressToXAddress(S, 7, false), 'rNo'];
            for (const signAs of refused) {
                expect(() => signMultiWithKey(request(), plainSigner(card), signAs))
                    .toThrow('the account to sign as is not a valid address');
                expect(() => prepareRawMultiSign(request(), card.cardPublicKey, signAs))
                    .toThrow('the account to sign as is not a valid address');
            }
            expect(sign).not.toHaveBeenCalled();
        } finally {
            sign.mockRestore();
        }
    });

    it('the account of the transaction in each form of its address is the same account', () => {
        const forms = [
            A, classicAddressToXAddress(A, false, false), classicAddressToXAddress(A, false, true),
            classicAddressToXAddress(A, 0, false), classicAddressToXAddress(A, 99, false),
        ];
        for (const Account of forms) {
            expect(accountOfTransaction({ Account })).toBe(A);
            // that account can not be a signer of its own transaction: in the request, or as this signer
            expect(signerAccountError({ ...request([entry(A)]), Account }, S)).toBe('signerIsOwner');
            expect(signerAccountError({ ...request(), Account }, A)).toBe('signerIsOwner');
            // and a request with other signers only has no refusal
            expect(signerAccountError({ ...request([entry(OTHER)]), Account }, S)).toBeUndefined();
        }
        for (const Account of [undefined, null, '', 'rNotAnAccount', 5, {}]) {
            expect(accountOfTransaction({ Account })).toBeUndefined();
        }
        expect(accountOfTransaction(undefined)).toBeUndefined();
    });
});

// The order that the ledger needs, as fixed values. The account id of each address (20 bytes as hex) is written
// here by hand, and each list is written low to high. The test does not sort: it compares the signers of the
// signed transaction with the list as it is written. The check of the list itself uses the number of each id
// (BigInt), not the compare of text that the code uses.
describe.each([
    ['secp256k1', 'r4Eq3LJjHYFBykH7tXWmDP7fksPvoPzBmN', 'E928A38B445DEA1F042A3B3AF5670DB1A8891EA5'],
    ['ed25519', 'rNgdtvULdULZW8FtAkr3FbpxQvRfEuthGQ', '9618A7FC86BB536750821B9B18CADF3952022A9C'],
] as const)('multi sign, a fixed order of signers, %s: this signer and six others', (curve, ownAddress, ownId) => {
    const own = mockTangemCard(`order-vector-${curve}`, { curve });
    const fixed: string[][] = [
        ['277FC06CAE0CD32AA9BA1D4A6312BC7DE1F54029', 'rhbiPFgA14kgchs9rH4LmJk5aA2JyyYJnq'],
        ['4B0D682A1850E50171D3B44D5A4CB87F219C1B8F', 'rfqqjvsMnR5Wj9hsRzf3HGfSfK5c6EXBYY'],
        ['68ED007C9359FF1330B0634946800BDBBB6FBA74', 'rwZoU3cf3TzxoWsdWkMTCrKg1FjzPyMQtw'],
        // the ed25519 signer of this test is between the others
        ...(curve === 'ed25519' ? [[ownId, ownAddress]] : []),
        ['A4C11F9E793D2BD36CF58913EFDA5F6D4B011B01', 'rGp9wvBuStYXMzBnC4Dd7F1RTTrVcta5Fa'],
        ['BC65EEB1C704AC2237BDA9316755CA18764CA531', 'rJBw9TBC4LzSBiXp1XPJbRm14gsiNAo1qE'],
        ['C4B3D128B2FE64CC65C7B0AF27BC490180BE52BA', 'rJAhiWHKG6SwRVjD2iygKiGJgvbebvkuY3'],
        // the secp256k1 signer of this test is after all the others
        ...(curve === 'secp256k1' ? [[ownId, ownAddress]] : []),
    ];
    const expected = fixed.map(([, address]) => address);
    const others = expected.filter((address) => address !== ownAddress);
    // the others in orders that are not the order of the ledger
    const orders = [
        [...others].reverse(),
        [...others].sort(),
        [others[3], others[0], others[5], others[1], others[4], others[2]],
    ];

    it('the list is what it says: these ids, low to high by their number, with this signer in it', () => {
        expect(own.address).toBe(ownAddress);
        expect(fixed).toHaveLength(7);
        fixed.forEach(([id, address], index) => {
            expect(Buffer.from(decodeAccountID(address)).toString('hex').toUpperCase()).toBe(id);
            expect(index === 0 || BigInt(`0x${fixed[index - 1][0]}`) < BigInt(`0x${id}`)).toBe(true);
        });
        // the order of the text of the addresses is another order
        expect([...expected].sort()).not.toStrictEqual(expected);
        orders.forEach((order) => expect(order).not.toStrictEqual(others));
    });

    it('a key and a card: the signed transaction has the signers in that order', async () => {
        for (const order of orders) {
            const json = request(order.map(entry));
            const key = signMultiWithKey(json, plainSigner(own), ownAddress);
            const signed = await withCard(own, json, ownAddress);

            expect(signersOf(key.signedTransaction).map((signer) => signer.Account)).toStrictEqual(expected);
            expect(signersOf(signed.signedTransaction).map((signer) => signer.Account)).toStrictEqual(expected);
            expect(signed.signedTransaction).toBe(key.signedTransaction);
        }
    });
});
