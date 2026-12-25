import React from 'react';
import renderer from 'react-test-renderer';
import { ScrollView } from 'react-native';
import { binary, XrplDefinitions } from 'xrpl-accountlib';
import NetworkService from '@services/NetworkService';
import Localize from '@locale';
import { TransactionFactory } from '@common/libs/ledger/factory';
import { MixingTypes } from '@common/libs/ledger/mixin/types';
import ReviewStep from '../Steps/Review/ReviewStep';
import PreflightStep from '../Steps/Preflight/PreflightStep';
import NodeDetailsWarning from '../Steps/Review/NodeDetailsWarning';
import { FallbackTemplate } from '../Steps/Review/Templates/fallback';
import * as NativeTemplates from '../Steps/Review/Templates/genuine';
import DetailsView from '@screens/Events/Details/DetailsView';
import { InfoMessage, ScreenReaderAnnouncement } from '@components/General';
import TransactionData from '@components/Modules/TransactionData';
import UniversalTransactionWarning from '@components/Modules/TransactionData/UniversalTransactionWarning';

jest.mock('@services/NetworkService');
jest.mock('@components/General', () => ({
    Header: () => null, InfoMessage: () => null, ScreenReaderAnnouncement: () => null,
}));
jest.mock('@components/Modules', () => ({}));
jest.mock('@components/Modules/ReviewTransaction', () => ({}));
jest.mock('@screens/Modal/ReviewTransaction/Shared', () => ({}));
jest.mock('../Steps/Review/Templates/genuine', () => ({ Payment: () => null, Global: () => null }));
jest.mock('../Steps/Review/Templates/pseudo', () => ({}));
jest.mock('../Steps/Review/Templates/fallback', () => ({ FallbackTemplate: () => null }));
jest.mock('@components/Modules/EventsList/EventListItems', () => ({ Transaction: () => null }));
jest.mock('@components/Modules/MutationWidgets', () => Object.fromEntries([
    'AdvisoryAlertWidget', 'LabelWidget', 'AssetsMutationsWidget', 'VaultAssetWidget', 'MemoWidget',
    'ReserveChangeWidget', 'ParticipantsWidget', 'ActionButtonsWidget', 'WarningsWidget', 'IdentifierWidget',
    'ExplainWidget', 'BatchTransactions', 'RemitOutputs', 'MPTWidget', 'ActorArrayWidget', 'FlagsWidget',
    'InvoiceIdWidget', 'HookDetailsWidget', 'FeeWidget', 'TransferRateWidget', 'ValidatedLedgerWidget',
].map((name) => [name, () => null])));

const account = { address: 'rQQQrUdN1cLdNmxH4dHfKgmX5P4kf3ZrM' } as any;
const common = { Account: account.address, Fee: '12', Sequence: 1 };
const definitions = (includeFuture = true) => new XrplDefinitions({
    ...binary.DEFAULT_DEFINITIONS,
    TRANSACTION_TYPES: { ...binary.DEFAULT_DEFINITIONS.TRANSACTION_TYPES,
        ...(includeFuture ? { DefinitionOnly: 4094 } : {}) },
} as any);

beforeEach(() => {
    jest.clearAllMocks();
    jest.spyOn(NetworkService, 'getNetworkDefinitions').mockReturnValue(definitions());
});
afterEach(() => jest.restoreAllMocks());

describe('the warning for names with other details of the node', () => {
    // every element of what the review step renders, in the order of the screen
    const elements = (node: any, found: any[] = []): any[] => {
        if (Array.isArray(node)) node.forEach((item) => elements(item, found));
        else if (node && typeof node === 'object' && node.props) {
            found.push(node);
            elements(node.props.children, found);
        }
        return found;
    };
    const reviewOf = (transaction: any) => {
        const step = new ReviewStep({}) as any;
        step.context = {
            transaction, source: account, accounts: [account], payload: { isMultiSign: () => false },
            coreSettings: { developerMode: false }, setSource: jest.fn(), setError: jest.fn(), onAccept: jest.fn(),
            onClose: jest.fn(), isLoading: false, isReady: true,
        };
        return step;
    };

    it('explains a refused multi-sign request and disables the slider before authentication', () => {
        const owner = 'rPEPPER7kfTD9w2To4CQk6UCfuHM9c6GDY';
        const peer = 'rUwaiErsYE5kibUUtaPczXZVVd73VNy4R9';
        const entry = (Account: string) => ({ Signer: { Account, SigningPubKey: 'AB', TxnSignature: 'CD' } });
        const review = (signers: string[]) => {
            const transaction = TransactionFactory.fromJson({
                ...common, Account: owner, TransactionType: 'Payment', Destination: peer, Amount: '1',
                Signers: signers.map(entry),
            } as any);
            const step = reviewOf(transaction);
            step.context.payload.isMultiSign = () => true;
            step.state.canSendFee = true;
            step.state.scamCheckPending = false;
            const all = elements(step.render());
            const box = all.find(el => el.props.testID === 'multi-sign-refusal');
            const parts: any[] = box ? [].concat(box.props.children).filter(Boolean) : [];
            return {
                refusal: parts.find((el) => el.type === InfoMessage)?.props.label,
                disabled: all.find(el => el.props.testID === 'accept-button').props.isDisabled,
                // what a screen reader gets: the text that is said when the refusal comes on the screen, and
                // the role and the text of the element
                announced: parts.find((el) => el.type === ScreenReaderAnnouncement)?.props.message,
                role: box?.props.accessible && box?.props.accessibilityRole,
                label: box?.props.accessibilityLabel,
            };
        };
        const refused = (text: string) =>
            ({ refusal: text, disabled: true, announced: text, role: 'alert', label: text });
        expect(review([peer, peer])).toEqual(refused(Localize.t('global.duplicateSigner')));
        expect(review([owner])).toEqual(refused(Localize.t('global.signerIsOwner')));
        expect(review([account.address, account.address])).toEqual({
            refusal: undefined, disabled: false, announced: undefined, role: undefined, label: undefined,
        });
    });

    it.each([
        ['a type with its own screen', { TransactionType: 'Payment', Destination: account.address, Amount: '1' }],
        ['a type without a screen', { TransactionType: 'DefinitionOnly' }],
    ])('is the first thing in the review, before the details of the transaction: %s', (_name, fields) => {
        const transaction = TransactionFactory.fromJson({ ...common, ...fields } as any) as any;
        transaction.namesWithOtherNodeDetails = () => ['Payment'];
        const step = reviewOf(transaction);
        const all = elements(step.render());
        const scroll = all.find((element) => element.props.testID === 'review-content-container');
        const first = [].concat(scroll.props.children).filter(Boolean)[0] as any;
        expect(first.type).toBe(NodeDetailsWarning);
        expect(first.props.transaction).toBe(transaction);
        expect(first.props.serviceFee).toBe(false);
        // the fee of the review goes to the block
        step.context.serviceFee = 5;
        const withFee = elements(step.render()).find((element) => element.type === NodeDetailsWarning);
        expect(withFee.props.serviceFee).toBe(true);
        // a warning, not a danger: the accept control keeps its regular colour (red is for a danger)
        expect(step.getSwipeButtonColor()).toBeUndefined();
    });
});

describe('universal transaction routing', () => {
    it('uses the universal review without developer mode', () => {
        const step = new ReviewStep({});
        const transaction = TransactionFactory.fromJson({ ...common, TransactionType: 'DefinitionOnly' } as any);
        (step as any).context = { transaction, source: account, coreSettings: { developerMode: false } };
        const content = (step as any).renderDetails();
        expect(content.map((element: React.ReactElement) => element.type)).toEqual([FallbackTemplate]);
        expect(content[0].props.transaction).toBe(transaction);
    });

    it('retains native Payment and Global templates in their original order', () => {
        const step = new ReviewStep({});
        const transaction = TransactionFactory.fromJson({ ...common, TransactionType: 'Payment',
            Destination: account.address, Amount: '1' } as any);
        (step as any).context = { transaction, source: account, coreSettings: { developerMode: false } };
        const content = (step as any).renderDetails();
        expect(content.map((element: React.ReactElement) => element.type))
            .toEqual([NativeTemplates.Payment, NativeTemplates.Global]);
    });

    it('uses a safe universal template when a registered native model has no review component', () => {
        const step = new ReviewStep({});
        const transaction = TransactionFactory.fromJson({ ...common, TransactionType: 'OfferCancel',
            OfferSequence: 1 } as any);
        (step as any).context = { transaction, source: account };
        const content = (step as any).renderDetails();
        expect(content.map((element: React.ReactElement) => element.type)).toEqual([FallbackTemplate]);
    });

    it('shows full historical data on the details page for unmapped types', () => {
        const history = { ...common, TransactionType: 'DefinitionOnly', HistoricalField: { nested: null } };
        const item = TransactionFactory.fromLedger({ tx: history, meta: { AffectedNodes: [] } } as any,
            [MixingTypes.Mutation]);
        const details = new DetailsView({ item, account, componentType: 'Screen' } as any);
        const tree = renderer.create(details.render());
        expect(tree.root.findByType(TransactionData).props.history).toBe(true);
        expect(tree.root.findByType(TransactionData).props.transaction.JsonRaw).toEqual(history);
        expect(tree.root.findByType(TransactionData).findAllByType(UniversalTransactionWarning)).toHaveLength(0);
        expect(tree.root.findAllByType(UniversalTransactionWarning)).toHaveLength(1);
        const children = React.Children.toArray(tree.root.findByType(ScrollView).props.children) as any[];
        const keys = children.map((child) => String(child.key));
        const warningAt = children.findIndex((child) => child.props?.testID === 'universal-transaction-details');
        expect(keys.findIndex((key) => key.endsWith('LabelWidget'))).toBeLessThan(warningAt);
        expect(keys.findIndex((key) => key.endsWith('IdentifierWidget'))).toBeLessThan(warningAt);
        expect(keys.findIndex((key) => key.endsWith('ExplainWidget'))).toBeGreaterThan(warningAt);
    });

    it('does not add universal warnings or JSON to the native transaction details page', () => {
        const item = TransactionFactory.fromLedger({ tx: { ...common, TransactionType: 'Payment',
            Destination: account.address, Amount: '1' }, meta: { AffectedNodes: [] } } as any,
            [MixingTypes.Mutation]);
        const details = new DetailsView({ item, account, componentType: 'Screen' } as any);
        expect(renderer.create(details.render()).root.findAllByType(TransactionData)).toHaveLength(0);
    });
});

describe('definitions before universal review', () => {
    it.each([['DefinitionOnly', false, true], ['Payment', false, false], ['SignIn', true, false]])(
        'refreshes once more only for a new ledger type: %s', async (type, pseudo, force) => {
            let defs = definitions(false);
            jest.mocked(NetworkService.getNetworkDefinitions).mockImplementation(() => defs);
            const refresh = jest.spyOn(NetworkService, 'updateNetworkDefinitions')
                .mockImplementation(async (forced) => {
                    if (forced) defs = definitions();
                });
            const checkContext = jest.fn();
            const transaction = { assertSigningContext: checkContext };
            const getTransaction = jest.fn(() => transaction);
            const setTransaction = jest.fn();
            const payload = { getTransaction, isPseudoTransaction: () => pseudo, getTransactionType: () => type };
            const step = new PreflightStep({});
            (step as any).context = { payload, setTransaction };
            jest.spyOn(step as any, 'checkForcedNetwork').mockResolvedValue(undefined);
            await (step as any).setTransaction();
            expect(refresh.mock.calls).toEqual(force ? [[], [true]] : [[]]);
            expect(getTransaction).toHaveBeenCalledTimes(1);
            expect(checkContext).toHaveBeenCalledTimes(1);
            expect(setTransaction).toHaveBeenCalledWith(transaction);
        },
    );
});
