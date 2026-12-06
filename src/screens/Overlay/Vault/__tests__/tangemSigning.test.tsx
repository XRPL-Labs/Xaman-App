/**
 * Signing with a Tangem card, through the real vault overlay (setSigners + signWithTangemCard).
 *
 * The card is a mock that signs like a card does: it gets a hash and answers with a raw signature
 * (see @common/utils/__tests__/helpers/mockTangemCard). The signed blob is decoded and its signature checked.
 */
import * as AccountLib from 'xrpl-accountlib';
import { verify } from 'ripple-keypairs';
import RNTangemSdk from 'tangem-sdk-react-native';

import NetworkService from '@services/NetworkService';
import LedgerService from '@services/LedgerService';
import LoggerService from '@services/LoggerService';
import { AccountRepository } from '@store/repositories';
import { AccessLevels, EncryptionLevels } from '@store/types';

import { AppConfig } from '@common/constants';
import { SignMixin } from '@common/libs/ledger/mixin/Sign.mixin';
import { AccountSet } from '@common/libs/ledger/transactions/genuine/AccountSet';
import { Batch } from '@common/libs/ledger/transactions/genuine/Batch';
import mockTangemCard, {
    mockTangemSdkSign,
    mockTangemSdkError,
    MockTangemCard,
    TANGEM_WRONG_CARD_NUMBER,
    TANGEM_DERIVATION_PATH,
} from '@common/utils/__tests__/helpers/mockTangemCard';

import { showTangemWrongCard } from '@common/helpers/tangemWrongCard';

import VaultOverlay from '../VaultOverlay';
import { AuthMethods } from '../types';

jest.mock('tangem-sdk-react-native', () => ({
    __esModule: true,
    default: {
        sign: jest.fn(),
        startSession: jest.fn(async () => undefined),
        stopSession: jest.fn(async () => undefined),
    },
    EllipticCurve: { Secp256k1: 'secp256k1', Secp256r1: 'secp256r1', Ed25519: 'ed25519' },
}));
jest.mock('@services/NetworkService');
jest.mock('@services/LedgerService');
jest.mock('@services/LoggerService', () => ({
    __esModule: true,
    LogEvents: {},
    default: {
        logEvent: jest.fn(),
        recordError: jest.fn(),
        createLogger: () => ({ debug: jest.fn(), warn: jest.fn(), error: jest.fn() }),
    },
}));
jest.mock('@store/repositories', () => ({
    AccountRepository: { findOne: jest.fn() },
    CoreRepository: { getSettings: jest.fn(() => ({})) },
}));
jest.mock('@common/libs/vault', () => ({ __esModule: true, default: { open: jest.fn() } }));
jest.mock('@common/libs/crash', () => ({ __esModule: true, default: { breadcrumb: jest.fn() } }));
jest.mock('@common/helpers/interface', () => ({ Prompt: jest.fn(), VibrateHapticFeedback: jest.fn() }));
jest.mock('@common/helpers/keyboard', () => ({ __esModule: true, default: { dismiss: jest.fn() } }));
jest.mock('@common/helpers/navigator', () => ({ Navigator: { dismissOverlay: jest.fn() } }));
jest.mock('@common/helpers/tangemWrongCard', () => ({ showTangemWrongCard: jest.fn() }));
jest.mock('../Methods', () => ({
    PasscodeMethod: 'PasscodeMethod', PassphraseMethod: 'PassphraseMethod', TangemMethod: 'TangemMethod',
}));
jest.mock('../SelectSinger', () => ({ SelectSigner: 'SelectSigner' }));

/* Helpers ==================================================================== */
const OTHER = String(AccountLib.derive.passphrase('xaman-test-tangem-other-account').address);

type Model = {
    address: string;
    publicKey?: string;
    label: string;
    accessLevel: AccessLevels;
    encryptionLevel: EncryptionLevels;
    regularKey?: string;
    flags: { disableMasterKey: boolean };
    additionalInfo?: any;
};

/** The account of a card, as the app keeps it */
const cardAccount = (card: MockTangemCard): Model => ({
    address: card.address,
    publicKey: card.publicKey,
    label: card.name,
    accessLevel: AccessLevels.Full,
    encryptionLevel: EncryptionLevels.Physical,
    flags: { disableMasterKey: false },
    additionalInfo: card.card,
});

/** A read-only account that has the account of a card as its regular key */
const readonlyAccount = (address: string, regularKey: MockTangemCard): Model => ({
    address,
    label: 'read-only',
    accessLevel: AccessLevels.Readonly,
    encryptionLevel: EncryptionLevels.None,
    regularKey: regularKey.address,
    flags: { disableMasterKey: true },
});

const MixedAccountSet = SignMixin(AccountSet);
const MixedBatch = SignMixin(Batch);

const accountSet = (Account: string, extra: Record<string, any> = {}) =>
    new MixedAccountSet({ TransactionType: 'AccountSet', Account, Sequence: 7, Fee: '12', ...extra } as any);

/** SHA-512Half of signing data, as hex: what a secp256k1 card gets to sign */
const sha512Half = (data: string) => AccountLib.utils.bytesToHex(AccountLib.utils.hash(data)).toUpperCase();

/** s of a DER signature is in the low half of the curve order (fully canonical) */
const hasLowS = (der: string) => {
    const bytes = Buffer.from(der, 'hex');
    const rLength = bytes[3];
    const s = bytes.subarray(4 + rLength + 2).toString('hex').padStart(64, '0').slice(-64);
    return BigInt(`0x${s}`) <= BigInt('0x7FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF5D576E7357A4501DDFE92F46681B20A0');
};

type Request = { account: Model; accounts: Model[]; cards: MockTangemCard[]; transaction: any; multiSign?: boolean };

const signWithCard = async ({ account, accounts, cards, transaction, multiSign = false }: Request) => {
    jest.mocked(AccountRepository.findOne).mockImplementation(
        ((query: any) => accounts.find((item) => item.address === query.address)) as any,
    );
    if (jest.mocked(RNTangemSdk.sign).getMockImplementation() === undefined) {
        jest.mocked(RNTangemSdk.sign).mockImplementation(mockTangemSdkSign(cards) as any);
    }

    const onSign = jest.fn();
    const onDismissed = jest.fn();
    const overlay = new VaultOverlay({ account, transaction, multiSign, onSign, onDismissed } as any);
    jest.spyOn(overlay, 'setState').mockImplementation((value: any, done?: any) => {
        Object.assign(overlay.state, value);
        if (typeof done === 'function') done();
    });

    // the overlay picks the key, the Tangem method then asks the card of that key (TangemMethod)
    overlay.setSigners();
    const { preferredSigner } = overlay.state;
    expect(preferredSigner?.encryptionLevel).toBe(EncryptionLevels.Physical);
    overlay.sign(AuthMethods.TANGEM, { tangemCard: preferredSigner!.additionalInfo as any });
    // the overlay hands the result over after 2 seconds and stops the card session after 10
    await jest.advanceTimersByTimeAsync(12000);

    const signed = onSign.mock.calls[0]?.[0];
    const fee = onSign.mock.calls[0]?.[1];
    const json: any = signed?.signedTransaction ? AccountLib.binary.decode(signed.signedTransaction) : undefined;

    return { overlay, onSign, onDismissed, signed, fee, json, preferredSigner };
};

const singleSignatureValid = (json: any) =>
    verify(AccountLib.binary.encodeForSigning(json), json.TxnSignature, json.SigningPubKey);

beforeEach(() => {
    jest.useFakeTimers();
    jest.clearAllMocks();
    jest.mocked(RNTangemSdk.sign).mockReset();
    jest.spyOn(NetworkService, 'getNetworkDefinitions').mockReturnValue(undefined as any);
    jest.spyOn(NetworkService, 'getNetworkId').mockReturnValue(0);
    (NetworkService as any).getNetwork = jest.fn(() => ({ id: 'network', key: 'TESTNET' }));
    (LedgerService as any).getLedgerStatus = jest.fn(() => ({ LastLedger: 1000 }));
});
afterEach(() => {
    jest.restoreAllMocks();
    jest.useRealTimers();
});

/* Tests ==================================================================== */
describe('the mock card', () => {
    it('gives the public key as a card does and the app turns it into the account key', () => {
        const secp = mockTangemCard('secp');
        const ed = mockTangemCard('ed', { curve: 'ed25519' });

        expect(secp.card.wallets[0].publicKey).toMatch(/^04[0-9A-F]{128}$/);
        expect(AccountLib.utils.compressPubKey(secp.card.wallets[0].publicKey)).toBe(secp.publicKey);
        expect(AccountLib.rawSigning.accountAddress(secp.card.wallets[0].publicKey)).toBe(secp.address);

        expect(ed.card.wallets[0].publicKey).toMatch(/^[0-9A-F]{64}$/);
        expect(AccountLib.utils.compressPubKey(ed.card.wallets[0].publicKey)).toBe(ed.publicKey);
        expect(AccountLib.rawSigning.accountAddress(ed.card.wallets[0].publicKey)).toBe(ed.address);
    });

    it('refuses another card id, another wallet key and a wrong derivation path', async () => {
        const card = mockTangemCard('strict');
        const hd = mockTangemCard('strict-hd', { hdWallet: 'ios' });
        const hashes = ['AB'.repeat(32)];
        const walletPublicKey = card.card.wallets[0].publicKey;

        await expect(card.sign({ cardId: 'CB00', walletPublicKey, hashes })).rejects.toThrow('not the card');
        await expect(card.sign({ cardId: card.cardId, walletPublicKey: card.publicKey, hashes })).rejects.toThrow(
            'no wallet with this public key',
        );
        await expect(
            card.sign({ cardId: card.cardId, walletPublicKey, hashes, derivationPath: TANGEM_DERIVATION_PATH }),
        ).rejects.toThrow('derivation path');
        await expect(
            hd.sign({ cardId: hd.cardId, walletPublicKey: hd.card.wallets[0].publicKey, hashes }),
        ).rejects.toThrow('derivation path');
        await expect(card.sign({ cardId: card.cardId, walletPublicKey, hashes: ['AB'] })).rejects.toThrow('32 byte');
    });
});

describe('a normal transaction signed with a card', () => {
    it('secp256k1: the card gets the SHA-512Half of the signing data, the blob has a valid DER signature', async () => {
        const card = mockTangemCard('secp');
        const account = cardAccount(card);
        const result = await signWithCard({
            account, accounts: [account], cards: [card], transaction: accountSet(card.address),
        });

        expect(RNTangemSdk.startSession).toHaveBeenCalledWith({ attestationMode: 'offline' });
        expect(card.signCalls).toStrictEqual([
            // no card id: the SDK does not look for one card, the app checks the card that answered
            { walletPublicKey: card.card.wallets[0].publicKey, hashes: [expect.any(String)] },
        ]);

        const { json, signed } = result;
        expect(json).toMatchObject({ Account: card.address, SigningPubKey: card.publicKey, Sequence: 7, Fee: '12' });
        // a card can take long: the transaction stays valid for 150 ledgers
        expect(json.LastLedgerSequence).toBe(1150);
        expect(card.signedHashes).toStrictEqual([sha512Half(AccountLib.binary.encodeForSigning(json))]);
        expect(json.TxnSignature).toMatch(/^30/);
        expect(singleSignatureValid(json)).toBe(true);
        expect(signed).toMatchObject({
            signMethod: AuthMethods.TANGEM, signerPubKey: card.publicKey, signatureVerifies: true,
            id: AccountLib.utils.computeBinaryTransactionHash(signed.signedTransaction),
        });
        expect(RNTangemSdk.stopSession).toHaveBeenCalledTimes(1);
    });

    it('ed25519: the card gets the signing data itself, the blob has a valid signature', async () => {
        const card = mockTangemCard('ed', { curve: 'ed25519' });
        const account = cardAccount(card);
        const { json } = await signWithCard({
            account, accounts: [account], cards: [card], transaction: accountSet(card.address),
        });

        expect(json).toMatchObject({ Account: card.address, SigningPubKey: card.publicKey });
        expect(card.publicKey).toMatch(/^ED/);
        expect(card.signedHashes).toStrictEqual([AccountLib.binary.encodeForSigning(json)]);
        expect(json.TxnSignature).toHaveLength(128);
        expect(singleSignatureValid(json)).toBe(true);
    });

    it.each(['ios', 'android'] as const)(
        'a card with HD wallets (%s card data): the derived key signs, the sign call names the path',
        async (platform) => {
            const card = mockTangemCard(`hd-${platform}`, { hdWallet: platform });
            const account = cardAccount(card);
            const { json } = await signWithCard({
                account, accounts: [account], cards: [card], transaction: accountSet(card.address),
            });

            expect(card.signCalls[0]).toMatchObject({
                walletPublicKey: card.card.wallets[0].publicKey, derivationPath: TANGEM_DERIVATION_PATH,
            });
            expect(card.card.wallets[0].publicKey).not.toBe(card.publicKey);
            expect(json).toMatchObject({ Account: card.address, SigningPubKey: card.publicKey });
            expect(singleSignatureValid(json)).toBe(true);
        },
    );

    it('secp256k1: a signature with s in the high half is made fully canonical', async () => {
        const card = mockTangemCard('high-s', { highS: true });
        const account = cardAccount(card);
        const { json } = await signWithCard({
            account, accounts: [account], cards: [card], transaction: accountSet(card.address),
        });

        // what the card gave is not canonical
        const [raw] = await card.sign({
            cardId: card.cardId, walletPublicKey: card.card.wallets[0].publicKey, hashes: [card.signedHashes[0]],
        }).then((response) => response.signatures);
        expect(BigInt(`0x${raw.slice(64)}`) > BigInt(`0x${'7F'.padEnd(64, 'F')}`)).toBe(true);

        expect(hasLowS(json.TxnSignature)).toBe(true);
        expect(singleSignatureValid(json)).toBe(true);
    });

    it('the card is the regular key of a read-only account: the Account stays, the card key signs', async () => {
        const card = mockTangemCard('regular-key');
        const account = readonlyAccount(OTHER, card);
        const { json, preferredSigner } = await signWithCard({
            account, accounts: [account, cardAccount(card)], cards: [card], transaction: accountSet(OTHER),
        });

        expect(preferredSigner?.address).toBe(card.address);
        expect(json).toMatchObject({ Account: OTHER, SigningPubKey: card.publicKey });
        expect(singleSignatureValid(json)).toBe(true);
    });

    it('with a service fee the card signs two hashes in one tap: the transaction and the fee payment', async () => {
        const card = mockTangemCard('service-fee');
        const account = cardAccount(card);
        const transaction = accountSet(card.address);
        transaction.ServiceFee = 8;
        const { json, fee } = await signWithCard({ account, accounts: [account], cards: [card], transaction });

        expect(card.signCalls).toHaveLength(1);
        expect(card.signCalls[0].hashes).toHaveLength(2);
        expect(singleSignatureValid(json)).toBe(true);

        const feeJson: any = AccountLib.binary.decode(fee.signedTransaction);
        expect(feeJson).toMatchObject({
            TransactionType: 'Payment', Account: card.address, Destination: AppConfig.feeAccount, Amount: '8',
            Sequence: 8, SigningPubKey: card.publicKey,
        });
        expect(singleSignatureValid(feeJson)).toBe(true);
        expect(fee).toMatchObject({ signMethod: AuthMethods.TANGEM, signerPubKey: card.publicKey });
    });
});

describe('a multi sign request signed with a card', () => {
    it.each(['secp256k1', 'ed25519'] as const)('%s: the card account signs as itself', async (curve) => {
        const card = mockTangemCard(`multi-${curve}`, { curve });
        const account = cardAccount(card);
        const { json, signed } = await signWithCard({
            account, accounts: [account], cards: [card], transaction: accountSet(OTHER), multiSign: true,
        });

        expect(json).toMatchObject({ Account: OTHER, SigningPubKey: '', Sequence: 7, Fee: '12' });
        expect(json.LastLedgerSequence).toBeUndefined();
        expect(json.Signers).toHaveLength(1);
        const { Signer } = json.Signers[0];
        expect(Signer).toMatchObject({ Account: card.address, SigningPubKey: card.publicKey });

        const data = AccountLib.binary.encodeForMultisigning(json, card.address);
        expect(card.signedHashes).toStrictEqual([curve === 'ed25519' ? data : sha512Half(data)]);
        expect(verify(data, Signer.TxnSignature, Signer.SigningPubKey)).toBe(true);
        expect(signed).toMatchObject({ signMethod: AuthMethods.TANGEM, signerPubKey: card.publicKey });
    });
});

describe('a Batch signed with a card', () => {
    const inner = (Account: string, Sequence: number) => ({
        RawTransaction: {
            TransactionType: 'AccountSet', Account, Fee: '0', Flags: 1073741824, SigningPubKey: '', Sequence,
        },
    });
    const batch = (innerAccount: string) =>
        new MixedBatch({
            TransactionType: 'Batch', Account: OTHER, Sequence: 7, Flags: 65536, Fee: '40',
            RawTransactions: [inner(OTHER, 8), inner(innerAccount, 3)],
        } as any);

    it.each(['secp256k1', 'ed25519'] as const)(
        '%s: an inner account adds its BatchSigner, and no signature of the Batch itself',
        async (curve) => {
            const card = mockTangemCard(`batch-${curve}`, { curve });
            const account = cardAccount(card);
            const transaction = batch(card.address);
            const { json } = await signWithCard({ account, accounts: [account], cards: [card], transaction });

            expect(json.Account).toBe(OTHER);
            expect(json.TxnSignature).toBeUndefined();
            expect(json.SigningPubKey).toBeUndefined();
            expect(json.BatchSigners).toHaveLength(1);
            const { BatchSigner } = json.BatchSigners[0];
            expect(BatchSigner).toMatchObject({ Account: card.address, SigningPubKey: card.publicKey });

            const data = AccountLib.utils.batchSignerSigningData(transaction.JsonForSigning as any, card.address);
            expect(card.signedHashes).toStrictEqual([curve === 'ed25519' ? data : sha512Half(data)]);
            expect(verify(data, BatchSigner.TxnSignature, BatchSigner.SigningPubKey)).toBe(true);
        },
    );

    it('an inner read-only account with the card as regular key: BatchSigner of that account, card key', async () => {
        const card = mockTangemCard('batch-regular-key');
        const innerAccount = String(AccountLib.derive.passphrase('xaman-test-tangem-inner-account').address);
        const account = readonlyAccount(innerAccount, card);
        const transaction = batch(innerAccount);
        const { json } = await signWithCard({
            account, accounts: [account, cardAccount(card)], cards: [card], transaction,
        });

        const { BatchSigner } = json.BatchSigners[0];
        expect(BatchSigner).toMatchObject({ Account: innerAccount, SigningPubKey: card.publicKey });
        const data = AccountLib.utils.batchSignerSigningData(transaction.JsonForSigning as any, innerAccount);
        expect(verify(data, BatchSigner.TxnSignature, BatchSigner.SigningPubKey)).toBe(true);
    });
});

describe('when the card does not give a usable signature', () => {
    it('a signature of another key: no signed transaction comes out', async () => {
        const card = mockTangemCard('expected');
        const other = mockTangemCard('held-to-the-phone');
        const account = cardAccount(card);
        // the answer has the right card id, but the signature is of another key
        jest.mocked(RNTangemSdk.sign).mockImplementation((async (options: any) => ({
            ...(await other.sign({ ...options, walletPublicKey: other.card.wallets[0].publicKey })),
            cardId: card.cardId,
        })) as any);
        const { signed, json } = await signWithCard({
            account, accounts: [account], cards: [card], transaction: accountSet(card.address),
        });

        expect(json).toBeUndefined();
        expect(signed).toMatchObject({ signedTransaction: '', id: '', signatureVerifies: false });
    });

    // issue 564: another card ends the card session. The app says which card it must be, with its own alert
    it('another card is held to the phone: no signature, the overlay closes, the right card is named', async () => {
        const card = mockTangemCard('expected-card');
        const other = mockTangemCard('another-card');
        const account = cardAccount(card);
        jest.mocked(RNTangemSdk.sign).mockImplementation(mockTangemSdkSign([card, other], other) as any);
        const { onSign, onDismissed } = await signWithCard({
            account, accounts: [account], cards: [card, other], transaction: accountSet(card.address),
        });

        // the SDK got no card id, so it did not start its own "wrong card" wait
        expect(other.signCalls).toHaveLength(1);
        expect(other.signCalls[0]).not.toHaveProperty('cardId');
        expect(other.signedHashes).toHaveLength(0);
        expect(onSign).not.toHaveBeenCalled();
        expect(onDismissed).toHaveBeenCalledTimes(1);
        expect(showTangemWrongCard).toHaveBeenCalledTimes(1);
        expect(showTangemWrongCard).toHaveBeenCalledWith(card.name);
        expect(LoggerService.recordError).not.toHaveBeenCalled();
    });

    it('a card with the same wallet key but another card id: its signature is not used', async () => {
        const card = mockTangemCard('expected-twin');
        const account = cardAccount(card);
        jest.mocked(RNTangemSdk.sign).mockImplementation((async (options: any) => ({
            ...(await card.sign(options)),
            cardId: 'CB0000000000000000',
        })) as any);
        const { onSign, onDismissed } = await signWithCard({
            account, accounts: [account], cards: [card], transaction: accountSet(card.address),
        });

        expect(onSign).not.toHaveBeenCalled();
        expect(onDismissed).toHaveBeenCalledTimes(1);
        expect(showTangemWrongCard).toHaveBeenCalledWith(card.name);
    });

    it('the native check of the card id answers "wrong card number": the same alert', async () => {
        const card = mockTangemCard('expected-native');
        const account = cardAccount(card);
        jest.mocked(RNTangemSdk.sign).mockRejectedValue(
            mockTangemSdkError(TANGEM_WRONG_CARD_NUMBER, 'wrong card'),
        );
        const { onSign } = await signWithCard({
            account, accounts: [account], cards: [card], transaction: accountSet(card.address),
        });

        expect(onSign).not.toHaveBeenCalled();
        expect(showTangemWrongCard).toHaveBeenCalledWith(card.name);
        expect(LoggerService.recordError).not.toHaveBeenCalled();
    });

    it('the user cancels at the card: the overlay closes without a result and without an error report', async () => {
        const card = mockTangemCard('cancelled');
        const account = cardAccount(card);
        jest.mocked(RNTangemSdk.sign).mockRejectedValue(new Error('The user cancelled the operation'));
        const { onSign, onDismissed } = await signWithCard({
            account, accounts: [account], cards: [card], transaction: accountSet(card.address),
        });

        expect(onSign).not.toHaveBeenCalled();
        expect(onDismissed).toHaveBeenCalledTimes(1);
        expect(LoggerService.recordError).not.toHaveBeenCalled();
    });

    it('the card fails: the error is recorded and nothing is signed', async () => {
        const card = mockTangemCard('failing');
        const account = cardAccount(card);
        jest.mocked(RNTangemSdk.sign).mockRejectedValue(new Error('Tag was lost'));
        const { onSign } = await signWithCard({
            account, accounts: [account], cards: [card], transaction: accountSet(card.address),
        });

        expect(onSign).not.toHaveBeenCalled();
        expect(LoggerService.recordError).toHaveBeenCalledWith(
            'Unexpected error in sign process [TANGEM]', expect.any(Error),
        );
    });
});

/* eslint-disable max-len */
describe('the checks of the vault before a signature is made (issue 627)', () => {
    const { createNetworkDefinitions, normalizeDefinitions } = require('@common/libs/ledger/utils/normalizeDefinitions');
    const realXrpl = require('@common/libs/ledger/utils/__tests__/fixtures/definitions/real-2026-12-04/xrpl-mainnet-2.json');
    const Vault = require('@common/libs/vault').default;
    const HASH = 'AB'.repeat(32);
    // the definitions of a node without one field of the request
    const without = (name: string) => {
        const data = normalizeDefinitions(realXrpl);
        data.FIELDS = data.FIELDS.filter(([field]: [string]) => field !== name);
        return createNetworkDefinitions(data);
    };
    // a JSON for signing that the signing library signs as a claim of a payment channel, in a transaction whose
    // own check is out: the check of the vault itself is what stops the signature
    const asClaim = (transaction: any) => {
        Object.defineProperty(transaction, 'JsonForSigning', { get: () => ({ channel: HASH, amount: '10' }) });
        transaction.assertSigningFields = jest.fn();
        return transaction;
    };
    const keyAccount = (signer: any): Model => ({
        address: String(signer.address), publicKey: String(signer.keypair.publicKey), label: 'key',
        accessLevel: AccessLevels.Full, encryptionLevel: EncryptionLevels.Passcode, flags: { disableMasterKey: false },
    });
    // a JSON for signing with a signature at its top, in a transaction whose own check is out: the check of
    // the vault itself is what stops the signature
    const withSignature = (transaction: any, name: 'TxnSignature' | 'Signers') => {
        const json = { ...transaction.JsonForSigning };
        const value = name === 'TxnSignature' ? 'ABCD'
            : [{ Signer: { Account: OTHER, SigningPubKey: '', TxnSignature: 'ABCD' } }];
        Object.defineProperty(transaction, 'JsonForSigning', { get: () => ({ ...json, [name]: value }) });
        transaction.assertSigningFields = jest.fn();
        return transaction;
    };
    const signedAsShown = () => require('@common/libs/ledger/utils/signedAsShown');
    const signWithKey = async (transaction: any, signer: any, multiSign = false) => {
        const account = keyAccount(signer);
        jest.mocked(AccountRepository.findOne).mockImplementation((() => account) as any);
        Vault.open.mockResolvedValue(signer.keypair.privateKey);
        const onSign = jest.fn();
        const overlay = new VaultOverlay({ account, transaction, multiSign, onSign, onDismissed: jest.fn() } as any);
        jest.spyOn(overlay, 'setState').mockImplementation((value: any, done?: any) => {
            Object.assign(overlay.state, value);
            if (typeof done === 'function') done();
        });
        overlay.setSigners();
        await (overlay as any).signWithPrivateKey(AuthMethods.PASSCODE, { encryptionKey: 'key' });
        await jest.advanceTimersByTimeAsync(3000);
        return onSign;
    };

    it('a card: a transaction that the bytes would not carry as shown is not given to the card', async () => {
        const card = mockTangemCard('secp');
        const account = cardAccount(card);
        jest.spyOn(NetworkService, 'getNetworkDefinitions').mockReturnValue(without('TickSize'));
        const lost = await signWithCard({
            account, accounts: [account], cards: [card], transaction: accountSet(card.address, { TickSize: 5 }),
        });
        expect(card.signCalls).toStrictEqual([]);
        expect(lost.onSign).not.toHaveBeenCalled();
        // with the full definitions the same transaction is signed
        jest.spyOn(NetworkService, 'getNetworkDefinitions').mockReturnValue(createNetworkDefinitions(realXrpl));
        const signed = await signWithCard({
            account, accounts: [account], cards: [card], transaction: accountSet(card.address, { TickSize: 5 }),
        });
        expect(card.signCalls).toHaveLength(1);
        expect(signed.onSign).toHaveBeenCalledTimes(1);
    });

    it('a card: a JSON that the library prepares as a claim is not given to the card when a transaction was reviewed', async () => {
        const card = mockTangemCard('secp');
        const account = cardAccount(card);
        const result = await signWithCard({
            account, accounts: [account], cards: [card], transaction: asClaim(accountSet(card.address)),
        });
        expect(card.signCalls).toStrictEqual([]);
        expect(result.onSign).not.toHaveBeenCalled();
    });

    it('a key: a transaction that the bytes would not carry as shown is not signed', async () => {
        const signer = AccountLib.derive.passphrase('xaman-test-vault-key-path');
        jest.spyOn(NetworkService, 'getNetworkDefinitions').mockReturnValue(without('TickSize'));
        expect(await signWithKey(accountSet(String(signer.address), { TickSize: 5 }), signer)).not.toHaveBeenCalled();
        jest.spyOn(NetworkService, 'getNetworkDefinitions').mockReturnValue(createNetworkDefinitions(realXrpl));
        const onSign = await signWithKey(accountSet(String(signer.address), { TickSize: 5 }), signer);
        expect(onSign).toHaveBeenCalledTimes(1);
        expect(AccountLib.binary.decode(onSign.mock.calls[0][0].signedTransaction)).toMatchObject({ TickSize: 5 });
    });

    it('a key: a signature that the library made as a claim is not given out when a transaction was reviewed', async () => {
        const signer = AccountLib.derive.passphrase('xaman-test-vault-key-path');
        const kind = jest.spyOn(require('@common/libs/ledger/utils/signedAsShown'), 'assertSignedKind');
        expect(await signWithKey(asClaim(accountSet(String(signer.address))), signer)).not.toHaveBeenCalled();
        // the library signed a claim, and the vault saw that
        expect(kind).toHaveBeenCalledWith(false, 'SignedPayChanAuth');
        expect(kind.mock.results[0].type).toBe('throw');
    });

    it.each(['TxnSignature', 'Signers'] as const)(
        'a card: bytes that do not start with the mark of a transaction are not given to the card (a JSON with %s)', async (name) => {
            const card = mockTangemCard('secp');
            const account = cardAccount(card);
            const bytes = jest.spyOn(signedAsShown(), 'assertSigningBytes');
            const result = await signWithCard({
                account, accounts: [account], cards: [card], transaction: withSignature(accountSet(card.address), name),
            });
            expect(card.signCalls).toStrictEqual([]);
            expect(result.onSign).not.toHaveBeenCalled();
            expect(bytes).toHaveBeenCalledTimes(1);
            expect(bytes.mock.calls[0][0]).toBe('transaction');
            expect(bytes.mock.results[0].type).toBe('throw');
        },
    );

    it('a card: each kind of thing that is signed has its own mark, and the vault looks at it', async () => {
        const card = mockTangemCard('secp');
        const account = cardAccount(card);
        const bytes = jest.spyOn(signedAsShown(), 'assertSigningBytes');
        const kindOf = async (request: Partial<Request>) => {
            bytes.mockClear();
            jest.mocked(RNTangemSdk.sign).mockReset();
            const result = await signWithCard({
                account, accounts: [account], cards: [card], transaction: accountSet(card.address), ...request,
            });
            expect(result.onSign).toHaveBeenCalledTimes(1);
            return bytes.mock.calls.map(([kind, message]) => [kind, String(message).slice(0, 8)]);
        };
        expect(await kindOf({})).toEqual([['transaction', '53545800']]);
        expect(await kindOf({ transaction: accountSet(OTHER), multiSign: true })).toEqual([['multiSign', '534D5400']]);
    });

    it('a key: multi sign: the signature that is given out is the signature of this signer over the bytes for this signer', async () => {
        const signer = AccountLib.derive.passphrase('xaman-test-vault-key-path');
        const bytes = jest.spyOn(signedAsShown(), 'assertSigningBytes');
        const onSign = await signWithKey(accountSet(OTHER), signer, true);
        expect(onSign).toHaveBeenCalledTimes(1);
        const json: any = AccountLib.binary.decode(onSign.mock.calls[0][0].signedTransaction);
        const data = AccountLib.binary.encodeForMultisigning(json, String(signer.address));
        expect(bytes).toHaveBeenCalledWith('multiSign', data);
        expect(verify(data, json.Signers[0].Signer.TxnSignature, json.Signers[0].Signer.SigningPubKey)).toBe(true);
        // single sign: the bytes of the transaction with their mark
        bytes.mockClear();
        const single = await signWithKey(accountSet(String(signer.address)), signer);
        const signed: any = AccountLib.binary.decode(single.mock.calls[0][0].signedTransaction);
        expect(bytes).toHaveBeenCalledWith('transaction', AccountLib.binary.encodeForSigning(signed));
    });

    it('multi sign: a request that has the signature of another signer is signed as before, with a key and with a card', async () => {
        const signer = AccountLib.derive.passphrase('xaman-test-vault-key-path');
        const other = AccountLib.derive.passphrase('xaman-test-vault-other-signer');
        const Signers = [{ Signer: { Account: String(other.address), SigningPubKey: String(other.keypair.publicKey), TxnSignature: 'ABCD' } }];
        const bytes = jest.spyOn(signedAsShown(), 'assertSigningBytes');
        // a key: the library puts the signature of this signer next to the other one, and that signature is checked
        const onSign = await signWithKey(accountSet(OTHER, { SigningPubKey: '', Signers }), signer, true);
        expect(onSign).toHaveBeenCalledTimes(1);
        const json: any = AccountLib.binary.decode(onSign.mock.calls[0][0].signedTransaction);
        expect(json.Signers.map((item: any) => item.Signer.Account).sort()).toEqual([String(signer.address), String(other.address)].sort());
        const own = json.Signers.find((item: any) => item.Signer.Account === signer.address).Signer;
        const data = AccountLib.binary.encodeForMultisigning(json, String(signer.address));
        expect(bytes).toHaveBeenCalledWith('multiSign', data);
        expect(verify(data, own.TxnSignature, own.SigningPubKey)).toBe(true);
        // a card: the card signs the bytes for this signer
        const card = mockTangemCard('secp');
        const account = cardAccount(card);
        const result = await signWithCard({
            account, accounts: [account], cards: [card], multiSign: true, transaction: accountSet(OTHER, { SigningPubKey: '', Signers }),
        });
        expect(result.onSign).toHaveBeenCalledTimes(1);
        const signed = result.json.Signers.find((item: any) => item.Signer.Account === card.address).Signer;
        expect(verify(AccountLib.binary.encodeForMultisigning(result.json, card.address), signed.TxnSignature, signed.SigningPubKey)).toBe(true);
        // issue 704: the signer of the request stays next to it, as with a key
        expect(result.json.Signers).toHaveLength(2);
        expect(result.json.Signers.map((item: any) => item.Signer)).toContainEqual(Signers[0].Signer);
    });

    // Issue 704: a card is a full multi signer. The request can have the signatures of the signers before
    // this one; the result has them and the signature of this signer, in the order of the ledger.
    describe('multi sign with the signatures of other signers in the request (issue 704)', () => {
        const idOf = (address: string) =>
            Buffer.from(AccountLib.libraries.rippleAddressCodec.decodeAccountID(address)).toString('hex');
        const byId = (left: string, right: string) => (idOf(left) < idOf(right) ? -1 : idOf(left) > idOf(right) ? 1 : 0);
        const others = ['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight']
            .map((name) => AccountLib.derive.passphrase(`xaman-test-vault-signer-${name}`))
            .sort((left, right) => byId(String(left.address), String(right.address)));
        // the Signers that these signers made for a transaction, each a real signature
        const signersOf = (json: Record<string, any>, signers: any[]) =>
            signers.map((signer) => (AccountLib.binary.decode(AccountLib.sign(
                { ...json, SigningPubKey: '' },
                AccountLib.derive.privatekey(String(signer.keypair.privateKey)).signAs(String(signer.address)),
            ).signedTransaction) as any).Signers[0]);
        const inLedgerOrder = (json: any) => json.Signers.every((item: any, index: number) =>
            index === 0 || byId(json.Signers[index - 1].Signer.Account, item.Signer.Account) < 0);
        const allValid = (json: any) => json.Signers.every(({ Signer }: any) =>
            verify(AccountLib.binary.encodeForMultisigning(json, Signer.Account), Signer.TxnSignature, Signer.SigningPubKey));
        const plain = { TransactionType: 'AccountSet', Account: OTHER, Sequence: 7, Fee: '12' };

        describe.each(['secp256k1', 'ed25519'] as const)('%s card', (curve) => {
            const card = mockTangemCard(`multi-signers-${curve}`, { curve });
            const lower = others.filter((signer) => byId(String(signer.address), card.address) < 0);
            const higher = others.filter((signer) => byId(String(signer.address), card.address) > 0);

            it('the test signers are on both sides of the card account', () => {
                expect(lower.length).toBeGreaterThan(0);
                expect(higher.length).toBeGreaterThan(0);
            });

            it.each([
                ['no signers', () => []],
                ['one signer with a lower account', () => lower.slice(0, 1)],
                ['one signer with a higher account', () => higher.slice(0, 1)],
                ['all signers with a lower account', () => lower],
                ['all signers with a higher account', () => higher],
            ])('%s: the result of the card is, byte for byte, the result of a key with the same key pair', async (_label, before) => {
                const Signers = signersOf(plain, before());
                const extra = Signers.length ? { SigningPubKey: '', Signers } : {};
                const account = cardAccount(card);
                const withCard = await signWithCard({
                    account, accounts: [account], cards: [card], multiSign: true, transaction: accountSet(OTHER, extra),
                });
                const withKey = await signWithKey(accountSet(OTHER, extra), card.keyAccount, true);

                expect(withCard.onSign).toHaveBeenCalledTimes(1);
                expect(withKey).toHaveBeenCalledTimes(1);
                const key = withKey.mock.calls[0][0];
                expect(withCard.signed.signedTransaction).toBe(key.signedTransaction);
                expect(withCard.signed.id).toBe(key.id);
                expect(withCard.signed.id).toBe(AccountLib.utils.computeBinaryTransactionHash(withCard.signed.signedTransaction));
                expect(withCard.signed.signers).toStrictEqual(key.signers);

                const { json } = withCard;
                expect(json.SigningPubKey).toBe('');
                expect(json.TxnSignature).toBeUndefined();
                expect(json.Signers).toHaveLength(before().length + 1);
                Signers.forEach((item: any) => expect(json.Signers).toContainEqual(item));
                expect(json.Signers.filter((item: any) => item.Signer.Account === card.address)).toHaveLength(1);
                expect(inLedgerOrder(json)).toBe(true);
                expect(allValid(json)).toBe(true);
                // the card signed the bytes for this signer, and nothing of the other signers
                const data = AccountLib.binary.encodeForMultisigning(json, card.address);
                expect(card.signedHashes.slice(-1)).toStrictEqual([curve === 'ed25519' ? data : sha512Half(data)]);
                expect(data).toBe(AccountLib.binary.encodeForMultisigning({ ...plain, SigningPubKey: '' }, card.address));
            });

            it('signers on both sides of this signer: it goes between them, with a card and with a key', async () => {
                const Signers = signersOf(plain, [lower[0], higher[0]]);
                const expected = [String(lower[0].address), card.address, String(higher[0].address)];
                const account = cardAccount(card);
                const { json, onSign, signed } = await signWithCard({
                    account, accounts: [account], cards: [card], multiSign: true,
                    transaction: accountSet(OTHER, { SigningPubKey: '', Signers }),
                });

                expect(onSign).toHaveBeenCalledTimes(1);
                expect(json.Signers.map((item: any) => item.Signer.Account)).toStrictEqual(expected);
                expect(allValid(json)).toBe(true);
                // a key with the same key pair: the same bytes
                const withKey = await signWithKey(accountSet(OTHER, { SigningPubKey: '', Signers }), card.keyAccount, true);
                expect(withKey).toHaveBeenCalledTimes(1);
                const key = withKey.mock.calls[0][0];
                expect(key.signedTransaction).toBe(signed.signedTransaction);
                expect(key.id).toBe(signed.id);
                expect(key.id).toBe(AccountLib.utils.computeBinaryTransactionHash(key.signedTransaction));
                expect(key.txJson.Signers.map((item: any) => item.Signer.Account)).toStrictEqual(expected);
                // before issue 704 a key gave this signer at the end (the signing library alone): not the
                // order of the ledger
                const before: any = AccountLib.binary.decode(AccountLib.sign(
                    { ...plain, SigningPubKey: '', Signers },
                    AccountLib.derive.privatekey(String(card.keyAccount.keypair.privateKey)).signAs(card.address),
                ).signedTransaction);
                expect(inLedgerOrder(before)).toBe(false);
                expect(json.Signers).toStrictEqual([...before.Signers].sort((left: any, right: any) =>
                    byId(left.Signer.Account, right.Signer.Account)));
            });

            it('the card is the regular key of the signer: the signers stay, the signer is that account', async () => {
                const member = String(AccountLib.derive.passphrase('xaman-test-vault-signer-member').address);
                const Signers = signersOf(plain, [others[0]]);
                const account = readonlyAccount(member, card);
                const { json, onSign, signed } = await signWithCard({
                    account, accounts: [account, cardAccount(card)], cards: [card], multiSign: true,
                    transaction: accountSet(OTHER, { SigningPubKey: '', Signers }),
                });

                expect(onSign).toHaveBeenCalledTimes(1);
                expect(json.Signers.map((item: any) => item.Signer.Account)).toStrictEqual(
                    [String(others[0].address), member].sort(byId),
                );
                expect(json.Signers.find((item: any) => item.Signer.Account === member).Signer.SigningPubKey).toBe(card.publicKey);
                expect(allValid(json)).toBe(true);
                expect(signed.signers).toStrictEqual([member]);
                // the same bytes as a key that is the regular key of that signer
                jest.mocked(AccountRepository.findOne).mockReset();
                Vault.open.mockResolvedValue(card.keyAccount.keypair.privateKey);
                const keyOfCard = keyAccount(card.keyAccount);
                jest.mocked(AccountRepository.findOne).mockImplementation(
                    ((query: any) => [account, keyOfCard].find((item) => item.address === query.address)) as any,
                );
                const keySign = jest.fn();
                const overlay = new VaultOverlay({
                    account, transaction: accountSet(OTHER, { SigningPubKey: '', Signers }), multiSign: true,
                    onSign: keySign, onDismissed: jest.fn(),
                } as any);
                jest.spyOn(overlay, 'setState').mockImplementation((value: any, done?: any) => {
                    Object.assign(overlay.state, value);
                    if (typeof done === 'function') done();
                });
                overlay.setSigners();
                await (overlay as any).signWithPrivateKey(AuthMethods.PASSCODE, { encryptionKey: 'key' });
                await jest.advanceTimersByTimeAsync(3000);
                expect(keySign).toHaveBeenCalledTimes(1);
                expect(signed.signedTransaction).toBe(keySign.mock.calls[0][0].signedTransaction);
            });

            it('the request has an entry of this signer already: one entry for this signer, card and key', async () => {
                const other = signersOf(plain, [lower[0]])[0];
                const Signers = [{ Signer: { Account: card.address, SigningPubKey: '', TxnSignature: '' } }, other];
                const account = cardAccount(card);
                const { json, onSign, signed } = await signWithCard({
                    account, accounts: [account], cards: [card], multiSign: true,
                    transaction: accountSet(OTHER, { SigningPubKey: '', Signers }),
                });
                const withKey = await signWithKey(accountSet(OTHER, { SigningPubKey: '', Signers }), card.keyAccount, true);

                expect(onSign).toHaveBeenCalledTimes(1);
                expect(withKey).toHaveBeenCalledTimes(1);
                expect(json.Signers.map((item: any) => item.Signer.Account)).toStrictEqual(
                    [String(lower[0].address), card.address],
                );
                expect(json.Signers).toContainEqual(other);
                expect(allValid(json)).toBe(true);
                expect(withKey.mock.calls[0][0].signedTransaction).toBe(signed.signedTransaction);
            });

            it('a Batch for one of several signers: the signers and the inner signatures of the request stay', async () => {
                const inner = (Account: string, Sequence: number) => ({
                    RawTransaction: { TransactionType: 'AccountSet', Account, Fee: '0', Flags: 1073741824, SigningPubKey: '', Sequence },
                });
                const innerSigner = AccountLib.derive.passphrase('xaman-test-vault-batch-inner');
                const batchJson = {
                    TransactionType: 'Batch', Account: OTHER, Sequence: 7, Flags: 65536, Fee: '40',
                    RawTransactions: [inner(OTHER, 8), inner(String(innerSigner.address), 3)],
                };
                const BatchSigners = [AccountLib.signInnerBatch(batchJson as any, innerSigner as any)];
                const Signers = signersOf({ ...batchJson, BatchSigners }, lower.slice(0, 1));
                const batch = () => new MixedBatch({ ...batchJson, BatchSigners, SigningPubKey: '', Signers } as any);
                const account = cardAccount(card);
                const { json, onSign, signed } = await signWithCard({
                    account, accounts: [account], cards: [card], multiSign: true, transaction: batch(),
                });
                const withKey = await signWithKey(batch(), card.keyAccount, true);

                expect(onSign).toHaveBeenCalledTimes(1);
                expect(withKey).toHaveBeenCalledTimes(1);
                expect(signed.signedTransaction).toBe(withKey.mock.calls[0][0].signedTransaction);
                expect(json.Signers).toHaveLength(2);
                expect(json.BatchSigners).toStrictEqual(BatchSigners);
                expect(json.SigningPubKey).toBe('');
                expect(inLedgerOrder(json)).toBe(true);
                expect(allValid(json)).toBe(true);
            });
        });

        it('a card: a transaction that is not the one that the card signed is not given out', async () => {
            const card = mockTangemCard('multi-signers-changed');
            const account = cardAccount(card);
            const Signers = signersOf(plain, [others[0]]);
            const real = AccountLib.utils.encodeTransaction;
            // the bytes of the result are made of another transaction than the bytes that the card signed
            const encode = jest.spyOn(AccountLib.utils, 'encodeTransaction').mockImplementation(((json: any, signAs: any, ...rest: any[]) =>
                (real as any)(signAs === undefined && json?.Signers?.length === 2 ? { ...json, Sequence: json.Sequence + 1 } : json, signAs, ...rest)) as any);
            const changed = await signWithCard({
                account, accounts: [account], cards: [card], multiSign: true,
                transaction: accountSet(OTHER, { SigningPubKey: '', Signers }),
            });
            expect(card.signCalls).toHaveLength(1);
            expect(changed.signed?.signedTransaction).toBeFalsy();
            encode.mockRestore();
            jest.mocked(RNTangemSdk.sign).mockReset();
            const good = await signWithCard({
                account, accounts: [account], cards: [card], multiSign: true,
                transaction: accountSet(OTHER, { SigningPubKey: '', Signers }),
            });
            expect(good.json.Signers).toHaveLength(2);
        });

        it('a key: with signers in the request, a transaction that is not the one that was signed is not given out', async () => {
            const signer = AccountLib.derive.passphrase('xaman-test-vault-key-path');
            const Signers = signersOf(plain, [others[0], others[1]]);
            const real = AccountLib.sign;
            // the library gives a transaction back that is not the one that its signature is over
            const sign = jest.spyOn(AccountLib, 'sign').mockImplementation(((...args: any[]) => {
                const result: any = (real as any)(...args);
                const json: any = AccountLib.binary.decode(result.signedTransaction);
                return { ...result, signedTransaction: AccountLib.binary.encode({ ...json, Sequence: json.Sequence + 1 }) };
            }) as any);
            expect(await signWithKey(accountSet(OTHER, { SigningPubKey: '', Signers }), signer, true)).not.toHaveBeenCalled();
            expect(sign).toHaveBeenCalledTimes(1);
            // the library got the transaction without the signers of the request
            expect((sign.mock.calls[0][0] as any).Signers).toBeUndefined();
            sign.mockRestore();
            const onSign = await signWithKey(accountSet(OTHER, { SigningPubKey: '', Signers }), signer, true);
            expect(onSign).toHaveBeenCalledTimes(1);
            const json: any = AccountLib.binary.decode(onSign.mock.calls[0][0].signedTransaction);
            expect(json.Signers).toHaveLength(3);
            expect(inLedgerOrder(json)).toBe(true);
            expect(allValid(json)).toBe(true);
        });

        it('a key: a request with signers is still refused when a field would not be signed as shown', async () => {
            const signer = AccountLib.derive.passphrase('xaman-test-vault-key-path');
            const Signers = signersOf(plain, [others[0]]);
            jest.spyOn(NetworkService, 'getNetworkDefinitions').mockReturnValue(without('TickSize'));
            expect(await signWithKey(accountSet(OTHER, { TickSize: 5, SigningPubKey: '', Signers }), signer, true))
                .not.toHaveBeenCalled();
            // and a single signature request with signers stays refused
            jest.spyOn(NetworkService, 'getNetworkDefinitions').mockReturnValue(createNetworkDefinitions(realXrpl));
            expect(await signWithKey(accountSet(String(signer.address), { Signers }), signer)).not.toHaveBeenCalled();
        });

        // issue 733
        describe('entries of the request in other forms', () => {
            const { classicAddressToXAddress } = AccountLib.libraries.rippleAddressCodec;
            const card = mockTangemCard('multi-signers-forms');
            const lower = others.filter((signer) => byId(String(signer.address), card.address) < 0);
            const higher = others.filter((signer) => byId(String(signer.address), card.address) > 0);
            const both = async (Signers: any[]) => {
                const account = cardAccount(card);
                jest.mocked(RNTangemSdk.sign).mockReset();
                const withCard = await signWithCard({
                    account, accounts: [account], cards: [card], multiSign: true,
                    transaction: accountSet(OTHER, { SigningPubKey: '', Signers }),
                });
                const withKey = await signWithKey(accountSet(OTHER, { SigningPubKey: '', Signers }), card.keyAccount, true);
                return { withCard, key: withKey.mock.calls[0]?.[0] };
            };

            it('an X-address without a tag: the entry stays with the classic address, for a card and for a key', async () => {
                const [below, above] = signersOf(plain, [lower[0], higher[0]]);
                const asX = { Signer: { ...below.Signer, Account: classicAddressToXAddress(below.Signer.Account, false, false) } };
                const { withCard, key } = await both([above, asX]);

                expect(withCard.onSign).toHaveBeenCalledTimes(1);
                expect(withCard.json.Signers.map((item: any) => item.Signer.Account)).toStrictEqual(
                    [String(lower[0].address), card.address, String(higher[0].address)],
                );
                expect(allValid(withCard.json)).toBe(true);
                expect(key.signedTransaction).toBe(withCard.signed.signedTransaction);
            });

            it('an entry with an X-address with a tag is left out; the signature of this signer is made', async () => {
                const [below, above] = signersOf(plain, [lower[0], higher[0]]);
                const tagged = { Signer: { ...above.Signer, Account: classicAddressToXAddress(above.Signer.Account, 3, false) } };
                const { withCard, key } = await both([below, tagged]);

                expect(withCard.onSign).toHaveBeenCalledTimes(1);
                expect(withCard.json.Signers.map((item: any) => item.Signer.Account)).toStrictEqual(
                    [String(lower[0].address), card.address],
                );
                expect(allValid(withCard.json)).toBe(true);
                expect(key.signedTransaction).toBe(withCard.signed.signedTransaction);
            });

            it('more names in an entry than the account, the key and the signature: not in the result', async () => {
                const [below] = signersOf(plain, [lower[0]]);
                const { withCard, key } = await both([{ Signer: { ...below.Signer, WalletLocator: 'AB'.repeat(32) } }]);

                expect(withCard.onSign).toHaveBeenCalledTimes(1);
                expect(withCard.json.Signers).toHaveLength(2);
                expect(withCard.json.Signers).toContainEqual(below);
                expect(key.signedTransaction).toBe(withCard.signed.signedTransaction);
            });
        });

        it('a card: a request with signers is still refused when a field would not be signed as shown', async () => {
            const card = mockTangemCard('multi-signers-refused');
            const account = cardAccount(card);
            const Signers = signersOf(plain, [others[0]]);
            jest.spyOn(NetworkService, 'getNetworkDefinitions').mockReturnValue(without('TickSize'));
            const lost = await signWithCard({
                account, accounts: [account], cards: [card], multiSign: true,
                transaction: accountSet(OTHER, { TickSize: 5, SigningPubKey: '', Signers }),
            });
            expect(card.signCalls).toStrictEqual([]);
            expect(lost.onSign).not.toHaveBeenCalled();
            // and a single signature request with signers stays refused
            jest.spyOn(NetworkService, 'getNetworkDefinitions').mockReturnValue(createNetworkDefinitions(realXrpl));
            const single = await signWithCard({
                account, accounts: [account], cards: [card],
                transaction: accountSet(card.address, { Signers }),
            });
            expect(card.signCalls).toStrictEqual([]);
            expect(single.onSign).not.toHaveBeenCalled();
        });
    });

    it.each([false, true])('a key: a signature that is not a signature over those bytes is not given out (multi sign: %s)', async (multiSign) => {
        const signer = AccountLib.derive.passphrase('xaman-test-vault-key-path');
        const real = AccountLib.sign;
        // the library gives a transaction back that is not the one that its signature is over
        const sign = jest.spyOn(AccountLib, 'sign').mockImplementation(((...args: any[]) => {
            const result: any = (real as any)(...args);
            const json: any = AccountLib.binary.decode(result.signedTransaction);
            return { ...result, signedTransaction: AccountLib.binary.encode({ ...json, Sequence: json.Sequence + 1 }) };
        }) as any);
        const address = multiSign ? OTHER : String(signer.address);
        expect(await signWithKey(accountSet(address), signer, multiSign)).not.toHaveBeenCalled();
        expect(sign).toHaveBeenCalledTimes(1);
        sign.mockRestore();
        expect(await signWithKey(accountSet(address), signer, multiSign)).toHaveBeenCalledTimes(1);
    });

    describe('a name for which the node gives other details than the app has', () => {
        const { withBuiltInFlagNames } = require('@common/libs/ledger/utils/checkDefinitions');
        // the definitions as the app prepares them, with one known field in another place
        const moved = (name: string) => {
            const data = normalizeDefinitions(realXrpl);
            data.FIELDS.find(([field]: [string]) => field === name)[1].nth = 250;
            return createNetworkDefinitions(withBuiltInFlagNames(data, 'xrpl'));
        };
        // two known transaction types with the code of the other one
        const swapped = () => {
            const data = normalizeDefinitions(realXrpl);
            const types = data.TRANSACTION_TYPES;
            [types.AccountSet, types.TrustSet] = [types.TrustSet, types.AccountSet];
            return createNetworkDefinitions(withBuiltInFlagNames(data, 'xrpl'));
        };
        // the user said yes to the question for the names of that moment
        const confirmed = (transaction: any) => {
            transaction.confirmOtherNodeDetails(transaction.namesWithOtherNodeDetails());
            return transaction;
        };

        it('a key: signed only after the user confirmed the names (single and multi sign)', async () => {
            jest.spyOn(NetworkService, 'getNetworkDefinitions').mockReturnValue(moved('TickSize'));
            const signer = AccountLib.derive.passphrase('xaman-test-vault-key-path');
            const own = String(signer.address);
            expect(accountSet(own, { TickSize: 5 }).namesWithOtherNodeDetails()).toEqual(['TickSize']);
            expect(await signWithKey(accountSet(own, { TickSize: 5 }), signer)).not.toHaveBeenCalled();
            expect(await signWithKey(confirmed(accountSet(own, { TickSize: 5 })), signer)).toHaveBeenCalledTimes(1);
            expect(await signWithKey(accountSet(OTHER, { TickSize: 5 }), signer, true)).not.toHaveBeenCalled();
            expect(await signWithKey(confirmed(accountSet(OTHER, { TickSize: 5 })), signer, true)).toHaveBeenCalledTimes(1);
            // a transaction that does not use the name is signed without a question
            expect(await signWithKey(accountSet(own), signer)).toHaveBeenCalledTimes(1);
        });

        it('a card: nothing is given to the card before the user confirmed the names (single and multi sign)', async () => {
            jest.spyOn(NetworkService, 'getNetworkDefinitions').mockReturnValue(swapped());
            const card = mockTangemCard('secp');
            const account = cardAccount(card);
            expect(accountSet(card.address).namesWithOtherNodeDetails()).toEqual(['AccountSet']);
            for (const multiSign of [false, true]) {
                card.signCalls.length = 0;
                jest.mocked(RNTangemSdk.sign).mockReset();
                const address = multiSign ? OTHER : card.address;
                const open = await signWithCard({
                    account, accounts: [account], cards: [card], multiSign, transaction: accountSet(address, { TickSize: 5 }),
                });
                expect([multiSign, card.signCalls]).toStrictEqual([multiSign, []]);
                expect(open.onSign).not.toHaveBeenCalled();
                jest.mocked(RNTangemSdk.sign).mockReset();
                const done = await signWithCard({
                    account, accounts: [account], cards: [card], multiSign,
                    transaction: confirmed(accountSet(address, { TickSize: 5 })),
                });
                expect(card.signCalls).toHaveLength(1);
                expect(done.onSign).toHaveBeenCalledTimes(1);
            }
        });

        it('a key: the fields that are added before the signature are in the list that the user confirms', async () => {
            // the request has no LastLedgerSequence: the vault adds it before the signature
            jest.spyOn(NetworkService, 'getNetworkDefinitions').mockReturnValue(moved('LastLedgerSequence'));
            const signer = AccountLib.derive.passphrase('xaman-test-vault-key-path');
            const make = () => accountSet(String(signer.address));
            expect(make().JsonForSigning).not.toHaveProperty('LastLedgerSequence');
            expect(make().namesWithOtherNodeDetails()).toEqual(['LastLedgerSequence']);
            expect(await signWithKey(make(), signer)).not.toHaveBeenCalled();
            const onSign = await signWithKey(confirmed(make()), signer);
            expect(onSign).toHaveBeenCalledTimes(1);
            const json: any = AccountLib.binary.decode(onSign.mock.calls[0][0].signedTransaction, moved('LastLedgerSequence'));
            expect(json.LastLedgerSequence).toBeGreaterThan(1000);
        });

        it('the payment of the service fee: a name that only that payment uses is in the list, and must be confirmed too', async () => {
            // the fee payment has an InvoiceID, the transaction does not
            jest.spyOn(NetworkService, 'getNetworkDefinitions').mockReturnValue(moved('InvoiceID'));
            const card = mockTangemCard('service-fee');
            const account = cardAccount(card);
            const make = () => { const transaction = accountSet(card.address); transaction.ServiceFee = 8; return transaction; };
            expect(accountSet(card.address).namesWithOtherNodeDetails()).toEqual([]);
            expect(make().namesWithOtherNodeDetails()).toEqual(['InvoiceID']);
            const open = await signWithCard({ account, accounts: [account], cards: [card], transaction: make() });
            expect(card.signCalls).toStrictEqual([]);
            expect(open.onSign).not.toHaveBeenCalled();
            // confirmed before the fee was known: the fee payment is not signed, and so nothing is
            const early = confirmed(accountSet(card.address));
            early.ServiceFee = 8;
            jest.mocked(RNTangemSdk.sign).mockReset();
            const half = await signWithCard({ account, accounts: [account], cards: [card], transaction: early });
            expect(card.signCalls).toStrictEqual([]);
            expect(half.onSign).not.toHaveBeenCalled();
            // confirmed with the fee: the transaction and the fee payment are signed
            jest.mocked(RNTangemSdk.sign).mockReset();
            const done = await signWithCard({ account, accounts: [account], cards: [card], transaction: confirmed(make()) });
            expect(card.signCalls).toHaveLength(1);
            expect(card.signCalls[0].hashes).toHaveLength(2);
            expect(done.onSign).toHaveBeenCalledTimes(1);
            // with a key
            const preSubmit = (NetworkService as any).preSubmitTx;
            (NetworkService as any).preSubmitTx = jest.fn();
            const signer = AccountLib.derive.passphrase('xaman-test-vault-key-path');
            const keyTx = (ok: boolean) => {
                const transaction = accountSet(String(signer.address));
                transaction.ServiceFee = 8;
                return ok ? confirmed(transaction) : transaction;
            };
            expect(await signWithKey(keyTx(false), signer)).not.toHaveBeenCalled();
            expect((NetworkService as any).preSubmitTx).not.toHaveBeenCalled();
            expect(await signWithKey(keyTx(true), signer)).toHaveBeenCalledTimes(1);
            expect((NetworkService as any).preSubmitTx).toHaveBeenCalledTimes(1);
            (NetworkService as any).preSubmitTx = preSubmit;
        });
    });

    it('a key: a signature of another key is not given out as the signature of this key', async () => {
        const signer = AccountLib.derive.passphrase('xaman-test-vault-key-path');
        const other = AccountLib.derive.passphrase('xaman-test-vault-other-signer');
        const real = AccountLib.sign;
        // the library gives a transaction back with a good signature of another key
        const sign = jest.spyOn(AccountLib, 'sign').mockImplementation(((json: any, _key: any, ...rest: any[]) =>
            (real as any)(json, other, ...rest)) as any);
        expect(await signWithKey(accountSet(String(signer.address)), signer)).not.toHaveBeenCalled();
        expect(sign).toHaveBeenCalledTimes(1);
        const made: any = AccountLib.binary.decode((sign.mock.results[0].value as any).signedTransaction);
        expect(verify(AccountLib.binary.encodeForSigning(made), made.TxnSignature, made.SigningPubKey)).toBe(true);
        expect(made.SigningPubKey).toBe(other.keypair.publicKey);
    });
});
