import React from 'react';
import { Text } from 'react-native';
import renderer, { act } from 'react-test-renderer';

import { Navigator } from '@common/helpers/navigator';
import { addIssuerHolder, type IssuerHolders } from '@common/utils/issuerHolders';
import AccountService from '@services/AccountService';
import TrustLine from '@store/models/objects/trustLine';
import Localize from '@locale';

import TokenHolders from '../TokenHolders';

jest.mock('@components/General', () => {
    const { Component: Base, createElement } = jest.requireActual('react');
    class ActionPanel extends Base<any> {
        slideDown = () => this.props.onSlideDown?.();
        render() { return createElement('ActionPanel', { testID: this.props.testID }, this.props.children); }
    }
    return {
        ActionPanel, Button: 'Button', TouchableDebounce: 'TouchableDebounce',
        Avatar: 'Avatar', SegmentButtons: 'SegmentButtons',
    };
});
jest.mock('@common/helpers/navigator', () => ({
    Navigator: { dismissOverlay: jest.fn(() => Promise.resolve()), showAlertModal: jest.fn() },
}));
jest.mock('@services/AccountService', () => ({
    __esModule: true, default: { getIssuerHolders: jest.fn(), on: jest.fn(), off: jest.fn() },
}));
jest.mock('@services/NetworkService', () => ({ __esModule: true, default: { getNativeAsset: () => 'XRP' } }));

const ISSUER = 'rTheIssuingAccount';
const ADDRESS = 'rGX79squmqwPaxwfGxssUa1AYSAwk2PGJk';
const ledgerLine = (peer: string, balance = '-1') => ({
    account: peer, currency: 'USD', balance, limit: '0', limit_peer: '100', no_ripple: false,
    quality_in: 0, quality_out: 0,
});
const indexOf = (lines: ReturnType<typeof ledgerLine>[]): IssuerHolders => {
    const groups: IssuerHolders = new Map();
    lines.forEach((line) => addIssuerHolder(groups, line, true));
    return groups;
};
const frozenRow = Object.assign(Object.create(TrustLine.prototype), {
    id: 'stored', currency: { id: 'rFrozen.USD', issuer: 'rFrozen', currencyCode: 'USD' },
    balance: '-7', limit: '0', limit_peer: '100', freeze: true, isValid: () => true,
}) as TrustLine;
const account = { address: ISSUER, isValid: () => true, lines: [frozenRow] } as any;

let tree: renderer.ReactTestRenderer;
const open = (discreetMode = false, spendable = true) => {
    const onSend = jest.fn();
    const onManage = jest.fn();
    act(() => {
        tree = renderer.create(
            <TokenHolders
                title="Demo Dollar" account={account} network={{ id: 'mainnet' } as any} currency="USD"
                discreetMode={discreetMode} onSend={spendable ? onSend : undefined}
                onManage={spendable ? onManage : undefined}
            />,
        );
    });
    return { onSend, onManage, screen: tree.getInstance() as unknown as TokenHolders };
};
const byId = (testID: string) => tree.root.findByProps({ testID });
const rows = () => tree.root.findAll(node => (node.type as any) === 'TouchableDebounce');
const filter = (value: string) => {
    const toggle = tree.root.find(node => (node.type as any) === 'SegmentButtons');
    act(() => toggle.props.onItemPress({ value }));
};
const alert = () => jest.mocked(Navigator.showAlertModal).mock.calls[0][0];

beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(AccountService.getIssuerHolders).mockReturnValue(indexOf([
        ledgerLine('rZero', '0'), ledgerLine('rFrozen', '-7'), ledgerLine(ADDRESS, '-0.00000000001'),
    ]));
});
afterEach(() => act(() => tree?.unmount()));

it('shows full addresses, small account avatars and exact issuer balances without a repeated asset', () => {
    open();
    expect(byId('holder-count-3')).toBeTruthy();
    expect(rows()).toHaveLength(3);
    const row = byId(`${ADDRESS}.USD`);
    const labels = row.findAllByType(Text);
    expect(labels.map(node => node.props.children)).toEqual([ADDRESS, '-0.00000000001']);
    expect(labels[0].props.numberOfLines).toBeUndefined();
    const avatar = row.find(node => (node.type as any) === 'Avatar');
    expect(avatar.props.source.uri).toContain(ADDRESS);
    expect(avatar.props.size).toBeLessThan(30);
    expect(byId('token-holders-list').props.contentContainerStyle.paddingBottom).toBeGreaterThan(40);
});

it('keeps values hidden in discreet mode and does not offer issuance from a read-only account', () => {
    open(true, false);
    rows().forEach(row => {
        const amount = row.findAllByType(Text)[1];
        expect(amount.props.children).toBe('••••••••');
        expect(amount.props.accessibilityLabel).toBe(Localize.t('accessibility.amountHidden'));
        expect(row.props.disabled).toBe(true);
        act(() => row.props.onPress());
    });
    expect(Navigator.showAlertModal).not.toHaveBeenCalled();
});

it('filters signed issuer balances, keeps the filter on refresh, and recovers from an empty result', () => {
    const { screen } = open();
    filter('balance');
    expect(rows().map(row => row.props.testID)).toEqual(['rFrozen.USD', `${ADDRESS}.USD`]);
    jest.mocked(AccountService.getIssuerHolders).mockReturnValue(indexOf([ledgerLine('rZero', '0.00')]));
    act(() => screen.updateHolders(ISSUER));
    expect(rows()).toHaveLength(0);
    expect(tree.root.findByProps({ children: Localize.t('global.noResultFound') })).toBeTruthy();
    filter('all');
    expect(rows()).toHaveLength(1);
    expect(Navigator.dismissOverlay).not.toHaveBeenCalled();
});

it('opens dismissible options over the list and keeps the selected filter on cancel', () => {
    const { onSend, onManage } = open();
    filter('balance');
    act(() => byId(`${ADDRESS}.USD`).props.onPress());
    expect(alert().dismissOnBackdropPress).toBe(true);
    expect(alert().text).toContain('Demo Dollar (USD)');
    expect((alert().textDetail as React.ReactElement).props.children).toBe(ADDRESS);
    expect(alert().title).toBe('Demo Dollar (USD)');
    expect(alert().buttons.map(button => button.text)).toEqual(['Send', 'Cancel']);
    expect(alert().buttons.at(-1)).toMatchObject({ testID: 'holder-cancel', light: true });
    expect(alert().buttons.at(-1)!.onPress).toBeUndefined();
    expect(Navigator.dismissOverlay).not.toHaveBeenCalled();
    expect(rows()).toHaveLength(2);
    expect(onSend).not.toHaveBeenCalled();
    expect(onManage).not.toHaveBeenCalled();
});

it('only Send closes the list and passes the chosen address, including a zero balance', async () => {
    const { onSend, onManage } = open();
    act(() => byId('rZero.USD').props.onPress());
    await act(async () => { alert().buttons.find(button => button.testID === 'holder-send')!.onPress!(); });
    expect(Navigator.dismissOverlay).toHaveBeenCalledWith('overlay.TokenHolders');
    expect(onSend).toHaveBeenCalledWith('rZero');
    expect(jest.mocked(Navigator.dismissOverlay).mock.invocationCallOrder[0])
        .toBeLessThan(onSend.mock.invocationCallOrder[0]);
    expect(onManage).not.toHaveBeenCalled();
});

it.each(['rBlocked', 'rFrozen'])('opens %s settings from the row options, no row button', async peer => {
    jest.mocked(AccountService.getIssuerHolders).mockReturnValue(indexOf([
        ledgerLine(ADDRESS), ledgerLine('rFrozen', '-7'), { ...ledgerLine('rBlocked'), no_ripple: true },
    ]));
    const { onManage, onSend } = open();
    const id = `${peer}.USD`;
    const row = byId(id);
    expect(row.props.style).toEqual(byId(`${ADDRESS}.USD`).props.style);
    expect(row.findAllByType(Text)).toHaveLength(2);
    expect(tree.root.findAllByProps({ testID: `holder-settings-${id}` })).toHaveLength(0);
    act(() => row.props.onPress());
    expect(alert().buttons.map(button => button.testID)).toEqual([
        'holder-send', `holder-settings-${id}`, 'holder-cancel',
    ]);
    expect(alert().buttons.map(button => !!button.light)).toEqual([false, true, true]);
    await act(async () => { alert().buttons[1].onPress!(); });
    expect(onManage).toHaveBeenCalledWith(expect.objectContaining({ currency: expect.objectContaining({ id }) }));
    expect(onSend).not.toHaveBeenCalled();
});

it('gives a line that only the holder set up Send first and Cancel last, no Settings', () => {
    jest.mocked(AccountService.getIssuerHolders).mockReturnValue(indexOf([
        ledgerLine(ADDRESS), ledgerLine('rFrozen', '-7'), { ...ledgerLine('rBlocked'), no_ripple: true },
    ]));
    const { onManage } = open();
    act(() => byId(`${ADDRESS}.USD`).props.onPress());
    expect(alert().buttons.map(button => button.testID)).toEqual(['holder-send', 'holder-cancel']);
    // one under the other: Send on top, Cancel at the bottom, also with two short texts
    expect(alert().stackedButtons).toBe(true);
    expect(alert().buttons.map(button => !!button.light)).toEqual([false, true]);
    expect(onManage).not.toHaveBeenCalled();
});

it('keeps the scroll bar to the right of the balances', () => {
    open();
    const list = byId('token-holders-list');
    expect(list.props.style.marginRight).toBe(-12);
    expect(list.props.contentContainerStyle.paddingRight).toBe(12);
});

it('can start Send from anywhere on the same row even when line settings are available', async () => {
    const { onManage, onSend } = open();
    act(() => byId('rFrozen.USD').props.onPress());
    await act(async () => { alert().buttons.find(button => button.testID === 'holder-send')!.onPress!(); });
    expect(onSend).toHaveBeenCalledWith('rFrozen');
    expect(onManage).not.toHaveBeenCalled();
});

it('closes without a selection when a new index has no list for the token (100 or more holders)', async () => {
    const { onSend, onManage, screen } = open();
    expect(AccountService.on).toHaveBeenCalledWith('issuerHoldersUpdated', screen.updateHolders);
    jest.mocked(AccountService.getIssuerHolders).mockReturnValue(
        indexOf(Array.from({ length: 100 }, (_, i) => ledgerLine(`rHolder${i}`))),
    );
    await act(async () => { screen.updateHolders(ISSUER); });
    expect(Navigator.dismissOverlay).toHaveBeenCalledWith('overlay.TokenHolders');
    expect(onSend).not.toHaveBeenCalled();
    expect(onManage).not.toHaveBeenCalled();
});
