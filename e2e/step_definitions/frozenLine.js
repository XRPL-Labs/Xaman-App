// A token that the issuer froze, in the send flow of the app (issue 718): the holder sends its token before
// the freeze (as before), and after the freeze the app refuses the payment with the text about the freeze
// before anything is signed. The accounts and the token are made on Xahau Testnet, see
// ../helpers/frozenLineLedger.
const assert = require('assert');
const { execFileSync } = require('child_process');
const { Given, Then } = require('@cucumber/cucumber');
const { element, by, waitFor, device } = require('detox');

const { androidSerial } = require('../helpers/androidSerial');
const {
    androidHasTestId, androidReadTextByTestId, androidLayoutByTestId, clickByTestId, waitUntilAndroidTestId,
    waitUntilAndroidEnabled, hideAndroidKeyboard,
} = require('../helpers/tapById');
const { takeNamedScreenshot } = require('../helpers/artifacts');
const {
    CURRENCY, ISSUED, prepareFrozenLineAccounts, freezeLine,
    clearFreeze, setDeepFreeze, setGlobalFreeze, ledgerRefusalOfTransfer, lineOf,
} = require('../helpers/frozenLineLedger');
const english = require('../../src/locale/en.json');

// the account steps keep the account they work with on their module object (address, seed)
const accountSteps = require('./account');

const isAndroid = () => device.getPlatform() === 'android';
const sleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

const SHEET = 'currency-settings-overlay';
const FROZEN_TEXT = english.send.trustLineIsFrozenByIssuer.split('%{currency}').join(CURRENCY);
// A UI dump of Android gives the line breaks and the quotes of a text as XML entities: one line of plain text.
const flat = (text) =>
    String(text || '')
        .replace(/&#10;/g, ' ')
        .replace(/&quot;/g, '"')
        .replace(/&apos;/g, '\'')
        .replace(/&amp;/g, '&')
        .replace(/\s+/g, ' ')
        .trim();

const state = { accounts: undefined, sent: 0 };

const accounts = () => {
    assert(state.accounts, 'the accounts are not prepared: the scenario that prepares them did not run');
    return state.accounts;
};
const accountOf = (name) => {
    const account = accounts()[name === 'other holder' ? 'other' : name];
    assert(account, `no account named "${name}"`);
    return account;
};

const has = async (testId, timeout = 1500) => {
    if (isAndroid()) {
        return androidHasTestId(testId);
    }
    try {
        await waitFor(element(by.id(testId))).toExist().withTimeout(timeout);
        return true;
    } catch (e) {
        return false;
    }
};
const tap = async (testId) => {
    if (isAndroid()) {
        await clickByTestId(testId);
    } else {
        await element(by.id(testId)).tap();
    }
};
const until = async (check, limitMs, what) => {
    const deadline = Date.now() + limitMs;
    while (Date.now() < deadline) {
        if (await check()) {
            return;
        }
        await sleep(500);
    }
    throw new Error(`${what}: not in ${limitMs / 1000} s`);
};

// the Next button of the recipient step is active when a recipient is chosen
const nextIsActive = async () => {
    if (isAndroid()) {
        try {
            await waitUntilAndroidEnabled('next-button', 1200);
            return true;
        } catch (e) {
            return false;
        }
    }
    const attributes = await element(by.id('next-button')).getAttributes();
    return attributes.enabled !== false;
};

/* Preparation ==================================================================== */
Then('I prepare a token with two holders', { timeout: 10 * 60 * 1000 }, async () => {
    state.accounts = await prepareFrozenLineAccounts();
    state.sent = 0;
    const { issuer, holder, other } = state.accounts;
    assert.strictEqual((await lineOf(holder.address, issuer.address)).balance, ISSUED);
    assert.strictEqual((await lineOf(other.address, issuer.address)).balance, '0');
});

// hands the account to the account import steps ("I enter my seed in the input", "I read my account address")
Then('I use the holder of the token that gets frozen', async () => {
    const { seed, address } = accounts().holder;
    accountSteps.seed = seed;
    accountSteps.address = address;
    accountSteps.mnemonic = undefined;
});

Then('the issuer freezes the line of the holder', { timeout: 3 * 60 * 1000 }, async () => {
    const { issuer, holder } = accounts();
    await freezeLine(issuer, holder);
    const line = await lineOf(holder.address, issuer.address);
    assert.strictEqual(line.freeze_peer, true, 'the ledger has no freeze of the issuer on the line of the holder');
});

Then('the issuer moves the freeze to a deep freeze on the destination', { timeout: 180000 }, async () => {
    const { issuer, holder, other } = accounts();
    await clearFreeze(issuer, holder);
    await setDeepFreeze(issuer, other, true);
    assert.strictEqual((await lineOf(other.address, issuer.address)).deep_freeze_peer, true);
});
Then('the issuer replaces the destination freeze with a global freeze', { timeout: 180000 }, async () => {
    const { issuer, other } = accounts();
    await setDeepFreeze(issuer, other, false);
    await setGlobalFreeze(issuer);
});

/* The send flow ==================================================================== */
// from the token sheet: the Send screen then has this token
Then('I start to send the token of the issuer', { timeout: 3 * 60 * 1000 }, async () => {
    const row = `${accounts().issuer.address}.${CURRENCY}`;
    await until(() => has(row, 2000), 90000, 'the token row');
    await tap(row);
    await until(() => has(SHEET), 15000, 'the token sheet');
    await sleep(1500);
    await tap('token-settings-send-button');
    await until(() => has('send-details-view', 2000), 20000, 'the Send screen');
});

Then('I pick the {string} as the recipient', { timeout: 3 * 60 * 1000 }, async (name) => {
    const { address } = accountOf(name);
    const row = `recipient-${address}`;
    // the value goes into the field as one text on both platforms (keystrokes can lose the start of an address)
    if (isAndroid()) {
        await waitUntilAndroidTestId('recipient-search-input', 10000);
    }
    const input = element(by.id('recipient-search-input'));
    await input.replaceText(address);
    try {
        await input.tapReturnKey();
    } catch (e) {
        if (isAndroid()) {
            await hideAndroidKeyboard();
        }
    }
    await until(() => has(row, 2000), 45000, 'the recipient in the search result');
    if (isAndroid()) {
        // the keyboard would be over the list and over the Next button
        await hideAndroidKeyboard();
    }
    // The search can give its result twice (after the text, and after the return key): a tap between the two
    // is lost, because the second result takes the choice away. Tap until Next is active. (A tap on a
    // chosen row takes the choice away again, so only tap while Next is not active.)
    await sleep(2500);
    for (let attempt = 0; attempt < 6 && !(await nextIsActive()); attempt += 1) {
        await tap(row);
        await sleep(1500);
    }
    assert(await nextIsActive(), 'the recipient is not chosen: Next is not active');
    await tap('next-button');
    await until(() => has('send-summary-view', 2000), 45000, 'the summary of the payment');
    takeNamedScreenshot(`frozen-line-summary-to-${name.replace(/ /g, '-')}`);
});

// The swipe button is the last thing of the summary: on a small screen it is below the part in view. Bring it
// in view, then move its thumb to the right end.
Then('I slide the send button', { timeout: 2 * 60 * 1000 }, async () => {
    await until(() => has('send-summary-view', 2000), 30000, 'the summary of the payment');
    // the fee of the network and the service fee come in after the summary shows, and then the swipe button
    await sleep(2500);
    if (isAndroid()) {
        const view = (await androidLayoutByTestId('send-summary-view')).bounds;
        const x = String(Math.round((view.x1 + view.x2) / 2));
        const height = view.y2 - view.y1;
        // from the middle of the summary up: the end of the summary comes in view
        execFileSync('adb', ['-s', androidSerial(), 'shell', 'input', 'swipe',
            x, String(Math.round(view.y1 + height * 0.6)), x, String(Math.round(view.y1 + height * 0.2)), '300'],
        { timeout: 10000 });
        await sleep(1200);
        await until(() => has('submit-button', 2000), 30000, 'the swipe button of the summary');
        const thumb = (await androidLayoutByTestId('submit-button')).bounds;
        const y = String(Math.round((thumb.y1 + thumb.y2) / 2));
        execFileSync('adb', ['-s', androidSerial(), 'shell', 'input', 'swipe',
            String(Math.round((thumb.x1 + thumb.x2) / 2)), y, String(view.x2 - 30), y, '700'], { timeout: 10000 });
    } else {
        await waitFor(element(by.id('submit-button'))).toExist().withTimeout(30000);
        // the summary is one scroll view
        for (const type of ['RCTScrollView', 'RCTScrollViewComponentView']) {
            try {
                await element(by.type(type).withAncestor(by.id('send-summary-view'))).atIndex(0).scrollTo('bottom');
                break;
            } catch (e) {
                // the other type, or at the end already
            }
        }
        await sleep(800);
        await element(by.id('submit-button')).swipe('right', 'slow', 0.85);
    }
    await sleep(1000);
});

Given('the app should say that the issuer froze the line', { timeout: 60 * 1000 }, async () => {
    await until(() => has('send-error-alert', 2000), 30000, 'the alert of the send flow');
    await sleep(800);
    takeNamedScreenshot('frozen-line-send-refused');
    if (isAndroid()) {
        const text = flat(await androidReadTextByTestId('send-error-alert'));
        assert(text.includes(flat(FROZEN_TEXT)), `the alert says "${text}", expected "${flat(FROZEN_TEXT)}"`);
    } else {
        await waitFor(element(by.text(FROZEN_TEXT))).toExist().withTimeout(5000);
    }
    // nothing was signed: no passcode pad, no result screen
    assert(!(await has('send-result-view', 800)), 'the send flow went on to a result screen');
});

// The refusal says what the issuer did and what it means for this payment, in plain words, with no address.
const REFUSALS = {
    'Deep Freeze': english.send.recipientTrustLineIsDeepFrozenByIssuer,
    'Global Freeze': english.send.issuerHasGlobalFreeze,
};
Given('the app should show the {string} refusal', { timeout: 60000 }, async (reason) => {
    assert(REFUSALS[reason], `no refusal named "${reason}"`);
    await until(() => has('send-error-alert', 2000), 30000, 'the freeze refusal');
    const message = REFUSALS[reason].split('%{currency}').join(CURRENCY);
    // the screen under the alert shows the accounts: the text of the alert does not repeat an address
    for (const account of [accounts().other.address, accounts().issuer.address]) {
        assert(!message.includes(account), 'the refusal repeats an address');
    }
    if (isAndroid()) {
        const text = flat(await androidReadTextByTestId('send-error-alert'));
        assert(text.includes(flat(message)), `the alert says "${text}", expected "${flat(message)}"`);
    } else {
        await waitFor(element(by.text(message))).toExist().withTimeout(5000);
    }
    takeNamedScreenshot(reason.replace(' ', '-').toLowerCase());
});

Then('I close the alert and leave the send flow', { timeout: 60 * 1000 }, async () => {
    await tap('send-error-ok-button');
    await until(async () => !(await has('send-error-alert', 500)), 10000, 'the alert to close');
    await tap('send-header-back-button');
    await until(() => has('home-tab-view', 1500), 20000, 'the Home screen');
});

// The send flow has a timer of 15 seconds for a validation that gives no answer. It went on after a validation
// that refused the payment, and showed a "timeout" alert on the Home screen. Wait longer than that timer.
Given('no other alert should show in the next {int} sec', { timeout: 2 * 60 * 1000 }, async (seconds) => {
    const deadline = Date.now() + seconds * 1000;
    while (Date.now() < deadline) {
        for (const alert of ['send-validation-timeout-alert', 'send-error-alert']) {
            if (await has(alert, 500)) {
                takeNamedScreenshot('frozen-line-alert-after-the-refusal');
                assert.fail(`the alert "${alert}" showed after the send flow was left`);
            }
        }
        await sleep(1500);
    }
    assert(await has('home-tab-view', 2000), 'the Home screen is not there');
});

/* The ledger ==================================================================== */
Given('the other holder should have {string} of the token on the ledger', { timeout: 3 * 60 * 1000 },
    async (expected) => {
        const { issuer, other } = accounts();
        let line;
        await until(async () => {
            line = await lineOf(other.address, issuer.address);
            return line.balance === expected;
        }, 90000, `a balance of ${expected} for the other holder (it has ${line && line.balance})`);
    });

// The app refused the payment: the ledger must refuse it too, or the app stops a payment that would go through
// (issue 718). The script sends the same payment (1 token, holder -> other holder) with the key of the holder.
// Only a tec result in a validated ledger passes; any other answer, and a fault of the script, fails the step with
// a text that says which (ledgerRefusalOfTransfer).
Given('the ledger should refuse the same payment of the holder to the other holder', { timeout: 3 * 60 * 1000 },
    async () => {
        const { issuer, holder, other } = accounts();
        const result = await ledgerRefusalOfTransfer(holder, issuer, other, '1');
        assert.match(String(result), /^tec/, `not a validated tec result of the ledger: ${result}`);
    });

Given('the holder should still have {string} of the token on the ledger', { timeout: 60 * 1000 },
    async (expected) => {
        const { issuer, holder } = accounts();
        // time for a payment that should not be there to get in a ledger
        await sleep(8000);
        assert.strictEqual((await lineOf(holder.address, issuer.address)).balance, expected);
    });
