/**
 * The auto lock rule (issue 660).
 *
 * The app asks for the passcode at a return only when it was away (not in front) for longer than
 * the auto lock time of the Settings. A pause that is shorter does not lock: a system permission
 * question, the share sheet, the pause that Android makes by itself after a card session. The
 * value "0 seconds" of the Settings locks after 5 s away.
 *
 * Every time is the elapsed real time of the device in seconds (`GetElapsedRealtime`): it counts
 * from the start of the phone, also while the phone sleeps, and the user can not set it.
 *
 * Three cases:
 * - A leave is on record (this process saw the app leave the front): the time away counts from
 *   that moment.
 * - The app is in front without a break since a check that passed: nothing was away, no lock.
 * - Every other case (a new process, a return that nobody saw start): the time counts from the
 *   last unlock, which is stored. The app was unlocked and in front at that moment, so the time
 *   away is never longer than this time. This is the rule from before issue 660. The stored time
 *   counts only when it is of this run of the device (`unlockRun`).
 *
 * Any doubt locks: a time that is missing, zero or not valid, a clock that went back (the phone
 * started again), a setting that is not valid.
 *
 * The wall clock is a second witness for a leave on record: when it shows a longer time away than
 * the elapsed real time (the answer for the moment of the leave came late), the longer time counts.
 */

/* Constants ==================================================================== */
// "0 seconds" (owner, 2026-12-04): the app locks when it was away for more than this time. A
// pause that the system makes (a permission question, the share sheet, the 0.15 s after a card
// session on Android) is shorter and does not lock.
export const ZERO_SECONDS_AWAY_LIMIT = 5;
// The wall clock as the witness for the stored unlock time (only when the native code of this
// build has no identity for the run of the device): the two clocks must agree within this time.
export const WALL_CLOCK_TOLERANCE_SECONDS = 10;

/* Types ==================================================================== */
/**
 * Can the stored time of the last unlock be compared with the time now? Both are the elapsed real
 * time, which starts again with each start of the device.
 * - 'same-run': the identity of the run that was stored with the unlock is the one of now;
 * - 'not-same-run': another identity, none stored, not the one of this unlock, or none readable;
 * - 'no-identity': the native side gives no identity (a build with no such call, or a device that
 *   gives none); the wall clock of the unlock is the witness.
 */
export type UnlockRun = 'same-run' | 'not-same-run' | 'no-identity';

export interface AutoLockFacts {
    // elapsed real time now, seconds
    now: number;
    // a leave is on record: the app left the front and no check passed since
    left: boolean;
    // elapsed real time at that leave, seconds (only read when `left`)
    leftAt?: number;
    // the time away by the wall clock, seconds (only read when `left`). A second witness: the
    // user can set this clock, so it can only make the time away longer, never shorter.
    awayByWallClock?: number;
    // elapsed real time at the last unlock, seconds (stored in the core settings)
    lastUnlocked?: number;
    // with no leave on record: can `lastUnlocked` be compared with `now`? Not given = no.
    unlockRun?: UnlockRun;
    // the time since the last unlock by the wall clock, seconds (only read for 'no-identity')
    wallSinceUnlock?: number;
    // the auto lock time of the Settings, minutes; 0 = "0 seconds"
    minutesAutoLock: number;
    // no leave is on record because the app is in front without a break since a check that passed
    // or an authentication: there is no time away to judge (only the values must be valid)
    nothingWasAway?: boolean;
}

/* Helpers ==================================================================== */
const validTime = (value: unknown): value is number =>
    typeof value === 'number' && Number.isFinite(value) && value > 0;

/* Rule ==================================================================== */
export const autoLockRequired = (facts: AutoLockFacts): boolean => {
    const { now, left, leftAt, awayByWallClock, lastUnlocked, minutesAutoLock, nothingWasAway } = facts;
    const { unlockRun, wallSinceUnlock } = facts;

    if (typeof minutesAutoLock !== 'number' || !Number.isFinite(minutesAutoLock) || minutesAutoLock < 0) {
        return true;
    }
    if (typeof now !== 'number' || !Number.isFinite(now) || now < 0) {
        return true;
    }

    // The stored time of the last unlock must be valid in every case: the app is unlocked, so an
    // unlock was stored, in this run of the phone (not after now).
    if (!validTime(lastUnlocked) || now < lastUnlocked) return true;

    if (nothingWasAway && !left) return false;

    const from = left ? leftAt : lastUnlocked;
    if (!validTime(from)) return true;
    // the clock went back: the phone started again
    if (now < from) return true;

    let away = now - from;
    if (left && typeof awayByWallClock === 'number' && Number.isFinite(awayByWallClock) && awayByWallClock > away) {
        away = awayByWallClock;
    }

    // "0 seconds" with a leave on record: 5 s away. With no leave on record it is 0, as before: a
    // new process locks when any time passed since the last unlock.
    const limit = left && minutesAutoLock === 0 ? ZERO_SECONDS_AWAY_LIMIT : minutesAutoLock * 60;

    if (!left) {
        // The stored unlock time and the time now must be of one run of the device.
        if (unlockRun === 'no-identity') {
            // the wall clock is the second witness: it must show the same time since the unlock
            if (typeof wallSinceUnlock !== 'number' || !Number.isFinite(wallSinceUnlock)) return true;
            if (wallSinceUnlock < 0 || wallSinceUnlock > limit) return true;
            if (Math.abs(wallSinceUnlock - away) > WALL_CLOCK_TOLERANCE_SECONDS) return true;
        } else if (unlockRun !== 'same-run') {
            return true;
        }
    }

    return away > limit;
};
