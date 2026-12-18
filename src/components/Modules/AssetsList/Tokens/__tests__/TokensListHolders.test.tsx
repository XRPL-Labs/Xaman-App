/**
 * The token list on Home of an account that issues a token (issue 726): the rows of its holders leave the main
 * list; with fewer than 100 holders a "Holders" button on the row of the issued total opens them. An account that
 * only holds tokens has the same list as before.
 */
import React from 'react';
import renderer, { act } from 'react-test-renderer';
import { InteractionManager } from 'react-native';

import { Navigator } from '@common/helpers/navigator';
import { addIssuerHolder, type IssuerHolders } from '@common/utils/issuerHolders';
import AccountService from '@services/AccountService';
import { AccountRepository, CoreRepository } from '@store/repositories';
import TrustLine from '@store/models/objects/trustLine';

import TokensList from '../TokensList';

jest.mock('@store/repositories', () => ({
    AccountRepository: { getSpendableAccounts: jest.fn() },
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

// a stored row of the token list (the model, with its own side rules)
const row = (peer: string, currency: string, fields: Partial<TrustLine> = {}): TrustLine =>
    Object.assign(Object.create(TrustLine.prototype), {
        id: `${peer}.${currency}`, currency: { id: `${peer}.${currency}`, issuer: peer, currencyCode: currency },
        balance: '1', limit: '10', limit_peer: '0', no_ripple: true, isValid: () => true, ...fields,
    });
const total = (currency: string, balance: string) => row(ISSUER, currency, { obligation: true, balance, limit: '0' });
const holderOf = (peer: string, currency = 'USD', fields: Partial<TrustLine> = {}) =>
    row(peer, currency, { balance: '-1', limit: '0', limit_peer: '100', ...fields });
// the holder index as AccountService builds it from the ledger pages
const indexOf = (holders: Record<string, string[]>, balance = '-1'): IssuerHolders => {
    const groups: IssuerHolders = new Map();
    Object.entries(holders).forEach(([currency, peers]) => peers.forEach((peer) => addIssuerHolder(groups, {
        account: peer, currency, balance, limit: '0', limit_peer: '100', no_ripple: false,
        quality_in: 0, quality_out: 0,
    }, true)));
    return groups;
};
const peers = (count: number) => Array.from({ length: count }, (_, i) => `rHolder${i}`);

const account = (lines: TrustLine[], address = ISSUER) => ({
    address, balance: 100, ownerCount: 3, sequence: 7, isValid: () => true, getStateVersion: () => 1,
    lines: { sorted: jest.fn(() => lines) },
}) as any;

let tree: renderer.ReactTestRenderer;
const mount = (owner: any, spendable = true) => {
    act(() => {
        tree = renderer.create(React.createElement(TokensList, {
            account: owner, discreetMode: false, spendable, network: { id: 'main', key: 'MAINNET' } as any,
            onChangeCategoryPress: jest.fn(), hideTopElements: jest.fn(),
        }));
    });
    return tree.getInstance() as unknown as TokensList;
};
const ids = (list: TokensList) => list.state.dataSource.map((item) => item.id);
const itemProps = (list: TokensList, item: TrustLine) => (list.renderItem({ item, index: 0 }) as any).props;

beforeEach(() => {
    jest.clearAllMocks();
    jest.spyOn(InteractionManager, 'runAfterInteractions').mockReturnValue({ cancel: jest.fn() } as any);
});
afterEach(() => {
    act(() => tree?.unmount());
    jest.restoreAllMocks();
});

/* An account that only holds tokens ==================================================================== */
describe('an account that only holds tokens: the list as before', () => {
    const own = [row('rGateA', 'USD'), row('rGateB', 'EUR', { balance: '0' }), row('rGateC', 'XYZ')];

    it.each([['no index yet', undefined], ['a complete index without holders', new Map()]])(
        '%s: the same rows in the stored order, no Holders button',
        (_name, groups) => {
            jest.mocked(AccountService.getIssuerHolders).mockReturnValue(groups as any);
            const list = mount(account(own, 'rOnlyHolds'));
            expect(ids(list)).toEqual(['rGateA.USD', 'rGateB.EUR', 'rGateC.XYZ']);
            own.forEach((item) => expect(itemProps(list, item).onHoldersPress).toBeUndefined());
            // the tap on a token opens its sheet, as before
            list.onTokenItemPress(own[0]);
            expect(jest.mocked(Navigator.showOverlay).mock.calls[0][1]).toMatchObject({
                token: own[0], displayOnly: false, holderCount: undefined,
            });
        },
    );

    it('a change of the order alone does not redraw the list (as before); a change of a favorite does', () => {
        jest.mocked(AccountService.getIssuerHolders).mockReturnValue(new Map());
        const list = mount(account(own, 'rOnlyHolds'));
        const redraw = jest.spyOn(list, 'forceUpdate');
        list.onTrustLineUpdate(own[0], { order: 2 } as any);
        expect(redraw).not.toHaveBeenCalled();
        act(() => list.onTrustLineUpdate(own[0], { favorite: true } as any));
        expect(redraw).toHaveBeenCalledTimes(1);
    });
});

/* An issuer ==================================================================== */
describe('an account that issues a token', () => {
    // issues USD to three holders; holds EUR, and USD of another issuer (the same currency code)
    let usdTotal: TrustLine;
    let stored: TrustLine[];
    beforeEach(() => {
        usdTotal = total('USD', '-3');
        stored = [
            usdTotal,
            holderOf('rHolder0'),
            row('rGateA', 'EUR'),
            holderOf('rHolder1', 'USD', { freeze: true }),
            row('rOtherUsdIssuer', 'USD', { balance: '5', limit: '100' }),
        ].map((item, order) => Object.assign(item, { order }));
    });

    it('3 holders: the total with a "Holders" button, its own tokens, no row of a holder', () => {
        jest.mocked(AccountService.getIssuerHolders).mockReturnValue(indexOf({ USD: peers(3) }));
        const list = mount(account(stored));
        expect(ids(list)).toEqual([`${ISSUER}.USD`, 'rGateA.EUR', 'rOtherUsdIssuer.USD']);
        expect(itemProps(list, usdTotal).onHoldersPress).toBe(list.onHoldersPress);
        expect(itemProps(list, stored[2]).onHoldersPress).toBeUndefined();
        expect(itemProps(list, stored[4]).onHoldersPress).toBeUndefined();

        // a drag that started on the button is not a tap on it
        const sortable = (list as any).dragSortableRef;
        (list as any).dragSortableRef = { current: { wasDrag: () => true } };
        itemProps(list, usdTotal).onHoldersPress(usdTotal);
        expect(Navigator.showOverlay).not.toHaveBeenCalled();
        (list as any).dragSortableRef = sortable;

        // the button opens the list of the holders of that token
        itemProps(list, usdTotal).onHoldersPress(usdTotal);
        const [screen, props] = jest.mocked(Navigator.showOverlay).mock.calls[0];
        expect(screen).toBe('overlay.TokenHolders');
        expect(props).toMatchObject({
            currency: 'USD', title: 'USD', onManage: list.onTokenItemPress, onSend: expect.any(Function),
        });

        // a tap on the row of the total does what it did: the sheet of the total
        list.onTokenItemPress(usdTotal);
        expect(jest.mocked(Navigator.showOverlay).mock.calls[1][1]).toMatchObject({
            token: usdTotal, displayOnly: false, holderCount: 3,
        });
    });

    it.each(['-3', '0'])('prefills Send with the issuer total (%s) and selected holder, without an amount', balance => {
        const owner = account(balance === '0' ? [stored[4]] : stored);
        jest.mocked(AccountService.getIssuerHolders).mockReturnValue(indexOf({ USD: peers(3) }, balance));
        jest.mocked(AccountRepository.getSpendableAccounts).mockReturnValue([owner]);
        const list = mount(owner);
        const token = list.state.tokens.find(line => line.obligation)!;
        list.onHoldersPress(token);
        const props = jest.mocked(Navigator.showOverlay).mock.calls[0][1] as any;
        jest.mocked(CoreRepository.getSettings).mockReturnValueOnce({ account: owner, network: props.network } as any);
        props.onSend('rHolder1');
        expect(Navigator.push).toHaveBeenCalledWith('app.Transaction.Payment', {
            token, scanResult: { to: 'rHolder1' },
        });
        expect(token.currency.issuer).toBe(ISSUER);
        expect(token.currency.currencyCode).toBe('USD');
    });

    it('never sends from a different account, a changed network, or a stale holder snapshot', () => {
        const owner = account(stored);
        jest.mocked(AccountService.getIssuerHolders).mockReturnValue(indexOf({ USD: peers(3) }));
        jest.mocked(AccountRepository.getSpendableAccounts).mockReturnValue([owner]);
        const list = mount(owner);
        list.onHoldersPress(usdTotal);
        const { onSend, network } = jest.mocked(Navigator.showOverlay).mock.calls[0][1] as any;
        for (const settings of [
            { account: { address: 'rSwitched' }, network },
            { account: owner, network: { id: 'test' } },
        ]) {
            jest.mocked(CoreRepository.getSettings).mockReturnValueOnce(settings as any);
            onSend('rHolder1');
        }
        jest.mocked(CoreRepository.getSettings).mockReturnValueOnce({ account: owner, network } as any);
        jest.mocked(AccountRepository.getSpendableAccounts).mockReturnValueOnce([]);
        onSend('rHolder1');
        jest.mocked(CoreRepository.getSettings).mockReturnValueOnce({ account: owner, network } as any);
        jest.mocked(AccountService.getIssuerHolders).mockReturnValue(indexOf({ USD: ['rOther'] }));
        onSend('rHolder1');
        expect(Navigator.push).not.toHaveBeenCalled();
    });

    it('allows viewing the list on a read-only account without enabling Send or line settings', () => {
        jest.mocked(AccountService.getIssuerHolders).mockReturnValue(indexOf({ USD: peers(3) }));
        const list = mount(account(stored), false);
        list.onHoldersPress(usdTotal);
        expect(jest.mocked(Navigator.showOverlay).mock.calls[0][1]).toMatchObject({
            onSend: undefined, onManage: undefined,
        });
    });

    it('no Holders button while reordering; the hidden rows keep their stored order on Save', () => {
        jest.mocked(AccountService.getIssuerHolders).mockReturnValue(indexOf({ USD: peers(3) }));
        const list = mount(account(stored));
        act(() => list.toggleReordering());
        expect(itemProps(list, usdTotal).onHoldersPress).toBeUndefined();
        act(() => list.onTokenReorder([stored[4], stored[2], stored[0]]));
        act(() => list.saveTokensOrder());
        const { TrustLineRepository } = jest.requireMock('@store/repositories');
        const written = jest.mocked(TrustLineRepository.update).mock.calls.map(([change]: any) => change);
        // the rows of the holders (positions 1 and 3) are not written, and no other row takes their position
        expect(written.map((change: any) => change.id)).toEqual(['rOtherUsdIssuer.USD', 'rGateA.EUR', `${ISSUER}.USD`]);
        expect(written.map((change: any) => change.order)).not.toContain(1);
        expect(written.map((change: any) => change.order)).not.toContain(3);
    });

    it('100 holders: no "Holders" button; the sheet of the total gets the count for its explanation', () => {
        jest.mocked(AccountService.getIssuerHolders).mockReturnValue(indexOf({ USD: peers(100) }));
        const list = mount(account(stored));
        // the line that the account froze stays in the list (its "Unfreeze"); the other line of a holder leaves
        expect(ids(list)).toEqual([`${ISSUER}.USD`, 'rGateA.EUR', 'rHolder1.USD', 'rOtherUsdIssuer.USD']);
        expect(itemProps(list, usdTotal).onHoldersPress).toBeUndefined();
        list.onTokenItemPress(usdTotal);
        expect(jest.mocked(Navigator.showOverlay).mock.calls[0][1]).toMatchObject({
            token: usdTotal, holderCount: 100, displayOnly: false,
        });
    });

    it('holders at zero and no issued total: a zero total for the list (display only), at the end', () => {
        jest.mocked(AccountService.getIssuerHolders).mockReturnValue(indexOf({ ABC: peers(2) }, '0'));
        const list = mount(account([row('rGateA', 'EUR')]));
        expect(list.state.dataSource).toHaveLength(2);
        const zero = list.state.dataSource[1];
        expect(zero).toMatchObject({ obligation: true, balance: '0', currency: { currencyCode: 'ABC' } });
        expect(itemProps(list, zero).onHoldersPress).toBe(list.onHoldersPress);
        list.onTokenItemPress(zero);
        expect(jest.mocked(Navigator.showOverlay).mock.calls[0][1]).toMatchObject({ displayOnly: true });
    });

    it('a new holder index (account sync) rebuilds the list', () => {
        jest.mocked(AccountService.getIssuerHolders).mockReturnValue(undefined);
        const list = mount(account(stored));
        // no index yet (cold start): every stored row, as before
        expect(ids(list)).toHaveLength(5);
        jest.mocked(AccountService.getIssuerHolders).mockReturnValue(indexOf({ USD: peers(3) }));
        act(() => list.onHoldersUpdate(ISSUER));
        expect(ids(list)).toEqual([`${ISSUER}.USD`, 'rGateA.EUR', 'rOtherUsdIssuer.USD']);
    });

    it('holders with a balance and no issued total (the request for the totals failed): no total "0", ' +
        'each line stays', () => {
        jest.mocked(AccountService.getIssuerHolders).mockReturnValue(indexOf({ USD: peers(3) }));
        const lines = stored.slice(1);
        const list = mount(account(lines));
        expect(list.state.dataSource).toBe(lines);
    });
});

/* Fix round (issue 726, third round) ==================================================================== */
describe('redraws: an account that only holds tokens as before, an issuer builds its rows again', () => {
    const own = () => [row('rGateA', 'USD'), row('rGateB', 'EUR', { balance: '0' }), row('rGateC', 'XYZ')];

    it.each([['no index yet', undefined], ['a complete index without holders', new Map()]])(
        'only holds tokens, %s: the list is the stored rows themselves (each redraw reads them again)',
        (_name, groups) => {
            jest.mocked(AccountService.getIssuerHolders).mockReturnValue(groups as any);
            const lines = own();
            const owner = account(lines, 'rOnlyHolds');
            const list = mount(owner);
            expect(list.state.dataSource).toBe(lines);
            // a change of a token's details: a redraw, as before
            const redraw = jest.spyOn(list, 'forceUpdate');
            act(() => list.onCurrencyDetailsUpdate());
            expect(redraw).toHaveBeenCalledTimes(1);
            expect(list.state.dataSource).toBe(lines);
        },
    );

    it('only holds tokens: the first complete index (empty) does not build the list again', () => {
        jest.mocked(AccountService.getIssuerHolders).mockReturnValue(undefined);
        const owner = account(own(), 'rOnlyHolds');
        const list = mount(owner);
        const builds = jest.mocked(owner.lines.sorted).mock.calls.length;
        const render = jest.spyOn(list, 'render');
        jest.mocked(AccountService.getIssuerHolders).mockReturnValue(new Map());
        act(() => list.onHoldersUpdate('rOnlyHolds'));
        expect(owner.lines.sorted).toHaveBeenCalledTimes(builds);
        expect(render).not.toHaveBeenCalled();
    });

    describe('an issuer', () => {
        const issued = () => [
            total('USD', '-3'), holderOf('rHolder0'), row('rGateA', 'EUR'),
        ].map((item, order) => Object.assign(item, { order }));

        it('a change of a token\'s details builds the rows again and draws them', () => {
            const groups = indexOf({ USD: peers(3), ABC: peers(1) }, '0');
            jest.mocked(AccountService.getIssuerHolders).mockReturnValue(groups);
            const list = mount(account(issued()));
            const before = list.state.dataSource;
            const zeroBefore = before.find((item) => item.currency.currencyCode === 'ABC');
            const render = jest.spyOn(list, 'render');
            act(() => list.onCurrencyDetailsUpdate());
            expect(render).toHaveBeenCalled();
            expect(list.state.dataSource).not.toBe(before);
            expect(list.state.dataSource.find((item) => item.currency.currencyCode === 'ABC')).not.toBe(zeroBefore);
            expect(ids(list)).toEqual(before.map((item) => item.id));
        });

        it.each([['favorite', { favorite: true }], ['order', { order: 4 }]])(
            'a change of the %s builds the rows again and draws them',
            (_name, changes) => {
                jest.mocked(AccountService.getIssuerHolders).mockReturnValue(indexOf({ USD: peers(3) }));
                const lines = issued();
                const owner = account(lines);
                const list = mount(owner);
                const before = list.state.dataSource;
                const builds = jest.mocked(owner.lines.sorted).mock.calls.length;
                const render = jest.spyOn(list, 'render');
                act(() => list.onTrustLineUpdate(lines[2], changes as any));
                expect(owner.lines.sorted).toHaveBeenCalledTimes(builds + 1);
                expect(list.state.dataSource).not.toBe(before);
                expect(render).toHaveBeenCalledTimes(1);
            },
        );
    });
});
