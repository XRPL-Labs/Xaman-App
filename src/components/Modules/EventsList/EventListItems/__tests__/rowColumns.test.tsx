import React from 'react';
import renderer from 'react-test-renderer';

import { TransactionFactory } from '@common/libs/ledger/factory';
import { MixingTypes } from '@common/libs/ledger/mixin/types';

import ownerCase from '@common/libs/ledger/transactions/__tests__/fixtures/URITokenOfferAcceptedCase.json';

import TransactionItem from '../Transaction';
import { hasOwnEffect, hasRightColumnContent } from '../thirdParty';

jest.mock('@services/NetworkService');
jest.mock('@services/ResolverService', () => ({ __esModule: true, default: { getAccountName: jest.fn() } }));
jest.mock('@services/LedgerService', () => ({ __esModule: true, default: {} }));
jest.mock('@common/helpers/navigator', () => ({}));
jest.mock('@components/Modules/TokenElement', () => ({}));
jest.mock('@components/General', () => ({
    TouchableDebounce: 'TouchableDebounce',
    Badge: 'Badge',
    BadgeType: {},
    Icon: 'Icon',
}));
jest.mock('@screens/Events/Details', () => ({}));
jest.mock('@store/repositories/contact', () => ({ __esModule: true, default: { on: jest.fn(), off: jest.fn() } }));
jest.mock('@store/repositories/trustLine', () => ({ __esModule: true, default: {} }));
jest.mock('../Blocks', () => ({
    LabelBlock: 'Label',
    AvatarBlock: 'Avatar',
    ActionBlock: 'Action',
    IndicatorIconBlock: 'Indicator',
    MonetaryBlock: 'Monetary',
}));
jest.mock('../styles', () => ({}));
jest.mock('@components/Modules/AssetsList/Tokens/TokenItem/styles', () => ({}));
jest.mock('@theme', () => ({
    AppStyles: { flex1: { flex: 1 }, flex2: { flex: 2 }, flex3: { flex: 3 }, flex5: { flex: 5 } },
    AppSizes: { heightPercentageToDP: (x: number) => x },
}));

const ME = { address: ownerCase.account } as any;

const fromLedger = (entry: { tx: any; meta: any }): any =>
    TransactionFactory.fromLedger(entry as any, [MixingTypes.Mutation]);

// the offer of another account for the account: no balance change, a third party row
const thirdParty = fromLedger(ownerCase.sellOffer);
// the URITokenBuy of the account itself: its own row
const own = fromLedger(ownerCase.buy);
// the same third party transaction, rejected by a hook
const rejected = fromLedger({
    tx: ownerCase.sellOffer.tx,
    meta: { ...ownerCase.sellOffer.meta, TransactionResult: 'tecHOOK_REJECTED' },
});
// a Batch of another account, without a balance change for the account
const batch: any = {
    Type: 'Batch',
    TransactionType: 'Batch',
    Account: ownerCase.sellOffer.tx.Account,
    RawTransactions: [{}, {}, {}],
    BatchSigners: [],
    MetaData: { TransactionResult: 'tesSUCCESS' },
    BalanceChange: () => ({ INC: [], DEC: [] }),
};

const render = (item: any) => {
    const didMount = jest
        .spyOn(TransactionItem.prototype, 'componentDidMount')
        .mockImplementation(function (this: any) {
            this.mounted = true;
        });
    const tree = renderer.create(<TransactionItem account={ME} item={item} />);
    didMount.mockRestore();

    const column = (testID: string) =>
        tree.root.findAll((node) => typeof node.type === 'string' && node.props.testID === testID);
    const flexOf = (node: renderer.ReactTestInstance) =>
        [node.props.style].flat(Infinity).find((style: any) => style && typeof style.flex === 'number')?.flex;
    const title = column('transaction-row-title-column');
    const right = column('transaction-row-right-column');

    return {
        tree,
        titleFlex: flexOf(title[0]),
        titleColumns: title.length,
        right,
        rightFlex: right[0] ? flexOf(right[0]) : undefined,
        inRight: (type: string) => (right[0] ? right[0].findAll((node) => (node.type as any) === type) : []),
    };
};

describe('hasRightColumnContent', () => {
    const row = (more: object = {}) => ({ hasOwnEffect: false, batchTxCount: 0, ...more });

    it('a third party transaction has nothing for the right column', () => {
        expect(hasRightColumnContent(row())).toBe(false);
    });

    it.each([
        ['a transaction with an effect for the account (amount, or the failed texts)', { hasOwnEffect: true }],
        ['a service fee row', { isFeeTransaction: true }],
        ['a rejected transaction (the icon)', { isRejected: true }],
        ['a rejected transaction with an effect for the account', { isRejected: true, hasOwnEffect: true }],
        ['a Batch (the count)', { batchTxCount: 3 }],
        ['a Batch with an effect for the account', { batchTxCount: 3, hasOwnEffect: true }],
    ])('%s has content', (_name, more) => {
        expect(hasRightColumnContent(row(more))).toBe(true);
    });

    it('a rejected Batch shows no icon and no count: nothing', () => {
        expect(hasRightColumnContent(row({ isRejected: true, batchTxCount: 3 }))).toBe(false);
        expect(hasRightColumnContent(row({ isRejected: true, batchTxCount: 3, hasOwnEffect: true }))).toBe(false);
    });
});

describe('the columns of a transaction row', () => {
    it('the transactions of the cases are what they must be', () => {
        expect(hasOwnEffect(thirdParty, ME.address)).toBe(false);
        expect(hasOwnEffect(rejected, ME.address)).toBe(false);
        expect(hasOwnEffect(batch, ME.address)).toBe(false);
        expect(hasOwnEffect(own, ME.address)).toBe(true);
    });

    it('a third party row has no right column: the title column takes its width', () => {
        const row = render(thirdParty);

        expect(row.titleColumns).toBe(1);
        expect(row.right).toHaveLength(0);
        // icon column 1 + title column 5 = the 1 + 3 + 2 of a row with a right column
        expect(row.titleFlex).toBe(5);

        row.tree.unmount();
    });

    it('a row of the account itself is as before: title 3, right column 2 with the amount', () => {
        const row = render(own);

        expect(row.titleFlex).toBe(3);
        expect(row.right).toHaveLength(1);
        expect(row.rightFlex).toBe(2);
        expect(row.inRight('Monetary')).toHaveLength(1);

        row.tree.unmount();
    });

    it('a rejected third party row still shows the warning icon', () => {
        const row = render(rejected);

        expect(row.titleFlex).toBe(3);
        expect(row.right).toHaveLength(1);
        expect(row.inRight('Icon')).toHaveLength(1);
        expect(row.inRight('Icon')[0].props.name).toBe('IconAlertTriangle');
        expect(row.inRight('Monetary')).toHaveLength(0);

        row.tree.unmount();
    });

    it('a Batch third party row still shows the count of its transactions', () => {
        const row = render(batch);

        expect(row.titleFlex).toBe(3);
        expect(row.right).toHaveLength(1);
        const count = row.inRight('Text').map((node) => node.props.children);
        expect(count).toEqual([3]);

        row.tree.unmount();
    });
});
