// The "Security sensitive" warning at the end of the review (issue 709): only for a sign request that changes
// who controls the account (SetRegularKey, SignerListSet, DelegateSet) and that the platform marks as one that
// needs more care. A Payment does not get it.
// The sign request is a real payload of the Xaman platform API, see ../helpers/signRequests. It is never
// accepted here: the steps close the review and decline, so nothing is signed.
// (The warning itself is covered by the unit tests,
// src/screens/Modal/ReviewTransaction/__tests__/accountControlWarning.test.tsx.)
const assert = require('assert');
const { execFileSync } = require('child_process');
const { Given, Then } = require('@cucumber/cucumber');
const { element, by, waitFor, device } = require('detox');

const { androidSerial } = require('../helpers/androidSerial');
const { clickByTestId, androidHasTestId, unlockAndroidPasscodeWhenItShows } = require('../helpers/tapById');
const { createSignRequest, signRequestMeta, newAccount } = require('../helpers/signRequests');

const isAndroid = () => device.getPlatform() === 'android';
const sleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

const state = { request: undefined };

const WARNING = 'danger-type-warning';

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

// `submit: false`: the app would sign and send nothing to the ledger. The steps do not sign.
Then('I create a sign request for a Payment that is not sent to the ledger', { timeout: 60 * 1000 }, async () => {
    state.request = await createSignRequest(
        { TransactionType: 'Payment', Destination: newAccount().address, Amount: '1000000' },
        { submit: false },
    );
});

Then('I open the sign request for the warning check', async () => {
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

// The warning is right above the slide button: look for it when the slide button is on screen.
Given('the review should not show the "Security sensitive" warning', { timeout: 60 * 1000 }, async () => {
    assert.strictEqual(await has('accept-button', 10000), true, 'the slide button is not on the screen');
    // the scam check of the review ends before the slide button takes a slide: the end of the review is complete
    await sleep(3000);
    assert.strictEqual(await has(WARNING, 1500), false, 'the review shows the "Security sensitive" warning');
});

// Close asks "Close or Decline" for a request of an application: decline it, so nothing stays open at the
// platform.
const closeAndDecline = async () => {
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
    throw new Error('the review did not close');
};

Then('I close the review of the warning check and decline the sign request', { timeout: 90 * 1000 }, closeAndDecline);

// the app told the platform that it did not sign: the request is resolved, and not signed
Given('the sign request of the warning check is declined, not signed', { timeout: 60 * 1000 }, async () => {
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
