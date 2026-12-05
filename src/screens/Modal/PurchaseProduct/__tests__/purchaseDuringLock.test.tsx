/**
 * Issue 660: the lock check measures every leave, also the one that the purchase sheet of the store
 * makes (Android: the sheet pauses the app). The app can lock while the sheet is open. The purchase
 * must still end as before: verified, finalized, acknowledged, and shown as done after the unlock.
 */
import { Alert, NativeModules } from 'react-native';

import { AppScreens } from '@common/constants';
import { Navigator } from '@common/helpers/navigator';
import * as DeviceHelpers from '@common/helpers/device';
import Preferences from '@common/libs/preferences';
import { InAppPurchase } from '@common/libs/iap';
import CoreRepository from '@store/repositories/core';
import { ProfileRepository } from '@store/repositories';

import AppService, { AppStateStatus } from '@services/AppService';
import AuthenticationService, { LockStatus } from '@services/AuthenticationService';
import BackendService from '@services/BackendService';
import NavigationService, { RootType } from '@services/NavigationService';

import PurchaseProductModal from '../PurchaseProductModal';

const service = AuthenticationService as any;
const status = () => service.lockStatus as LockStatus;
const RECEIPT = { purchaseToken: 'token-1', productId: 'product-1' } as any;

let settings: any;
let clock: number;
let purchased!: (receipts: any) => void;

const settle = async () => {
    for (let i = 0; i < 6; i++) {
        // eslint-disable-next-line no-await-in-loop
        await new Promise<void>((resolve) => {
            setImmediate(resolve);
        });
    }
};
const away = (seconds: number) => {
    clock += seconds;
    jest.setSystemTime(Date.now() + seconds * 1000);
};
const os = async (state: 'active' | 'background') => {
    await settle();
    AppService.handleAppStateChange(state);
    service.onRawAppStateChange(state);
    await settle();
};

const modal = () => {
    const props = { productId: 'product-1', productDescription: '', onClose: jest.fn() };
    const screen = new PurchaseProductModal(props as any);
    screen.setState = jest.fn((patch: any) => {
        (screen as any).state = { ...screen.state, ...patch };
    }) as any;
    return screen;
};

beforeAll(async () => {
    await AuthenticationService.initialize();
});

beforeEach(async () => {
    jest.useFakeTimers({
        doNotFake: ['setImmediate', 'clearImmediate', 'nextTick', 'queueMicrotask'],
        now: 1700000000000,
    });
    clock = 1000;
    settings = { passcode: 'hash', passcodeFailedAttempts: 0, lastUnlockedTimestamp: 1000, minutesAutoLock: 1 };

    jest.spyOn(CoreRepository, 'getSettings').mockImplementation(() => settings);
    jest.spyOn(CoreRepository, 'saveAuthenticationSettings').mockImplementation((changes) => {
        Object.assign(settings, changes);
    });
    jest.spyOn(CoreRepository, 'hashPasscode').mockResolvedValue('hash');
    jest.spyOn(NativeModules.DeviceUtilsModule, 'getElapsedRealtime').mockImplementation(async () => `${clock}`);
    jest.spyOn(NativeModules.AppUtilsModule, 'timeoutEvent').mockImplementation(() => {});
    jest.spyOn(DeviceHelpers, 'GetBootId').mockResolvedValue('run-1');
    jest.spyOn(Preferences, 'set').mockResolvedValue(true);
    jest.spyOn(Preferences, 'get').mockImplementation(async () =>
        JSON.stringify({ at: settings.lastUnlockedTimestamp, boot: 'run-1', wall: Date.now() }),
    );
    jest.spyOn(Navigator, 'showOverlay').mockResolvedValue(AppScreens.Overlay.Lock);
    jest.spyOn(Navigator, 'dismissModal').mockResolvedValue(true as any);
    jest.spyOn(AuthenticationService, 'runAfterSuccessAuth').mockImplementation(() => {});
    jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    jest.spyOn(ProfileRepository, 'saveProfile').mockImplementation(() => {});

    // the store: a purchase that is open until the test ends it; AppService drops the app state
    // changes while it is open (as in the app)
    let open = false;
    jest.spyOn(InAppPurchase, 'isUserPurchasing').mockImplementation(() => open);
    jest.spyOn(InAppPurchase, 'purchase').mockImplementation(
        () =>
            new Promise((resolve) => {
                open = true;
                purchased = (receipts) => {
                    open = false;
                    resolve(receipts);
                };
            }),
    );
    jest.spyOn(InAppPurchase, 'finalizePurchase').mockResolvedValue(undefined as any);
    jest.spyOn(BackendService, 'verifyPurchase').mockResolvedValue({ verified: true, consumable: true } as any);
    jest.spyOn(BackendService, 'acknowledgePurchase').mockResolvedValue({ applied: true } as any);

    // a process in front, unlocked, on its main screens
    AuthenticationService.reinstate();
    service.rawActive = true;
    AppService.prevAppState = undefined;
    AppService.currentAppState = AppStateStatus.Active;
    await AuthenticationService.checkLockScreen();
    NavigationService.emit('setRoot', RootType.DefaultRoot);
    await settle();
    expect(status()).toBe(LockStatus.UNLOCKED);
});

afterEach(() => {
    NavigationService.emit('setRoot', RootType.OnboardingRoot);
    AuthenticationService.reinstate();
    service.stopHeartbeat();
    jest.restoreAllMocks();
    jest.useRealTimers();
});

const expectPurchaseDone = (screen: PurchaseProductModal) => {
    expect(BackendService.verifyPurchase).toHaveBeenCalledWith(RECEIPT);
    expect(InAppPurchase.finalizePurchase).toHaveBeenCalledWith('token-1');
    expect(BackendService.acknowledgePurchase).toHaveBeenCalledWith(RECEIPT);
    expect(ProfileRepository.saveProfile).toHaveBeenCalledTimes(1);
    expect(screen.state.purchaseSuccess).toBe(true);
    expect(screen.state.isPurchasing).toBe(false);
    expect(Alert.alert).not.toHaveBeenCalled();
};

it('a purchase sheet of 20 s (auto lock 1 minute): no lock, the purchase ends as before', async () => {
    const screen = modal();
    const flow = screen.lunchPurchaseFlow();
    await os('background');
    away(20);
    purchased([RECEIPT]);
    await os('active');
    await flow;
    expect(status()).toBe(LockStatus.UNLOCKED);
    expect(Navigator.showOverlay).not.toHaveBeenCalled();
    expectPurchaseDone(screen);
    // AppService passed none of these app state changes on, as before
    expect(AppService.currentAppState).toBe(AppStateStatus.Active);
    expect(AppService.prevAppState).toBeUndefined();
});

it('"0 seconds": the app locks while the sheet is open; the purchase ends and shows after the unlock', async () => {
    settings.minutesAutoLock = 0;
    const screen = modal();
    const flow = screen.lunchPurchaseFlow();
    await os('background');
    away(6);
    // the check while the app is away
    service.onNativeTimer('auto_lock_check');
    await settle();
    expect(status()).toBe(LockStatus.LOCKED);
    // the user pays in the sheet; the app comes back behind its lock screen
    away(10);
    purchased([RECEIPT]);
    await os('active');
    await flow;
    expect(status()).toBe(LockStatus.LOCKED);
    expect(Navigator.showOverlay).toHaveBeenCalledTimes(1);
    expectPurchaseDone(screen);

    // the unlock changes nothing of the purchase; the screen closes with "done"
    await AuthenticationService.authenticatePasscode('1');
    expect(status()).toBe(LockStatus.UNLOCKED);
    expect(screen.state.purchaseSuccess).toBe(true);
    await screen.onClose();
    expect((screen.props as any).onClose).toHaveBeenCalledWith(true);
    expect(Navigator.dismissModal).toHaveBeenCalledTimes(1);
});

it('the phone is left with the sheet open for an hour: lock at the return; a failed purchase says so', async () => {
    const screen = modal();
    const flow = screen.lunchPurchaseFlow();
    await os('background');
    away(3600);
    purchased([{ error: 'The purchase was cancelled' }]);
    await os('active');
    await flow;
    expect(status()).toBe(LockStatus.LOCKED);
    expect(screen.state.purchaseSuccess).toBe(false);
    expect(screen.state.isPurchasing).toBe(false);
    expect(BackendService.verifyPurchase).not.toHaveBeenCalled();
    expect(Alert.alert).toHaveBeenCalledTimes(1);
    expect((Alert.alert as jest.Mock).mock.calls[0][1]).toBe('The purchase was cancelled');
});

it('the unlock by biometrics is possible after a purchase: AppService still says "Active"', async () => {
    settings.minutesAutoLock = 0;
    const screen = modal();
    const flow = screen.lunchPurchaseFlow();
    await os('background');
    away(6);
    service.onNativeTimer('auto_lock_check');
    await settle();
    purchased([RECEIPT]);
    await os('active');
    await flow;
    expect(status()).toBe(LockStatus.LOCKED);
    // authenticateBiometrics refuses when AppService is not "Active"
    expect(AppService.currentAppState).toBe(AppStateStatus.Active);
});
