import React from 'react';
import renderer from 'react-test-renderer';

import Localize from '@locale';

import { TransactionFactory } from '@common/libs/ledger/factory';
import { MixingTypes } from '@common/libs/ledger/mixin/types';

import ownerCase from '@common/libs/ledger/transactions/__tests__/fixtures/URITokenOfferAcceptedCase.json';

import TransactionItem from '../Transaction';
import { hasOwnEffect, thirdPartyTitle } from '../thirdParty';

jest.mock('@services/NetworkService');
jest.mock('@services/ResolverService', () => ({ __esModule: true, default: { getAccountName: jest.fn() } }));
jest.mock('@services/LedgerService', () => ({ __esModule: true, default: {} }));
jest.mock('@common/helpers/navigator', () => ({}));
jest.mock('@components/Modules/TokenElement', () => ({}));
jest.mock('@components/General', () => ({ TouchableDebounce: 'TouchableDebounce', Badge: 'Badge', BadgeType: {} }));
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
jest.mock('@theme', () => ({ AppStyles: {}, AppSizes: { heightPercentageToDP: (x: number) => x } }));

const ME = { address: ownerCase.account } as any;

const fromLedger = (entry: { tx: any; meta: any }): any =>
    TransactionFactory.fromLedger(entry as any, [MixingTypes.Mutation]);

const sellOffer = fromLedger(ownerCase.sellOffer);

const texts = (tree: renderer.ReactTestRenderer) =>
    tree.root.findAll((node) => (node.type as any) === 'Text' && typeof node.props.children === 'string');

describe('thirdPartyTitle', () => {
    it('the sell offer of the case is a third party row for the account', () => {
        expect(hasOwnEffect(sellOffer, ME.address)).toBe(false);
        // the URITokenBuy of the account is its own
        expect(hasOwnEffect(fromLedger(ownerCase.buy), ME.address)).toBe(true);
    });

    it('gives the label of the explainer, before the row has made its own explainer', () => {
        expect(thirdPartyTitle(sellOffer, ME)).toBe('URI Token offered to you');
        expect(thirdPartyTitle(sellOffer, ME)).toBe(Localize.t('events.uriTokenOfferedToYou'));
    });

    it('uses the explainer of the row when there is one', () => {
        expect(thirdPartyTitle(sellOffer, ME, { getEventsLabel: () => 'From the row' })).toBe('From the row');
    });

    it('gives the title of the locale files for a type without a class', () => {
        const item = fromLedger({
            tx: { ...ownerCase.sellOffer.tx, TransactionType: 'XChainCreateBridge' },
            meta: ownerCase.sellOffer.meta,
        });

        expect(thirdPartyTitle(item, ME)).toBe(Localize.t('events.txTypeTitles.XChainCreateBridge'));
    });

    it('gives the type split into words when no explainer can be made', () => {
        const item = { TransactionType: 'URITokenCreateSellOffer', Type: 'NoSuchClass' };

        expect(thirdPartyTitle(item, ME)).toBe('URI Token Create Sell Offer');
    });
});

describe('the third party row', () => {
    const mount = () =>
        jest.spyOn(TransactionItem.prototype, 'componentDidMount').mockImplementation(function (this: any) {
            this.mounted = true;
        });

    it('shows the title in the language of the app on one line with an ellipsis, not the type name', () => {
        const didMount = mount();
        const tree = renderer.create(<TransactionItem account={ME} item={sellOffer} />);

        const all = texts(tree);
        const title = all.find((node) => node.props.children === 'URI Token offered to you');

        expect(title).toBeDefined();
        expect(title!.props.numberOfLines).toBe(1);
        expect(title!.props.ellipsizeMode).toBe('tail');
        expect(all.map((node) => node.props.children)).not.toContain('URITokenCreateSellOffer');

        // the second line: one line too
        const second = all.find((node) => node.props.children === Localize.t('events.thirdPartyTx'));
        expect(second).toBeDefined();
        expect(second!.props.numberOfLines).toBe(1);

        tree.unmount();
        didMount.mockRestore();
    });

    it('shows the title of a type that the app has no class for', () => {
        const didMount = mount();
        const item = fromLedger({
            tx: { ...ownerCase.sellOffer.tx, TransactionType: 'XChainAddAccountCreateAttestation' },
            meta: ownerCase.sellOffer.meta,
        });
        const tree = renderer.create(<TransactionItem account={ME} item={item} />);

        const title = texts(tree).find(
            (node) => node.props.children === Localize.t('events.txTypeTitles.XChainAddAccountCreateAttestation'),
        );

        expect(title).toBeDefined();
        expect(title!.props.numberOfLines).toBe(1);
        expect(title!.props.ellipsizeMode).toBe('tail');

        tree.unmount();
        didMount.mockRestore();
    });
});
