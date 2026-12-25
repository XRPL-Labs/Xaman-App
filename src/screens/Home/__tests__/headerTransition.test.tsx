import React from 'react';
import renderer, { act } from 'react-test-renderer';
import { AccessibilityInfo, InteractionManager, LayoutAnimation } from 'react-native';
import HomeView from '../HomeView';
import NetworkService from '@services/NetworkService';
import { Navigator } from '@common/helpers/navigator';
import { AppScreens } from '@common/constants';
import DegenSecrets from '@common/libs/degenSecrets';
import { AccountRepository } from '@store/repositories';
import * as palette from '@components/Modules/NightPrint/printPalette';
import * as preference from '@components/Modules/NightPrint/preference';
import { avatarUri } from '@components/Modules/NightPrint/prefetch';
import SwitchAccountOverlay from '@screens/Overlay/SwitchAccount/SwitchAccountOverlay';

jest.mock('@store/repositories', () => ({
    CoreRepository: {
        getSettings: () => ({ account: {}, network: {} }), getDefaultAccount: jest.fn(), on: jest.fn(), off: jest.fn(),
    },
    AccountRepository: { getAccounts: () => [], getSignableAccounts: () => [], on: jest.fn(), off: jest.fn() },
}));
jest.mock('@common/libs/preferences', () => ({
    __esModule: true,
    default: { get: () => Promise.resolve('false'), keys: { EXPERIMENTAL_SIMPLICITY_UI: 'test' } },
}));
jest.mock('react-native-navigation', () => ({
    Navigation: { events: () => ({ bindComponent: () => ({ remove: jest.fn() }) }) },
}));
jest.mock('@common/helpers/navigator', () => ({ Navigator: { push: jest.fn(), showOverlay: jest.fn() } }));
jest.mock('tangem-sdk-react-native', () => ({
    __esModule: true, default: { stopSession: () => Promise.resolve() },
}));

let tree: renderer.ReactTestRenderer | undefined;
let changed: (enabled: boolean) => void;
let remove: jest.Mock;
const flush = async () => { for (let i = 0; i < 10; i++) await Promise.resolve(); };
const mount = async () => {
    await act(async () => { tree = renderer.create(<HomeView timestamp={1} />); await flush(); });
    return tree!.getInstance() as HomeView;
};

beforeEach(() => {
    remove = jest.fn();
    jest.spyOn(HomeView.prototype, 'render').mockReturnValue(null);
    jest.spyOn(InteractionManager, 'runAfterInteractions').mockReturnValue({ cancel: jest.fn() } as any);
    jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(false);
    jest.spyOn(AccessibilityInfo, 'addEventListener').mockImplementation((_event, listener: any) => {
        changed = listener; return { remove };
    });
    jest.spyOn(LayoutAnimation, 'configureNext').mockImplementation(() => {});
});
afterEach(async () => {
    act(() => { tree?.unmount(); }); tree = undefined;
    await flush(); jest.restoreAllMocks();
});

it('prepares the first switcher rows in visible account order before the overlay opens', async () => {
    const accounts = Array.from({ length: 60 }, (_, i) => ({ address: `rHome${i}` }));
    const sorted = jest.fn(() => accounts);
    const source = jest.spyOn(AccountRepository, 'getAccounts').mockReturnValue({ length: 60, sorted } as any);
    const prints = jest.spyOn(palette, 'getAccountPrint').mockResolvedValue(undefined);
    const home = await mount();
    home.componentDidAppear();
    expect(source).toHaveBeenCalledWith({ hidden: false });
    expect(sorted).toHaveBeenCalledWith([['order', false]]);
    expect(prints.mock.calls.map(([uri]) => uri)).toEqual(accounts.slice(0, 9).map(a => avatarUri(a.address)));
    const overlay = new SwitchAccountOverlay({ discreetMode: false, showAddAccountButton: true });
    expect(overlay.render().props.height).toBeGreaterThan(0);
    expect(overlay.state.accounts).toEqual(accounts);
    home.componentDidDisappear();
    expect(prints.mock.calls[0][1]!()).toBe(false);
});

it('does no speculative sorting or artwork work when account icons are disabled', async () => {
    jest.spyOn(preference, 'accountIconsEnabled').mockReturnValue(false);
    const sorted = jest.fn();
    jest.spyOn(AccountRepository, 'getAccounts').mockReturnValue({ length: 60, sorted } as any);
    const prints = jest.spyOn(palette, 'getAccountPrint').mockResolvedValue(undefined);
    const home = await mount();
    home.componentDidAppear();
    expect(sorted).not.toHaveBeenCalled();
    expect(prints).not.toHaveBeenCalled();
});

it('animates both collapse and restore using one short native layout transition per change', async () => {
    const home = await mount();
    act(() => home.hideTopElements(true));
    expect(home.state.hideTopElements).toBe(true);
    expect(LayoutAnimation.configureNext).toHaveBeenLastCalledWith({
        duration: 250,
        update: { type: LayoutAnimation.Types.easeInEaseOut },
        create: { type: LayoutAnimation.Types.easeInEaseOut, property: LayoutAnimation.Properties.opacity },
        delete: { type: LayoutAnimation.Types.easeInEaseOut, property: LayoutAnimation.Properties.opacity },
    }, expect.any(Function), expect.any(Function));
    act(() => home.hideTopElements(false));
    expect(home.state.hideTopElements).toBe(false);
    expect(LayoutAnimation.configureNext).toHaveBeenCalledTimes(2);
});

it('ignores the settings overlay repeating the same hide request', async () => {
    const home = await mount();
    act(() => { home.hideTopElements(true); home.hideTopElements(true); });
    expect(LayoutAnimation.configureNext).toHaveBeenCalledTimes(1);
    expect(home.state.hideTopElements).toBe(true);
});

it('keeps rapid collapse/restore requests in order even within the same batched event', async () => {
    const home = await mount();
    act(() => { home.hideTopElements(true); home.hideTopElements(false); });
    expect(home.state.hideTopElements).toBe(false);
    expect(LayoutAnimation.configureNext).toHaveBeenCalledTimes(2);
});

it('respects Reduce Motion while still changing the visible header state', async () => {
    const home = await mount(); changed(true);
    act(() => home.hideTopElements(true));
    expect(home.state.hideTopElements).toBe(true);
    expect(LayoutAnimation.configureNext).not.toHaveBeenCalled();
    changed(false); act(() => home.hideTopElements(false));
    expect(LayoutAnimation.configureNext).toHaveBeenCalledTimes(1);
});

it('does not overwrite a newer accessibility event with a delayed initial query', async () => {
    let finish!: (enabled: boolean) => void;
    jest.mocked(AccessibilityInfo.isReduceMotionEnabled).mockReturnValue(new Promise(resolve => { finish = resolve; }));
    const home = await mount(); changed(true);
    await act(async () => { finish(false); await flush(); });
    act(() => home.hideTopElements(true));
    expect(LayoutAnimation.configureNext).not.toHaveBeenCalled();
});

it('removes its accessibility listener and ignores late overlay callbacks after unmount', async () => {
    const home = await mount(); const update = jest.spyOn(home, 'setState');
    act(() => tree!.unmount()); tree = undefined; update.mockClear();
    home.hideTopElements(true);
    expect(remove).toHaveBeenCalledTimes(1);
    expect(update).not.toHaveBeenCalled();
    expect(LayoutAnimation.configureNext).not.toHaveBeenCalled();
});

const finishTransition = (index = jest.mocked(LayoutAnimation.configureNext).mock.calls.length - 1) => {
    act(() => { jest.mocked(LayoutAnimation.configureNext).mock.calls[index][1]?.(); });
};

it('opens the sheet only once the native header transition finishes', async () => {
    const home = await mount(); const open = jest.fn();
    act(() => home.hideTopElements(true, open));
    expect(open).not.toHaveBeenCalled();
    finishTransition(); finishTransition();
    expect(open).toHaveBeenCalledTimes(1);
});

it('waits for the existing restore transition before running an action from the closed sheet', async () => {
    const home = await mount(); const action = jest.fn();
    act(() => home.hideTopElements(true)); finishTransition();
    act(() => home.hideTopElements(false));
    act(() => home.hideTopElements(false, action));
    expect(action).not.toHaveBeenCalled();
    expect(LayoutAnimation.configureNext).toHaveBeenCalledTimes(2);
    finishTransition(); expect(action).toHaveBeenCalledTimes(1);
});

it('cancels a pending open when reversed, leaving Home, or unmounting', async () => {
    const home = await mount(); const open = jest.fn();
    act(() => { home.hideTopElements(true, open); home.hideTopElements(false); });
    finishTransition(0); expect(open).not.toHaveBeenCalled(); finishTransition();
    act(() => home.hideTopElements(true, open));
    act(() => home.componentDidDisappear());
    finishTransition(); expect(open).not.toHaveBeenCalled();
    expect(home.state.hideTopElements).toBe(false);
    act(() => home.hideTopElements(true, open));
    act(() => tree!.unmount()); tree = undefined;
    finishTransition(); expect(open).not.toHaveBeenCalled();
});

it('completes after the state commit without waiting when Reduce Motion is enabled', async () => {
    const home = await mount(); changed(true);
    const open = jest.fn(() => expect(home.state.hideTopElements).toBe(true));
    act(() => home.hideTopElements(true, open));
    expect(open).toHaveBeenCalledTimes(1);
    expect(LayoutAnimation.configureNext).not.toHaveBeenCalled();
});

it('cancels a pending sheet open when the account or network changes', async () => {
    const home = await mount(); const open = jest.fn();
    jest.spyOn(home, 'updateAccountStatus').mockImplementation(() => {});
    act(() => home.hideTopElements(true, open));
    act(() => home.onCoreSettingsUpdate({ account: {}, network: {} } as any, { network: {} } as any));
    finishTransition();
    expect(open).not.toHaveBeenCalled();
    expect(home.state.hideTopElements).toBe(false);
});

const authenticate = async () => {
    const [screen, props] = jest.mocked(Navigator.showOverlay).mock.lastCall as any;
    expect(screen).toBe(AppScreens.Overlay.Auth);
    expect(props.canAuthorizeBiometrics).toBe(true);
    await props.onSuccess();
};

it('asks for the passcode or biometrics before the quick-onboarding red banner shows the secret numbers', async () => {
    const home = await mount();
    jest.mocked(Navigator.push).mockClear();
    act(() =>
        home.setState({
            account: {
                type: 'Regular',
                isValid: () => true,
                additionalInfoString: '{"degenMode":"0.0.0.0.0.0.0.0"}',
            } as any,
        }),
    );
    jest.spyOn(NetworkService, 'getNetwork').mockReturnValue({ key: 'MAINNET' } as any);
    const warning = home.renderDegenWarning()!;
    expect(warning.props.variant).toBe('red');
    warning.props.onPress();
    expect(Navigator.push).not.toHaveBeenCalled();
    await authenticate();
    expect(Navigator.push).toHaveBeenCalledWith(AppScreens.Account.Generate, {
        initial: { step: 'ViewPrivateKey', secretNumbers: Array(8).fill('0') },
    });
});

it('shows the secret numbers of a quick-onboarding account from the vault after authentication', async () => {
    const home = await mount();
    jest.mocked(Navigator.push).mockClear();
    const read = jest.spyOn(DegenSecrets, 'read').mockResolvedValue(Array(8).fill('1'));
    act(() =>
        home.setState({
            account: { type: 'Regular', isValid: () => true, additionalInfoString: '{"degenVault":true}' } as any,
        }),
    );
    jest.spyOn(NetworkService, 'getNetwork').mockReturnValue({ key: 'MAINNET' } as any);
    const warning = home.renderDegenWarning()!;
    expect(warning.props.variant).toBe('red');
    warning.props.onPress();
    await authenticate();
    expect(read).toHaveBeenCalledTimes(1);
    expect(Navigator.push).toHaveBeenCalledWith(AppScreens.Account.Generate, {
        initial: { step: 'ViewPrivateKey', secretNumbers: Array(8).fill('1') },
    });
    read.mockRestore();
});

it('shows no red banner once the secret numbers are backed up', async () => {
    const home = await mount();
    act(() => home.setState({ account: { type: 'Regular', additionalInfoString: '{}' } as any }));
    jest.spyOn(NetworkService, 'getNetwork').mockReturnValue({ key: 'MAINNET' } as any);
    expect(home.renderDegenWarning()).toBeNull();
});

it('opens the native backup wizard from the eligible Tangem Home banner and hides a confirmed link', async () => {
    const home = await mount();
    const account: any = { type: 'Tangem', balance: 10, flags: {}, additionalInfo: { cardId: 'SYNTHETIC' } };
    act(() => home.setState({ account }));
    jest.spyOn(NetworkService, 'getNetwork').mockReturnValue({ key: 'MAINNET' } as any);
    const warning = home.renderDegenWarning()!;
    expect(warning.props.variant).toBe('orange');
    warning.props.onPress();
    expect(Navigator.push).toHaveBeenCalledWith(AppScreens.Account.Edit.BackupTangemCard, { account });
    account.regularKey = 'rBackup';
    expect(home.renderDegenWarning()).toBeNull();
});
