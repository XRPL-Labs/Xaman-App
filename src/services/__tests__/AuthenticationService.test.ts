import AppService, { AppStateStatus } from '../AppService';
import BackendService from '../BackendService';
import LinkingService from '../LinkingService';
import NavigationService, { RootType } from '../NavigationService';
import PushNotificationsService from '../PushNotificationsService';
import AuthenticationService, { LockStatus } from '../AuthenticationService';
import { Navigator } from '@common/helpers/navigator';
import * as tangemSession from '@common/utils/tangemSession';

describe('AuthenticationService', () => {
    const authenticationService = AuthenticationService;
    const appService = AppService;

    it('should properly initialize', async () => {
        const spy1 = jest.spyOn(AppService, 'addListener');
        const spy2 = jest.spyOn(AppService, 'removeListener');

        // initialize the service
        await authenticationService.initialize();

        // fake the setRoot command
        NavigationService.emit('setRoot', RootType.OnboardingRoot);
        expect(spy2).toBeCalledWith('appStateChange', AuthenticationService.onAppStateChange);

        // fake the setRoot command
        NavigationService.emit('setRoot', RootType.DefaultRoot);
        expect(spy1).toBeCalledWith('appStateChange', AuthenticationService.onAppStateChange);
    });

    it('should check for lock when coming from inactive/background state', async () => {
        const spy = jest.spyOn(authenticationService, 'checkLockScreen').mockImplementation(jest.fn());

        appService.prevAppState = AppStateStatus.Background;
        appService.currentAppState = AppStateStatus.Active;
        appService.emit('appStateChange', appService.currentAppState, appService.prevAppState);
        expect(spy).toBeCalled();

        spy.mockClear();

        appService.prevAppState = AppStateStatus.Inactive;
        appService.currentAppState = AppStateStatus.Active;
        appService.emit('appStateChange', appService.currentAppState, appService.prevAppState);
        expect(spy).toBeCalled();
        spy.mockRestore();
    });

    it('should check for lock when going to inactive/background state', async () => {
        const spy = jest.spyOn(authenticationService, 'checkLockScreen').mockImplementation(jest.fn());

        appService.prevAppState = AppStateStatus.Active;
        appService.currentAppState = AppStateStatus.Background;
        appService.emit('appStateChange', appService.currentAppState, appService.prevAppState);
        expect(spy).toBeCalled();

        spy.mockClear();

        appService.prevAppState = AppStateStatus.Active;
        appService.currentAppState = AppStateStatus.Inactive;
        appService.emit('appStateChange', appService.currentAppState, appService.prevAppState);
        expect(spy).toBeCalled();
        spy.mockRestore();
    });

    describe('a Tangem card prompt pauses the app (the scan, on Android)', () => {
        const emit = (state: AppStateStatus, previous: AppStateStatus) => {
            appService.prevAppState = previous;
            appService.currentAppState = state;
            appService.emit('appStateChange', state, previous);
        };
        let check: jest.SpyInstance;
        let prompt: jest.SpyInstance;
        beforeEach(() => {
            check = jest.spyOn(authenticationService, 'checkLockScreen').mockImplementation(jest.fn());
            prompt = jest.spyOn(tangemSession, 'tangemCardPromptOpen');
        });
        afterEach(() => {
            check.mockRestore();
            prompt.mockRestore();
            appService.prevAppState = undefined;
            appService.currentAppState = AppStateStatus.Active;
        });

        it('with the prompt open, the pause and the resume do not run the lock check', () => {
            prompt.mockReturnValue(true);
            emit(AppStateStatus.Background, AppStateStatus.Active);
            emit(AppStateStatus.Active, AppStateStatus.Background);
            expect(check).not.toHaveBeenCalled();
        });

        it('with the prompt open, an app that stays away until it is inactive is checked as before', () => {
            prompt.mockReturnValue(true);
            emit(AppStateStatus.Background, AppStateStatus.Active);
            emit(AppStateStatus.Inactive, AppStateStatus.Background);
            expect(check).toHaveBeenCalledTimes(1);
            emit(AppStateStatus.Active, AppStateStatus.Inactive);
            expect(check).toHaveBeenCalledTimes(2);
        });

        it('without a prompt nothing changes: the pause and the resume are checked', () => {
            prompt.mockReturnValue(false);
            emit(AppStateStatus.Background, AppStateStatus.Active);
            emit(AppStateStatus.Active, AppStateStatus.Background);
            expect(check).toHaveBeenCalledTimes(2);
        });
    });

    it('tells the navigation that the app is locked before the lock overlay is sent, and when unlocked', async () => {
        const order: string[] = [];
        const locked = jest.spyOn(NavigationService, 'setAppLocked').mockImplementation((value: boolean) => {
            order.push(`locked ${value}`);
        });
        const overlay = jest.spyOn(Navigator, 'showOverlay').mockImplementation((async () => {
            order.push('lock overlay');
        }) as any);

        try {
            // @ts-ignore
            await authenticationService.showLockScreen();
            expect(order).toEqual(['locked true', 'lock overlay']);
            expect(authenticationService.isLocked).toBe(true);

            // @ts-ignore
            authenticationService.setLockStatus(LockStatus.UNLOCKED);
            expect(locked).toHaveBeenLastCalledWith(false);
        } finally {
            // @ts-ignore
            authenticationService.lockScreenTask = undefined;
            // @ts-ignore
            authenticationService.lockStatus = LockStatus.UNLOCKED;
            locked.mockRestore();
            overlay.mockRestore();
        }
    });

    it('should run the required functions after success auth', async () => {
        jest.useFakeTimers();

        const promiseFn = () => Promise.resolve();
        const spyList = [
            jest.spyOn(AppService, 'checkVersionChange').mockImplementationOnce(promiseFn),
            jest.spyOn(AppService, 'checkAppUpdate').mockImplementationOnce(promiseFn),
            jest.spyOn(BackendService, 'ping').mockImplementationOnce(promiseFn),
            jest.spyOn(LinkingService, 'checkInitialDeepLink').mockImplementationOnce(promiseFn),
            jest.spyOn(PushNotificationsService, 'checkInitialNotification').mockImplementationOnce(promiseFn),
        ];

        // call the method
        AuthenticationService.runAfterSuccessAuth();

        setTimeout(() => {
            for (let i = 0; i < spyList.length; i++) {
                expect(spyList[i]).toBeCalledTimes(1);
            }

            // should clear post success array so won't be run in next success auth
            // @ts-ignore
            expect(authenticationService.postSuccess).toBe([]);
        }, 1000);
    });
});
