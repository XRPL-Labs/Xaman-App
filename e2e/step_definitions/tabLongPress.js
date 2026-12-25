// The two long presses on the tab bar (issue 672): a long press on the Home tab opens the account
// switcher, a long press on the centre tab opens the scanner. A tap keeps what it did.
// Nothing here can sign or send: the steps open and close a sheet and the scanner.
const { execFileSync } = require('child_process');
const { Given, Then } = require('@cucumber/cucumber');
const { element, by, waitFor, device } = require('detox');

const { androidSerial } = require('../helpers/androidSerial');
const { androidHasTestId, androidDumpIncludes, androidLongPressTestId, clickByTestId } = require('../helpers/tapById');
const { takeNamedScreenshot } = require('../helpers/artifacts');

const LONG_PRESS_MS = 1000;
// what the scanner shows depends on the camera permission of the device
const SCANNER_VIEWS = [
    'scan-modal',
    'scan-camera-permission-view',
    'scan-camera-unavailable-view',
    'scan-loading-view',
];
const SCANNER_CLOSE_BUTTONS = [
    'scan-close-button',
    'scan-permission-close-button',
    'scan-camera-unavailable-close-button',
];

const isAndroid = () => device.getPlatform() === 'android';
const sleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

const has = async (testId, timeoutMs = 1000) => {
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

// The first of these ids that is on the screen, within the time.
const firstOf = async (testIds, timeoutMs) => {
    const deadline = Date.now() + timeoutMs;
    do {
        for (const testId of testIds) {
            if (await has(testId, 300)) {
                return testId;
            }
        }
        await sleep(300);
    } while (Date.now() < deadline);
    return undefined;
};

const waitUntilGone = async (testIds, timeoutMs, what) => {
    const deadline = Date.now() + timeoutMs;
    do {
        let shown = false;
        for (const testId of testIds) {
            shown = shown || (await has(testId, 300));
        }
        if (!shown) {
            return;
        }
        await sleep(300);
    } while (Date.now() < deadline);
    throw new Error(`${what} is still on the screen`);
};

// Android: a tab is in the hierarchy with its description ("Home, tab, 1 out of 5"), not with its test ID. The
// centre tab has no text: its description starts with its name for screen readers.
const androidTab = async (tabId) => {
    if (tabId !== 'tab-Actions') {
        return tabId;
    }
    const selected = await androidDumpIncludes('content-desc="selected, Xaman, tab, 3 out of 5"');
    return selected ? 'selected, Xaman, tab, 3 out of 5' : 'Xaman, tab, 3 out of 5';
};

const pressAndroidBack = () => {
    execFileSync('adb', ['-s', androidSerial(), 'shell', 'input', 'keyevent', '4'], { timeout: 4000 });
};

Then('I long press the tab {string}', async (tabId) => {
    if (isAndroid()) {
        await androidLongPressTestId(await androidTab(tabId), LONG_PRESS_MS);
        return;
    }
    await waitFor(element(by.id(tabId))).toExist().withTimeout(10000);
    try {
        await element(by.id(tabId)).longPress(LONG_PRESS_MS);
    } catch (refusal) {
        // iOS 26 and later: the glass lens of the selected tab lies over its button, and a finger lands on
        // the lens (see tapSelectedTab in detox.js). Only for the tab that is selected.
        try {
            await waitFor(element(by.id(tabId).and(by.traits(['selected'])))).toExist().withTimeout(1000);
        } catch (e) {
            throw refusal;
        }
        await element(by.type('_UILiquidLensView')).longPress(LONG_PRESS_MS);
    }
});

Then('I tap the tab {string}', async (tabId) => {
    if (isAndroid()) {
        // the tab listener of the app drops a second press inside 300 ms
        await sleep(450);
        await clickByTestId(await androidTab(tabId));
        return;
    }
    await waitFor(element(by.id(tabId))).toExist().withTimeout(10000);
    await element(by.id(tabId)).tap();
});

Given('the account switcher is open', async () => {
    if (!(await firstOf(['switch-account-overlay'], 10000))) {
        throw new Error('the account switcher did not open');
    }
    await takeNamedScreenshot('tab-long-press-home-account-switcher');
});

Then('I close the account switcher', async () => {
    if (isAndroid()) {
        pressAndroidBack();
    } else {
        // the dimmed area above the sheet closes it
        await element(by.id('switch-account-overlay')).tap({ x: 20, y: 60 });
    }
    await waitUntilGone(['switch-account-overlay'], 10000, 'the account switcher');
});

Given('the scanner is open, not the actions sheet', async () => {
    if (process.env.E2E_IOS_DEVICE) {
        // A real iPhone asks for the camera when the scanner opens for the first time, and the scanner shows
        // nothing of its own until there is an answer. The phone driver answers such a question, as it does
        // at an app start.
        // eslint-disable-next-line global-require
        await require('detox').answerSystemQuestions(3000);
    }
    const view = await firstOf(SCANNER_VIEWS, 15000);
    if (!view) {
        const actions = await has('home-actions-overlay');
        throw new Error(actions ? 'the actions sheet opened, not the scanner' : 'the scanner did not open');
    }
    if (await has('home-actions-overlay')) {
        throw new Error('the actions sheet is open together with the scanner');
    }
    await takeNamedScreenshot('tab-long-press-centre-scanner');
});

// The scanner is not paused: the paused view (the scanner is not on the screen, or the app is locked) is not
// there, and a camera part is: the preview, or the "no camera" view with its retry button. So this step
// proves that the scanner is in use again. It does not prove a live picture: on a machine with no camera
// the "no camera" view passes, and a camera that fails passes. A live picture is checked by hand on a phone.
Given('the scanner is not paused', async () => {
    const parts = ['scan-camera-preview', 'scan-camera-retry-button', 'scan-camera-unavailable-view'];
    const on = await firstOf(parts, 15000);
    if (!on) {
        throw new Error('the scanner shows no camera part');
    }
    // the paused view goes a moment after an unlock
    await waitUntilGone(['scan-camera-paused-view'], 10000, 'the paused view of the scanner');
});

Then('I close the scanner', async () => {
    const button = await firstOf(SCANNER_CLOSE_BUTTONS, 15000);
    if (!button) {
        throw new Error('the scanner has no close button on the screen');
    }
    if (isAndroid()) {
        pressAndroidBack();
    } else {
        await element(by.id(button)).tap();
    }
    await waitUntilGone(SCANNER_VIEWS, 15000, 'the scanner');
});

Then('I close the actions sheet', async () => {
    if (isAndroid()) {
        pressAndroidBack();
    } else {
        await element(by.id('home-actions-overlay')).tap({ x: 20, y: 60 });
    }
    await waitUntilGone(['home-actions-overlay'], 10000, 'the actions sheet');
});
