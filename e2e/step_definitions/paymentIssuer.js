// The issuer of each amount in the review of a Payment (issue 613): two real sign requests that differ in
// the issuer of SendMax only, what the review shows for each, and what the ledger did with the signed one.
// The sign requests are payloads of the Xaman platform API, see ../helpers/signRequests; the accounts and
// the tokens are made on XRPL Testnet, see ../helpers/issuerLedger.
const assert = require('assert');
const { execFileSync } = require('child_process');
const { Given, Then } = require('@cucumber/cucumber');
const { element, by, waitFor, device } = require('detox');

const { androidSerial } = require('../helpers/androidSerial');
const { androidHasTestId, androidSwipeTestId, unlockAndroidPasscodeWhenItShows } = require('../helpers/tapById');
const { createSignRequest, readSignedRequest } = require('../helpers/signRequests');
const {
    NETWORK_KEY,
    token,
    prepareIssuerAccounts,
    tokenBalance,
    waitForTransaction,
} = require('../helpers/issuerLedger');

// the account steps keep the account they work with on their module object (address, seed)
const accountSteps = require('./account');

const isAndroid = () => device.getPlatform() === 'android';
const sleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

const WARNING = 'amount-same-code-warning';

const state = {
    accounts: undefined,
    request: undefined,
    before: undefined,
};

const accounts = () => {
    assert(state.accounts, 'the issuer accounts are not prepared: the scenario that prepares them did not run');
    return state.accounts;
};
const issuerOf = (name) => {
    const issuer = accounts()[`issuer${name}`];
    assert(issuer, `no issuer named "${name}"`);
    return issuer;
};
// the rows of the review that hold an amount, as the feature names them
const ROWS = { amount: 'amount', 'Send Max': 'sendmax' };
const issuerLine = (name, row) => {
    assert(ROWS[row], `no review row named "${row}"`);
    return `amount-issuer-${ROWS[row]}-${issuerOf(name).address}`;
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

const scrollReviewDown = async () => {
    if (isAndroid()) {
        await androidSwipeTestId('review-content-container', 'up');
    } else {
        await element(by.id('review-content-container')).swipe('up', 'slow', 0.4);
    }
    await sleep(600);
};

// Android only: back to the start of the review (a swipe from top to bottom moves the content down; the
// helper makes it a fast one, so a few are enough)
const scrollReviewToStart = async () => {
    for (let i = 0; i < 3; i += 1) {
        await androidSwipeTestId('review-content-container', 'down');
        await sleep(500);
    }
};

// On iOS an element off screen exists too: bring it into view, so that the step screenshot shows it.
// The review is scrolled with the scroll action, not with a swipe: a swipe that starts on the fee row
// opens the fee picker.
const bringIntoView = async (testId, direction = 'down') => {
    if (isAndroid()) {
        return;
    }
    try {
        await waitFor(element(by.id(testId)))
            .toBeVisible()
            .whileElement(by.id('review-content-container'))
            .scroll(220, direction);
    } catch (e) {
        // it exists; a screenshot without it is no reason to fail
    }
};

/* Preparation ==================================================================== */
Then('I prepare two issuers of the same currency code', { timeout: 10 * 60 * 1000 }, async () => {
    state.accounts = await prepareIssuerAccounts();
});

// hands the account to the account import steps ("I enter my seed in the input", "I read my account address")
Then('I use the sender of the two tokens', async () => {
    const { seed, address } = accounts().sender;
    accountSteps.seed = seed;
    accountSteps.address = address;
    accountSteps.mnemonic = undefined;
});

/* Sign requests ==================================================================== */
// The same payment twice: 100 USD of issuer B to the destination, with at most 110 USD of issuer <name>
Then(
    'I create a payment request that spends the token of issuer {string}',
    { timeout: 2 * 60 * 1000 },
    async (name) => {
        const { sender, destination, issuerA, issuerB } = accounts();
        state.before = {
            senderA: await tokenBalance(sender.address, issuerA.address),
            senderB: await tokenBalance(sender.address, issuerB.address),
            destinationB: await tokenBalance(destination.address, issuerB.address),
        };
        state.request = await createSignRequest(
            {
                TransactionType: 'Payment',
                Account: sender.address,
                Destination: destination.address,
                Amount: token(issuerB, 100),
                SendMax: token(issuerOf(name), 110),
            },
            { force_network: NETWORK_KEY, submit: true },
        );
    },
);

Then('I open the payment request', async () => {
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

/* The review ==================================================================== */
// On iOS an element exists also when it is off screen. On Android only what is on screen is known, so a
// "not there" check looks at every position of the review from here to its end.
const isInReview = async (testId) => {
    if (!isAndroid()) {
        return has(testId, 1500);
    }
    // from the start: what is looked for can be above the position of now (the warning is above the amounts)
    await scrollReviewToStart();
    for (let i = 0; i < 10; i += 1) {
        if (await has(testId)) {
            return true;
        }
        if (await has('accept-button')) {
            return false;
        }
        await scrollReviewDown();
    }
    return false;
};

Given(
    'the review should name issuer {string} for the {string}',
    { timeout: 2 * 60 * 1000 },
    async (name, row) => {
        const testId = issuerLine(name, row);
        for (let i = 0; i < 8; i += 1) {
            if (await has(testId)) {
                await bringIntoView(testId);
                return;
            }
            await scrollReviewDown();
        }
        throw new Error(`the review does not name issuer ${name} (${issuerOf(name).address}) for the ${row}`);
    },
);

Given('the review should not name issuer {string}', { timeout: 2 * 60 * 1000 }, async (name) => {
    // the review itself has to be there: a check on an empty screen proves nothing
    assert.strictEqual(await has('review-transaction-modal', 5000), true, 'the review is not on screen');
    for (const row of Object.keys(ROWS)) {
        assert.strictEqual(await isInReview(issuerLine(name, row)), false, `the review names issuer ${name} (${row})`);
    }
});

Given('the review should warn that one currency code has two issuers', { timeout: 60 * 1000 }, async () => {
    assert.strictEqual(await has(WARNING, 5000), true, 'the review has no warning for one code from two issuers');
    // the warning is above the amounts
    await bringIntoView(WARNING, 'up');
});

Given('the review should not warn about the issuers', { timeout: 2 * 60 * 1000 }, async () => {
    assert.strictEqual(await has('review-transaction-modal', 5000), true, 'the review is not on screen');
    assert.strictEqual(await isInReview(WARNING), false, 'the review warns, but both amounts have one issuer');
});

// The amounts of the review, for the step screenshots: the same position for every request
Then('I scroll the payment review to its amounts', { timeout: 60 * 1000 }, async () => {
    if (isAndroid()) {
        await scrollReviewDown();
        return;
    }
    try {
        await element(by.id('review-content-container')).scroll(560, 'down');
    } catch (e) {
        // the review is shorter than that: it is at its end
    }
    await sleep(600);
});

// The slide button has to be on screen as a whole before the slide.
Then('I bring the slide button of the payment review on screen', { timeout: 2 * 60 * 1000 }, async () => {
    if (isAndroid()) {
        for (let i = 0; i < 8 && !(await has('accept-button')); i += 1) {
            await scrollReviewDown();
        }
        await scrollReviewDown();
        return;
    }
    await waitFor(element(by.id('accept-button')))
        .toBeVisible()
        .whileElement(by.id('review-content-container'))
        .scroll(220, 'down');
    try {
        await element(by.id('review-content-container')).scrollTo('bottom');
    } catch (e) {
        // at the end already
    }
    await sleep(600);
});

/* The ledger ==================================================================== */
// The app signed and sent the request that spends the token of issuer A
Given('the ledger should have spent the token of issuer {string} only', { timeout: 3 * 60 * 1000 }, async (name) => {
    const { sender, destination, issuerA, issuerB } = accounts();
    const signed = await readSignedRequest(state.request.uuid);
    assert.strictEqual(signed.json.SendMax.issuer, issuerOf(name).address, 'the issuer of SendMax that was signed');
    assert.strictEqual(signed.json.Amount.issuer, issuerB.address, 'the issuer of Amount that was signed');

    const result = await waitForTransaction(signed.txid);
    assert.strictEqual(result, 'tesSUCCESS', `the ledger said: ${result || 'not validated'}`);

    const after = {
        senderA: await tokenBalance(sender.address, issuerA.address),
        senderB: await tokenBalance(sender.address, issuerB.address),
        destinationB: await tokenBalance(destination.address, issuerB.address),
    };
    const spent = (key) => Number(state.before[key]) - Number(after[key]);
    const other = name === 'A' ? 'senderB' : 'senderA';
    assert.strictEqual(spent(name === 'A' ? 'senderA' : 'senderB'), 100, `the token of issuer ${name} that left`);
    assert.strictEqual(spent(other), 0, 'the other token of the sender is untouched');
    assert.strictEqual(Number(after.destinationB) - Number(state.before.destinationB), 100, 'the destination got');
});
