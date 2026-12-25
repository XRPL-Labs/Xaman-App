const assert = require('assert');
const path = require('path');
const { Given, Then } = require('@cucumber/cucumber');
const { element, by, device, waitFor } = require('detox');
const { createSignRequest, signRequestMeta } = require('../helpers/signRequests');
const { execFileSync } = require('child_process');
const { androidSerial } = require('../helpers/androidSerial');
const { unlockAndroidPasscodeWhenItShows } = require('../helpers/tapById');
const { androidHasTestId, androidReadTextByTestId, androidSwipeTestId } = require('../helpers/tapById');
const { takeNamedScreenshot } = require('../helpers/artifacts');
const { fixtureInstalled } = require('../support/nodeDetailsFixture');

const sleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

// the sign request of the scenario
const state = { uuid: undefined };

const has = async (testId, timeout = 1500) => {
    if (device.getPlatform() === 'android') {
        return androidHasTestId(testId);
    }
    try {
        await waitFor(element(by.id(testId))).toExist().withTimeout(timeout);
        return true;
    } catch (e) {
        return false;
    }
};

// The build under test has the fixture when the checkout that it was made from has it (the runner copies the
// fixture into the throwaway clone before it builds; the steps run in that clone). Read from the files, not
// from the environment value: a clone that was made without the fixture has no warning to show.
Given('the node details fixture is installed', () =>
    (fixtureInstalled(path.resolve(__dirname, '../..')) ? undefined : 'skipped'));

Then('I open the node details review request', { timeout: 60000 }, async () => {
    state.uuid = undefined;
    const { url, uuid } = await createSignRequest({
        TransactionType: 'Payment', Destination: 'rUwaiErsYE5kibUUtaPczXZVVd73VNy4R9',
        Amount: '1000000', InvoiceID: '7190'.repeat(16),
    }, { submit: false });
    state.uuid = uuid;
    if (device.getPlatform() === 'android') {
        execFileSync('adb', ['-s', androidSerial(), 'shell', 'am', 'start', '-W', '-a', 'android.intent.action.VIEW',
            '-d', url, 'com.xrpllabs.xumm']);
        await unlockAndroidPasscodeWhenItShows();
    } else {
        await device.openURL({ url });
    }
});

Then('the node details warning names InvoiceID', async () => {
    if (device.getPlatform() === 'android') {
        assert((await androidReadTextByTestId('node-details-warning')).includes('InvoiceID'));
    } else {
        const warning = require('../../src/locale/en.json').payload.nodeDetailsWarning;
        const label = warning.replace(/%\{[^}]+\}/, 'InvoiceID');
        await waitFor(element(by.text(label))).toExist().withTimeout(5000);
    }
    takeNamedScreenshot('node-details-review');
});

Then('I slide to the node details confirmation', { timeout: 60000 }, async () => {
    if (device.getPlatform() === 'android') {
        await androidSwipeTestId('accept-button', 'right');
    } else {
        await element(by.id('accept-button')).swipe('right', 'slow', 0.8);
    }
});

// "Cancel" of the question: the question goes, and no signing step comes after it (no passcode keys, no
// password field, no signer list).
Given('the node details question is gone and no signing started', { timeout: 90000 }, async () => {
    const deadline = Date.now() + 20000;
    while (await has('node-details-confirm', 1000)) {
        if (Date.now() > deadline) {
            throw new Error('the node details question is still on the screen after "Cancel"');
        }
        await sleep(500);
    }
    // a signing step would come a moment after the question
    await sleep(2000);
    for (const id of ['virtual-keyboard', 'passphrase-input', 'sign-button']) {
        assert(!(await has(id, 1000)), `the signing started after "Cancel": ${id} is on the screen`);
    }
});

// the app told the platform that it did not sign: the request is resolved, and not signed
Given('the node details request is declined, not signed', { timeout: 60000 }, async () => {
    assert(state.uuid, 'the scenario made no sign request');
    const deadline = Date.now() + 30000;
    let meta = {};
    while (Date.now() < deadline) {
        meta = await signRequestMeta(state.uuid);
        if (meta.resolved) {
            break;
        }
        await sleep(2000);
    }
    assert.strictEqual(meta.signed, false, `the sign request is signed (meta: ${JSON.stringify(meta)})`);
    assert.strictEqual(meta.resolved, true, `the sign request is still open (meta: ${JSON.stringify(meta)})`);
});
