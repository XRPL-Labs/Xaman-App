/**
 * Issues 831 and 832: the "Add a token" button of Home (list header, empty list, filter panel). It opens the
 * tokens xApp only when that xApp can open on the connected network (services/tokensXApp has the rule); else the
 * "Add a token" panel of the app. Before, the button followed the swap switch alone: on XRPL Testnet it ended on
 * the stop screen "This xApp is not available on the network you are connected with".
 *
 * The screen opens in the tap, with no wait, when the route is known at once. The list asks for the route data
 * when it comes on screen.
 */
import React from 'react';
import renderer, { act } from 'react-test-renderer';
import { InteractionManager } from 'react-native';

import { Navigator } from '@common/helpers/navigator';
import { AppScreens } from '@common/constants';
import NavigationService from '@services/NavigationService';
import { addTokenRouteNow, prefetchTokensXAppNetworks, tokensXAppAnswer } from '@services/tokensXApp';
import { SortableFlatList } from '@components/General';
import { ListHeader } from '@components/Modules/AssetsList/Tokens/ListHeader';
import { ListEmpty } from '@components/Modules/AssetsList/Tokens/ListEmpty';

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
    __esModule: true, default: { getNativeAsset: () => 'XRP', hasSwap: () => true },
}));
jest.mock('@services/NavigationService', () => ({
    __esModule: true,
    default: { getCurrentScreen: jest.fn(), getCurrentModal: jest.fn(), getCurrentOverlay: jest.fn() },
}));
jest.mock('@services/tokensXApp', () => ({
    addTokenRouteNow: jest.fn(),
    tokensXAppAnswer: jest.fn(),
    prefetchTokensXAppNetworks: jest.fn(),
}));

/* Helpers ==================================================================== */
const account = (address = 'rTheAccount') => ({
    address, balance: 100, ownerCount: 0, sequence: 7, flags: {}, isValid: () => true, getStateVersion: () => 7,
    lines: Object.assign([], { sorted: () => [] }),
}) as any;

let tree: renderer.ReactTestRenderer;
const addTokenPress = jest.fn();
const element = (owner: any, withXAppRoute = true, network = 'MAINNET', discreetMode = false) => (
    React.createElement(TokensList, {
        account: owner, discreetMode, spendable: true, network: { key: network } as any,
        onChangeCategoryPress: jest.fn(), hideTopElements: jest.fn(),
        ...(withXAppRoute ? { addTokenPress } : {}),
    })
);
const mount = (owner: any, withXAppRoute = true, network = 'MAINNET') => {
    act(() => {
        tree = renderer.create(element(owner, withXAppRoute, network));
    });
};
// the handler of the button of the list header
const handler = (): (() => Promise<void>) => tree.root.findByType(ListHeader).props.onTokenAddPress;
// where the user is
const place = (
    screen = 'app.TabBar.Home', modal: string | undefined = undefined, overlay: string | undefined = undefined,
) => {
    jest.mocked(NavigationService.getCurrentScreen).mockReturnValue(screen as any);
    jest.mocked(NavigationService.getCurrentModal).mockReturnValue(modal);
    jest.mocked(NavigationService.getCurrentOverlay).mockReturnValue(overlay);
};
// a route that needs the answer of the backend; the test gives the answer
const ask = () => {
    let answer!: (toXApp: boolean) => void;
    let fail!: (error: Error) => void;
    jest.mocked(addTokenRouteNow).mockReturnValue('ask');
    jest.mocked(tokensXAppAnswer).mockReturnValueOnce(
        new Promise((resolve, reject) => {
            answer = resolve;
            fail = reject;
        }),
    );
    return { answer: (toXApp: boolean) => answer(toXApp), fail: (error: Error) => fail(error) };
};
const opened = () => ({
    xApp: addTokenPress.mock.calls.length,
    panel: jest.mocked(Navigator.showOverlay).mock.calls.length,
});

beforeEach(() => {
    jest.clearAllMocks();
    jest.spyOn(InteractionManager, 'runAfterInteractions').mockReturnValue({ cancel: jest.fn() } as any);
    jest.mocked(addTokenRouteNow).mockReturnValue('panel');
    place();
});
afterEach(() => {
    act(() => tree?.unmount());
    jest.restoreAllMocks();
});

/* Tests ==================================================================== */
describe('the route is known at once: the screen opens in the tap', () => {
    it('the tokens xApp, with no wait', () => {
        jest.mocked(addTokenRouteNow).mockReturnValue('xapp');
        mount(account());

        // no await: the xApp route is called before the handler returns
        handler()();
        expect(opened()).toEqual({ xApp: 1, panel: 0 });
        expect(tokensXAppAnswer).not.toHaveBeenCalled();
    });

    it('the panel of the app, for the account on screen, with no wait', () => {
        const owner = account();
        mount(owner);

        handler()();
        expect(opened()).toEqual({ xApp: 0, panel: 1 });
        expect(Navigator.showOverlay).toHaveBeenCalledWith(AppScreens.Overlay.AddToken, { account: owner });
        expect(tokensXAppAnswer).not.toHaveBeenCalled();
    });

    it('each tap opens (no tap is held back when nothing is awaited)', () => {
        jest.mocked(addTokenRouteNow).mockReturnValue('xapp');
        mount(account());
        handler()();
        handler()();
        expect(opened()).toEqual({ xApp: 2, panel: 0 });
    });

    it('the rule gives an error: the panel of the app', () => {
        jest.mocked(addTokenRouteNow).mockImplementation(() => {
            throw new Error('no profile');
        });
        mount(account());
        handler()();
        expect(opened()).toEqual({ xApp: 0, panel: 1 });
    });

    it('a list without the xApp route opens the panel of the app and does not ask', () => {
        jest.mocked(addTokenRouteNow).mockReturnValue('xapp');
        mount(account(), false);
        handler()();

        expect(addTokenRouteNow).not.toHaveBeenCalled();
        expect(opened()).toEqual({ xApp: 0, panel: 1 });
    });

    it('a tap in the filter panel after the list was made again (the handler of the old list) still opens', () => {
        jest.mocked(addTokenRouteNow).mockReturnValue('xapp');
        const owner = account();
        mount(owner);
        const old = handler();
        act(() => tree.unmount());

        old();
        expect(opened()).toEqual({ xApp: 1, panel: 0 });

        jest.mocked(addTokenRouteNow).mockReturnValue('panel');
        old();
        expect(opened()).toEqual({ xApp: 1, panel: 1 });
        expect(Navigator.showOverlay).toHaveBeenCalledWith(AppScreens.Overlay.AddToken, { account: owner });
    });

    it('the button of the empty list has the same route', () => {
        mount(account());
        // the list draws this element when the account has no token
        const empty = tree.root.findByType(SortableFlatList).props.renderEmptyList();
        expect(empty.type).toBe(ListEmpty);
        expect(empty.props.onTokenAddButtonPress).toBe(handler());

        empty.props.onTokenAddButtonPress();
        expect(opened()).toEqual({ xApp: 0, panel: 1 });
    });
});

describe('the route needs the answer of the backend: a short wait', () => {
    it('the answer says yes: the tokens xApp', async () => {
        const backend = ask();
        mount(account());

        let tap!: Promise<void>;
        act(() => {
            tap = handler()();
        });
        expect(opened()).toEqual({ xApp: 0, panel: 0 });

        await act(async () => {
            backend.answer(true);
            await tap;
        });
        expect(opened()).toEqual({ xApp: 1, panel: 0 });
    });

    it('the answer says no: the panel of the app', async () => {
        const backend = ask();
        const owner = account();
        mount(owner);

        const tap = handler()();
        backend.answer(false);
        await tap;
        expect(opened()).toEqual({ xApp: 0, panel: 1 });
        expect(Navigator.showOverlay).toHaveBeenCalledWith(AppScreens.Overlay.AddToken, { account: owner });
    });

    it('the answer is an error: the panel of the app', async () => {
        const backend = ask();
        mount(account());

        const tap = handler()();
        backend.fail(new Error('no answer'));
        await tap;
        expect(opened()).toEqual({ xApp: 0, panel: 1 });
    });

    it('a second tap during the wait opens nothing more; the next tap after it works again', async () => {
        const backend = ask();
        mount(account());

        const first = handler()();
        const second = handler()();
        backend.answer(false);
        await first;
        await second;

        expect(tokensXAppAnswer).toHaveBeenCalledTimes(1);
        expect(opened()).toEqual({ xApp: 0, panel: 1 });

        jest.mocked(addTokenRouteNow).mockReturnValue('xapp');
        handler()();
        expect(opened()).toEqual({ xApp: 1, panel: 1 });
    });

    it('the list is gone before the answer: nothing opens', async () => {
        const backend = ask();
        mount(account());

        const tap = handler()();
        act(() => tree.unmount());
        backend.answer(true);
        await tap;
        expect(opened()).toEqual({ xApp: 0, panel: 0 });
    });

    it.each([
        ['another screen', ['app.TabBar.Events', undefined, undefined]],
        ['a modal on top', ['app.TabBar.Home', 'modal.Scan', undefined]],
        ['an overlay on top (the lock screen)', ['app.TabBar.Home', undefined, 'overlay.Lock']],
    ])('the user is at another place after the wait (%s): nothing opens', async (_name, after) => {
        const backend = ask();
        mount(account());

        const tap = handler()();
        place(...(after as [string, string | undefined, string | undefined]));
        backend.answer(true);
        await tap;
        expect(opened()).toEqual({ xApp: 0, panel: 0 });

        // back on the list: the next tap works
        place();
        jest.mocked(addTokenRouteNow).mockReturnValue('xapp');
        handler()();
        expect(opened()).toEqual({ xApp: 1, panel: 0 });
    });

    it('the filter panel was on top at the tap and went away during the wait: the screen opens', async () => {
        const backend = ask();
        mount(account());

        place('app.TabBar.Home', undefined, 'overlay.AssetListFilter');
        const tap = handler()();
        place();
        backend.answer(false);
        await tap;
        expect(opened()).toEqual({ xApp: 0, panel: 1 });
    });

    it('the same place after the wait (also with a modal under the list): the screen opens', async () => {
        const backend = ask();
        mount(account());

        place('app.TabBar.Home', 'modal.Some', 'overlay.Some');
        const tap = handler()();
        backend.answer(true);
        await tap;
        expect(opened()).toEqual({ xApp: 1, panel: 0 });
    });
});

describe('the list asks for the route data before the first tap', () => {
    it('when it comes on screen', () => {
        mount(account());
        expect(prefetchTokensXAppNetworks).toHaveBeenCalledTimes(1);
    });

    it('not for a list without the xApp route', () => {
        mount(account(), false);
        act(() => tree.update(element(account(), false, 'XAHAU')));
        expect(prefetchTokensXAppNetworks).not.toHaveBeenCalled();
    });

    it('again when the network changes, not for another update', () => {
        const owner = account();
        mount(owner);

        act(() => tree.update(element(owner, true, 'MAINNET', true)));
        act(() => tree.update(element(account('rAnotherAccount'), true, 'MAINNET')));
        expect(prefetchTokensXAppNetworks).toHaveBeenCalledTimes(1);

        act(() => tree.update(element(owner, true, 'TESTNET')));
        expect(prefetchTokensXAppNetworks).toHaveBeenCalledTimes(2);
    });

    it('an error of the request does not stop the list', () => {
        jest.mocked(prefetchTokensXAppNetworks).mockImplementationOnce(() => {
            throw new Error('no profile');
        });
        expect(() => mount(account())).not.toThrow();
        handler()();
        expect(opened()).toEqual({ xApp: 0, panel: 1 });
    });
});
