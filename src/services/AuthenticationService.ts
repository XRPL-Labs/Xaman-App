/**
 * Authentication Service
 */
import EventEmitter from 'events';
import { AppState, AppStateStatus as RawAppState, NativeEventEmitter, NativeModules, Platform } from 'react-native';

import { AppScreens } from '@common/constants';

import { Navigator } from '@common/helpers/navigator';
import { GetBootId, GetElapsedRealtime } from '@common/helpers/device';
import { CloseOpenDialogs, ExitApp, RefuseWebDialogs } from '@common/helpers/app';
import { closeDialogsAtLock } from '@common/helpers/alertGate';
import { dropWaitingShows, setUserInApp } from '@common/helpers/lockGate';
import { autoLockRequired, UnlockRun, ZERO_SECONDS_AWAY_LIMIT } from '@common/utils/autoLock';
import Preferences from '@common/libs/preferences';
import CrashReporter from '@common/libs/crash';

import { Biometric, BiometricErrors } from '@common/libs/biometric';
import Vault from '@common/libs/vault';

import DataStorage from '@store/storage';
import { BiometryType } from '@store/types';
import CoreRepository from '@store/repositories/core';

import AppService, { AppStateStatus } from '@services/AppService';
import NavigationService, { RootType } from '@services/NavigationService';
import BackendService from '@services/BackendService';
import LoggerService, { LoggerInstance } from '@services/LoggerService';
import LinkingService from '@services/LinkingService';
import StyleService from '@services/StyleService';
import PushNotificationsService from '@services/PushNotificationsService';

import Localize from '@locale';

import { Props as LockOverlayProps } from '@screens/Overlay/Lock/types';

const MAX_FAILED_PASSCODE_ATTEMPTS = 10;

// The native timer of AppUtilsModule (the one AppService uses for its inactive state), with an id
// of its own: with "0 seconds" the lock comes while the app is still away.
const AUTO_LOCK_TIMER = 'auto_lock_check';
// While the app is in front, the wall clock is kept every 2 s (longer than the 1.5 s of timers
// that the e2e runner waits for).
const HEARTBEAT_MS = 2000;
// A heartbeat, or the handler of a leave, that comes later than this after the last heartbeat:
// JavaScript did not run in between (the process was suspended). By the wall clock (ms), and by
// the elapsed real time (whole seconds, read with a native call: one second more).
const HEARTBEAT_LATE_MS = HEARTBEAT_MS + 500;
const HEARTBEAT_LATE_SECONDS = 4;

// Log lines for a state that nothing else shows: the device gave no identity of its run (the wall
// clock is then the witness of a stored unlock), or the witness of an unlock was not stored (the
// next start in a new process then asks for the passcode). Fixed texts: no identity, no time, no
// stored value.
const NO_RUN_IDENTITY_AT_UNLOCK = 'the device gave no identity of its run: the unlock is stored without one';
const NO_RUN_IDENTITY_AT_CHECK = 'the device gave no identity of its run: the wall clock is the witness';
const UNLOCK_WITNESS_NOT_STORED = 'the witness of the unlock could not be stored';

interface Leave {
    // elapsed real time at the leave, seconds; NaN = the clock gave no answer, which locks
    at: Promise<number>;
    // the wall clock at the leave, ms: the second witness
    wall: number;
}

/* Types  ==================================================================== */
export enum LockStatus {
    LOCKED = 'LOCKED',
    UNLOCKED = 'UNLOCKED',
}

/* Events  ==================================================================== */
export type AuthenticationServiceEvent = {
    lockStateChange: (state: LockStatus) => void;
};

declare interface AuthenticationService {
    on<U extends keyof AuthenticationServiceEvent>(event: U, listener: AuthenticationServiceEvent[U]): this;
    off<U extends keyof AuthenticationServiceEvent>(event: U, listener: AuthenticationServiceEvent[U]): this;
    emit<U extends keyof AuthenticationServiceEvent>(
        event: U,
        ...args: Parameters<AuthenticationServiceEvent[U]>
    ): boolean;
}
/* Service  ==================================================================== */
class AuthenticationService extends EventEmitter {
    private lockStatus: LockStatus;
    private postSuccess: Array<() => void>;
    private logger: LoggerInstance;
    private lockScreenTask?: Promise<void>;
    // The leave that is open: the app left the front and no lock check passed at a return since,
    // and no authentication came. It is never replaced by a later leave: a return that was not
    // seen keeps it open, and the next check measures from it. Only in memory: a new process has
    // no leave on record and uses the stored time of the last unlock.
    private leave?: Leave;
    // The app is in front without a break since a lock check passed or the user authenticated.
    // Only then a leave can start; in every other case the time since the last unlock decides.
    private present = false;
    // React Native says "active". Read from its raw events, not from AppService: AppService drops
    // events (an in-app purchase, a state equal to its own) and has its own inactive state.
    private rawActive = AppState.currentState === 'active';
    private rawSubscription?: { remove: () => void };
    private timerSubscription?: { remove: () => void };
    // the main screens are the root: lock checks run
    private listening = false;
    // the onboarding is the root: there is no passcode yet, so nothing can be locked
    private onboarding = false;
    // For the gate (`lockGate`) only. The app is in front since a lock check that passed there, or
    // since an authentication there. Set by the result of a lock check or an authentication; cleared
    // when the app leaves the front, locks, or starts again. (Not `present` / `leave`: those are for
    // the measure of the time away.)
    private inFrontSinceCheck = false;
    // For the web views only: a lock check or an authentication gave a result in this process state.
    private lockStateKnown = false;
    // the pages of a web view are told to show no dialog (undefined: nothing told yet)
    private webDialogsRefused?: boolean;
    // the last moment JavaScript ran with the app in front (wall clock, ms); 0 = not known
    private lastSeenInFront = 0;
    // the same moment by the elapsed real time (seconds), the clock that the user can not set;
    // undefined = not known (no heartbeat read it since the last leave or return)
    private lastSeenInFrontAt?: number;
    // goes up at each leave and each return: an answer of the clock from before does not count
    private frontPeriod = 0;
    private heartbeat?: ReturnType<typeof setInterval>;

    constructor() {
        super();

        this.logger = LoggerService.createLogger('Authentication');

        // track the status of app is locked
        this.lockStatus = LockStatus.UNLOCKED;

        // list of methods that needs to run after success auth
        this.postSuccess = [
            AppService.checkVersionChange,
            AppService.checkAppUpdate,
            BackendService.ping,
            LinkingService.checkInitialDeepLink,
            PushNotificationsService.checkInitialNotification,
        ];
    }

    initialize = () => {
        /* eslint-disable-next-line */
        return new Promise<void>(async (resolve, reject) => {
            try {
                // we just need to require the lock if user initialized the app the
                NavigationService.off('setRoot', this.onRootChanged);
                NavigationService.on('setRoot', this.onRootChanged);
                // the leaves and returns of the app, from React Native itself
                if (!this.rawSubscription) {
                    this.rawActive = AppState.currentState === 'active';
                    this.rawSubscription = AppState.addEventListener('change', this.onRawAppStateChange);
                    if (this.rawActive) this.startHeartbeat();
                }
                if (!this.timerSubscription && NativeModules.AppUtilsModule) {
                    this.timerSubscription = new NativeEventEmitter(NativeModules.AppUtilsModule).addListener(
                        'Utils.timeout',
                        this.onNativeTimer,
                    );
                }
                // resolve
                resolve();
            } catch (e) {
                reject(e);
            }
        });
    };

    /**
     * On app root changed/set
     */
    private onRootChanged = (root: RootType) => {
        this.onboarding = root === RootType.OnboardingRoot;
        if (root === RootType.DefaultRoot) {
            // this will listen for app state changes and will check if we need to lock the app
            this.addAppStateListener();
        } else {
            this.removeAppStateListener();
        }
    };

    /**
     * Tell the gate (`@common/helpers/lockGate`) if the user is in the app with the app unlocked.
     * Only facts of this moment decide (no count of work that runs). The gate reads four fields:
     * - `lockStatus`: the app is unlocked;
     * - `inFrontSinceCheck`: the result of a lock check ("no lock", with the app in front) or an
     *   authentication, not cleared since by a leave, a lock or a new start;
     * - `rawActive`: React Native says the app is in front now;
     * - `onboarding`: there is no passcode yet, unlocked is enough.
     * In every other state ("not known" too: the start of the process, a soft boot, a lock check on
     * its way after a return) the gate is closed. Work that starts by itself and the helpers that
     * show something wait for this. The fields for the measure of the time away (`present`, `leave`,
     * the heartbeat) are not read here.
     *
     * The pages of a web view show no dialog while the app is locked or its lock state is not known.
     */
    private syncGate = () => {
        const unlocked = this.lockStatus === LockStatus.UNLOCKED;
        setUserInApp(unlocked && (this.onboarding || (this.inFrontSinceCheck && this.rawActive)));

        const refuse = !unlocked || !(this.onboarding || this.lockStateKnown);
        if (refuse !== this.webDialogsRefused) {
            this.webDialogsRefused = refuse;
            RefuseWebDialogs(refuse);
        }
    };

    /**
     * Add appState listener (once: setRoot comes at every start of the main screens)
     */
    private addAppStateListener = () => {
        AppService.removeListener('appStateChange', this.onAppStateChange);
        AppService.addListener('appStateChange', this.onAppStateChange);
        const started = !this.listening;
        this.listening = true;
        // The app came to the front while no check could run (React Native said "active" between
        // the lock check at the start and the main screens): check now, so that "in front since a
        // check that passed" is known and the next leave is measured.
        if (started && this.rawActive && !this.present && this.getLockStatus() === LockStatus.UNLOCKED) {
            this.checkFromEvent('main screens');
        }
        this.syncGate();
    };

    /**
     * Remove appState listener
     */
    private removeAppStateListener = () => {
        AppService.removeListener('appStateChange', this.onAppStateChange);
        this.listening = false;
        this.syncGate();
    };

    /**
     * reinstate service
     */
    public reinstate = () => {
        this.lockScreenTask = undefined;
        this.leave = undefined;
        this.present = false;
        this.onboarding = false;
        this.inFrontSinceCheck = false;
        this.lockStateKnown = false;
        // The gate first: what the lines below start (the "no" of a dialog, a warning that comes
        // again) must find it closed.
        setUserInApp(false);
        // The activity was made again. The screens that asked for an overlay or a modal that still
        // waits are gone: those are not shown. A dialog of the system that was open has no connection
        // to its caller any more: it goes, with the answer "no".
        dropWaitingShows();
        closeDialogsAtLock();
        // set locked to false
        this.setLockStatus(LockStatus.UNLOCKED);

        // remove appState listener
        this.removeAppStateListener();
    };

    /**
     * The heartbeat: while the app is in front, keep the last moment that JavaScript ran. The
     * handler of a leave can run late (the process was suspended before JavaScript got the
     * event); then this moment is the witness for the start of the leave, not the handler's own
     * clock. A heartbeat that comes late with no leave on record is checked as a leave too.
     */
    private startHeartbeat = () => {
        this.lastSeenInFront = Date.now();
        this.readSeenInFront();
        if (this.heartbeat) return;
        this.heartbeat = setInterval(this.onHeartbeat, HEARTBEAT_MS);
        // (jest: a timer that runs for ever must not keep the test process alive)
        (this.heartbeat as any)?.unref?.();
    };

    private stopHeartbeat = () => {
        if (this.heartbeat) clearInterval(this.heartbeat);
        this.heartbeat = undefined;
    };

    /**
     * Keep the elapsed real time of this heartbeat. The answer counts only when the app did not
     * leave or return in between.
     * @returns the time that was kept and the one of the heartbeat before it, or undefined
     */
    private readSeenInFront = async (): Promise<{ realTime: number; previous?: number } | undefined> => {
        const period = this.frontPeriod;
        try {
            const realTime = await GetElapsedRealtime();
            if (period !== this.frontPeriod || !this.rawActive) return undefined;
            // the answers come in the order of the heartbeats: compare with the one before
            const previous = this.lastSeenInFrontAt;
            this.lastSeenInFrontAt = realTime;
            return { realTime, previous };
        } catch (error) {
            return undefined;
        }
    };

    onHeartbeat = () => {
        if (!this.rawActive) return;
        const now = Date.now();
        const before = this.lastSeenInFront;
        const beforeAt = this.lastSeenInFrontAt;
        this.lastSeenInFront = now;
        // by the elapsed real time: a wall clock that was set back does not hide the gap
        this.readSeenInFront().then((seen) => {
            if (!seen || seen.previous === undefined) return;
            if (seen.realTime - seen.previous > HEARTBEAT_LATE_SECONDS) {
                this.awayWithNoEvent({ at: Promise.resolve(seen.previous), wall: before || now });
            }
        });
        // by the wall clock: it has the parts of a second
        if (before === 0 || (now >= before && now - before <= HEARTBEAT_LATE_MS)) return;
        // A wall clock that went back since the last heartbeat says nothing about the time in
        // between: any doubt is a leave from the last heartbeat, measured by the elapsed real time.
        const awaySeconds = Math.max(0, (now - before) / 1000);
        this.awayWithNoEvent({
            at:
                beforeAt !== undefined
                    ? Promise.resolve(beforeAt)
                    : GetElapsedRealtime()
                          .then((realTime) => realTime - awaySeconds)
                          .catch(() => NaN),
            wall: Math.min(before, now),
        });
    };

    /**
     * JavaScript did not run for some time while the app counted as in front, and no leave was
     * seen: that time is checked as time away.
     */
    private awayWithNoEvent = (leave: Leave) => {
        if (!this.present || this.leave || !this.listening) return;
        this.present = false;
        this.leave = leave;
        this.checkFromEvent('heartbeat');
    };

    /**
     * React Native says "active" now and this service has no "active" event on record (an event
     * that was missed): take it as that event, with no lock check of its own. Read at a lock check
     * and at an authentication, so that one missed event does not keep the gate closed for ever.
     */
    private readFrontNow = () => {
        if (this.rawActive || AppState.currentState !== 'active') return;
        this.rawActive = true;
        this.frontPeriod += 1;
        this.lastSeenInFrontAt = undefined;
        this.startHeartbeat();
    };

    /**
     * The app left the front or came back (React Native's own events).
     */
    onRawAppStateChange = (state: RawAppState) => {
        if (state === 'background') {
            const wasInFront = this.rawActive;
            const seenAt = this.lastSeenInFrontAt;
            this.rawActive = false;
            this.frontPeriod += 1;
            this.lastSeenInFrontAt = undefined;
            this.stopHeartbeat();
            // A leave starts only from "in front since a check that passed". A leave that is still
            // open stays: the return in between was not seen, or its check did not pass.
            if (wasInFront && this.present && !this.leave) {
                const now = Date.now();
                // the handler runs late: the last heartbeat is the moment the app was still in front
                const late = this.lastSeenInFront > 0 && now - this.lastSeenInFront > HEARTBEAT_LATE_MS;
                this.leave = {
                    // Read at once (not after an await): a resume a moment later waits for this
                    // answer. When the answer is far after the last heartbeat, the handler runs
                    // late: the heartbeat is the moment the app was still in front.
                    at: GetElapsedRealtime()
                        .then((realTime) =>
                            seenAt !== undefined && realTime - seenAt > HEARTBEAT_LATE_SECONDS ? seenAt : realTime,
                        )
                        .catch((error) => {
                            this.logger.error('no time for the leave', error);
                            return NaN;
                        }),
                    wall: late ? this.lastSeenInFront : now,
                };
            }
            this.present = false;
            this.inFrontSinceCheck = false;
            this.syncGate();
            if (!this.listening) return;
            this.scheduleCheckWhileAway();
            this.checkFromEvent('background');
        } else if (state === 'active') {
            this.rawActive = true;
            this.frontPeriod += 1;
            this.lastSeenInFrontAt = undefined;
            this.startHeartbeat();
            this.syncGate();
            // Android keeps an alert that was asked for in the moment of a pause and shows it at the
            // resume: with the app locked it goes at once (it has no connection to its caller).
            if (this.lockStatus === LockStatus.LOCKED) CloseOpenDialogs();
            if (!this.listening) return;
            this.checkFromEvent('active');
        }
        // "inactive" (iOS: control centre, a system alert, the Face ID sheet) is not a leave
    };

    /**
     * "0 seconds": the lock comes while the app is away (5 s after the leave), so the lock screen
     * is there at the return. The check at the return stays as the fall-back: the timer can be late.
     */
    private scheduleCheckWhileAway = () => {
        try {
            if (CoreRepository.getSettings()?.minutesAutoLock !== 0) return;
            NativeModules.AppUtilsModule?.timeoutEvent(AUTO_LOCK_TIMER, ZERO_SECONDS_AWAY_LIMIT * 1000 + 500);
        } catch (error) {
            this.logger.error('scheduleCheckWhileAway', error);
        }
    };

    onNativeTimer = (id: string) => {
        // AppService has its own id on the same native event; an older timer of ours can come at
        // any later moment: the check then measures what is true at that moment
        if (id !== AUTO_LOCK_TIMER || !this.listening) return;
        this.checkFromEvent('timer');
    };

    private checkFromEvent = (event: string) => {
        this.checkLockScreen().catch((error) => {
            // An event listener cannot consume a rejected promise.
            this.logger.error(`lock check (${event})`, error);
        });
    };

    /**
     * run services/functions which needs to run after auth done
     */
    runAfterSuccessAuth = () => {
        setTimeout(() => {
            while (this.postSuccess.length) {
                try {
                    this.postSuccess.shift()?.call(null);
                } catch (error) {
                    this.logger.error('runAfterSuccessAuth', error);
                }
            }
        }, 500);
    };

    /**
     * reset the entire app
     * WARNING: this action is irreversible, USED CAREFULLY
     */
    resetApp = async () => {
        // purge all account private keys
        try {
            await Vault.wipeLocalDatastore();
        } catch (error) {
            this.logger.error('resetApp wipeLocalDatastore', error);
            await Vault.clearStorage();
        }

        // wipe storage
        DataStorage.wipe();

        // exit the app
        ExitApp();
    };

    /**
     * set current lock status
     * @param {LockStatus} status current lock status
     */
    private setLockStatus = (status: LockStatus) => {
        if (this.lockStatus !== status) {
            CrashReporter.breadcrumb(`lock ${status}`);
        }
        this.lockStatus = status;

        // the tab bar handlers of the navigation open nothing while the app is locked
        NavigationService.setAppLocked(status === LockStatus.LOCKED);

        this.syncGate();

        // emit the event
        this.emit('lockStateChange', status);
    };

    /**
     * get current lock status
     */
    private getLockStatus = (): LockStatus => {
        return this.lockStatus;
    };

    get isLocked(): boolean {
        return this.lockStatus === LockStatus.LOCKED;
    }

    /**
     * Calculate who long the input should be blocked base on number of wrong attempts
     * @param  {number} attemptNumber latest wrong attempt
     * @returns number wait time in seconds
     */
    private calculateWrongAttemptWaitTime = (attemptNumber: number): number => {
        if (attemptNumber < 6) return 0;

        switch (attemptNumber) {
            case 6:
                return 60;
            case 7:
                return 5 * 60;
            case 8:
                return 15 * 60;
            case 9:
                return 60 * 60;
            default:
                return 120 * 60;
        }
    };

    /**
     * Runs after success auth
     * @param ts
     */
    onSuccessAuthentication = async (ts?: number) => {
        if (ts === undefined) {
            ts = await GetElapsedRealtime();
        }

        // Commit the counters before granting access.
        CoreRepository.saveAuthenticationSettings({
            passcodeFailedAttempts: 0,
            lastPasscodeFailedTimestamp: 0,
            lastUnlockedTimestamp: ts,
        });
        await this.storeUnlockWitness(ts);
        this.lockScreenTask = undefined;
        this.readFrontNow();
        this.lockStateKnown = true;
        this.inFrontSinceCheck = this.rawActive;
        if (this.rawActive) {
            // the user is here now: a leave from before counts no more
            this.leave = undefined;
            this.present = true;
            this.lastSeenInFrontAt = Math.max(this.lastSeenInFrontAt ?? 0, ts);
        } else {
            // The app is not in front (the authentication ended a moment after a leave, or its
            // prompt paused the app): the user was here at this moment, and the time away counts
            // from it.
            this.leave = { at: Promise.resolve(ts), wall: Date.now() };
            this.present = false;
        }
        this.setLockStatus(LockStatus.UNLOCKED);

        // run services/functions need to run after success auth
        this.runAfterSuccessAuth();
    };

    /**
     * What goes with the stored time of an unlock: the run of the device (the elapsed real time
     * starts again at each start of the device) and the wall clock. Stored after the time itself
     * and tied to it (`at`): a witness that could not be stored is one of another unlock, and the
     * next check without a leave on record locks.
     */
    private storeUnlockWitness = async (ts: number): Promise<void> => {
        try {
            const boot = await GetBootId();
            // the native call is there and gave nothing: this line is the only trace of it
            if (boot === null) this.logger.warn(NO_RUN_IDENTITY_AT_UNLOCK);
            await Preferences.set(
                Preferences.keys.LAST_UNLOCK_WITNESS,
                JSON.stringify({ at: ts, boot: typeof boot === 'string' ? boot : null, wall: Date.now() }),
            );
        } catch {
            // (the same result for the user: the next start in a new process asks for the passcode)
            this.logger.warn(UNLOCK_WITNESS_NOT_STORED);
        }
    };

    /**
     * Can the stored time of the last unlock be compared with the time now?
     */
    private readUnlockRun = async (
        lastUnlocked?: number,
    ): Promise<{ unlockRun: UnlockRun; wallSinceUnlock?: number }> => {
        try {
            const stored = await Preferences.get(Preferences.keys.LAST_UNLOCK_WITNESS);
            const witness = stored ? JSON.parse(stored) : undefined;
            // nothing stored, or the witness of another unlock
            if (!witness || typeof witness !== 'object' || witness.at !== lastUnlocked) {
                return { unlockRun: 'not-same-run' };
            }
            const boot = await GetBootId();
            if (typeof boot !== 'string') {
                // No identity from the native side (native code from before the call, or a device
                // that gives none): the wall clock of the unlock is the witness.
                if (boot === null) this.logger.warn(NO_RUN_IDENTITY_AT_CHECK);
                const wall = typeof witness.wall === 'number' ? (Date.now() - witness.wall) / 1000 : NaN;
                return { unlockRun: 'no-identity', wallSinceUnlock: wall };
            }
            if (typeof witness.boot !== 'string' || witness.boot !== boot) {
                return { unlockRun: 'not-same-run' };
            }
            return { unlockRun: 'same-run' };
        } catch (error) {
            this.logger.error('readUnlockRun', error);
            return { unlockRun: 'not-same-run' };
        }
    };

    /**
     * runs after wrong passcode input
     * @param  {any} coreSettings
     * @param ts
     */
    private onWrongPasscodeInput = async (coreSettings: any, ts?: number) => {
        if (ts === undefined) {
            ts = await GetElapsedRealtime();
        }

        const failedAttempts = coreSettings.passcodeFailedAttempts + 1;

        // increase failed attempt
        CoreRepository.saveAuthenticationSettings({
            passcodeFailedAttempts: failedAttempts,
            lastPasscodeFailedTimestamp: ts,
        });

        // check for purge on too many attempts
        if (coreSettings.purgeOnBruteForce) {
            // alert user next attempt will wipe the entire app
            if (failedAttempts === MAX_FAILED_PASSCODE_ATTEMPTS - 1) {
                // alert
                // (an alert of the lock screen itself: it shows while the app is locked)
                Navigator.showAlertModal(
                    {
                        type: 'error',
                        title: Localize.t('global.critical'),
                        text: Localize.t('global.autoWipeAlert', { times: failedAttempts }),
                        buttons: [
                            {
                                text: Localize.t('global.dismiss'),
                                onPress: () => {},
                                light: false,
                            },
                        ],
                    },
                    true,
                );
            }

            if (failedAttempts >= MAX_FAILED_PASSCODE_ATTEMPTS) {
                // wipe/reset the app
                await this.resetApp();
            }
        }
    };
    /**
     * Get the time app should not accept new pin code entry
     * @param  {any} coreSettings
     * @param  {number} realTime timestamp in seconds
     * @returns number block time in minutes
     */
    private getInputBlockTime = async (coreSettings: any, realTime: number): Promise<number> => {
        // check if attempts will exceed the threshold
        if (coreSettings.passcodeFailedAttempts > 5) {
            // calculate potential wait time
            const waitTime = this.calculateWrongAttemptWaitTime(coreSettings.passcodeFailedAttempts);

            const lastFailure = coreSettings.lastPasscodeFailedTimestamp;
            // Restart the full delay if the clock rebooted or the saved timestamp is unusable.
            if (!Number.isFinite(lastFailure) || lastFailure < 0 || realTime < lastFailure) {
                // store the new latest real time
                CoreRepository.saveAuthenticationSettings({
                    lastPasscodeFailedTimestamp: realTime,
                });

                return Math.ceil(waitTime / 60);
            }

            const blockTime = lastFailure + waitTime - realTime;

            // entering passcode is still blocked
            if (blockTime > 0) {
                return Math.ceil(blockTime / 60);
            }
        }

        return 0;
    };
    /**
     * Authenticate with passcode
     * @param  {string} passcode clear passcode
     * @returns string hashed passcode
     */
    authenticatePasscode = async (passcode: string): Promise<string> => {
        const coreSettings = CoreRepository.getSettings();
        const realTime = await GetElapsedRealtime();
        const blockTime = await this.getInputBlockTime(coreSettings, realTime);
        if (blockTime) {
            throw new Error(Localize.t('global.tooManyAttempts', { after: blockTime }));
        }

        const hashedPasscode = await CoreRepository.hashPasscode(passcode);
        if (hashedPasscode === coreSettings.passcode) {
            await this.onSuccessAuthentication(realTime);
            return hashedPasscode;
        }

        await this.onWrongPasscodeInput(coreSettings, realTime);
        throw new Error(Localize.t('global.invalidPasscode'));
    };

    private showLockScreen = (): Promise<void> => {
        if (this.lockScreenTask) return this.lockScreenTask;
        this.present = false;
        this.inFrontSinceCheck = false;
        this.setLockStatus(LockStatus.LOCKED);
        // A dialog of the system that is open (an alert, a prompt, an action sheet) is a window over
        // every screen, also over the lock screen: it goes when the lock comes, with the answer "no".
        closeDialogsAtLock();
        const task = Promise.resolve()
            .then(() =>
                Navigator.showOverlay<LockOverlayProps>(
                    AppScreens.Overlay.Lock,
                    // Android, read at the moment the lock comes: no main screen is on the screen yet
                    // (the start of the app), so nothing of the app is behind the lock screen
                    { plainBackdrop: Platform.OS === 'android' && !NavigationService.hasMainScreens() },
                    {
                        // the lock screen is the only content for assistive technology while the app is locked
                        overlay: { handleKeyboardEvents: false, accessibilityModal: true },
                        // Navigator.showOverlay asks for light status bar icons for every overlay
                        // (they have a dark backdrop). The lock overlay is light in the light
                        // theme: light icons can not be read there (issue 660).
                        statusBar: { style: StyleService.isDarkMode() ? 'light' : 'dark' },
                    },
                ),
            )
            .then(() => undefined);
        this.lockScreenTask = task;
        // Permit another presentation attempt if navigation fails, while retaining the locked state.
        task.catch(() => {
            if (this.lockScreenTask === task) this.lockScreenTask = undefined;
        });
        return task;
    };

    /**
     * Check if the app must lock (the rule is in `@common/utils/autoLock`): the app locks when it
     * was away for longer than the auto lock time of the Settings.
     * - A leave is open: the time away counts from it.
     * - No leave and not "in front since a check that passed" (a new process, a return that
     *   started outside the main screens): the time since the last unlock decides, as before
     *   issue 660.
     * - In front since a check that passed: nothing was away.
     */
    checkLockScreen = async (): Promise<void> => {
        if (this.getLockStatus() === LockStatus.LOCKED) {
            await this.showLockScreen();
            return;
        }

        this.readFrontNow();
        // the leave that this check is for, and whether the check started at a return
        const { leave } = this;
        const inFront = this.rawActive;
        const nothingWasAway = this.present && !leave && inFront;

        let requiresLock = true;
        let checkedAt: number | undefined;
        const period = this.frontPeriod;
        try {
            const coreSettings = CoreRepository.getSettings();
            // first the time of the leave, then the time now: the time away is never negative
            const leftAt = leave ? await leave.at : undefined;
            // only the case with no leave on record compares with the stored unlock time
            const stored =
                leave || nothingWasAway ? undefined : await this.readUnlockRun(coreSettings.lastUnlockedTimestamp);
            const realTime = await GetElapsedRealtime();
            checkedAt = realTime;
            requiresLock = autoLockRequired({
                now: realTime,
                left: !!leave,
                leftAt,
                awayByWallClock: leave ? (Date.now() - leave.wall) / 1000 : undefined,
                lastUnlocked: coreSettings.lastUnlockedTimestamp,
                minutesAutoLock: coreSettings.minutesAutoLock,
                nothingWasAway,
                unlockRun: stored?.unlockRun,
                wallSinceUnlock: stored?.wallSinceUnlock,
            });
        } catch (error) {
            // An unavailable clock/settings record cannot establish that the time away was short.
            this.logger.error('checkLockScreen', error);
        }

        if (requiresLock || this.getLockStatus() === LockStatus.LOCKED) {
            await this.showLockScreen();
        } else {
            // A check that started at a return, with the app still in front: this leave is over.
            // A check that started while the app was away closes nothing.
            if (inFront && this.rawActive && this.leave === leave) {
                this.leave = undefined;
                this.present = true;
                // The clock value of this check is the first witness of this time in front: a
                // leave before the first heartbeat answer has one too.
                if (checkedAt !== undefined && period === this.frontPeriod) {
                    this.lastSeenInFrontAt = Math.max(this.lastSeenInFrontAt ?? 0, checkedAt);
                }
            }
            // The result of this check, for the gate: "no lock", measured with the app in front. It
            // counts only when the app did not leave or return while the check ran (`period`).
            this.lockStateKnown = true;
            if (inFront && this.rawActive && period === this.frontPeriod) this.inFrontSinceCheck = true;
            this.syncGate();
            this.runAfterSuccessAuth();
        }
    };

    /**
     * When biometric data has been changed, reset biometric method
     */
    onBiometricInvalidated = () => {
        CoreRepository.saveSettings({
            biometricMethod: BiometryType.None,
        });
    };

    /**
     * check if we can authenticate with biometrics
     */
    isBiometricAvailable = (): Promise<boolean> => {
        return new Promise((resolve) => {
            // check if biometry is active
            const coreSettings = CoreRepository.getSettings();
            if (coreSettings.biometricMethod === BiometryType.None) {
                this.logger.debug('Biometric is disabled from settings');
                resolve(false);
                return;
            }

            // check if we can authenticate with biometrics in the device level
            Biometric.isSensorAvailable()
                .then((biometryType) => {
                    this.logger.debug('Biometric is available', biometryType);
                    resolve(true);
                })
                .catch((reason) => {
                    this.logger.debug('Biometric is not available, reason', reason);
                    resolve(false);
                });
        });
    };

    /**
     * start biometric authentication
     */
    authenticateBiometrics = async (reason: string): Promise<boolean> => {
        if (AppService.currentAppState !== AppStateStatus.Active) {
            this.logger.warn('ignore requested biometric authentication while app is not active');
            throw new Error(BiometricErrors.APP_NOT_ACTIVE);
        }

        try {
            await Biometric.authenticate(reason);
            await this.onSuccessAuthentication();
            return true;
        } catch (error) {
            this.logger.warn('authenticateBiometrics', error);
            if (error instanceof Error && error.name === BiometricErrors.ERROR_BIOMETRIC_HAS_BEEN_CHANGED) {
                this.onBiometricInvalidated();
            }
            throw error;
        }
    };

    /**
     * AppService's own inactive state (15 s after the app left the front): a lock check while the
     * app is away. The leaves and the returns come from React Native's raw events (see
     * onRawAppStateChange), because AppService does not pass every one of them on.
     */
    onAppStateChange = async (state?: AppStateStatus) => {
        if (state !== AppStateStatus.Inactive) return;
        try {
            await this.checkLockScreen();
        } catch (error) {
            // EventEmitter cannot consume an async listener's rejected promise.
            this.logger.error('onAppStateChange', error);
        }
    };
}

export default new AuthenticationService();
