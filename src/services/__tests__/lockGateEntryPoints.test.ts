/**
 * A deep link and an opened notification do nothing while the app is locked or away (the gate of
 * `@common/helpers/lockGate` is closed): they wait, and each one is handled one time, in the order
 * it came, when the user is in the unlocked app again. Nothing is lost.
 */
import { setUserInApp } from '@common/helpers/lockGate';

import LinkingService from '../LinkingService';
import PushNotificationsService from '../PushNotificationsService';

const flush = async () => {
    for (let i = 0; i < 8; i++) await Promise.resolve();
};

const push = (id: string, payload: string): any => ({
    messageId: id,
    data: { category: 'SIGNTX', payload },
});

describe('lock gate at the entry points', () => {
    let handle: jest.SpyInstance;
    let signRequest: jest.SpyInstance;

    beforeEach(() => {
        handle = jest.spyOn(LinkingService as any, 'handle').mockImplementation(async () => {});
        signRequest = jest.spyOn(PushNotificationsService as any, 'handleSingRequest').mockImplementation(() => {});
        // @ts-ignore
        PushNotificationsService.lastOpenedMessageId = undefined;
    });
    afterEach(() => {
        setUserInApp(true);
        handle.mockRestore();
        signRequest.mockRestore();
    });

    it('a deep link with the user in the app is handled in the same turn', () => {
        LinkingService.handleDeepLink({ url: 'xumm://one' });
        expect(handle).toHaveBeenCalledTimes(1);
        expect(handle.mock.calls[0][0]).toBe('xumm://one');
    });

    it('a deep link while the app is locked or away does nothing, and runs one time after the unlock', async () => {
        setUserInApp(false);
        LinkingService.handleDeepLink({ url: 'xumm://one' });
        await flush();
        expect(handle).not.toHaveBeenCalled();
        setUserInApp(true);
        await flush();
        expect(handle).toHaveBeenCalledTimes(1);
        expect(handle.mock.calls[0][0]).toBe('xumm://one');
        // not a second time at the next opening of the gate
        setUserInApp(false);
        setUserInApp(true);
        await flush();
        expect(handle).toHaveBeenCalledTimes(1);
    });

    it('links that waited are all handled, in the order they came', async () => {
        setUserInApp(false);
        LinkingService.handleDeepLink({ url: 'xumm://one' });
        LinkingService.handleDeepLink({ url: 'xumm://two' });
        await flush();
        expect(handle).not.toHaveBeenCalled();
        setUserInApp(true);
        await flush();
        expect(handle.mock.calls.map((call) => call[0])).toEqual(['xumm://one', 'xumm://two']);
    });

    it('the next link that waited starts when the work of the one before it has ended (also a slow one)', async () => {
        const order: string[] = [];
        let endFirst: () => void = () => undefined;
        handle.mockImplementation((url: string) => {
            order.push(`${url} starts`);
            if (url !== 'xumm://slow') return undefined;
            return new Promise<void>((resolve) => {
                endFirst = () => {
                    order.push(`${url} ends`);
                    resolve();
                };
            });
        });
        setUserInApp(false);
        LinkingService.handleDeepLink({ url: 'xumm://slow' });
        LinkingService.handleDeepLink({ url: 'xumm://fast' });
        setUserInApp(true);
        await flush();
        expect(order).toEqual(['xumm://slow starts']);
        endFirst();
        await flush();
        expect(order).toEqual(['xumm://slow starts', 'xumm://slow ends', 'xumm://fast starts']);
    });

    it('a route that starts after the app locked again (its request took time) closes and shows nothing', async () => {
        // eslint-disable-next-line global-require
        const { Navigator } = require('@common/helpers/navigator');
        // eslint-disable-next-line global-require
        const NavigationService = require('../NavigationService').default;
        const current = jest.spyOn(NavigationService, 'getCurrentOverlay').mockReturnValue('overlay.SwitchAccount');
        const dismiss = jest.spyOn(Navigator, 'dismissOverlay').mockImplementation(async () => true);
        const modal = jest.spyOn(Navigator, 'showModal').mockImplementation(async () => 'modal');
        try {
            for (const service of [LinkingService, PushNotificationsService] as any[]) {
                dismiss.mockClear();
                modal.mockClear();
                setUserInApp(false);
                const route = service.routeUser('modal.ReviewTransaction', {}, {}, 'MODAL', 0);
                // eslint-disable-next-line no-await-in-loop
                await flush();
                expect(dismiss).not.toHaveBeenCalled();
                expect(modal).not.toHaveBeenCalled();
                setUserInApp(true);
                // eslint-disable-next-line no-await-in-loop
                await route;
                expect(dismiss).toHaveBeenCalledWith('overlay.SwitchAccount');
                expect(modal).toHaveBeenCalledTimes(1);
            }
        } finally {
            current.mockRestore();
            dismiss.mockRestore();
            modal.mockRestore();
        }
    });

    it('the account and the network of a notification change only with the user in the unlocked app', async () => {
        // eslint-disable-next-line global-require
        const { CoreRepository } = require('@store/repositories');
        const resolve = jest
            .spyOn(PushNotificationsService as any, 'resolvePushAccountAndNetwork')
            .mockReturnValue({ account: { address: 'rNew' }, network: undefined });
        const current = jest.spyOn(CoreRepository, 'getDefaultAccount').mockReturnValue({ address: 'rOld' });
        const change = jest.spyOn(CoreRepository, 'setDefaultAccount').mockImplementation(() => {});
        try {
            // the app locked after the notification was opened (a request in between took time)
            setUserInApp(false);
            const applied = PushNotificationsService.applyPushAccountAndNetwork({ messageId: 'y' } as any);
            await flush();
            expect(change).not.toHaveBeenCalled();
            setUserInApp(true);
            await applied;
            expect(change).toHaveBeenCalledTimes(1);
        } finally {
            resolve.mockRestore();
            current.mockRestore();
            change.mockRestore();
        }
    });

    it('an xApp notification does not close the xApp of the user while the app is locked', async () => {
        // eslint-disable-next-line global-require
        const { Navigator } = require('@common/helpers/navigator');
        // eslint-disable-next-line global-require
        const NavigationService = require('../NavigationService').default;
        const modal = jest.spyOn(NavigationService, 'getCurrentModal').mockReturnValue('modal.XAppBrowser');
        const dismiss = jest.spyOn(Navigator, 'dismissModal').mockImplementation(async () => true);
        const route = jest.spyOn(PushNotificationsService as any, 'routeUser').mockImplementation(async () => {});
        // the account / network step ends with the app locked (a lock came during it)
        const apply = jest.spyOn(PushNotificationsService as any, 'applyPushAccountAndNetwork').mockImplementation(
            async () => {
                setUserInApp(false);
                return {};
            },
        );
        try {
            const handled = PushNotificationsService.handleOpenXApp({
                messageId: 'z',
                data: { category: 'OPENXAPP', xappIdentifier: 'some.app', xappTitle: 'App' },
            } as any);
            await flush();
            expect(dismiss).not.toHaveBeenCalled();
            setUserInApp(true);
            await handled;
            expect(dismiss).toHaveBeenCalledTimes(1);
        } finally {
            modal.mockRestore();
            dismiss.mockRestore();
            route.mockRestore();
            apply.mockRestore();
        }
    });

    it('an opened notification with the user in the app is handled in the same turn', () => {
        PushNotificationsService.handleNotificationOpen(push('a', 'payload-a'));
        expect(signRequest).toHaveBeenCalledTimes(1);
    });

    it('an opened notification while the app is locked or away does nothing, and runs after the unlock', async () => {
        setUserInApp(false);
        PushNotificationsService.handleNotificationOpen(push('a', 'payload-a'));
        // the same notification a second time (the app does this today: one message is handled once)
        PushNotificationsService.handleNotificationOpen(push('a', 'payload-a'));
        PushNotificationsService.handleNotificationOpen(push('b', 'payload-b'));
        await flush();
        expect(signRequest).not.toHaveBeenCalled();
        setUserInApp(true);
        await flush();
        expect(signRequest.mock.calls.map((call) => call[0].messageId)).toEqual(['a', 'b']);
    });

    it('an opened notification changes no account and no network before the gate opens', async () => {
        const apply = jest
            .spyOn(PushNotificationsService as any, 'applyPushAccountAndNetwork')
            .mockImplementation(async () => true);
        const route = jest.spyOn(PushNotificationsService as any, 'routeUser').mockImplementation(async () => {});
        try {
            setUserInApp(false);
            PushNotificationsService.handleNotificationOpen({
                messageId: 'x',
                data: { category: 'OPENXAPP', xappIdentifier: 'some.app', xappTitle: 'App' },
            } as any);
            await flush();
            expect(apply).not.toHaveBeenCalled();
            expect(route).not.toHaveBeenCalled();
            setUserInApp(true);
            await flush();
            expect(apply).toHaveBeenCalledTimes(1);
        } finally {
            apply.mockRestore();
            route.mockRestore();
        }
    });
});

// The network is lost while the app is locked: nothing comes over the lock screen (its keypad stays in
// use); the "offline" overlay comes when the user is in the unlocked app again, and only if there is
// still no connection.
describe('lock gate and the connection problem overlay', () => {
    // eslint-disable-next-line global-require
    const NetworkService = require('../NetworkService').default;
    // eslint-disable-next-line global-require
    const { Navigator } = require('@common/helpers/navigator');
    let overlay: jest.SpyInstance;
    let connected: jest.SpyInstance;

    beforeEach(() => {
        overlay = jest.spyOn(Navigator, 'showOverlay').mockImplementation(async () => 'overlay.ConnectionIssue');
        connected = jest.spyOn(NetworkService, 'isConnected').mockReturnValue(false);
    });
    afterEach(() => {
        setUserInApp(true);
        overlay.mockRestore();
        connected.mockRestore();
    });

    it('with the user in the app the overlay shows at once', () => {
        NetworkService.showConnectionProblem();
        expect(overlay).toHaveBeenCalledTimes(1);
        expect(overlay.mock.calls[0][0]).toBe('overlay.ConnectionIssue');
    });

    it('locked: nothing shows; after the unlock the overlay shows if there is still no connection', async () => {
        setUserInApp(false);
        NetworkService.showConnectionProblem();
        await flush();
        expect(overlay).not.toHaveBeenCalled();
        setUserInApp(true);
        await flush();
        expect(overlay).toHaveBeenCalledTimes(1);
    });

    it('locked, the problem is told three times: one overlay after the unlock', async () => {
        setUserInApp(false);
        NetworkService.showConnectionProblem();
        NetworkService.showConnectionProblem();
        NetworkService.showConnectionProblem();
        setUserInApp(true);
        await flush();
        expect(overlay).toHaveBeenCalledTimes(1);
    });

    it('locked: nothing shows; after the unlock nothing shows when the connection is back', async () => {
        setUserInApp(false);
        NetworkService.showConnectionProblem();
        await flush();
        connected.mockReturnValue(true);
        setUserInApp(true);
        await flush();
        expect(overlay).not.toHaveBeenCalled();
    });
});
