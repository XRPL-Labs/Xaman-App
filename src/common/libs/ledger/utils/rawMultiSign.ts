import * as AccountLib from 'xrpl-accountlib';

import { SignedObjectType } from '@common/libs/ledger/types';

/* Types ==================================================================== */
export type PreparedRawMultiSign = {
    signAs: string;
    signingPubKey: string;
    transaction: Record<string, any>;
    message: string;
    hashToSign: string;
};

/* Utils ==================================================================== */
type SignerEntry = { Signer: { Account: string; SigningPubKey?: string; TxnSignature?: string } };

/**
 * An address as a classic address: a classic address as it is, an X-address without a tag as its classic
 * address. undefined for each other value.
 */
const classicAccountOf = (account: unknown): string | undefined => {
    if (typeof account !== 'string') return undefined;
    const codec = AccountLib.libraries.rippleAddressCodec;
    try {
        if (codec.isValidClassicAddress(account)) return account;
        if (codec.isValidXAddress(account)) {
            const { classicAddress, tag } = codec.xAddressToClassicAddress(account);
            return tag === false ? classicAddress : undefined;
        }
    } catch {
        // not an address
    }
    return undefined;
};

/**
 * The account of a signer (the inner object of an entry of `Signers`), as a classic address.
 *
 * An X-address without a tag is the same account in another form: it is read as its classic address. An
 * X-address with a tag is not the address of a signer (a tag has no meaning there).
 *
 * @returns the classic address, or undefined when the signer names no valid account
 */
const accountOfSigner = (signer: unknown): string | undefined => {
    // The payload service can expand a tagged X-address into Account and SourceTag.
    // A signer has no tag in either representation, including tag zero.
    if ((signer as any)?.SourceTag !== undefined) return undefined;
    return classicAccountOf((signer as any)?.Account);
};

/**
 * The account of a transaction (`Account` at its top), as a classic address.
 *
 * Not the rule of a signer entry: the account of a transaction can be an X-address with a tag (the tag is the
 * `SourceTag` of the transaction, the account is the same account).
 *
 * @returns the classic address, or undefined when the transaction names no valid account
 */
const accountOfTransaction = (transaction: unknown): string | undefined => {
    const account = (transaction as any)?.Account;
    if (typeof account !== 'string') return undefined;
    const codec = AccountLib.libraries.rippleAddressCodec;
    try {
        if (codec.isValidClassicAddress(account)) return account;
        if (codec.isValidXAddress(account)) return codec.xAddressToClassicAddress(account).classicAddress;
    } catch {
        // not an address
    }
    return undefined;
};

/**
 * The account that a multi signature is made as, as a classic address. The caller gives it.
 *
 * An X-address without a tag is the same account in another form: the result is the result for its classic
 * address. Each other value (an X-address with a tag: a signer has no tag) is refused.
 */
const signAsAccountOf = (signAs: unknown): string => {
    if (typeof signAs !== 'string' || signAs === '') {
        throw new Error('Multi sign: no account to sign as');
    }
    const account = classicAccountOf(signAs);
    if (account === undefined) {
        throw new Error('Multi sign: the account to sign as is not a valid address');
    }
    return account;
};

const MAX_SIGNERS = 32;

const signerErrors = {
    duplicateSigner: 'Multi sign: duplicate signer account',
    signerIsOwner: 'Multi sign: the transaction account cannot be a signer',
    tooManySigners: 'Multi sign: at most 32 signers are allowed',
} as const;

export function signerAccountError(
    transaction: Record<string, any>, signAs: string,
): keyof typeof signerErrors | undefined {
    // The account of the transaction, not a signer entry: a transaction can have a SourceTag of its own, and
    // the rule "an entry with a tag is not a signer" (accountOfSigner) is not for it.
    // The same account in each form of its address (classic, X-address with or without a tag).
    const owner = accountOfTransaction(transaction);
    // mergeSigners replaces all previous entries for the active account with its new signature.
    const accounts = new Set([signAs]);
    for (const entry of Array.isArray(transaction.Signers) ? transaction.Signers : []) {
        const account = accountOfSigner(entry?.Signer);
        if (!account || account === signAs) continue;
        if (accounts.has(account)) return 'duplicateSigner';
        accounts.add(account);
    }
    if (owner && accounts.has(owner)) return 'signerIsOwner';
    if (accounts.size > MAX_SIGNERS) return 'tooManySigners';
    return undefined;
}

function assertSignerAccounts(transaction: Record<string, any>, signAs: string): void {
    const error = signerAccountError(transaction, signAs);
    if (error) throw new Error(signerErrors[error]);
}

/**
 * Multi sign with a key that only signs a hash (a Tangem card), "as" a given account.
 *
 * The signer of a multi signature (Signer.Account) is the account in the signer list. Its key can be the
 * key of another account: its regular key. xrpl-accountlib's rawSigning always signs as the account of the
 * key itself, so a signer with a card as regular key came out as the card account.
 *
 * @param txJson the transaction to sign
 * @param publicKey public key of the card (as the card gives it, or compressed / with the ED prefix)
 * @param signAs the account the signature is made as (Signer.Account)
 * @param definitions network definitions
 * @returns the data and the hash the card has to sign
 */
const prepareRawMultiSign = (
    txJson: Record<string, any>,
    publicKey: string,
    signAsGiven: string,
    definitions?: AccountLib.XrplDefinitions,
): PreparedRawMultiSign => {
    const signAs = signAsAccountOf(signAsGiven);

    assertSignerAccounts(txJson, signAs);
    const signingPubKey = AccountLib.utils.compressPubKey(publicKey);
    const transaction = { ...txJson, SigningPubKey: '' };
    // the signing data ends with the account the signature is made as
    const message = AccountLib.utils.encodeTransaction(transaction, signAs, definitions);

    return {
        signAs,
        signingPubKey,
        transaction,
        message,
        // an ed25519 card signs the data itself, a secp256k1 card its SHA-512Half
        hashToSign:
            AccountLib.utils.getAlgorithmFromKey(signingPubKey) === 'ed25519'
                ? message
                : AccountLib.utils.bytesToHex(AccountLib.utils.hash(message)),
    };
};

// the account id of an account (20 bytes) as hex: the ledger wants the signers in the order of this number
const accountIdOf = (account: string): string =>
    // (not the bytesToHex of the library: it takes a list of numbers, and this is a byte array)
    Array.from(AccountLib.libraries.rippleAddressCodec.decodeAccountID(account), (byte: number) =>
        byte.toString(16).padStart(2, '0'),
    ).join('');

// An entry for the result: the account as a classic address, the key and the signature. Nothing else of an
// entry of a request goes into a result.
const entryFor = (account: string, signer: any): SignerEntry => ({
    Signer: {
        Account: account,
        ...(signer?.SigningPubKey !== undefined ? { SigningPubKey: signer.SigningPubKey } : {}),
        ...(signer?.TxnSignature !== undefined ? { TxnSignature: signer.TxnSignature } : {}),
    },
});

/**
 * The signers of a multi signed transaction: the signers that the request has already (the signatures of
 * the signers before this one) and this signer, in the order that the ledger needs (the number of the
 * account id, low to high). The one place that makes this list, for a key in the app and for a card.
 *
 * - Every entry of another signer stays: its account (as a classic address), its key and its signature.
 * - One entry for this signer: the request can have an entry of this account already (an earlier signature,
 *   or a place holder); the new signature takes its place. The ledger takes no list with an account twice.
 * - An entry of the request without a valid account has no place in that order and can not be a signature:
 *   it is left out.
 *
 * @param requestSigners `Signers` of the request (can be absent)
 * @param signer the entry of this signer
 */
const mergeSigners = (requestSigners: unknown, signer: SignerEntry): SignerEntry[] => {
    const own = accountOfSigner(signer?.Signer);
    if (own === undefined) {
        throw new Error('Multi sign: the account of the signer is not a valid address');
    }
    const others = (Array.isArray(requestSigners) ? requestSigners : [])
        .map((entry) => ({ account: accountOfSigner(entry?.Signer), signer: entry?.Signer }))
        .filter((item): item is { account: string; signer: any } => item.account !== undefined && item.account !== own);
    return [...others, { account: own, signer: signer.Signer }]
        .map((item, index) => ({ entry: entryFor(item.account, item.signer), index, id: accountIdOf(item.account) }))
        // same length hex: the order of the text is the order of the number; the same account: as they came
        .sort((left, right) => (left.id < right.id ? -1 : left.id > right.id ? 1 : left.index - right.index))
        .map(({ entry }) => entry);
};

type SignerInstance = ReturnType<typeof AccountLib.derive.privatekey>;

/**
 * The bytes that one signer of a multi signature signs: the transaction without the signers of the request
 * (they are no part of it), with the account that the signature is made as at the end.
 */
const multiSignMessage = (
    txJson: Record<string, any>,
    signAs: string,
    definitions?: AccountLib.XrplDefinitions,
): string => {
    const transaction = { ...txJson };
    delete transaction.Signers;
    return AccountLib.utils.encodeTransaction(transaction, signAsAccountOf(signAs), definitions);
};

/**
 * Multi sign with a key in the app, "as" the account that the caller gives (`signAs`).
 *
 * The account to sign as is an argument, not a value that is read out of the signer instance: the caller
 * knows for which account the review was, and this function sets it on the instance for the library.
 *
 * The signing library signs the transaction for this signer. It also puts this signer next to the signers
 * of a request, but not always in the order of the ledger, and a second time when the request has an entry
 * of this signer already. So the library gets the transaction without the signers of the request (they are
 * no part of what a signer signs), and the list is made here, as for a card.
 *
 * Without signers of others in the request the result of the library is the result.
 *
 * What goes out is the transaction that was given: the bytes for this signer of the result are the bytes
 * for this signer of that transaction (as with a card). Those bytes are made before the library gets the
 * transaction, so a transaction that changes in the call does not come out. If not the same, nothing comes
 * out.
 *
 * @param txJson the transaction to sign, with the `Signers` of the request when it has them
 * @param signer the signer instance of the key
 * @param signAsGiven the account the signature is made as (Signer.Account)
 * @param definitions network definitions
 */
const signMultiWithKey = (
    txJson: Record<string, any>,
    signer: SignerInstance,
    signAsGiven: string,
    definitions?: AccountLib.XrplDefinitions,
): SignedObjectType => {
    const { Signers: requestSigners, ...transaction } = txJson;
    const signAs = signAsAccountOf(signAsGiven);
    assertSignerAccounts(txJson, signAs);
    // The bytes for this signer of the transaction that was given (the transaction of the review), before the
    // call of the library. Something that has no such bytes (not a transaction): the library refuses it with
    // its own text, as before, and nothing of it comes out as a transaction.
    let message: string | undefined;
    try {
        message = multiSignMessage(txJson, signAs, definitions);
    } catch {
        message = undefined;
    }
    const signed = AccountLib.sign(transaction, signer.signAs(signAs), definitions) as SignedObjectType;
    // What the library signed is in its bytes. Not a transaction (the library signed another kind of thing):
    // as it is, the checks of the vault look at it.
    if (signed?.type !== 'SignedTx' || typeof signed.signedTransaction !== 'string') return signed;
    if (message === undefined) {
        throw new Error(`Multi sign: the signed transaction is not the transaction that ${signAs} signed`);
    }

    const json = AccountLib.binary.decode(signed.signedTransaction, definitions) as Record<string, any>;
    // the library made its one entry as the account that the caller gave
    if (Array.isArray(json.Signers) && json.Signers.length === 1 && json.Signers[0]?.Signer?.Account !== signAs) {
        throw new Error(`Multi sign: the signature is not made as ${signAs}`);
    }
    const Signers = Array.isArray(json.Signers) && json.Signers.length === 1
        ? mergeSigners(requestSigners, json.Signers[0]) : undefined;
    const result: SignedObjectType = Signers === undefined || Signers.length === 1
        ? signed
        : (() => {
            const signedTransaction = AccountLib.utils.encodeTransaction({ ...json, Signers }, undefined, definitions);
            return {
                ...signed,
                id: AccountLib.utils.computeBinaryTransactionHash(signedTransaction),
                signedTransaction,
                txJson: { ...(signed.txJson as Record<string, any>), Signers },
            };
        })();

    const out = AccountLib.binary.decode(result.signedTransaction, definitions) as Record<string, any>;
    if (AccountLib.utils.encodeTransaction(out, signAs, definitions) !== message) {
        throw new Error(`Multi sign: the signed transaction is not the transaction that ${signAs} signed`);
    }
    return result;
};

/**
 * Put the raw signature of the card in the transaction, next to the signers that the request has already.
 * Throws when the signature is not a signature of the prepared data by the prepared key, and when the
 * transaction that comes out is not the transaction that the signature is over.
 */
const completeRawMultiSign = (
    prepared: PreparedRawMultiSign,
    signature: string,
    definitions?: AccountLib.XrplDefinitions,
): SignedObjectType => {
    assertSignerAccounts(prepared.transaction, prepared.signAs);
    const rawSignature = String(signature).trim().toUpperCase();
    if (!/^[0-9A-F]{128}$/.test(rawSignature)) {
        throw new Error('Multi sign: the card did not give a 64 byte signature');
    }

    const txnSignature =
        AccountLib.utils.getAlgorithmFromKey(prepared.signingPubKey) === 'ed25519'
            ? rawSignature
            : AccountLib.utils.secp256k1_p1363ToFullyCanonicalDerSignature(rawSignature);

    if (!AccountLib.utils.verifySignature(prepared.message, txnSignature, prepared.signingPubKey)) {
        throw new Error(`Invalid signature by/for ${prepared.signAs}`);
    }

    const signedTransaction = AccountLib.utils.encodeTransaction(
        {
            ...prepared.transaction,
            // the signers that the request has stay, this signer is put next to them (the same list as with a key)
            Signers: mergeSigners(prepared.transaction.Signers, {
                Signer: {
                    Account: prepared.signAs,
                    SigningPubKey: prepared.signingPubKey,
                    TxnSignature: txnSignature,
                },
            }),
        },
        undefined,
        definitions,
    );

    // What goes out is the transaction that the card signed: its bytes for this signer are the prepared
    // bytes, and the signature of this signer is in it. The signers next to it changed nothing of that.
    const txJson = AccountLib.binary.decode(signedTransaction, definitions) as Record<string, any>;
    const sameHex = (left: unknown, right: string) => String(left).toUpperCase() === right.toUpperCase();
    const signed = (Array.isArray(txJson.Signers) ? txJson.Signers : []).some(
        (entry: any) =>
            entry?.Signer?.Account === prepared.signAs &&
            sameHex(entry?.Signer?.SigningPubKey, prepared.signingPubKey) &&
            sameHex(entry?.Signer?.TxnSignature, txnSignature),
    );
    if (!signed || AccountLib.utils.encodeTransaction(txJson, prepared.signAs, definitions) !== prepared.message) {
        throw new Error(`Multi sign: the signed transaction is not the transaction that ${prepared.signAs} signed`);
    }

    return {
        type: 'MultiSignedTx',
        id: AccountLib.utils.computeBinaryTransactionHash(signedTransaction),
        signedTransaction,
        txJson,
        signers: [prepared.signAs],
    };
};

export {
    prepareRawMultiSign, completeRawMultiSign, mergeSigners, signMultiWithKey, accountOfSigner, accountOfTransaction,
};
