// The warning before an AccountDelete is signed: an alert of the app with two buttons, "Back" and
// "Continue" (issue 580: on Android the two buttons had no width and no label).
// The sign request is a real payload of the Xaman platform API, see ../helpers/signRequests. It is never
// accepted here: the steps tap "Back" and decline the request, so nothing is signed and no account is deleted.
const assert = require('assert');
const { execFileSync } = require('child_process');
const { Given, Then } = require('@cucumber/cucumber');
const { element, by, waitFor, device } = require('detox');

const { androidSerial } = require('../helpers/androidSerial');
const {
    clickByTestId,
    androidHasTestId,
    androidLayoutByTestId,
    androidSwipeTestId,
    waitUntilAndroidTestId,
    unlockAndroidPasscodeWhenItShows,
} = require('../helpers/tapById');
const { createSignRequest, signRequestMeta, newAccount } = require('../helpers/signRequests');

const isAndroid = () => device.getPlatform() === 'android';
const sleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

const state = { request: undefined };

const has = async (testId, timeoutMs = 2500) => {
    if (isAndroid()) {
        const deadline = Date.now() + timeoutMs;
        while (Date.now() < deadline) {
            if (await androidHasTestId(testId)) {
                return true;
            }
            await sleep(400);
        }
        return false;
    }
    try {
        await waitFor(element(by.id(testId))).toExist().withTimeout(timeoutMs);
        return true;
    } catch (e) {
        return false;
    }
};

// `submit: false`: the app signs and sends nothing to the ledger, so it does not ask the ledger first if
// the account can be deleted (an account of a test run is too new for that). The warning comes all the same.
Then(
    'I create a sign request for an AccountDelete that is not sent to the ledger',
    { timeout: 60 * 1000 },
    async () => {
        state.request = await createSignRequest(
            { TransactionType: 'AccountDelete', Destination: newAccount().address },
            { submit: false },
        );
    },
);

Then('I open the AccountDelete sign request', async () => {
    const { url } = state.request;
    if (isAndroid()) {
        execFileSync(
            'adb',
            ['-s', androidSerial(), 'shell', 'am', 'start', '-W', '-a', 'android.intent.action.VIEW', '-d', url,
                'com.xrpllabs.xumm'],
            { timeout: 10000 },
        );
        // the intent brings the app to the front again, which can lock it a moment later
        await unlockAndroidPasscodeWhenItShows();
        return;
    }
    await device.openURL({ url });
});

// One slide, then the warning. Not the general slide step: that one looks for the screen that asks for
// the passcode and slides again when it does not come.
Then('I slide to accept and the AccountDelete warning shows', { timeout: 90 * 1000 }, async () => {
    if (isAndroid()) {
        await androidSwipeTestId('accept-button', 'right');
        await waitUntilAndroidTestId('account-delete-warning', 30000);
        return;
    }
    await element(by.id('accept-button')).swipe('right', 'slow', 0.8);
    await waitFor(element(by.id('account-delete-warning'))).toExist().withTimeout(30000);
});

// { x1, x2, y1, y2, label } of a button, in the pixels (Android) or points (iOS) of the screen
const buttonBox = async (testId) => {
    if (isAndroid()) {
        const layout = await androidLayoutByTestId(testId);
        assert(layout, `the button ${testId} is not on the screen`);
        const { bounds, texts } = layout;
        return { x1: bounds.x1, x2: bounds.x2, y1: bounds.y1, y2: bounds.y2, labels: texts.map((t) => t.text) };
    }
    const attributes = await element(by.id(testId)).getAttributes();
    const { frame } = attributes;
    assert(frame, `the button ${testId} has no frame`);
    return {
        x1: frame.x,
        x2: frame.x + frame.width,
        y1: frame.y,
        y2: frame.y + frame.height,
        labels: [attributes.label, attributes.text].filter(Boolean),
    };
};

Given(
    'the buttons {string} and {string} should be next to each other with the labels {string} and {string}',
    { timeout: 60 * 1000 },
    async (firstId, secondId, firstLabel, secondLabel) => {
        // the alert comes in with an animation: read the layout when it stands still
        await sleep(1500);
        const alert = await buttonBox('account-delete-warning');
        const alertWidth = alert.x2 - alert.x1;
        const first = await buttonBox(firstId);
        const second = await buttonBox(secondId);
        const describe = (name, box) => `${name} [${box.x1},${box.y1}][${box.x2},${box.y2}] "${box.labels.join('|')}"`;
        const seen = `${describe(firstId, first)}; ${describe(secondId, second)}; screen width ${alertWidth}`;

        [[first, firstLabel], [second, secondLabel]].forEach(([box, label]) => {
            // a button with no room for its label was 0 to 20 pixels wide on a 1080 pixel screen
            assert(box.x2 - box.x1 >= alertWidth * 0.25, `a button is too narrow for its label. ${seen}`);
            assert(box.labels.some((text) => text === label), `a button does not show "${label}". ${seen}`);
        });
        assert(first.x2 <= second.x1, `the buttons are on top of each other. ${seen}`);
        const overlap = Math.min(first.y2, second.y2) - Math.max(first.y1, second.y1);
        assert(overlap >= (first.y2 - first.y1) * 0.9, `the buttons are not on one line. ${seen}`);
        assert(first.x1 >= alert.x1 && second.x2 <= alert.x2, `a button is outside the screen. ${seen}`);
    },
);

// "Back" closes the warning, the review stays. Close then asks "Close or Decline": decline, so nothing
// stays open at the platform.
Then('I go back from the AccountDelete warning and decline the request', { timeout: 120 * 1000 }, async () => {
    await clickByTestId('account-delete-back-button');
    const gone = Date.now() + 15000;
    while (Date.now() < gone && (await has('account-delete-warning', 600))) {
        await sleep(500);
    }
    assert.strictEqual(await has('account-delete-warning', 600), false, 'the warning is still on the screen');
    const deadline = Date.now() + 60000;
    while (Date.now() < deadline) {
        if (await has('request-decline-decline-button', 3000)) {
            await clickByTestId('request-decline-decline-button');
            await sleep(1500);
        } else if (await has('review-transaction-modal', 1000)) {
            await clickByTestId('close-button');
            await sleep(1000);
        } else {
            return;
        }
    }
    throw new Error('the AccountDelete review did not close');
});

// the app told the platform that it did not sign: the request is resolved, and not signed
Given('the AccountDelete sign request is declined, not signed', { timeout: 60 * 1000 }, async () => {
    const deadline = Date.now() + 30000;
    let meta = {};
    while (Date.now() < deadline) {
        meta = await signRequestMeta(state.request.uuid);
        if (meta.resolved) {
            break;
        }
        await sleep(2000);
    }
    assert.strictEqual(meta.signed, false, `the sign request is signed (meta: ${JSON.stringify(meta)})`);
    assert.strictEqual(meta.resolved, true, `the sign request is still open (meta: ${JSON.stringify(meta)})`);
});
