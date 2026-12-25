import React from 'react';
import { InteractionManager, Text } from 'react-native';
import renderer, { act } from 'react-test-renderer';
import { CoreRepository } from '@store/repositories';
import BackendService from '@services/BackendService';
import { LoadingIndicator } from '../../LoadingIndicator';
import SortableFlatList from '../SortableFlatList';

jest.mock('@store/repositories', () => ({
    CoreRepository: { getSettings: jest.fn(), on: jest.fn(), off: jest.fn() },
    AccountRepository: { on: jest.fn(), off: jest.fn() },
}));
jest.mock('@services/BackendService', () => ({
    __esModule: true, default: { getAccountWorth: jest.fn(), getCurrencyRate: jest.fn() },
}));
jest.mock('@services/AppService', () => ({
    __esModule: true, default: { addListener: jest.fn(), removeListener: jest.fn() },
    AppStateStatus: { Active: 'Active' },
}));
jest.mock('@common/helpers/navigator', () => ({ Navigator: {} }));
jest.mock('../../Avatar', () => ({ Avatar: () => null }));

const settings = {
    accountWorthInfo: 'id|Account Worth', accountWorthActive: true, currency: 'USD',
    account: { address: 'rSameAccount' }, network: { key: 'MAINNET' },
};
const prices = jest.fn();
let tree: renderer.ReactTestRenderer;
let list: SortableFlatList;
const labels = () => tree.root.findAllByType(Text).map(node => node.props.children);
const spinners = () => tree.root.findAllByType(LoadingIndicator);
const refresh = (network = settings.network.key) => {
    settings.network = { key: network };
    act(() => list.updateSettingsHandler(settings));
};
const pendingWorth = () => {
    let resolve: (value: { totalValue: number }) => void;
    let reject: (error: Error) => void;
    jest.mocked(BackendService.getAccountWorth).mockReturnValueOnce(new Promise((done, fail) => {
        resolve = done;
        reject = fail;
    }));
    return {
        succeed: (totalValue: number) => act(async () => { resolve({ totalValue }); }),
        fail: () => act(async () => { reject(new Error('offline')); }),
    };
};

beforeEach(async () => {
    jest.useFakeTimers();
    jest.clearAllMocks();
    settings.network = { key: 'MAINNET' };
    jest.mocked(CoreRepository.getSettings).mockReturnValue(settings as any);
    jest.mocked(BackendService.getCurrencyRate).mockResolvedValue({ code: 'USD', symbol: '$', rate: 1, lastSync: 1 });
    jest.mocked(BackendService.getAccountWorth).mockResolvedValue({ totalValue: 197592 });
    jest.spyOn(InteractionManager, 'runAfterInteractions').mockImplementation((callback: any) => {
        callback();
        return { cancel: jest.fn() } as any;
    });
    await act(async () => {
        tree = renderer.create(
            <SortableFlatList
                topFade={false}
                accWorthEnabled
                itemHeight={50}
                dataSource={[{ id: 'native' }]}
                keyExtractor={item => `token-${item.id}`}
                renderItem={() => null}
                updateTokenPrices={prices}
            />,
        );
    });
    list = tree.getInstance() as SortableFlatList;
});

afterEach(() => {
    act(() => tree.unmount());
    jest.restoreAllMocks();
    jest.useRealTimers();
});

it('replaces only the amount and currency while the same address loads on another network', async () => {
    expect(labels()).toEqual(['Account Worth', '$', '197,592']);
    const next = pendingWorth();
    refresh('XAHAU');
    expect(spinners()).toHaveLength(1);
    expect(labels()).toEqual(['Account Worth']);
    expect(BackendService.getAccountWorth).toHaveBeenCalledTimes(2);
    expect(BackendService.getAccountWorth).toHaveBeenLastCalledWith(
        'rSameAccount', 'XAHAU', 'USD', 'UPDATE_SETTINGS_HANDLER',
    );
    await next.succeed(288.14);
    expect(spinners()).toHaveLength(0);
    expect(labels()).toEqual(['Account Worth', '$', '288.14']);
});

it('keeps a loaded zero visible on settings updates and polling on the same network', async () => {
    const zero = pendingWorth();
    refresh();
    await zero.succeed(0);
    const previous = labels();
    expect(previous).toEqual(['Account Worth', '$', '0']);
    const update = pendingWorth();
    refresh();
    expect(spinners()).toHaveLength(0);
    expect(labels()).toEqual(previous);
    await update.succeed(0);
    const poll = pendingWorth();
    act(() => { jest.advanceTimersByTime(30000); });
    expect(spinners()).toHaveLength(0);
    expect(labels()).toEqual(previous);
    await poll.succeed(1);
});

it('ignores late successes and failures from the previous network', async () => {
    const oldSuccess = pendingWorth();
    refresh();
    expect(spinners()).toHaveLength(0);
    const oldFailure = pendingWorth();
    refresh();
    const next = pendingWorth();
    refresh('XAHAU');
    await oldFailure.fail();
    expect(spinners()).toHaveLength(1);
    await next.succeed(288.14);
    await oldSuccess.succeed(9876);
    expect(labels()).toEqual(['Account Worth', '$', '288.14']);
    expect(prices).toHaveBeenCalledTimes(2);
});

it('waits for the new request when switching away and back before a refresh finishes', async () => {
    const original = pendingWorth();
    refresh();
    const away = pendingWorth();
    refresh('XAHAU');
    const back = pendingWorth();
    refresh('MAINNET');
    await original.succeed(100);
    await away.succeed(200);
    expect(spinners()).toHaveLength(1);
    expect(labels()).toEqual(['Account Worth']);
    await back.succeed(300);
    expect(labels()).toEqual(['Account Worth', '$', '300']);
});

it('ends a failed switch without showing the previous amount or inventing a zero', async () => {
    const next = pendingWorth();
    refresh('XAHAU');
    await next.fail();
    expect(spinners()).toHaveLength(0);
    expect(labels()).toEqual(['Account Worth', '—']);
    const retry = pendingWorth();
    refresh();
    await retry.succeed(0);
    expect(labels()).toEqual(['Account Worth', '$', '0']);
});
