/**
 * Issue 660: the app locks by the time it was away, not by the time since the last unlock.
 *
 * The events come in the order that each platform sends them, to AppService and to the lock
 * service, as React Native's AppState gives them to both:
 * - Android: a pause is "background", a resume is "active" (a system permission question, the
 *   share sheet and the pause after a card session are a pause + a resume).
 * - iOS: "inactive" (control centre, a system alert, the Face ID sheet) is no leave; home is
 *   "inactive" + "background", the return is "active".
 * - Both: 15 s after "background" AppService goes to its own Inactive state (a native timer).
 *
 * Time: `clock` is the elapsed real time of the device (seconds); the wall clock and the timers
 * are jest's fake timers, so the heartbeat of the service runs as in the app.
 */
import { NativeModules } from 'react-native';
import RNTangemSdk from 'tangem-sdk-react-native';

import { AppScreens } from '@common/constants';
import { Navigator } from '@common/helpers/navigator';
import * as DeviceHelpers from '@common/helpers/device';
import { Biometric } from '@common/libs/biometric';
import { InAppPurchase } from '@common/libs/iap';
import Preferences from '@common/libs/preferences';
import { TangemCard } from '@common/utils/tangemSession';
import CoreRepository from '@store/repositories/core';

import AppService, { AppStateStatus } from '../AppService';
import NavigationService, { RootType } from '../NavigationService';
import AuthenticationService, { LockStatus } from '../AuthenticationService';

jest.mock('tangem-sdk-react-native', () => ({
    __esModule: true,
    default: { startSession: jest.fn(), stopSession: jest.fn(), scanCard: jest.fn() },
    EllipticCurve: { Secp256k1: 'secp256k1', Secp256r1: 'secp256r1', Ed25519: 'ed25519' },
}));

// every value that Settings > Security > Auto lock offers, minutes ("0 seconds" has its own tests)
const SETTINGS_VALUES = [1, 5, 10, 15, 30, 60, 240, 480, 1440, 10080];
const WALL_START = 1700000000000;
// the id of the lock service on the native timer event, and the one of AppService
const LOCK_TIMER = 'auto_lock_check';
const APP_SERVICE_TIMER = 'timeout_event';

let settings: any;
// the elapsed real time of the device, seconds
let clock: number;
let clockRead: jest.Mock;
let nativeTimer: jest.Mock;
// the identity of this run of the device (the native call), and what is stored with the last unlock:
// 'of-this-run' = a witness that fits the stored unlock time (same run, wall clock in step)
// (undefined = this native build has no such call)
let bootNow: string | null | undefined;
// The native record of the leaves of the front (GetFrontRecord). false = native code with no record.
let hasFrontRecord: boolean;
let nativeLeaves: number;
let nativeLastLeaveAt: number;
// the time the device was asleep so far (ms), now and at the last leave; undefined = native code that does not say
let nativeAsleep: number | undefined;
let nativeLastLeaveAsleep: number | undefined;
let nativeLeaveNoted: boolean;
let witness: string | null | 'of-this-run';

const service = AuthenticationService as any;
const status = () => service.lockStatus as LockStatus;
const leaveOnRecord = () => service.leave !== undefined;
const inFrontSinceCheck = () => service.present === true;

const settle = async () => {
    for (let i = 0; i < 6; i++) {
        // eslint-disable-next-line no-await-in-loop
        await new Promise<void>((resolve) => {
            setImmediate(resolve);
        });
    }
};

// Time goes on, on both clocks. Up to 30 s every timer runs, second by second (the heartbeat
// every 2 s while the app is in front). A longer time is one jump; in front the heartbeat ran all
// that time.
const pass = (seconds: number) => {
    // JavaScript runs: an event of a leave that the native side saw before has come by now, or never will
    nativeLeaveNoted = false;
    if (seconds <= 30) {
        for (let left = seconds; left > 0; left -= 1) {
            clock += Math.min(1, left);
            jest.advanceTimersByTime(Math.min(1, left) * 1000);
        }
        return;
    }
    clock += seconds;
    jest.setSystemTime(Date.now() + seconds * 1000);
    if (service.rawActive) {
        service.lastSeenInFront = Date.now();
        if ('lastSeenInFrontAt' in service) service.lastSeenInFrontAt = clock;
    }
};
// only the wall clock moves (parts of a second, or a clock that the user sets)
const wallOnly = (ms: number) => jest.setSystemTime(Date.now() + ms);
// The native side sees the app leave the front, at this moment. JavaScript gets the event of it
// with os('background'): at once, later (JavaScript was busy or the process was suspended), or never.
const leftNatively = () => {
    nativeLeaves += 1;
    nativeLastLeaveAt = clock;
    nativeLastLeaveAsleep = nativeAsleep;
    nativeLeaveNoted = true;
};
// The device sleeps: time goes on, nothing of the app runs (also not its native side), and the time
// asleep of the device goes up.
const deviceAsleep = (seconds: number) => {
    clock += seconds;
    jest.setSystemTime(Date.now() + seconds * 1000);
    if (nativeAsleep !== undefined) nativeAsleep += seconds * 1000;
};

// time goes on and JavaScript does not run, and the app stays in front: the JavaScript thread is busy
const busy = (seconds: number) => {
    clock += seconds;
    jest.setSystemTime(Date.now() + seconds * 1000);
};
// Time goes on and JavaScript does not run: the process is suspended. That is only so while the
// app is not in front: when it was in front, the native side saw it leave first.
const suspended = (seconds: number) => {
    if (service.rawActive) leftNatively();
    busy(seconds);
};

// what the operating system sends: AppService and the lock service both listen to AppState
const os = async (state: 'active' | 'background' | 'inactive') => {
    // (the clock answers of the heartbeats so far have arrived)
    await settle();
    if (state === 'background') {
        // the native side saw this leave before JavaScript gets the event (leftNatively), or now
        if (!nativeLeaveNoted) leftNatively();
        nativeLeaveNoted = false;
    }
    AppService.handleAppStateChange(state);
    // (the code from before the audit of this change has no such listener)
    service.onRawAppStateChange?.(state);
    await settle();
};
// the native timer of AppService, 15 s after "background"
const inactivityTimer = async () => {
    AppService.onInactivityTimeout(APP_SERVICE_TIMER);
    service.onNativeTimer?.(APP_SERVICE_TIMER);
    await settle();
};
// the native timer of the lock service ("0 seconds")
const lockTimer = async () => {
    service.onNativeTimer?.(LOCK_TIMER);
    await settle();
};

// Android: a pause and a resume. iOS: home and back.
const leaveAndReturn = async (seconds: number, platform: 'android' | 'ios' = 'android') => {
    if (platform === 'ios') await os('inactive');
    await os('background');
    if (seconds >= 15) {
        pass(15);
        await inactivityTimer();
        pass(seconds - 15);
    } else {
        pass(seconds);
    }
    await os('active');
};

const unlock = async () => {
    await AuthenticationService.authenticatePasscode('correct');
    await settle();
};

// a new process: nothing in memory, the app in front (or started in the background)
const newProcess = (inFront = true) => {
    AuthenticationService.reinstate();
    service.stopHeartbeat?.();
    service.rawActive = inFront;
    service.lastSeenInFront = 0;
    if (inFront) service.startHeartbeat?.();
    AppService.stopInactivityListener();
    AppService.prevAppState = undefined;
    AppService.currentAppState = AppStateStatus.Active;
};
// app.tsx: the lock check at the start, then the main screens
const startOfTheApp = async () => {
    await AuthenticationService.checkLockScreen();
    NavigationService.emit('setRoot', RootType.DefaultRoot);
    await settle();
};

beforeAll(async () => {
    await AuthenticationService.initialize();
});

beforeEach(async () => {
    jest.useFakeTimers({
        doNotFake: ['setImmediate', 'clearImmediate', 'nextTick', 'queueMicrotask'],
        now: WALL_START,
    });

    clock = 1000;
    settings = {
        passcode: 'hash',
        passcodeFailedAttempts: 0,
        lastPasscodeFailedTimestamp: 0,
        // the app was unlocked at 1000
        lastUnlockedTimestamp: 1000,
        minutesAutoLock: 1,
        purgeOnBruteForce: false,
    };

    jest.spyOn(CoreRepository, 'getSettings').mockImplementation(() => settings);
    jest.spyOn(CoreRepository, 'saveAuthenticationSettings').mockImplementation((changes) => {
        Object.assign(settings, changes);
    });
    jest.spyOn(CoreRepository, 'hashPasscode').mockImplementation(async (passcode) =>
        passcode === 'correct' ? 'hash' : 'wrong-hash',
    );
    clockRead = jest
        .spyOn(NativeModules.DeviceUtilsModule, 'getElapsedRealtime')
        .mockImplementation(async () => `${clock}`) as unknown as jest.Mock;
    nativeTimer = jest
        .spyOn(NativeModules.AppUtilsModule, 'timeoutEvent')
        .mockImplementation(() => {}) as unknown as jest.Mock;
    jest.spyOn(InAppPurchase, 'isUserPurchasing').mockReturnValue(false);
    jest.spyOn(Navigator, 'showOverlay').mockResolvedValue(AppScreens.Overlay.Lock);
    jest.spyOn(AuthenticationService, 'runAfterSuccessAuth').mockImplementation(() => {});
    bootNow = 'run-1';
    witness = 'of-this-run';
    jest.spyOn(DeviceHelpers, 'GetBootId').mockImplementation(async () => bootNow);
    hasFrontRecord = true;
    nativeLeaves = 3;
    nativeLastLeaveAt = 900;
    nativeAsleep = 7200000;
    nativeLastLeaveAsleep = 7200000;
    nativeLeaveNoted = false;
    jest.spyOn(DeviceHelpers, 'HasFrontRecord').mockImplementation(() => hasFrontRecord);
    jest.spyOn(DeviceHelpers, 'GetFrontRecord').mockImplementation(async () =>
        hasFrontRecord
            ? {
                  leaves: nativeLeaves,
                  lastLeaveAt: nativeLastLeaveAt,
                  now: clock,
                  asleep: nativeAsleep,
                  lastLeaveAsleep: nativeLastLeaveAsleep,
              }
            : undefined,
    );
    jest.spyOn(Preferences, 'get').mockImplementation(async (key) => {
        if (key !== Preferences.keys.LAST_UNLOCK_WITNESS) return null;
        if (witness !== 'of-this-run') return witness;
        const at = settings.lastUnlockedTimestamp;
        return JSON.stringify({ at, boot: bootNow ?? null, wall: Date.now() - (clock - at) * 1000 });
    });
    jest.spyOn(Preferences, 'set').mockImplementation(async (key, value) => {
        if (key === Preferences.keys.LAST_UNLOCK_WITNESS) witness = value;
        return true;
    });

    // The usual start of a test: a process that started a moment after the unlock at 1000. Its
    // lock check at the start passed, and it shows the main screens.
    newProcess();
    await startOfTheApp();
    expect(status()).toBe(LockStatus.UNLOCKED);
    (AuthenticationService.runAfterSuccessAuth as jest.Mock).mockClear();
    clockRead.mockClear();
    nativeTimer.mockClear();
});

afterEach(() => {
    NavigationService.emit('setRoot', RootType.OnboardingRoot);
    AuthenticationService.reinstate();
    service.stopHeartbeat?.();
    AppService.stopInactivityListener();
    jest.restoreAllMocks();
    jest.useRealTimers();
});

describe('a short pause does not lock, however long ago the last unlock was', () => {
    it.each(['android', 'ios'] as const)(
        '%s: unlocked 20 minutes ago (auto lock 1 minute), away for 1 s',
        async (platform) => {
            pass(1200);
            await leaveAndReturn(1, platform);
            expect(status()).toBe(LockStatus.UNLOCKED);
            expect(Navigator.showOverlay).not.toHaveBeenCalled();
            expect(leaveOnRecord()).toBe(false);
        },
    );

    it('Android: the pause of 0.15 s after a card session, three times in one import', async () => {
        pass(90);
        for (let i = 0; i < 3; i++) {
            // eslint-disable-next-line no-await-in-loop
            await os('background');
            wallOnly(150);
            // eslint-disable-next-line no-await-in-loop
            await os('active');
            pass(40);
        }
        expect(status()).toBe(LockStatus.UNLOCKED);
        expect(Navigator.showOverlay).not.toHaveBeenCalled();
    });

    it('Android: a system permission question that stays in front for 12 s (the finding of the issue)', async () => {
        pass(300);
        await leaveAndReturn(12);
        expect(status()).toBe(LockStatus.UNLOCKED);
        expect(Navigator.showOverlay).not.toHaveBeenCalled();
    });

    it('a pause of 20 s: the inactive state after 15 s does not lock, the return does not lock', async () => {
        pass(300);
        await os('background');
        pass(15);
        await inactivityTimer();
        expect(AppService.currentAppState).toBe(AppStateStatus.Inactive);
        expect(status()).toBe(LockStatus.UNLOCKED);
        pass(5);
        await os('active');
        expect(status()).toBe(LockStatus.UNLOCKED);
    });

    it('iOS: "inactive" alone (control centre, a system alert, the Face ID sheet) is no leave', async () => {
        pass(1200);
        await os('inactive');
        pass(600);
        await os('active');
        expect(status()).toBe(LockStatus.UNLOCKED);
        expect(leaveOnRecord()).toBe(false);
        expect(Navigator.showOverlay).not.toHaveBeenCalled();
    });

    it.each(SETTINGS_VALUES)('auto lock %s min: 1 s away after a use of ten times that time', async (minutes) => {
        settings.minutesAutoLock = minutes;
        pass(minutes * 600);
        await leaveAndReturn(1);
        expect(status()).toBe(LockStatus.UNLOCKED);
    });
});

describe('a long time away locks', () => {
    it.each(['android', 'ios'] as const)('%s: away for 61 s with auto lock 1 minute', async (platform) => {
        await leaveAndReturn(61, platform);
        expect(status()).toBe(LockStatus.LOCKED);
        expect(Navigator.showOverlay).toHaveBeenCalledTimes(1);
    });

    it.each(SETTINGS_VALUES)('auto lock %s min: away for that time does not lock, 1 s more locks', async (minutes) => {
        settings.minutesAutoLock = minutes;
        await leaveAndReturn(minutes * 60);
        expect(status()).toBe(LockStatus.UNLOCKED);
        await leaveAndReturn(minutes * 60 + 1);
        expect(status()).toBe(LockStatus.LOCKED);
    });

    it('the lock comes at the return, not when the app leaves', async () => {
        pass(1200);
        await os('background');
        expect(status()).toBe(LockStatus.UNLOCKED);
        pass(15);
        await inactivityTimer();
        expect(status()).toBe(LockStatus.UNLOCKED);
        pass(120);
        await os('active');
        expect(status()).toBe(LockStatus.LOCKED);
    });

    it('the time counts from the first event of a leave: background, then inactive, is one leave', async () => {
        await os('background');
        pass(15);
        await inactivityTimer();
        pass(50);
        // 65 s since "background", 50 s since the inactive state
        await os('active');
        expect(status()).toBe(LockStatus.LOCKED);
    });

    it('a second "background" after the inactive state does not move the moment of the leave', async () => {
        await os('background');
        pass(15);
        await inactivityTimer();
        pass(20);
        // React Native says "background" again (AppService: Inactive -> Background)
        await os('background');
        pass(30);
        // 65 s since the first "background", 30 s since the second
        await os('active');
        expect(status()).toBe(LockStatus.LOCKED);
    });

    it('the native timer did not run (a frozen process): the return still measures the whole time', async () => {
        await os('background');
        pass(3600);
        await os('active');
        expect(status()).toBe(LockStatus.LOCKED);
    });

    it('each leave has its own time: two short pauses, then a long one', async () => {
        pass(500);
        await leaveAndReturn(2);
        pass(45);
        await leaveAndReturn(2);
        expect(status()).toBe(LockStatus.UNLOCKED);
        pass(45);
        await leaveAndReturn(90);
        expect(status()).toBe(LockStatus.LOCKED);
    });

    it('short pauses do not add up, and do not move the moment of a later leave', async () => {
        for (let i = 0; i < 10; i++) {
            // eslint-disable-next-line no-await-in-loop
            await leaveAndReturn(20);
        }
        // 200 s away in total, each pause under the limit
        expect(status()).toBe(LockStatus.UNLOCKED);
    });
});

describe('strict cases: any doubt locks', () => {
    it('the clock gives no answer when the app leaves: lock', async () => {
        clockRead.mockRejectedValueOnce(new Error('no clock'));
        await os('background');
        pass(1);
        await os('active');
        expect(status()).toBe(LockStatus.LOCKED);
    });

    it.each(['', 'abc', '-5', '0'])('the clock answers %p when the app leaves: lock', async (answer) => {
        pass(10);
        // the leave reads the clock first; the check of the same event reads it again
        clockRead.mockResolvedValueOnce(answer);
        await os('background');
        // the moment of the leave is not valid: the check of the leave itself locks
        expect(status()).toBe(LockStatus.LOCKED);
    });

    it('the clock gives no answer at the return: lock', async () => {
        await os('background');
        pass(1);
        (AuthenticationService.runAfterSuccessAuth as jest.Mock).mockClear();
        clockRead.mockRejectedValue(new Error('no clock'));
        await os('active');
        expect(status()).toBe(LockStatus.LOCKED);
        expect(AuthenticationService.runAfterSuccessAuth).not.toHaveBeenCalled();
    });

    it('the settings can not be read at the return: lock', async () => {
        await os('background');
        pass(1);
        (CoreRepository.getSettings as jest.Mock).mockImplementation(() => {
            throw new Error('settings failed');
        });
        await os('active');
        expect(status()).toBe(LockStatus.LOCKED);
    });

    it.each([undefined, null, NaN, -1, '1'])('an auto lock setting of %p: lock', async (minutes) => {
        await os('background');
        settings.minutesAutoLock = minutes;
        pass(1);
        await os('active');
        expect(status()).toBe(LockStatus.LOCKED);
    });

    // audit L2: with a leave on record the stored unlock time was not looked at
    it.each([0, undefined, null, NaN, -1])(
        'a stored unlock time of %p with a leave on record: lock at the return of a short pause',
        async (stored) => {
            await os('background');
            settings.lastUnlockedTimestamp = stored;
            pass(1);
            await os('active');
            expect(status()).toBe(LockStatus.LOCKED);
        },
    );

    it('a stored unlock time after now (another run of the phone) with a leave on record: lock', async () => {
        await os('background');
        settings.lastUnlockedTimestamp = clock + 5000;
        pass(1);
        await os('active');
        expect(status()).toBe(LockStatus.LOCKED);
    });

    it('the clock went back while the app was away: lock', async () => {
        pass(5000);
        await os('background');
        clock = 30;
        await os('active');
        expect(status()).toBe(LockStatus.LOCKED);
    });

    it('the wall clock shows a long time away and the elapsed real time does not: lock', async () => {
        await os('background');
        wallOnly(61 * 1000);
        await os('active');
        expect(status()).toBe(LockStatus.LOCKED);
    });

    it('a wall clock that was set back does not hide a long time away', async () => {
        await os('background');
        clock += 61;
        wallOnly(-3600 * 1000);
        await os('active');
        expect(status()).toBe(LockStatus.LOCKED);
    });

    it('a wall clock that was set back does not lock a short pause', async () => {
        await os('background');
        clock += 1;
        wallOnly(-3600 * 1000);
        await os('active');
        expect(status()).toBe(LockStatus.UNLOCKED);
    });

    it('the answer for the moment of the leave comes late (after the return): the wall clock decides', async () => {
        let answerLeave!: (value: string) => void;
        clockRead.mockImplementationOnce(
            () =>
                new Promise<string>((resolve) => {
                    answerLeave = resolve;
                }),
        );
        await os('background');
        pass(300);
        // the native side answers only now, with the time of now
        const returned = os('active');
        answerLeave(`${clock}`);
        await returned;
        await settle();
        expect(status()).toBe(LockStatus.LOCKED);
    });

    it('an event with no state runs no check and starts no leave', async () => {
        pass(61);
        await AuthenticationService.onAppStateChange();
        expect(leaveOnRecord()).toBe(false);
        expect(status()).toBe(LockStatus.UNLOCKED);
        expect(clockRead).not.toHaveBeenCalled();
    });
});

// Audit M1: an event that is not the leave itself must never start a leave.
describe('a leave starts only at the moment the app leaves the front (audit M1)', () => {
    it('the app left before its lock check at the start passed: the 15 s timer starts no leave', async () => {
        // a new process; the user leaves at once, before the check at the start is done
        newProcess();
        settings.lastUnlockedTimestamp = 990;
        await os('background');
        // the check at the start passes (10 s since the unlock), with the app not in front
        await startOfTheApp();
        expect(status()).toBe(LockStatus.UNLOCKED);
        expect(leaveOnRecord()).toBe(false);
        expect(inFrontSinceCheck()).toBe(false);
        pass(15);
        await inactivityTimer();
        expect(leaveOnRecord()).toBe(false);
        expect(status()).toBe(LockStatus.UNLOCKED);
        pass(46);
        // 61 s since the leave, 71 s since the unlock, 46 s since the timer
        await os('active');
        expect(status()).toBe(LockStatus.LOCKED);
    });

    it('"active" comes between the check at the start and the main screens: later pauses are measured', async () => {
        // the process starts while React Native still says "background"
        newProcess(false);
        settings.lastUnlockedTimestamp = 990;
        await AuthenticationService.checkLockScreen();
        expect(inFrontSinceCheck()).toBe(false);
        // "active" comes before the main screens are the root: no check can run for it
        await os('active');
        expect(inFrontSinceCheck()).toBe(false);
        NavigationService.emit('setRoot', RootType.DefaultRoot);
        await settle();
        expect(status()).toBe(LockStatus.UNLOCKED);
        expect(inFrontSinceCheck()).toBe(true);
        // a short pause long after the unlock does not lock; a long one does
        pass(600);
        await leaveAndReturn(2);
        expect(status()).toBe(LockStatus.UNLOCKED);
        await leaveAndReturn(61);
        expect(status()).toBe(LockStatus.LOCKED);
    });

    it('the same, with a last unlock that is too long ago: lock when the main screens start', async () => {
        newProcess(false);
        settings.lastUnlockedTimestamp = 990;
        await AuthenticationService.checkLockScreen();
        await os('active');
        pass(61);
        NavigationService.emit('setRoot', RootType.DefaultRoot);
        await settle();
        expect(status()).toBe(LockStatus.LOCKED);
    });

    it('a return with no leave on record: the time since the last unlock decides', async () => {
        newProcess();
        await os('background');
        await startOfTheApp();
        pass(30);
        await os('active');
        // 30 s since the unlock at 1000
        expect(status()).toBe(LockStatus.UNLOCKED);

        newProcess();
        await os('background');
        await startOfTheApp();
        pass(61);
        await os('active');
        expect(status()).toBe(LockStatus.LOCKED);
    });

    it('an authentication that ends a moment after the leave: the time away counts from it', async () => {
        pass(600);
        // the passcode is checked while the app leaves
        let hashed!: (value: string) => void;
        (CoreRepository.hashPasscode as jest.Mock).mockImplementationOnce(
            () =>
                new Promise<string>((resolve) => {
                    hashed = resolve;
                }),
        );
        const authentication = AuthenticationService.authenticatePasscode('correct');
        await settle();
        await os('background');
        hashed('hash');
        await authentication;
        expect(leaveOnRecord()).toBe(true);
        pass(15);
        await inactivityTimer();
        pass(46);
        // 61 s since the leave and since the authentication, 46 s since the timer
        await os('active');
        expect(status()).toBe(LockStatus.LOCKED);
    });

    it('the same, with a return after 59 s: no lock', async () => {
        pass(600);
        await os('background');
        await AuthenticationService.onSuccessAuthentication();
        pass(15);
        await inactivityTimer();
        pass(44);
        await os('active');
        expect(status()).toBe(LockStatus.UNLOCKED);
    });
});

// Audit M2: a return that AppService does not report must not be lost.
describe('returns that AppService does not report (audit M2)', () => {
    it('an in-app purchase sheet of 20 s: no lock, and the purchase is not disturbed', async () => {
        (InAppPurchase.isUserPurchasing as jest.Mock).mockReturnValue(true);
        pass(600);
        await os('background');
        pass(20);
        await os('active');
        // AppService passed nothing on
        expect(AppService.currentAppState).toBe(AppStateStatus.Active);
        expect(AppService.prevAppState).toBeUndefined();
        expect(status()).toBe(LockStatus.UNLOCKED);
        expect(Navigator.showOverlay).not.toHaveBeenCalled();
    });

    it('the phone is left with the purchase sheet open and comes back hours later: lock', async () => {
        (InAppPurchase.isUserPurchasing as jest.Mock).mockReturnValue(true);
        await os('background');
        pass(3 * 3600);
        await os('active');
        expect(status()).toBe(LockStatus.LOCKED);
    });

    it('after a purchase each leave is measured as usual', async () => {
        (InAppPurchase.isUserPurchasing as jest.Mock).mockReturnValue(true);
        await os('background');
        pass(10);
        await os('active');
        (InAppPurchase.isUserPurchasing as jest.Mock).mockReturnValue(false);
        pass(600);
        await leaveAndReturn(2);
        expect(status()).toBe(LockStatus.UNLOCKED);
        await leaveAndReturn(61);
        expect(status()).toBe(LockStatus.LOCKED);
    });

    it('a process that a push started in the background, opened much later: lock', async () => {
        // AppService starts as "Active" and drops the first "active" of React Native
        newProcess(false);
        settings.lastUnlockedTimestamp = 990;
        await startOfTheApp();
        expect(status()).toBe(LockStatus.UNLOCKED);
        pass(4000);
        await os('active');
        expect(AppService.prevAppState).toBeUndefined();
        expect(status()).toBe(LockStatus.LOCKED);
    });

    it('the same, opened inside the auto lock time: no lock', async () => {
        newProcess(false);
        settings.lastUnlockedTimestamp = 990;
        await startOfTheApp();
        pass(20);
        await os('active');
        expect(status()).toBe(LockStatus.UNLOCKED);
    });

    it('a leave that is open is never replaced: a return that nobody saw, then a short pause', async () => {
        await os('background');
        suspended(3600);
        // no "active" came for that return; React Native says "background" again, then "active"
        await os('background');
        pass(1);
        await os('active');
        expect(status()).toBe(LockStatus.LOCKED);
    });
});

// Audit M3: the witnesses of a leave must not depend on the moment JavaScript handles the event.
// With the native record of the leaves the native side says when the app left. Native code with
// no such record: the last heartbeat is the witness. Both must be on the closed side.
describe.each([
    ['the native side has the record of the leaves', true],
    ['native code with no record of the leaves', false],
])('the handler of a leave runs late (audit M3): %s', (_name, record) => {
    beforeEach(() => {
        hasFrontRecord = record;
    });

    it('the process is suspended before JavaScript gets "background": the last heartbeat is the witness', async () => {
        pass(600);
        pass(4);
        // 300 s with no JavaScript; then both events are handled in one go, with the clock of now
        suspended(300);
        await os('background');
        await os('active');
        expect(status()).toBe(LockStatus.LOCKED);
    });

    // second audit: the wall clock alone must not be the witness
    it('the same, and the wall clock was set back by an hour while the app was away: lock', async () => {
        pass(600);
        pass(4);
        suspended(300);
        wallOnly(-3600 * 1000);
        await os('background');
        await os('active');
        expect(status()).toBe(LockStatus.LOCKED);
    });

    it('no event at all, and the wall clock was set back: the heartbeat sees the gap', async () => {
        pass(600);
        pass(4);
        await settle();
        suspended(300);
        wallOnly(-3600 * 1000);
        jest.advanceTimersByTime(2000);
        await settle();
        expect(status()).toBe(LockStatus.LOCKED);
    });

    it('a clock answer of a heartbeat that comes after a leave and a return does not count', async () => {
        pass(600);
        // the clock of this heartbeat answers late
        let answer!: (value: string) => void;
        clockRead.mockImplementationOnce(
            () =>
                new Promise<string>((resolve) => {
                    answer = resolve;
                }),
        );
        jest.advanceTimersByTime(2000);
        const old = clock;
        await leaveAndReturn(30);
        answer(`${old}`);
        await settle();
        pass(20);
        await leaveAndReturn(2);
        expect(status()).toBe(LockStatus.UNLOCKED);
    });

    it('a leave right after a return, before the first heartbeat answered: the check is its witness', async () => {
        pass(600);
        // a return: its check passes; the clock read of its heartbeat does not answer
        await os('background');
        pass(2);
        await settle();
        clockRead.mockImplementationOnce(() => new Promise<string>(() => {}));
        await os('active');
        expect(inFrontSinceCheck()).toBe(true);
        expect(service.lastSeenInFrontAt).toBe(clock);
        // the process is suspended at once; the leave is handled 300 s late, the wall clock went back
        suspended(300);
        wallOnly(-3600 * 1000);
        await os('background');
        await os('active');
        expect(status()).toBe(LockStatus.LOCKED);
    });

    it('an unlock in front is a witness too: a leave that is handled late right after it', async () => {
        await leaveAndReturn(61);
        clockRead.mockImplementation(async () => `${clock}`);
        await unlock();
        expect(service.lastSeenInFrontAt).toBe(clock);
        suspended(300);
        wallOnly(-3600 * 1000);
        await os('background');
        await os('active');
        expect(status()).toBe(LockStatus.LOCKED);
    });

    it('the same with 40 s: no lock', async () => {
        pass(600);
        suspended(40);
        await os('background');
        await os('active');
        expect(status()).toBe(LockStatus.UNLOCKED);
    });

    it('a leave that is handled in time uses its own moment', async () => {
        pass(600);
        pass(1);
        await os('background');
        pass(1);
        await os('active');
        expect(status()).toBe(LockStatus.UNLOCKED);
    });

    it('no event at all: a heartbeat that comes 300 s late counts as 300 s away', async () => {
        pass(600);
        suspended(300);
        // the next heartbeat
        jest.advanceTimersByTime(2000);
        await settle();
        expect(status()).toBe(LockStatus.LOCKED);
    });

    it('a heartbeat that comes 20 s late (JavaScript was busy): no lock, later pauses as usual', async () => {
        pass(600);
        busy(20);
        jest.advanceTimersByTime(2000);
        await settle();
        expect(status()).toBe(LockStatus.UNLOCKED);
        expect(leaveOnRecord()).toBe(false);
        pass(100);
        await leaveAndReturn(2);
        expect(status()).toBe(LockStatus.UNLOCKED);
        await leaveAndReturn(61);
        expect(status()).toBe(LockStatus.LOCKED);
    });

    it('the heartbeat does not run while the app is away', async () => {
        await os('background');
        const seen = service.lastSeenInFront;
        pass(30);
        expect(service.lastSeenInFront).toBe(seen);
        await os('active');
        expect(service.lastSeenInFront).toBe(Date.now());
    });

    it('a wall clock that was set back while the app is in front: no lock', async () => {
        pass(600);
        pass(4);
        await settle();
        const check = jest.spyOn(AuthenticationService, 'checkLockScreen');
        wallOnly(-3600 * 1000);
        pass(2);
        await settle();
        // the native side knows that the app did not leave; without it the doubt is checked as a leave
        expect(check).toHaveBeenCalledTimes(record ? 0 : 1);
        expect(status()).toBe(LockStatus.UNLOCKED);
        expect(leaveOnRecord()).toBe(false);
        expect(inFrontSinceCheck()).toBe(true);
        // and the next pauses are measured as usual
        pass(100);
        await leaveAndReturn(2);
        expect(status()).toBe(LockStatus.UNLOCKED);
        await leaveAndReturn(61);
        expect(status()).toBe(LockStatus.LOCKED);
    });

    it('the heartbeat comes first, then the two events of the leave: one lock', async () => {
        pass(600);
        pass(4);
        await settle();
        suspended(300);
        wallOnly(-3600 * 1000);
        jest.advanceTimersByTime(2000);
        await os('background');
        await os('active');
        expect(status()).toBe(LockStatus.LOCKED);
        expect(Navigator.showOverlay).toHaveBeenCalledTimes(1);
    });

    it('"0 seconds": a leave that is handled 8 s late locks, 3 s late does not', async () => {
        settings.minutesAutoLock = 0;
        pass(100);
        pass(4);
        await settle();
        suspended(3);
        await os('background');
        await os('active');
        expect(status()).toBe(LockStatus.UNLOCKED);
        pass(4);
        await settle();
        suspended(8);
        await os('background');
        await os('active');
        expect(status()).toBe(LockStatus.LOCKED);
    });
});

// A busy JavaScript thread is not time away. The heartbeat sees only "JavaScript did not run"; the
// native record of the leaves says which of the two it was.
describe('JavaScript does not run for some time while the app stays in front', () => {
    let warn: jest.SpyInstance;
    beforeEach(async () => {
        warn = jest.spyOn(service.logger, 'warn').mockImplementation(() => {});
        pass(10);
        await settle();
    });
    // JavaScript runs again: the timer of the heartbeat that was due fires
    const runsAgain = async () => {
        jest.advanceTimersByTime(2000);
        await settle();
    };

    describe.each([
        ['"0 seconds"', 0],
        ['1 minute', 1],
        ['1 week', 10080],
    ])('auto lock %s', (_name, minutes) => {
        beforeEach(() => {
            settings.minutesAutoLock = minutes;
        });

        it.each([3, 5, 6, 10, 30, 61, 120, 3600])('busy for %p s: no lock, still in front', async (seconds) => {
            const check = jest.spyOn(AuthenticationService, 'checkLockScreen');
            busy(seconds);
            await runsAgain();
            expect(status()).toBe(LockStatus.UNLOCKED);
            expect(Navigator.showOverlay).not.toHaveBeenCalled();
            expect(check).not.toHaveBeenCalled();
            expect(leaveOnRecord()).toBe(false);
            expect(inFrontSinceCheck()).toBe(true);
            // and the app goes on as usual
            pass(10);
            await settle();
            expect(status()).toBe(LockStatus.UNLOCKED);
        });

        it('busy two times in a row: no lock', async () => {
            busy(8);
            await runsAgain();
            busy(9);
            await runsAgain();
            expect(status()).toBe(LockStatus.UNLOCKED);
            expect(inFrontSinceCheck()).toBe(true);
        });
    });

    it('one log line for it: the text and whole seconds, nothing else', async () => {
        busy(8);
        await runsAgain();
        const lines = warn.mock.calls.filter((call) => /did not run/.test(call[0]));
        expect(lines).toHaveLength(1);
        expect(lines[0]).toHaveLength(1);
        expect(lines[0][0]).toMatch(/^JavaScript did not run while the app was in front, seconds: \d+$/);
        const seconds = Number(lines[0][0].split(': ')[1]);
        expect(seconds).toBeGreaterThanOrEqual(8);
        expect(seconds).toBeLessThanOrEqual(11);
    });

    it('a heartbeat that is in time writes no line', async () => {
        pass(30);
        await settle();
        expect(warn).not.toHaveBeenCalled();
    });

    it('"0 seconds": after a busy time the pauses are measured as usual', async () => {
        settings.minutesAutoLock = 0;
        busy(20);
        await runsAgain();
        pass(4);
        await leaveAndReturn(3);
        expect(status()).toBe(LockStatus.UNLOCKED);
        pass(4);
        await leaveAndReturn(8);
        expect(status()).toBe(LockStatus.LOCKED);
    });

    it('"0 seconds": busy, and then a short leave while JavaScript is still busy: no lock', async () => {
        settings.minutesAutoLock = 0;
        // busy for 8 s in front; the user leaves; JavaScript is busy for 2 s more and then gets the
        // heartbeat and the event of the leave; the user is back 2 s later: 4 s away
        busy(8);
        leftNatively();
        busy(2);
        jest.advanceTimersByTime(1);
        await os('background');
        pass(2);
        await os('active');
        expect(status()).toBe(LockStatus.UNLOCKED);
    });

    it('"0 seconds": busy, and then a leave of 8 s: lock', async () => {
        settings.minutesAutoLock = 0;
        busy(8);
        leftNatively();
        busy(2);
        jest.advanceTimersByTime(1);
        await os('background');
        pass(6);
        await os('active');
        expect(status()).toBe(LockStatus.LOCKED);
    });

    it('"0 seconds": the event of a leave comes 3 s late, back 1 s later: no lock', async () => {
        settings.minutesAutoLock = 0;
        leftNatively();
        busy(3);
        await os('background');
        pass(1);
        await os('active');
        expect(status()).toBe(LockStatus.UNLOCKED);
    });

    it('a new JavaScript context reads the count that is there: busy after it is no leave', async () => {
        nativeLeaves = 57;
        newProcess();
        await startOfTheApp();
        expect(status()).toBe(LockStatus.UNLOCKED);
        pass(4);
        await settle();
        busy(30);
        await runsAgain();
        expect(status()).toBe(LockStatus.UNLOCKED);
        expect(inFrontSinceCheck()).toBe(true);
    });
});

// The case the heartbeat is there for: the app was away and JavaScript got no event of it.
describe('the app was away and JavaScript got no event', () => {
    beforeEach(async () => {
        pass(10);
        await settle();
    });
    const runsAgain = async () => {
        jest.advanceTimersByTime(2000);
        await settle();
    };

    it('away for 300 s with no event: lock', async () => {
        suspended(300);
        await runsAgain();
        expect(status()).toBe(LockStatus.LOCKED);
    });

    it('away for 20 s with no event, auto lock 1 minute: no lock, and the leave is closed', async () => {
        suspended(20);
        await runsAgain();
        expect(status()).toBe(LockStatus.UNLOCKED);
        expect(leaveOnRecord()).toBe(false);
        expect(inFrontSinceCheck()).toBe(true);
    });

    it('"0 seconds": away for 8 s with no event: lock; for 3 s: no lock', async () => {
        settings.minutesAutoLock = 0;
        suspended(3);
        await runsAgain();
        expect(status()).toBe(LockStatus.UNLOCKED);
        pass(4);
        await settle();
        suspended(8);
        await runsAgain();
        expect(status()).toBe(LockStatus.LOCKED);
    });

    it('the time away counts from the leave that the native side saw', async () => {
        settings.minutesAutoLock = 0;
        // busy in front for 20 s, then away for 3 s, all with no JavaScript: 3 s away, no lock
        busy(20);
        suspended(3);
        await runsAgain();
        expect(status()).toBe(LockStatus.UNLOCKED);
    });

    it('left and came back with no event: the time counts up to now (closed side)', async () => {
        settings.minutesAutoLock = 0;
        // away for 2 s only, then 8 s busy in front: the return is not on record, so 10 s count
        leftNatively();
        busy(10);
        await runsAgain();
        expect(status()).toBe(LockStatus.LOCKED);
    });

    it('two leaves with no event: the heartbeat before them is the witness (closed side)', async () => {
        settings.minutesAutoLock = 0;
        busy(4);
        nativeLeaves += 2;
        nativeLastLeaveAt = clock + 3;
        busy(4);
        await runsAgain();
        expect(status()).toBe(LockStatus.LOCKED);
    });

    it('the count of the last return is not known yet: the time counts as time away', async () => {
        settings.minutesAutoLock = 0;
        service.leavesSeen = undefined;
        busy(8);
        await runsAgain();
        expect(status()).toBe(LockStatus.LOCKED);
    });

    it('the native side gives no usable answer: the time counts as time away', async () => {
        settings.minutesAutoLock = 0;
        (DeviceHelpers.GetFrontRecord as jest.Mock).mockResolvedValue(undefined);
        busy(8);
        await runsAgain();
        expect(status()).toBe(LockStatus.LOCKED);
    });

    it('native code with no record of the leaves: the time counts as time away, as before', async () => {
        settings.minutesAutoLock = 0;
        hasFrontRecord = false;
        busy(8);
        await runsAgain();
        expect(status()).toBe(LockStatus.LOCKED);
    });

    it('a leave while a late heartbeat waits for its answer: its witness counts', async () => {
        settings.minutesAutoLock = 0;
        // the count of the last return is not known, so the native side can not give the moment
        service.leavesSeen = undefined;
        busy(8);
        jest.advanceTimersByTime(2000);
        // no time for the answer: the event of a leave is next
        leftNatively();
        nativeLeaveNoted = false;
        AppService.handleAppStateChange('background');
        service.onRawAppStateChange('background');
        await settle();
        pass(1);
        await os('active');
        expect(status()).toBe(LockStatus.LOCKED);
        expect(Navigator.showOverlay).toHaveBeenCalledTimes(1);
    });

    it('a leave and a return while a late heartbeat waits for its answer: no lock', async () => {
        busy(8);
        jest.advanceTimersByTime(2000);
        leftNatively();
        nativeLeaveNoted = false;
        AppService.handleAppStateChange('background');
        service.onRawAppStateChange('background');
        AppService.handleAppStateChange('active');
        service.onRawAppStateChange('active');
        await settle();
        expect(status()).toBe(LockStatus.UNLOCKED);
        expect(leaveOnRecord()).toBe(false);
        expect(inFrontSinceCheck()).toBe(true);
    });
});

// The native side handles a leave on the main thread of the app. When the device goes to sleep
// before that (the screen goes off while that thread is busy), the leave is handled at the wake:
// its moment is then the wake, not the leave. The time asleep of the device shows it.
describe('the device sleeps before the native side handled the leave', () => {
    beforeEach(async () => {
        pass(10);
        await settle();
    });
    const runsAgain = async () => {
        jest.advanceTimersByTime(2000);
        await settle();
    };

    describe.each([
        ['"0 seconds"', 0],
        ['1 minute', 1],
    ])('auto lock %s', (_name, minutes) => {
        beforeEach(() => {
            settings.minutesAutoLock = minutes;
        });

        it('the event of the leave comes first at the wake: the time asleep counts, lock', async () => {
            deviceAsleep(3600);
            // the wake: the native side handles the leave now, JavaScript gets the event, the user is back
            await os('background');
            await os('active');
            expect(status()).toBe(LockStatus.LOCKED);
        });

        it('the heartbeat comes first at the wake (count not moved yet): the time asleep counts, lock', async () => {
            deviceAsleep(3600);
            await runsAgain();
            expect(status()).toBe(LockStatus.LOCKED);
            expect(Navigator.showOverlay).toHaveBeenCalledTimes(1);
        });

        it('the heartbeat first, then the two events: one lock', async () => {
            deviceAsleep(3600);
            jest.advanceTimersByTime(2000);
            await os('background');
            await os('active');
            expect(status()).toBe(LockStatus.LOCKED);
            expect(Navigator.showOverlay).toHaveBeenCalledTimes(1);
        });
    });

    it('asleep for 20 s with auto lock 1 minute: no lock (the rule itself is not changed)', async () => {
        deviceAsleep(20);
        await os('background');
        await os('active');
        expect(status()).toBe(LockStatus.UNLOCKED);
        expect(leaveOnRecord()).toBe(false);
    });

    it('"0 seconds": asleep for 8 s: lock; 8 s busy with the device awake: no lock', async () => {
        settings.minutesAutoLock = 0;
        busy(8);
        await runsAgain();
        expect(status()).toBe(LockStatus.UNLOCKED);
        pass(4);
        await settle();
        deviceAsleep(8);
        await runsAgain();
        expect(status()).toBe(LockStatus.LOCKED);
    });

    it('"0 seconds": busy, then a real leave, then the device sleeps while away: lock at the return', async () => {
        settings.minutesAutoLock = 0;
        busy(8);
        leftNatively();
        deviceAsleep(600);
        jest.advanceTimersByTime(1);
        await os('background');
        await os('active');
        expect(status()).toBe(LockStatus.LOCKED);
    });

    it('"0 seconds": a short leave after a sleep that is over: no lock', async () => {
        settings.minutesAutoLock = 0;
        deviceAsleep(3600);
        await os('background');
        await os('active');
        expect(status()).toBe(LockStatus.LOCKED);
        await unlock();
        pass(10);
        await settle();
        // JavaScript is busy, the user leaves for 2 s: the native moment of the leave counts again
        busy(8);
        leftNatively();
        busy(1);
        jest.advanceTimersByTime(1);
        await os('background');
        pass(1);
        await os('active');
        expect(status()).toBe(LockStatus.UNLOCKED);
    });

    describe('native code that does not say how long the device was asleep', () => {
        beforeEach(async () => {
            nativeAsleep = undefined;
            nativeLastLeaveAsleep = undefined;
            // a new return reads the record again (with no time asleep in it)
            await leaveAndReturn(1);
            pass(10);
            await settle();
        });

        it('"0 seconds": JavaScript busy for 8 s in front: the time counts as time away, as before', async () => {
            settings.minutesAutoLock = 0;
            busy(8);
            await runsAgain();
            expect(status()).toBe(LockStatus.LOCKED);
        });

        it('"0 seconds": a leave whose event is 8 s late: the heartbeat before it is the witness', async () => {
            settings.minutesAutoLock = 0;
            leftNatively();
            busy(8);
            await os('background');
            await os('active');
            expect(status()).toBe(LockStatus.LOCKED);
        });
    });
});

describe('the states of the service stay in step', () => {
    it('"in front" and "a leave is open" are never true together', async () => {
        const inStep = () => expect(inFrontSinceCheck() && leaveOnRecord()).toBe(false);
        inStep();
        await os('background');
        inStep();
        pass(2);
        await os('active');
        inStep();
        await os('background');
        await AuthenticationService.onSuccessAuthentication();
        inStep();
        pass(61);
        await os('active');
        inStep();
        await unlock();
        inStep();
        suspended(20);
        jest.advanceTimersByTime(2000);
        await settle();
        inStep();
    });

    it('a leave that is open is not replaced, even if "in front" were set by a fault', async () => {
        await os('background');
        const first = service.leave;
        suspended(3600);
        // no return was seen; force the state that must not happen
        service.rawActive = true;
        service.present = true;
        await os('background');
        expect(service.leave).toBe(first);
        pass(1);
        await os('active');
        expect(status()).toBe(LockStatus.LOCKED);
    });

    it('reinstate (a soft start of the app) with a leave open: the last unlock decides', async () => {
        await os('background');
        expect(leaveOnRecord()).toBe(true);
        AuthenticationService.reinstate();
        expect(leaveOnRecord()).toBe(false);
        expect(inFrontSinceCheck()).toBe(false);
        // app.tsx then runs the check at the start: 61 s since the unlock at 1000
        pass(61);
        await AuthenticationService.checkLockScreen();
        expect(status()).toBe(LockStatus.LOCKED);
    });

    it('reinstate with a leave open, inside the auto lock time since the last unlock: no lock', async () => {
        await os('background');
        AuthenticationService.reinstate();
        pass(30);
        await AuthenticationService.checkLockScreen();
        expect(status()).toBe(LockStatus.UNLOCKED);
    });

    it('reinstate while locked: the check at the start decides again, by the last unlock', async () => {
        await leaveAndReturn(61);
        expect(status()).toBe(LockStatus.LOCKED);
        AuthenticationService.reinstate();
        expect(inFrontSinceCheck()).toBe(false);
        await AuthenticationService.checkLockScreen();
        // 61 s since the unlock at 1000: locked again, with a new lock screen
        expect(status()).toBe(LockStatus.LOCKED);
        expect(Navigator.showOverlay).toHaveBeenCalledTimes(2);
    });
});

describe('checks that run next to each other', () => {
    // the clock read of a return's heartbeat comes before the one of its check
    const heartbeatRead = () => clockRead.mockImplementationOnce(async () => `${clock}`);
    const pendingClock = () => {
        let answer!: (value: string) => void;
        clockRead.mockImplementationOnce(
            () =>
                new Promise<string>((resolve) => {
                    answer = resolve;
                }),
        );
        return (value: number) => answer(`${value}`);
    };

    it('a new leave starts while the check of a return still waits: the check closes nothing', async () => {
        await os('background');
        const first = service.leave;
        pass(2);
        // the check of this return waits for the clock
        await settle();
        heartbeatRead();
        const answer = pendingClock();
        await os('active');
        const seenAtReturn = clock;
        // the app leaves again, for a long time
        await os('background');
        expect(service.leave).toBe(first);
        answer(seenAtReturn);
        await settle();
        // the first check passed (2 s away), but the app is not in front any more
        expect(status()).toBe(LockStatus.UNLOCKED);
        expect(service.leave).toBe(first);
        pass(61);
        await os('active');
        expect(status()).toBe(LockStatus.LOCKED);
    });

    it('two checks of one return that both wait: one lock screen', async () => {
        await os('background');
        pass(61);
        await settle();
        heartbeatRead();
        const first = pendingClock();
        // React Native reports the return two times
        service.onRawAppStateChange('active');
        await settle();
        heartbeatRead();
        const second = pendingClock();
        service.onRawAppStateChange('active');
        await settle();
        expect(status()).toBe(LockStatus.UNLOCKED);
        first(clock);
        second(clock);
        await settle();
        expect(status()).toBe(LockStatus.LOCKED);
        expect(Navigator.showOverlay).toHaveBeenCalledTimes(1);
    });

    it('the check of the leave ends after the return: the check of the return still decides', async () => {
        // the leave reads the clock; the clock of the check at "background" answers late
        clockRead.mockImplementationOnce(async () => `${clock}`);
        const answer = pendingClock();
        await os('background');
        const leftAt = clock;
        pass(61);
        await os('active');
        answer(leftAt);
        await settle();
        expect(status()).toBe(LockStatus.LOCKED);
    });

    it('the main screens start two times (setRoot comes at each start): one check for an event', async () => {
        NavigationService.emit('setRoot', RootType.DefaultRoot);
        NavigationService.emit('setRoot', RootType.DefaultRoot);
        const check = jest.spyOn(AuthenticationService, 'checkLockScreen');
        await os('background');
        expect(check).toHaveBeenCalledTimes(1);
        pass(15);
        await inactivityTimer();
        expect(check).toHaveBeenCalledTimes(2);
        pass(1);
        await os('active');
        expect(check).toHaveBeenCalledTimes(3);
        expect(status()).toBe(LockStatus.UNLOCKED);
    });

    it('a second check at the same return (in front since a check that passed) does not lock', async () => {
        pass(600);
        await leaveAndReturn(1);
        await AuthenticationService.checkLockScreen();
        await AuthenticationService.checkLockScreen();
        expect(status()).toBe(LockStatus.UNLOCKED);
    });
});

describe('a new process (cold start): no leave on record', () => {
    beforeEach(() => {
        // app.tsx calls checkLockScreen() once at the start, before any app state event
        newProcess();
        (AuthenticationService.runAfterSuccessAuth as jest.Mock).mockClear();
    });

    it('inside the auto lock time since the last unlock: no lock, as before', async () => {
        settings.minutesAutoLock = 10080;
        pass(3600);
        await AuthenticationService.checkLockScreen();
        expect(status()).toBe(LockStatus.UNLOCKED);
        expect(AuthenticationService.runAfterSuccessAuth).toHaveBeenCalledTimes(1);
    });

    it.each(SETTINGS_VALUES)('auto lock %s min: 1 s over the time since the last unlock locks', async (minutes) => {
        settings.minutesAutoLock = minutes;
        pass(minutes * 60 + 1);
        await AuthenticationService.checkLockScreen();
        expect(status()).toBe(LockStatus.LOCKED);
    });

    it('a process that died in front has no time of a leave: a start after the auto lock time locks', async () => {
        // unlocked at 1000, in use until 1500, the process dies, a start at 1505
        pass(505);
        await AuthenticationService.checkLockScreen();
        expect(status()).toBe(LockStatus.LOCKED);
    });

    it.each([0, undefined, null, NaN, -1])('a stored unlock time of %p locks', async (stored) => {
        settings.minutesAutoLock = 10080;
        settings.lastUnlockedTimestamp = stored;
        await AuthenticationService.checkLockScreen();
        expect(status()).toBe(LockStatus.LOCKED);
    });

    it('the phone started again (the clock is before the stored time): lock', async () => {
        settings.minutesAutoLock = 10080;
        clock = 40;
        await AuthenticationService.checkLockScreen();
        expect(status()).toBe(LockStatus.LOCKED);
    });

    it('the clock gives no answer: lock', async () => {
        clockRead.mockRejectedValue(new Error('no clock'));
        await AuthenticationService.checkLockScreen();
        expect(status()).toBe(LockStatus.LOCKED);
    });

    it('the settings can not be read: lock', async () => {
        (CoreRepository.getSettings as jest.Mock).mockImplementation(() => {
            throw new Error('settings failed');
        });
        await AuthenticationService.checkLockScreen();
        expect(status()).toBe(LockStatus.LOCKED);
    });

    it('the service of a new process starts with nothing on record', () => {
        let fresh: any;
        jest.isolateModules(() => {
            // eslint-disable-next-line global-require
            fresh = require('../AuthenticationService').default;
        });
        expect(fresh).not.toBe(AuthenticationService);
        expect(fresh.leave).toBeUndefined();
        expect(fresh.present).toBe(false);
        expect(fresh.lockStatus).toBe(LockStatus.UNLOCKED);
    });
});

describe('no leave on record: the stored unlock time must be of this run of the device', () => {
    beforeEach(() => {
        newProcess();
        settings.minutesAutoLock = 10080;
    });
    const storedWitness = () => JSON.parse(witness as string);

    it('an unlock stores the run of the device and the wall clock with the time of the unlock', async () => {
        pass(50);
        await unlock();
        expect(Preferences.set).toHaveBeenCalledTimes(1);
        expect(storedWitness()).toEqual({ at: clock, boot: 'run-1', wall: Date.now() });
        expect(settings.lastUnlockedTimestamp).toBe(clock);
    });

    it('the same run, inside the auto lock time: no lock', async () => {
        await unlock();
        newProcess();
        pass(3600);
        await AuthenticationService.checkLockScreen();
        expect(status()).toBe(LockStatus.UNLOCKED);
    });

    it('another run of the device, at a clock value inside the auto lock time: lock', async () => {
        await unlock();
        // the device starts again; the new process starts when the clock is past the stored value
        newProcess();
        bootNow = 'run-2';
        pass(3600);
        await AuthenticationService.checkLockScreen();
        expect(status()).toBe(LockStatus.LOCKED);
    });

    it('nothing stored with the unlock (the first start after the update): lock one time', async () => {
        witness = null;
        pass(30);
        await AuthenticationService.checkLockScreen();
        expect(status()).toBe(LockStatus.LOCKED);
        // the unlock stores it; the next start in the same run does not lock
        await unlock();
        newProcess();
        pass(30);
        await AuthenticationService.checkLockScreen();
        expect(status()).toBe(LockStatus.UNLOCKED);
    });

    it('the witness is of another unlock (its write did not happen): lock', async () => {
        await unlock();
        // a later unlock stored its time, and the witness could not be stored
        settings.lastUnlockedTimestamp = clock + 5;
        newProcess();
        pass(30);
        await AuthenticationService.checkLockScreen();
        expect(status()).toBe(LockStatus.LOCKED);
    });

    it.each(['', 'not json', '{}', 'null', '[]', '"text"'])('a stored witness of %p: lock', async (stored) => {
        witness = stored;
        pass(30);
        await AuthenticationService.checkLockScreen();
        expect(status()).toBe(LockStatus.LOCKED);
    });

    // The wall clock is the witness only for an unlock that was stored with no identity.
    it.each([
        ['the system gives none now', null],
        ['the native call is gone', undefined],
    ])('the unlock was stored with an identity and %s: lock, also with the wall clock in step', async (_n, now) => {
        await unlock();
        expect(storedWitness().boot).toBe('run-1');
        newProcess();
        bootNow = now;
        pass(30);
        await AuthenticationService.checkLockScreen();
        expect(status()).toBe(LockStatus.LOCKED);
    });

    it('the unlock was stored with no identity, and now there is one: lock', async () => {
        bootNow = null;
        await unlock();
        expect(storedWitness().boot).toBeNull();
        newProcess();
        bootNow = 'run-1';
        pass(30);
        await AuthenticationService.checkLockScreen();
        expect(status()).toBe(LockStatus.LOCKED);
    });

    it('an identity in another form than the stored one (a build with another source): lock one time', async () => {
        bootNow = 'A1B2C3D4-0000-4000-8000-000000000001';
        await unlock();
        newProcess();
        bootNow = '00112233445566ff';
        pass(30);
        await AuthenticationService.checkLockScreen();
        expect(status()).toBe(LockStatus.LOCKED);
        await unlock();
        expect(storedWitness().boot).toBe('00112233445566ff');
        newProcess();
        pass(30);
        await AuthenticationService.checkLockScreen();
        expect(status()).toBe(LockStatus.UNLOCKED);
    });

    it('the stored witness can not be read: lock', async () => {
        (Preferences.get as jest.Mock).mockRejectedValue(new Error('no store'));
        pass(30);
        await AuthenticationService.checkLockScreen();
        expect(status()).toBe(LockStatus.LOCKED);
    });

    it('the witness can not be stored at an unlock: the unlock works, the next start locks', async () => {
        (Preferences.set as jest.Mock).mockRejectedValue(new Error('no store'));
        witness = JSON.stringify({ at: 1000, boot: 'run-1', wall: Date.now() });
        pass(50);
        await unlock();
        expect(status()).toBe(LockStatus.UNLOCKED);
        newProcess();
        pass(30);
        await AuthenticationService.checkLockScreen();
        expect(status()).toBe(LockStatus.LOCKED);
    });

    // The states below change what the user sees and nothing else shows them: one log line each,
    // a fixed text with no value in it.
    describe('a log line for a state with no other trace', () => {
        let warn: jest.SpyInstance;
        beforeEach(() => {
            warn = jest.spyOn(service.logger, 'warn').mockImplementation(() => {});
        });
        const lines = () => warn.mock.calls.map((call) => call[0]);

        it('an unlock with an identity that is stored: no line', async () => {
            await unlock();
            newProcess();
            pass(30);
            await AuthenticationService.checkLockScreen();
            expect(status()).toBe(LockStatus.UNLOCKED);
            expect(warn).not.toHaveBeenCalled();
        });

        it('the system gives no identity at an unlock: one line, the text only', async () => {
            bootNow = null;
            await unlock();
            expect(lines()).toEqual(['the device gave no identity of its run: the unlock is stored without one']);
            expect(warn.mock.calls[0]).toHaveLength(1);
        });

        it('the system gives no identity at the check: one line, the text only', async () => {
            await unlock();
            warn.mockClear();
            newProcess();
            bootNow = null;
            pass(30);
            await AuthenticationService.checkLockScreen();
            expect(status()).toBe(LockStatus.LOCKED);
            expect(lines()).toEqual(['the device gave no identity of its run at the check of a stored unlock']);
            expect(warn.mock.calls[0]).toHaveLength(1);
        });

        it('the witness can not be stored: one line, the text only (not the error, not the witness)', async () => {
            (Preferences.set as jest.Mock).mockRejectedValue(new Error('no store: {"at":1050,"boot":"run-1"}'));
            pass(50);
            await unlock();
            expect(status()).toBe(LockStatus.UNLOCKED);
            expect(lines()).toEqual(['the witness of the unlock could not be stored']);
            expect(warn.mock.calls[0]).toHaveLength(1);
        });

        it('native code that has no identity call: no line (that is not a fault of the device)', async () => {
            bootNow = undefined;
            await unlock();
            newProcess();
            pass(30);
            await AuthenticationService.checkLockScreen();
            expect(status()).toBe(LockStatus.UNLOCKED);
            expect(warn).not.toHaveBeenCalled();
        });

        it('no line holds the identity or a time', async () => {
            bootNow = null;
            await unlock();
            newProcess();
            await AuthenticationService.checkLockScreen();
            (Preferences.set as jest.Mock).mockRejectedValue(new Error('no store'));
            bootNow = 'run-1';
            await unlock();
            expect(lines().length).toBeGreaterThanOrEqual(3);
            lines().forEach((line) => {
                expect(line).not.toMatch(/run-1|\d/);
            });
        });
    });

    it('a wrong passcode stores no witness and leaves the stored one as it is', async () => {
        await unlock();
        const before = witness;
        (Preferences.set as jest.Mock).mockClear();
        pass(20);
        await expect(AuthenticationService.authenticatePasscode('wrong')).rejects.toThrow();
        await settle();
        expect(Preferences.set).not.toHaveBeenCalled();
        expect(witness).toBe(before);
        expect(settings.lastUnlockedTimestamp).toBe(clock - 20);
    });

    // The witness is stored between the stored time of the unlock and the state in memory.
    describe('while the witness of an unlock is on its way to the store', () => {
        let stored: () => void;
        beforeEach(async () => {
            // the app is locked, and the store answers only when the test says so
            newProcess();
            settings.minutesAutoLock = 1;
            pass(3600);
            await startOfTheApp();
            expect(status()).toBe(LockStatus.LOCKED);
            (Preferences.set as jest.Mock).mockImplementation(
                (key, value) =>
                    new Promise((resolve) => {
                        stored = () => {
                            if (key === Preferences.keys.LAST_UNLOCK_WITNESS) witness = value;
                            resolve(true);
                        };
                    }),
            );
        });

        it('the app stays locked until the store has answered', async () => {
            const unlocking = AuthenticationService.authenticatePasscode('correct');
            await settle();
            expect(status()).toBe(LockStatus.LOCKED);
            stored();
            await unlocking;
            await settle();
            expect(status()).toBe(LockStatus.UNLOCKED);
        });

        it('a leave in that time, a short time away: unlocked at the return', async () => {
            const unlocking = AuthenticationService.authenticatePasscode('correct');
            await settle();
            await os('background');
            expect(status()).toBe(LockStatus.LOCKED);
            stored();
            await unlocking;
            await settle();
            pass(5);
            await os('active');
            expect(status()).toBe(LockStatus.UNLOCKED);
        });

        it('a leave in that time, a long time away: the time away counts from the unlock, lock', async () => {
            const unlocking = AuthenticationService.authenticatePasscode('correct');
            await settle();
            await os('background');
            stored();
            await unlocking;
            await settle();
            expect(status()).toBe(LockStatus.UNLOCKED);
            pass(61);
            await os('active');
            expect(status()).toBe(LockStatus.LOCKED);
        });

        it('a leave and a return in that time: still locked, then unlocked by the answer of the store', async () => {
            const unlocking = AuthenticationService.authenticatePasscode('correct');
            await settle();
            await os('background');
            pass(2);
            await os('active');
            expect(status()).toBe(LockStatus.LOCKED);
            stored();
            await unlocking;
            await settle();
            expect(status()).toBe(LockStatus.UNLOCKED);
        });

        it('a store that never answers: the app unlocks after 2.5 s, as with a write that failed', async () => {
            const warn = jest.spyOn(service.logger, 'warn').mockImplementation(() => {});
            // what the store has is the witness of an unlock before this one
            witness = JSON.stringify({ at: 1000, boot: 'run-1', wall: Date.now() });
            AuthenticationService.authenticatePasscode('correct').catch(() => {});
            await settle();
            pass(2);
            await settle();
            expect(status()).toBe(LockStatus.LOCKED);
            pass(1);
            await settle();
            expect(status()).toBe(LockStatus.UNLOCKED);
            expect(warn.mock.calls.map((call) => call[0])).toEqual(['the witness of the unlock could not be stored']);
            // the next start in a new process has no witness of this unlock: lock
            newProcess();
            pass(10);
            await AuthenticationService.checkLockScreen();
            expect(status()).toBe(LockStatus.LOCKED);
        });

        it('the identity call never answers at an unlock: the app unlocks after 2.5 s', async () => {
            (Preferences.set as jest.Mock).mockImplementation(async () => true);
            (DeviceHelpers.GetBootId as jest.Mock).mockImplementation(() => new Promise(() => {}));
            AuthenticationService.authenticatePasscode('correct').catch(() => {});
            await settle();
            expect(status()).toBe(LockStatus.LOCKED);
            pass(3);
            await settle();
            expect(status()).toBe(LockStatus.UNLOCKED);
        });
    });

    // A native call that never answers must not keep the lock check open: no lock screen and no
    // main screens would be a lock-out too.
    describe('the check of a stored unlock gets no answer', () => {
        let warn: jest.SpyInstance;
        beforeEach(async () => {
            await unlock();
            newProcess();
            warn = jest.spyOn(service.logger, 'warn').mockImplementation(() => {});
        });
        const never = () => new Promise(() => {});

        it.each([
            ['the store', () => (Preferences.get as jest.Mock).mockImplementation(never)],
            ['the identity call', () => (DeviceHelpers.GetBootId as jest.Mock).mockImplementation(never)],
        ])('%s never answers: lock after 2.5 s, one log line', async (_name, noAnswer) => {
            noAnswer();
            const check = AuthenticationService.checkLockScreen();
            await settle();
            pass(2);
            await settle();
            expect(Navigator.showOverlay).not.toHaveBeenCalled();
            pass(1);
            await check;
            expect(status()).toBe(LockStatus.LOCKED);
            expect(Navigator.showOverlay).toHaveBeenCalledTimes(1);
            expect(warn.mock.calls.map((call) => call[0])).toEqual([
                'the check of the stored unlock got no answer in time',
            ]);
        });

        it('an answer in time: no line, and the time limit leaves no timer', async () => {
            pass(30);
            await AuthenticationService.checkLockScreen();
            expect(status()).toBe(LockStatus.UNLOCKED);
            pass(10);
            await settle();
            expect(warn).not.toHaveBeenCalled();
            expect(status()).toBe(LockStatus.UNLOCKED);
        });
    });

    it('a leave on record does not read the stored witness (the same process is the same run)', async () => {
        await startOfTheApp();
        (Preferences.get as jest.Mock).mockClear();
        witness = null;
        await leaveAndReturn(5);
        expect(status()).toBe(LockStatus.UNLOCKED);
        expect(Preferences.get).not.toHaveBeenCalled();
    });

    // undefined: native code that has no identity call (the JavaScript came later).
    // null: the call is there and the device gives no identity.
    describe.each([
        ['native code that has no identity call', undefined],
        ['a device that gives no identity', null],
    ])('%s: the wall clock is the witness', (_name, answer) => {
        beforeEach(() => {
            bootNow = answer;
        });

        it('an unlock stores the wall clock, with no identity', async () => {
            await unlock();
            expect(storedWitness()).toEqual({ at: clock, boot: null, wall: Date.now() });
        });

        it('both clocks show the same short time since the unlock: no lock', async () => {
            await unlock();
            newProcess();
            pass(3600);
            await AuthenticationService.checkLockScreen();
            expect(status()).toBe(LockStatus.UNLOCKED);
        });

        it('the wall clock shows a longer time than the elapsed real time (the device was off): lock', async () => {
            await unlock();
            newProcess();
            // the elapsed real time of the new run is 30 s past the stored value; two days went by
            clock += 30;
            wallOnly(2 * 86400 * 1000);
            await AuthenticationService.checkLockScreen();
            expect(status()).toBe(LockStatus.LOCKED);
        });

        it('the wall clock is before the unlock: lock', async () => {
            await unlock();
            newProcess();
            clock += 30;
            wallOnly(-60 * 1000);
            await AuthenticationService.checkLockScreen();
            expect(status()).toBe(LockStatus.LOCKED);
        });

        it('a stored witness with no wall clock: lock', async () => {
            witness = JSON.stringify({ at: 1000, boot: null });
            pass(30);
            await AuthenticationService.checkLockScreen();
            expect(status()).toBe(LockStatus.LOCKED);
        });

        it('nothing stored: lock', async () => {
            witness = null;
            pass(30);
            await AuthenticationService.checkLockScreen();
            expect(status()).toBe(LockStatus.LOCKED);
        });
    });
});

describe('the lock screen and the authentication of the app itself', () => {
    it('a pause while the app is locked shows no second lock screen', async () => {
        await leaveAndReturn(61);
        expect(status()).toBe(LockStatus.LOCKED);
        await leaveAndReturn(1);
        await leaveAndReturn(120);
        expect(status()).toBe(LockStatus.LOCKED);
        expect(Navigator.showOverlay).toHaveBeenCalledTimes(1);
    });

    it('after the unlock a leave from before counts no more', async () => {
        await leaveAndReturn(61);
        expect(leaveOnRecord()).toBe(true);
        await unlock();
        expect(status()).toBe(LockStatus.UNLOCKED);
        expect(leaveOnRecord()).toBe(false);
        expect(settings.lastUnlockedTimestamp).toBe(clock);
        // and the next short pause does not lock
        pass(600);
        await leaveAndReturn(1);
        expect(status()).toBe(LockStatus.UNLOCKED);
        expect(Navigator.showOverlay).toHaveBeenCalledTimes(1);
    });

    it('no loop: a prompt of the unlock that pauses the app, then the resume, leaves the app unlocked', async () => {
        await leaveAndReturn(3600);
        expect(status()).toBe(LockStatus.LOCKED);
        // the biometrics prompt pauses the app on this phone
        jest.spyOn(Biometric, 'authenticate').mockResolvedValue(undefined as any);
        const prompted = AuthenticationService.authenticateBiometrics('unlock');
        await os('background');
        pass(4);
        await prompted;
        expect(status()).toBe(LockStatus.UNLOCKED);
        await os('active');
        expect(status()).toBe(LockStatus.UNLOCKED);
        expect(Navigator.showOverlay).toHaveBeenCalledTimes(1);
    });

    it('an unlock while the app is paused does not keep the app open after a long time away', async () => {
        await leaveAndReturn(3600);
        await os('background');
        await unlock();
        expect(status()).toBe(LockStatus.UNLOCKED);
        // the app does not come back to the front for an hour
        pass(3600);
        await os('active');
        expect(status()).toBe(LockStatus.LOCKED);
    });

    it('a failed lock screen presentation keeps the lock; the next event shows it', async () => {
        (Navigator.showOverlay as jest.Mock).mockRejectedValueOnce(new Error('navigation failed'));
        await leaveAndReturn(61);
        expect(status()).toBe(LockStatus.LOCKED);
        await leaveAndReturn(1);
        expect(status()).toBe(LockStatus.LOCKED);
        expect(Navigator.showOverlay).toHaveBeenCalledTimes(2);
    });
});

describe('after the passcode set-up (fresh install)', () => {
    beforeEach(() => {
        // a new install: nothing stored, and the set-up screens do not run lock checks
        NavigationService.emit('setRoot', RootType.OnboardingRoot);
        newProcess();
        settings.lastUnlockedTimestamp = 0;
        clockRead.mockClear();
    });

    // Setup/Finish calls onSuccessAuthentication() and then shows the main screens
    const finishSetup = async () => {
        await AuthenticationService.onSuccessAuthentication();
        NavigationService.emit('setRoot', RootType.DefaultRoot);
    };

    it('the end of the set-up stores the time of the unlock (not 0)', async () => {
        await finishSetup();
        expect(settings.lastUnlockedTimestamp).toBe(clock);
        expect(status()).toBe(LockStatus.UNLOCKED);
    });

    it('the end of the set-up stores the witness of that unlock too', async () => {
        witness = null;
        await finishSetup();
        await settle();
        expect(JSON.parse(witness as unknown as string)).toEqual({ at: clock, boot: 'run-1', wall: Date.now() });
    });

    it('a new process right after the set-up, the same run of the device: no lock', async () => {
        witness = null;
        await finishSetup();
        await settle();
        newProcess();
        pass(20);
        await startOfTheApp();
        expect(status()).toBe(LockStatus.UNLOCKED);
    });

    it('a new process after the set-up in another run of the device: lock', async () => {
        witness = null;
        await finishSetup();
        await settle();
        newProcess();
        bootNow = 'run-2';
        pass(20);
        await startOfTheApp();
        expect(status()).toBe(LockStatus.LOCKED);
    });

    it('a pause right after the set-up does not lock', async () => {
        await finishSetup();
        await leaveAndReturn(1);
        expect(status()).toBe(LockStatus.UNLOCKED);
        expect(Navigator.showOverlay).not.toHaveBeenCalled();
    });

    it('a card import of 5 minutes after the set-up, with the pauses of Android: no lock', async () => {
        await finishSetup();
        for (let i = 0; i < 6; i++) {
            pass(50);
            // eslint-disable-next-line no-await-in-loop
            await leaveAndReturn(1);
        }
        expect(status()).toBe(LockStatus.UNLOCKED);
        expect(Navigator.showOverlay).not.toHaveBeenCalled();
    });

    it('a real long pause after the set-up still locks', async () => {
        await finishSetup();
        await leaveAndReturn(61);
        expect(status()).toBe(LockStatus.LOCKED);
    });

    it('a pause during the set-up (no passcode yet) runs no check', async () => {
        await leaveAndReturn(600);
        expect(clockRead).not.toHaveBeenCalled();
        expect(status()).toBe(LockStatus.UNLOCKED);
    });
});

describe('"0 seconds": the app locks after more than 5 s away', () => {
    beforeEach(() => {
        settings.minutesAutoLock = 0;
    });

    it.each(['android', 'ios'] as const)('%s: a pause of 1 s does not lock', async (platform) => {
        pass(600);
        await leaveAndReturn(1, platform);
        expect(status()).toBe(LockStatus.UNLOCKED);
        expect(Navigator.showOverlay).not.toHaveBeenCalled();
    });

    it('Android: the pause of 0.15 s after a card session, three times in one import: no lock', async () => {
        for (let i = 0; i < 3; i++) {
            pass(40);
            // eslint-disable-next-line no-await-in-loop
            await os('background');
            wallOnly(150);
            // eslint-disable-next-line no-await-in-loop
            await os('active');
        }
        expect(status()).toBe(LockStatus.UNLOCKED);
    });

    it('the app does not lock at the moment it leaves', async () => {
        await os('background');
        expect(status()).toBe(LockStatus.UNLOCKED);
    });

    it.each([4, 5])('a pause of %s s does not lock', async (seconds) => {
        await os('background');
        pass(seconds);
        await os('active');
        expect(status()).toBe(LockStatus.UNLOCKED);
    });

    it('a pause of 5.2 s locks (the wall clock gives the part of a second)', async () => {
        await os('background');
        clock += 5;
        wallOnly(5200);
        await os('active');
        expect(status()).toBe(LockStatus.LOCKED);
    });

    // audit L1: the lock is there before the return
    it('the leave asks the native timer for a check after 5.5 s, with an id of its own', async () => {
        await os('background');
        expect(nativeTimer).toHaveBeenCalledWith(LOCK_TIMER, 5500);
    });

    it.each(['android', 'ios'] as const)(
        '%s: the lock comes while the app is away, 5.5 s after the leave',
        async (platform) => {
            if (platform === 'ios') await os('inactive');
            await os('background');
            clock += 5;
            wallOnly(5500);
            expect(status()).toBe(LockStatus.UNLOCKED);
            await lockTimer();
            expect(status()).toBe(LockStatus.LOCKED);
            pass(3);
            await os('active');
            expect(status()).toBe(LockStatus.LOCKED);
            expect(Navigator.showOverlay).toHaveBeenCalledTimes(1);
        },
    );

    it.each([6, 8, 14])('the timer did not come: a pause of %s s locks at the return', async (seconds) => {
        await os('background');
        pass(seconds);
        await os('active');
        expect(status()).toBe(LockStatus.LOCKED);
        expect(Navigator.showOverlay).toHaveBeenCalledTimes(1);
    });

    it('a timer that comes after a short pause is over (the app is in front again) does not lock', async () => {
        await os('background');
        pass(1);
        await os('active');
        pass(5);
        await lockTimer();
        expect(status()).toBe(LockStatus.UNLOCKED);
    });

    it('an old timer that comes during a later leave measures that leave', async () => {
        await os('background');
        pass(1);
        await os('active');
        pass(20);
        await os('background');
        pass(2);
        // the timer of the first leave
        await lockTimer();
        expect(status()).toBe(LockStatus.UNLOCKED);
        pass(4);
        await lockTimer();
        expect(status()).toBe(LockStatus.LOCKED);
    });

    it('the timer of AppService (another id on the same native event) is not the lock timer', async () => {
        const check = jest.spyOn(AuthenticationService, 'checkLockScreen');
        await os('background');
        check.mockClear();
        service.onNativeTimer(APP_SERVICE_TIMER);
        service.onNativeTimer('another_timer');
        await settle();
        expect(check).not.toHaveBeenCalled();
    });

    it('with an auto lock time of 1 minute or more no timer is asked for', async () => {
        settings.minutesAutoLock = 1;
        await os('background');
        expect(nativeTimer).not.toHaveBeenCalledWith(LOCK_TIMER, expect.anything());
    });

    it('an app that stays away with no lock timer: the inactive state after 15 s locks', async () => {
        await os('background');
        pass(15);
        await inactivityTimer();
        expect(status()).toBe(LockStatus.LOCKED);
    });

    it('iOS: "inactive" alone does not lock', async () => {
        await os('inactive');
        pass(60);
        await os('active');
        expect(status()).toBe(LockStatus.UNLOCKED);
    });

    it('a new process locks when any time passed since the last unlock, as before', async () => {
        newProcess();
        pass(1);
        await AuthenticationService.checkLockScreen();
        expect(status()).toBe(LockStatus.LOCKED);
    });

    it('no loop: the unlock, then a pause of 1 s, leaves the app unlocked', async () => {
        await leaveAndReturn(20);
        expect(status()).toBe(LockStatus.LOCKED);
        await unlock();
        pass(30);
        await leaveAndReturn(1);
        expect(status()).toBe(LockStatus.UNLOCKED);
        expect(Navigator.showOverlay).toHaveBeenCalledTimes(1);
    });
});

describe('a card prompt of the Tangem SDK is no exception any more', () => {
    // Before issue 660 the lock check did not run for a pause + resume while a card prompt was
    // open (and 2 s after). The rule now measures the pause; the prompt state is gone.
    const scanning = () => {
        // a scan that does not answer: the prompt is open for the whole test
        jest.mocked(RNTangemSdk.scanCard).mockImplementation(() => new Promise(() => {}) as any);
        TangemCard.scanCard();
        expect(RNTangemSdk.scanCard).toHaveBeenCalled();
    };

    it.each([0, 1, 5, 10080])('auto lock %s min: the pause of a scan (1 s) does not lock', async (minutes) => {
        settings.minutesAutoLock = minutes;
        scanning();
        pass(600);
        await leaveAndReturn(1);
        await leaveAndReturn(1);
        await leaveAndReturn(1);
        expect(status()).toBe(LockStatus.UNLOCKED);
        expect(Navigator.showOverlay).not.toHaveBeenCalled();
    });

    it('"0 seconds", prompt open, away for 6 s: lock (before: no lock under 15 s)', async () => {
        settings.minutesAutoLock = 0;
        scanning();
        await leaveAndReturn(6);
        expect(status()).toBe(LockStatus.LOCKED);
    });

    it('auto lock 1 minute, prompt open, away for 61 s: lock', async () => {
        scanning();
        await leaveAndReturn(61);
        expect(status()).toBe(LockStatus.LOCKED);
    });

    it('auto lock 1 minute, prompt open, away for 61 s with no timer event: lock', async () => {
        // before issue 660 this return was not checked at all (resume after "background" + prompt open)
        scanning();
        await os('background');
        pass(61);
        await os('active');
        expect(status()).toBe(LockStatus.LOCKED);
    });
});

// Work that starts by itself (a deep link, a push action, an alert of a service) waits for this gate.
describe('the gate "the user is in the app with the app unlocked" (lockGate)', () => {
    const { isUserInApp, whenUserInApp } = jest.requireActual('@common/helpers/lockGate');

    it('the usual state (unlocked, in front, the main screens): open', () => {
        expect(isUserInApp()).toBe(true);
    });

    it('a new process: "not known" is closed; the lock check that passes opens the gate', async () => {
        newProcess();
        expect(isUserInApp()).toBe(false);
        const waited = jest.fn();
        whenUserInApp().then(waited);
        const check = AuthenticationService.checkLockScreen();
        expect(isUserInApp()).toBe(false);
        await check;
        // (the main screens are not there yet)
        expect(isUserInApp()).toBe(true);
        await settle();
        expect(waited).toHaveBeenCalledTimes(1);
        NavigationService.emit('setRoot', RootType.DefaultRoot);
        await settle();
        expect(isUserInApp()).toBe(true);
    });

    it('a new process that starts in the background: closed after its check, open at the return', async () => {
        newProcess(false);
        await startOfTheApp();
        expect(status()).toBe(LockStatus.UNLOCKED);
        expect(isUserInApp()).toBe(false);
        pass(1);
        await os('active');
        expect(isUserInApp()).toBe(true);
    });

    it('the onboarding (no passcode yet): open with no lock check; closed again after a soft boot', async () => {
        newProcess();
        expect(isUserInApp()).toBe(false);
        NavigationService.emit('setRoot', RootType.OnboardingRoot);
        expect(isUserInApp()).toBe(true);
        // the app left and came back during the onboarding: no check runs there, the gate stays open
        await os('background');
        await os('active');
        expect(isUserInApp()).toBe(true);
        AuthenticationService.reinstate();
        expect(isUserInApp()).toBe(false);
    });

    it('a soft boot (the activity was made again): closed, the waiters stay until the new check passed', async () => {
        await os('background');
        const waited = jest.fn();
        whenUserInApp().then(waited);
        // app.tsx: reinstate the services, then the lock check, then the main screens
        newProcess();
        await settle();
        expect(isUserInApp()).toBe(false);
        expect(waited).not.toHaveBeenCalled();
        pass(1);
        await startOfTheApp();
        expect(status()).toBe(LockStatus.UNLOCKED);
        expect(isUserInApp()).toBe(true);
        expect(waited).toHaveBeenCalledTimes(1);
    });

    it('a soft boot after a long time: the waiters stay through the new lock, until the unlock', async () => {
        const waited = jest.fn();
        await os('background');
        whenUserInApp().then(waited);
        newProcess();
        clock += 3600;
        await startOfTheApp();
        expect(status()).toBe(LockStatus.LOCKED);
        expect(waited).not.toHaveBeenCalled();
        await unlock();
        expect(waited).toHaveBeenCalledTimes(1);
    });

    it('a lock screen that never tells it is shown (its view went away) does not close the gate for ever', async () => {
        (Navigator.showOverlay as jest.Mock).mockImplementation(() => new Promise<string>(() => {}));
        settings.minutesAutoLock = 0;
        await os('background');
        pass(6);
        await lockTimer();
        expect(status()).toBe(LockStatus.LOCKED);
        // the lock checks of the return wait for that show without end
        await os('active');
        expect(isUserInApp()).toBe(false);
        await unlock();
        expect(status()).toBe(LockStatus.UNLOCKED);
        expect(isUserInApp()).toBe(true);
        // and the next leave and return work as before
        await os('background');
        expect(isUserInApp()).toBe(false);
        pass(2);
        await os('active');
        expect(isUserInApp()).toBe(true);
    });

    it('the pages of a web view show no dialog while the app is locked or its lock state is not known', async () => {
        const refuse = jest.spyOn(NativeModules.AppUtilsModule, 'refuseWebDialogs').mockImplementation(() => {});
        refuse.mockClear();
        const last = () => refuse.mock.calls[refuse.mock.calls.length - 1]?.[0];
        // (nothing told yet: the first state is told in any case)
        service.webDialogsRefused = undefined;
        newProcess();
        expect(last()).toBe(true);
        await startOfTheApp();
        expect(last()).toBe(false);
        // away with the app unlocked: as before
        await os('background');
        expect(last()).toBe(false);
        pass(61);
        await os('active');
        expect(status()).toBe(LockStatus.LOCKED);
        expect(last()).toBe(true);
        await unlock();
        expect(last()).toBe(false);
    });

    it('a new process, last unlock too long ago: closed while locked, open after the unlock', async () => {
        newProcess();
        clock += 3600;
        const waited = jest.fn();
        const start = startOfTheApp();
        whenUserInApp().then(waited);
        await start;
        expect(status()).toBe(LockStatus.LOCKED);
        expect(isUserInApp()).toBe(false);
        expect(waited).not.toHaveBeenCalled();
        await unlock();
        expect(isUserInApp()).toBe(true);
        expect(waited).toHaveBeenCalledTimes(1);
    });

    it('away: closed. A short pause: open again when the check at the return passed, not before', async () => {
        await os('background');
        expect(isUserInApp()).toBe(false);
        const waited = jest.fn();
        whenUserInApp().then(waited);
        pass(3);
        await settle();
        expect(waited).not.toHaveBeenCalled();
        // the return: the check runs, the gate stays closed until its answer
        AppService.handleAppStateChange('active');
        service.onRawAppStateChange('active');
        expect(isUserInApp()).toBe(false);
        await settle();
        expect(status()).toBe(LockStatus.UNLOCKED);
        expect(isUserInApp()).toBe(true);
        expect(waited).toHaveBeenCalledTimes(1);
    });

    it('a long time away: the return locks, the gate stays closed until the unlock', async () => {
        const waited = jest.fn();
        await os('background');
        whenUserInApp().then(waited);
        pass(61);
        await os('active');
        expect(status()).toBe(LockStatus.LOCKED);
        expect(isUserInApp()).toBe(false);
        expect(waited).not.toHaveBeenCalled();
        await unlock();
        expect(isUserInApp()).toBe(true);
        expect(waited).toHaveBeenCalledTimes(1);
    });

    it('"0 seconds": the lock comes while the app is away; closed until the unlock at the return', async () => {
        settings.minutesAutoLock = 0;
        await os('background');
        pass(6);
        await lockTimer();
        expect(status()).toBe(LockStatus.LOCKED);
        expect(isUserInApp()).toBe(false);
        await os('active');
        expect(isUserInApp()).toBe(false);
        await unlock();
        expect(isUserInApp()).toBe(true);
    });

    it('an unlock that ends while the app is away (a prompt paused the app): closed until the return', async () => {
        await os('background');
        pass(61);
        await os('active');
        expect(status()).toBe(LockStatus.LOCKED);
        await os('background');
        await unlock();
        expect(status()).toBe(LockStatus.UNLOCKED);
        expect(isUserInApp()).toBe(false);
        pass(1);
        await os('active');
        expect(isUserInApp()).toBe(true);
    });

    it('the gate does not read the fields for the measure of the time away (`present`, `leave`)', async () => {
        expect(isUserInApp()).toBe(true);
        // another rule for the time away can set these as it needs: the gate keeps its state
        service.present = false;
        service.leave = { at: Promise.resolve(clock), wall: Date.now() };
        service.syncGate();
        expect(isUserInApp()).toBe(true);
        service.leave = undefined;
        service.present = true;
        // and the gate follows the lock status and the result of a lock check
        await os('background');
        expect(isUserInApp()).toBe(false);
        service.present = true;
        service.syncGate();
        expect(isUserInApp()).toBe(false);
        pass(2);
        await os('active');
        expect(status()).toBe(LockStatus.UNLOCKED);
        expect(isUserInApp()).toBe(true);
    });

    it('a soft boot closes the gate before it closes the open dialogs', async () => {
        const order: string[] = [];
        const close = jest.spyOn(NativeModules.AppUtilsModule, 'closeOpenDialogs').mockImplementation(async () => {
            order.push(`dialogs closed, gate ${isUserInApp() ? 'open' : 'closed'}`);
            return 0;
        });
        expect(isUserInApp()).toBe(true);
        AuthenticationService.reinstate();
        expect(order).toEqual(['dialogs closed, gate closed']);
        close.mockRestore();
    });

    it('a lock check that started before a leave and a return does not open the gate on its old result', async () => {
        // a check starts in front (a timer event) and waits for the clock
        // eslint-disable-next-line global-require
        const read = jest.spyOn(require('@common/helpers/device'), 'GetElapsedRealtime');
        let answer: (value: number) => void = () => undefined;
        read.mockImplementationOnce(
            () =>
                new Promise<number>((resolve) => {
                    answer = resolve;
                }),
        );
        const old = AuthenticationService.checkLockScreen();
        expect(read).toHaveBeenCalledTimes(1);
        // the app leaves and comes back in that time: the check of the return is on its way
        read.mockImplementation(() => new Promise<number>(() => {}));
        service.onRawAppStateChange('background');
        service.onRawAppStateChange('active');
        expect(isUserInApp()).toBe(false);
        // the old check ends now with "no lock": its result is from before the leave
        answer(clock);
        await old;
        await settle();
        expect(status()).toBe(LockStatus.UNLOCKED);
        expect(isUserInApp()).toBe(false);
    });

    it('a missed "active" event: the unlock reads the state of the app once more, and the gate opens', async () => {
        const { AppState } = jest.requireActual('react-native');
        const before = AppState.currentState;
        try {
            await os('background');
            pass(61);
            // the app is in front again, and this service got no "active" event
            AppState.currentState = 'active';
            await AuthenticationService.checkLockScreen();
            await settle();
            expect(status()).toBe(LockStatus.LOCKED);
            await unlock();
            expect(isUserInApp()).toBe(true);
        } finally {
            AppState.currentState = before;
        }
    });

    it('Android: at a return with the app locked the open dialogs of the system are closed once more', async () => {
        await os('background');
        pass(61);
        const close = jest.spyOn(NativeModules.AppUtilsModule, 'closeOpenDialogs').mockImplementation(async () => 0);
        await os('active');
        expect(status()).toBe(LockStatus.LOCKED);
        // (the lock itself closes them one time; an alert that the system held back comes after it)
        close.mockClear();
        await os('background');
        await os('active');
        expect(close).toHaveBeenCalledTimes(1);
        close.mockRestore();
    });

    it('iOS "inactive" (a system alert, the control centre) does not close the gate', async () => {
        await os('inactive');
        expect(isUserInApp()).toBe(true);
        await os('active');
        expect(isUserInApp()).toBe(true);
    });
});

// Issue 721: follow-up points of the lock rule by time away. The rule itself is the same; each test
// says which side a change moves.
describe('issue 721: an "active" event alone while a late heartbeat waits for its answer', () => {
    let answer: () => void;
    let warn: jest.SpyInstance;
    beforeEach(async () => {
        warn = jest.spyOn(service.logger, 'warn').mockImplementation(() => {});
        settings.minutesAutoLock = 0;
        pass(10);
        await settle();
    });
    // JavaScript runs again: the heartbeat that was due is late and asks the native side, which
    // answers (with what is true at that moment) when the test says so
    const lateHeartbeatWaits = async () => {
        const usual = (DeviceHelpers.GetFrontRecord as jest.Mock).getMockImplementation()!;
        (DeviceHelpers.GetFrontRecord as jest.Mock).mockImplementationOnce(
            () =>
                new Promise((resolve) => {
                    answer = () => resolve(usual());
                }),
        );
        jest.advanceTimersByTime(2000);
        await settle();
        expect(service.lateHeartbeatWitness).toBeDefined();
    };

    it('the app was away for 8 s with no event of the leave, then "active": the witness stays, lock', async () => {
        suspended(8);
        await lateHeartbeatWaits();
        await os('active');
        // (the check of that event alone finds nothing: for it the app was in front all the time)
        expect(status()).toBe(LockStatus.UNLOCKED);
        expect(service.lateHeartbeatWitness).toBeDefined();
        answer();
        await settle();
        expect(status()).toBe(LockStatus.LOCKED);
        expect(Navigator.showOverlay).toHaveBeenCalledTimes(1);
    });

    it('the same with 3 s away: no lock, and the leave is closed', async () => {
        suspended(3);
        await lateHeartbeatWaits();
        await os('active');
        answer();
        await settle();
        expect(status()).toBe(LockStatus.UNLOCKED);
        expect(leaveOnRecord()).toBe(false);
        expect(inFrontSinceCheck()).toBe(true);
    });

    it('iOS, JavaScript busy for 10 s in front, then "inactive" + "active": no lock, no check more', async () => {
        busy(8);
        // (with the 2 s to the heartbeat: 10 s)
        await lateHeartbeatWaits();
        await os('inactive');
        await os('active');
        const check = jest.spyOn(AuthenticationService, 'checkLockScreen');
        answer();
        await settle();
        // the native side says the app stayed in front: no extra passcode prompt
        expect(check).not.toHaveBeenCalled();
        expect(status()).toBe(LockStatus.UNLOCKED);
        expect(Navigator.showOverlay).not.toHaveBeenCalled();
        expect(inFrontSinceCheck()).toBe(true);
        expect(warn.mock.calls.map((call) => call[0])).toEqual([
            'JavaScript did not run while the app was in front, seconds: 10',
        ]);
        // the next late heartbeat is judged again
        expect(service.lateHeartbeatWitness).toBeUndefined();
    });

    // (the code of before lost the witness at the "active" event: no lock here)
    it('a leave that JavaScript handles after that event takes the witness: lock at the return', async () => {
        suspended(8);
        await lateHeartbeatWaits();
        await os('active');
        nativeLeaveNoted = false;
        await os('background');
        answer();
        await settle();
        pass(1);
        await os('active');
        expect(status()).toBe(LockStatus.LOCKED);
        expect(Navigator.showOverlay).toHaveBeenCalledTimes(1);
    });

    // The answer has no time limit here. iOS answers on the main queue: after a time with no
    // JavaScript the main thread can be busy for seconds more.
    it.each([2.6, 3, 6, 30])(
        'JavaScript busy in front, and the answer "stayed" comes %p s later: no lock, no check',
        async (seconds) => {
            const check = jest.spyOn(AuthenticationService, 'checkLockScreen');
            busy(3);
            await lateHeartbeatWaits();
            wallOnly((seconds % 1) * 1000);
            jest.advanceTimersByTime((seconds % 1) * 1000);
            pass(Math.floor(seconds));
            await settle();
            expect(status()).toBe(LockStatus.UNLOCKED);
            expect(service.lateHeartbeatWitness).toBeDefined();
            answer();
            await settle();
            expect(service.lateHeartbeatWitness).toBeUndefined();
            expect(check).not.toHaveBeenCalled();
            expect(status()).toBe(LockStatus.UNLOCKED);
            expect(Navigator.showOverlay).not.toHaveBeenCalled();
            expect(inFrontSinceCheck()).toBe(true);
            expect(warn.mock.calls.map((call) => call[0])).toEqual([
                'JavaScript did not run while the app was in front, seconds: 5',
            ]);
        },
    );

    it('the same, with an unlock by the user while the answer is not there: no lock after it', async () => {
        busy(3);
        await lateHeartbeatWaits();
        pass(1);
        await unlock();
        pass(3);
        await settle();
        answer();
        await settle();
        expect(status()).toBe(LockStatus.UNLOCKED);
        expect(Navigator.showOverlay).not.toHaveBeenCalled();
    });

    it('the device was asleep for 8 s, the heartbeat first, then "active": the time asleep counts, lock', async () => {
        deviceAsleep(8);
        await lateHeartbeatWaits();
        await os('active');
        expect(status()).toBe(LockStatus.UNLOCKED);
        answer();
        await settle();
        expect(status()).toBe(LockStatus.LOCKED);
        expect(Navigator.showOverlay).toHaveBeenCalledTimes(1);
    });

    it('the same with 3 s asleep: no lock, and the leave is closed', async () => {
        deviceAsleep(3);
        await lateHeartbeatWaits();
        await os('active');
        answer();
        await settle();
        expect(status()).toBe(LockStatus.UNLOCKED);
        expect(leaveOnRecord()).toBe(false);
        expect(inFrontSinceCheck()).toBe(true);
    });
});

describe('issue 721: a witness write that lands late', () => {
    const storedWitness = () => JSON.parse(witness as string);
    let boot: () => void;
    beforeEach(() => {
        jest.spyOn(service.logger, 'warn').mockImplementation(() => {});
        settings.minutesAutoLock = 10080;
        // the identity call of the next unlock answers when the test says so
        (DeviceHelpers.GetBootId as jest.Mock).mockImplementationOnce(
            () =>
                new Promise((resolve) => {
                    boot = () => resolve('run-1');
                }),
        );
    });

    it('the stored wall clock is the moment of the unlock, not the moment of the write', async () => {
        const at = clock;
        const wall = Date.now();
        const unlocking = AuthenticationService.authenticatePasscode('correct');
        await settle();
        // the time limit of the store passes: the unlock goes on
        pass(3);
        await unlocking;
        pass(20);
        boot();
        await settle();
        expect(storedWitness()).toEqual({ at, boot: 'run-1', wall });
    });

    it('an older write that lands after a later unlock does not replace its witness', async () => {
        const first = AuthenticationService.authenticatePasscode('correct');
        await settle();
        pass(3);
        await first;
        pass(10);
        await unlock();
        const later = clock;
        expect(storedWitness().at).toBe(later);
        boot();
        await settle();
        expect(Preferences.set).toHaveBeenCalledTimes(1);
        expect(storedWitness().at).toBe(later);
        // so the next start in a new process finds the witness of the last unlock: no passcode prompt
        newProcess();
        pass(10);
        await AuthenticationService.checkLockScreen();
        expect(status()).toBe(LockStatus.UNLOCKED);
    });
});

// A native call that never answers must not keep a lock check open: with no answer after 2.5 s the
// witness of JavaScript itself counts (never the later one).
describe('issue 721: the native record of the leaves gives no answer', () => {
    let warn: jest.SpyInstance;
    const NO_ANSWER = 'the native record of the leaves gave no answer in time';
    const noAnswers = () => warn.mock.calls.filter((call) => call[0] === NO_ANSWER).length;
    beforeEach(async () => {
        warn = jest.spyOn(service.logger, 'warn').mockImplementation(() => {});
        settings.minutesAutoLock = 0;
        pass(10);
        await settle();
        (DeviceHelpers.GetFrontRecord as jest.Mock).mockImplementation(() => new Promise(() => {}));
    });

    it('a leave of 8 s: the check at the return does not wait for ever, lock', async () => {
        await os('background');
        pass(8);
        await os('active');
        expect(status()).toBe(LockStatus.LOCKED);
        expect(Navigator.showOverlay).toHaveBeenCalledTimes(1);
        expect(noAnswers()).toBe(1);
    });

    it('a leave of 3 s: no lock, the leave is closed and the gate opens (no lock-out)', async () => {
        await os('background');
        pass(3);
        await os('active');
        expect(status()).toBe(LockStatus.UNLOCKED);
        expect(leaveOnRecord()).toBe(false);
        expect(inFrontSinceCheck()).toBe(true);
        expect(service.inFrontSinceCheck).toBe(true);
    });

    it('a return after 1 s: the check waits for the rest of the 2.5 s, then no lock', async () => {
        await os('background');
        pass(1);
        await os('active');
        expect(leaveOnRecord()).toBe(true);
        expect(Navigator.showOverlay).not.toHaveBeenCalled();
        pass(2);
        await settle();
        expect(status()).toBe(LockStatus.UNLOCKED);
        expect(leaveOnRecord()).toBe(false);
        expect(inFrontSinceCheck()).toBe(true);
    });

    it('the "0 seconds" timer while the app is away still locks after more than 5 s', async () => {
        await os('background');
        pass(6);
        await lockTimer();
        expect(status()).toBe(LockStatus.LOCKED);
    });

    // The late heartbeat has no time limit (a slow answer there is usual, see the block above): with no
    // answer at all the state is as before this change. Open point of issue 721.
    it('a late heartbeat with no answer: no time limit, no check, no lock (as before)', async () => {
        const check = jest.spyOn(AuthenticationService, 'checkLockScreen');
        busy(8);
        jest.advanceTimersByTime(2000);
        await settle();
        pass(10);
        await settle();
        expect(service.lateHeartbeatWitness).toBeDefined();
        expect(check).not.toHaveBeenCalled();
        expect(status()).toBe(LockStatus.UNLOCKED);
        expect(Navigator.showOverlay).not.toHaveBeenCalled();
        expect(noAnswers()).toBe(0);
    });

    // the record of a leave answers when the test says so (after the time limit)
    const leaveAnswersLate = () => {
        const late: { land: () => void } = { land: () => {} };
        (DeviceHelpers.GetFrontRecord as jest.Mock).mockImplementationOnce(
            () =>
                new Promise((resolve) => {
                    late.land = () =>
                        resolve({
                            leaves: nativeLeaves,
                            lastLeaveAt: nativeLastLeaveAt,
                            now: clock,
                            asleep: nativeAsleep,
                            lastLeaveAsleep: nativeLastLeaveAsleep,
                        });
                }),
        );
        return late;
    };

    it('the answer of a leave of 8 s lands after the limit: one lock, nothing more', async () => {
        const late = leaveAnswersLate();
        await os('background');
        pass(8);
        await os('active');
        expect(status()).toBe(LockStatus.LOCKED);
        const check = jest.spyOn(AuthenticationService, 'checkLockScreen');
        late.land();
        await settle();
        pass(5);
        await settle();
        expect(check).not.toHaveBeenCalled();
        expect(Navigator.showOverlay).toHaveBeenCalledTimes(1);
        expect(noAnswers()).toBe(1);
    });

    it('the answer of a leave of 3 s lands after the limit: still no lock, no second check', async () => {
        const late = leaveAnswersLate();
        await os('background');
        pass(3);
        await os('active');
        expect(status()).toBe(LockStatus.UNLOCKED);
        expect(inFrontSinceCheck()).toBe(true);
        const check = jest.spyOn(AuthenticationService, 'checkLockScreen');
        late.land();
        await settle();
        pass(5);
        await settle();
        expect(check).not.toHaveBeenCalled();
        expect(status()).toBe(LockStatus.UNLOCKED);
        expect(leaveOnRecord()).toBe(false);
        expect(inFrontSinceCheck()).toBe(true);
        expect(Navigator.showOverlay).not.toHaveBeenCalled();
    });

    it('a return after 1 s and a second "active" alone, no answer: no lock when the limit is over', async () => {
        await os('background');
        pass(1);
        await os('active');
        await os('active');
        expect(leaveOnRecord()).toBe(true);
        pass(2);
        await settle();
        expect(status()).toBe(LockStatus.UNLOCKED);
        expect(leaveOnRecord()).toBe(false);
        expect(inFrontSinceCheck()).toBe(true);
        expect(Navigator.showOverlay).not.toHaveBeenCalled();
    });

    it('a leave of 8 s, the return and a second "active" alone, no answer: one lock', async () => {
        await os('background');
        pass(8);
        await os('active');
        await os('active');
        expect(status()).toBe(LockStatus.LOCKED);
        expect(Navigator.showOverlay).toHaveBeenCalledTimes(1);
    });

    it('away 8 s with no event, a late heartbeat with no answer, "active" alone, then a leave: lock', async () => {
        suspended(8);
        jest.advanceTimersByTime(2000);
        await settle();
        expect(service.lateHeartbeatWitness).toBeDefined();
        await os('active');
        expect(status()).toBe(LockStatus.UNLOCKED);
        // a leave that JavaScript handles: its record has no answer either, the witness counts
        await os('background');
        pass(3);
        await os('active');
        expect(status()).toBe(LockStatus.LOCKED);
        expect(Navigator.showOverlay).toHaveBeenCalledTimes(1);
    });

    it('the device slept for 8 s, then the leave event and two "active" events, no answer: lock', async () => {
        deviceAsleep(8);
        await os('background');
        await os('active');
        await os('active');
        pass(3);
        await settle();
        expect(status()).toBe(LockStatus.LOCKED);
        expect(Navigator.showOverlay).toHaveBeenCalledTimes(1);
    });

    it('the same with 2 s asleep: no lock when the limit is over, and no lock-out', async () => {
        deviceAsleep(2);
        await os('background');
        await os('active');
        await os('active');
        pass(3);
        await settle();
        expect(status()).toBe(LockStatus.UNLOCKED);
        expect(leaveOnRecord()).toBe(false);
        expect(inFrontSinceCheck()).toBe(true);
    });

    it('reinstate (a soft start) while the limit of a leave runs: the limit ends with no lock screen', async () => {
        settings.minutesAutoLock = 1;
        await os('background');
        expect(leaveOnRecord()).toBe(true);
        AuthenticationService.reinstate();
        expect(leaveOnRecord()).toBe(false);
        pass(3);
        await settle();
        expect(noAnswers()).toBe(1);
        expect(leaveOnRecord()).toBe(false);
        expect(inFrontSinceCheck()).toBe(false);
        expect(Navigator.showOverlay).not.toHaveBeenCalled();
        // app.tsx then runs the check at the start: the last unlock decides, as with no limit
        pass(27);
        await AuthenticationService.checkLockScreen();
        expect(status()).toBe(LockStatus.UNLOCKED);
        pass(40);
        await AuthenticationService.checkLockScreen();
        expect(status()).toBe(LockStatus.LOCKED);
        expect(Navigator.showOverlay).toHaveBeenCalledTimes(1);
    });

    it('an answer in time: no log line, and the time limit leaves no timer that fires later', async () => {
        (DeviceHelpers.GetFrontRecord as jest.Mock).mockImplementation(async () => ({
            leaves: nativeLeaves,
            lastLeaveAt: nativeLastLeaveAt,
            now: clock,
            asleep: nativeAsleep,
            lastLeaveAsleep: nativeLastLeaveAsleep,
        }));
        await leaveAndReturn(3);
        pass(10);
        await settle();
        expect(noAnswers()).toBe(0);
        expect(status()).toBe(LockStatus.UNLOCKED);
    });
});
