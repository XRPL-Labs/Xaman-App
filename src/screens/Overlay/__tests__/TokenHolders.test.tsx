/**
 * The list of holders of a token that the account issues (issue 726), behind the "Holders" button on the row of
 * the issued total: each holder with its row of today (the stored row when the account has one, with its freeze
 * state), and a tap opens the token sheet of that line after the list closed.
 */
import React from 'react';
import renderer, { act } from 'react-test-renderer';

import { Navigator } from '@common/helpers/navigator';
import { addIssuerHolder, type IssuerHolders } from '@common/utils/issuerHolders';
import AccountService from '@services/AccountService';
import TrustLine from '@store/models/objects/trustLine';
import { isDisplayRow } from '@components/Modules/AssetsList/Tokens/holderRows';

import TokenHolders from '../TokenHolders';

jest.mock('@components/General', () => {
    const { Component: Base, createElement } = jest.requireActual('react');
    class ActionPanel extends Base<any> {
        slideDown = () => this.props.onSlideDown?.();
        render() { return createElement('ActionPanel', { testID: this.props.testID }, this.props.children); }
    }
    return { ActionPanel, Button: 'Button', TouchableDebounce: 'TouchableDebounce' };
});
jest.mock('@components/Modules/AssetsList/Tokens/TokenItem', () => ({ TokenItem: 'TokenItem' }));
jest.mock('@common/helpers/navigator', () => ({ Navigator: { dismissOverlay: jest.fn(() => Promise.resolve()) } }));
jest.mock('@services/AccountService', () => ({
    __esModule: true, default: { getIssuerHolders: jest.fn(), on: jest.fn(), off: jest.fn() },
}));
jest.mock('@services/NetworkService', () => ({ __esModule: true, default: { getNativeAsset: () => 'XRP' } }));
jest.mock('@locale', () => ({ __esModule: true, default: { t: (key: string) => key } }));

const ISSUER = 'rTheIssuingAccount';
const ledgerLine = (peer: string, balance = '-1') => ({
    account: peer, currency: 'USD', balance, limit: '0', limit_peer: '100', no_ripple: false,
    quality_in: 0, quality_out: 0,
});
const indexOf = (lines: ReturnType<typeof ledgerLine>[]): IssuerHolders => {
    const groups: IssuerHolders = new Map();
    lines.forEach((line) => addIssuerHolder(groups, line, true));
    return groups;
};
// the stored row of the frozen line (the account froze it: its side has a reserve, the app stores it)
const frozenRow = Object.assign(Object.create(TrustLine.prototype), {
    id: 'stored', currency: { id: 'rFrozen.USD', issuer: 'rFrozen', currencyCode: 'USD' },
    balance: '-7', limit: '0', limit_peer: '100', freeze: true, isValid: () => true,
}) as TrustLine;
const account = { address: ISSUER, isValid: () => true, lines: [frozenRow] } as any;

const flush = async () => {
    for (let i = 0; i < 10; i++) {
        // eslint-disable-next-line no-await-in-loop
        await Promise.resolve();
    }
};

let tree: renderer.ReactTestRenderer;
const open = (onSelect = jest.fn()) => {
    act(() => {
        tree = renderer.create(React.createElement(TokenHolders, {
            title: 'USD', account, network: { id: 'mainnet' } as any, currency: 'USD', discreetMode: true, onSelect,
        }));
    });
    return { onSelect, screen: tree.getInstance() as unknown as TokenHolders };
};
const items = () => tree.root.findAll((node) => (node.type as any) === 'TokenItem');

beforeEach(() => jest.clearAllMocks());
afterEach(() => act(() => tree?.unmount()));

it('lists each holder of the token with its amount; the stored row for a line that the account has', () => {
    jest.mocked(AccountService.getIssuerHolders).mockReturnValue(
        indexOf([ledgerLine('rZero', '0'), ledgerLine('rFrozen', '-7'), ledgerLine('rThird', '-2')]),
    );
    open();
    expect(tree.root.findByProps({ testID: 'token-holders-overlay' })).toBeTruthy();
    expect(tree.root.findByProps({ testID: 'holder-count-3' })).toBeTruthy();
    const tokens = items().map((item) => item.props.token);
    expect(tokens.map((token) => token.currency.issuer)).toEqual(['rZero', 'rFrozen', 'rThird']);
    expect(tokens.map((token) => token.balance)).toEqual(['0', '-7', '-2']);
    // the frozen line is the stored row (its sheet has "Unfreeze"); the others are rows for this list only
    expect(tokens[1]).toBe(frozenRow);
    expect(isDisplayRow(tokens[0])).toBe(true);
    expect(tokens[0].getFormattedIssuer()).toContain('asset.holderLabel');
    expect(items().every((item) => item.props.discreetMode === true)).toBe(true);
});

it('a tap closes the list first, then opens the sheet of that line', async () => {
    jest.mocked(AccountService.getIssuerHolders).mockReturnValue(indexOf([ledgerLine('rFrozen', '-7')]));
    const { onSelect } = open();
    const touch = tree.root.findAll((node) => (node.type as any) === 'TouchableDebounce')[0];
    act(() => touch.props.onPress());
    await act(flush);
    expect(Navigator.dismissOverlay).toHaveBeenCalledWith('overlay.TokenHolders');
    expect(onSelect).toHaveBeenCalledWith(frozenRow);
    expect(jest.mocked(Navigator.dismissOverlay).mock.invocationCallOrder[0])
        .toBeLessThan(onSelect.mock.invocationCallOrder[0]);
});

it('closes without a selection when a new index has no list for the token (100 or more holders)', async () => {
    jest.mocked(AccountService.getIssuerHolders).mockReturnValue(indexOf([ledgerLine('rFrozen', '-7')]));
    const { onSelect, screen } = open();
    expect(AccountService.on).toHaveBeenCalledWith('issuerHoldersUpdated', screen.updateHolders);
    jest.mocked(AccountService.getIssuerHolders).mockReturnValue(
        indexOf(Array.from({ length: 100 }, (_, i) => ledgerLine(`rHolder${i}`))),
    );
    act(() => screen.updateHolders(ISSUER));
    await act(flush);
    expect(Navigator.dismissOverlay).toHaveBeenCalledWith('overlay.TokenHolders');
    expect(onSelect).not.toHaveBeenCalled();
});

it('a new index with the list: the list shows the new holders', () => {
    jest.mocked(AccountService.getIssuerHolders).mockReturnValue(indexOf([ledgerLine('rFrozen', '-7')]));
    const { screen } = open();
    expect(items()).toHaveLength(1);
    jest.mocked(AccountService.getIssuerHolders).mockReturnValue(
        indexOf([ledgerLine('rFrozen', '-7'), ledgerLine('rNew', '-1')]),
    );
    act(() => screen.updateHolders(ISSUER));
    expect(items()).toHaveLength(2);
    expect(Navigator.dismissOverlay).not.toHaveBeenCalled();
});
