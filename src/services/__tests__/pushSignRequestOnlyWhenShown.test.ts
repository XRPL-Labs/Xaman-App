/**
 * Issue 728. A sign request of a notification is asked from the backend only when its review can be
 * shown: the backend takes the question as "opened in the app". With a review on the screen, or
 * another request of a notification on its way to the screen, the request is not asked for and stays
 * in the Events list.
 *
 * The rule "a review is open or on its way" is the real one of `Navigator.showModal` here: only the
 * navigation library under it is a double (it "shows" the modal and the navigation service then has
 * it as the modal on the screen, as in the app).
 */
import { Alert } from 'react-native';
import { Navigation } from 'react-native-navigation';
import messaging from '@react-native-firebase/messaging';

import { AppScreens } from '@common/constants';
import { setUserInApp } from '@common/helpers/lockGate';
import { Payload } from '@common/libs/payload';

import NavigationService from '../NavigationService';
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

const REVIEW = AppScreens.Modal.ReviewTransaction;
const REQUEST_A = 'c2625db5-cb34-4831-86d4-bf9f2d9285b7';
const REQUEST_B = '0f6d7c1e-52a4-4d3b-9a57-6f0e7c1b2a44';
const REQUEST_C = '7a1f0c3e-9b2d-4f6a-8c5e-1d2b3a4c5e6f';

const push = (messageId: string, payload: string): any => ({ messageId, data: { category: 'SIGNTX', payload } });
const settle = (ms = 120) =>
    new Promise((resolve) => {
        setTimeout(resolve, ms);
    });

describe('a sign request of a notification is asked for only when its review can be shown', () => {
    const service = PushNotificationsService as any;
    const navigation = NavigationService as any;
    let asked: string[];
    let shown: string[];
    let payloadFrom: jest.SpyInstance;
    let alert: jest.SpyInstance;
    // what the backend answers for a request: a payload (default), an error, or "not yet" (a slow answer)
    let backend: Record<string, { error?: string; wait?: Promise<void> }>;

    const startedBy = (answers: any[]) => {
        const left = [...answers];
        (messaging().getInitialNotification as jest.Mock).mockImplementation(() =>
            Promise.resolve(left.length ? left.shift() : null),
        );
    };
    const closeTheReview = () => {
        navigation.modals = [];
    };

    beforeEach(() => {
        asked = [];
        shown = [];
        backend = {};
        payloadFrom = jest.spyOn(Payload, 'from').mockImplementation(async (uuid: any) => {
            asked.push(uuid);
            await backend[uuid]?.wait;
            if (backend[uuid]?.error) throw new Error(backend[uuid].error);
            const payload = new Payload();
            // @ts-ignore (the test reads back which request the review got)
            payload.testUUID = uuid;
            return payload;
        });
        // the navigation library shows the modal: from then on it is the modal on the screen
        (Navigation.showModal as jest.Mock).mockImplementation((layout: any) => {
            shown.push(layout.stack.children[0].component.passProps.payload.testUUID);
            navigation.modals = [REVIEW];
            return Promise.resolve(REVIEW);
        });
        alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
        navigation.modals = [];
        service.lastOpenedMessageId = undefined;
        service.initialNotification = undefined;
        setUserInApp(true);
    });

    afterEach(() => {
        setUserInApp(true);
        startedBy([]);
        navigation.modals = [];
        (Navigation.showModal as jest.Mock).mockReset();
        payloadFrom.mockRestore();
        alert.mockRestore();
    });

    it('two requests tapped before the unlock: one opens; the other is not asked for', async () => {
        // The tap on A started the app (locked). The user left and tapped B: B came as an event and waits.
        setUserInApp(false);
        const a = push('message-a', REQUEST_A);
        const b = push('message-b', REQUEST_B);
        startedBy([b, a]);
        PushNotificationsService.handleNotificationOpen({ ...b });
        await settle();
        expect(asked).toEqual([]);

        // the unlock: B opens; then the start reads what the native side holds (B again, then A)
        setUserInApp(true);
        await settle();
        expect(shown).toEqual([REQUEST_B]);
        PushNotificationsService.checkInitialNotification();
        await settle();

        // A can not be shown (the review of B is on the screen): the backend is not asked for it
        expect(asked).toEqual([REQUEST_B]);
        expect(shown).toEqual([REQUEST_B]);
        expect(alert).not.toHaveBeenCalled();
    });

    it('the same when the backend is slow for the first one (its review is still on its way)', async () => {
        let answer: () => void = () => undefined;
        backend[REQUEST_B] = {
            wait: new Promise<void>((resolve) => {
                answer = resolve;
            }),
        };
        startedBy([push('message-b', REQUEST_B), push('message-a', REQUEST_A)]);
        PushNotificationsService.handleNotificationOpen(push('message-b', REQUEST_B));
        await settle();
        expect(asked).toEqual([REQUEST_B]);
        expect(shown).toEqual([]);

        // the start reads A while B is still on its way
        PushNotificationsService.checkInitialNotification();
        await settle();
        expect(asked).toEqual([REQUEST_B]);

        answer();
        await settle();
        expect(shown).toEqual([REQUEST_B]);
        expect(asked).toEqual([REQUEST_B]);
    });

    it('a review is on the screen: a notification that is tapped then is not asked for', async () => {
        PushNotificationsService.handleNotificationOpen(push('message-a', REQUEST_A));
        await settle();
        expect(shown).toEqual([REQUEST_A]);

        PushNotificationsService.handleNotificationOpen(push('message-b', REQUEST_B));
        await settle();
        expect(asked).toEqual([REQUEST_A]);
        expect(shown).toEqual([REQUEST_A]);
    });

    it('after the review is closed, the next tapped notification is asked for and shown', async () => {
        PushNotificationsService.handleNotificationOpen(push('message-a', REQUEST_A));
        await settle();
        closeTheReview();

        PushNotificationsService.handleNotificationOpen(push('message-c', REQUEST_C));
        await settle();
        expect(asked).toEqual([REQUEST_A, REQUEST_C]);
        expect(shown).toEqual([REQUEST_A, REQUEST_C]);
    });

    it('the first one is resolved already (the backend says no): the second one can open', async () => {
        backend[REQUEST_B] = { error: 'This payload has already been signed or rejected.' };
        setUserInApp(false);
        const a = push('message-a', REQUEST_A);
        const b = push('message-b', REQUEST_B);
        startedBy([b, a]);
        PushNotificationsService.handleNotificationOpen({ ...b });
        await settle();
        setUserInApp(true);
        await settle();
        expect(alert).toHaveBeenCalledTimes(1);
        expect(shown).toEqual([]);

        PushNotificationsService.checkInitialNotification();
        await settle();
        expect(asked).toEqual([REQUEST_B, REQUEST_A]);
        expect(shown).toEqual([REQUEST_A]);
    });

    it('a request whose review could not be asked for on the screen does not keep the place', async () => {
        // the route of A gives up (the navigation library throws): the place is free for the next one
        (Navigation.showModal as jest.Mock).mockImplementationOnce(() => {
            throw new Error('no window');
        });
        PushNotificationsService.handleNotificationOpen(push('message-a', REQUEST_A));
        await settle();
        expect(shown).toEqual([]);
        expect(service.signRequestsOnTheirWay).toBe(0);

        PushNotificationsService.handleNotificationOpen(push('message-c', REQUEST_C));
        await settle();
        expect(asked).toEqual([REQUEST_A, REQUEST_C]);
        expect(shown).toEqual([REQUEST_C]);
    });
});
