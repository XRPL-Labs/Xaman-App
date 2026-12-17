/**
 * Home: "Simplicity UI" is off for everybody (issue 745), also for a user who has the stored value 'true'.
 * The Home screen keeps its three moments: `undefined` while the stored value is read, then `false`.
 */
import React from 'react';
import renderer, { act } from 'react-test-renderer';
import { AccessibilityInfo, InteractionManager } from 'react-native';

import Preferences from '@common/libs/preferences';

import NetworkService from '@services/NetworkService';

import HomeView from '../HomeView';
import styles from '../styles';

const mockNetwork = { key: 'TESTNET', defaultNode: { endpoint: 'wss://node.example' } };
const mockAccount = { address: 'rAccount', details: [{}], balance: 25, hasLedgerDetails: () => true };

jest.mock('@store/repositories', () => ({
    CoreRepository: {
        getSettings: () => ({ account: mockAccount, network: mockNetwork, developerMode: true }),
        on: jest.fn(),
        off: jest.fn(),
    },
    AccountRepository: { getAccounts: () => [mockAccount], on: jest.fn(), off: jest.fn() },
}));
jest.mock('@common/libs/preferences', () => ({
    __esModule: true,
    default: { get: jest.fn(), set: jest.fn(), keys: { EXPERIMENTAL_SIMPLICITY_UI: 'EXPERIMENTAL_SIMPLICITY_UI' } },
}));
jest.mock('react-native-navigation', () => ({
    Navigation: { events: () => ({ bindComponent: () => ({ remove: jest.fn() }) }) },
}));
jest.mock('@common/helpers/navigator', () => ({ Navigator: { push: jest.fn(), showOverlay: jest.fn() } }));
jest.mock('tangem-sdk-react-native', () => ({
    __esModule: true,
    default: { stopSession: () => Promise.resolve() },
}));

const get = Preferences.get as jest.Mock;

let tree: renderer.ReactTestRenderer | undefined;
const flush = async () => {
    for (let i = 0; i < 10; i++) await Promise.resolve();
};
const mount = () => {
    act(() => {
        tree = renderer.create(<HomeView timestamp={1} />);
    });
    return tree!.getInstance() as unknown as HomeView;
};

// every element that a render method gives, also inside arrays and fragments
const elements = (node: any): any[] => {
    if (Array.isArray(node)) return node.flatMap(elements);
    if (!React.isValidElement(node)) return [];
    return [node, ...elements((node.props as any).children)];
};

beforeEach(() => {
    get.mockReset();
    jest.spyOn(HomeView.prototype, 'render').mockReturnValue(null);
    jest.spyOn(InteractionManager, 'runAfterInteractions').mockReturnValue({ cancel: jest.fn() } as any);
    jest.spyOn(NetworkService, 'hasSwap').mockReturnValue(false);
    jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(false);
    jest.spyOn(AccessibilityInfo, 'addEventListener').mockReturnValue({ remove: jest.fn() } as any);
});
afterEach(async () => {
    act(() => {
        tree?.unmount();
    });
    tree = undefined;
    await flush();
    jest.restoreAllMocks();
});

describe.each([
    ['the stored value is "true"', () => Promise.resolve('true')],
    ['the stored value is "false"', () => Promise.resolve('false')],
    ['no value is stored', () => Promise.resolve(null)],
    ['the stored value can not be read', () => Promise.reject(new Error('no preferences'))],
])('Home when %s', (_name, stored) => {
    it('is the normal Home: `undefined` while loading, then `false`, never `true`', async () => {
        get.mockImplementation(stored);
        const home = mount();

        // the loading moment: the stored value is asked for, the answer is not there yet
        expect(get).toHaveBeenCalledTimes(1);
        expect(get).toHaveBeenCalledWith('EXPERIMENTAL_SIMPLICITY_UI');
        expect(home.state.experimentalUI).toBeUndefined();
        expect(home.renderNetworkDetails()).toBeNull();

        await act(async () => {
            await flush();
        });
        expect(home.state.experimentalUI).toBe(false);
        // the app never writes the value
        expect(Preferences.set).not.toHaveBeenCalled();

        // the list of assets gets `false`: the normal list
        const assets = home.renderAssets() as any;
        expect(assets.props.experimentalUI).toBe(false);
        expect(assets.props.account).toBe(mockAccount);

        // the node line of developer mode shows (it is hidden in the "Simplicity UI")
        expect((home.renderNetworkDetails() as any).props).toEqual({ fallbackEndpoint: 'wss://node.example' });

        // the Request button has the normal style
        act(() => home.setState({ isSpendable: true }));
        const request = elements(home.renderButtons()).find((element) => element.props.testID === 'request-button');
        expect(request.props.containerStyle).toBe(styles.requestButtonContainer);
        expect(request.props.textStyle).toBe(styles.requestButtonText);
        expect(request.props.iconStyle).toEqual([styles.iconRotateX, styles.requestButtonIcon]);
    });
});

it('the Home styles have no "Simplicity UI" style left', () => {
    expect(Object.keys(styles).filter((name) => /Clean$/.test(name))).toEqual([]);
});
