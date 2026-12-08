// The issuer of each amount in the review of a Payment (issue 613): two real sign requests that differ in
// the issuer of SendMax only, what the review shows for each, and what the ledger did with the signed one.
// The same for the other transaction types with an issued amount (issue 638): a Check, an escrow, a payment
// channel, a Remit and a Clawback, with the two tokens of the Payment scenarios.
// The sign requests are payloads of the Xaman platform API, see ../helpers/signRequests; the accounts and
// the tokens are made on Xahau Testnet, see ../helpers/issuerLedger.
const assert = require('assert');
const { execFileSync } = require('child_process');
const { Given, Then } = require('@cucumber/cucumber');
const { element, by, waitFor, device } = require('detox');

const { androidSerial } = require('../helpers/androidSerial');
const { takeNamedScreenshot } = require('../helpers/artifacts');
const {
    androidHasTestId, androidReadTextByTestId, androidKeyThenDump, androidSwipeTestId,
    unlockAndroidPasscodeWhenItShows,
} = require('../helpers/tapById');
const { createSignRequest, readSignedRequest } = require('../helpers/signRequests');
const {
    token, prepareIssuerAccounts, tokenBalance, waitForTransaction, checksOf,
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
const ROWS = { amount: 'amount', 'Send Max': 'sendmax', 'Check amount': 'sendmax' };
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
            { submit: true },
        );
    },
);

Then('I create a Payment request for an unknown MPT issuance', async () => {
    // A valid issuance ID with a never-used sequence. The request is reviewed and declined.
    state.request = await createSignRequest({
        TransactionType: 'Payment',
        Destination: 'rUwaiErsYE5kibUUtaPczXZVVd73VNy4R9',
        Amount: { mpt_issuance_id: 'FFFFFFFF277FC06CAE0CD32AA9BA1D4A6312BC7DE1F54029', value: '123456789' },
    }, { force_network: 'TESTNET', submit: false });
});

const openRequest = async () => {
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
};

Then('I open the payment request', openRequest);
// the same for a request of another transaction type
Then('I open the request', openRequest);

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

Given('the review should show the requested MPT issuer and raw amount', { timeout: 90000 }, async () => {
    const issuer = 'rhbiPFgA14kgchs9rH4LmJk5aA2JyyYJnq';
    const rawId = 'payment-mpt-requested-amount';
    for (const id of ['payment-mpt-issuer', rawId]) {
        for (let i = 0; i < 6 && !(await has(id, 3000)); i += 1) {
            await scrollReviewDown();
        }
        assert(await has(id), `missing review field: ${id}`);
        await bringIntoView(id);
        if (id === 'payment-mpt-issuer') {
            if (isAndroid()) {
                assert((await androidReadTextByTestId(id)).includes(issuer), 'wrong issuer in the issuer block');
            } else {
                await waitFor(element(by.id(`recipient-${issuer}`).withAncestor(by.id(id)))).toExist().withTimeout(3000);
            }
        }
    }
    let raw;
    if (isAndroid()) {
        // Read the full native tree. The selectable JSON can extend below the scroll viewport.
        const xml = await androidKeyThenDump();
        const node = xml.match(/<node\b[^>]*resource-id="(?:[^"]*:id\/)?payment-mpt-requested-amount"[^>]*>/);
        assert(node, 'the requested amount is absent');
        raw = /\btext=(["'])(.*?)\1/s.exec(node[0])[2].replace(/&quot;/g, '"').replace(/&#(?:10|x[aA]);/g, ' ');
    } else {
        const attributes = await element(by.id(rawId)).getAttributes();
        raw = attributes.text || attributes.label;
    }
    assert.deepStrictEqual(JSON.parse(raw), {
        mpt_issuance_id: 'FFFFFFFF277FC06CAE0CD32AA9BA1D4A6312BC7DE1F54029', value: '123456789',
    });
    takeNamedScreenshot('unknown-issuance-review');
});

Given('the payment review slider should be disabled', { timeout: 60000 }, async () => {
    if (isAndroid()) {
        for (let i = 0; i < 6 && !(await has('accept-button')); i += 1) await scrollReviewDown();
        const xml = await androidKeyThenDump();
        const slider = xml.match(/<node\b[^>]*resource-id="(?:[^"]*:id\/)?accept-button"[^>]*>/);
        assert(slider && /\benabled="false"/.test(slider[0]), 'the accept slider must be present and disabled');
    } else {
        // No trait matcher here: it finds only accessibility elements, and the thumb of the slider is not
        // one (a screen reader gets a button in its place). The proof is what the slider does: a full
        // slide starts no signing, and the review stays.
        await bringIntoView('accept-button');
        await element(by.id('accept-button')).swipe('right', 'slow', 0.8);
        for (const id of ['virtual-keyboard', 'passphrase-input', 'sign-button']) {
            assert(!(await has(id, 2000)), `the disabled slider started the signing: ${id} is on the screen`);
        }
        assert(await has('accept-button'), 'the review with its slider must stay on the screen');
        takeNamedScreenshot('unknown-issuance-after-slide');
    }
});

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
    // each row once: two names of the feature can be one row
    const rows = Object.keys(ROWS).filter((row, index, all) => all.findIndex((r) => ROWS[r] === ROWS[row]) === index);
    for (const row of rows) {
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

// A row of the review that can be below the first screen (the token block of a TrustSet is above the
// account row). After this step the row is on screen, so that "I should have" sees it on each platform.
Then('I bring {string} on screen in the review', { timeout: 2 * 60 * 1000 }, async (testId) => {
    if (isAndroid()) {
        for (let i = 0; i < 6 && !(await has(testId)); i += 1) {
            await scrollReviewDown();
        }
        return;
    }
    await bringIntoView(testId);
    await sleep(600);
});

/* The other transaction types (issue 638) ==================================================================== */
// One request for each type, with the token of the named issuer. The same accounts as the Payment scenarios.
const OTHER_REQUESTS = {
    // a Check that can take at most 10 USD from the sender
    Check: (issuer) => ({
        TransactionType: 'CheckCreate',
        Destination: accounts().destination.address,
        SendMax: token(issuer, 10),
    }),
    // Xahau: an escrow and a payment channel can hold an issued token
    escrow: (issuer) => ({
        TransactionType: 'EscrowCreate',
        Destination: accounts().destination.address,
        Amount: token(issuer, 5),
        // one day from now, in seconds since 2000-01-01
        CancelAfter: Math.floor(Date.now() / 1000) - 946684800 + 86400,
    }),
    'payment channel': (issuer) => ({
        TransactionType: 'PaymentChannelCreate',
        Destination: accounts().destination.address,
        Amount: token(issuer, 5),
        SettleDelay: 3600,
        PublicKey: accounts().sender.publicKey,
    }),
};

Then(
    'I create a {string} request with the token of issuer {string}',
    { timeout: 2 * 60 * 1000 },
    async (type, name) => {
        assert(OTHER_REQUESTS[type], `no request named "${type}"`);
        state.request = await createSignRequest(
            { Account: accounts().sender.address, ...OTHER_REQUESTS[type](issuerOf(name)) },
            { submit: true },
        );
    },
);

// A Remit that sends 1 USD of issuer A and 1 USD of issuer B: two tokens with one code in one request
Then('I create a Remit request with the tokens of both issuers', { timeout: 2 * 60 * 1000 }, async () => {
    const { sender, destination, issuerA, issuerB } = accounts();
    state.request = await createSignRequest(
        {
            TransactionType: 'Remit',
            Account: sender.address,
            Destination: destination.address,
            Amounts: [{ AmountEntry: { Amount: token(issuerA, 1) } }, { AmountEntry: { Amount: token(issuerB, 1) } }],
        },
        { submit: true },
    );
});

// A Clawback of an issued token has the holder in the `issuer` of its amount; the issuer is the account of
// the transaction. The sender is no issuer with clawback on: this request is for the review only.
Then('I create a Clawback request with the destination as the holder', { timeout: 2 * 60 * 1000 }, async () => {
    const { sender, destination } = accounts();
    state.request = await createSignRequest(
        { TransactionType: 'Clawback', Account: sender.address, Amount: token(destination, 1) },
        { submit: true },
    );
});

const findInReview = async (testId, what) => {
    for (let i = 0; i < 8; i += 1) {
        if (await has(testId)) {
            await bringIntoView(testId);
            return;
        }
        await scrollReviewDown();
    }
    throw new Error(`the review does not show ${what}`);
};

// the block of one amount of a Remit: the token with its issuer
Given('the Remit review should show the token of issuer {string}', { timeout: 2 * 60 * 1000 }, async (name) => {
    await findInReview(`currency-${issuerOf(name).address}-USD`, `the USD of issuer ${name}`);
});

Given('the review should name the {string} as the holder', { timeout: 2 * 60 * 1000 }, async (who) => {
    assert(accounts()[who], `no account named "${who}"`);
    await findInReview(`recipient-${accounts()[who].address}`, `the ${who} as the holder`);
});

Given('the review should name the {string} as the issuer of the amount', { timeout: 2 * 60 * 1000 }, async (who) => {
    assert(accounts()[who], `no account named "${who}"`);
    await findInReview(`amount-issuer-amount-${accounts()[who].address}`, `the ${who} as the issuer`);
});

// The app signed and sent the Check: the ledger has a Check of the sender for that token and for no other
const CHECK_ON_LEDGER = 'the ledger should have a Check for the token of issuer {string} only';
Given(CHECK_ON_LEDGER, { timeout: 3 * 60 * 1000 }, async (name) => {
    const { sender, destination } = accounts();
    const signed = await readSignedRequest(state.request.uuid);
    assert.strictEqual(signed.json.SendMax.issuer, issuerOf(name).address, 'the issuer of SendMax that was signed');

    const result = await waitForTransaction(signed.txid);
    assert.strictEqual(result, 'tesSUCCESS', `the ledger said: ${result || 'not validated'}`);

    const checks = await checksOf(sender.address);
    assert.deepStrictEqual(
        checks.map((check) => ({ to: check.Destination, issuer: check.SendMax.issuer, value: check.SendMax.value })),
        [{ to: destination.address, issuer: issuerOf(name).address, value: '10' }],
        'the Checks of the sender on the ledger',
    );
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
