import React from 'react';
import renderer, { act } from 'react-test-renderer';

import { AppScreens } from '@common/constants';
import { Navigator } from '@common/helpers/navigator';
import { Button } from '@components/General';
import BackendService from '@services/BackendService';
import { AccountRepository } from '@store/repositories';
import NetworkService from '@services/NetworkService';
import { AccountModel, NetworkModel } from '@store/models';
import { NativeItem } from '../NativeItem';

jest.mock('@store/repositories', () => ({
    CoreRepository: { getSettings: () => ({ showReservePanel: false }), on: jest.fn(), off: jest.fn() },
    AccountRepository: { isSignable: jest.fn() },
}));
jest.mock('@services/NetworkService', () => ({
    getNetwork: jest.fn(), getNativeAsset: jest.fn(), hasSwap: jest.fn(),
    getNetworkReserve: () => ({ BaseReserve: 1, OwnerReserve: 0.2 }),
}));
jest.mock('@services/BackendService', () => ({
    action: jest.fn(), isXAppAvailable: jest.fn(), needXApp: jest.fn(), onXApp: jest.fn(),
}));
jest.mock('@common/helpers/navigator', () => ({ Navigator: { showModal: jest.fn() } }));
jest.mock('@common/helpers/interface', () => ({}));
jest.mock('@common/libs/payload', () => ({ XAppOrigin: { XUMM: 'XUMM' } }));
jest.mock('@components/Modules/TokenElement', () => ({ TokenAvatar: 'TokenAvatar', TokenIcon: 'TokenIcon' }));
jest.mock('@components/General', () => ({
    Button: 'Button', AmountText: 'AmountText', TouchableDebounce: 'Touchable',
}));
jest.mock('react-native-navigation', () => ({
    OptionsModalPresentationStyle: { overFullScreen: 'overFullScreen' },
    OptionsModalTransitionStyle: { coverVertical: 'coverVertical' },
}));

let tree: renderer.ReactTestRenderer;
const stopXApp = jest.fn();
let listed: string[];
beforeEach(() => {
    listed = ['xahau.teleport', 'xumm.buysellxrp'];
    jest.mocked(BackendService.isXAppAvailable).mockImplementation((identifier) => listed.includes(identifier));
    jest.mocked(BackendService.onXApp).mockReturnValue(stopXApp);
    jest.mocked(AccountRepository.isSignable).mockReturnValue(true);
});
const renderRow = (
    key: string, asset: string, { swap = true, reorder = false, balance = 50, discreetMode = false } = {},
) => {
    jest.mocked(NetworkService.getNetwork).mockReturnValue({ key } as NetworkModel);
    jest.mocked(NetworkService.getNativeAsset).mockReturnValue(asset);
    jest.mocked(NetworkService.hasSwap).mockReturnValue(swap);
    act(() => {
        tree = renderer.create(
            <NativeItem
                account={{ balance, ownerCount: 0 } as AccountModel}
                discreetMode={discreetMode}
                reorderEnabled={reorder}
            />,
        );
    });
    return tree.root.findAllByType(Button);
};

afterEach(() => {
    act(() => tree?.unmount());
    jest.clearAllMocks();
});

it.each([
    ['XAHAU', 'XAH', 'Teleport', 'teleport-btn', 'teleportbtn', 'xahau.teleport'],
    ['MAINNET', 'XRP', 'Buy', 'buy-btn', 'buybtn', 'xumm.buysellxrp'],
])('%s opens the native asset xApp from the wallet button', (key, asset, label, testID, action, identifier) => {
    const buttons = renderRow(key, asset);
    expect(buttons).toHaveLength(1);
    expect(buttons[0].props).toMatchObject({ label, testID, icon: 'IconWallet', iconSize: 14 });

    buttons[0].props.onPress();
    expect(BackendService.action).toHaveBeenCalledWith(action);
    expect(Navigator.showModal).toHaveBeenCalledWith(
        AppScreens.Modal.XAppBrowser,
        { identifier, origin: 'XUMM' },
        { modalTransitionStyle: 'coverVertical', modalPresentationStyle: 'overFullScreen' },
    );
});

it.each([
    ['XAHAUTESTNET', 'XAH'],
    ['CUSTOM', 'XAH'],
    ['TESTNET', 'XRP'],
    ['MAINNET', 'XAH'],
    ['XAHAU', 'XRP'],
])('hides the button for %s with native %s', (key, asset) => {
    expect(renderRow(key, asset)).toHaveLength(0);
});

it.each([['XAHAU', 'XAH'], ['MAINNET', 'XRP']])('respects the swap switch on %s', (key, asset) => {
    expect(renderRow(key, asset, { swap: false })).toHaveLength(0);
});

it.each([['XAHAU', 'XAH'], ['MAINNET', 'XRP']])('hides the button while reordering on %s', (key, asset) => {
    expect(renderRow(key, asset, { reorder: true })).toHaveLength(0);
});

it('shows Teleport just below 100,000 available XAH after reserve', () => {
    expect(renderRow('XAHAU', 'XAH', { balance: 100_000.999999 })).toHaveLength(1);
});

it.each([100_000, 1_000_000])('leaves room for an available balance of %i XAH', (available) => {
    expect(renderRow('XAHAU', 'XAH', { balance: available + 1 })).toHaveLength(0);
});

it('keeps Buy for large XRP balances', () => {
    expect(renderRow('MAINNET', 'XRP', { balance: 1_000_001 })).toHaveLength(1);
});

it.each([50, 1_000_001])('does not disclose the balance range in discreet mode (%i XAH)', (balance) => {
    expect(renderRow('XAHAU', 'XAH', { balance, discreetMode: true })).toHaveLength(0);
});

it.each([
    ['XAHAU', 'XAH', 'xahau.teleport'],
    ['MAINNET', 'XRP', 'xumm.buysellxrp'],
])('shows the button on %s only while the backend knows its xApp for the network', (key, asset, identifier) => {
    listed = listed.filter((item) => item !== identifier);
    expect(renderRow(key, asset)).toHaveLength(0);
    // the row asks for its xApp and listens for the answer
    expect(BackendService.needXApp).toHaveBeenCalledWith(identifier);
    const [[changed]] = jest.mocked(BackendService.onXApp).mock.calls;

    // the answer arrives: the button shows
    listed.push(identifier);
    act(() => changed());
    expect(tree.root.findAllByType(Button)).toHaveLength(1);

    // the xApp is gone: the button goes away
    listed = [];
    act(() => changed());
    expect(tree.root.findAllByType(Button)).toHaveLength(0);

    act(() => tree.unmount());
    expect(stopXApp).toHaveBeenCalledTimes(1);
    expect(() => changed()).not.toThrow();
});

it('does not use the xApp of the other network for a button', () => {
    listed = ['xahau.teleport'];
    expect(renderRow('MAINNET', 'XRP')).toHaveLength(0);
    listed = ['xumm.buysellxrp'];
    expect(renderRow('XAHAU', 'XAH')).toHaveLength(0);
});

it.each([
    ['XAHAUTESTNET', 'XAH', {}],
    ['TESTNET', 'XRP', {}],
    ['XAHAU', 'XAH', { balance: 1_000_001 }],
    ['XAHAU', 'XAH', { discreetMode: true }],
    ['MAINNET', 'XRP', { reorder: true }],
    ['MAINNET', 'XRP', { swap: false }],
])('does not ask for an xApp where no button is possible (%s %s %o)', (key, asset, options) => {
    renderRow(key, asset, options);
    expect(BackendService.needXApp).not.toHaveBeenCalled();
});

it.each([
    ['MAINNET', 'XRP'],
    ['XAHAU', 'XAH'],
])('shows no button on %s for an account that the user cannot sign for, and asks nothing', (key, asset) => {
    jest.mocked(AccountRepository.isSignable).mockReturnValue(false);
    expect(renderRow(key, asset)).toHaveLength(0);
    expect(BackendService.needXApp).not.toHaveBeenCalled();
    expect(AccountRepository.isSignable).toHaveBeenCalledWith(expect.objectContaining({ balance: 50 }));

    // the account gets access (for example its regular key is added): the button shows
    jest.mocked(AccountRepository.isSignable).mockReturnValue(true);
    act(() => tree.root.instance.forceUpdate());
    expect(tree.root.findAllByType(Button)).toHaveLength(1);
});
