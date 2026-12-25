import * as AccountLib from 'xrpl-accountlib';
import { verify } from 'ripple-keypairs';

import mockTangemCard from '@common/utils/__tests__/helpers/mockTangemCard';

import {
    accountOfSigner, completeRawMultiSign, mergeSigners, prepareRawMultiSign, signerAccountError, signMultiWithKey,
} from '../rawMultiSign';

const A = String(AccountLib.derive.passphrase('xaman-test-raw-multisign-A').address); // transaction Account
const S = String(AccountLib.derive.passphrase('xaman-test-raw-multisign-S').address); // signer list member

const tx = () => ({ TransactionType: 'AccountSet', Account: A, Sequence: 7, Fee: '200' });

const signOnCard = async (card: ReturnType<typeof mockTangemCard>, hash: string) => {
    const { signatures } = await card.sign({
        cardId: card.cardId, walletPublicKey: card.card.wallets[0].publicKey, hashes: [hash],
    });
    return signatures[0];
};

describe('raw multi sign (a key that only signs a hash)', () => {
    describe.each(['secp256k1', 'ed25519'] as const)('%s card', (curve) => {
        const card = mockTangemCard(`raw-multisign-${curve}`, { curve });

        it('as the account of the card: the same hash and the same blob as xrpl-accountlib rawSigning', async () => {
            const prepared = prepareRawMultiSign(tx(), card.cardPublicKey, card.address);
            const library = AccountLib.rawSigning.prepare(tx(), card.cardPublicKey, true);
            expect(prepared.hashToSign).toBe(library.hashToSign);
            expect(prepared.message).toBe(library.message);

            const signature = await signOnCard(card, prepared.hashToSign);
            const signed = completeRawMultiSign(prepared, signature);
            const fromLibrary = AccountLib.rawSigning.completeMultiSigned(tx(), [
                { pubKey: card.cardPublicKey, signature },
            ]);

            expect(signed.signedTransaction).toBe(fromLibrary.signedTransaction);
            expect(signed.id).toBe(fromLibrary.id);
            expect(signed.txJson).toStrictEqual(fromLibrary.txJson);
            expect(signed).toMatchObject({ type: 'MultiSignedTx', signers: [card.address] });
        });

        it('as another account (the card is its regular key): that account is the signer', async () => {
            const prepared = prepareRawMultiSign(tx(), card.cardPublicKey, S);
            expect(prepared.message).toBe(AccountLib.binary.encodeForMultisigning({ ...tx(), SigningPubKey: '' }, S));

            const signed = completeRawMultiSign(prepared, await signOnCard(card, prepared.hashToSign));
            const json: any = AccountLib.binary.decode(signed.signedTransaction);

            expect(json).toMatchObject({ ...tx(), SigningPubKey: '' });
            expect(json.Signers).toHaveLength(1);
            const { Signer } = json.Signers[0];
            expect(Signer).toMatchObject({ Account: S, SigningPubKey: card.publicKey });
            expect(verify(AccountLib.binary.encodeForMultisigning(json, S), Signer.TxnSignature, card.publicKey)).toBe(
                true,
            );
            // not valid as the card account: the signing data names the signer
            const asCardAccount = AccountLib.binary.encodeForMultisigning(json, card.address);
            expect(verify(asCardAccount, Signer.TxnSignature, card.publicKey)).toBe(false);
            expect(signed).toMatchObject({
                type: 'MultiSignedTx',
                signers: [S],
                id: AccountLib.utils.computeBinaryTransactionHash(signed.signedTransaction),
            });
        });

        it('takes the public key as the card gives it or as the app keeps it', () => {
            const fromCard = prepareRawMultiSign(tx(), card.cardPublicKey, S);
            const fromAccount = prepareRawMultiSign(tx(), card.publicKey, S);

            expect(fromCard).toStrictEqual(fromAccount);
            expect(fromCard.signingPubKey).toBe(card.publicKey);
        });

        it('refuses a signature for another account or of another key', async () => {
            const prepared = prepareRawMultiSign(tx(), card.cardPublicKey, S);
            const forCardAccount = prepareRawMultiSign(tx(), card.cardPublicKey, card.address);
            const otherCard = mockTangemCard(`raw-multisign-other-${curve}`, { curve });

            expect(() => completeRawMultiSign(prepared, 'AB'.repeat(64))).toThrow(`Invalid signature by/for ${S}`);
            const forOtherAccount = await signOnCard(card, forCardAccount.hashToSign);
            expect(() => completeRawMultiSign(prepared, forOtherAccount)).toThrow(`Invalid signature by/for ${S}`);
            const ofOtherKey = await signOnCard(otherCard, prepared.hashToSign);
            expect(() => completeRawMultiSign(prepared, ofOtherKey)).toThrow(`Invalid signature by/for ${S}`);
        });
    });

    it('a secp256k1 signature with s in the high half comes out fully canonical and valid', async () => {
        const card = mockTangemCard('raw-multisign-high-s', { highS: true });
        const prepared = prepareRawMultiSign(tx(), card.cardPublicKey, S);
        const signed = completeRawMultiSign(prepared, await signOnCard(card, prepared.hashToSign));
        const { Signer } = (AccountLib.binary.decode(signed.signedTransaction) as any).Signers[0];

        expect(verify(prepared.message, Signer.TxnSignature, card.publicKey)).toBe(true);
    });

    it('keeps the transaction as it is and always leaves the top level SigningPubKey empty', () => {
        const prepared = prepareRawMultiSign({ ...tx(), SigningPubKey: 'ED00' }, mockTangemCard('x').cardPublicKey, S);

        expect(prepared.transaction).toStrictEqual({ ...tx(), SigningPubKey: '' });
    });

    it('refuses an invalid account to sign as and a signature that is not 64 bytes', () => {
        const card = mockTangemCard('raw-multisign-invalid');

        expect(() => prepareRawMultiSign(tx(), card.cardPublicKey, 'rNotAnAccount')).toThrow('not a valid address');
        expect(() => completeRawMultiSign(prepareRawMultiSign(tx(), card.cardPublicKey, S), 'ABCD')).toThrow(
            '64 byte signature',
        );
    });
});

/**
 * Issue 704: a request for one of several signers can have the signatures of the signers before this one
 * (`Signers`). They stay, and this signer is put next to them in the order of the ledger: with a key in the
 * app and with a card, through one function.
 */
describe('multi sign: the signers that the request has already', () => {
    const { decodeAccountID } = AccountLib.libraries.rippleAddressCodec;
    const idOf = (address: string) => Buffer.from(decodeAccountID(address)).toString('hex');
    const byId = (left: string, right: string) => (idOf(left) < idOf(right) ? -1 : idOf(left) > idOf(right) ? 1 : 0);
    type Card = ReturnType<typeof mockTangemCard>;
    // Of the 65 requests with a part of four other signers (two below and two above this signer, in every
    // order): the ones for which the signing library gave the ledger order before. They are the requests with
    // only lower signers or only higher signers, in the order of the ledger or with two of them the other way.
    const SAME_AS_BEFORE = 9;

    const signerOf = (key: any, signAs = String(key.address)) =>
        AccountLib.derive.privatekey(String(key.keypair.privateKey)).signAs(signAs);
    // a key in the app, before issue 704: the signing library alone
    const withKeyBefore = (json: Record<string, any>, key: any, signAs?: string) =>
        AccountLib.sign(json, signerOf(key, signAs));
    // a key in the app (VaultOverlay.signWithPrivateKey)
    const withKey = (json: Record<string, any>, key: any, signAs?: string) =>
        signMultiWithKey(json, signerOf(key, signAs), signAs ?? String(key.address));
    // a card (VaultOverlay.signWithTangemCard)
    const withCard = async (json: Record<string, any>, card: Card, signAs = card.address) => {
        const prepared = prepareRawMultiSign(json, card.cardPublicKey, signAs);
        return completeRawMultiSign(prepared, await signOnCard(card, prepared.hashToSign));
    };
    const signersOf = (blob: string): any[] =>
        ((AccountLib.binary.decode(blob) as any).Signers ?? []).map((item: any) => item.Signer);
    const accountsOf = (blob: string): string[] => signersOf(blob).map((signer) => signer.Account);
    // what the ledger takes: every account one time, low to high
    const inLedgerOrder = (blob: string) =>
        accountsOf(blob).every((account, index, all) => index === 0 || byId(all[index - 1], account) < 0);
    const hasAccountTwice = (blob: string) => new Set(accountsOf(blob)).size !== accountsOf(blob).length;
    // every entry is a valid signature of its key over the bytes for its account
    const allValid = (blob: string) => {
        const json = AccountLib.binary.decode(blob);
        return signersOf(blob).every((signer) => verify(
            AccountLib.binary.encodeForMultisigning(json, signer.Account), signer.TxnSignature, signer.SigningPubKey,
        ));
    };
    const request = (Signers?: unknown) =>
        ({ ...tx(), SigningPubKey: '', ...(Signers === undefined ? {} : { Signers }) });
    // the entry of a signer with a key, for the transaction of these tests
    const entryOf = (key: any, signAs?: string) =>
        (AccountLib.binary.decode(withKeyBefore(request(), key, signAs).signedTransaction) as any).Signers[0];
    // every order of every part of a list
    const arrangements = <T, >(items: T[]): T[][] => {
        const out: T[][] = [[]];
        const add = (taken: T[], rest: T[]) => rest.forEach((item, index) => {
            const next = [...taken, item];
            out.push(next);
            add(next, [...rest.slice(0, index), ...rest.slice(index + 1)]);
        });
        add([], items);
        return out;
    };

    describe.each(['secp256k1', 'ed25519'] as const)('%s card', (curve) => {
        // four signers with a key and the card, in the order of the ledger
        const keys = ['one', 'two', 'three', 'four', 'five', 'six']
            .map((name) => AccountLib.derive.passphrase(`xaman-test-raw-multisign-signer-${name}`))
            .sort((left, right) => byId(String(left.address), String(right.address)));
        const card = mockTangemCard(`raw-multisign-signers-${curve}`, { curve });
        const lower = keys.filter((key) => byId(String(key.address), card.address) < 0);
        const higher = keys.filter((key) => byId(String(key.address), card.address) > 0);
        // two below and two above the account of the card
        const others = [...lower.slice(-2), ...higher.slice(0, 2)];

        it('the test signers: two with a lower and two with a higher account than the card', () => {
            expect(lower.length).toBeGreaterThanOrEqual(2);
            expect(higher.length).toBeGreaterThanOrEqual(2);
        });

        it.each([['absent', undefined], ['an empty list', []], ['null', null]])(
            'no signers in the request (%s): one signer, the same blob as before, for a key and for a card',
            async (_label, Signers) => {
                const json = Signers === undefined ? tx() : { ...tx(), Signers };
                const signed = await withCard(json, card);
                const prepared = prepareRawMultiSign(json, card.cardPublicKey, card.address);
                // a card before: the library function for one signer
                const cardBefore = AccountLib.rawSigning.completeMultiSigned(tx(), [
                    { pubKey: card.cardPublicKey, signature: await signOnCard(card, prepared.hashToSign) },
                ]);
                const keyBefore = withKeyBefore(json, card.keyAccount);
                const key = withKey(json, card.keyAccount);

                expect(signed.signedTransaction).toBe(cardBefore.signedTransaction);
                expect(signed.signedTransaction).toBe(keyBefore.signedTransaction);
                // a key: the result of the library, as it is
                expect(key).toStrictEqual(keyBefore);
                expect(signed.id).toBe(key.id);
                expect(signersOf(signed.signedTransaction)).toHaveLength(1);
            },
        );

        it.each([
            ['one signer before this signer', () => [lower[0]]],
            ['one signer after this signer', () => [higher[0]]],
            ['two signers before this signer', () => lower.slice(0, 2)],
            ['two signers after this signer', () => higher.slice(0, 2)],
        ])('%s: all stay, this signer is added, a key gives the bytes of before, a card the bytes of a key', async (
            _label, before,
        ) => {
            const Signers = before().map((key) => entryOf(key));
            const signed = await withCard(request(Signers), card);
            const key = withKey(request(Signers), card.keyAccount);
            const keyBefore = withKeyBefore(request(Signers), card.keyAccount);

            expect(key.signedTransaction).toBe(keyBefore.signedTransaction);
            expect(key.id).toBe(keyBefore.id);
            expect(key.type).toBe(keyBefore.type);
            expect(key.signers).toStrictEqual(keyBefore.signers);
            expect(key.txJson).toStrictEqual(keyBefore.txJson);
            expect(signed.signedTransaction).toBe(key.signedTransaction);
            expect(signed.id).toBe(key.id);
            expect(signed.id).toBe(AccountLib.utils.computeBinaryTransactionHash(signed.signedTransaction));
            expect(signed.txJson).toStrictEqual(AccountLib.binary.decode(key.signedTransaction));

            const result = signersOf(signed.signedTransaction);
            expect(result).toHaveLength(before().length + 1);
            // the signers of the request are in the result as they were
            Signers.forEach((item: any) => expect(result).toContainEqual(item.Signer));
            expect(result.filter((signer) => signer.Account === card.address)).toHaveLength(1);
            expect(inLedgerOrder(signed.signedTransaction)).toBe(true);
            expect(allValid(signed.signedTransaction)).toBe(true);
            expect((signed.txJson as any).SigningPubKey).toBe('');
            expect(signed).toMatchObject({ type: 'MultiSignedTx', signers: [card.address] });
        });

        it('signers on both sides of this signer: this signer goes between them', async () => {
            const Signers = [entryOf(lower[0]), entryOf(higher[0])];
            const expected = [String(lower[0].address), card.address, String(higher[0].address)];
            const signed = await withCard(request(Signers), card);
            const key = withKey(request(Signers), card.keyAccount);

            expect(accountsOf(signed.signedTransaction)).toStrictEqual(expected);
            expect(accountsOf(key.signedTransaction)).toStrictEqual(expected);
            expect(signed.signedTransaction).toBe(key.signedTransaction);
            expect(signed.id).toBe(key.id);
            expect(key.id).toBe(AccountLib.utils.computeBinaryTransactionHash(key.signedTransaction));
            expect(allValid(key.signedTransaction)).toBe(true);
            expect((key.txJson as any).Signers.map((item: any) => item.Signer.Account)).toStrictEqual(expected);
            expect(key).toMatchObject({ type: 'SignedTx', signers: [card.address] });

            // Before, with a key: the signing library put this signer at the end here (it only moves a signer
            // to the front). The ledger takes no list that is not in its order.
            const keyBefore = withKeyBefore(request(Signers), card.keyAccount);
            expect(accountsOf(keyBefore.signedTransaction)).toStrictEqual(
                [String(lower[0].address), String(higher[0].address), card.address],
            );
            expect(inLedgerOrder(keyBefore.signedTransaction)).toBe(false);
            // the same signers with the same signatures, in another order
            expect(signersOf(key.signedTransaction)).toStrictEqual(
                [...signersOf(keyBefore.signedTransaction)].sort((left, right) => byId(left.Account, right.Account)),
            );
        });

        it('the request has an entry of this signer already: one entry for it, the new signature', async () => {
            // an entry without a signature (a place holder), an entry of this signer for another transaction,
            // and the same with another signer in the request
            const placeHolder = { Signer: { Account: card.address, SigningPubKey: '', TxnSignature: '' } };
            const old = (AccountLib.binary.decode(
                withKeyBefore({ ...request(), Sequence: 6 }, card.keyAccount).signedTransaction) as any).Signers[0];
            const other = entryOf(lower[0]);

            for (const Signers of [[placeHolder], [old], [other, placeHolder], [old, other], [old, placeHolder]]) {
                const signed = await withCard(request(Signers), card);
                const key = withKey(request(Signers), card.keyAccount);
                const keyBefore = withKeyBefore(request(Signers), card.keyAccount);
                const withOther = Signers.includes(other);

                // before, with a key: this account more than one time (the ledger takes no such list)
                expect(hasAccountTwice(keyBefore.signedTransaction)).toBe(true);
                expect(signed.signedTransaction).toBe(key.signedTransaction);
                expect(accountsOf(key.signedTransaction)).toStrictEqual(
                    withOther ? [String(lower[0].address), card.address] : [card.address],
                );
                expect(inLedgerOrder(key.signedTransaction)).toBe(true);
                expect(allValid(key.signedTransaction)).toBe(true);
                expect(signersOf(key.signedTransaction)).not.toContainEqual(old.Signer);
                // the same as a request without the entry of this signer
                const without = withKey(request(withOther ? [other] : undefined), card.keyAccount);
                expect(key.signedTransaction).toBe(without.signedTransaction);
            }
        });

        // The proof that nothing changes for a result that the ledger takes today. Request: every part of
        // these five signers (four others and this signer itself), in every order: 326 requests.
        it('every part and order of five signers: the bytes of before where the ledger takes that result', async () => {
            const entries = [...others.map((key) => entryOf(key)), entryOf(card.keyAccount)];
            const count = { same: 0, notInOrder: 0, accountTwice: 0 };
            const cases = arrangements(entries);
            expect(cases).toHaveLength(326);

            for (const Signers of cases) {
                const json = Signers.length ? request(Signers) : request();
                const before = withKeyBefore(json, card.keyAccount);
                const key = withKey(json, card.keyAccount);
                const signed = await withCard(json, card);
                const expected = [...new Set([...Signers.map((item) => item.Signer.Account), card.address])].sort(byId);

                // now: the ledger order, every account one time, all signatures valid; a card as a key
                expect(accountsOf(key.signedTransaction)).toStrictEqual(expected);
                expect(key.id).toBe(AccountLib.utils.computeBinaryTransactionHash(key.signedTransaction));
                expect(allValid(key.signedTransaction)).toBe(true);
                expect(signed.signedTransaction).toBe(key.signedTransaction);
                expect(signed.id).toBe(key.id);
                Signers.filter((item) => item.Signer.Account !== card.address)
                    .forEach((item) => expect(signersOf(key.signedTransaction)).toContainEqual(item.Signer));

                if (inLedgerOrder(before.signedTransaction)) {
                    // a result that the ledger takes today: the same bytes, the same id
                    expect(key.signedTransaction).toBe(before.signedTransaction);
                    expect(key.id).toBe(before.id);
                    expect(key.txJson).toStrictEqual(before.txJson);
                    count.same += 1;
                } else if (hasAccountTwice(before.signedTransaction)) {
                    expect(key.signedTransaction).not.toBe(before.signedTransaction);
                    count.accountTwice += 1;
                } else {
                    expect(key.signedTransaction).not.toBe(before.signedTransaction);
                    // the same entries, in the order of the ledger now
                    expect(signersOf(key.signedTransaction)).toStrictEqual([...signersOf(before.signedTransaction)]
                        .sort((left, right) => byId(left.Account, right.Account)));
                    count.notInOrder += 1;
                }
            }
            // 65 requests without this signer; with it (261) the result of before always had the account twice
            expect(count.accountTwice).toBe(261);
            expect(count.same + count.notInOrder).toBe(65);
            expect(count).toStrictEqual({ same: SAME_AS_BEFORE, notInOrder: 65 - SAME_AS_BEFORE, accountTwice: 261 });
        }, 300000);

        it('the key is the regular key of the signer: the signers stay, the signer account is added', async () => {
            const Signers = [entryOf(lower[0]), entryOf(higher[0])];
            const signed = await withCard(request(Signers), card, S);
            const key = withKey(request(Signers), card.keyAccount, S);

            expect(accountsOf(signed.signedTransaction)).toStrictEqual(
                [String(lower[0].address), String(higher[0].address), S].sort(byId),
            );
            expect(signersOf(signed.signedTransaction).find((signer) => signer.Account === S)).toMatchObject({
                SigningPubKey: card.publicKey,
            });
            expect(allValid(signed.signedTransaction)).toBe(true);
            expect(signed.signers).toStrictEqual([S]);
            expect(key.signers).toStrictEqual([S]);
            expect(signed.signedTransaction).toBe(key.signedTransaction);
            // an entry of the account of the key itself is the entry of another signer here: it stays
            const withOwn = [...Signers, entryOf(card.keyAccount)];
            const both = withKey(request(withOwn), card.keyAccount, S);
            expect(accountsOf(both.signedTransaction)).toStrictEqual(
                [String(lower[0].address), String(higher[0].address), S, card.address].sort(byId),
            );
            expect((await withCard(request(withOwn), card, S)).signedTransaction).toBe(both.signedTransaction);
        });

        it('an entry of the request without a valid account is left out', async () => {
            const good = entryOf(lower[0]);
            for (const bad of [{ Signer: { Account: '', SigningPubKey: '', TxnSignature: '' } }, { Signer: {} }, {}]) {
                const Signers = [good, bad];
                // before, a key signed nothing then
                expect(() => withKeyBefore(request(Signers), card.keyAccount)).toThrow();
                const key = withKey(request(Signers), card.keyAccount);
                // prepared from the request without that entry: the codec can not make bytes of some of them
                const prepared = prepareRawMultiSign(request([good]), card.cardPublicKey, card.address);
                prepared.transaction.Signers = Signers;
                const signed = completeRawMultiSign(prepared, await signOnCard(card, prepared.hashToSign));

                expect(accountsOf(signed.signedTransaction)).toStrictEqual([String(lower[0].address), card.address]);
                expect(allValid(signed.signedTransaction)).toBe(true);
                expect(key.signedTransaction).toBe(signed.signedTransaction);
            }
            // an X-address with a tag is not the address of a signer: left out, for a key and for a card
            const { classicAddressToXAddress } = AccountLib.libraries.rippleAddressCodec;
            const other = entryOf(higher[0]);
            const withTagAccount = classicAddressToXAddress(other.Signer.Account, 7, false);
            const tagged = { Signer: { ...other.Signer, Account: withTagAccount } };
            const withTag = withKey(request([good, tagged]), card.keyAccount);
            expect(accountsOf(withTag.signedTransaction)).toStrictEqual([String(lower[0].address), card.address]);
            expect((await withCard(request([good, tagged]), card)).signedTransaction).toBe(withTag.signedTransaction);

            const expanded = { Signer: { ...other.Signer, SourceTag: 0 } };
            const expandedRequest = request([good, expanded]);
            expect(withKey(expandedRequest, card.keyAccount).signedTransaction).toBe(withTag.signedTransaction);
            expect((await withCard(expandedRequest, card)).signedTransaction).toBe(withTag.signedTransaction);

            // a value that is not a list: as no signers
            const prepared = prepareRawMultiSign(tx(), card.cardPublicKey, card.address);
            prepared.transaction.Signers = { Signer: good.Signer };
            const signed = completeRawMultiSign(prepared, await signOnCard(card, prepared.hashToSign));
            expect(signersOf(signed.signedTransaction)).toHaveLength(1);
            expect(withKey({ ...request(), Signers: { Signer: good.Signer } }, card.keyAccount).signedTransaction)
                .toBe(signed.signedTransaction);
        });

        it('an X-address without a tag in an entry is that account: the entry stays (classic address)', async () => {
            const { classicAddressToXAddress } = AccountLib.libraries.rippleAddressCodec;
            const below = entryOf(lower[0]);
            const above = entryOf(higher[0]);
            const asX = (item: any, test = false) =>
                ({ Signer: { ...item.Signer, Account: classicAddressToXAddress(item.Signer.Account, false, test) } });

            for (const Signers of [[asX(below), above], [above, asX(below)], [asX(below, true), asX(above)]]) {
                const key = withKey(request(Signers), card.keyAccount);
                const signed = await withCard(request(Signers), card);

                // the same result as with the classic addresses: the signatures of the others are not lost
                expect(key.signedTransaction).toBe(withKey(request([below, above]), card.keyAccount).signedTransaction);
                expect(signed.signedTransaction).toBe(key.signedTransaction);
                expect(accountsOf(key.signedTransaction)).toStrictEqual(
                    [String(lower[0].address), card.address, String(higher[0].address)],
                );
                expect(allValid(key.signedTransaction)).toBe(true);
                expect((key.txJson as any).Signers.map((item: any) => item.Signer.Account)).toStrictEqual(
                    [String(lower[0].address), card.address, String(higher[0].address)],
                );
            }
            // this signer as an X-address in the request: its entry, so the new signature takes its place
            const ownAccount = classicAddressToXAddress(card.address, false, false);
            const own = { Signer: { Account: ownAccount, SigningPubKey: '', TxnSignature: '' } };
            const classic = { Signer: { ...own.Signer, Account: card.address } };
            const expected = withKey(request([below]), card.keyAccount).signedTransaction;
            for (const signers of [[own, below], [own, below, classic]]) {
                expect(withKey(request(signers), card.keyAccount).signedTransaction).toBe(expected);
                expect((await withCard(request(signers), card)).signedTransaction).toBe(expected);
            }
        });

        it('only the account, the key and the signature of an entry of the request go into the result', async () => {
            const below = entryOf(lower[0]);
            const withMore = { Signer: { ...below.Signer, Memo: 'x', WalletLocator: 'AB'.repeat(32) }, More: 1 };
            const key = withKey(request([withMore]), card.keyAccount);
            const signed = await withCard(request([below]), card);

            expect((key.txJson as any).Signers).toStrictEqual(
                [below, signersOf(key.signedTransaction).map((Signer) => ({ Signer }))[1]],
            );
            expect(key.signedTransaction).toBe(withKey(request([below]), card.keyAccount).signedTransaction);
            const mine = { Signer: { Account: card.address, SigningPubKey: 'AA', TxnSignature: 'BB' } };
            expect(mergeSigners([withMore], mine)).toStrictEqual([below, mine]);
            expect(signed.signedTransaction).toBe(key.signedTransaction);
            // an entry with only an account (a place holder of another signer) stays an entry with only an account
            expect(mergeSigners([{ Signer: { Account: String(higher[0].address) } }], below))
                .toStrictEqual([below, { Signer: { Account: String(higher[0].address) } }]);
        });

        it('the signers of the request are not a part of what this signer signs', async () => {
            const Signers = [entryOf(lower[0]), entryOf(higher[0])];
            const withSigners = prepareRawMultiSign(request(Signers), card.cardPublicKey, card.address);
            const without = prepareRawMultiSign(tx(), card.cardPublicKey, card.address);

            expect(withSigners.message).toBe(without.message);
            expect(withSigners.hashToSign).toBe(without.hashToSign);
            expect(withSigners.message.startsWith('534D5400')).toBe(true);
            // a key: the same signature with and without them
            const own = (blob: string) => signersOf(blob).find((signer) => signer.Account === card.address);
            expect(own(withKey(request(Signers), card.keyAccount).signedTransaction)).toStrictEqual(
                own(withKey(request(), card.keyAccount).signedTransaction),
            );
        });

        it('a card: a transaction that changed after the card got its bytes does not come out', async () => {
            const Signers = [entryOf(lower[0])];
            const prepared = prepareRawMultiSign(request(Signers), card.cardPublicKey, card.address);
            const signature = await signOnCard(card, prepared.hashToSign);

            for (const change of [{ Sequence: 8 }, { Fee: '201' }, { Account: S }, { Flags: 1 }, { SetFlag: 4 }]) {
                const changed = { ...prepared, transaction: { ...prepared.transaction, ...change } };
                expect(() => completeRawMultiSign(changed, signature)).toThrow('is not the transaction that');
            }
            // other signers change nothing of what this signer signed
            const other = { ...prepared, transaction: { ...prepared.transaction, Signers: [entryOf(higher[0])] } };
            expect(signersOf(completeRawMultiSign(other, signature).signedTransaction)).toHaveLength(2);
            expect(signersOf(completeRawMultiSign(prepared, signature).signedTransaction)).toHaveLength(2);
        });

        it('a key: a result that is not the transaction that was given does not come out', () => {
            const real = AccountLib.sign;
            // a library that gives bytes of another transaction than the one it got
            const changed = (change: Record<string, any>) => jest.spyOn(AccountLib, 'sign').mockImplementation(((
                ...args: any[]
            ) => {
                const result: any = (real as any)(...args);
                const json: any = AccountLib.binary.decode(result.signedTransaction);
                return { ...result, signedTransaction: AccountLib.binary.encode({ ...json, ...change }) };
            }) as any);

            for (const Signers of [undefined, [entryOf(lower[0])], [entryOf(lower[0]), entryOf(higher[0])]]) {
                for (const change of [{ Sequence: 99 }, { Fee: '201' }, { Account: S }, { Flags: 1 }, { SetFlag: 4 }]) {
                    const json = request(Signers);
                    const sign = changed(change);
                    try {
                        expect(() => withKey(json, card.keyAccount)).toThrow('is not the transaction that');
                        expect(sign).toHaveBeenCalledTimes(1);
                    } finally {
                        sign.mockRestore();
                    }
                }
                // the same request with the library as it is
                expect(signersOf(withKey(request(Signers), card.keyAccount).signedTransaction))
                    .toHaveLength((Signers?.length ?? 0) + 1);
            }
            // other signers in the result change nothing of what this signer signed: no refusal for them
            const extra = entryOf(higher[1]);
            const sign = jest.spyOn(AccountLib, 'sign').mockImplementation(((...args: any[]) => {
                const result: any = (real as any)(...args);
                const json: any = AccountLib.binary.decode(result.signedTransaction);
                const blob = AccountLib.binary.encode({ ...json, Signers: [...json.Signers, extra] });
                return { ...result, signedTransaction: blob };
            }) as any);
            try {
                expect(() => withKey(request(), card.keyAccount)).not.toThrow();
            } finally {
                sign.mockRestore();
            }
        });

        it('a key without an account to sign as: nothing comes out', () => {
            const plain = AccountLib.derive.privatekey(String(card.keyAccount.keypair.privateKey));
            expect(() => signMultiWithKey(request(), plain, '')).toThrow('no account to sign as');
            expect(() => signMultiWithKey(request(), plain, undefined as any)).toThrow('no account to sign as');
        });

        it('a key: something that is not a transaction for one signer comes back as the library gave it', () => {
            const claim = { channel: 'AB'.repeat(32), amount: '10', Signers: [entryOf(lower[0])] };
            expect(() => withKey(claim, card.keyAccount)).toThrow('cannot Sign As');
        });
    });

    it('Xahau, the definitions of the network, a payment with amounts: a key as before, a card as a key', async () => {
        // eslint-disable-next-line @typescript-eslint/no-var-requires, global-require
        const { createNetworkDefinitions } = require('../normalizeDefinitions');
        // eslint-disable-next-line @typescript-eslint/no-var-requires, global-require
        const definitions = createNetworkDefinitions(require('../definitions/xahau.json'), 'XAH');
        const card = mockTangemCard('raw-multisign-xahau');
        const keys = ['one', 'two', 'three', 'four', 'five', 'six']
            .map((name) => AccountLib.derive.passphrase(`xaman-test-raw-multisign-signer-${name}`))
            .sort((left, right) => byId(String(left.address), String(right.address)));
        const lower = keys.filter((key) => byId(String(key.address), card.address) < 0);
        const higher = keys.filter((key) => byId(String(key.address), card.address) > 0);
        expect(lower.length && higher.length).toBeTruthy();
        const payment = {
            TransactionType: 'Payment', Account: A, Destination: S, NetworkID: 21338, Sequence: 12, Fee: '4000',
            Amount: '1500000', SendMax: { currency: 'USD', issuer: A, value: '2.5' }, SigningPubKey: '',
            Memos: [{ Memo: { MemoData: 'ABCD' } }], HookParameters: [
                { HookParameter: { HookParameterName: 'AA', HookParameterValue: 'BB' } },
            ],
        };
        const entry = (key: any) => (AccountLib.binary.decode(AccountLib.sign(
            payment, signerOf(key), definitions,
        ).signedTransaction, definitions) as any).Signers[0];
        const sign = async (Signers: any[]) => {
            const json = { ...payment, Signers };
            const before = AccountLib.sign(json, signerOf(card.keyAccount), definitions);
            const key = signMultiWithKey(json, signerOf(card.keyAccount), card.address, definitions);
            const prepared = prepareRawMultiSign(json, card.cardPublicKey, card.address, definitions);
            const signed = completeRawMultiSign(prepared, await signOnCard(card, prepared.hashToSign), definitions);
            return { before, key, signed };
        };

        // an order that the signing library gave right: the bytes of before
        const right = await sign(higher.slice(0, 2).map(entry));
        expect(right.key.signedTransaction).toBe(right.before.signedTransaction);
        expect(right.key.id).toBe(right.before.id);
        expect(right.signed.signedTransaction).toBe(right.key.signedTransaction);
        // this signer between two others: the ledger order now, and a card as a key
        const between = await sign([entry(lower[0]), entry(higher[0])]);
        const json: any = AccountLib.binary.decode(between.key.signedTransaction, definitions);
        expect(json.Signers.map((item: any) => item.Signer.Account)).toStrictEqual(
            [String(lower[0].address), card.address, String(higher[0].address)],
        );
        expect(between.signed.signedTransaction).toBe(between.key.signedTransaction);
        expect(between.key.signedTransaction).not.toBe(between.before.signedTransaction);
        expect(json).toMatchObject({ Amount: '1500000', NetworkID: 21338, HookParameters: payment.HookParameters });
        json.Signers.forEach(({ Signer }: any) => {
            AccountLib.nativeAsset.set('XAH');
            const data = AccountLib.binary.encodeForMultisigning(json, Signer.Account, definitions);
            expect(verify(data, Signer.TxnSignature, Signer.SigningPubKey)).toBe(true);
        });
        AccountLib.nativeAsset.set('XRP');
    });

    // Fixed values: the account id of each address is written here, not computed by the code under test. The
    // order of the ledger is the order of the number of the account id.
    it('the order of the ledger for a fixed list of accounts with their account ids', () => {
        const fixed = [
            ['277FC06CAE0CD32AA9BA1D4A6312BC7DE1F54029', 'rhbiPFgA14kgchs9rH4LmJk5aA2JyyYJnq'],
            ['4B0D682A1850E50171D3B44D5A4CB87F219C1B8F', 'rfqqjvsMnR5Wj9hsRzf3HGfSfK5c6EXBYY'],
            ['68ED007C9359FF1330B0634946800BDBBB6FBA74', 'rwZoU3cf3TzxoWsdWkMTCrKg1FjzPyMQtw'],
            ['A4C11F9E793D2BD36CF58913EFDA5F6D4B011B01', 'rGp9wvBuStYXMzBnC4Dd7F1RTTrVcta5Fa'],
            ['BC65EEB1C704AC2237BDA9316755CA18764CA531', 'rJBw9TBC4LzSBiXp1XPJbRm14gsiNAo1qE'],
            ['C4B3D128B2FE64CC65C7B0AF27BC490180BE52BA', 'rJAhiWHKG6SwRVjD2iygKiGJgvbebvkuY3'],
        ];
        // the list is written low to high, and the text of the addresses has another order
        fixed.forEach(([id], index) => {
            expect(index === 0 || BigInt(`0x${fixed[index - 1][0]}`) < BigInt(`0x${id}`)).toBe(true);
        });
        const addresses = fixed.map(([, address]) => address);
        expect([...addresses].sort()).not.toStrictEqual(addresses);
        const entry = (Account: string) => ({ Signer: { Account, SigningPubKey: '', TxnSignature: '' } });

        // every way to take one of them as this signer, with the others in two orders in the request
        addresses.forEach((own) => {
            const others = addresses.filter((address) => address !== own);
            for (const list of [others, [...others].reverse(), [...others].sort()]) {
                const merged = mergeSigners(list.map(entry), entry(own));
                expect(merged.map((item) => item.Signer.Account)).toStrictEqual(addresses);
            }
        });
    });

    it('accountOfSigner: a classic address, an X-address without a tag, and nothing else', () => {
        const { classicAddressToXAddress } = AccountLib.libraries.rippleAddressCodec;
        expect(accountOfSigner({ Account: S })).toBe(S);
        expect(accountOfSigner({ Account: classicAddressToXAddress(S, false, false) })).toBe(S);
        expect(accountOfSigner({ Account: classicAddressToXAddress(S, false, true) })).toBe(S);
        expect(accountOfSigner({ Account: classicAddressToXAddress(S, 0, false) })).toBeUndefined();
        expect(accountOfSigner({ Account: classicAddressToXAddress(S, 12, false) })).toBeUndefined();
        const none = [
            undefined, null, {}, { Account: '' }, { Account: 'rNotAnAccount' }, { Account: 5 }, { account: S }, 'r',
        ];
        for (const value of none) {
            expect(accountOfSigner(value)).toBeUndefined();
        }
    });

    describe('ledger constraints before signing', () => {
        const card = mockTangemCard('ledger-signer-limits');
        const codec = AccountLib.libraries.rippleAddressCodec;
        const accounts = Array.from({ length: 32 }, (_, i) => codec.encodeAccountID(Buffer.alloc(20, i + 1)));
        const entry = (Account: string) => ({ Signer: { Account } });
        const withSigners = (addresses: string[]) => ({ ...tx(), Signers: addresses.map(entry) });

        it.each([
            ['33 signers', accounts, S, 'at most 32'],
            ['transaction account in request', [A], S, 'transaction account'],
            ['signing as the transaction account', [], A, 'transaction account'],
            ['duplicate accounts', [accounts[0], accounts[0]], S, 'duplicate'],
            ['duplicate in X-address form', [accounts[0], codec.classicAddressToXAddress(accounts[0], false, false)],
                S, 'duplicate'],
        ] as const)('rejects %s before the key signs or the card gets a hash', (_name, others, own, error) => {
            const json = withSigners([...others]);
            const sign = jest.spyOn(AccountLib, 'sign');
            try {
                expect(() => signMultiWithKey(json, signerOf(card.keyAccount, own), own)).toThrow(error);
                expect(sign).not.toHaveBeenCalled();
                expect(() => prepareRawMultiSign(json, card.cardPublicKey, own)).toThrow(error);
            } finally {
                sign.mockRestore();
            }
        });

        it.each([
            ['a SourceTag', { SourceTag: 123 }],
            ['SourceTag 0', { SourceTag: 0 }],
        ])('a transaction with %s: its account is still refused as a signer', (_name, tag) => {
            // the tag of the transaction is not the tag of a signer entry: the rules for the transaction
            // account stay in force
            for (const [others, own] of [[[A], S], [[], A]] as const) {
                const json = { ...withSigners([...others]), ...tag };
                expect(signerAccountError(json, own)).toBe('signerIsOwner');
                const sign = jest.spyOn(AccountLib, 'sign');
                try {
                    expect(() => signMultiWithKey(json, signerOf(card.keyAccount, own), own))
                        .toThrow('transaction account');
                    expect(sign).not.toHaveBeenCalled();
                    expect(() => prepareRawMultiSign(json, card.cardPublicKey, own)).toThrow('transaction account');
                } finally {
                    sign.mockRestore();
                }
            }
            // and such a transaction with other signers only has no refusal
            expect(signerAccountError({ ...withSigners([accounts[0]]), ...tag }, S)).toBeUndefined();
        });

        it('allows the 32nd signer, including replacing an existing entry', () => {
            const others = accounts.slice(0, 31);
            const ownXAddress = codec.classicAddressToXAddress(S, false, false);
            for (const addresses of [others, [...others, S], [...others, S, ownXAddress]]) {
                const json = withSigners(addresses);
                expect(() => prepareRawMultiSign(json, card.cardPublicKey, S)).not.toThrow();
                const signed = signMultiWithKey(json, signerOf(card.keyAccount, S), S);
                expect(accountsOf(signed.signedTransaction)).toEqual([...others, S].sort(byId));
            }
        });
    });

    it('mergeSigners: the order of the account id, one entry for this signer, the others as they are', () => {
        const accounts = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'].map((name) =>
            String(AccountLib.derive.passphrase(`xaman-test-raw-multisign-order-${name}`).address));
        const entry = (Account: string, mark = '') => ({ Signer: { Account, SigningPubKey: mark, TxnSignature: '' } });
        const [first, ...rest] = accounts;
        const merged = mergeSigners(rest.map((account) => entry(account)), entry(first));

        expect(merged.map((item) => item.Signer.Account)).toStrictEqual([...accounts].sort(byId));
        // against the big number compare of the library (utils.combine)
        const combined: any = AccountLib.binary.decode(AccountLib.utils.combine(accounts.map((account) =>
            AccountLib.binary.encode({ ...tx(), SigningPubKey: '', Signers: [entry(account)] }))).signedTransaction);
        expect(merged.map((item) => item.Signer.Account)).toStrictEqual(
            combined.Signers.map((item: any) => item.Signer.Account),
        );

        // this signer: the new entry only; another account that is there twice stays as it came
        const twice = mergeSigners(
            [entry(accounts[1], 'AA'), entry(accounts[0], 'XX'), entry(accounts[1], 'BB'), entry(accounts[0], 'YY')],
            entry(accounts[1], 'CC'),
        );
        expect(twice.filter((item) => item.Signer.Account === accounts[1]).map((item) => item.Signer.SigningPubKey))
            .toStrictEqual(['CC']);
        expect(twice.filter((item) => item.Signer.Account === accounts[0]).map((item) => item.Signer.SigningPubKey))
            .toStrictEqual(['XX', 'YY']);
        expect(mergeSigners(undefined, entry(first))).toStrictEqual([entry(first)]);
        expect(mergeSigners('Signers', entry(first))).toStrictEqual([entry(first)]);
        expect(() => mergeSigners([], entry('rNotAnAccount'))).toThrow('not a valid address');
    });
});
