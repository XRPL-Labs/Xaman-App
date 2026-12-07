const assert = require('assert');
const { Given, Then } = require('@cucumber/cucumber');
const { element, by, device, waitFor } = require('detox');
const { createSignRequest } = require('../helpers/signRequests');
const { execFileSync } = require('child_process');
const { androidSerial } = require('../helpers/androidSerial');
const { unlockAndroidPasscodeWhenItShows } = require('../helpers/tapById');
const { androidReadTextByTestId, androidSwipeTestId } = require('../helpers/tapById');
const { takeNamedScreenshot } = require('../helpers/artifacts');

Given('the node details fixture is installed', () =>
    process.env.E2E_NODE_DETAILS_FIXTURE === 'yes' ? undefined : 'skipped');

Then('I open the node details review request', { timeout: 60000 }, async () => {
    const { url } = await createSignRequest({
        TransactionType: 'Payment', Destination: 'rUwaiErsYE5kibUUtaPczXZVVd73VNy4R9',
        Amount: '1000000', InvoiceID: '7190'.repeat(16),
    }, { submit: false });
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
