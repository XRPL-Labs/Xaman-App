import AppService, { AppStateStatus } from '../AppService';
import BackendService from '../BackendService';
import LinkingService from '../LinkingService';
import NavigationService, { RootType } from '../NavigationService';
import PushNotificationsService from '../PushNotificationsService';
import AuthenticationService, { LockStatus } from '../AuthenticationService';
import { NativeModules } from 'react-native';

import { Navigator } from '@common/helpers/navigator';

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

    // The leaves and the returns come from React Native's raw app state (AppService does not pass
    // every one of them on); authenticationAutoLock.test.ts has the outcomes.
    describe('which events run the lock check', () => {
        let check: jest.SpyInstance;
        const emit = (state: AppStateStatus, previous: AppStateStatus) => {
            appService.prevAppState = previous;
            appService.currentAppState = state;
            appService.emit('appStateChange', state, previous);
        };
        beforeEach(() => {
            NavigationService.emit('setRoot', RootType.DefaultRoot);
            check = jest.spyOn(authenticationService, 'checkLockScreen').mockImplementation(jest.fn(async () => {}));
        });
        afterEach(() => {
            check.mockRestore();
            authenticationService.reinstate();
            NavigationService.emit('setRoot', RootType.DefaultRoot);
            appService.prevAppState = undefined;
            appService.currentAppState = AppStateStatus.Active;
        });

        it('a leave and a return of React Native: one check each', () => {
            authenticationService.onRawAppStateChange('background');
            expect(check).toHaveBeenCalledTimes(1);
            authenticationService.onRawAppStateChange('active');
            expect(check).toHaveBeenCalledTimes(2);
        });

        it('"inactive" of React Native (iOS) runs no check', () => {
            authenticationService.onRawAppStateChange('inactive');
            expect(check).not.toHaveBeenCalled();
        });

        it('the inactive state of AppService (15 s away) runs a check', () => {
            emit(AppStateStatus.Inactive, AppStateStatus.Background);
            expect(check).toHaveBeenCalledTimes(1);
        });

        it('the other states of AppService run no second check', () => {
            emit(AppStateStatus.Background, AppStateStatus.Active);
            emit(AppStateStatus.Active, AppStateStatus.Background);
            emit(AppStateStatus.Active, AppStateStatus.Inactive);
            expect(check).not.toHaveBeenCalled();
        });

        it('no check while the set-up screens are the root', () => {
            NavigationService.emit('setRoot', RootType.OnboardingRoot);
            authenticationService.onRawAppStateChange('background');
            authenticationService.onRawAppStateChange('active');
            emit(AppStateStatus.Inactive, AppStateStatus.Background);
            expect(check).not.toHaveBeenCalled();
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
        // dialogs of the system that are open go when the lock comes
        const { AppUtilsModule } = NativeModules;
        const closeDialogsBefore = AppUtilsModule.closeOpenDialogs;
        AppUtilsModule.closeOpenDialogs = jest.fn(async () => {
            order.push('close dialogs');
            return 1;
        });

        try {
            // The lock check of a test before this one can have locked the service (the check runs when
            // the listening starts): let it end, then start unlocked and with no lock screen on its way.
            await new Promise((resolve) => {
                setImmediate(resolve);
            });
            await new Promise((resolve) => {
                setImmediate(resolve);
            });
            // @ts-ignore
            authenticationService.lockScreenTask = undefined;
            // @ts-ignore
            authenticationService.lockStatus = LockStatus.UNLOCKED;
            order.length = 0;

            // @ts-ignore
            await authenticationService.showLockScreen();
            expect(order).toEqual(['locked true', 'close dialogs', 'lock overlay']);
            expect(authenticationService.isLocked).toBe(true);
            // the lock screen is the only content for assistive technology
            expect(overlay).toHaveBeenCalledTimes(1);
            expect(overlay.mock.calls[0][0]).toBe('overlay.lock');
            // (iOS in this test: the backdrop is the blur)
            expect(overlay.mock.calls[0][1]).toEqual({ plainBackdrop: false });
            expect((overlay.mock.calls[0][2] as any).overlay).toEqual({
                handleKeyboardEvents: false,
                accessibilityModal: true,
            });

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
            AppUtilsModule.closeOpenDialogs = closeDialogsBefore;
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
