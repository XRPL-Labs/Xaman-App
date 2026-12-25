/**
 * Issue 739, Android. A link or a tap on a notification that comes during the set-up of the app (the
 * onboarding) is not handled over the set-up screens: the lock gate is open there (no passcode yet),
 * so the reader also waits for the main screens. The entry is kept on the native side (not read, not
 * finished) and is handled one time, in its order, when the main screens are the root and the user
 * is in the unlocked app. An entry whose handling fails does not block the entries after it.
 */
import { NativeModules } from 'react-native';
import messaging from '@react-native-firebase/messaging';

import { setUserInApp } from '@common/helpers/lockGate';

import NavigationService, { RootType } from '../NavigationService';
import LinkingService from '../LinkingService';
import PushNotificationsService from '../PushNotificationsService';
import { pendingStartReader, PendingStart, HANDLE_LIMIT_MS } from '../pendingStartIntents';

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

// the native list: `peek` gives the head, `finish` takes it off (as PendingStartQueue does)
const nativeList = (entries: PendingStart[]) => {
    const list = [...entries];
    return {
        list,
        peek: jest.fn(async () => list[0] ?? null),
        finish: jest.fn(async (key: string) => {
            if (list[0]?.key === key) list.shift();
        }),
    };
};

// the root of the app, with the "root changed" event
const roots = (first?: RootType) => {
    let root = first;
    let waiting: Array<() => void> = [];
    return {
        mainRoot: () => root === RootType.DefaultRoot,
        nextRoot: () =>
            new Promise<void>((resolve) => {
                waiting.push(resolve);
            }),
        set: (next: RootType) => {
            root = next;
            const ready = waiting;
            waiting = [];
            ready.forEach((resolve) => resolve());
        },
    };
};

describe('the reader of the Android starts', () => {
    afterEach(() => setUserInApp(true));

    it('keeps the entries during the set-up, and handles them one time, in order, on the main screens', async () => {
        // the set-up: the gate is open (there is no passcode yet)
        setUserInApp(true);
        const native = nativeList([{ key: 'k1', url: 'xumm://first' }, { key: 'k2', messageId: 'm2' }]);
        const root = roots(RootType.OnboardingRoot);
        const handled: string[] = [];
        const read = pendingStartReader({
            ...native,
            handle: async (start) => {
                handled.push(start.key);
                return true;
            },
            mainRoot: root.mainRoot,
            nextRoot: root.nextRoot,
        });

        // a wake at the start, one for a new intent, one for a return to the app
        read();
        read();
        await settle();
        expect(native.peek).not.toHaveBeenCalled();
        expect(native.finish).not.toHaveBeenCalled();
        expect(handled).toEqual([]);
        expect(native.list).toHaveLength(2);

        // a root change that is not the main screens (the set-up again)
        root.set(RootType.OnboardingRoot);
        read();
        await settle();
        expect(handled).toEqual([]);
        expect(native.list).toHaveLength(2);

        // The set-up is done: the main screens are asked for. The lock check of that moment has not
        // passed yet (the gate is closed): still nothing.
        setUserInApp(false);
        root.set(RootType.DefaultRoot);
        await settle();
        expect(handled).toEqual([]);
        expect(native.peek).not.toHaveBeenCalled();

        setUserInApp(true);
        await settle();
        expect(handled).toEqual(['k1', 'k2']);
        expect(native.finish.mock.calls).toEqual([['k1', true], ['k2', true]]);
        expect(native.list).toHaveLength(0);

        // a later wake finds nothing
        await read();
        expect(handled).toEqual(['k1', 'k2']);
    });

    it('stops between two entries when the main screens go away', async () => {
        setUserInApp(true);
        const native = nativeList([{ key: 'k1', url: 'xumm://first' }, { key: 'k2', url: 'xumm://second' }]);
        const root = roots(RootType.DefaultRoot);
        const handled: string[] = [];
        const read = pendingStartReader({
            ...native,
            handle: async (start) => {
                handled.push(start.key);
                // (the first link ends with a reset of the app: the set-up is the root again)
                if (start.key === 'k1') root.set(RootType.OnboardingRoot);
                return true;
            },
            mainRoot: root.mainRoot,
            nextRoot: root.nextRoot,
        });
        read();
        await settle();
        expect(handled).toEqual(['k1']);
        expect(native.list.map((entry) => entry.key)).toEqual(['k2']);
        root.set(RootType.DefaultRoot);
        await settle();
        expect(handled).toEqual(['k1', 'k2']);
    });

    it('with no root condition (an older caller) only the lock gate counts', async () => {
        setUserInApp(true);
        const native = nativeList([{ key: 'k1', url: 'xumm://first' }]);
        const handle = jest.fn(async () => true);
        await pendingStartReader({ ...native, handle })();
        expect(handle).toHaveBeenCalledTimes(1);
    });

    it('finishes an entry whose handling fails, so the next entries are not blocked', async () => {
        setUserInApp(true);
        const native = nativeList([
            { key: 'bad', url: 'xumm://bad', messageId: 'm-bad' },
            { key: 'good', url: 'xumm://good' },
        ]);
        const failure = new Error('handle failed');
        const handled: string[] = [];
        const onError = jest.fn();
        const read = pendingStartReader({
            ...native,
            handle: async (start) => {
                handled.push(start.key);
                if (start.key === 'bad') throw failure;
                return true;
            },
            onError,
        });
        await expect(read()).resolves.toBeUndefined();
        expect(handled).toEqual(['bad', 'good']);
        // as "read": the entry leaves the list, it does not come back at the end
        expect(native.finish.mock.calls).toEqual([['bad', true], ['good', true]]);
        expect(native.list).toHaveLength(0);
        expect(onError.mock.calls).toEqual([['handle', failure]]);
        // the next wake does not handle it again
        await read();
        expect(handled).toEqual(['bad', 'good']);
    });

    it('a finish that fails: the next wake finishes the entry again and does not handle it again', async () => {
        setUserInApp(true);
        const native = nativeList([
            { key: 'k1', url: 'xumm://first', messageId: 'm1' },
            { key: 'k2', url: 'xumm://second' },
        ]);
        const failure = new Error('finish failed');
        native.finish.mockRejectedValueOnce(failure).mockRejectedValueOnce(failure);
        const handled: string[] = [];
        // (the messaging library had no message for m1: "not read")
        const handle = jest.fn(async (start: PendingStart) => {
            handled.push(start.key);
            return start.key !== 'k1';
        });
        const onError = jest.fn();
        const read = pendingStartReader({ ...native, handle, onError });
        await expect(read()).resolves.toBeUndefined();
        expect(onError.mock.calls).toEqual([['finish', failure]]);
        expect(handled).toEqual(['k1']);
        expect(native.list).toHaveLength(2);

        // the next wake: the finish fails one more time, the entry is still not handled again
        await read();
        expect(handled).toEqual(['k1']);
        expect(native.list).toHaveLength(2);

        // then the finish works, with the result of the one handling; the next entry is handled
        await read();
        expect(handled).toEqual(['k1', 'k2']);
        expect(native.finish.mock.calls).toEqual([['k1', false], ['k1', false], ['k1', false], ['k2', true]]);
        expect(native.list).toHaveLength(0);
    });

    it('an entry that comes back after "no message yet" is read again (same key, a later round)', async () => {
        setUserInApp(true);
        // the native side puts a deferred message id back at the end, with the same key
        const list: PendingStart[] = [{ key: 'k1', messageId: 'm1' }];
        const peek = jest.fn(async () => list[0] ?? null);
        const finish = jest.fn(async (key: string, messageRead: boolean) => {
            const head = list.shift();
            if (head && !messageRead) list.push(head);
            expect(head?.key).toBe(key);
        });
        const handle = jest.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(true);
        const read = pendingStartReader({ peek, finish, handle });
        await read();
        // one read per round
        expect(handle).toHaveBeenCalledTimes(1);
        expect(list).toHaveLength(1);
        await read();
        expect(handle).toHaveBeenCalledTimes(2);
        expect(list).toHaveLength(0);
    });

    describe('one slow entry', () => {
        beforeEach(() => jest.useFakeTimers());
        afterEach(() => jest.useRealTimers());

        // lets the promise chains of the reader run (no timer moves)
        const turns = async () => {
            for (let i = 0; i < 20; i++) {
                // eslint-disable-next-line no-await-in-loop
                await Promise.resolve();
            }
        };

        it('holds the next entries for the limit at most; its late result changes nothing', async () => {
            setUserInApp(true);
            const native = nativeList([
                { key: 'slow', url: 'xumm://slow', messageId: 'm-slow' },
                { key: 'next', url: 'xumm://next' },
            ]);
            let release: (messageRead: boolean) => void = () => undefined;
            const handled: string[] = [];
            const onError = jest.fn();
            const read = pendingStartReader({
                ...native,
                handle: (start) => {
                    handled.push(start.key);
                    if (start.key !== 'slow') return Promise.resolve(true);
                    return new Promise<boolean>((resolve) => {
                        release = resolve;
                    });
                },
                onError,
            });
            const done = read();
            await turns();
            expect(handled).toEqual(['slow']);

            jest.advanceTimersByTime(HANDLE_LIMIT_MS - 1);
            await turns();
            expect(native.finish).not.toHaveBeenCalled();
            expect(handled).toEqual(['slow']);

            jest.advanceTimersByTime(1);
            await turns();
            // finished as read, and the reader went on
            expect(handled).toEqual(['slow', 'next']);
            expect(native.finish.mock.calls).toEqual([['slow', true], ['next', true]]);
            await done;
            expect(onError).toHaveBeenCalledTimes(1);
            expect(onError.mock.calls[0][0]).toBe('slow');

            // the slow work ends at last, with "no message": no second finish, nothing put back
            release(false);
            await turns();
            expect(native.finish).toHaveBeenCalledTimes(2);
            expect(native.list).toHaveLength(0);
            await read();
            expect(handled).toEqual(['slow', 'next']);
        });

        it('a slow entry that fails after the limit is only logged', async () => {
            setUserInApp(true);
            const native = nativeList([{ key: 'slow', url: 'xumm://slow' }]);
            let fail: (error: Error) => void = () => undefined;
            const onError = jest.fn();
            const read = pendingStartReader({
                ...native,
                handle: () =>
                    new Promise<boolean>((resolve, reject) => {
                        fail = reject;
                    }),
                onError,
            });
            const done = read();
            await turns();
            jest.advanceTimersByTime(HANDLE_LIMIT_MS);
            await done;
            const late = new Error('late failure');
            fail(late);
            await turns();
            expect(onError.mock.calls.map((call) => call[0])).toEqual(['slow', 'handle']);
            expect(native.finish.mock.calls).toEqual([['slow', true]]);
        });

        it('an entry that ends in time has no limit left behind', async () => {
            setUserInApp(true);
            const native = nativeList([{ key: 'k1', url: 'xumm://first' }]);
            const onError = jest.fn();
            await pendingStartReader({ ...native, handle: async () => true, onError })();
            expect(jest.getTimerCount()).toBe(0);
            jest.advanceTimersByTime(HANDLE_LIMIT_MS * 2);
            expect(onError).not.toHaveBeenCalled();
        });
    });
});

describe('a link and a notification tap during the set-up of the app (Android)', () => {
    const native = NativeModules.LocalNotificationModule;
    let link: jest.SpyInstance;
    let open: jest.SpyInstance;
    let logged: jest.SpyInstance;

    beforeEach(() => {
        link = jest.spyOn(LinkingService, 'handleDeepLink').mockResolvedValue(undefined);
        open = jest.spyOn(PushNotificationsService, 'handleNotificationOpen').mockResolvedValue(undefined);
        logged = jest.spyOn((PushNotificationsService as any).logger, 'error').mockImplementation(() => {});
    });

    afterEach(async () => {
        // leave no reader that waits
        NavigationService.onRootChange(RootType.DefaultRoot);
        setUserInApp(true);
        await settle();
        delete native.peekPendingStart;
        delete native.finishPendingStart;
        (messaging().getInitialNotification as jest.Mock).mockImplementation(() => Promise.resolve(null));
        link.mockRestore();
        open.mockRestore();
        logged.mockRestore();
        // @ts-ignore
        NavigationService.currentRoot = undefined;
    });

    const useNativeList = (entries: PendingStart[]) => {
        const list = nativeList(entries);
        native.peekPendingStart = list.peek;
        native.finishPendingStart = list.finish;
        return list;
    };

    it('nothing opens over the set-up screens; after the set-up each entry opens one time, in order', async () => {
        const message = { messageId: 'message-a', data: { category: 'SIGNTX', payload: 'request-a' } };
        const list = useNativeList([{ key: 'k1', url: 'https://xaman.app/detect/first' }, { key: 'k2', messageId: 'message-a' }]);
        (messaging().getInitialNotification as jest.Mock).mockImplementation(() => Promise.resolve(message));

        // the set-up screens are the root, and the gate is open there
        NavigationService.onRootChange(RootType.OnboardingRoot);
        setUserInApp(true);

        // the events of the launch activity (a new intent, a return to the app) and a start check
        PushNotificationsService.checkInitialNotification();
        PushNotificationsService.checkInitialNotification();
        await settle();
        expect(link).not.toHaveBeenCalled();
        expect(open).not.toHaveBeenCalled();
        expect(list.peek).not.toHaveBeenCalled();
        expect(list.finish).not.toHaveBeenCalled();
        expect(list.list).toHaveLength(2);

        // the set-up is done
        NavigationService.onRootChange(RootType.DefaultRoot);
        await settle();
        expect(link.mock.calls).toEqual([[{ url: 'https://xaman.app/detect/first' }]]);
        expect(open.mock.calls).toEqual([[message]]);
        expect(link.mock.invocationCallOrder[0]).toBeLessThan(open.mock.invocationCallOrder[0]);
        expect(list.finish.mock.calls).toEqual([['k1', true], ['k2', true]]);

        // the check after the first authentication on the main screens finds nothing more
        PushNotificationsService.checkInitialNotification();
        await settle();
        expect(link).toHaveBeenCalledTimes(1);
        expect(open).toHaveBeenCalledTimes(1);
        expect(logged).not.toHaveBeenCalled();
    });

    it('before any root (the start of the process) nothing is read either', async () => {
        const list = useNativeList([{ key: 'k1', url: 'https://xaman.app/detect/first' }]);
        // @ts-ignore
        NavigationService.currentRoot = undefined;
        setUserInApp(true);
        PushNotificationsService.checkInitialNotification();
        await settle();
        expect(link).not.toHaveBeenCalled();
        expect(list.peek).not.toHaveBeenCalled();
        NavigationService.onRootChange(RootType.DefaultRoot);
        await settle();
        expect(link).toHaveBeenCalledTimes(1);
    });

    it('a link whose handling fails is logged and leaves the list; the next one opens', async () => {
        const list = useNativeList([{ key: 'k1', url: 'xumm://bad' }, { key: 'k2', url: 'xumm://good' }]);
        const failure = new Error('link failed');
        link.mockRejectedValueOnce(failure);
        NavigationService.onRootChange(RootType.DefaultRoot);
        setUserInApp(true);
        PushNotificationsService.checkInitialNotification();
        await settle();
        expect(link.mock.calls).toEqual([[{ url: 'xumm://bad' }], [{ url: 'xumm://good' }]]);
        expect(list.finish.mock.calls).toEqual([['k1', true], ['k2', true]]);
        expect(logged).toHaveBeenCalledWith('pending Android start: handle', failure);
    });

    it('without the native reader (iOS, an older Android build) the start check is the one of before', async () => {
        expect(native.peekPendingStart).toBeUndefined();
        const initial = messaging().getInitialNotification as jest.Mock;
        initial.mockClear();
        NavigationService.onRootChange(RootType.OnboardingRoot);
        setUserInApp(true);
        PushNotificationsService.checkInitialNotification();
        await settle();
        // (the root is not asked: this path did not change)
        expect(initial).toHaveBeenCalledTimes(1);
    });
});
