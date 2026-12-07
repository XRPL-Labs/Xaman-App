/* eslint-disable no-await-in-loop */
// Settings > Advanced > Developer settings (issue 745): the fast taps on the version, the question of
// "Clear resolver cache", and the rows of "Feature tests".
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { Given, Then } = require('@cucumber/cucumber');
const { element, by, waitFor, device } = require('detox');

const { androidSerial } = require('../helpers/androidSerial');
const {
    androidHasTestId,
    androidLayoutByTestId,
    androidDumpIncludes,
    clickAndroidLabel,
    clickByTestId,
    tapByTestIdIfPresent,
    waitUntilAndroidText,
} = require('../helpers/tapById');

// The app counts a tap for the same series when it comes less than MAX_PRESS_GAP_MS after the tap before it.
// The limit is read from the app, so that the steps and the app never have two values.
const DETECTOR = path.join(__dirname, '../../src/components/General/MultiPressDetector/MultiPressDetector.tsx');
const appGapLimit = /MAX_PRESS_GAP_MS = (\d+);/.exec(fs.readFileSync(DETECTOR, 'utf8'));
assert.ok(appGapLimit, `no MAX_PRESS_GAP_MS in ${DETECTOR}`);
const APP_GAP_MS = Number(appGapLimit[1]);
// The times between the taps are measured on the device, the app measures them in JavaScript: the two differ
// by some milliseconds. A series is fast for sure, slow for sure, or between the two (not known).
const GAP_MARGIN_MS = 100;
const SURE_FAST_MS = APP_GAP_MS - GAP_MARGIN_MS;
const SURE_SLOW_MS = APP_GAP_MS + GAP_MARGIN_MS;
const SCROLL = 'developer-settings-scroll';

const isAndroid = () => device.getPlatform() === 'android';
const sleep = (ms) =>
    new Promise((resolve) => {
        setTimeout(resolve, ms);
    });

const adbShell = (script, timeout = 20000) =>
    execFileSync('adb', ['-s', androidSerial(), 'shell', script], { encoding: 'utf8', timeout });

// Android: all taps of the series in one shell on the device (a new `adb` process for each tap is too slow),
// with the time of the device after each tap. Gives the longest time between two taps.
const androidFastTaps = async (testId, times) => {
    const layout = await androidLayoutByTestId(testId);
    assert.ok(layout, `the screen has no '${testId}'`);
    const { bounds } = layout;
    const x = Math.round((bounds.x1 + bounds.x2) / 2);
    const y = Math.round((bounds.y1 + bounds.y2) / 2);
    const out = adbShell(`i=0; while [ $i -lt ${times} ]; do input tap ${x} ${y}; date +%s%N; i=$((i+1)); done`);
    const stamps = out
        .split(/\s+/)
        .filter((value) => /^\d{16,}$/.test(value))
        .map((value) => Number(BigInt(value) / 1000000n));
    assert.equal(stamps.length, times, `the device gave ${stamps.length} tap times for ${times} taps: ${out}`);
    let longest = 0;
    for (let i = 1; i < stamps.length; i += 1) {
        longest = Math.max(longest, stamps[i] - stamps[i - 1]);
    }
    return longest;
};

const has = async (testId, timeoutMs = 500) => {
    if (isAndroid()) {
        return androidHasTestId(testId);
    }
    try {
        await waitFor(element(by.id(testId))).toExist().withTimeout(timeoutMs);
        return true;
    } catch (e) {
        return false;
    }
};

// A series of taps that is one series for the app for sure (Android: no more than SURE_FAST_MS between two
// taps). When the device was slower, the series proves nothing and is made again after a pause: a pause starts
// a new count in the app, so taps of two series never add up.
// A slower series can still be one series for the app (up to the limit of the app). When the screen changed
// after such a series, the step ends: the next step of the scenario says if that screen is right. Only a
// series that was slow for sure must not change the screen.
Then('I tap {int} times fast on {string}', { timeout: 90 * 1000 }, async (times, testId) => {
    if (!isAndroid()) {
        // Detox sends the taps of a multi tap one after the other with no wait between them
        await element(by.id(testId)).multiTap(times);
        return;
    }
    const gaps = [];
    for (let attempt = 0; attempt < 5; attempt += 1) {
        const longest = await androidFastTaps(testId, times);
        gaps.push(longest);
        if (longest <= SURE_FAST_MS) {
            return;
        }
        // not a fast series for sure: wait until the app starts a new count
        await sleep(APP_GAP_MS + 1000);
        if (!(await androidHasTestId(testId))) {
            if (longest < SURE_SLOW_MS) {
                // the app took the taps as one series, and that can be right
                return;
            }
            throw new Error(
                `'${testId}' went away after taps with ${longest} ms between two of them: ` +
                    `the app counts only taps with less than ${APP_GAP_MS} ms between them`,
            );
        }
    }
    throw new Error(`the device was too slow for ${times} fast taps: longest times between two taps ${gaps} ms`);
});

Given('{string} should not come in {int} sec', { timeout: 120 * 1000 }, async (testId, seconds) => {
    const deadline = Date.now() + seconds * 1000;
    do {
        assert.ok(!(await has(testId, 300)), `'${testId}' came on the screen`);
        await sleep(300);
    } while (Date.now() < deadline);
});

Given('the question of the developer panel should say {string}', { timeout: 60 * 1000 }, async (text) => {
    if (isAndroid()) {
        await waitUntilAndroidText(text, 15000);
        return;
    }
    await waitFor(element(by.label(text)).atIndex(0))
        .toExist()
        .withTimeout(15000);
});

// A button of the dialog, by its text. On Android the dialog is a window of its own: the button is in the
// UI dump with its text (some Android versions show it in capitals).
Then('I answer the question of the developer panel with {string}', { timeout: 60 * 1000 }, async (label) => {
    if (isAndroid()) {
        const deadline = Date.now() + 15000;
        do {
            if ((await clickAndroidLabel(label)) || (await clickAndroidLabel(label.toUpperCase()))) {
                return;
            }
            await sleep(500);
        } while (Date.now() < deadline);
        throw new Error(`the dialog has no button "${label}"`);
    }
    await element(by.label(label).and(by.type('_UIAlertControllerActionView'))).tap();
});

// A row of the panel can be below the screen on a small phone or with a large font.
Then('I bring the row {string} of the developer panel on screen', { timeout: 60 * 1000 }, async (testId) => {
    if (isAndroid()) {
        // the UI dump has only what is on the screen: move the list up, inside the place of the list
        for (let i = 0; i < 6 && !(await androidHasTestId(testId)); i += 1) {
            const list = await androidLayoutByTestId(SCROLL);
            assert.ok(list, `the screen has no '${SCROLL}'`);
            const { x1, x2, y1, y2 } = list.bounds;
            const x = Math.round((x1 + x2) / 2);
            const from = Math.round(y1 + (y2 - y1) * 0.7);
            const to = Math.round(y1 + (y2 - y1) * 0.35);
            adbShell(`input swipe ${x} ${from} ${x} ${to} 300`);
            await sleep(600);
        }
        assert.ok(await androidHasTestId(testId), `the panel has no row '${testId}'`);
        assert.ok(await androidDumpIncludes(testId));
        return;
    }
    await waitFor(element(by.id(testId)))
        .toBeVisible()
        .whileElement(by.id(SCROLL))
        .scroll(120, 'down');
});

// Settings > Advanced: the switch of developer mode, from on to off. With the app on a test network the app
// asks first, because it then goes to the main network of that ledger: the step answers "Continue".
Then('I turn developer mode off', { timeout: 90 * 1000 }, async () => {
    await clickByTestId('developer-mode-switch');
    await tapByTestIdIfPresent('developer-mode-off-alert-continue-button', 4000);
    // the question is gone and the screen of the switch is back
    const deadline = Date.now() + 20000;
    while (Date.now() < deadline) {
        if (!(await has('developer-mode-off-alert-continue-button')) && (await has('advanced-settings-screen'))) {
            return;
        }
        await sleep(500);
    }
    throw new Error('Settings > Advanced did not come back after developer mode was turned off');
});

// The version can be selected (to copy it). On Android, fast taps on it can select the text, and the bar of
// the system with "Copy" and "Share" then stays over the app: a later tap of the scenario can land on that
// bar. A tap on the title of the screen (next to the back button, no control there) ends the selection.
Then('I close a text selection on {string}', { timeout: 60 * 1000 }, async (screenTestId) => {
    if (!isAndroid()) {
        return;
    }
    const screen = await androidLayoutByTestId(screenTestId);
    const back = await androidLayoutByTestId('back-button');
    assert.ok(screen && back, `the screen has no '${screenTestId}' with a back button`);
    const x = Math.round((screen.bounds.x1 + screen.bounds.x2) / 2);
    const y = Math.round((back.bounds.y1 + back.bounds.y2) / 2);
    adbShell(`input tap ${x} ${y}`);
    await sleep(700);
    assert.ok(await androidHasTestId(screenTestId), `'${screenTestId}' went away after a tap on its title`);
});
