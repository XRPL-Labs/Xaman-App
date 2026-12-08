/**
 * Authentication Service
 */
import EventEmitter from 'events';
import { AppState, AppStateStatus as RawAppState, NativeEventEmitter, NativeModules, Platform } from 'react-native';

import { AppScreens } from '@common/constants';

import { Navigator } from '@common/helpers/navigator';
import { GetBootId, GetElapsedRealtime, GetFrontRecord, HasFrontRecord } from '@common/helpers/device';
import { CloseOpenDialogs, ExitApp, RefuseWebDialogs } from '@common/helpers/app';
import { closeDialogsAtLock } from '@common/helpers/alertGate';
import { dropWaitingShows, setUserInApp } from '@common/helpers/lockGate';
import { autoLockRequired, UnlockRun, ZERO_SECONDS_AWAY_LIMIT } from '@common/utils/autoLock';
import Preferences from '@common/libs/preferences';
import CrashReporter from '@common/libs/crash';

import { Biometric, BiometricErrors } from '@common/libs/biometric';
import Vault from '@common/libs/vault';
import {
    PasscodeCheckBusyError,
    isPasscodeCheckFailedError,
    isPasscodeSchemeNotSupportedError,
} from '@common/libs/passcodeScheme';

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
const NO_RUN_IDENTITY_AT_CHECK = 'the device gave no identity of its run at the check of a stored unlock';
const UNLOCK_WITNESS_NOT_STORED = 'the witness of the unlock could not be stored';
const STORED_UNLOCK_NO_ANSWER = 'the check of the stored unlock got no answer in time';
const FRONT_RECORD_NO_ANSWER = 'the native record of the leaves gave no answer in time';
// The longest wait for the native side in the two steps around the witness of an unlock (ms): the
// store of it before the app unlocks, and the read of it at a start. A call that never answers
// must not keep the user out, and must not keep the lock check open.
const NATIVE_ANSWER_LIMIT_MS = 2500;
// One passcode check runs at a time (authenticatePasscode). The longest time that a check without an answer
// keeps the next one out (ms): far above the time of one passcode hash on a slow phone.
export const PASSCODE_CHECK_LIMIT_MS = 30000;
// The native side handles a leave late when the device goes to sleep first. Its record counts only
// when the device was not asleep in between: the time asleep may differ by this much (ms; the two
// clocks behind it are read one after the other).
const ASLEEP_TOLERANCE_MS = 1000;
// JavaScript did not run for some time while the app stayed in front (the text, then whole seconds)
const PAUSE_IN_FRONT = 'JavaScript did not run while the app was in front, seconds:';

interface Leave {
    // elapsed real time at the leave, seconds; NaN = the clock gave no answer, which locks
    at: Promise<number>;
    // the wall clock at the leave, ms: the second witness
    wall: number | Promise<number>;
}

type FrontRecord = Awaited<ReturnType<typeof GetFrontRecord>>;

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
    // the passcode check that runs (authenticatePasscode): a second one does not start
    private passcodeCheck?: { startedAt: number };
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
    // The native count of leaves (GetFrontRecord) at the last return to the front, or at the start
    // in front; undefined = not known. A higher count later = the app left the front since then.
    private leavesSeen?: number;
    // the time the device was asleep so far (ms), read with `leavesSeen`; undefined = not known
    private asleepSeen?: number;
    // A heartbeat that came late asks the native side what happened (one question at a time). Until
    // the answer is there this is its own witness of the time away: the last heartbeat before it.
    private lateHeartbeatWitness?: Leave;
    // counts the heartbeats; the one that was judged as late (it is judged one time)
    private heartbeatCount = 0;
    private heartbeatJudged = 0;
    private heartbeat?: ReturnType<typeof setInterval>;
    // goes up at each leave that JavaScript handled ("background"). A late heartbeat that waits for
    // its answer is dropped only by such a leave (the leave takes its witness), not by an "active"
    // event alone.
    private leavesHandled = 0;
    // goes up at each unlock that stores a witness: an older write that is still on its way does
    // not replace the witness of a later unlock
    private witnessWrites = 0;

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
    private startHeartbeat = (keepLeavesSeen = false) => {
        this.lastSeenInFront = Date.now();
        this.readSeenInFront();
        if (!keepLeavesSeen) this.readLeavesSeen();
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

    /**
     * Keep the native count of leaves of this moment in front (a return, or the start in front).
     */
    private readLeavesSeen = () => {
        const period = this.frontPeriod;
        this.leavesSeen = undefined;
        this.asleepSeen = undefined;
        // (no time limit here: nothing waits for this answer, and with none the count is "not known")
        GetFrontRecord().then((record) => {
            if (period !== this.frontPeriod || !this.rawActive) return;
            this.leavesSeen = record?.leaves;
            this.asleepSeen = record?.asleep;
        });
    };

    /**
     * The native record of the leaves, with a time limit, for the handler of a leave: a native call
     * that never answers gives "not known" after NATIVE_ANSWER_LIMIT_MS. The handler's own witness
     * then counts (never the later one), so the lock check of a leave never waits for ever.
     * Not for a late heartbeat: there a slow answer is the usual case on a busy device (iOS answers
     * on the main queue), and "not known" would lock an app that stayed in front.
     */
    private frontRecord = (): Promise<FrontRecord> =>
        this.withinTheLimit(GetFrontRecord(), () => {
            this.logger.warn(FRONT_RECORD_NO_ANSWER);
            return undefined;
        });

    /**
     * The device was not asleep between the last return to the front and `asleep` (a value of the
     * native record). When it was, or when that is not known, the native side can have handled a
     * leave late, and its record does not count.
     */
    private notAsleepSince = (seenAsleep?: number, asleep?: number): boolean =>
        seenAsleep !== undefined && asleep !== undefined && Math.abs(asleep - seenAsleep) <= ASLEEP_TOLERANCE_MS;

    /**
     * The one leave since `seen`, as the native side saw it: its elapsed real time, the wall clock
     * of that moment, and whether it is more than a second ago (the handler that asks runs late).
     * undefined when the native side can not say, more than one leave (or none) lies in between,
     * or the device was asleep before the native side handled the leave: then the caller's own
     * witness counts, which is never the later one.
     */
    private nativeLeave = (
        record: FrontRecord,
        seen?: number,
        seenAsleep?: number,
    ): { at: number; wall: number; late: boolean } | undefined => {
        if (!record || seen === undefined || record.leaves !== seen + 1) return undefined;
        if (record.lastLeaveAt < 0 || record.now < record.lastLeaveAt) return undefined;
        // the device slept before the native side handled this leave: its moment is the wake
        if (!this.notAsleepSince(seenAsleep, record.lastLeaveAsleep)) return undefined;
        const ago = record.now - record.lastLeaveAt;
        return { at: record.lastLeaveAt, wall: Date.now() - ago * 1000, late: ago > 1 };
    };

    /**
     * A heartbeat came late and no leave is on record: JavaScript did not run for some time. The
     * native side says which of the two it was. The app did not leave the front and the device was
     * not asleep: nothing was away (a busy JavaScript thread is not time away). The app did leave
     * the front and no event came, the device was asleep, or the native side can not say: that
     * time is checked as time away.
     */
    private lateHeartbeat = (leave: Leave, seconds: number, heartbeat: number) => {
        if (!this.present || this.leave || !this.listening || this.lateHeartbeatWitness) return;
        // both clocks can find the same heartbeat late
        if (this.heartbeatJudged === heartbeat) return;
        this.heartbeatJudged = heartbeat;
        if (!HasFrontRecord()) {
            // native code with no such record: the time counts as time away, as before
            this.awayWithNoEvent(leave);
            return;
        }
        const { leavesHandled } = this;
        const seen = this.leavesSeen;
        const seenAsleep = this.asleepSeen;
        this.lateHeartbeatWitness = leave;
        // No time limit: the answer is waited for, however slow (see `frontRecord`). With no answer
        // at all this time is not checked, as before (open point of issue 721).
        GetFrontRecord().then((record) => {
            this.lateHeartbeatWitness = undefined;
            // A leave was handled in between: it took this witness and has its own check. An
            // "active" event alone in between (iOS: after "inactive"; or the event of a leave that
            // was missed) is no such leave: the witness stays, and the answer is judged as usual,
            // with the count from before that event.
            if (leavesHandled !== this.leavesHandled || !this.rawActive) return;
            // The count did not move and the device was not asleep: the app stayed in front. (A
            // device that slept can have a leave that the native side did not handle yet.)
            const stayed = !!record && seen !== undefined && record.leaves === seen;
            if (stayed && this.notAsleepSince(seenAsleep, record?.asleep)) {
                this.logger.warn(`${PAUSE_IN_FRONT} ${Math.max(0, Math.round(seconds))}`);
                return;
            }
            const native = this.nativeLeave(record, seen, seenAsleep);
            if (record) {
                this.leavesSeen = record.leaves;
                this.asleepSeen = record.asleep;
            }
            this.awayWithNoEvent(native ? { at: Promise.resolve(native.at), wall: native.wall } : leave);
        });
    };

    onHeartbeat = () => {
        if (!this.rawActive) return;
        const now = Date.now();
        const before = this.lastSeenInFront;
        const beforeAt = this.lastSeenInFrontAt;
        this.lastSeenInFront = now;
        this.heartbeatCount += 1;
        const heartbeat = this.heartbeatCount;
        // by the elapsed real time: a wall clock that was set back does not hide the gap
        this.readSeenInFront().then((seen) => {
            if (!seen || seen.previous === undefined) return;
            if (seen.realTime - seen.previous > HEARTBEAT_LATE_SECONDS) {
                this.lateHeartbeat(
                    { at: Promise.resolve(seen.previous), wall: before || now },
                    seen.realTime - seen.previous,
                    heartbeat,
                );
            }
        });
        // by the wall clock: it has the parts of a second
        if (before === 0 || (now >= before && now - before <= HEARTBEAT_LATE_MS)) return;
        // A wall clock that went back since the last heartbeat says nothing about the time in
        // between: any doubt is a leave from the last heartbeat, measured by the elapsed real time.
        const awaySeconds = Math.max(0, (now - before) / 1000);
        this.lateHeartbeat(
            {
                at:
                    beforeAt !== undefined
                        ? Promise.resolve(beforeAt)
                        : GetElapsedRealtime()
                              .then((realTime) => realTime - awaySeconds)
                              .catch(() => NaN),
                wall: Math.min(before, now),
            },
            awaySeconds,
            heartbeat,
        );
    };

    /**
     * The app was away and JavaScript got no event of it (see lateHeartbeat): that time is checked
     * as time away.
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
            const seenLeaves = this.leavesSeen;
            const seenAsleep = this.asleepSeen;
            this.rawActive = false;
            this.frontPeriod += 1;
            this.leavesHandled += 1;
            this.lastSeenInFrontAt = undefined;
            this.leavesSeen = undefined;
            this.asleepSeen = undefined;
            this.stopHeartbeat();
            // A leave starts only from "in front since a check that passed". A leave that is still
            // open stays: the return in between was not seen, or its check did not pass.
            if (wasInFront && this.present && !this.leave) {
                const now = Date.now();
                const lastSeen = this.lastSeenInFront;
                // the handler runs late (JavaScript was busy, or the process was suspended)
                const late = lastSeen > 0 && now - lastSeen > HEARTBEAT_LATE_MS;
                // a late heartbeat that still waits for its answer: its witness is the earlier one
                const pending = this.lateHeartbeatWitness;
                // The moment of this leave as the native side saw it. Without it (no such native
                // call, or more leaves than this one since the last return) the last heartbeat is
                // the moment the app was still in front.
                // (with a time limit: with no answer the witnesses below count)
                const native = this.frontRecord().then((record) => this.nativeLeave(record, seenLeaves, seenAsleep));
                this.leave = {
                    // Read at once (not after an await): a resume a moment later waits for this
                    // answer. When the answer is far after the last heartbeat, the handler runs
                    // late.
                    at: Promise.all([GetElapsedRealtime(), native, pending?.at])
                        .then(([realTime, seenByNative, pendingAt]) => {
                            if (seenByNative) return seenByNative.late ? Math.min(realTime, seenByNative.at) : realTime;
                            if (pendingAt !== undefined) return pendingAt;
                            if (seenAt === undefined || realTime - seenAt <= HEARTBEAT_LATE_SECONDS) return realTime;
                            return seenAt;
                        })
                        .catch((error) => {
                            this.logger.error('no time for the leave', error);
                            return NaN;
                        }),
                    wall: Promise.all([native, pending?.wall]).then(([seenByNative, pendingWall]) => {
                        if (seenByNative) return seenByNative.late ? Math.min(now, seenByNative.wall) : now;
                        if (pendingWall !== undefined) return pendingWall;
                        return late ? lastSeen : now;
                    }),
                };
            }
            this.present = false;
            this.inFrontSinceCheck = false;
            this.syncGate();
            if (!this.listening) return;
            this.scheduleCheckWhileAway();
            this.checkFromEvent('background');
        } else if (state === 'active') {
            // "active" with no leave before it, while a late heartbeat waits for its answer: the
            // count of leaves from before that heartbeat stays. The answer, or a leave that comes
            // first, is judged with it (a new count would hide a leave that JavaScript did not see).
            const keepLeavesSeen = this.rawActive && !!this.lateHeartbeatWitness;
            this.rawActive = true;
            this.frontPeriod += 1;
            this.lastSeenInFrontAt = undefined;
            this.startHeartbeat(keepLeavesSeen);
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
    private storeUnlockWitness = (ts: number): Promise<void> =>
        // no answer in time: the same result as a write that failed
        this.withinTheLimit(this.writeUnlockWitness(ts), () => this.logger.warn(UNLOCK_WITNESS_NOT_STORED));

    private writeUnlockWitness = async (ts: number): Promise<void> => {
        // The wall clock of the unlock, read before the first wait: a write that lands late (after
        // the time limit of storeUnlockWitness) stores the moment of the unlock, not a later one.
        const wall = Date.now();
        this.witnessWrites += 1;
        const write = this.witnessWrites;
        try {
            const boot = await GetBootId();
            // the native call is there and gave nothing: this line is the only trace of it
            if (boot === null) this.logger.warn(NO_RUN_IDENTITY_AT_UNLOCK);
            // A later unlock started its own write in the meantime: this one is too old. (Its
            // witness would be the one of another unlock, and the next start would ask the passcode.)
            if (write !== this.witnessWrites) return;
            await Preferences.set(
                Preferences.keys.LAST_UNLOCK_WITNESS,
                JSON.stringify({ at: ts, boot: typeof boot === 'string' ? boot : null, wall }),
            );
        } catch {
            // (the same result for the user: the next start in a new process asks for the passcode)
            this.logger.warn(UNLOCK_WITNESS_NOT_STORED);
        }
    };

    /**
     * The answer of `work`, or the one of `atTheLimit` when `work` has none after
     * NATIVE_ANSWER_LIMIT_MS.
     */
    private withinTheLimit = <T>(work: Promise<T>, atTheLimit: () => T): Promise<T> =>
        new Promise<T>((resolve, reject) => {
            const timer = setTimeout(() => resolve(atTheLimit()), NATIVE_ANSWER_LIMIT_MS);
            work.then(
                (value) => {
                    clearTimeout(timer);
                    resolve(value);
                },
                (error) => {
                    clearTimeout(timer);
                    reject(error);
                },
            );
        });

    /**
     * Can the stored time of the last unlock be compared with the time now?
     */
    private readUnlockRun = (lastUnlocked?: number): Promise<{ unlockRun: UnlockRun; wallSinceUnlock?: number }> =>
        // no answer in time: the stored unlock can not be compared
        this.withinTheLimit(this.compareUnlockRun(lastUnlocked), () => {
            this.logger.warn(STORED_UNLOCK_NO_ANSWER);
            return { unlockRun: 'not-same-run' };
        });

    private compareUnlockRun = async (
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
                if (boot === null) this.logger.warn(NO_RUN_IDENTITY_AT_CHECK);
                // the unlock was stored with an identity and there is none now: not the same run
                if (typeof witness.boot === 'string') return { unlockRun: 'not-same-run' };
                // No identity from the native side at the unlock either (native code from before
                // the call, or a device that gives none): the wall clock of the unlock is the witness.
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
     *
     * One check at a time: the hash of a scheme 2 passcode takes a part of a second (and memory), and each check
     * reads and writes the attempt counter. A call while a check runs is refused with PasscodeCheckBusyError
     * (isPasscodeCheckBusyError): the screens drop it without a message, the answer of the running check comes.
     * @param  {string} passcode clear passcode
     * @returns string hashed passcode
     */
    authenticatePasscode = async (passcode: string): Promise<string> => {
        const running = this.passcodeCheck;
        // A check that has no answer after PASSCODE_CHECK_LIMIT_MS (a native call that never answers) must not
        // keep the passcode entry dead until the app starts again: then a new check may start.
        if (running && Math.abs(Date.now() - running.startedAt) < PASSCODE_CHECK_LIMIT_MS) {
            throw new PasscodeCheckBusyError();
        }
        const check = { startedAt: Date.now() };
        this.passcodeCheck = check;
        try {
            return await this.checkPasscode(passcode);
        } finally {
            if (this.passcodeCheck === check) {
                this.passcodeCheck = undefined;
            }
        }
    };

    private checkPasscode = async (passcode: string): Promise<string> => {
        const coreSettings = CoreRepository.getSettings();
        const realTime = await GetElapsedRealtime();
        const blockTime = await this.getInputBlockTime(coreSettings, realTime);
        if (blockTime) {
            throw new Error(Localize.t('global.tooManyAttempts', { after: blockTime }));
        }

        // The hash is made with the scheme of the stored passcode (its marker; no marker: scheme 1). The attempt
        // counter, the time locks and the wipe rule below are the same for every scheme.
        let hashedPasscode: string;
        try {
            hashedPasscode = await CoreRepository.hashPasscodeWithScheme(passcode, coreSettings.passcodeScheme);
        } catch (error) {
            // The stored passcode is of a scheme that this code can not use: nothing is known about the typed
            // passcode. Not a wrong passcode: no failed attempt, no wipe. (The start of the app stops on the
            // update-needed screen in this state, see Storage.initialize: this is the second guard.)
            if (isPasscodeSchemeNotSupportedError(error)) {
                throw new Error(
                    `${Localize.t('global.updateNeededExplain')} ${Localize.t('global.updateNeededInstallNewest')}`,
                );
            }
            // The hash could not be made: again nothing is known about the typed passcode, no failed attempt.
            if (isPasscodeCheckFailedError(error)) {
                throw new Error(Localize.t('global.passcodeCheckFailed'));
            }
            throw error;
        }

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
            const leftWall = leave ? await leave.wall : undefined;
            // only the case with no leave on record compares with the stored unlock time
            const stored =
                leave || nothingWasAway ? undefined : await this.readUnlockRun(coreSettings.lastUnlockedTimestamp);
            const realTime = await GetElapsedRealtime();
            checkedAt = realTime;
            requiresLock = autoLockRequired({
                now: realTime,
                left: !!leave,
                leftAt,
                awayByWallClock: leftWall !== undefined ? (Date.now() - leftWall) / 1000 : undefined,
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
