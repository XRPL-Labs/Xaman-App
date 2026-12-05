/* eslint-disable max-len */
import fs from 'fs';
import path from 'path';
import { binary, derive, libraries, nativeAsset, rawSigning, sign, utils, XrplDefinitions } from 'xrpl-accountlib';

import NetworkService from '@services/NetworkService';
import { Navigator } from '@common/helpers/navigator';
import { TransactionFactory } from '@common/libs/ledger/factory';
import { MixingTypes } from '@common/libs/ledger/mixin/types';
import { PseudoTransactionTypes } from '@common/libs/ledger/types/enums';

import { createNetworkDefinitions, NetworkDefinitions, normalizeDefinitions } from '../normalizeDefinitions';
import {
    assertSignedAsShown, assertSignedKind, assertSigningBytes, compareWithBytes, nameForText, namesWithOtherDetails,
    notSignedAsShown, notSignedAsShownText, otherNodeDetailsText, shortList, SIGNING_PREFIX, signingKind, UnknownRequestNames,
} from '../signedAsShown';
import { DefinitionsCheck, withBuiltInFlagNames } from '../checkDefinitions';
import * as NativeTransactions from '@common/libs/ledger/transactions/genuine';
import LoggerService from '@services/LoggerService';
import LedgerService from '@services/LedgerService';

import realXrpl from './fixtures/definitions/real-2026-12-04/xrpl-mainnet-2.json';
import realXahau from './fixtures/definitions/real-2026-12-04/xahau-mainnet.json';

jest.mock('@services/NetworkService', () => ({
    __esModule: true,
    default: {
        getNetworkDefinitions: jest.fn(), getRawNetworkDefinitions: jest.fn(), getNativeAsset: jest.fn(() => 'XRP'),
        getNetworkId: () => 0, getNetwork: () => ({ id: 'signed-as-shown' }), hasRejectedDefinitions: () => false,
    },
}));
jest.mock('@common/helpers/navigator', () => ({ Navigator: { showOverlay: jest.fn(), showAlertModal: jest.fn() } }));

const signer = derive.passphrase('Signed as shown regression, offline and unfunded');
const A = signer.address as string;
const B = 'rQQQrUdN1cLdNmxH4dHfKgmX5P4kf3ZrM';
const C = 'rf1BiGeXwwQoi8Z2ueFYTEXSwuJYfV2Jpn';
const HASH = 'ab'.repeat(32);
const xAddress = (address: string, tag: number | false) =>
    libraries.rippleAddressCodec.classicAddressToXAddress(address, tag, false);
const xrpl = createNetworkDefinitions(realXrpl, 'XRP');
const xahau = createNetworkDefinitions(realXahau, 'XAH');
const common = { Account: A, Fee: '12', Sequence: 7, SigningPubKey: signer.keypair.publicKey, LastLedgerSequence: 99 };
const usd = (value: string, issuer = C) => ({ currency: 'USD', issuer, value });

// a table of a node, made by the test from the real one
const tableWith = (source: any, change: (data: ReturnType<typeof normalizeDefinitions>) => void): NetworkDefinitions => {
    const data = normalizeDefinitions(source);
    change(data);
    return createNetworkDefinitions(data);
};
const without = (source: any, ...names: string[]) => tableWith(source, (data) => {
    data.FIELDS = data.FIELDS.filter(([name]) => !names.includes(String(name)));
});

// transactions as sign requests and the app give them, with the forms that the codec gives back in another way
const XRPL_REQUESTS: Record<string, Record<string, any>> = {
    'Payment, XRP, tags, memo in lower case hex': {
        ...common, TransactionType: 'Payment', Destination: B, Amount: '1000000', SourceTag: 1, DestinationTag: 4294967295,
        InvoiceID: HASH, Flags: 2147483648, Memos: [{ Memo: { MemoType: '746578742f706c61696e', MemoData: 'cafe' } }],
    },
    'Payment, issued amounts, SendMax, DeliverMin, Paths with type keys': {
        ...common, TransactionType: 'Payment', Destination: B, Amount: usd('1.50'), SendMax: '2000000',
        DeliverMin: usd('1', B), Flags: 131072,
        Paths: [[{ account: C, type: 1, type_hex: '0000000000000001' }, { currency: 'USD', issuer: C, type: 48 }]],
    },
    'Payment, X-address with a tag as Destination': {
        ...common, TransactionType: 'Payment', Destination: xAddress(B, 12345), Amount: '1',
    },
    'Payment, X-address without a tag as Account': {
        ...common, Account: xAddress(A, false), TransactionType: 'Payment', Destination: B, Amount: '1',
    },
    'Payment, not prepared yet (no Sequence, Fee, key)': { TransactionType: 'Payment', Destination: B, Amount: '1' },
    'TrustSet': { ...common, TransactionType: 'TrustSet', LimitAmount: usd('1000000000'), QualityIn: 1, Flags: 131072 },
    'OfferCreate': { ...common, TransactionType: 'OfferCreate', TakerGets: '1000', TakerPays: usd('0.000001'), Expiration: 800000000 },
    'OfferCancel': { ...common, TransactionType: 'OfferCancel', OfferSequence: 7 },
    'XChainClaim, 64-bit value as short hex text': {
        ...common, TransactionType: 'XChainClaim', XChainClaimID: '13f', Destination: B, Amount: '10',
        XChainBridge: { LockingChainDoor: B, LockingChainIssue: { currency: 'XRP' }, IssuingChainDoor: C, IssuingChainIssue: { currency: 'XRP' } },
    },
    'Payment, standard currency as 40 hex, X-address as issuer': {
        ...common, TransactionType: 'Payment', Destination: B,
        Amount: { currency: '0000000000000000000000005553440000000000', issuer: xAddress(C, false), value: '1' },
        SendMax: { currency: '0000000000000000000000005553440000000000', issuer: C, value: '2' },
        Paths: [[{ currency: '0000000000000000000000005553440000000000', issuer: C }]],
    },
    'AccountSet': { ...common, TransactionType: 'AccountSet', SetFlag: 4, Domain: '78616d616e2e617070', TickSize: 5 },
    'SetRegularKey': { ...common, TransactionType: 'SetRegularKey', RegularKey: B },
    'SignerListSet': {
        ...common, TransactionType: 'SignerListSet', SignerQuorum: 2,
        SignerEntries: [{ SignerEntry: { Account: B, SignerWeight: 1 } }, { SignerEntry: { Account: C, SignerWeight: 1 } }],
    },
    'EscrowCreate': {
        ...common, TransactionType: 'EscrowCreate', Destination: B, Amount: '10', CancelAfter: 800000002, FinishAfter: 800000001,
        Condition: 'a0258020e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855810100',
    },
    'CheckCreate': { ...common, TransactionType: 'CheckCreate', Destination: B, SendMax: usd('100'), InvoiceID: HASH.toUpperCase() },
    'NFTokenMint': { ...common, TransactionType: 'NFTokenMint', NFTokenTaxon: 0, TransferFee: 314, URI: '697066733a2f2f', Flags: 8 },
    'NFTokenCreateOffer': { ...common, TransactionType: 'NFTokenCreateOffer', NFTokenID: HASH, Amount: '0', Flags: 1, Destination: B },
    'NFTokenCancelOffer, list of hashes': { ...common, TransactionType: 'NFTokenCancelOffer', NFTokenOffers: [HASH, HASH.toUpperCase()] },
    'MPTokenIssuanceCreate, 64-bit number as decimal text': {
        ...common, TransactionType: 'MPTokenIssuanceCreate', MaximumAmount: '100000', AssetScale: 2, TransferFee: 10, MPTokenMetadata: 'abcd',
    },
    'OracleSet, 64-bit number as a number': {
        ...common, TransactionType: 'OracleSet', OracleDocumentID: 1, LastUpdateTime: 800000000, Provider: 'cafe', AssetClass: 'beef',
        PriceDataSeries: [{ PriceData: { BaseAsset: 'XRP', QuoteAsset: 'USD', AssetPrice: 740, Scale: 3 } }],
    },
    'AMMDeposit, assets': {
        ...common, TransactionType: 'AMMDeposit', Asset: { currency: 'XRP' }, Asset2: { currency: 'USD', issuer: C }, Amount: '1000', Flags: 524288,
    },
    'DelegateSet, permission as a number': {
        ...common, TransactionType: 'DelegateSet', Authorize: B, Permissions: [{ Permission: { PermissionValue: 62 } }, { Permission: { PermissionValue: 'TrustSet' } }],
    },
    'Batch, inner transactions': {
        ...common, TransactionType: 'Batch', Flags: 65536,
        RawTransactions: [
            { RawTransaction: { TransactionType: 'Payment', Account: A, Destination: B, Amount: '1', DestinationTag: 5, Fee: '0', Flags: 1073741824, SigningPubKey: '', Sequence: 8 } },
            { RawTransaction: { TransactionType: 'OfferCreate', Account: B, TakerGets: '1', TakerPays: usd('1'), Fee: '0', Flags: 1073741824, SigningPubKey: '', Sequence: 3 } },
        ],
    },
    'no transaction type (a pseudo transaction)': { Account: A },
};
// a transaction with its signatures: what the app gives out, not what a request is
const MULTI_SIGNED = {
    ...common, TransactionType: 'Payment', Destination: B, Amount: '1', SigningPubKey: '',
    Signers: [{ Signer: { Account: B, SigningPubKey: signer.keypair.publicKey, TxnSignature: 'abcdef' } }],
};
const XAHAU_REQUESTS: Record<string, Record<string, any>> = {
    'Payment with NetworkID and hook parameters': {
        ...common, TransactionType: 'Payment', NetworkID: 21337, Destination: B, Amount: '1', OperationLimit: 21337,
        HookParameters: [{ HookParameter: { HookParameterName: 'cafe', HookParameterValue: 'beef' } }],
    },
    'Remit': {
        ...common, TransactionType: 'Remit', NetworkID: 21337, Destination: B,
        Amounts: [{ AmountEntry: { Amount: '1000' } }, { AmountEntry: { Amount: usd('2') } }], URITokenIDs: [HASH], Blob: 'cafe',
    },
    'URITokenMint': { ...common, TransactionType: 'URITokenMint', NetworkID: 21337, URI: '697066733a2f2f', Flags: 1, Amount: '10', Destination: B },
    'SetHook': {
        ...common, TransactionType: 'SetHook', NetworkID: 21337,
        Hooks: [{ Hook: { HookHash: HASH, HookNamespace: HASH, HookOn: HASH, Flags: 1, HookParameters: [{ HookParameter: { HookParameterName: 'ab' } }] } }],
    },
    'Invoke': { ...common, TransactionType: 'Invoke', NetworkID: 21337, Destination: B, Blob: 'cafe', InvoiceID: HASH },
    'ClaimReward': { ...common, TransactionType: 'ClaimReward', NetworkID: 21337, Issuer: B, Flags: 1 },
};

beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(NetworkService.getNetworkDefinitions).mockReturnValue(xrpl);
    UnknownRequestNames.mode = 'asBefore';
    DefinitionsCheck.mode = 'warn';
});

describe('the transaction that is shown is the transaction that is signed', () => {
    describe('no real request is refused', () => {
        it.each(Object.entries(XRPL_REQUESTS))('XRP Ledger: %s', (_name, json) => {
            const before = JSON.stringify(json);
            expect(notSignedAsShown(json, xrpl)).toEqual([]);
            expect(() => assertSignedAsShown(json, xrpl)).not.toThrow();
            expect(JSON.stringify(json)).toBe(before);
        });

        it.each(Object.entries(XAHAU_REQUESTS))('Xahau: %s', (_name, json) => {
            expect(notSignedAsShown(json, xahau)).toEqual([]);
        });

        it('a signed transaction, read back, is as shown (the signature and the key are fields too)', () => {
            const json = { ...XRPL_REQUESTS.TrustSet };
            const signed = sign(json, signer, xrpl);
            expect(notSignedAsShown(binary.decode(signed.signedTransaction, xrpl), xrpl)).toEqual([]);
        });

        // every transaction of the fixtures of the transaction classes, on both real tables
        const root = path.resolve(__dirname, '../../transactions');
        const fixtures = ['genuine', 'pseudo', 'fallback'].flatMap((folder) =>
            fs.readdirSync(`${root}/${folder}/__tests__/fixtures`).filter((file) => file.endsWith('.json'))
                .map((file) => `${root}/${folder}/__tests__/fixtures/${file}`));
        const transactions = fixtures.flatMap((file) => {
            const content = JSON.parse(fs.readFileSync(file, 'utf8'));
            const entries: [string, any][] = content.tx ? [['', content]] : Object.entries(content);
            return entries.filter(([, entry]) => entry?.tx && typeof entry.tx === 'object')
                .map(([name, entry]) => [`${path.basename(file, '.json')} ${name}`.trim(), entry.tx] as [string, any]);
        });
        // the names of a JSON, at every depth of objects of fields, that the table does not have in the bytes
        const notFields = (json: Record<string, any>, definitions: XrplDefinitions, prefix = ''): string[] =>
            Object.entries(json).flatMap(([name, value]) => {
                const field = (definitions.field as any)[name];
                if (value === undefined || (!prefix && name === 'hash' && !field?.isSerialized)) return [];
                if (!field?.isSerialized) return [`${prefix}${name}`];
                if (field.type.name === 'STObject') return notFields(value, definitions, `${prefix}${name}.`);
                if (field.type.name === 'STArray') {
                    return value.flatMap((entry: any, index: number) => notFields(entry, definitions, `${prefix}${name}[${index}].`));
                }
                return [];
            });

        it('has the fixtures of the transaction classes to run over', () => {
            expect(fixtures.length).toBeGreaterThanOrEqual(60);
            expect(transactions.length).toBeGreaterThanOrEqual(75);
        });

        // The fixture transactions that the codec can not make into bytes, and why. Every other one is compared.
        const WHY: Record<string, RegExp> = {
            // an address with a letter that no address has or with a wrong checksum, a hash of another length
            'a made-up value': /Unknown letter|checksum_invalid|Invalid Hash length|Invalid hash string/,
            'a transaction type that this table does not have': /Unable to interpret "TransactionType/,
            'no transaction type': /required TransactionType/,
            // the fixture names XRP as an asset; the native asset of this table is another one
            'XRP as an asset where it is not the native asset': /FieldOrdinal|^$/,
        };
        const NOT_ENCODABLE: Record<string, Record<string, string[]>> = {
            xrpl: {
                'a made-up value': [
                    'AccountDeleteTx', 'AccountSetTx Clear', 'AccountSetTx Set', 'CheckCancelTx', 'DepositPreauthTx',
                    'EscrowCreateTx', 'EscrowFinishTx', 'NFTokenAcceptOfferTx', 'NFTokenBurnTx', 'NFTokenCancelOfferTx',
                    'NFTokenCreateOfferTx buyOffer', 'NFTokenCreateOfferTx sellOffer', 'NFTokenMintTx',
                    'PaymentTx ToSelfWithPath', 'PaymentTx XRP2XRP', 'SetRegularKeyTx',
                ],
                'a transaction type that this table does not have': [
                    'ClaimRewardTx Emitted', 'ClaimRewardTx OptIn', 'GenesisMintTx', 'ImportTx RegularKey',
                    'ImportTx SignerList', 'InvokeTx', 'PaymentChannelAuthorizeTx', 'SetHookTx Create', 'SetHookTx Delete',
                    'SetHookTx DeleteAll', 'SetHookTx Install', 'SetHookTx NSReset', 'SetHookTx Update', 'URITokenBurnTx',
                    'URITokenBuyTx', 'URITokenCancelSellOfferTx', 'URITokenCreateSellOfferTx', 'URITokenMintTx',
                ],
                'no transaction type': ['BaseTx'],
            },
            xahau: {
                'a made-up value': [
                    'AccountDeleteTx', 'AccountSetTx Clear', 'AccountSetTx Set', 'CheckCancelTx', 'DepositPreauthTx',
                    'EscrowCancelTx', 'EscrowCreateTx', 'EscrowFinishTx', 'ImportTx RegularKey', 'InvokeTx',
                    'NFTokenAcceptOfferTx', 'NFTokenBurnTx', 'NFTokenCancelOfferTx', 'NFTokenCreateOfferTx buyOffer',
                    'NFTokenCreateOfferTx sellOffer', 'NFTokenMintTx', 'OfferCancelTx', 'OfferCreateTx IOUXRP',
                    'OfferCreateTx XRPIOU', 'PaymentTx ToSelfWithPath', 'PaymentTx XRP2XRP', 'SetRegularKeyTx',
                    'URITokenBuyTx', 'URITokenCancelSellOfferTx', 'URITokenCreateSellOfferTx', 'URITokenMintTx',
                ],
                'a transaction type that this table does not have': ['PaymentChannelAuthorizeTx'],
                'no transaction type': ['BaseTx'],
                'XRP as an asset where it is not the native asset': [
                    'AMMBidTx', 'AMMClawbackTx', 'AMMDeleteTx', 'AMMDepositTx', 'AMMVoteTx', 'AMMWithdrawTx',
                ],
            },
        };

        it.each([['the XRP Ledger table', xrpl, 'xrpl'], ['the Xahau table', xahau, 'xahau']] as const)(
            'refuses in the fixture transactions only names that are not fields of %s', (_name, definitions, family) => {
                let usable = 0;
                const failed: Record<string, string[]> = {};
                for (const [name, tx] of transactions) {
                    jest.mocked(NetworkService.getNetworkDefinitions).mockReturnValue(definitions);
                    let json: Record<string, any> | undefined;
                    let result: string[] | undefined;
                    try {
                        json = TransactionFactory.fromJson(JSON.parse(JSON.stringify(tx))).JsonForSigning;
                        result = notSignedAsShown(json, definitions);
                    } catch (error: any) {
                        const message = String(error?.message);
                        const why = Object.keys(WHY).find((reason) => WHY[reason].test(message)) ?? `other: ${message}`;
                        failed[why] = [...(failed[why] ?? []), name].sort();
                    }
                    if (json && result) {
                        usable += 1;
                        // each refused name is a name that this table does not have: no value of a real field
                        // is taken for another value
                        expect([name, result]).toEqual([name, notFields(json, definitions)]);
                    }
                }
                expect(failed).toEqual(NOT_ENCODABLE[family]);
                expect(usable).toBe(transactions.length - Object.values(NOT_ENCODABLE[family]).flat().length);
                expect(usable).toBeGreaterThanOrEqual(40);
            },
        );
    });

    describe('a name that the definitions do not carry is refused', () => {
        const payment = XRPL_REQUESTS['Payment, issued amounts, SendMax, DeliverMin, Paths with type keys'];

        it.each(['SendMax', 'DeliverMin', 'Paths', 'Flags'])('a known field that the table leaves out: %s', (name) => {
            const table = without(realXrpl, name);
            // the codec makes bytes without an error, and without the field
            const bytes = binary.encode(payment, table);
            expect(bytes.length).toBeLessThan(binary.encode(payment, xrpl).length);
            expect(binary.decode(bytes, table)).not.toHaveProperty(name);
            expect(notSignedAsShown(payment, table)).toEqual([name]);
            expect(() => assertSignedAsShown(payment, table)).toThrow(`: ${name}`);
        });

        it('a field that the table has, but not in the bytes', () => {
            const table = tableWith(realXrpl, (data) => {
                (data.FIELDS.find(([name]) => name === 'DestinationTag')![1] as any).isSerialized = false;
            });
            expect(notSignedAsShown(XRPL_REQUESTS['Payment, XRP, tags, memo in lower case hex'], table)).toEqual(['DestinationTag']);
        });

        it('at every depth: a memo, a signer entry, a signer, an inner transaction of a Batch, a hook parameter', () => {
            expect(notSignedAsShown(XRPL_REQUESTS['Payment, XRP, tags, memo in lower case hex'], without(realXrpl, 'MemoData')))
                .toEqual(['Memos[0].Memo.MemoData']);
            expect(notSignedAsShown(XRPL_REQUESTS.SignerListSet, without(realXrpl, 'SignerWeight')))
                .toEqual(['SignerEntries[0].SignerEntry.SignerWeight', 'SignerEntries[1].SignerEntry.SignerWeight']);
            expect(notSignedAsShown(MULTI_SIGNED, without(realXrpl, 'TxnSignature')))
                .toEqual(['Signers[0].Signer.TxnSignature']);
            expect(notSignedAsShown(XRPL_REQUESTS['Batch, inner transactions'], without(realXrpl, 'DestinationTag')))
                .toEqual(['RawTransactions[0].RawTransaction.DestinationTag']);
            expect(notSignedAsShown(XAHAU_REQUESTS['Payment with NetworkID and hook parameters'], without(realXahau, 'HookParameterValue')))
                .toEqual(['HookParameters[0].HookParameter.HookParameterValue']);
        });

        it('a name at the top of the JSON for signing that is not a field', () => {
            // the JSON for signing has at its top only names that the review shows
            expect(notSignedAsShown({ ...payment, NotAFieldOfTheLedger: B }, xrpl)).toEqual(['NotAFieldOfTheLedger']);
        });

        it('a name in the bytes that the request does not have', () => {
            // two names in one place of the bytes: the bytes of the one name are read as the other name
            const table = tableWith(realXrpl, (data) => {
                data.FIELDS.unshift(['Reward', { type: 'Amount', nth: 1, isSerialized: true, isSigningField: true, isVLEncoded: false }] as any);
            });
            const json = { ...common, TransactionType: 'Payment', Destination: B, Reward: '5' };
            expect(binary.decode(binary.encode(json, table), table)).toMatchObject({ Amount: '5' });
            expect(notSignedAsShown(json, table).sort()).toEqual(['Amount', 'Reward']);
        });

        it('a transaction type name that the bytes give as another name', () => {
            const table = tableWith(realXrpl, (data) => { data.TRANSACTION_TYPES.FutureGift = 131072; });
            const json = { ...common, TransactionType: 'FutureGift', Destination: B, Amount: '5' };
            expect(binary.decode(binary.encode(json, table), table).TransactionType).toBe('Payment');
            expect(notSignedAsShown(json, table)).toEqual(['TransactionType']);
        });

        it('a value that the bytes give as another value', () => {
            // the field is made a plain 160-bit value: the bytes do not say the address that is shown
            const table = tableWith(realXrpl, (data) => {
                Object.assign(data.FIELDS.find(([name]) => name === 'RegularKey')![1] as any, { type: 'UInt32', nth: 60, isVLEncoded: false });
            });
            expect(() => notSignedAsShown({ ...common, TransactionType: 'SetRegularKey', RegularKey: 7 }, table)).not.toThrow();
            expect(notSignedAsShown({ ...common, TransactionType: 'OfferCancel', OfferSequence: 7 }, xrpl)).toEqual([]);
        });

        it('a name of the bytes that the request does not have', () => {
            // an X-address brings its tag into the bytes: that tag is the one of the address
            const json = XRPL_REQUESTS['Payment, X-address with a tag as Destination'];
            expect(binary.decode(binary.encode(json, xrpl), xrpl)).toMatchObject({ Destination: B, DestinationTag: 12345 });
            expect(notSignedAsShown(json, xrpl)).toEqual([]);
        });
    });

    describe('a field that the app knows, that the definitions leave out and that the class of the transaction does not have', () => {
        const base = { Account: A, Fee: '12', Sequence: 1 };
        const forms: [string, Record<string, any>, string][] = [
            ['LoanBrokerCoverWithdraw, its tag', { ...base, TransactionType: 'LoanBrokerCoverWithdraw', LoanBrokerID: HASH, Amount: '10', Destination: B, DestinationTag: 777 }, 'DestinationTag'],
            ['EscrowCreate, its data', { ...base, TransactionType: 'EscrowCreate', Destination: B, Amount: '10', FinishAfter: 800000001, Data: 'AB' }, 'Data'],
            ['a Payment for another account', { ...base, TransactionType: 'Payment', Destination: B, Amount: '10', Delegate: B }, 'Delegate'],
            ['a type without a class of its own', { ...base, TransactionType: 'LedgerStateFix', LedgerFixType: 1, Owner: B }, 'Owner'],
        ];
        const refusal = (transaction: any, atReview = false) => {
            try { transaction.assertSigningFields(atReview); return ''; } catch (error: any) { return String(error.message); }
        };

        it.each(forms)('%s: with the full definitions it is shown and signed; without the field the request is refused', (_name, json, lost) => {
            const full = TransactionFactory.fromJson(JSON.parse(JSON.stringify(json)), [MixingTypes.Sign]) as any;
            expect(full.JsonForSigning).toHaveProperty(lost);
            expect([refusal(full, true), refusal(full)]).toEqual(['', '']);
            jest.mocked(NetworkService.getNetworkDefinitions).mockReturnValue(without(realXrpl, lost));
            const cut = TransactionFactory.fromJson(JSON.parse(JSON.stringify(json)), [MixingTypes.Sign]) as any;
            expect(cut.signingDifferences().notAsShown).toEqual([lost]);
            expect(cut.signingDifferences().notKnown).toEqual([]);
            expect(refusal(cut, true)).toBe(notSignedAsShownText([lost]));
            expect(refusal(cut)).toBe(notSignedAsShownText([lost]));
        });

        it('a name that no table knows stays a name that is left out as before', () => {
            const transaction = TransactionFactory.fromJson({ ...forms[0][1], xNote: 'private' } as any, [MixingTypes.Sign]) as any;
            expect(transaction.signingDifferences()).toEqual({ notAsShown: [], notKnown: ['xNote'], notCovered: [] });
        });
    });

    describe('before a signature', () => {
        const account = { address: A } as any;
        const request = { TransactionType: 'Payment', Account: A, Destination: B, Amount: usd('10'), SendMax: '1000', Fee: '12', Sequence: 1 };

        it('the transaction class refuses where the review is prepared and before the vault opens', async () => {
            jest.mocked(NetworkService.getNetworkDefinitions).mockReturnValue(without(realXrpl, 'SendMax'));
            const transaction = TransactionFactory.fromJson({ ...request } as any, [MixingTypes.Sign]);
            expect(transaction.JsonForSigning).toHaveProperty('SendMax', '1000');
            expect(() => transaction.assertSigningFields(true)).toThrow(': SendMax');
            expect(() => transaction.assertSigningFields()).toThrow(': SendMax');
            (transaction as any).prepare = jest.fn(async () => undefined);
            await expect((transaction as any).sign(account)).rejects.toThrow(': SendMax');
            await expect((transaction as any).sign(account, true)).rejects.toThrow(': SendMax');
            expect(Navigator.showOverlay).not.toHaveBeenCalled();
        });

        it('the same request with the full table is not refused', () => {
            const transaction = TransactionFactory.fromJson({ ...request } as any, [MixingTypes.Sign]);
            expect(() => transaction.assertSigningFields(true)).not.toThrow();
            expect(() => transaction.assertSigningFields()).not.toThrow();
        });

        it('a value that the codec can not make into bytes: refused with the name of the field, also at the review start', () => {
            const transaction = TransactionFactory.fromJson({ ...request, Amount: 'not-an-amount' } as any, [MixingTypes.Sign]);
            expect(() => transaction.assertSigningFields(true)).toThrow('Xaman cannot sign this request as it is shown');
            expect(() => transaction.assertSigningFields(true)).toThrow(': Amount');
            expect(() => transaction.assertSigningFields()).toThrow(': Amount');
        });

        it('when no single field is the cause, the refusal is a fixed text: no text of the codec, no value', () => {
            // each of the two fields is right by itself; together the codec refuses them
            const json = { ...request, Destination: xAddress(B, 77), DestinationTag: 78 };
            expect(() => binary.encode(json, xrpl)).toThrow('X-Address');
            const warn = jest.fn();
            jest.spyOn(LoggerService, 'createLogger').mockReturnValue({ warn, error: jest.fn(), debug: jest.fn(), info: jest.fn() } as any);
            const transaction = TransactionFactory.fromJson(JSON.parse(JSON.stringify(json)), [MixingTypes.Sign]);
            let message = '';
            try { transaction.assertSigningFields(); } catch (error: any) { message = error.message; }
            expect(message).toBe(notSignedAsShownText(['…']));
            // the details are in the log
            expect(warn).toHaveBeenCalledTimes(1);
            expect(String(warn.mock.calls[0][1])).toContain('X-Address');
            // the same for the paths that do not have a transaction class (service fee, back-up)
            message = '';
            try { assertSignedAsShown(json, xrpl); } catch (error: any) { message = error.message; }
            expect(message).toBe(notSignedAsShownText(['…']));
            // whatever the text of the codec is
            jest.spyOn(transaction, 'signingDifferences').mockImplementation(() => { throw new Error(`a text with ${B} and 12345`); });
            jest.spyOn(require('../signedAsShown'), 'notEncodable').mockReturnValue([]);
            message = '';
            try { transaction.assertSigningFields(); } catch (error: any) { message = error.message; }
            expect(message).toBe(notSignedAsShownText(['…']));
            jest.restoreAllMocks();
        });

        it('an inner transaction of a Batch that would lose a field', () => {
            jest.mocked(NetworkService.getNetworkDefinitions).mockReturnValue(without(realXrpl, 'DestinationTag'));
            const batch = TransactionFactory.fromJson(JSON.parse(JSON.stringify(XRPL_REQUESTS['Batch, inner transactions'])), [MixingTypes.Sign]);
            // the JSON for signing has lost the name already; the review shows the inner transaction with it
            expect(JSON.stringify(batch.JsonForSigning)).not.toContain('DestinationTag');
            expect(() => batch.assertSigningFields()).toThrow('RawTransactions[0].RawTransaction.DestinationTag');
            expect(() => batch.assertSigningFields(true)).toThrow('RawTransactions[0].RawTransaction.DestinationTag');
        });

        it('a memo that would lose its data', () => {
            jest.mocked(NetworkService.getNetworkDefinitions).mockReturnValue(without(realXrpl, 'MemoData'));
            const transaction = TransactionFactory.fromJson(
                { ...request, Memos: [{ Memo: { MemoType: 'ab', MemoData: 'cd' } }] } as any, [MixingTypes.Sign],
            );
            expect(() => transaction.assertSigningFields()).toThrow('Memos[0].Memo.MemoData');
        });

        it('the same Batch and memo with the full table are not refused', () => {
            const batch = TransactionFactory.fromJson(JSON.parse(JSON.stringify(XRPL_REQUESTS['Batch, inner transactions'])), [MixingTypes.Sign]);
            expect(() => batch.assertSigningFields()).not.toThrow();
            const transaction = TransactionFactory.fromJson(
                { ...request, Memos: [{ Memo: { MemoType: 'ab', MemoData: 'cd' } }] } as any, [MixingTypes.Sign],
            );
            expect(() => transaction.assertSigningFields()).not.toThrow();
        });
    });

    describe('each form that the codec gives back in another way is the same value', () => {
        // one request form per rule of the compare: when a codec update changes a form, the test of that form fails
        const roundTrip = (json: Record<string, any>) => binary.decode(binary.encode(json, xrpl), xrpl);
        const base = { ...common, TransactionType: 'Payment', Destination: B, Amount: '1' };

        it('an X-address: the classic address and the tag of the address', () => {
            const json = { ...base, Destination: xAddress(B, 77), Account: xAddress(A, 5) };
            expect(roundTrip(json)).toMatchObject({ Destination: B, DestinationTag: 77, Account: A, SourceTag: 5 });
            expect(notSignedAsShown(json, xrpl)).toEqual([]);
            // a tag in the bytes that is not the tag of the address is a difference
            const other = binary.decode(binary.encode({ ...base, DestinationTag: 78 }, xrpl), xrpl);
            expect(other.DestinationTag).toBe(78);
        });

        it('hex text in lower case', () => {
            const json = { ...base, InvoiceID: HASH, Memos: [{ Memo: { MemoData: 'cafe' } }] };
            expect(roundTrip(json)).toMatchObject({ InvoiceID: HASH.toUpperCase(), Memos: [{ Memo: { MemoData: 'CAFE' } }] });
            expect(notSignedAsShown(json, xrpl)).toEqual([]);
            expect(notSignedAsShown({ ...json, InvoiceID: `${HASH.slice(0, 62)}00` }, xrpl)).toEqual([]);
        });

        it('an amount with another decimal form', () => {
            const json = { ...base, Amount: usd('1.50'), SendMax: usd('2e0'), DeliverMin: usd('0.10') };
            expect(roundTrip(json)).toMatchObject({ Amount: usd('1.5'), SendMax: usd('2'), DeliverMin: usd('0.1') });
            expect(notSignedAsShown(json, xrpl)).toEqual([]);
        });

        it('a value of a 64-bit field: a number, short hex text, hex text in lower case', () => {
            const oracle = (AssetPrice: unknown) => ({
                ...common, TransactionType: 'OracleSet', OracleDocumentID: 1, LastUpdateTime: 800000000,
                PriceDataSeries: [{ PriceData: { BaseAsset: 'XRP', QuoteAsset: 'USD', AssetPrice, Scale: 3 } }],
            });
            expect(roundTrip(oracle(740)).PriceDataSeries[0].PriceData.AssetPrice).toBe('00000000000002E4');
            expect(roundTrip(oracle('1f')).PriceDataSeries[0].PriceData.AssetPrice).toBe('000000000000001F');
            for (const value of [740, '2e4', '2E4', '1f', '740', '00000000000002e4', 0]) {
                expect([value, notSignedAsShown(oracle(value), xrpl)]).toEqual([value, []]);
            }
            const claim = XRPL_REQUESTS['XChainClaim, 64-bit value as short hex text'];
            expect(roundTrip(claim).XChainClaimID).toBe('000000000000013F');
            expect(notSignedAsShown(claim, xrpl)).toEqual([]);
            // a field of 64 bits that the codec gives back as a decimal number
            const mpt = XRPL_REQUESTS['MPTokenIssuanceCreate, 64-bit number as decimal text'];
            expect(roundTrip(mpt).MaximumAmount).toBe('100000');
        });

        it('a value of a 64-bit field that the codec gives back as a decimal number: a number or text of every length', () => {
            const mpt = (MaximumAmount: unknown) => ({ ...common, TransactionType: 'MPTokenIssuanceCreate', MaximumAmount });
            // 16 digits have the look of the hex form of the other 64-bit fields
            expect(roundTrip(mpt(1000000000000000)).MaximumAmount).toBe('1000000000000000');
            for (const value of [1000000000000000, 1234567890123456, 123456789012345, 9007199254740991, 100000, 0,
                '1000000000000000', '9223372036854775807', '100000']) {
                expect([value, notSignedAsShown(mpt(value), xrpl)]).toEqual([value, []]);
            }
            // another number is another value
            expect(compareWithBytes(mpt(1000000000000001), xrpl, mpt(1000000000000000)).notAsShown).toEqual(['MaximumAmount']);
            expect(compareWithBytes(mpt('1000000000000001'), xrpl, mpt(1000000000000000)).notAsShown).toEqual(['MaximumAmount']);
        });

        it('a standard currency code as 40 hex characters, an X-address without a tag as issuer', () => {
            const json = XRPL_REQUESTS['Payment, standard currency as 40 hex, X-address as issuer'];
            expect(roundTrip(json)).toMatchObject({
                Amount: usd('1'), SendMax: usd('2'), Paths: [[{ currency: 'USD', issuer: C }]],
            });
            expect(notSignedAsShown(json, xrpl)).toEqual([]);
            // another code or another issuer is not the same value
            expect(compareWithBytes({ ...json, SendMax: usd('2', B) }, xrpl, json).notAsShown).toEqual(['SendMax']);
            expect(compareWithBytes({ ...json, SendMax: { ...json.SendMax, currency: 'EUR' } }, xrpl, json).notAsShown)
                .toEqual(['SendMax']);
            // an X-address with a tag is not an issuer
            expect(compareWithBytes({ ...json, SendMax: { ...json.SendMax, issuer: xAddress(C, 5) } }, xrpl, json).notAsShown)
                .toEqual(['SendMax']);
        });

        it('a code that is given as a number', () => {
            const json = XRPL_REQUESTS['DelegateSet, permission as a number'];
            expect(roundTrip(json).Permissions[0].Permission.PermissionValue).toBe('NFTokenModify');
            expect(notSignedAsShown(json, xrpl)).toEqual([]);
        });

        it('type and type_hex in a step of Paths', () => {
            const json = XRPL_REQUESTS['Payment, issued amounts, SendMax, DeliverMin, Paths with type keys'];
            expect(roundTrip(json).Paths).toEqual([[{ account: C }, { currency: 'USD', issuer: C }]]);
            expect(notSignedAsShown(json, xrpl)).toEqual([]);
            // another key of a step, or another account, is a difference
            expect(notSignedAsShown({ ...json, Paths: [[{ account: C, note: 1 }]] }, xrpl)).toEqual(['Paths']);
        });

        it('the hash of a transaction of the ledger at the top, when the definitions do not have it in the bytes', () => {
            expect(roundTrip({ ...base, hash: HASH })).not.toHaveProperty('hash');
            expect(notSignedAsShown({ ...base, hash: HASH }, xrpl)).toEqual([]);
            // inside an object it is a name like every other name that no table of fields has in the bytes
            const serialised = tableWith(realXrpl, (data) => {
                Object.assign(data.FIELDS.find(([name]) => name === 'hash')![1] as any, { nth: 60, isSerialized: true, isSigningField: true });
            });
            expect(notSignedAsShown({ ...base, hash: HASH }, serialised)).toEqual([]);
            expect(binary.decode(binary.encode({ ...base, hash: HASH }, serialised), serialised)).toHaveProperty('hash');
        });
    });

    describe('the compare uses the native asset of the definitions that it gets', () => {
        // the codec keeps the native asset of the last signature for all its work
        const amm = XRPL_REQUESTS['AMMDeposit, assets'];
        const xahauPayment = XAHAU_REQUESTS['Payment with NetworkID and hook parameters'];
        afterEach(() => nativeAsset.set('XRP'));

        it('a signature on one family, then a review on the other family', () => {
            sign({ ...xahauPayment }, signer, xahau);
            expect(nativeAsset.get()).toBe('XAH');
            // the codec by itself can not read the bytes back in this state
            expect(() => binary.decode(binary.encode(amm, xrpl), xrpl)).toThrow();
            expect(notSignedAsShown(amm, xrpl)).toEqual([]);
            expect(() => assertSignedAsShown(amm, xrpl)).not.toThrow();
            const transaction = TransactionFactory.fromJson(JSON.parse(JSON.stringify(amm)), [MixingTypes.Sign]);
            expect(() => transaction.assertSigningFields(true)).not.toThrow();
            expect(() => transaction.assertSigningFields()).not.toThrow();
            // the codec has its own value back
            expect(nativeAsset.get()).toBe('XAH');
            // and the other way
            sign({ ...XRPL_REQUESTS.TrustSet }, signer, xrpl);
            expect(nativeAsset.get()).toBe('XRP');
            const hooks = { ...xahauPayment, Amount: { currency: 'XRP', issuer: C, value: '1' } };
            expect(notSignedAsShown(hooks, xahau)).toEqual([]);
            expect(nativeAsset.get()).toBe('XRP');
        });

        it('the value of the codec comes back also when the codec refuses the JSON', () => {
            nativeAsset.set('XAH');
            expect(() => notSignedAsShown({ ...amm, Amount: 'not-an-amount' }, xrpl)).toThrow();
            expect(nativeAsset.get()).toBe('XAH');
            expect(() => assertSignedAsShown({ ...amm, Amount: 'not-an-amount' }, xrpl)).toThrow(': Amount');
            expect(nativeAsset.get()).toBe('XAH');
        });
    });

    describe('a name of the request that no table knows and that the review does not show', () => {
        const account = { address: A } as any;
        const request = {
            TransactionType: 'Payment', Account: A, Destination: B, Amount: '10', Fee: '12', Sequence: 1,
            destinationtag: 12345, xInternalReference: 'order 77',
            Memos: [{ Memo: { MemoData: 'cd', xNote: 'private note' } }],
        };
        const clean = { TransactionType: 'Payment', Account: A, Destination: B, Amount: '10', Fee: '12', Sequence: 1, Memos: [{ Memo: { MemoData: 'cd' } }] };
        const spyLog = () => {
            const warn = jest.fn();
            jest.spyOn(LoggerService, 'createLogger').mockReturnValue({ warn, error: jest.fn(), debug: jest.fn(), info: jest.fn() } as any);
            return warn;
        };

        it('is left out of the bytes and the request is signed, as before; a log line has the names and no value', async () => {
            const warn = spyLog();
            const transaction = TransactionFactory.fromJson(JSON.parse(JSON.stringify(request)), [MixingTypes.Sign]);
            // the review has nothing of these names: not in the JSON for signing, not as an extra field
            const shown = JSON.stringify([transaction.JsonForSigning, transaction.ExtraFields]);
            for (const text of ['destinationtag', 'xInternalReference', 'xNote', '12345', 'order 77', 'private note']) {
                expect(shown).not.toContain(text);
            }
            expect(() => transaction.assertSigningFields(true)).not.toThrow();
            expect(warn).not.toHaveBeenCalled();
            expect(() => transaction.assertSigningFields()).not.toThrow();
            // the bytes are the bytes of the request without these names
            expect(binary.encode(transaction.JsonForSigning, xrpl)).toBe(binary.encode(clean, xrpl));
            expect(warn).toHaveBeenCalledTimes(1);
            const line = String(warn.mock.calls[0][0]);
            expect(line).toContain('destinationtag, xInternalReference, Memos[0].Memo.xNote');
            for (const value of ['12345', 'order 77', 'private note']) expect(line).not.toContain(value);
            // and the signing goes on to the vault
            (transaction as any).prepare = jest.fn(async () => undefined);
            (transaction as any).sign(account);
            await new Promise((resolve) => { setImmediate(resolve); });
            expect(Navigator.showOverlay).toHaveBeenCalledTimes(1);
        });

        it('inside an inner transaction of a Batch: only a name that the class of that transaction does not have', () => {
            const batch = JSON.parse(JSON.stringify(XRPL_REQUESTS['Batch, inner transactions']));
            batch.RawTransactions[0].RawTransaction.xNote = 'private';
            const transaction = TransactionFactory.fromJson(batch, [MixingTypes.Sign]);
            const warn = spyLog();
            expect(() => transaction.assertSigningFields()).not.toThrow();
            expect(transaction.signingDifferences())
                .toEqual({ notAsShown: [], notKnown: ['RawTransactions[0].RawTransaction.xNote'], notCovered: [] });
            expect(String(warn.mock.calls[0][0])).toContain('RawTransactions[0].RawTransaction.xNote');
        });

        it('a list entry that is empty, has another name next to its object, or has a wrong name for its object: as before', () => {
            const forms = {
                'an empty entry': [{ Memo: { MemoData: 'cd' } }, {}],
                'another name next to the object': [{ Memo: { MemoData: 'cd' }, xExtra: 1 }],
                'a wrong name for the object': [{ Memo: { MemoData: 'cd' } }, { memo: { MemoData: 'ef' } }],
                'not an object': [{ Memo: { MemoData: 'cd' } }, 5],
            };
            for (const [name, Memos] of Object.entries(forms)) {
                spyLog();
                const transaction = TransactionFactory.fromJson({ ...clean, Memos } as any, [MixingTypes.Sign]);
                // the review start and the signature: not refused, and never with a text of the codec
                expect(() => transaction.assertSigningFields(true)).not.toThrow();
                expect([name, (() => { try { transaction.assertSigningFields(); return 'signed'; } catch (error: any) { return error.message; } })()])
                    .toEqual([name, 'signed']);
                expect(binary.encode(transaction.JsonForSigning, xrpl)).toBe(binary.encode(clean, xrpl));
            }
            // a list entry with only a field name that the app knows and the definitions do not have is shown: refused
            jest.mocked(NetworkService.getNetworkDefinitions).mockReturnValue(without(realXrpl, 'MemoType'));
            const lost = TransactionFactory.fromJson(
                { ...clean, Memos: [{ Memo: { MemoData: 'cd' } }, { MemoType: 'ab' }] } as any, [MixingTypes.Sign],
            );
            expect(() => lost.assertSigningFields(true)).toThrow('Memos[1].MemoType');
        });

        it('a name of a field that the app knows is not such a name: it is shown, so it is refused when the bytes lose it', () => {
            // inside an object, a field name of a built-in table that the definitions of the node do not have
            expect(compareWithBytes(clean, without(realXrpl, 'MemoData')))
                .toEqual({ notAsShown: ['Memos[0].Memo.MemoData'], notKnown: [], notCovered: [] });
            // a Xahau field name in a request on the XRP Ledger
            expect(compareWithBytes({ ...clean, Memos: [{ Memo: { MemoData: 'cd', HookOn: HASH } }] }, xrpl).notAsShown)
                .toEqual(['Memos[0].Memo.HookOn']);
        });

        it('in the mode "refuse" the request is not signed', () => {
            spyLog();
            UnknownRequestNames.mode = 'refuse';
            const transaction = TransactionFactory.fromJson(JSON.parse(JSON.stringify(request)), [MixingTypes.Sign]);
            expect(() => transaction.assertSigningFields()).toThrow('destinationtag, xInternalReference, Memos[0].Memo.xNote');
            expect(notSignedAsShown(request.Memos[0] ? { ...clean, Memos: request.Memos } : clean, xrpl)).toEqual(['Memos[0].Memo.xNote']);
            // a request without such names is signed in both modes
            expect(() => TransactionFactory.fromJson({ ...clean } as any, [MixingTypes.Sign]).assertSigningFields()).not.toThrow();
        });

        it('no transaction class shows such a name: not in the JSON for signing, not as an extra field', () => {
            const classes = Object.values(NativeTransactions).filter((item: any) => typeof item === 'function' && item.Type) as any[];
            expect(classes.length).toBeGreaterThan(50);
            const types = [...classes.map((item) => item.Type as string), 'TypeWithoutAClass'];
            for (const TransactionType of types) {
                const transaction = TransactionFactory.fromJson({
                    TransactionType, Account: A, Fee: '12', Sequence: 1, xUnknownAtTheTop: 'top value',
                    Memos: [{ Memo: { MemoData: 'cd', xUnknownInside: 'inner value' } }],
                } as any);
                const shown = JSON.stringify([transaction.JsonForSigning, transaction.ExtraFields]);
                for (const text of ['xUnknownAtTheTop', 'top value', 'xUnknownInside', 'inner value']) {
                    expect([TransactionType, shown.includes(text)]).toEqual([TransactionType, false]);
                }
            }
        });
    });

    describe('the text of a refusal', () => {
        it('has names only, a short list of them, and no long name', () => {
            const names = ['One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven'];
            expect(shortList(names)).toBe('One, Two, Three, Four, Five (+2)');
            expect(shortList(['x'.repeat(200)])).toBe(`${'x'.repeat(60)}…`);
            const table = without(realXrpl, 'SendMax', 'DeliverMin', 'Paths', 'Flags', 'Destination', 'Amount', 'Fee');
            const json = XRPL_REQUESTS['Payment, issued amounts, SendMax, DeliverMin, Paths with type keys'];
            let message = '';
            try { assertSignedAsShown(json, table); } catch (error: any) { message = error.message; }
            expect(message).toContain('Xaman cannot sign this request as it is shown');
            expect(message).toContain('(+2)');
            // no value of the request is in the text
            for (const value of [B, C, '2000000', '1.50']) expect(message).not.toContain(value);
        });
    });

    describe('a number is a number in the request', () => {
        // The review reads the value of the request, the codec makes the bytes of it. Text for a number of 8, 16
        // or 32 bits could be read in two ways, so it is refused where the review is prepared.
        const forms: [string, Record<string, any>, string][] = [
            ['SetFlag', { TransactionType: 'AccountSet', SetFlag: '4' }, 'SetFlag'],
            ['ClearFlag', { TransactionType: 'AccountSet', ClearFlag: '4' }, 'ClearFlag'],
            ['Flags', { TransactionType: 'Payment', Destination: B, Amount: '1', Flags: '131072' }, 'Flags'],
            ['TransferRate', { TransactionType: 'AccountSet', TransferRate: '1500000000' }, 'TransferRate'],
            ['TickSize', { TransactionType: 'AccountSet', TickSize: '5' }, 'TickSize'],
            ['QualityIn', { TransactionType: 'TrustSet', LimitAmount: usd('1'), QualityIn: '1' }, 'QualityIn'],
            ['QualityOut', { TransactionType: 'TrustSet', LimitAmount: usd('1'), QualityOut: '1' }, 'QualityOut'],
            ['SignerQuorum', { TransactionType: 'SignerListSet', SignerQuorum: '0' }, 'SignerQuorum'],
            ['OfferSequence', { TransactionType: 'OfferCancel', OfferSequence: '7' }, 'OfferSequence'],
            ['DestinationTag', { TransactionType: 'Payment', Destination: B, Amount: '1', DestinationTag: '77' }, 'DestinationTag'],
            ['SourceTag', { TransactionType: 'Payment', Destination: B, Amount: '1', SourceTag: '77' }, 'SourceTag'],
            ['LastLedgerSequence', { TransactionType: 'Payment', Destination: B, Amount: '1', LastLedgerSequence: '99' }, 'LastLedgerSequence'],
            ['TransferFee', { TransactionType: 'NFTokenMint', NFTokenTaxon: 0, TransferFee: '314' }, 'TransferFee'],
            // inside a list the codec refuses the text itself: the refusal names the list
            ['SignerWeight', { TransactionType: 'SignerListSet', SignerQuorum: 1, SignerEntries: [{ SignerEntry: { Account: B, SignerWeight: '1' } }] }, 'SignerEntries'],
        ];

        it.each(forms)('%s as text is refused at the review start; as a number it is not', (_name, fields, place) => {
            const text = TransactionFactory.fromJson({ Account: A, Fee: '12', Sequence: 1, ...fields } as any, [MixingTypes.Sign]);
            expect(() => text.assertSigningFields(true)).toThrow(`: ${place}`);
            expect(() => text.assertSigningFields()).toThrow(`: ${place}`);
            const numbers = JSON.parse(JSON.stringify({ Account: A, Fee: '12', Sequence: 1, ...fields }), (key, value) =>
                (typeof value === 'string' && /^\d+$/.test(value) && !['Fee', 'Amount', 'value'].includes(key) ? Number(value) : value));
            const number = TransactionFactory.fromJson(numbers, [MixingTypes.Sign]);
            expect(() => number.assertSigningFields(true)).not.toThrow();
        });

        it('a transaction type as a number, at the top and in an inner transaction of a Batch', () => {
            expect(notSignedAsShown({ ...common, TransactionType: 0, Destination: B, Amount: '1' }, xrpl)).toEqual(['TransactionType']);
            const batch = JSON.parse(JSON.stringify(XRPL_REQUESTS['Batch, inner transactions']));
            batch.RawTransactions[0].RawTransaction.TransactionType = 0;
            expect(binary.decode(binary.encode(batch, xrpl), xrpl).RawTransactions[0].RawTransaction.TransactionType).toBe('Payment');
            const transaction = TransactionFactory.fromJson(batch, [MixingTypes.Sign]);
            expect(() => transaction.assertSigningFields(true)).toThrow('RawTransactions[0].RawTransaction.TransactionType');
            // a permission value is the one code that can be a number
            expect(notSignedAsShown(XRPL_REQUESTS['DelegateSet, permission as a number'], xrpl)).toEqual([]);
        });
    });

    describe('every field that the class of an inner transaction has is a shown name', () => {
        it('an inner transaction of a Batch with a field of its class that the definitions of the node do not have', () => {
            // field names of transaction classes that are in no built-in table
            const classNames = ['ImmutableFlags', 'IssuerEncryptionKey', 'AuditorEncryptionKey', 'VaultKind',
                'SubscriptionDate', 'RedemptionDate', 'ClaimCurrency', 'TxnIDs'];
            const declared = new Set(Object.values(NativeTransactions).flatMap((item: any) => Object.keys(item?.Fields ?? {})));
            const inBatch = (name: string, value: unknown) => {
                const type = (Object.values(NativeTransactions) as any[]).find((item) => item?.Fields && name in item.Fields).Type;
                const batch = JSON.parse(JSON.stringify(XRPL_REQUESTS['Batch, inner transactions']));
                batch.RawTransactions[0].RawTransaction = { TransactionType: type, Account: A, Fee: '0', Flags: 1073741824, SigningPubKey: '', Sequence: 8, [name]: value };
                return batch;
            };
            let checked = 0;
            for (const name of classNames.filter((item) => declared.has(item))) {
                jest.mocked(NetworkService.getNetworkDefinitions).mockReturnValue(without(realXrpl, name));
                const transaction = TransactionFactory.fromJson(inBatch(name, 1), [MixingTypes.Sign]);
                const result = (() => { try { return transaction.signingDifferences(); } catch { return undefined; } })();
                if (result) {
                    checked += 1;
                    expect([name, result.notAsShown]).toEqual([name, expect.arrayContaining([`RawTransactions[0].RawTransaction.${name}`])]);
                    expect(result.notKnown).toEqual([]);
                }
            }
            expect(checked).toBeGreaterThan(0);
            // and such a name inside an object is a known name for the compare itself
            jest.mocked(NetworkService.getNetworkDefinitions).mockReturnValue(xrpl);
            expect(compareWithBytes({ ...common, TransactionType: 'Payment', Destination: B, Amount: '1', Memos: [{ Memo: { MemoData: 'ab', ImmutableFlags: 1 } }] }, without(realXrpl, 'ImmutableFlags')))
                .toEqual({ notAsShown: ['Memos[0].Memo.ImmutableFlags'], notKnown: [], notCovered: [] });
        });
    });

    describe('what is signed is the kind of thing that was reviewed', () => {
        const hash = HASH.toUpperCase();
        const forms: Record<string, any>[] = [
            { TransactionType: 'Payment', Account: A, Destination: B, Amount: '1' },
            { TransactionType: 'PaymentChannelAuthorize', Channel: hash, Amount: '10' },
            { TransactionType: 'paymentchannelauthorize', Channel: hash, Amount: '10' },
            { Channel: hash, Amount: '10' },
            { channel: hash, amount: '10' },
            { channel: hash, amount: '10', TransactionType: 'SetRegularKey', Account: A },
            { command: 'channel_authorize', Channel: hash, Amount: '10' },
            { command: 'submit', channel: hash, amount: '10', TransactionType: 'AccountSet', Account: A },
            { Channel: hash }, { Account: A }, {},
        ];

        it('knows what the signing library signs for a JSON, on the key path and on the card path', () => {
            for (const json of forms) {
                const expected = signingKind(json);
                let library: string;
                try { library = (sign({ ...json }, signer, xrpl) as any).type; } catch { library = 'throws'; }
                if (library !== 'throws') expect([json, library === 'SignedPayChanAuth']).toEqual([json, expected === 'claim']);
                let prepared: any;
                try { prepared = rawSigning.prepare({ ...json }, signer.keypair.publicKey as string, false, xrpl); } catch { prepared = undefined; }
                if (prepared) {
                    expect([json, signingKind(prepared.transaction)]).toEqual([json, expected]);
                }
            }
            expect(forms.filter((json) => signingKind(json) === 'claim')).toHaveLength(5);
        });

        it('a sign-in is never signed as a claim: names that the signing library reads are refused in every JSON for signing', () => {
            // a node table with these two names as new fields in free places (new names of a network: the table
            // check does not refuse such a table, the check of the request does its work)
            const table = tableWith(realXrpl, (data) => {
                data.FIELDS.push(
                    ['channel', { type: 'Hash256', nth: 240, isSerialized: true, isSigningField: true, isVLEncoded: false }] as any,
                    ['amount', { type: 'Amount', nth: 240, isSerialized: true, isSigningField: true, isVLEncoded: false }] as any,
                );
            });
            jest.mocked(NetworkService.getNetworkDefinitions).mockReturnValue(table);
            const refusal = (transaction: any) => {
                try { transaction.assertSigningFields(); return ''; } catch (error: any) { return error.message as string; }
            };
            // the JSON for signing of a sign-in has no transaction type: with these two names the library signs a claim
            const signIn = TransactionFactory.getPseudoTransaction(
                { TransactionType: 'SignIn', channel: hash, amount: '10' } as any, PseudoTransactionTypes.SignIn, [MixingTypes.Sign],
            ) as any;
            expect(signIn.JsonForSigning).toEqual({ channel: hash, amount: '10' });
            expect(signingKind(signIn.JsonForSigning)).toBe('claim');
            expect(refusal(signIn)).toContain('channel, amount');
            expect(() => signIn.assertSigningFields(true)).toThrow('channel, amount');
            // the same with the names of the claim itself
            const upper = TransactionFactory.getPseudoTransaction(
                { TransactionType: 'SignIn', Channel: hash, Amount: '10' } as any, PseudoTransactionTypes.SignIn, [MixingTypes.Sign],
            ) as any;
            expect(refusal(upper)).toContain('Channel, Amount');
            // a transaction with one of the names of the library
            const payment = TransactionFactory.fromJson(
                { TransactionType: 'Payment', Account: A, Destination: B, Amount: '1', channel: hash } as any, [MixingTypes.Sign],
            );
            expect(refusal(payment)).toContain('channel');
            // a type that the library reads as the claim type in another case of the letters
            const lower = tableWith(realXrpl, (data) => { data.TRANSACTION_TYPES.paymentchannelauthorize = 4000; });
            jest.mocked(NetworkService.getNetworkDefinitions).mockReturnValue(lower);
            const other = TransactionFactory.fromJson(
                { TransactionType: 'paymentchannelauthorize', Account: A, Channel: hash, Amount: '10' } as any, [MixingTypes.Sign],
            );
            expect(signingKind(other.JsonForSigning)).toBe('claim');
            expect(refusal(other)).not.toBe('');
            // a sign-in without such names is signed
            jest.mocked(NetworkService.getNetworkDefinitions).mockReturnValue(xrpl);
            const plain = TransactionFactory.getPseudoTransaction(
                { TransactionType: 'SignIn' } as any, PseudoTransactionTypes.SignIn, [MixingTypes.Sign],
            ) as any;
            expect(refusal(plain)).toBe('');
            // the service fee and back-up path: a JSON that the library would sign as a claim
            expect(() => assertSignedAsShown({ Channel: hash, Amount: '10' }, xrpl)).toThrow('TransactionType');
            expect(() => assertSignedAsShown({ ...common, TransactionType: 'Payment', Destination: B, Amount: '1', command: 'x' }, xrpl))
                .toThrow('command');
        });

        it('the review of a claim is the review of a claim', () => {
            const claim = TransactionFactory.getPseudoTransaction(
                { TransactionType: 'PaymentChannelAuthorize', Channel: hash, Amount: '10' } as any,
                PseudoTransactionTypes.PaymentChannelAuthorize, [MixingTypes.Sign],
            ) as any;
            expect(claim.Type).toBe('PaymentChannelAuthorize');
            expect(signingKind(claim.JsonForSigning)).toBe('claim');
            expect(() => claim.assertSigningFields()).not.toThrow();
        });

        it('does not give a signature out when the library signed another kind of thing', () => {
            expect(() => assertSignedKind(false, 'SignedTx')).not.toThrow();
            expect(() => assertSignedKind(false, 'MultiSignedTx')).not.toThrow();
            expect(() => assertSignedKind(true, 'SignedPayChanAuth')).not.toThrow();
            expect(() => assertSignedKind(false, 'SignedPayChanAuth')).toThrow('TransactionType');
            expect(() => assertSignedKind(true, 'SignedTx')).toThrow('TransactionType');
        });
    });

    describe('a field that is in the transaction and not in the bytes that are signed', () => {
        // a new field of a network of that kind (a signature of another party), in a free place
        const note = ['FutureNote', { type: 'Blob', nth: 240, isSerialized: true, isSigningField: false, isVLEncoded: true }] as any;
        const withNote = tableWith(realXrpl, (data) => { data.FIELDS.push(note); });
        const payment = { ...common, TransactionType: 'Payment', Destination: B, Amount: '1' };
        const refusal = (transaction: any, atReview = false) => {
            try { transaction.assertSigningFields(atReview); return ''; } catch (error: any) { return String(error.message); }
        };

        it('a new field of a node that is in the bytes and not in the signed bytes', () => {
            const table = withNote;
            const json = { ...payment, FutureNote: 'AB' };
            expect(binary.decode(binary.encode(json, table), table)).toHaveProperty('FutureNote', 'AB');
            expect(binary.encodeForSigning(json, table)).toBe(binary.encodeForSigning({ ...json, FutureNote: undefined }, table));
            // a JSON that no review shows field by field (service fee, back-up): refused
            expect(notSignedAsShown(json, table)).toEqual(['FutureNote']);
            expect(compareWithBytes(json, table)).toEqual({ notAsShown: [], notKnown: [], notCovered: ['FutureNote'] });
        });

        it('a request with such a field is signed: the field stays in the transaction, and the review has it for its warning', () => {
            jest.mocked(NetworkService.getNetworkDefinitions).mockReturnValue(withNote);
            const transaction = TransactionFactory.fromJson({ ...payment, FutureNote: 'AB' } as any, [MixingTypes.Sign]) as any;
            expect([refusal(transaction, true), refusal(transaction)]).toEqual(['', '']);
            expect(transaction.signingDifferences()).toEqual({ notAsShown: [], notKnown: [], notCovered: ['FutureNote'] });
            expect(transaction.fieldsNotCoveredBySignature()).toEqual(['FutureNote']);
            // the review lists the field (its warning stands in that list)
            expect(transaction.ExtraFields.map((field: any) => field.name)).toEqual(['FutureNote']);
            // the signature is a good signature of the transaction, and the field is in the transaction as it was
            const signed = sign(transaction.JsonForSigning, signer, withNote);
            const decoded = binary.decode(signed.signedTransaction, withNote) as any;
            expect(decoded.FutureNote).toBe('AB');
            expect(utils.verifySignature(binary.encodeForSigning(decoded, withNote), decoded.TxnSignature, decoded.SigningPubKey)).toBe(true);
            // a request without such a field has nothing for a warning
            const plain = TransactionFactory.fromJson({ ...payment } as any, [MixingTypes.Sign]) as any;
            expect(plain.fieldsNotCoveredBySignature()).toEqual([]);
        });

        it('the value of such a field is still compared: a value that the bytes give in another way is refused', () => {
            // the bytes of the field are the bytes of another name in the same place
            const table = tableWith(realXrpl, (data) => { data.FIELDS.push(note, ['FutureOther', { ...note[1] }] as any); });
            expect(compareWithBytes({ ...payment, FutureNote: 'AB' }, table).notAsShown.sort()).toEqual(['FutureNote', 'FutureOther']);
        });

        it('a field that the app knows as a part of the signed bytes must be in them: refused', () => {
            for (const name of ['Destination', 'Amount', 'DestinationTag', 'Flags']) {
                const table = tableWith(realXrpl, (data) => {
                    (data.FIELDS.find(([field]) => field === name)![1] as any).isSigningField = false;
                });
                const json = { ...payment, DestinationTag: 5, Flags: 131072 };
                expect([name, compareWithBytes(json, table)]).toEqual([name, { notAsShown: [name], notKnown: [], notCovered: [] }]);
                jest.mocked(NetworkService.getNetworkDefinitions).mockReturnValue(table);
                const transaction = TransactionFactory.fromJson({ ...json } as any, [MixingTypes.Sign]);
                expect(refusal(transaction, true)).toBe(notSignedAsShownText([name]));
                expect(refusal(transaction)).toBe(notSignedAsShownText([name]));
            }
        });

        it('a field of a transaction class that the review shows in its own screen, without a place for the warning: refused', () => {
            // field names of transaction classes that no built-in table has
            const classes = (Object.values(NativeTransactions) as any[]).filter((item) => item?.Fields && item.Type);
            const found = ['ImmutableFlags', 'VaultKind', 'SubscriptionDate', 'RedemptionDate']
                .map((name) => [name, classes.find((item) => name in item.Fields)] as [string, any]).filter(([, item]) => item);
            expect(found.length).toBeGreaterThan(0);
            let checked = 0;
            for (const [name, item] of found) {
                const table = tableWith(realXrpl, (data) => {
                    data.FIELDS = data.FIELDS.filter(([field]) => field !== name);
                    data.FIELDS.push([name, { type: 'UInt32', nth: 241, isSerialized: true, isSigningField: false, isVLEncoded: false }] as any);
                });
                jest.mocked(NetworkService.getNetworkDefinitions).mockReturnValue(table);
                const transaction = TransactionFactory.fromJson({ ...common, TransactionType: item.Type, [name]: 1 } as any, [MixingTypes.Sign]) as any;
                let result: any;
                try { result = transaction.signingDifferences(); } catch { result = undefined; }
                if (result) {
                    checked += 1;
                    expect(transaction.ExtraFields.map((field: any) => field.name)).not.toContain(name);
                    expect([name, result.notAsShown, result.notCovered]).toEqual([name, expect.arrayContaining([name]), []]);
                }
            }
            expect(checked).toBeGreaterThan(0);
        });

        it('inside an object every field is in the signed bytes: no warning and no refusal there', () => {
            const json = { ...payment, Memos: [{ Memo: { MemoData: 'AA', FutureNote: 'ABCD' } }] };
            const plain = { ...payment, Memos: [{ Memo: { MemoData: 'AA' } }] };
            expect(binary.encodeForSigning(json, withNote)).not.toBe(binary.encodeForSigning(plain, withNote));
            expect(binary.encodeForMultisigning(json, B, withNote)).not.toBe(binary.encodeForMultisigning(plain, B, withNote));
            expect(compareWithBytes(json, withNote)).toEqual({ notAsShown: [], notKnown: [], notCovered: [] });
        });

        it('an inner transaction of a Batch is in the signed bytes of the Batch with all its fields: no warning for it', () => {
            jest.mocked(NetworkService.getNetworkDefinitions).mockReturnValue(withNote);
            const batch = JSON.parse(JSON.stringify(XRPL_REQUESTS['Batch, inner transactions']));
            const before = binary.encodeForSigning(batch, withNote);
            batch.RawTransactions[0].RawTransaction.FutureNote = 'AB';
            expect(binary.encodeForSigning(batch, withNote)).not.toBe(before);
            const transaction = TransactionFactory.fromJson(batch, [MixingTypes.Sign]) as any;
            expect(transaction.signingDifferences()).toEqual({ notAsShown: [], notKnown: [], notCovered: [] });
            expect(refusal(transaction)).toBe('');
            // the inner transaction as the review of the Batch makes it: no warning; by itself it has one
            const inner = TransactionFactory.fromJson({ ...batch.RawTransactions[0].RawTransaction }) as any;
            expect(inner.fieldsNotCoveredBySignature()).toEqual(['FutureNote']);
            inner.inheritSigningContext(transaction);
            expect(inner.fieldsNotCoveredBySignature()).toEqual([]);
            expect(inner.signingDifferences().notCovered).toEqual([]);
            // the Batch itself with such a field at its top: the warning
            const outer = TransactionFactory.fromJson({ ...JSON.parse(JSON.stringify(batch)), FutureNote: 'CD' }, [MixingTypes.Sign]) as any;
            expect(outer.signingDifferences().notCovered).toEqual(['FutureNote']);
        });

        it('the real new field of that kind on the XRP Ledger: a request that uses it is signed, with the field for the warning', () => {
            const json = { ...common, TransactionType: 'Payment', Destination: B, Amount: '1' };
            expect((xrpl.field as any).SponsorSignature).toMatchObject({ isSerialized: true, isSigningField: false });
            const sponsored = { ...json, SponsorSignature: { SigningPubKey: signer.keypair.publicKey, TxnSignature: 'ABCD' } };
            expect(compareWithBytes(sponsored, xrpl)).toEqual({ notAsShown: [], notKnown: [], notCovered: ['SponsorSignature'] });
            const transaction = TransactionFactory.fromJson(JSON.parse(JSON.stringify(sponsored)), [MixingTypes.Sign]) as any;
            expect([refusal(transaction, true), refusal(transaction)]).toEqual(['', '']);
            expect(transaction.fieldsNotCoveredBySignature()).toEqual(['SponsorSignature']);
            expect(notSignedAsShown(json, xrpl)).toEqual([]);
        });

        it('the signatures of a signed transaction are fields of its bytes, not of the signed bytes', () => {
            // the compare of a transaction that the app signed, read back
            expect(notSignedAsShown(MULTI_SIGNED, xrpl)).toEqual([]);
        });
    });

    describe('a name for which the node gives other details than the built-in table', () => {
        // the definitions as the app prepares them for a network of its configuration: with the list of the
        // known names that the node gives in another way
        const prepared = (source: any, family: 'xrpl' | 'xahau', change: (data: ReturnType<typeof normalizeDefinitions>) => void = () => undefined) => {
            const data = normalizeDefinitions(source, family === 'xahau' ? 'XAH' : 'XRP');
            change(data);
            return createNetworkDefinitions(withBuiltInFlagNames(data, family), family === 'xahau' ? 'XAH' : 'XRP');
        };
        const field = (data: any, name: string) => data.FIELDS.find(([item]: [string]) => item === name)[1];
        const swapTypes = (data: any) => {
            [data.TRANSACTION_TYPES.Payment, data.TRANSACTION_TYPES.TrustSet] = [data.TRANSACTION_TYPES.TrustSet, data.TRANSACTION_TYPES.Payment];
        };
        const payment = { ...common, TransactionType: 'Payment', Destination: B, Amount: '1', DestinationTag: 5 };
        const KINDS: [string, (data: any) => void, Record<string, any>, string[]][] = [
            ['a transaction type', swapTypes, payment, ['Payment']],
            ['a transaction type of an inner transaction of a Batch', swapTypes, XRPL_REQUESTS['Batch, inner transactions'], ['Payment']],
            ['a transaction type as a permission value', swapTypes, XRPL_REQUESTS['DelegateSet, permission as a number'], ['TrustSet']],
            ['a field', (data) => { field(data, 'DestinationTag').nth = 250; }, payment, ['DestinationTag']],
            ['a field inside an object', (data) => { field(data, 'MemoData').nth = 250; }, { ...payment, Memos: [{ Memo: { MemoData: 'AB' } }] }, ['MemoData']],
            ['a field inside an inner transaction of a Batch', (data) => { field(data, 'DestinationTag').nth = 250; }, XRPL_REQUESTS['Batch, inner transactions'], ['DestinationTag']],
            ['a field whose type name has another code', (data) => { data.TYPES.UInt8 = 77; }, XRPL_REQUESTS.AccountSet, ['TickSize']],
        ];
        const refusal = (transaction: any, atReview = false, multiSign = false) => {
            try { transaction.assertSigningFields(atReview, multiSign); return ''; } catch (error: any) { return String(error.message); }
        };
        // the answer of the user to the question before the signature, as the alert gives it
        const answer = (yes: boolean) => jest.mocked(Navigator.showAlertModal).mockImplementation(((props: any) => {
            props.onDismissed();
            if (yes) props.buttons.find((button: any) => button.testID === 'node-details-confirm-continue-button').onPress();
        }) as any);
        const signAnd = async (transaction: any, multiSign = false) => {
            transaction.prepare = jest.fn(async () => undefined);
            let result = 'pending';
            transaction.sign({ address: A }, multiSign).then(() => { result = 'signed'; }, (error: any) => { result = `stopped: ${error?.message}`; });
            for (let turn = 0; turn < 5; turn++) await new Promise((resolve) => { setImmediate(resolve); });
            return result;
        };

        it.each(KINDS)('%s: the names of the request that use it', (_name, change, json, names) => {
            const definitions = prepared(realXrpl, 'xrpl', change);
            expect(namesWithOtherDetails(json, definitions)).toEqual(names);
            // a request that does not use such a name has none; definitions without a list have none
            expect(namesWithOtherDetails(XRPL_REQUESTS.OfferCancel, definitions)).toEqual([]);
            expect(namesWithOtherDetails(json, tableWith(realXrpl, change))).toEqual([]);
            expect(namesWithOtherDetails(json, undefined)).toEqual([]);
        });

        it.each(KINDS)('%s: the request is not refused; the review has the names, and nothing is signed before the user confirms', async (_name, change, json, names) => {
            jest.mocked(NetworkService.getNetworkDefinitions).mockReturnValue(prepared(realXrpl, 'xrpl', change));
            const multiSign = false;
            const make = () => TransactionFactory.fromJson(JSON.parse(JSON.stringify(json)), [MixingTypes.Sign]) as any;
            const transaction = make();
            // not a refusal: at the review start and before the signature
            expect([refusal(transaction, true, multiSign), refusal(transaction, false, multiSign)]).toEqual(['', '']);
            expect(transaction.namesWithOtherNodeDetails()).toEqual(names);
            // the check of the vault: not confirmed, not signed
            expect(() => transaction.assertOtherNodeDetailsConfirmed()).toThrow(otherNodeDetailsText(names));
            // the user says no (or closes the question): the signing step does not open
            answer(false);
            expect(await signAnd(transaction, multiSign)).toBe('stopped: undefined');
            expect(Navigator.showAlertModal).toHaveBeenCalledTimes(1);
            const question = jest.mocked(Navigator.showAlertModal).mock.calls[0][0] as any;
            expect(question.type).toBe('warning');
            expect(question.text).toContain(otherNodeDetailsText(names));
            expect(question.text).toContain('Are you sure you want to sign it?');
            expect(question.buttons.map((button: any) => [button.testID, button.type])).toEqual([
                ['node-details-confirm-continue-button', undefined], ['node-details-confirm-cancel-button', 'dismiss'],
            ]);
            expect(Navigator.showOverlay).not.toHaveBeenCalled();
            expect(() => transaction.assertOtherNodeDetailsConfirmed()).toThrow();
            // the user says yes: the signing step opens, and the check of the vault agrees
            answer(true);
            const second = make();
            expect(await signAnd(second, multiSign)).toBe('pending');
            expect(Navigator.showOverlay).toHaveBeenCalledTimes(1);
            expect(() => second.assertOtherNodeDetailsConfirmed()).not.toThrow();
        });

        it('multi sign: the same question', async () => {
            jest.mocked(NetworkService.getNetworkDefinitions).mockReturnValue(prepared(realXrpl, 'xrpl', swapTypes));
            const transaction = TransactionFactory.fromJson({ ...payment, SigningPubKey: '' } as any, [MixingTypes.Sign]) as any;
            answer(false);
            expect(await signAnd(transaction, true)).toBe('stopped: undefined');
            expect(Navigator.showOverlay).not.toHaveBeenCalled();
            answer(true);
            expect(await signAnd(transaction, true)).toBe('pending');
            expect(Navigator.showOverlay).toHaveBeenCalledTimes(1);
        });

        it('a request that uses no such name has no question and no warning, on the same node', async () => {
            jest.mocked(NetworkService.getNetworkDefinitions).mockReturnValue(prepared(realXrpl, 'xrpl', swapTypes));
            const transaction = TransactionFactory.fromJson({ ...XRPL_REQUESTS.OfferCancel } as any, [MixingTypes.Sign]) as any;
            expect(transaction.namesWithOtherNodeDetails()).toEqual([]);
            expect(() => transaction.assertOtherNodeDetailsConfirmed()).not.toThrow();
            expect(await signAnd(transaction)).toBe('pending');
            expect(Navigator.showAlertModal).not.toHaveBeenCalled();
            expect(Navigator.showOverlay).toHaveBeenCalledTimes(1);
        });

        it('what the user confirmed is the list of that moment: a name that comes later is not confirmed', () => {
            jest.mocked(NetworkService.getNetworkDefinitions).mockReturnValue(
                prepared(realXrpl, 'xrpl', (data) => { field(data, 'InvoiceID').nth = 250; field(data, 'DestinationTag').nth = 251; }),
            );
            const transaction = TransactionFactory.fromJson({ ...payment } as any, [MixingTypes.Sign]) as any;
            expect(transaction.namesWithOtherNodeDetails()).toEqual(['DestinationTag']);
            transaction.confirmOtherNodeDetails(transaction.namesWithOtherNodeDetails());
            expect(() => transaction.assertOtherNodeDetailsConfirmed()).not.toThrow();
            // the payment of a service fee uses a field that the request does not have
            const fee = { TransactionType: 'Payment', Account: A, Destination: B, Amount: '5', InvoiceID: HASH };
            expect(() => transaction.assertOtherNodeDetailsConfirmed(fee)).toThrow(otherNodeDetailsText(['InvoiceID']));
            // with a service fee the list has the names of that payment too: for the transaction, and for the
            // review that knows the fee before the transaction does
            expect(transaction.namesWithOtherNodeDetails(true)).toEqual(['DestinationTag', 'InvoiceID']);
            transaction.ServiceFee = 5;
            expect(transaction.namesWithOtherNodeDetails()).toEqual(['DestinationTag', 'InvoiceID']);
            expect(() => transaction.assertOtherNodeDetailsConfirmed()).toThrow(otherNodeDetailsText(['InvoiceID']));
            // what is confirmed is the list that was shown, not a list that is made again
            transaction.confirmOtherNodeDetails(['DestinationTag']);
            expect(() => transaction.assertOtherNodeDetailsConfirmed()).toThrow(otherNodeDetailsText(['InvoiceID']));
            transaction.confirmOtherNodeDetails(['DestinationTag', 'InvoiceID']);
            expect(() => transaction.assertOtherNodeDetailsConfirmed(fee)).not.toThrow();
            expect(() => transaction.assertOtherNodeDetailsConfirmed()).not.toThrow();
        });

        it('the fields that are added before the signature are in the list that the user confirms', async () => {
            // the request has no LastLedgerSequence and no NetworkID: they are added after the question
            jest.mocked(NetworkService.getNetworkDefinitions).mockReturnValue(
                prepared(realXrpl, 'xrpl', (data) => { field(data, 'LastLedgerSequence').nth = 250; field(data, 'NetworkID').nth = 251; }),
            );
            jest.spyOn(LedgerService, 'getLedgerStatus').mockReturnValue({ LastLedger: 1000 } as any);
            const request = { TransactionType: 'Payment', Account: A, Destination: B, Amount: '1', Fee: '12', Sequence: 7 };
            const transaction = TransactionFactory.fromJson({ ...request } as any, [MixingTypes.Sign]) as any;
            expect(transaction.JsonForSigning).not.toHaveProperty('LastLedgerSequence');
            expect(transaction.namesWithOtherNodeDetails()).toEqual(['LastLedgerSequence', 'NetworkID']);
            answer(true);
            expect(await signAnd(transaction)).toBe('pending');
            expect(Navigator.showOverlay).toHaveBeenCalledTimes(1);
            // the vault adds the fields, and then holds the names against what the user confirmed
            transaction.populateFields();
            expect(transaction.JsonForSigning.LastLedgerSequence).toBeGreaterThan(1000);
            expect(() => transaction.assertOtherNodeDetailsConfirmed()).not.toThrow();
            // also the names of the signature itself
            for (const name of ['SigningPubKey', 'TxnSignature', 'Signers', 'BatchSigners', 'Fee', 'Sequence', 'Account']) {
                jest.mocked(NetworkService.getNetworkDefinitions)
                    .mockReturnValue(prepared(realXrpl, 'xrpl', (data) => { field(data, name).nth = 250; }));
                const other = TransactionFactory.fromJson({ TransactionType: 'Payment', Destination: B, Amount: '1' } as any, [MixingTypes.Sign]) as any;
                expect([name, other.namesWithOtherNodeDetails()]).toEqual([name, [name]]);
            }
        });

        it('a name that the table does not know, with a code or a place of the table: in the bytes it is the built-in name', async () => {
            // a node without two known names, with other names for their code and their place
            const definitions = prepared(realXrpl, 'xrpl', (data) => {
                data.TRANSACTION_TYPES.FutureGift = data.TRANSACTION_TYPES.OfferCancel;
                delete data.TRANSACTION_TYPES.OfferCancel;
                const place = { ...field(data, 'OfferSequence') };
                data.FIELDS = data.FIELDS.filter(([name]: [string]) => name !== 'OfferSequence');
                data.FIELDS.push(['Note', place]);
            });
            const json = { ...common, TransactionType: 'FutureGift', Note: 7 };
            // the bytes are the bytes of the known names, and they read back as the request with these definitions
            expect(binary.decode(binary.encode(json, definitions), xrpl)).toMatchObject({ TransactionType: 'OfferCancel', OfferSequence: 7 });
            expect(compareWithBytes(json, definitions).notAsShown).toEqual([]);
            expect(namesWithOtherDetails(json, definitions)).toEqual(['FutureGift', 'Note']);
            jest.mocked(NetworkService.getNetworkDefinitions).mockReturnValue(definitions);
            const transaction = TransactionFactory.fromJson(JSON.parse(JSON.stringify(json)), [MixingTypes.Sign]) as any;
            expect(transaction.namesWithOtherNodeDetails()).toEqual(['FutureGift', 'Note']);
            answer(false);
            expect(await signAnd(transaction)).toBe('stopped: undefined');
            expect(String((jest.mocked(Navigator.showAlertModal).mock.calls[0][0] as any).text)).toContain(': FutureGift, Note.');
            expect(Navigator.showOverlay).not.toHaveBeenCalled();
        });

        it('a permission for a transaction type as a number, on a node that names that code in another way', () => {
            const definitions = prepared(realXrpl, 'xrpl', swapTypes);
            const delegate = (PermissionValue: unknown) => ({
                ...common, TransactionType: 'DelegateSet', Authorize: B, Permissions: [{ Permission: { PermissionValue } }],
            });
            const { Payment, TrustSet, OfferCancel } = normalizeDefinitions(realXrpl).TRANSACTION_TYPES;
            // the number is the code of the type + 1: the node gives it the name of the other type
            expect(binary.decode(binary.encode(delegate(Payment + 1), definitions), definitions).Permissions[0].Permission.PermissionValue)
                .toBe('TrustSet');
            expect(namesWithOtherDetails(delegate(Payment + 1), definitions)).toEqual(['Payment']);
            expect(namesWithOtherDetails(delegate(TrustSet + 1), definitions)).toEqual(['TrustSet']);
            // a code that the node names as the table does, and a permission that is not for a transaction type
            expect(namesWithOtherDetails(delegate(OfferCancel + 1), definitions)).toEqual([]);
            expect(namesWithOtherDetails(delegate(65537), definitions)).toEqual([]);
            expect(namesWithOtherDetails(delegate('TrustlineAuthorize'), definitions)).toEqual([]);
            // through the transaction class: the warning and the check before the signature
            jest.mocked(NetworkService.getNetworkDefinitions).mockReturnValue(definitions);
            const transaction = TransactionFactory.fromJson(delegate(Payment + 1) as any, [MixingTypes.Sign]) as any;
            expect(transaction.namesWithOtherNodeDetails()).toEqual(['Payment']);
            expect(() => transaction.assertOtherNodeDetailsConfirmed()).toThrow(otherNodeDetailsText(['Payment']));
            // on the real table a number has no such name
            expect(namesWithOtherDetails(delegate(Payment + 1), prepared(realXrpl, 'xrpl'))).toEqual([]);
        });

        it('a question that does not come is not a yes, and does not leave the signing open', async () => {
            jest.mocked(NetworkService.getNetworkDefinitions).mockReturnValue(prepared(realXrpl, 'xrpl', swapTypes));
            const make = () => TransactionFactory.fromJson({ ...payment } as any, [MixingTypes.Sign]) as any;
            // another alert is open: the alert is not shown
            jest.mocked(Navigator.showAlertModal).mockImplementation((async () => false) as any);
            expect(await signAnd(make())).toBe('stopped: undefined');
            // the alert fails
            jest.mocked(Navigator.showAlertModal).mockImplementation((async () => { throw new Error('no alert'); }) as any);
            expect(await signAnd(make())).toBe('stopped: undefined');
            jest.mocked(Navigator.showAlertModal).mockImplementation((() => { throw new Error('no alert'); }) as any);
            expect(await signAnd(make())).toBe('stopped: undefined');
            expect(Navigator.showOverlay).not.toHaveBeenCalled();
        });

        it('a name in a text for the user: only a name in the form of a name, the names of the built-in table first', () => {
            expect(nameForText('DestinationTag')).toBe('DestinationTag');
            for (const text of ['two words', 'Line\nbreak', 'Right\u202Eleft', 'x'.repeat(65), '', '9Lives', 5, undefined]) {
                expect([text, nameForText(text)]).toEqual([text, 'Unknown']);
            }
            // names of the node before names of the table in the list: the names of the table are shown first
            const names = ['Aaa', 'Bbb', 'Ccc', 'Ddd', 'Eee', 'not a name', 'Payment', 'DestinationTag'];
            expect(otherNodeDetailsText(names)).toContain(' for: Payment, DestinationTag, Aaa, Bbb, Ccc (+3). ');
            // names that are not names are one word in the list
            expect(otherNodeDetailsText(['a b', 'c d', 'Payment'])).toContain(' for: Payment, Unknown. ');
        });

        it('only in the mode "warn": in the mode "log" there is no warning and no question', async () => {
            jest.mocked(NetworkService.getNetworkDefinitions).mockReturnValue(prepared(realXrpl, 'xrpl', swapTypes));
            DefinitionsCheck.mode = 'log';
            const transaction = TransactionFactory.fromJson({ ...payment } as any, [MixingTypes.Sign]) as any;
            expect(transaction.namesWithOtherNodeDetails()).toEqual([]);
            expect(() => transaction.assertOtherNodeDetailsConfirmed()).not.toThrow();
            expect(await signAnd(transaction)).toBe('pending');
            expect(Navigator.showAlertModal).not.toHaveBeenCalled();
        });

        it('the text has the names only, and a short list of them', () => {
            const definitions = prepared(realXrpl, 'xrpl', (data) => {
                for (const name of ['Destination', 'Amount', 'DestinationTag', 'Fee', 'Sequence', 'Account', 'SigningPubKey']) field(data, name).nth += 100;
            });
            const names = namesWithOtherDetails(payment, definitions);
            expect(names.length).toBe(7);
            const text = otherNodeDetailsText(names);
            expect(text).toContain('This node gives other network details than Xaman knows for: ');
            expect(text).toContain('(+2)');
            for (const value of [A, B, '12']) expect(text).not.toContain(value);
        });

        it('the real networks: no request of the corpus and of the request forms has such a name', () => {
            const tables = { xrpl: prepared(realXrpl, 'xrpl'), xahau: prepared(realXahau, 'xahau') };
            const root = path.resolve(__dirname, '../../transactions');
            const files = ['genuine', 'pseudo', 'fallback'].flatMap((folder) =>
                fs.readdirSync(`${root}/${folder}/__tests__/fixtures`).filter((file) => file.endsWith('.json'))
                    .map((file) => `${root}/${folder}/__tests__/fixtures/${file}`));
            const corpus = files.flatMap((file) => {
                const content = JSON.parse(fs.readFileSync(file, 'utf8'));
                return (content.tx ? [content] : Object.values(content)).map((entry: any) => entry?.tx)
                    .filter((tx: any) => tx && typeof tx === 'object');
            });
            expect(corpus.length).toBeGreaterThanOrEqual(75);
            let checked = 0;
            for (const [family, definitions] of Object.entries(tables)) {
                expect((definitions.rawDefinitions as any).__xamanChangedNames).toEqual({ types: [], transactionTypes: [], fields: [], codes: {} });
                const requests = [...corpus, ...Object.values(family === 'xrpl' ? XRPL_REQUESTS : XAHAU_REQUESTS)];
                for (const json of requests) {
                    expect(namesWithOtherDetails(json, definitions)).toEqual([]);
                    checked += 1;
                }
                jest.mocked(NetworkService.getNetworkDefinitions).mockReturnValue(definitions);
                for (const json of Object.values(family === 'xrpl' ? XRPL_REQUESTS : XAHAU_REQUESTS).filter((item) => item.TransactionType)) {
                    const transaction = TransactionFactory.fromJson(JSON.parse(JSON.stringify(json)), [MixingTypes.Sign]) as any;
                    transaction.ServiceFee = 5;
                    expect(transaction.namesWithOtherNodeDetails()).toEqual([]);
                    expect(() => transaction.assertOtherNodeDetailsConfirmed()).not.toThrow();
                }
            }
            expect(checked).toBeGreaterThan(170);
        });
    });

    describe('a signature is not a part of a request', () => {
        const payment = { ...common, TransactionType: 'Payment', Destination: B, Amount: '1' };
        const refusal = (transaction: any, atReview = false, multiSign = false) => {
            try { transaction.assertSigningFields(atReview, multiSign); return ''; } catch (error: any) { return String(error.message); }
        };

        it.each([
            ['TxnSignature', { ...payment, TxnSignature: 'ABCD' }],
            ['Signers', MULTI_SIGNED],
            ['Signers', { ...payment, Signers: [] }],
        ] as [string, Record<string, any>][])('a request with %s at its top is refused, at the review start and before the signature', (name, json) => {
            const transaction = TransactionFactory.fromJson(JSON.parse(JSON.stringify(json)), [MixingTypes.Sign]);
            expect(refusal(transaction, true)).toBe(notSignedAsShownText([name]));
            expect(refusal(transaction)).toBe(notSignedAsShownText([name]));
            // the paths without a transaction class
            expect(() => assertSignedAsShown(json, xrpl)).toThrow(`: ${name}`);
            // the same request without it is signed
            const clean = TransactionFactory.fromJson(JSON.parse(JSON.stringify({ ...json, [name]: undefined })), [MixingTypes.Sign]);
            expect([refusal(clean, true), refusal(clean)]).toEqual(['', '']);
        });

        it('a request for one of several signers can have the signatures of the other signers, as before', () => {
            const transaction = TransactionFactory.fromJson(JSON.parse(JSON.stringify(MULTI_SIGNED)), [MixingTypes.Sign]);
            expect([refusal(transaction, true, true), refusal(transaction, false, true)]).toEqual(['', '']);
            // only for such a request
            expect(refusal(transaction, true)).toBe(notSignedAsShownText(['Signers']));
            expect(refusal(transaction)).toBe(notSignedAsShownText(['Signers']));
            // the signature field of a single signature is not a part of it
            const single = TransactionFactory.fromJson({ ...JSON.parse(JSON.stringify(MULTI_SIGNED)), TxnSignature: 'ABCD' }, [MixingTypes.Sign]);
            expect(refusal(single, false, true)).toBe(notSignedAsShownText(['TxnSignature']));
            // a field that the bytes would lose inside the signatures of the other signers is refused there too
            jest.mocked(NetworkService.getNetworkDefinitions).mockReturnValue(without(realXrpl, 'TxnSignature'));
            const lost = TransactionFactory.fromJson(JSON.parse(JSON.stringify(MULTI_SIGNED)), [MixingTypes.Sign]);
            expect(refusal(lost, false, true)).toContain('Signers[0].Signer.TxnSignature');
            // what the signing library does with such a request: the signature of this signer next to the other ones
            const other = derive.passphrase('Signed as shown regression, a second signer');
            const first = binary.decode(sign({ ...payment, SigningPubKey: '' }, other.signAs(String(other.address)), xrpl).signedTransaction, xrpl);
            const second = binary.decode(
                sign({ ...payment, SigningPubKey: '', Signers: first.Signers }, signer.signAs(B), xrpl).signedTransaction, xrpl,
            ) as any;
            expect(second.Signers.map((item: any) => item.Signer.Account).sort()).toEqual([B, String(other.address)].sort());
        });

        it('the bytes to sign start with the mark of the kind of thing that was reviewed', () => {
            const hash = HASH.toUpperCase();
            const key = signer.keypair.publicKey as string;
            // what the signing library prepares for a card, for each kind
            const prepared = {
                transaction: rawSigning.prepare({ ...payment }, key, false, xrpl).message,
                multiSign: rawSigning.prepare({ ...payment, SigningPubKey: '' }, key, true, xrpl).message,
                claim: rawSigning.prepare({ TransactionType: 'PaymentChannelAuthorize', Channel: hash, Amount: '10' }, key, false, xrpl).message,
                batchSigner: utils.batchSignerSigningData(JSON.parse(JSON.stringify(XRPL_REQUESTS['Batch, inner transactions'])), B, xrpl),
            } as Record<keyof typeof SIGNING_PREFIX, string>;
            expect(Object.keys(prepared).sort()).toEqual(Object.keys(SIGNING_PREFIX).sort());
            for (const kind of Object.keys(SIGNING_PREFIX) as (keyof typeof SIGNING_PREFIX)[]) {
                expect([kind, String(prepared[kind]).slice(0, 8).toUpperCase()]).toEqual([kind, SIGNING_PREFIX[kind]]);
                for (const other of Object.keys(SIGNING_PREFIX) as (keyof typeof SIGNING_PREFIX)[]) {
                    const check = () => assertSigningBytes(other, prepared[kind]);
                    if (other === kind) expect(check).not.toThrow();
                    else expect(check).toThrow(notSignedAsShownText(['TransactionType']));
                }
            }
            // bytes without a mark, the bytes of a transaction itself, and nothing
            const bytes = binary.encode(payment, xrpl);
            for (const message of [bytes, bytes.toLowerCase(), '', undefined, null, 5, SIGNING_PREFIX.transaction.slice(0, 6)]) {
                for (const kind of Object.keys(SIGNING_PREFIX) as (keyof typeof SIGNING_PREFIX)[]) {
                    expect(() => assertSigningBytes(kind, message)).toThrow(notSignedAsShownText(['TransactionType']));
                }
            }
            expect(() => assertSigningBytes('transaction', prepared.transaction.toLowerCase())).not.toThrow();
        });
    });
});
