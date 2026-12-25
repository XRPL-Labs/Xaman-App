/**
 * Issue 721: the e2e scenario "With lock timeout zero a short pause does not lock" measures nothing when
 * the device makes the pause longer than the limit of 5 s (a slow phone: 5.9 s). The runner measures the
 * pause; the step of the scenario fails with a text of its own only when the pause was too long for certain.
 */
// (the jest set-up of the app replaces fs)
const fs = jest.requireActual('fs');
const path = jest.requireActual('path');

const { MARGIN_SECONDS, pauseBounds, pauseTooLong, pauseText } = require('../../../e2e/helpers/measuredPause');

const E2E = path.join(__dirname, '../../../e2e');
const T = 1700000000000;
// a leave step of `leave` s, `between` s until the return starts, a return step of `back` s
const pause = (leave, between, back) => ({
    leaveStart: T,
    leaveEnd: T + leave * 1000,
    returnStart: T + (leave + between) * 1000,
    returnEnd: T + (leave + between + back) * 1000,
});

describe('the pause that the runner made', () => {
    it('at least: end of the leave step to the start of the return; at most: start to end', () => {
        expect(pauseBounds(pause(1.5, 2, 0.7))).toEqual({ least: 2, most: 4.2 });
    });

    it('a pause that was not measured from its start to its end has no limits', () => {
        expect(pauseBounds(undefined)).toBeUndefined();
        expect(pauseBounds({})).toBeUndefined();
        expect(pauseBounds({ ...pause(1, 1, 1), returnEnd: undefined })).toBeUndefined();
        expect(pauseBounds({ ...pause(1, 1, 1), leaveEnd: NaN })).toBeUndefined();
        // a return with no leave step before it (the moments of an older pause were cleared)
        expect(pauseBounds({ returnStart: T, returnEnd: T + 1000 })).toBeUndefined();
        // moments that are not in their order
        expect(pauseBounds({ ...pause(1, 1, 1), returnStart: T })).toBeUndefined();
    });

    it('a fast device: "0 seconds" between the steps is not too long for the limit of 5 s', () => {
        expect(pauseTooLong(pauseBounds(pause(1, 0.4, 1)), 5)).toBe(false);
    });

    it('the slow phone of the record (5.9 s away): too long, the scenario measured nothing', () => {
        const bounds = pauseBounds(pause(1.2, 5.9, 1.4));
        expect(pauseTooLong(bounds, 5)).toBe(true);
        expect(pauseText(bounds)).toBe(
            'the app was away for 5.9 s at least and 8.5 s at most, by the clock of the runner',
        );
    });

    it('only the least time decides: a long leave step or return step alone is no proof', () => {
        // at most 9 s, at least 1 s: the app can have been away for 1 s only
        expect(pauseTooLong(pauseBounds(pause(4, 1, 4)), 5)).toBe(false);
    });

    it('a least time at the limit, or inside the margin above it, is no proof', () => {
        expect(pauseTooLong(pauseBounds(pause(1, 5, 1)), 5)).toBe(false);
        expect(pauseTooLong(pauseBounds(pause(1, 5 + MARGIN_SECONDS, 1)), 5)).toBe(false);
        expect(pauseTooLong(pauseBounds(pause(1, 5 + MARGIN_SECONDS + 0.1, 1)), 5)).toBe(true);
    });

    it('no measure is never "too long" (the step then passes, as before)', () => {
        expect(pauseTooLong(undefined, 5)).toBe(false);
        expect(pauseText(undefined)).toBe('the pause was not measured');
    });
});

describe('the scenario and its steps use the measure', () => {
    const feature = fs.readFileSync(path.join(E2E, '05_auth.feature'), 'utf8');
    const steps = fs.readFileSync(path.join(E2E, 'step_definitions/detox.js'), 'utf8');

    it('"With lock timeout zero a short pause does not lock" checks the pause before it looks for the lock', () => {
        const start = feature.indexOf('Scenario: With lock timeout zero a short pause does not lock');
        expect(start).toBeGreaterThan(-1);
        const scenario = feature.slice(start, feature.indexOf('Scenario:', start + 10));
        const lines = scenario.split('\n').map((line) => line.trim()).filter(Boolean);
        const back = lines.indexOf('Then I wait 0 sec and then bring the app to foreground');
        expect(back).toBeGreaterThan(-1);
        // the limit of "0 seconds" (ZERO_SECONDS_AWAY_LIMIT)
        expect(lines[back + 1]).toBe('Given the pause was not longer than 5 sec for certain');
        expect(lines[back + 2]).toBe('Then the app should stay unlocked for 6 sec');
    });

    it('the step is defined, and the leave and return steps keep their moments', () => {
        expect(steps).toContain('Then(\'the pause was not longer than {int} sec for certain\'');
        ['leaveStart', 'leaveEnd', 'returnStart', 'returnEnd'].forEach((moment) => {
            expect(steps).toContain(`lastPause.${moment} = Date.now()`);
        });
    });
});
