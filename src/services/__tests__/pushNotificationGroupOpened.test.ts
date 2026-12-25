/**
 * Android 15 and later: the app puts the notifications of its push messages into one group with its own
 * summary (PushNotificationDisplay, native). A tap on the collapsed group is not about one message: the
 * launch activity gives it to the JavaScript as a start with `group`, and the app shows the Events tab (the
 * list with the open requests). No request is opened by that tap, and nothing shows while the app is locked.
 */
import { NativeModules } from 'react-native';
import messaging from '@react-native-firebase/messaging';

import { setUserInApp } from '@common/helpers/lockGate';
import { Navigator } from '@common/helpers/navigator';

import NavigationService, { RootType } from '../NavigationService';
import LinkingService from '../LinkingService';
import PushNotificationsService from '../PushNotificationsService';
import { PendingStart } from '../pendingStartIntents';

jest.mock('@react-native-firebase/messaging', () => {
    const api = {
        hasPermission: jest.fn(() => Promise.resolve(1)),
        requestPermission: jest.fn(() => Promise.resolve(1)),
        getToken: jest.fn(() => Promise.resolve('token')),
        onMessage: jest.fn(),
        onNotificationOpenedApp: jest.fn(),
        getInitialNotification: jest.fn(() => Promise.resolve(null)),
    };
    const module: any = () => api;
    module.AuthorizationStatus = { NOT_DETERMINED: -1, DENIED: 0, AUTHORIZED: 1, PROVISIONAL: 2 };
    return { __esModule: true, default: module };
});

const settle = (ms = 60) =>
    new Promise((resolve) => {
        setTimeout(resolve, ms);
    });

describe('a tap on the group of the notifications of the app (Android)', () => {
    const native = NativeModules.LocalNotificationModule;
    let tab: jest.SpyInstance;
    let link: jest.SpyInstance;
    let open: jest.SpyInstance;
    let logged: jest.SpyInstance;
    const listUpdates = jest.fn();

    // the native list: `peek` gives the head, `finish` takes it off (as PendingStartQueue does)
    const useNativeList = (entries: PendingStart[]) => {
        const list = [...entries];
        const peek = jest.fn(async () => list[0] ?? null);
        const finish = jest.fn(async (key: string) => {
            if (list[0]?.key === key) list.shift();
        });
        native.peekPendingStart = peek;
        native.finishPendingStart = finish;
        return { list, peek, finish };
    };

    beforeEach(() => {
        tab = jest.spyOn(Navigator, 'navigateToTab').mockImplementation(() => {});
        link = jest.spyOn(LinkingService, 'handleDeepLink').mockResolvedValue(undefined);
        open = jest.spyOn(PushNotificationsService, 'handleNotificationOpen').mockResolvedValue(undefined);
        logged = jest.spyOn((PushNotificationsService as any).logger, 'error').mockImplementation(() => {});
        listUpdates.mockClear();
        PushNotificationsService.on('signRequestUpdate', listUpdates);
        (messaging().getInitialNotification as jest.Mock).mockClear();
    });

    afterEach(async () => {
        // leave no reader that waits
        NavigationService.onRootChange(RootType.DefaultRoot);
        setUserInApp(true);
        await settle();
        delete native.peekPendingStart;
        delete native.finishPendingStart;
        (messaging().getInitialNotification as jest.Mock).mockImplementation(() => Promise.resolve(null));
        PushNotificationsService.off('signRequestUpdate', listUpdates);
        tab.mockRestore();
        link.mockRestore();
        open.mockRestore();
        logged.mockRestore();
        // @ts-ignore
        NavigationService.currentRoot = undefined;
    });

    it('shows the Events tab with the user in the unlocked app, and opens no request', async () => {
        const list = useNativeList([{ key: 'k1', group: true }]);
        NavigationService.onRootChange(RootType.DefaultRoot);

        // the tap came on the lock screen: the app is locked
        setUserInApp(false);
        PushNotificationsService.checkInitialNotification();
        await settle();
        expect(tab).not.toHaveBeenCalled();
        expect(list.finish).not.toHaveBeenCalled();
        expect(list.list).toHaveLength(1);

        // the user unlocked the app
        setUserInApp(true);
        await settle();
        expect(tab.mock.calls).toEqual([['Events']]);
        expect(listUpdates).toHaveBeenCalledTimes(1);
        expect(list.finish.mock.calls).toEqual([['k1', true]]);
        // no message is asked from the messaging library, and nothing is opened
        expect(messaging().getInitialNotification).not.toHaveBeenCalled();
        expect(open).not.toHaveBeenCalled();
        expect(link).not.toHaveBeenCalled();
        expect(logged).not.toHaveBeenCalled();

        // a later check finds nothing more
        PushNotificationsService.checkInitialNotification();
        await settle();
        expect(tab).toHaveBeenCalledTimes(1);
    });

    it('a tap on one notification after a tap on the group still opens its own message', async () => {
        const message = { messageId: 'message-a', data: { category: 'SIGNTX', payload: 'request-a' } };
        const list = useNativeList([
            { key: 'k1', group: true },
            { key: 'k2', messageId: 'message-a' },
        ]);
        (messaging().getInitialNotification as jest.Mock).mockImplementation(() => Promise.resolve(message));
        NavigationService.onRootChange(RootType.DefaultRoot);
        setUserInApp(true);

        PushNotificationsService.checkInitialNotification();
        await settle();
        expect(tab.mock.calls).toEqual([['Events']]);
        expect(open.mock.calls).toEqual([[message]]);
        expect(tab.mock.invocationCallOrder[0]).toBeLessThan(open.mock.invocationCallOrder[0]);
        expect(list.finish.mock.calls).toEqual([
            ['k1', true],
            ['k2', true],
        ]);
    });

    it('a start without the mark does not change the tab', async () => {
        useNativeList([{ key: 'k1', url: 'https://xaman.app/detect/first' }]);
        NavigationService.onRootChange(RootType.DefaultRoot);
        setUserInApp(true);
        PushNotificationsService.checkInitialNotification();
        await settle();
        expect(link).toHaveBeenCalledTimes(1);
        expect(tab).not.toHaveBeenCalled();
        expect(listUpdates).not.toHaveBeenCalled();
    });
});
