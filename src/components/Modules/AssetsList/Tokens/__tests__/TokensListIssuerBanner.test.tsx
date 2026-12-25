/**
 * Issue 725: the Home banner of an issuer with DefaultRipple off. One short line; a tap opens the account settings,
 * where the full text and "Turn on Default Ripple" are. Never for an account that only holds tokens. It goes when
 * DefaultRipple is on (the list draws again with the account sync).
 */
import React from 'react';
import renderer, { act } from 'react-test-renderer';
import { InteractionManager } from 'react-native';

import { Navigator } from '@common/helpers/navigator';
import { addIssuerHolder, type IssuerHolders } from '@common/utils/issuerHolders';
import AccountService from '@services/AccountService';
import TrustLine from '@store/models/objects/trustLine';
import { InfoMessage, TouchableDebounce } from '@components/General';
import { AppScreens } from '@common/constants';
import Localize from '@locale';

import TokensList from '../TokensList';

jest.mock('@store/repositories', () => ({
    CoreRepository: {
        getSettings: jest.fn(() => ({ network: { key: 'MAINNET' }, accountWorthActive: false })),
        on: jest.fn(), off: jest.fn(),
    },
    TrustLineRepository: { on: jest.fn(), off: jest.fn(), update: jest.fn() },
    CurrencyRepository: { on: jest.fn(), off: jest.fn() },
}));
jest.mock('@store/repositories/core', () => ({ __esModule: true, default: {} }));
jest.mock('@components/General/SortableFlatList', () => {
    const { Component } = jest.requireActual('react');
    class MockSortableFlatList extends Component { render() { return null; } }
    return { SortableFlatList: MockSortableFlatList };
});
jest.mock('@components/Modules/AssetsList/Tokens/TokenItem', () => ({
    TokenItem: Object.assign(() => null, { Height: 60 }),
}));
jest.mock('@components/Modules/AssetsList/Tokens/NativeItem', () => ({ NativeItem: () => null }));
jest.mock('@components/Modules/AssetsList/Tokens/ListHeader', () => ({ ListHeader: () => null }));
jest.mock('@common/helpers/device', () => ({
    GetLayoutInsets: () => ({ top: 20, bottom: 34 }), HasBottomNotch: () => true,
}));
jest.mock('@common/helpers/navigator', () => ({ Navigator: { showOverlay: jest.fn(), push: jest.fn() } }));
jest.mock('@services/AccountService', () => ({
    __esModule: true,
    default: { getIssuerHolders: jest.fn(), on: jest.fn(), off: jest.fn(), updateAccountInfo: jest.fn() },
}));
jest.mock('@services/NetworkService', () => ({
    __esModule: true, default: { getNativeAsset: () => 'XRP', hasSwap: () => false },
}));

/* Helpers ==================================================================== */
const ISSUER = 'rTheIssuingAccount';

const row = (peer: string, currency: string, fields: Partial<TrustLine> = {}): TrustLine =>
    Object.assign(Object.create(TrustLine.prototype), {
        id: `${peer}.${currency}`, currency: { id: `${peer}.${currency}`, issuer: peer, currencyCode: currency },
        balance: '1', limit: '10', limit_peer: '0', no_ripple: true, isValid: () => true, ...fields,
    });
// the issued total of USD (500 in circulation), and a token that the account holds
const issued = [row(ISSUER, 'USD', { obligation: true, balance: '-500', limit: '0' }), row('rGate', 'EUR')];
const held = [row('rGate', 'EUR')];

const indexOf = (currency: string, count: number): IssuerHolders => {
    const groups: IssuerHolders = new Map();
    for (let i = 0; i < count; i++) {
        addIssuerHolder(groups, {
            account: `rHolder${i}`, currency, balance: '-1', limit: '0', limit_peer: '100', no_ripple: true,
            quality_in: 0, quality_out: 0,
        }, true);
    }
    return groups;
};

const account = (lines: TrustLine[], flags: object, sequence = 7, address = ISSUER) => ({
    address, balance: 100, ownerCount: 3, sequence, flags, isValid: () => true, getStateVersion: () => sequence,
    // stored rows: sorted for the list, iterable for the issued totals
    lines: Object.assign([...lines], { sorted: () => lines }),
}) as any;

let tree: renderer.ReactTestRenderer;
const element = (owner: any) => React.createElement(TokensList, {
    account: owner, discreetMode: false, spendable: true, network: { key: 'MAINNET' } as any,
    onChangeCategoryPress: jest.fn(), hideTopElements: jest.fn(),
});
const mount = (owner: any) => {
    act(() => {
        tree = renderer.create(element(owner));
    });
};
const banner = () => tree.root.findAllByType(TouchableDebounce)
    .filter((node) => node.props.testID === 'issuer-settings-button');

beforeEach(() => {
    jest.clearAllMocks();
    jest.spyOn(InteractionManager, 'runAfterInteractions').mockReturnValue({ cancel: jest.fn() } as any);
});
afterEach(() => {
    act(() => tree?.unmount());
    jest.restoreAllMocks();
});

/* Tests ==================================================================== */
describe('the Home banner of an issuer without DefaultRipple (issue 725)', () => {
    it('one short line; a tap opens the account settings with the full text', () => {
        jest.mocked(AccountService.getIssuerHolders).mockReturnValue(indexOf('USD', 2));
        const owner = account(issued, { defaultRipple: false });
        mount(owner);

        expect(banner()).toHaveLength(1);
        const [message] = banner()[0].findAllByType(InfoMessage);
        expect(message.props.testID).toBe('issuer-default-ripple-warning');
        expect(message.props.label).toBe(Localize.t('asset.issuerDefaultRippleOffShort'));
        expect(message.props.label.length).toBeLessThanOrEqual(80);
        // no button of its own: the line itself is the button
        expect(message.props.actionButtonLabel).toBeUndefined();

        act(() => banner()[0].props.onPress());
        expect(Navigator.push).toHaveBeenCalledWith(AppScreens.Account.Edit.Settings, { account: owner });
    });

    it('goes when the account sync gives DefaultRipple on', () => {
        jest.mocked(AccountService.getIssuerHolders).mockReturnValue(indexOf('USD', 2));
        mount(account(issued, { defaultRipple: false }));
        expect(banner()).toHaveLength(1);

        // the AccountSet raised the sequence; the sync gives the new flag
        act(() => tree.update(element(account(issued, { defaultRipple: true }, 8))));
        expect(banner()).toHaveLength(0);
    });

    it.each([
        ['an account that only holds tokens', held, { defaultRipple: false }],
        ['an issuer with DefaultRipple on', issued, { defaultRipple: true }],
        ['an account whose DefaultRipple is not known', issued, {}],
    ])('no banner for %s', (_name, lines, flags) => {
        jest.mocked(AccountService.getIssuerHolders).mockReturnValue(undefined);
        mount(account(lines, flags));
        expect(banner()).toHaveLength(0);
    });
});

describe('the list of the tokens: its end, and a drag over it', () => {
    it('gives the list its own room after the last row, and a name for the tests', () => {
        mount(account(held, { defaultRipple: true }));
        const { SortableFlatList: List } = jest.requireMock('@components/General/SortableFlatList');
        const { tabListEndRoom } = jest.requireActual('@common/helpers/glassTabBar');
        const list = tree.root.findByType(List);
        expect(list.props.endInset).toBe(tabListEndRoom);
        expect(list.props.endInset).toBeGreaterThanOrEqual(16);
        expect(list.props.testID).toBe('token-list-scroll');
    });

    it('a drag over the first row does not open the balance dialog; a tap does', () => {
        mount(account(held, { defaultRipple: true }));
        const instance = tree.root.instance as any;
        instance.dragSortableRef = { current: { wasDrag: () => true } };
        instance.onNativeItemPress();
        expect(Navigator.showOverlay).not.toHaveBeenCalled();
        instance.dragSortableRef = { current: { wasDrag: () => false } };
        instance.onNativeItemPress();
        expect(Navigator.showOverlay).toHaveBeenCalledTimes(1);
        // reorder mode: the list is not there
        instance.dragSortableRef = { current: null };
        instance.onNativeItemPress();
        expect(Navigator.showOverlay).toHaveBeenCalledTimes(2);
    });
});
