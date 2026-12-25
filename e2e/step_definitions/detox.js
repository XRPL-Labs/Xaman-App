const { execFileSync } = require('child_process');
const { Given, Then } = require('@cucumber/cucumber');
const { pauseBounds, pauseText, pauseTooLong } = require('../helpers/measuredPause');
const { androidSerial } = require('../helpers/androidSerial');
const { waitFor, expect, element, by, device } = require('detox');
const { dismissKeyboard } = require('../helpers/keyboard');
const { tapAndroidAlertButton, waitForAndroidAlertText, appWindowCount } = require('../helpers/androidAlert');
const {
    clickByTestId,
    clickAndroidLabel,
    waitUntilAndroidTestId,
    waitUntilAndroidEnabled,
    waitUntilAndroidRnReady,
    androidReadTextByTestId,
    androidHasTestId,
    androidSwipeTestId,
    androidTypeText,
    androidClearFocusedField,
    androidDismissImeIfShown,
    waitUntilAndroidText,
    resetAndroidDumpState,
    hideAndroidKeyboard,
    unlockAndroidPasscodeWhenItShows,
    androidDumpXml,
    isAndroidDumpBroken,
    closeAndroidKeyboardOver,
} = require('../helpers/tapById');
const { tapNoted, waitAfterTap } = require('../helpers/androidTapCheck');
const { currentStepIndex } = require('../helpers/artifacts');
const { keepKeyboardUp } = require('../helpers/faultInjection');

// Android: after text entry, how long to look for a keyboard that comes back (see hideAndroidKeyboard)
const LATE_KEYBOARD_MS = 1000;
// Android: the screen as the tap check reads it (helpers/androidTapCheck.js)
const androidScreen = {
    dump: androidDumpXml,
    broken: isAndroidDumpBroken,
    has: androidHasTestId,
    closeKeyboardOver: closeAndroidKeyboardOver,
};
// Android: the wait of a step; right after a tap that changed nothing, a Next, Back or tab tap is sent again
const waitForAndroidTestId = (testId, timeoutMs) =>
    waitAfterTap(testId, () => waitUntilAndroidTestId(testId, timeoutMs), androidScreen, currentStepIndex());
const { focusAndroidTextField, typeAndroidTextVerified } = require('../helpers/androidTextEntry');
const { settleAfterLaunch, sendIosAppToBackground } = require('../helpers/appLaunch');

// Android OK is Toast on passphrase/passcode. Native Alert OK still exists on linking.
let androidAlertPending = false;

// iOS 27: the glass lens of the tab that is selected lies over its button (tab bar > platter > lens,
// content, ...), so a tap on the button itself is refused by Detox: another view is on top at that place.
// A finger lands on the lens, and the tab bar takes the touch. So does this tap: on the lens.
// Only for the tab that is selected: the lens is over that tab, a tap on it for another tab is the wrong tab.
// (device.tap by screen position also works, but it starts a separate XCUITest runner for every tap: about
// 100 seconds, and it failed once.)
// the titles of the tabs (the suite runs in English)
const IOS_TAB_TITLES = { 'tab-Home': 'Home', 'tab-Events': 'Events', 'tab-XApps': 'xApps', 'tab-Settings': 'Settings' };

const tapSelectedTab = async (buttonId, refusal) => {
    try {
        await waitFor(element(by.id(buttonId).and(by.traits(['selected']))))
            .toExist()
            .withTimeout(1000);
    } catch (e) {
        throw refusal;
    }
    await element(by.type('_UILiquidLensView')).tap();
};

Then('I tap {string}', async (buttonId) => {
    // iOS: Finish already lands on Home; tapping tab-Home clips the selected tab.
    // Android: home-tab-view stays in the dump on Settings. Only skip when
    // Home content is actually showing.
    if (buttonId === 'tab-Home') {
        try {
            if (device.getPlatform() === 'android') {
                if (
                    !(await androidHasTestId('settings-tab-screen')) &&
                    ((await androidHasTestId('home-tab-empty-view')) ||
                        (await androidHasTestId('account-address-text')))
                ) {
                    return;
                }
            } else {
                await waitFor(element(by.id('home-tab-view'))).toExist().withTimeout(1500);
                return;
            }
        } catch (e) {
            // not on home yet, tap the tab
        }
    }

    const btn = element(by.id(buttonId));
    // Android: Espresso waitFor/getAttributes wait up to 240s for MAIN_LOOPER
    // idle (What's new WebView / Home Choreographer). Use UiDevice dump only.
    if (device.getPlatform() === 'android') {
        if (buttonId === 'add-and-sign-button' && (await androidHasTestId('review-transaction-modal'))) {
            return;
        }
        try {
            await waitUntilAndroidTestId(buttonId, 10000);
            if (buttonId === 'add-and-sign-button' && (await androidHasTestId('review-transaction-modal'))) {
                return;
            }
            // Family-seed Next sits under the keyboard. The first tap hits the
            // IME Next key and the seed screen stays put.
            if (
                buttonId === 'next-button' &&
                ((await androidHasTestId('account-import-enter-family-seed-view')) ||
                    (await androidHasTestId('account-import-enter-mnemonic-view')))
            ) {
                await androidDismissImeIfShown();
            }
            // the tap; the screen from right before it is kept for the wait step that follows
            await tapNoted(buttonId, () => clickByTestId(buttonId), androidScreen, currentStepIndex());
        } catch (e) {
            // The add-token handoff cover can take the button away while the review screen is
            // still opening (it failed with the review screen up a moment later).
            if (buttonId === 'add-and-sign-button') {
                const reviewBy = Date.now() + 8000;
                while (Date.now() < reviewBy) {
                    if (await androidHasTestId('review-transaction-modal')) {
                        return;
                    }
                    await new Promise((resolve) => { setTimeout(resolve, 500); });
                }
            }
            throw e;
        }
        if (buttonId === 'tab-Settings') {
            const deadline = Date.now() + 10000;
            while (Date.now() < deadline) {
                if (await androidHasTestId('settings-tab-screen')) {
                    return;
                }
                await clickByTestId('tab-Settings');
                await new Promise((resolve) => { setTimeout(resolve, 600); });
            }
        }
        if (buttonId === 'add-and-sign-button') {
            const deadline = Date.now() + 8000;
            while (Date.now() < deadline) {
                if (await androidHasTestId('review-transaction-modal')) {
                    return;
                }
                if (await androidHasTestId('add-and-sign-button')) {
                    try {
                        await clickByTestId('add-and-sign-button');
                    } catch (e) {
                        // the cover took the button; the review screen check decides
                    }
                }
                await new Promise((resolve) => { setTimeout(resolve, 800); });
            }
        }
        if (buttonId === 'confirm-button') {
            // setRoot(bottomTabs) + changelog WebView. Do not dump here —
            // overlapping dumpWindowHierarchy wedges UiAutomation. Home wait
            // dumps once and BACKs the overlay if waitForIdle is slow.
            await new Promise((resolve) => { setTimeout(resolve, 3000); });
        }
        if (buttonId.indexOf('network-') === 0 && buttonId !== 'network-switch-button') {
            const deadline = Date.now() + 8000;
            while (Date.now() < deadline) {
                if (!(await androidHasTestId('switch-network-overlay'))) {
                    return;
                }
                await new Promise((resolve) => { setTimeout(resolve, 250); });
            }
        }
        return;
    }
    // toExist: Next can be fully covered by the iOS keyboard and fail toBeVisible.
    // 10s: picker-modal items (e.g. 10080-item) mount a beat after the modal
    // container appears on a loaded emulator (observed >5s in full-suite runs).
    try {
        await waitFor(btn).toExist().withTimeout(10000);
    } catch (missing) {
        // iOS: the button of a tab can be without the test ID of its tab item (seen for the Events tab
        // on iOS 27, with the tab bar on the screen). The tab is then found by its title in the tab bar.
        const title = IOS_TAB_TITLES[buttonId];
        if (!title) {
            throw missing;
        }
        // eslint-disable-next-line no-console
        console.error(`[e2e] ${buttonId} is not found by its test ID: using the tab with the title "${title}"`);
        const byTitle = element(by.label(title).and(by.type('_UITabButton'))).atIndex(0);
        await waitFor(byTitle).toExist().withTimeout(5000);
        await byTitle.tap();
        return;
    }
    try {
        await btn.tap();
    } catch (e) {
        if (String(buttonId).startsWith('tab-') || buttonId === 'confirm-button' || buttonId === 'back-button') {
            try {
                await btn.tap({ x: 8, y: 8 });
            } catch (covered) {
                if (!String(buttonId).startsWith('tab-')) {
                    throw covered;
                }
                // The tab that is selected (iOS 27, see tapSelectedTab)
                await tapSelectedTab(buttonId, covered);
            }
            return;
        }
        await dismissKeyboard();
        // iPhone SE: Developer mode sits below the Advanced fold.
        try {
            await element(by.id('advanced-settings-screen')).swipe('up', 'slow', 0.6);
        } catch (swipeErr) {
            // not that screen
        }
        try {
            await waitFor(btn).toBeVisible().withTimeout(3000);
            await btn.tap();
        } catch (e2) {
            await btn.tap({ x: 8, y: 8 });
        }
    }
    if (buttonId.indexOf('network-') === 0 && buttonId !== 'network-switch-button') {
        try {
            await waitFor(element(by.id('switch-network-overlay')))
                .not.toExist()
                .withTimeout(8000);
        } catch (e) {
            // overlay already gone
        }
    }
});

Then('I wait {int} sec for button {string} to be enabled', async (timeoutSec, buttonId) => {
    if (device.getPlatform() === 'android') {
        await waitUntilAndroidEnabled(buttonId, timeoutSec * 1000);
        return;
    }
    let sec_passed = 0;
    let enabled = false;
    while (sec_passed < timeoutSec) {
        // eslint-disable-next-line no-promise-executor-return
        await new Promise((resolve) => setTimeout(resolve, 1000));
        const attributes = await element(by.id(buttonId)).getAttributes();
        if (attributes.enabled) {
            enabled = true;
            break;
        }
        sec_passed += 1;
    }

    // eslint-disable-next-line no-promise-executor-return
    await new Promise((resolve) => setTimeout(resolve, 1000));

    if (!enabled) {
        throw new Error(`button with id ${buttonId} is not enabled after ${timeoutSec} seconds!`);
    }
});

Then('I enter {string} in {string}', async (value, textInputId) => {
    if (device.getPlatform() === 'android') {
        // adb input text drops the start of a spaced address or a URL during
        // a long suite (` rJ9u` never arrives, lookup shows no result).
        // replaceText writes the React value directly.
        if (/[ :/]/.test(String(value))) {
            try {
                await waitUntilAndroidTestId(textInputId, 10000);
                await element(by.id(textInputId)).replaceText(String(value));
                try {
                    await element(by.id(textInputId)).tapReturnKey();
                } catch (e) {
                    await hideAndroidKeyboard();
                }
                return;
            } catch (e) {
                // fall through to keystrokes
            }
        }
        await waitUntilAndroidTestId(textInputId, 10000);
        await focusAndroidTextField(textInputId);
        // Let a preceding Clear search setState land before keystrokes append.
        await new Promise((resolve) => { setTimeout(resolve, 300); });
        const current = String((await androidReadTextByTestId(textInputId)) || '');
        const needle = String(value).trim();
        const placeholder = /enter a name|please enter|search|amount|label|password|passphrase/i.test(current);
        // what the field reads right before typing; a dump is cached for 400 ms, so wait longer than that
        let before = current;
        if (!(needle && current.indexOf(needle) !== -1) && current.trim() && !placeholder) {
            androidClearFocusedField(Math.min(80, current.length + 6));
            await new Promise((resolve) => { setTimeout(resolve, 500); });
            before = String((await androidReadTextByTestId(textInputId)) || '');
        }
        const typeValue = () => {
            try {
                androidTypeText(value);
            } catch (e) {
                // timeout: field may already have the value
            }
        };
        if (!(needle && current.indexOf(needle) !== -1)) {
            // Keystrokes that never reach the field (no focus yet, or a keyboard that lost its link
            // to the field) left an empty account label and a dead Next tap. The helper reads the
            // field back and takes another route while it still reads as before; it fails here if
            // nothing ever arrives, not at a later step.
            await typeAndroidTextVerified(textInputId, value, before);
        }
        // input text can drop the start of a long destination. One more try.
        if (needle.length >= 24) {
            const typed = String((await androidReadTextByTestId(textInputId)) || '');
            if (typed.indexOf(needle) === -1) {
                const junk = typed.trim();
                if (junk && !/enter a name|please enter|search|amount|label|password|passphrase/i.test(junk)) {
                    androidClearFocusedField(Math.min(80, junk.length + 8));
                    await new Promise((resolve) => { setTimeout(resolve, 600); });
                    await clickByTestId(textInputId);
                }
                typeValue();
            }
        }
        // Wait until the keyboard is gone: a Next tap while it was still closing was lost. After the
        // keystrokes the keyboard can be away for a moment and come back, so look for it a little longer.
        if (!keepKeyboardUp()) {
            await hideAndroidKeyboard(LATE_KEYBOARD_MS);
        }
        return;
    }
    const input = element(by.id(textInputId));
    // 10 s as every other wait for a screen: a field can take longer than 5 s to show on a loaded machine
    await waitFor(input).toBeVisible().withTimeout(10000);
    await input.replaceText(value);
    try {
        await input.tapReturnKey();
    } catch (e) {
        await dismissKeyboard();
    }
});

Given('I should have {string}', async (elementId) => {
    const timeout =
        elementId === 'review-transaction-modal' ||
        elementId === 'account-settings-screen' ||
        elementId === 'account-import-show-address-view' ||
        elementId === 'account-import-secret-type-view' ||
        elementId === 'account-import-label-view' ||
        elementId === 'home-tab-view' ||
        elementId === 'home-tab-empty-view' ||
        elementId === 'lock-overlay' ||
        elementId === 'onboarding-screen' ||
        elementId === 'send-recipient-view' ||
        elementId === 'recipient-no-search-result' ||
        elementId.indexOf('recipient-r') === 0
            ? 90000
            : 10000;
    if (device.getPlatform() === 'android') {
        await waitForAndroidTestId(elementId, timeout);
        return;
    }
    await waitFor(element(by.id(elementId)))
        .toExist()
        .withTimeout(timeout);
});

Given('I should not have {string}', async (screenId) => {
    if (device.getPlatform() === 'android') {
        const deadline = Date.now() + 10000;
        while (Date.now() < deadline) {
            if (!(await androidHasTestId(screenId))) {
                return;
            }
            await new Promise((resolve) => { setTimeout(resolve, 400); });
        }
        throw new Error(`android hierarchy still has ${screenId}`);
    }
    await expect(element(by.id(screenId))).not.toExist();
});

Given('I should see {string}', async (elementId) => {
    if (device.getPlatform() === 'android' && elementId === 'submitting-view') {
        try {
            await waitUntilAndroidTestId('submitting-view', 4000);
        } catch (e) {
            await waitUntilAndroidTestId('success-result-view', 15000);
        }
        return;
    }
    if (device.getPlatform() === 'android') {
        // Changing the passcode re-encrypts every secret. With a full suite of
        // accounts that screen stays up longer than the usual 10s.
        const timeout = elementId === 'home-tab-view' || elementId === 'home-tab-empty-view'
            ? 30000
            : elementId === 'security-settings-screen'
                ? 90000
                : 10000;
        if (elementId === 'accept-button') {
            for (let i = 0; i < 5; i += 1) {
                try {
                    await waitUntilAndroidTestId('accept-button', 2500);
                    return;
                } catch (e) {
                    await androidSwipeTestId('review-content-container', 'up');
                }
            }
        }
        await waitForAndroidTestId(elementId, timeout);
        return;
    }
    // A fast submit finishes Verifying before Detox is idle enough to see it.
    // The success screen is the same outcome Android already accepts.
    if (elementId === 'submitting-view') {
        try {
            await waitFor(element(by.id('submitting-view'))).toBeVisible().withTimeout(4000);
        } catch (e) {
            await waitFor(element(by.id('success-result-view'))).toBeVisible().withTimeout(15000);
        }
        return;
    }
    if (elementId === 'accept-button') {
        const btn = element(by.id('accept-button'));
        const scroller = element(by.id('review-content-container'));
        for (let i = 0; i < 6; i += 1) {
            try {
                await waitFor(btn).toBeVisible().withTimeout(2000);
                return;
            } catch (e) {
                try {
                    await scroller.swipe('up', 'slow', 0.7);
                } catch (swipeErr) {
                    // already at edge
                }
            }
        }
    }
    await waitFor(element(by.id(elementId)))
        .toBeVisible()
        .withTimeout(10000);
});

Given('I should see {string} in {string}', async (value, elementId) => {
    if (device.getPlatform() === 'android') {
        const deadline = Date.now() + 20000;
        let last = '';
        const want = String(value).replace(/\s/g, '');
        while (Date.now() < deadline) {
            try {
                await waitUntilAndroidTestId(elementId, 2000);
            } catch (e) {
                // keep polling
            }
            last = (await androidReadTextByTestId(elementId)) || '';
            const compact = last.replace(/\s/g, '');
            const digits = last.replace(/[^\d]/g, '');
            if (
                last === value ||
                compact === want ||
                last.indexOf(value) !== -1 ||
                compact.indexOf(want) !== -1 ||
                digits === want
            ) {
                return;
            }
            await new Promise((resolve) => { setTimeout(resolve, 400); });
        }
        throw new Error(`expected ${elementId} to contain "${value}", got "${last}"`);
    }
    await waitFor(element(by.id(elementId)))
        .toHaveText(value)
        .withTimeout(10000);
});

Given('I should wait {int} sec to see {string}', async (timeout, elementId) => {
    if (device.getPlatform() === 'android') {
        const ms =
            elementId === 'home-tab-empty-view' || elementId === 'home-tab-view'
                ? Math.max(timeout * 1000, 60000)
                : timeout * 1000;
        await waitForAndroidTestId(elementId, ms);
        return;
    }
    await waitFor(element(by.id(elementId)))
        .toBeVisible()
        .withTimeout(timeout * 1000);
});

Then('I scroll up {string}', async (elementId) => {
    if (device.getPlatform() === 'android') {
        await androidSwipeTestId(elementId, 'up');
        return;
    }
    const scroller = element(by.id(elementId));
    try {
        await waitFor(scroller).toExist().withTimeout(2000);
    } catch (e) {
        return;
    }
    await scroller.swipe('up', 'slow', 0.5);
    // iPhone SE: accept slider stays below one swipe on the review sheet.
    if (elementId === 'review-content-container') {
        try {
            await waitFor(element(by.id('accept-button'))).toBeVisible().withTimeout(1200);
        } catch (e) {
            await scroller.swipe('up', 'slow', 0.75);
        }
    }
});

Then('I scroll down {string}', async (elementId) => {
    await element(by.id(elementId)).swipe('down', 'slow', 0.5);
});

Then('I scroll {string} to bottom', async (elementId) => {
    await element(by.id(elementId)).scrollTo('bottom');
});

Then('I scroll {string} to top', async (elementId) => {
    await element(by.id(elementId)).scrollTo('top');
});

Then('I slide right {string}', async (elementId) => {
    if (device.getPlatform() === 'android') {
        await androidSwipeTestId(elementId, 'right');
        if (elementId === 'accept-button') {
            const slideDone = async () => {
                const hasKey = await androidHasTestId('1-key');
                const hasPassphrase = await androidHasTestId('passphrase-input');
                const hasSign = await androidHasTestId('sign-button');
                return hasKey || hasPassphrase || hasSign;
            };
            for (let i = 0; i < 8; i += 1) {
                if (await slideDone()) {
                    return;
                }
                await new Promise((resolve) => { setTimeout(resolve, 400); });
            }
            if (await androidHasTestId('accept-button')) {
                await androidSwipeTestId(elementId, 'right');
            }
        }
        return;
    }
    await element(by.id(elementId)).swipe('right', 'slow', 0.8);
});

Then('I tap alert button with label {string}', async (label) => {
    if (device.getPlatform() === 'android') {
        // Passphrase/passcode success is Toast. Do not tap a ghost OK on those screens.
        // A real Error dialog (already-imported secret) is a second window and
        // must be tapped even when no earlier step set the pending flag.
        if (label === 'OK' && !androidAlertPending && appWindowCount(device.id) < 2) {
            return;
        }
        androidAlertPending = false;
        // The curve prompt has three buttons. The coordinate sweep closes the
        // dialog on the scrim or Cancel and never selects the curve.
        if (label.indexOf('secp256k1') === 0 || label.indexOf('ed25519') === 0) {
            if (await clickAndroidLabel(label)) {
                return;
            }
        }
        // OK on the already-imported dialog sits at the card's lower right.
        // Hit that node. The coordinate sweep is only the fallback.
        if (label === 'OK' || label === 'Cancel') {
            if (await clickAndroidLabel(label)) {
                return;
            }
        }
        await device.disableSynchronization();
        const ui = device.getUiDevice();
        await tapAndroidAlertButton(label, device.id, (x, y) => ui.click(x, y));
        return;
    }
    let alertBtn = element(by.label(label).and(by.type('_UIAlertControllerActionView')));
    // Passphrase/passcode success is Toast. No native OK to tap.
    if (label === 'OK') {
        // An alert without buttons of its own has the "Ok" of the app's language, not the "OK" of the system.
        const plainOk = element(by.label('Ok').and(by.type('_UIAlertControllerActionView')));
        try {
            await waitFor(alertBtn).toExist().withTimeout(2000);
        } catch (e) {
            try {
                await waitFor(plainOk).toExist().withTimeout(1000);
            } catch (e2) {
                return;
            }
            alertBtn = plainOk;
        }
    }
    await alertBtn.tap();
});

Given('I should see alert with content {string}', async (title) => {
    if (device.getPlatform() === 'android') {
        androidAlertPending = true;
        await device.disableSynchronization();
        // The window count says a dialog is up; the text check says it is the right one (it
        // used to pass on "[missing … translation]").
        await waitForAndroidAlertText(title, device.id);
        await waitUntilAndroidText(title, 10000);
        return;
    }
    await waitFor(element(by.label(title)))
        .toBeVisible()
        .withTimeout(15000);
});

// Issue 721: the pause that the runner made, by its own clock (ms). The app was away for at least the time
// between the end of the leave step and the start of the return, and for at most the time between the start
// of the leave step and the end of the return. The steps in between (their pictures) count: on a slow phone
// a "pause of 0 seconds" is one of 5 s or more.
const lastPause = {};

Then('I send the app to the background', async () => {
    lastPause.leaveStart = Date.now();
    lastPause.leaveEnd = undefined;
    lastPause.returnStart = undefined;
    lastPause.returnEnd = undefined;
    if (device.getPlatform() === 'ios') {
        await sendIosAppToBackground();
    } else {
        await device.sendToHome();
    }
    lastPause.leaveEnd = Date.now();
});

Then('I close the app', async () => {
    await device.terminateApp();
});

// launchApp waitUntilReady uses Espresso.onIdle (240s MAIN_LOOPER / Home Choreographer).
const androidStartActivity = (url) => {
    const serial = androidSerial();
    const args = url
        ? [
              '-s',
              serial,
              'shell',
              'am',
              'start',
              '-W',
              '-a',
              'android.intent.action.VIEW',
              '-d',
              url,
              'com.xrpllabs.xumm',
          ]
        : ['-s', serial, 'shell', 'am', 'start', '-W', '-n', 'com.xrpllabs.xumm/.LaunchActivity'];
    execFileSync('adb', args, { timeout: 20000 });
};

Then('I launch the app', async () => {
    if (device.getPlatform() === 'android') {
        // terminateApp drops the Detox instrumentation session. `am start`
        // brings the activity up but dumps then fail ("unexpectedly disconnected").
        // launchApp reconnects; sync 0 avoids the 240s MAIN_LOOPER waitUntilReady.
        await device.launchApp({
            newInstance: true,
            launchArgs: { detoxEnableSynchronization: 0 },
        });
        resetAndroidDumpState();
        await device.disableSynchronization();
        await waitUntilAndroidRnReady();
        return;
    }
    await device.launchApp({ newInstance: false });
});

Then('I wait {int} sec and then bring the app to foreground', async (delay) => {
    // Sleep, do not busy-spin: a 20s tight loop starves Detox's websocket.
    await new Promise((resolve) => { setTimeout(resolve, delay * 1000); });

    lastPause.returnStart = Date.now();
    if (device.getPlatform() === 'android') {
        androidStartActivity();
    } else {
        await device.launchApp({ newInstance: false });
    }
    lastPause.returnEnd = Date.now();
});

// Issue 721: a scenario that says "a pause of less than N seconds does not lock" proves nothing when the
// device made the pause longer than N seconds: then the lock is the rule. The step fails with that text
// (a fault of the run, not of the app) only when the app was away for longer for certain. In each other
// case it passes, and the measure is in the text of a failure of the step after it.
Then('the pause was not longer than {int} sec for certain', async (limit) => {
    const bounds = pauseBounds(lastPause);
    if (pauseTooLong(bounds, limit)) {
        throw new Error(
            `the run was too slow for this scenario: ${pauseText(bounds)}, and above ${limit} s the lock is the ` +
                'rule. The scenario measured nothing; this is not a fault of the app.',
        );
    }
});

// Issue 660: time with the app in front (a sleep, as the wait in the background above).
Then('I use the app for {int} sec', { timeout: 300 * 1000 }, async (seconds) => {
    await new Promise((resolve) => { setTimeout(resolve, seconds * 1000); });
});

// Issue 660: the lock check runs at the return and its overlay can come a moment after the first
// read of the screen, so one look is not enough: the overlay must stay away for the whole time.
Then('the app should stay unlocked for {int} sec', { timeout: 120 * 1000 }, async (seconds) => {
    const deadline = Date.now() + seconds * 1000;
    while (Date.now() < deadline) {
        if (device.getPlatform() === 'android') {
            if (await androidHasTestId('lock-overlay')) {
                throw new Error(`the app shows the lock overlay (${pauseText(pauseBounds(lastPause))})`);
            }
        } else {
            try {
                await expect(element(by.id('lock-overlay'))).not.toExist();
            } catch (error) {
                error.message = `${error.message}\n(${pauseText(pauseBounds(lastPause))})`;
                throw error;
            }
        }
        await new Promise((resolve) => { setTimeout(resolve, 500); });
    }
});

Then('I launch the app with url {string}', async (url) => {
    if (device.getPlatform() === 'android') {
        androidStartActivity(url);
        return;
    }
    // A cold start with the link, handed over the way iOS hands a universal link to the app
    // (NSUserActivityTypeBrowsingWeb, continueUserActivity). Not simctl openurl: right after an
    // install iOS has not verified the associated domains and opens https links in Safari. Not
    // launchApp(url) on the running app: Detox sends the link to it first, and a backgrounded app
    // never answers (the step hung).
    await device.launchApp({
        newInstance: true,
        userActivity: { activityType: 'NSUserActivityTypeBrowsingWeb', webpageURL: url },
    });
    await settleAfterLaunch();
});

// Android: the link as a VIEW intent for the app itself.
// Detox VIEW is activity-anonymous. After ToS loads xaman.app, Chrome can take the intent.
const androidViewIntent = (url) => {
    execFileSync(
        'adb',
        [
            '-s',
            androidSerial(),
            'shell',
            'am',
            'start',
            '-W',
            '-a',
            'android.intent.action.VIEW',
            '-d',
            url,
            'com.xrpllabs.xumm',
        ],
        { timeout: 10000 },
    );
};

Then('I open the url {string}', async (url) => {
    if (device.getPlatform() === 'android') {
        androidViewIntent(url);
        // The intent brings the app to the front again. More than the auto lock time after the last
        // unlock, that locks the app a moment later: what the link opened is then behind the lock screen.
        await unlockAndroidPasscodeWhenItShows();
        return;
    }
    await device.openURL({ url });
});

// The link comes while the app is locked, and the test does not unlock: the lock screen stays.
Then('I open the url {string} with the app locked', async (url) => {
    if (device.getPlatform() === 'android') {
        androidViewIntent(url);
        return;
    }
    await device.openURL({ url });
});
