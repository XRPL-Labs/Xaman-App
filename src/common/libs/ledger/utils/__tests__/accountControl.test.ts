import { binary, XrplDefinitions } from 'xrpl-accountlib';
import NetworkService from '@services/NetworkService';
import { TransactionFactory } from '@common/libs/ledger/factory';
import { TransactionTypes, PseudoTransactionTypes } from '@common/libs/ledger/types/enums';
import { isAccountControlRequest } from '../accountControl';

jest.mock('@services/NetworkService');

const A = 'rKymSQrwRF8DcwEzyAgNLMaaSKYSMfJNDY';
const B = 'rJhJRkh1cuG7T8biiGtMDNVVjYpAY71r9D';
const common = { Account: A, Fee: '12', Sequence: 1 };
const token = { currency: 'USD', issuer: B, value: '1' };

const json: Record<string, any> = {
    Payment: { ...common, TransactionType: 'Payment', Destination: B, Amount: '1000000' },
    PaymentTokenSendMax: { ...common, TransactionType: 'Payment', Destination: B, Amount: token, SendMax: '1000000' },
    OfferCreate: { ...common, TransactionType: 'OfferCreate', TakerGets: '1000000', TakerPays: token },
    EscrowCreate: { ...common, TransactionType: 'EscrowCreate', Destination: B, Amount: '1', FinishAfter: 1 },
    CheckCreate: { ...common, TransactionType: 'CheckCreate', Destination: B, SendMax: '1' },
    TrustSet: { ...common, TransactionType: 'TrustSet', LimitAmount: token },
    AccountSet: { ...common, TransactionType: 'AccountSet', SetFlag: 4 },
    AccountDelete: { ...common, TransactionType: 'AccountDelete', Destination: B },
    DelegateSet: {
        ...common, TransactionType: 'DelegateSet', Authorize: B,
        Permissions: [{ Permission: { PermissionValue: 'Payment' } }],
    },
    DelegateSetNotCritical: {
        ...common, TransactionType: 'DelegateSet', Authorize: B,
        Permissions: [{ Permission: { PermissionValue: 'TrustSet' } }],
    },
    DelegateSetRevoke: { ...common, TransactionType: 'DelegateSet', Authorize: B, Permissions: [] },
    SetRegularKey: { ...common, TransactionType: 'SetRegularKey', RegularKey: B },
    SetRegularKeyRemove: { ...common, TransactionType: 'SetRegularKey' },
    SignerListSet: {
        ...common, TransactionType: 'SignerListSet', SignerQuorum: 1,
        SignerEntries: [{ SignerEntry: { Account: B, SignerWeight: 1 } }],
    },
};

const inner = (transaction: Record<string, any>) => ({
    RawTransaction: { ...transaction, Fee: '0', SigningPubKey: '', Flags: 0x40000000 },
});
const batch = (...names: string[]) => ({
    ...common, TransactionType: 'Batch', Flags: 65536, RawTransactions: names.map((name) => inner(json[name])),
});

beforeEach(() => {
    jest.spyOn(NetworkService, 'getNetworkDefinitions')
        .mockReturnValue(new XrplDefinitions(binary.DEFAULT_DEFINITIONS));
});
afterEach(() => jest.restoreAllMocks());

describe('isAccountControlRequest', () => {
    const cases: [string, boolean][] = [
        ['Payment', false], ['PaymentTokenSendMax', false], ['OfferCreate', false], ['EscrowCreate', false],
        ['CheckCreate', false], ['TrustSet', false], ['AccountSet', false], ['AccountDelete', false],
        ['DelegateSet', true], ['DelegateSetNotCritical', true], ['DelegateSetRevoke', true],
        ['SetRegularKey', true], ['SetRegularKeyRemove', true], ['SignerListSet', true],
    ];

    it.each(cases)('raw JSON %s → %s', (name, expected) => {
        expect(isAccountControlRequest(json[name])).toBe(expected);
    });

    it.each(cases)('transaction class %s → %s', (name, expected) => {
        const transaction = TransactionFactory.fromJson({ ...json[name] });
        expect(transaction.Type).toBe(json[name].TransactionType);
        expect(isAccountControlRequest(transaction)).toBe(expected);
    });

    const batches: [string, string[], boolean][] = [
        ['only Payments', ['Payment', 'PaymentTokenSendMax'], false],
        ['an inner SetRegularKey', ['Payment', 'SetRegularKey'], true],
        ['an inner SignerListSet first', ['SignerListSet', 'Payment'], true],
        ['an inner DelegateSet', ['Payment', 'DelegateSet'], true],
        ['an inner DelegateSet that is not critical', ['DelegateSetNotCritical', 'Payment'], true],
        ['a TrustSet and an offer', ['TrustSet', 'OfferCreate'], false],
        ['no inner transactions', [], false],
    ];

    it.each(batches)('raw JSON Batch with %s', (_name, names, expected) => {
        expect(isAccountControlRequest(batch(...names))).toBe(expected);
    });

    it.each(batches)('Batch class with %s', (_name, names, expected) => {
        const transaction = TransactionFactory.fromJson(batch(...names) as any);
        expect(transaction.Type).toBe(TransactionTypes.Batch);
        // the class gives the inner transactions without the { RawTransaction } wrapper (none: no field)
        const inside: any[] = (transaction as any).RawTransactions || [];
        expect(inside.map((entry) => entry.TransactionType)).toEqual(names.map((name) => json[name].TransactionType));
        expect(isAccountControlRequest(transaction)).toBe(expected);
    });

    it('reads a Batch with inner transactions that have no wrapper', () => {
        expect(isAccountControlRequest({ TransactionType: 'Batch', RawTransactions: [json.SetRegularKey] })).toBe(true);
        expect(isAccountControlRequest({ TransactionType: 'Batch', RawTransactions: [json.Payment] })).toBe(false);
    });

    it('reads the type of a transaction class (Type) and of raw JSON (TransactionType)', () => {
        expect(isAccountControlRequest({ Type: 'SetRegularKey' })).toBe(true);
        expect(isAccountControlRequest({ Type: 'SignerListSet', TransactionType: undefined })).toBe(true);
        expect(isAccountControlRequest({ Type: 'Batch', RawTransactions: [json.SignerListSet] })).toBe(true);
        expect(isAccountControlRequest({ Type: 'Payment' })).toBe(false);
    });

    it('does not read RawTransactions of a type that is not a Batch', () => {
        expect(isAccountControlRequest({ ...json.Payment, RawTransactions: [inner(json.SetRegularKey)] })).toBe(false);
    });

    it('is false for a pseudo transaction (SignIn)', () => {
        const signIn = TransactionFactory.getPseudoTransaction({} as any, PseudoTransactionTypes.SignIn);
        expect(signIn.Type).toBe('SignIn');
        expect(isAccountControlRequest(signIn)).toBe(false);
    });

    it('is false for a type that the app does not know', () => {
        const transaction = TransactionFactory.fromJson({ ...common, TransactionType: 'SetRegularKeyV2' } as any);
        expect(isAccountControlRequest(transaction)).toBe(false);
        expect(isAccountControlRequest({ TransactionType: 'setregularkey' })).toBe(false);
        expect(isAccountControlRequest({ TransactionType: 'DelegateSetV2' })).toBe(false);
    });

    it.each([
        undefined, null, '', 'SetRegularKey', 0, 1, true, [], [json.SetRegularKey], {},
        { TransactionType: 5 }, { TransactionType: ['SetRegularKey'] }, { TransactionType: { a: 'SignerListSet' } },
        { TransactionType: 'Batch' }, { TransactionType: 'Batch', RawTransactions: 'SetRegularKey' },
        { TransactionType: 'Batch', RawTransactions: {} },
        { TransactionType: 'Batch', RawTransactions: [null, undefined, 1, 'SetRegularKey', {}, { RawTransaction: 3 }] },
    ])('is false for bad input %#', (input) => {
        expect(isAccountControlRequest(input)).toBe(false);
    });

    it('is false, without an error, when a field throws', () => {
        const thrower = Object.defineProperty({ TransactionType: 'Batch' }, 'RawTransactions', {
            get: () => { throw new Error('no'); },
        });
        expect(isAccountControlRequest(thrower)).toBe(false);
    });

    it('stops at a Batch that holds itself', () => {
        const loop: any = { TransactionType: 'Batch', RawTransactions: [] };
        loop.RawTransactions.push({ RawTransaction: loop });
        expect(isAccountControlRequest(loop)).toBe(false);
    });

    it('finds a key change in a Batch in a Batch, to the depth limit', () => {
        const wrap = (transaction: any) => ({
            TransactionType: 'Batch', RawTransactions: [{ RawTransaction: transaction }],
        });
        expect(isAccountControlRequest(wrap(wrap(wrap(json.SetRegularKey))))).toBe(true);
        expect(isAccountControlRequest(wrap(wrap(wrap(wrap(json.SetRegularKey)))))).toBe(false);
    });
});
