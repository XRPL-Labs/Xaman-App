import { autoLockRequired, WALL_CLOCK_TOLERANCE_SECONDS, ZERO_SECONDS_AWAY_LIMIT } from '../autoLock';

// every value that Settings > Security > Auto lock offers, minutes ("0 seconds" has its own tests)
const SETTINGS_VALUES = [1, 5, 10, 15, 30, 60, 240, 480, 1440, 10080];

describe('auto lock rule (issue 660)', () => {
    describe('a leave is on record: the time away decides', () => {
        it.each(SETTINGS_VALUES)('auto lock %s min: away for exactly that time does not lock, 1 s more locks', (m) => {
            const leftAt = 5000;
            const base = { left: true, leftAt, lastUnlocked: 1, minutesAutoLock: m };
            expect(autoLockRequired({ ...base, now: leftAt })).toBe(false);
            expect(autoLockRequired({ ...base, now: leftAt + 1 })).toBe(false);
            expect(autoLockRequired({ ...base, now: leftAt + m * 60 })).toBe(false);
            expect(autoLockRequired({ ...base, now: leftAt + m * 60 + 1 })).toBe(true);
        });

        it.each(SETTINGS_VALUES)('auto lock %s min: the time since the last unlock does not count', (m) => {
            // unlocked long ago (ten times the auto lock time), then a pause of 1 s
            const lastUnlocked = 100;
            const leftAt = lastUnlocked + m * 600;
            expect(autoLockRequired({ now: leftAt + 1, left: true, leftAt, lastUnlocked, minutesAutoLock: m })).toBe(
                false,
            );
        });

        // audit L2: any doubt locks, also about a value that this case does not measure with
        it.each([0, undefined, null, NaN, Infinity, -1, '4000'])(
            'a stored unlock time of %p locks, also at a short pause',
            (lastUnlocked) => {
                const base = { now: 5001, left: true, leftAt: 5000, minutesAutoLock: 1 };
                expect(autoLockRequired({ ...base, lastUnlocked: lastUnlocked as any })).toBe(true);
            },
        );

        it('a stored unlock time after now (another run of the phone) locks', () => {
            const base = { now: 5001, left: true, leftAt: 5000, minutesAutoLock: 1 };
            expect(autoLockRequired({ ...base, lastUnlocked: 9000 })).toBe(true);
            expect(autoLockRequired({ ...base, lastUnlocked: 5001 })).toBe(false);
        });

        it.each([undefined, null, NaN, Infinity, -Infinity, 0, -1, '5000', {}])(
            'a time of the leave that is %p locks',
            (leftAt) => {
                expect(
                    autoLockRequired({
                        now: 5001,
                        left: true,
                        leftAt: leftAt as any,
                        lastUnlocked: 5000,
                        minutesAutoLock: 10080,
                    }),
                ).toBe(true);
            },
        );

        it('a clock that went back locks', () => {
            const facts = { now: 40, left: true, leftAt: 5000, lastUnlocked: 30, minutesAutoLock: 10080 };
            expect(autoLockRequired(facts)).toBe(true);
        });

        describe('the wall clock as the second witness', () => {
            const base = { now: 5000, left: true, leftAt: 5000, lastUnlocked: 1, minutesAutoLock: 1 };

            it('a longer time away by the wall clock counts', () => {
                expect(autoLockRequired({ ...base, awayByWallClock: 60 })).toBe(false);
                expect(autoLockRequired({ ...base, awayByWallClock: 60.5 })).toBe(true);
                expect(autoLockRequired({ ...base, awayByWallClock: 3600 })).toBe(true);
            });

            it.each([-3600, -0.2, 0, 0.15, NaN, undefined, Infinity])(
                'a wall clock time away of %p never makes the time away shorter',
                (awayByWallClock) => {
                    // 61 s away by the elapsed real time: locks, whatever the wall clock says
                    expect(autoLockRequired({ ...base, now: 5061, awayByWallClock })).toBe(true);
                },
            );

            it.each([-3600, -0.2, 0, 0.15, NaN, undefined])(
                'a wall clock time away of %p does not lock a short pause',
                (awayByWallClock) => {
                    expect(autoLockRequired({ ...base, now: 5001, awayByWallClock })).toBe(false);
                },
            );

            it('is not read without a leave on record', () => {
                expect(
                    autoLockRequired({
                        now: 5000,
                        left: false,
                        lastUnlocked: 4990,
                        minutesAutoLock: 1,
                        awayByWallClock: 3600,
                        unlockRun: 'same-run',
                    }),
                ).toBe(false);
            });
        });
    });

    describe('no leave on record (a new process): the time since the last unlock decides, as before', () => {
        it.each(SETTINGS_VALUES)('auto lock %s min: inside the time no lock, 1 s over it locks', (m) => {
            const base = { left: false, lastUnlocked: 700, minutesAutoLock: m, unlockRun: 'same-run' as const };
            expect(autoLockRequired({ ...base, now: 700 })).toBe(false);
            expect(autoLockRequired({ ...base, now: 700 + m * 60 })).toBe(false);
            expect(autoLockRequired({ ...base, now: 700 + m * 60 + 1 })).toBe(true);
        });

        it.each([undefined, null, NaN, Infinity, 0, -1, '700'])('a stored time of %p locks', (lastUnlocked) => {
            expect(
                autoLockRequired({
                    now: 701,
                    left: false,
                    lastUnlocked: lastUnlocked as any,
                    minutesAutoLock: 10080,
                    unlockRun: 'same-run',
                }),
            ).toBe(true);
        });

        it('a clock that went back (the phone started again) locks', () => {
            const run = 'same-run' as const;
            const facts = { now: 12, left: false, lastUnlocked: 700, minutesAutoLock: 10080, unlockRun: run };
            expect(autoLockRequired(facts)).toBe(true);
        });

        it('a time of a leave is not read: only the stored unlock time counts', () => {
            expect(
                autoLockRequired({
                    now: 5000,
                    left: false,
                    leftAt: 4999,
                    lastUnlocked: 700,
                    minutesAutoLock: 1,
                    unlockRun: 'same-run',
                }),
            ).toBe(true);
        });

        it('"0 seconds": locks 1 s after the unlock, as before', () => {
            const base = { left: false, lastUnlocked: 700, minutesAutoLock: 0, unlockRun: 'same-run' as const };
            expect(autoLockRequired({ ...base, now: 701 })).toBe(true);
            expect(autoLockRequired({ ...base, now: 700 })).toBe(false);
        });
    });

    describe('no leave on record: the stored unlock time must be of this run of the device', () => {
        // 30 s since the unlock by the elapsed real time, auto lock 1 minute: inside the time
        const base = { now: 730, left: false, lastUnlocked: 700, minutesAutoLock: 1 };

        it('the same run: the time since the unlock decides', () => {
            expect(autoLockRequired({ ...base, unlockRun: 'same-run' })).toBe(false);
            expect(autoLockRequired({ ...base, now: 761, unlockRun: 'same-run' })).toBe(true);
        });

        it.each(['not-same-run', undefined, null, 'other', true])('a run that is %p locks', (unlockRun) => {
            expect(autoLockRequired({ ...base, unlockRun: unlockRun as any })).toBe(true);
            expect(autoLockRequired({ ...base, minutesAutoLock: 10080, unlockRun: unlockRun as any })).toBe(true);
        });

        describe('no identity of the run (native code from before): the wall clock is the witness', () => {
            const none = { ...base, unlockRun: 'no-identity' as const };

            it('the tolerance is 10 s', () => {
                expect(WALL_CLOCK_TOLERANCE_SECONDS).toBe(10);
            });

            it('the wall clock shows the same time since the unlock: the time decides', () => {
                expect(autoLockRequired({ ...none, wallSinceUnlock: 30 })).toBe(false);
                expect(autoLockRequired({ ...none, wallSinceUnlock: 21 })).toBe(false);
                expect(autoLockRequired({ ...none, wallSinceUnlock: 39.9 })).toBe(false);
                expect(autoLockRequired({ ...none, now: 761, wallSinceUnlock: 61 })).toBe(true);
            });

            it.each([undefined, null, NaN, Infinity, '30'])('a wall clock time of %p locks', (wallSinceUnlock) => {
                expect(autoLockRequired({ ...none, wallSinceUnlock: wallSinceUnlock as any })).toBe(true);
            });

            it('a wall clock that is before the unlock locks', () => {
                expect(autoLockRequired({ ...none, wallSinceUnlock: -1 })).toBe(true);
            });

            it('a wall clock time over the auto lock time locks, whatever the elapsed real time says', () => {
                expect(autoLockRequired({ ...none, wallSinceUnlock: 61 })).toBe(true);
                expect(autoLockRequired({ ...none, wallSinceUnlock: 86400 })).toBe(true);
            });

            it('two clocks that do not agree lock', () => {
                expect(autoLockRequired({ ...none, wallSinceUnlock: 41 })).toBe(true);
                expect(autoLockRequired({ ...none, wallSinceUnlock: 19 })).toBe(true);
                expect(autoLockRequired({ ...none, minutesAutoLock: 10080, wallSinceUnlock: 3600 })).toBe(true);
            });

            it('"0 seconds": any time by the wall clock locks', () => {
                expect(autoLockRequired({ ...none, now: 700, minutesAutoLock: 0, wallSinceUnlock: 0 })).toBe(false);
                expect(autoLockRequired({ ...none, now: 700, minutesAutoLock: 0, wallSinceUnlock: 0.5 })).toBe(true);
            });
        });

        it('with a leave on record, or in front since a check that passed, the run is not asked', () => {
            const left = { now: 5001, left: true, leftAt: 5000, lastUnlocked: 700, minutesAutoLock: 1 };
            expect(autoLockRequired({ ...left, unlockRun: 'not-same-run' })).toBe(false);
            expect(autoLockRequired({ ...left })).toBe(false);
            const front = { now: 9000, left: false, lastUnlocked: 700, minutesAutoLock: 1, nothingWasAway: true };
            expect(autoLockRequired({ ...front, unlockRun: 'not-same-run' })).toBe(false);
        });
    });

    describe('"0 seconds": the app locks after more than 5 s away', () => {
        const base = { left: true, leftAt: 5000, lastUnlocked: 1, minutesAutoLock: 0 };

        it('the limit is 5 s', () => {
            expect(ZERO_SECONDS_AWAY_LIMIT).toBe(5);
        });

        it.each([0, 1, 4, 5])('away for %s s does not lock', (seconds) => {
            expect(autoLockRequired({ ...base, now: 5000 + seconds })).toBe(false);
        });

        it.each([6, 15, 3600])('away for %s s locks', (seconds) => {
            expect(autoLockRequired({ ...base, now: 5000 + seconds })).toBe(true);
        });

        it('the wall clock gives the part of a second: 4.9 s does not lock, 5.2 s locks', () => {
            // the elapsed real time has whole seconds
            expect(autoLockRequired({ ...base, now: 5005, awayByWallClock: 4.9 })).toBe(false);
            expect(autoLockRequired({ ...base, now: 5005, awayByWallClock: 5.2 })).toBe(true);
            expect(autoLockRequired({ ...base, now: 5000, awayByWallClock: 5.2 })).toBe(true);
        });

        it('any doubt locks here too', () => {
            expect(autoLockRequired({ ...base, now: 4999 })).toBe(true);
            expect(autoLockRequired({ ...base, now: 5000, leftAt: NaN })).toBe(true);
            expect(autoLockRequired({ ...base, now: 5000, leftAt: 0 })).toBe(true);
        });

        it('the time since the last unlock does not count', () => {
            expect(autoLockRequired({ ...base, lastUnlocked: 5000, now: 5000 })).toBe(false);
            expect(autoLockRequired({ ...base, lastUnlocked: 100, now: 5001 })).toBe(false);
        });
    });

    describe('in front without a break since a check that passed: nothing was away', () => {
        const base = { now: 9000, left: false, lastUnlocked: 700, minutesAutoLock: 1, nothingWasAway: true };

        it('no lock, however long ago the last unlock was', () => {
            expect(autoLockRequired(base)).toBe(false);
            expect(autoLockRequired({ ...base, minutesAutoLock: 0 })).toBe(false);
        });

        it('a leave on record is still measured', () => {
            expect(autoLockRequired({ ...base, left: true, leftAt: 8000 })).toBe(true);
            expect(autoLockRequired({ ...base, left: true, leftAt: 8990 })).toBe(false);
        });

        it.each([0, undefined, null, NaN, -1, 9001])('a stored unlock time of %p still locks', (lastUnlocked) => {
            expect(autoLockRequired({ ...base, lastUnlocked: lastUnlocked as any })).toBe(true);
        });

        it.each([undefined, NaN, -1, '1'])('an auto lock setting of %p still locks', (minutesAutoLock) => {
            expect(autoLockRequired({ ...base, minutesAutoLock: minutesAutoLock as any })).toBe(true);
        });
    });

    describe('values that are not valid lock', () => {
        it.each([undefined, null, NaN, Infinity, -1, '1', {}])('an auto lock time of %p', (minutesAutoLock) => {
            const base = { now: 5000, leftAt: 5000, lastUnlocked: 5000, minutesAutoLock: minutesAutoLock as any };
            expect(autoLockRequired({ ...base, left: true })).toBe(true);
            expect(autoLockRequired({ ...base, left: false })).toBe(true);
        });

        it.each([undefined, null, NaN, Infinity, -1, '5000'])('a time now of %p', (now) => {
            const base = { now: now as any, leftAt: 5000, lastUnlocked: 5000, minutesAutoLock: 10080 };
            expect(autoLockRequired({ ...base, left: true })).toBe(true);
            expect(autoLockRequired({ ...base, left: false })).toBe(true);
        });
    });
});
