/**
 * Issue 728. A tap on the notification of a sign request starts the app (a cold start, or a start for
 * a task that the system kept after it ended the process). The native side gives that notification
 * to the JavaScript as "the notification that started the app". The app is locked then: the review
 * of THAT request opens after the unlock, one time. A request that is resolved in the meantime gives
 * the message of the backend and no review.
 */
import { Alert, NativeModules } from 'react-native';
import messaging from '@react-native-firebase/messaging';

import { AppScreens } from '@common/constants';
import { setUserInApp } from '@common/helpers/lockGate';
import { Navigator } from '@common/helpers/navigator';
import LinkingService from '../LinkingService';
import NavigationService, { RootType } from '../NavigationService';
import { Payload, PayloadOrigin } from '@common/libs/payload';

import PushNotificationsService from '../PushNotificationsService';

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

const REQUEST_A = 'c2625db5-cb34-4831-86d4-bf9f2d9285b7';
const REQUEST_B = '0f6d7c1e-52a4-4d3b-9a57-6f0e7c1b2a44';

const signRequestPush = (messageId: string, payload: string): any => ({
    messageId,
    data: { category: 'SIGNTX', payload },
    notification: { title: 'Sign request', body: 'Sign In' },
});

const startedBy = (message: any) => {
    (messaging().getInitialNotification as jest.Mock).mockImplementation(() => Promise.resolve(message));
};

const settle = (ms = 120) =>
    new Promise((resolve) => {
        setTimeout(resolve, ms);
    });

describe('the notification that started the app (issue 728)', () => {
    let payloadFrom: jest.SpyInstance;
    let showModal: jest.SpyInstance;
    let alert: jest.SpyInstance;
    let root: jest.SpyInstance;

    beforeEach(() => {
        // the main screens are the root (the set-up: pendingStartSetUp.test.ts)
        root = jest.spyOn(NavigationService, 'getCurrentRoot').mockReturnValue(RootType.DefaultRoot);
        payloadFrom = jest.spyOn(Payload, 'from').mockImplementation(async (uuid: any) => {
            const payload = new Payload();
            // @ts-ignore (the test reads back which request the review got)
            payload.testUUID = uuid;
            return payload;
        });
        showModal = jest.spyOn(Navigator, 'showModal').mockImplementation((() => Promise.resolve()) as any);
        alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
        // @ts-ignore
        PushNotificationsService.lastOpenedMessageId = undefined;
        // @ts-ignore
        PushNotificationsService.initialNotification = undefined;
    });

    afterEach(() => {
        setUserInApp(true);
        startedBy(null);
        root.mockRestore();
        payloadFrom.mockRestore();
        showModal.mockRestore();
        alert.mockRestore();
    });

    const reviews = () =>
        showModal.mock.calls
            .filter((call) => call[0] === AppScreens.Modal.ReviewTransaction)
            .map((call) => call[1].payload.testUUID);

    it('waits at the lock, then opens the review of that request', async () => {
        // the start of the app: locked, the lock screen is up
        setUserInApp(false);
        startedBy(signRequestPush('message-a', REQUEST_A));

        PushNotificationsService.checkInitialNotification();
        await settle();
        // nothing is asked from the backend and nothing shows over the lock screen
        expect(payloadFrom).not.toHaveBeenCalled();
        expect(showModal).not.toHaveBeenCalled();

        // the user unlocks the app
        setUserInApp(true);
        await settle();
        expect(payloadFrom).toHaveBeenCalledTimes(1);
        expect(payloadFrom).toHaveBeenCalledWith(REQUEST_A, PayloadOrigin.PUSH_NOTIFICATION);
        expect(reviews()).toEqual([REQUEST_A]);
        expect(alert).not.toHaveBeenCalled();
    });

    it('keeps an unread Android tap across a locked start and repeated resume events', async () => {
        setUserInApp(false);
        const native = NativeModules.LocalNotificationModule;
        const peek = jest.fn().mockResolvedValueOnce({ key: 'activity-slot', messageId: 'message-a' })
            .mockResolvedValue(null);
        const finish = jest.fn().mockResolvedValue(undefined);
        native.peekPendingStart = peek;
        native.finishPendingStart = finish;
        try {
            startedBy(signRequestPush('message-a', REQUEST_A));
            PushNotificationsService.checkInitialNotification();
            PushNotificationsService.checkInitialNotification();
            await settle();
            expect(peek).not.toHaveBeenCalled();
            expect(finish).not.toHaveBeenCalled();
            expect(payloadFrom).not.toHaveBeenCalled();
            expect(showModal).not.toHaveBeenCalled();
            setUserInApp(true);
            await settle();
            expect(reviews()).toEqual([REQUEST_A]);
            expect(finish.mock.calls).toEqual([['activity-slot', true]]);
            expect(payloadFrom).toHaveBeenCalledTimes(1);
        } finally {
            delete native.peekPendingStart;
            delete native.finishPendingStart;
        }
    });

    it('delivers an early Android link only after unlock, even when Firebase has no message yet', async () => {
        setUserInApp(false);
        const native = NativeModules.LocalNotificationModule;
        const url = 'https://xaman.app/';
        const link = jest.spyOn(LinkingService, 'handleDeepLink').mockResolvedValue(undefined);
        const entry = { key: 'activity-slot', url, messageId: 'message-b' };
        native.peekPendingStart = jest.fn().mockResolvedValueOnce(entry).mockResolvedValueOnce(entry);
        const finish = jest.fn().mockResolvedValue(undefined);
        native.finishPendingStart = finish;
        try {
            startedBy(null);
            PushNotificationsService.checkInitialNotification();
            await settle();
            expect(link).not.toHaveBeenCalled();
            expect(finish).not.toHaveBeenCalled();
            setUserInApp(true);
            await settle();
            expect(link.mock.calls).toEqual([[{ url }]]);
            expect(finish.mock.calls).toEqual([['activity-slot', false]]);
        } finally {
            link.mockRestore();
            delete native.peekPendingStart;
            delete native.finishPendingStart;
        }
    });

    it('opens at once when the app is unlocked at the start (no lock needed)', async () => {
        setUserInApp(true);
        startedBy(signRequestPush('message-a', REQUEST_A));

        PushNotificationsService.checkInitialNotification();
        await settle();
        expect(reviews()).toEqual([REQUEST_A]);
    });

    it('is handled one time when the native side also sends it as an event', async () => {
        setUserInApp(false);
        const message = signRequestPush('message-a', REQUEST_A);
        startedBy(message);

        PushNotificationsService.handleNotificationOpen({ ...message });
        PushNotificationsService.checkInitialNotification();
        // (a second check, as after a second authentication)
        PushNotificationsService.checkInitialNotification();
        await settle();
        setUserInApp(true);
        await settle();
        expect(payloadFrom).toHaveBeenCalledTimes(1);
        expect(reviews()).toEqual([REQUEST_A]);
    });

    it('each notification opens its own request', async () => {
        // the first tap started the app; the review of request A opens after the unlock
        setUserInApp(false);
        startedBy(signRequestPush('message-a', REQUEST_A));
        PushNotificationsService.checkInitialNotification();
        await settle();
        setUserInApp(true);
        await settle();
        expect(reviews()).toEqual([REQUEST_A]);

        // later a tap on the next notification, with the app alive
        PushNotificationsService.handleNotificationOpen(signRequestPush('message-b', REQUEST_B));
        await settle();
        expect(payloadFrom).toHaveBeenLastCalledWith(REQUEST_B, PayloadOrigin.PUSH_NOTIFICATION);
        expect(reviews()).toEqual([REQUEST_A, REQUEST_B]);
    });

    it('a second notification that was tapped before the unlock: the start reads both, one is asked for', async () => {
        // Tap on A started the app (locked). The user did not unlock, left, and tapped B: B came as an
        // event. The native side then gives B at the first question and A at the second one.
        setUserInApp(false);
        const a = signRequestPush('message-a', REQUEST_A);
        const b = signRequestPush('message-b', REQUEST_B);
        const answers = [b, a, null, null];
        (messaging().getInitialNotification as jest.Mock).mockImplementation(() =>
            Promise.resolve(answers.length ? answers.shift() : null),
        );
        PushNotificationsService.handleNotificationOpen({ ...b });
        await settle();
        expect(payloadFrom).not.toHaveBeenCalled();

        // The unlock: the notification that waited is handled, then the start asks the native side.
        // B is on its way to the screen when A is read: A is not asked from the backend (a request is
        // asked for only when its review can be shown: pushSignRequestOnlyWhenShown.test.ts).
        setUserInApp(true);
        PushNotificationsService.checkInitialNotification();
        await settle();
        expect(answers).toEqual([null]);
        expect(payloadFrom.mock.calls.map((call) => call[0])).toEqual([REQUEST_B]);
        expect(reviews()).toEqual([REQUEST_B]);
    });

    it('asks the native side a limited number of times, and handles a repeated answer one time', async () => {
        setUserInApp(true);
        const message = signRequestPush('message-a', REQUEST_A);
        // (a native side that gives the same notification at every question)
        (messaging().getInitialNotification as jest.Mock).mockImplementation(() => Promise.resolve({ ...message }));
        const asked = (messaging().getInitialNotification as jest.Mock).mock.calls.length;

        PushNotificationsService.checkInitialNotification();
        await settle();
        expect((messaging().getInitialNotification as jest.Mock).mock.calls.length - asked).toBe(3);
        expect(reviews()).toEqual([REQUEST_A]);
    });

    it('tells the native side that the start was read, after the last read (not before)', async () => {
        const mark = NativeModules.LocalNotificationModule.startIntentRead as jest.Mock;
        mark.mockClear();
        setUserInApp(true);
        const a = signRequestPush('message-a', REQUEST_A);
        let release: (value: any) => void = () => undefined;
        const answers: Array<Promise<any>> = [
            Promise.resolve(a),
            new Promise((resolve) => {
                release = resolve;
            }),
        ];
        (messaging().getInitialNotification as jest.Mock).mockImplementation(
            () => answers.shift() ?? Promise.resolve(null),
        );

        PushNotificationsService.checkInitialNotification();
        await settle();
        // the second question has no answer yet
        expect(mark).not.toHaveBeenCalled();
        release(null);
        await settle();
        expect(mark).toHaveBeenCalledTimes(1);
        expect(reviews()).toEqual([REQUEST_A]);
    });

    it('opens the initial request on an older native build without startIntentRead', async () => {
        const module = NativeModules.LocalNotificationModule;
        const mark = module.startIntentRead;
        const log = jest.spyOn((PushNotificationsService as any).logger, 'error');
        try {
            delete module.startIntentRead;
            setUserInApp(true);
            startedBy(signRequestPush('message-a', REQUEST_A));
            PushNotificationsService.checkInitialNotification();
            await settle();
            expect(reviews()).toEqual([REQUEST_A]);
            expect(log).not.toHaveBeenCalled();
        } finally {
            module.startIntentRead = mark;
            log.mockRestore();
        }
    });

    it('tells it also when no notification started the app', async () => {
        const mark = NativeModules.LocalNotificationModule.startIntentRead as jest.Mock;
        mark.mockClear();
        startedBy(null);
        PushNotificationsService.checkInitialNotification();
        await settle();
        expect(mark).toHaveBeenCalledTimes(1);
        expect(showModal).not.toHaveBeenCalled();
    });

    it('a request that is resolved or expired gives the message of the backend, and no review', async () => {
        payloadFrom.mockImplementation(async () => {
            throw new Error('Payload handled by another client');
        });
        setUserInApp(false);
        startedBy(signRequestPush('message-a', REQUEST_A));

        PushNotificationsService.checkInitialNotification();
        await settle();
        expect(alert).not.toHaveBeenCalled();

        setUserInApp(true);
        await settle();
        expect(alert).toHaveBeenCalledTimes(1);
        expect(alert.mock.calls[0][1]).toBe('Payload handled by another client');
        expect(showModal).not.toHaveBeenCalled();
    });

    it('a notification with no usable request id opens nothing', async () => {
        setUserInApp(true);
        startedBy(signRequestPush('message-a', 'not-a-uuid'));

        PushNotificationsService.checkInitialNotification();
        await settle();
        expect(payloadFrom).not.toHaveBeenCalled();
        expect(showModal).not.toHaveBeenCalled();
    });
});
