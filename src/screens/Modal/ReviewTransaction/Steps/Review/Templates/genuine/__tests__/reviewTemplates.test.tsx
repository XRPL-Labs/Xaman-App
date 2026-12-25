import { omit } from 'lodash';
import React from 'react';
import { InteractionManager, Text } from 'react-native';
import renderer, { act, ReactTestRenderer } from 'react-test-renderer';
import { binary, XrplDefinitions } from 'xrpl-accountlib';

import LedgerService from '@services/LedgerService';
import NetworkService from '@services/NetworkService';
import ResolverService from '@services/ResolverService';
import DataStorage from '@store/storage';

import {
    AMMClawback,
    Batch,
    Clawback,
    EscrowCreate,
    FallbackTransaction,
    LedgerStateFix,
    OracleSet,
} from '@common/libs/ledger/transactions';
import { withBuiltInFlagNames } from '@common/libs/ledger/utils/checkDefinitions';
import { createNetworkDefinitions } from '@common/libs/ledger/utils/normalizeDefinitions';
import realXrpl from '@common/libs/ledger/utils/__tests__/fixtures/definitions/real-2026-12-04/xrpl-mainnet-2.json';
import realXahau from '@common/libs/ledger/utils/__tests__/fixtures/definitions/real-2026-12-04/xahau-mainnet.json';

import { AmountText, JsonTree } from '@components/General';
import { AccountElement, CurrencyElement, FeePicker } from '@components/Modules';
import UniversalTransactionWarning from '@components/Modules/TransactionData/UniversalTransactionWarning';

import TrustSetTemplate from '../TrustSet';
import AccountSetTemplate from '../AccountSet';
import AMMClawbackTemplate from '../AMMClawback';
import ClawbackTemplate from '../Clawback';
import EscrowCreateTemplate from '../EscrowCreate';
import LedgerStateFixTemplate from '../LedgerStateFix';
import BatchTemplate from '../Batch';
import OracleSetTemplate, { signedNumber } from '../OracleSet';
import { FallbackTemplate } from '../../fallback';

jest.mock('@services/NetworkService');
jest.mock('@services/LedgerService');
// the token block of the TrustSet review asks the token list and the store: no real request in these tests
jest.mock('@services/BackendService', () => ({
    __esModule: true,
    default: { getCuratedIOUs: jest.fn(() => Promise.resolve({ details: {} })) },
}));
jest.mock('@store/repositories/currency', () => ({ __esModule: true, default: { findOne: jest.fn() } }));

const Issuer = 'rhpHaFggC92ELty3n3yDEtuFgWxXWkUFET';
const Holder = 'rUwaiErsYE5kibUUtaPczXZVVd73VNy4R9';
const BookDirectory = '7E7B4A4BA5F2A0C3D7A9C0E2D0D7C6B5A4F3E2D1C0B0A0905038D7EA4C68000';

const ammClawback = {
    TransactionType: 'AMMClawback',
    Account: Issuer,
    Holder,
    Asset: { currency: 'USD', issuer: Issuer },
    Asset2: { currency: 'XRP' },
    Amount: { currency: 'USD', issuer: Issuer, value: '1000' },
    Fee: '12',
    Sequence: 5,
};

const ledgerStateFix = {
    TransactionType: 'LedgerStateFix',
    Account: Holder,
    LedgerFixType: 1,
    Owner: Issuer,
    Fee: '200000',
    Sequence: 13,
};

const xChainCommit = {
    TransactionType: 'XChainCommit',
    Account: Holder,
    XChainBridge: {
        LockingChainDoor: Issuer,
        LockingChainIssue: { currency: 'XRP' },
        IssuingChainDoor: 'rHb9CJAWyB4rj91VRWn96DkukG4bwdtyTh',
        IssuingChainIssue: { currency: 'XRP' },
    },
    XChainClaimID: '13F',
    Amount: '10000',
    OtherChainDestination: Issuer,
    Fee: '0',
    Sequence: 6,
    SigningPubKey: '',
    Flags: 0x40000000,
};

const batchOf = (inner: Record<string, any>): Batch =>
    new Batch({
        TransactionType: 'Batch',
        Account: Issuer,
        Fee: '40',
        Sequence: 5,
        Flags: 0x00010000,
        RawTransactions: [{ RawTransaction: inner }],
    } as any);

const render = (Template: any, transaction: any): ReactTestRenderer => {
    let tree: ReactTestRenderer;
    act(() => {
        tree = renderer.create(
            <Template
                transaction={transaction}
                source={{ address: transaction.Account }}
                payload={{ isMultiSign: () => false, isPathFinding: () => false }}
                setLoading={() => {}}
                setReady={() => {}}
                forceRender={() => {}}
            />,
        );
    });
    return tree!;
};

const texts = (tree: ReactTestRenderer): string[] =>
    tree.root.findAllByType(Text).map((node) => ([] as any[]).concat(node.props.children).join(''));

describe('Review templates', () => {
    let storage: DataStorage;

    // issue 725: the Fix of an issuer (payload.issuerRepair = 'line', display only) is not a "Remove"; it names
    // the other account of the line as the holder and explains what the TrustSet does
    it.each([true, false])('keeps issuer line repair distinct from Remove (repair=%s)', async issuerLineRepair => {
        const originalRate = LedgerService.getAccountTransferRate;
        const rate = jest.fn().mockResolvedValue(1);
        LedgerService.getAccountTransferRate = rate;
        const transaction = { Issuer: Holder, Currency: 'ABC', Limit: 0, Flags: { tfClearNoRipple: true },
            JsonRaw: { Flags: 0x00040000 } };
        const source = { address: Issuer, flags: { defaultRipple: true },
            lines: [{ currency: { issuer: Holder, currencyCode: 'ABC' } }] };
        const props = { source, transaction, payload: { issuerRepair: issuerLineRepair ? 'line' : undefined } } as any;
        let tree!: ReactTestRenderer;
        try {
            await act(async () => { tree = renderer.create(React.createElement(TrustSetTemplate, props)); });
            expect(rate).toHaveBeenCalledWith(issuerLineRepair ? Issuer : Holder);
            expect(tree.root.findAllByType(AccountElement)[0].props.address).toBe(Holder);
            expect(tree.root.findAllByType(AmountText).map(node => node.props.value))
                .toEqual(issuerLineRepair ? [0] : []);
            expect(tree.root.findAllByProps({ testID: 'issuer-repair-holder-label' }).length > 0)
                .toBe(issuerLineRepair);
            const explanation = tree.root.findAll((node) => node.props?.testID === 'issuer-repair-explanation');
            expect(explanation.length > 0).toBe(issuerLineRepair);
            if (issuerLineRepair) {
                expect(explanation[0].props.label).toContain('No Ripple');
            }
        } finally {
            act(() => tree?.unmount());
            LedgerService.getAccountTransferRate = originalRate;
        }
    });

    // issue 725: the review of the Fix of an issuer, from the TrustSet and the notes of the dialog (display only)
    const renderRepair = async (raw: object, payload: object) => {
        const originalRate = LedgerService.getAccountTransferRate;
        LedgerService.getAccountTransferRate = jest.fn().mockResolvedValue(0);
        const transaction = { Issuer: Holder, Currency: 'ABC', Limit: 0, Flags: {}, JsonRaw: raw };
        const source = { address: Issuer, flags: { defaultRipple: false }, lines: [] };
        let tree!: ReactTestRenderer;
        await act(async () => {
            tree = renderer.create(React.createElement(TrustSetTemplate, { source, transaction, payload } as any));
        });
        LedgerService.getAccountTransferRate = originalRate;
        const byId = (testID: string) => tree.root.findAll((node) => node.props?.testID === testID);
        return { tree, byId };
    };

    it.each([
        ['another flag too (tfSetFreeze)', { Flags: 0x00140000 }],
        ['a quality field', { Flags: 0x00040000, QualityIn: 990000000 }],
        ['tfSetNoRipple', { Flags: 0x00020000 }],
    ])('the mark of the app alone is not enough: no explanation for a TrustSet with %s', async (_name, raw) => {
        const { tree, byId } = await renderRepair(raw, { issuerRepair: 'line' });
        try {
            expect(byId('issuer-repair-explanation')).toHaveLength(0);
            expect(byId('issuer-repair-holder-label')).toHaveLength(0);
        } finally {
            act(() => tree.unmount());
        }
    });

    it('tells what the dialog told: the short caution always; the strong caution, reserve and balance', async () => {
        const plain = await renderRepair({ Flags: 0x00040000 }, {
            issuerRepair: 'line', issuerRepairNotes: { exposedLines: false, reserveTooLow: false },
        });
        try {
            expect(plain.byId('issuer-repair-exposed-lines')).toHaveLength(0);
            const { label } = plain.byId('issuer-repair-explanation')[0].props;
            expect(label).toContain('your other lines of ABC');
            expect(label).not.toContain('owner reserve');
        } finally {
            act(() => plain.tree.unmount());
        }

        const told = await renderRepair({ Flags: 0x00040000 }, {
            issuerRepair: 'line',
            issuerRepairNotes: { exposedLines: true, reserve: '0.2 XAH', reserveTooLow: true },
        });
        try {
            const [strong] = told.byId('issuer-repair-exposed-lines');
            expect(strong.props.type).toBe('warning');
            expect(strong.props.label).toContain('ABC of another issuer');
            const { label } = told.byId('issuer-repair-explanation')[0].props;
            expect(label).toContain('your other lines of ABC');
            expect(label).toContain('0.2 XAH');
            expect(label).toContain('the fee is lost');
        } finally {
            act(() => told.tree.unmount());
        }
    });

    // issue 725: the AccountSet of the account settings of an issuer explains what DefaultRipple does
    it.each([
        ['defaultRipple', 'asfDefaultRipple', true],
        [undefined, 'asfDefaultRipple', false],
        ['defaultRipple', 'asfRequireAuth', false],
    ])('explains DefaultRipple only for the app-made AccountSet (%s, %s)', (issuerRepair, SetFlag, shown) => {
        const transaction = { SetFlag, isNoOperation: () => false } as any;
        let tree!: ReactTestRenderer;
        act(() => {
            tree = renderer.create(
                React.createElement(AccountSetTemplate, { transaction, payload: { issuerRepair } } as any),
            );
        });
        try {
            const explanation = tree.root.findAll(
                (node) => node.props?.testID === 'issuer-default-ripple-explanation',
            );
            expect(explanation.length > 0).toBe(shown);
            if (shown) {
                expect(explanation[0].props.label).toContain('Default Ripple');
            }
        } finally {
            act(() => tree.unmount());
        }
    });

    beforeAll(async () => {
        // the Batch template looks its inner accounts up in the store
        if (DataStorage.isDataStoreFileExist()) {
            DataStorage.wipe();
        }
        storage = new DataStorage();
        await storage.initialize();

        // run the templates' deferred work inside the test, and resolve names without the store or backend
        jest.spyOn(InteractionManager, 'runAfterInteractions').mockImplementation((task?: any) => {
            if (typeof task === 'function') task();
            return { then: jest.fn(), done: jest.fn(), cancel: jest.fn() } as any;
        });
        jest.spyOn(ResolverService, 'getAccountName').mockResolvedValue({} as any);
    });

    afterAll(() => {
        DataStorage.wipe();
        storage.close();
    });

    beforeEach(() => {
        jest.spyOn(NetworkService, 'getNetworkDefinitions').mockReturnValue(
            new XrplDefinitions(binary.DEFAULT_DEFINITIONS),
        );
    });
    afterEach(() => {
        (NetworkService.getNetworkDefinitions as jest.Mock).mockRestore();
        // the mocked NetworkService has no getAvailableNetworkFee; a test that needs it adds its own
        delete (NetworkService as any).getAvailableNetworkFee;
    });

    describe('AMMClawback', () => {
        it('shows the Holder, Asset, Asset2 and Amount it declares', () => {
            const tree = render(AMMClawbackTemplate, new AMMClawback(ammClawback as any));

            expect(Object.keys(AMMClawback.Fields).sort()).toEqual(['Amount', 'Asset', 'Asset2', 'Holder']);
            expect(texts(tree)).toEqual(expect.arrayContaining(['Holder', 'Asset', 'Asset 2', 'Amount']));
            // the holder, and the issuer of the amount under the amount (issue 638)
            expect(tree.root.findAllByType(AccountElement).map((node) => node.props.address)).toEqual([
                Holder,
                Issuer,
            ]);
            expect(
                tree.root
                    .findAllByType(CurrencyElement)
                    .map((node) => ({ currency: node.props.currency, issuer: node.props.issuer })),
            ).toEqual([
                { currency: 'USD', issuer: Issuer },
                { currency: 'XRP', issuer: undefined },
            ]);
            expect(
                tree.root
                    .findAllByType(AmountText)
                    .map((node) => ({ value: node.props.value, currency: node.props.currency })),
            ).toEqual([{ value: '1000', currency: 'USD' }]);
        });

        it('shows no amount when Amount is not set', () => {
            const tree = render(AMMClawbackTemplate, new AMMClawback({ ...ammClawback, Amount: undefined } as any));

            expect(tree.root.findAllByType(AmountText)).toHaveLength(0);
            expect(texts(tree)).not.toContain('Amount');
        });
    });

    describe('LedgerStateFix', () => {
        it('shows the LedgerFixType and Owner of an NFToken page link fix', () => {
            const tree = render(LedgerStateFixTemplate, new LedgerStateFix(ledgerStateFix as any));

            expect(Object.keys(LedgerStateFix.Fields).sort()).toEqual(['BookDirectory', 'LedgerFixType', 'Owner']);
            expect(texts(tree)).toEqual(expect.arrayContaining(['Fix type', 'NFToken page links', 'Owner']));
            expect(texts(tree)).not.toContain('Book directory');
            expect(tree.root.findAllByType(AccountElement).map((node) => node.props.address)).toEqual([Issuer]);
        });

        it('shows the LedgerFixType and BookDirectory of a book exchange rate fix', () => {
            const tree = render(
                LedgerStateFixTemplate,
                new LedgerStateFix({ ...ledgerStateFix, LedgerFixType: 2, Owner: undefined, BookDirectory } as any),
            );

            expect(texts(tree)).toEqual(
                expect.arrayContaining(['Fix type', 'Order book exchange rate', 'Book directory', BookDirectory]),
            );
            expect(tree.root.findAllByType(AccountElement)).toHaveLength(0);
        });

        it('shows the number of a LedgerFixType it does not know', () => {
            const tree = render(
                LedgerStateFixTemplate,
                new LedgerStateFix({ ...ledgerStateFix, LedgerFixType: 9 } as any),
            );

            expect(texts(tree)).toEqual(expect.arrayContaining(['Fix type', '9']));
        });
    });

    describe('EscrowCreate', () => {
        const condition = 'A0258020E3B0C44298FC1C149AFBF4C8996FB92427AE41E4649B934CA495991B7852B855810100';
        const escrowCreate = {
            TransactionType: 'EscrowCreate',
            Account: Holder,
            Destination: Issuer,
            Amount: '10000',
            DestinationTag: 23480,
            FinishAfter: 847321303,
            CancelAfter: 849308503,
            Condition: condition,
            Fee: '12',
            Sequence: 5,
        };

        it('shows the condition in the field list', () => {
            const tree = render(EscrowCreateTemplate, new EscrowCreate(escrowCreate as any));

            expect(texts(tree)).toEqual(expect.arrayContaining([
                'Finish After',
                'Cancel After',
                'Condition',
                condition,
            ]));
        });

        it('leaves the condition row out when the escrow has none', () => {
            const withoutCondition = { ...escrowCreate };
            delete withoutCondition.Condition;
            const tree = render(EscrowCreateTemplate, new EscrowCreate(withoutCondition as any));

            expect(texts(tree)).toEqual(expect.arrayContaining(['Finish After', 'Cancel After']));
            expect(texts(tree)).not.toContain('Condition');
            expect(texts(tree)).not.toContain(condition);
        });
    });

    // Issue 638, with the real components: the issuer row and the account block are not replaced by a mock
    describe('The issuer of an amount', () => {
        const Other = 'rHb9CJAWyB4rj91VRWn96DkukG4bwdtyTh';
        const escrowOf = (Amount: unknown) =>
            new EscrowCreate({
                TransactionType: 'EscrowCreate',
                Account: Holder,
                Destination: Other,
                Amount,
                FinishAfter: 847321303,
                Fee: '12',
                Sequence: 5,
            } as any);
        const accounts = (tree: ReactTestRenderer) =>
            tree.root.findAllByType(AccountElement).map((node) => node.props.address);
        const has = (tree: ReactTestRenderer, testID: string) => tree.root.findAllByProps({ testID }).length > 0;

        it('EscrowCreate: the account block of the issuer under an issued amount', () => {
            const tree = render(EscrowCreateTemplate, escrowOf({ currency: 'USD', issuer: Issuer, value: '5' }));

            expect(accounts(tree)).toEqual([Other, Issuer]);
            expect(has(tree, `amount-issuer-amount-${Issuer}`)).toBe(true);
            expect(texts(tree)).toContain('Issuer');
        });

        it('EscrowCreate: no issuer row for a native amount', () => {
            const tree = render(EscrowCreateTemplate, escrowOf('10000'));

            expect(accounts(tree)).toEqual([Other]);
            expect(texts(tree)).not.toContain('Issuer');
        });

        it('EscrowCreate: an MPT amount shows the id of its issuance and the issuer of it', () => {
            // the issuer of an issuance is the account in the last 40 characters of its id
            const id = '0000002AB5F762798A53D543A014CAF8B297CFF8F2F937E8';
            const tree = render(EscrowCreateTemplate, escrowOf({ mpt_issuance_id: id, value: '100' }));

            expect(has(tree, 'amount-mpt-amount')).toBe(true);
            expect(texts(tree)).toEqual(expect.arrayContaining(['MP Token Issuance ID', id, 'Issuer']));
            expect(accounts(tree)).toEqual([Other, 'rHb9CJAWyB4rj91VRWn96DkukG4bwdtyTh']);
        });

        it.each([
            ['an empty issuer', ''],
            ['an issuer that is no text', { a: 1 }],
        ])('EscrowCreate: %s gives a row that says so, and the review does not stop', (_name, issuer) => {
            let tree: ReactTestRenderer;
            expect(() => {
                tree = render(EscrowCreateTemplate, escrowOf({ currency: 'USD', issuer, value: '5' }));
            }).not.toThrow();

            expect(has(tree!, 'amount-issuer-invalid-amount')).toBe(true);
            expect(texts(tree!)).toContain('Invalid account address');
            expect(accounts(tree!)).toEqual([Other]);
        });

        it('Clawback of an issued token: the holder block and the issuer block', () => {
            const tree = render(
                ClawbackTemplate,
                new Clawback({
                    TransactionType: 'Clawback',
                    Account: Issuer,
                    Amount: { currency: 'USD', issuer: Holder, value: '10' },
                    Fee: '12',
                    Sequence: 5,
                } as any),
            );

            expect(texts(tree)).toEqual(expect.arrayContaining(['Holder', 'Amount', 'Issuer']));
            // the holder (the `issuer` field of the amount), then the issuer (the account of the transaction)
            expect(accounts(tree)).toEqual([Holder, Issuer]);
        });

        it('a transaction type without a screen: the account block under each issuer, and the warning', () => {
            const inner = {
                ...xChainCommit,
                Amount: { currency: 'USD', issuer: Issuer, value: '4' },
                XChainBridge: {
                    ...xChainCommit.XChainBridge,
                    LockingChainIssue: { currency: 'USD', issuer: Issuer },
                    IssuingChainIssue: { currency: 'USD', issuer: Other },
                },
            };
            const tree = render(BatchTemplate, batchOf(inner));

            const [template] = tree.root.findAllByType(FallbackTemplate);
            expect(template.findAllByType(AccountElement).map((node) => node.props.address)).toEqual(
                expect.arrayContaining([Issuer, Other]),
            );
            expect(template.findAllByProps({ testID: 'amount-same-code-warning' }).length).toBeGreaterThan(0);
            // each value stays on screen as text too
            expect(texts(tree)).toEqual(expect.arrayContaining(['Amount.issuer', Issuer, 'Amount.value', '4']));
        });
    });

    describe('A transaction type without a screen: its flags', () => {
        const definitions = (source: any, family: 'xrpl' | 'xahau', asset: string) =>
            createNetworkDefinitions(
                withBuiltInFlagNames(createNetworkDefinitions(source, asset).rawDefinitions, family),
            );
        const flagsOf = (json: Record<string, any>) => {
            const tree = render(FallbackTemplate, new FallbackTransaction(json as any));
            const boxes = tree.root.findAllByProps({ testID: 'universal-transaction-flags' });
            return boxes.length ? [...new Set(boxes.flatMap((box) => box.findAllByType(Text))
                .map((node) => ([] as any[]).concat(node.props.children).join('')))] : undefined;
        };
        const future = { TransactionType: 'FutureType', Account: Holder, Fee: '12', Sequence: 5 };

        it('each set flag is shown, by its name or by its value; the JSON view has them only as one number', () => {
            jest.mocked(NetworkService.getNetworkDefinitions).mockReturnValue(definitions(realXrpl, 'xrpl', 'XRP'));
            // a type that no table knows: bits without a name
            expect(flagsOf({ ...future, Flags: 0x00010008 }))
                .toEqual(['Unknown flag 0x00000008', 'Unknown flag 0x00010000']);
            // a type with a flag group: the names, and a bit without a name
            expect(flagsOf({ ...future, TransactionType: 'Payment', Flags: 0x00020008 }))
                .toEqual(['tfPartialPayment', 'Unknown flag 0x00000008']);
            // a name that only the network gives, with its mark before the name
            const group = (realXrpl as any).result.TRANSACTION_FLAGS.SponsorshipSet as Record<string, number>;
            const [name, value] = Object.entries(group)[0];
            expect(flagsOf({ ...future, TransactionType: 'SponsorshipSet', Flags: value }))
                .toEqual([`(name from the network) ${name}`]);
            // no flags, and only the flags of every transaction: no block
            expect(flagsOf({ ...future })).toBeUndefined();
            expect(flagsOf({ ...future, Flags: 0 })).toBeUndefined();
            expect(flagsOf({ ...future, Flags: 0x80000000 })).toBeUndefined();
            expect(flagsOf({ ...future, Flags: 0x40000000 })).toBeUndefined();
        });

        it('a bit that is a flag of every transaction on one network is a bit without a name on another', () => {
            jest.mocked(NetworkService.getNetworkDefinitions).mockReturnValue(definitions(realXahau, 'xahau', 'XAH'));
            expect(flagsOf({ ...future, Flags: 0x40000000 })).toEqual(['Unknown flag 0x40000000']);
        });
    });

    describe('OracleSet: the price that is shown is the number that is signed', () => {
        it.each([['64', '100'], ['1f', '31'], ['2E4', '740'], ['00000000000002e4', '740'], [740, '740'], [0, '0'],
            ['ffffffffffffffff', '18446744073709551615']] as [any, string][])('%p is shown as %s', (value, shown) => {
            expect(signedNumber(value)).toBe(shown);
            // what the codec makes of the value
            const tx = {
                TransactionType: 'OracleSet', Account: Holder, Fee: '12', Sequence: 5, OracleDocumentID: 1,
                LastUpdateTime: 800000000,
                PriceDataSeries: [{ PriceData: { BaseAsset: 'XRP', QuoteAsset: 'USD', AssetPrice: value, Scale: 3 } }],
            };
            const signed = binary.decode(binary.encode(tx)).PriceDataSeries as any[];
            expect(BigInt(`0x${signed[0].PriceData.AssetPrice}`).toString()).toBe(shown);
            const tree = render(OracleSetTemplate, new OracleSet(tx as any));
            expect(texts(tree)).toContain(shown);
            if (String(value) !== shown) expect(texts(tree)).not.toContain(String(value));
        });

        it('a value that is not a number of the codec stays the text of the request', () => {
            expect(signedNumber('not hex')).toBe('not hex');
        });
    });

    describe('Batch', () => {
        it('reviews an AMMClawback inner transaction through the AMMClawback template', () => {
            const inner = { ...ammClawback, Fee: '0', Sequence: 6, SigningPubKey: '', Flags: 0x40000000 };

            const tree = render(BatchTemplate, batchOf(inner));

            const [template] = tree.root.findAllByType(AMMClawbackTemplate);
            expect(template.props.transaction).toBeInstanceOf(AMMClawback);
            expect(template.props.transaction.Holder).toBe(Holder);
        });

        it('reviews an inner transaction Xaman has no model for through the fallback template', () => {
            let tree: ReactTestRenderer;
            expect(() => {
                tree = render(BatchTemplate, batchOf(xChainCommit));
            }).not.toThrow();

            const [template] = tree!.root.findAllByType(FallbackTemplate);
            expect(template.props.transaction).toBeInstanceOf(FallbackTransaction);
            const [json] = template.findAllByType(JsonTree);
            expect(json.props.data).toEqual(xChainCommit);
            const jsonSection = template.findByProps({ testID: 'universal-transaction-json' });
            expect(jsonSection.findAllByType(UniversalTransactionWarning)).toHaveLength(0);
            expect(template.findAllByType(UniversalTransactionWarning)).toHaveLength(1);
            const shown = texts(tree!);
            expect(shown).toEqual(expect.arrayContaining([
                'XChainBridge.LockingChainDoor',
                'XChainBridge.IssuingChainDoor',
            ]));
            expect(shown.join(' ')).toContain('no specific screen');
            expect(shown.join(' ')).not.toContain('Extra fields');
            expect(shown.join(' ')).not.toContain('cannot fully decode');
        });

        it('shows no fee picker for an inner transaction without Fee under the fallback template', async () => {
            (NetworkService as any).getAvailableNetworkFee = jest.fn().mockResolvedValue({
                availableFees: [{ type: 'LOW', value: '12' }],
                feeHooks: 0,
                suggested: 'LOW',
            });

            const tree = render(BatchTemplate, batchOf(omit(xChainCommit, 'Fee')));
            // let a fee picker's fetched fee reach the template
            await act(async () => {});

            const [template] = tree.root.findAllByType(FallbackTemplate);
            expect(template.findAllByType(FeePicker)).toHaveLength(0);
            const [json] = template.findAllByType(JsonTree);
            expect(json.props.data).not.toHaveProperty('Fee');
        });
    });
});
