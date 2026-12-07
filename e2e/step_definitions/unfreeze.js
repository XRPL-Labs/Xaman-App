// "Unfreeze" in the token sheet (issue 746): a line that the account itself froze has the button, a tap gives
// an explanation with Cancel / Proceed, and Proceed sends one TrustSet through the review and the signature.
// The accounts and the token are made on Xahau Testnet, see ../helpers/unfreezeLedger.
const assert = require('assert');
const { Given, Then } = require('@cucumber/cucumber');
const { element, by, waitFor, device } = require('detox');

const { androidHasTestId, androidReadTextByTestId, clickByTestId, clickAndroidLabel } = require('../helpers/tapById');
const { takeNamedScreenshot } = require('../helpers/artifacts');
const {
    CURRENCY, ISSUED, HOLDER_LIMIT, ISSUER_QUALITY_IN, ISSUER_QUALITY_OUT, prepareUnfreezeAccounts, lineOf,
    hasDeepFreeze,
} = require('../helpers/unfreezeLedger');
const english = require('../../src/locale/en.json');

// the account steps keep the account they work with on their module object (address, seed)
const accountSteps = require('./account');

const isAndroid = () => device.getPlatform() === 'android';
const sleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

const SHEET = 'currency-settings-overlay';
const FROZEN_BOX = 'token-frozen-by-account';
const UNFREEZE = 'token-unfreeze-button';
const DIALOG = 'token-unfreeze-alert';

const NAMES = {
    issuer: 'issuer',
    holder: 'holder',
    'second holder': 'second',
    'third holder': 'third',
    'deep frozen holder': 'deep',
};

const state = { accounts: undefined };

const accounts = () => {
    assert(state.accounts, 'the accounts are not prepared: the scenario that prepares them did not run');
    return state.accounts;
};
const accountOf = (name) => {
    const account = accounts()[NAMES[name]];
    assert(account, `no account named "${name}"`);
    return account;
};
// the row of a trust line in the token list: the other account of the line and the currency code
const rowOf = (peer) => `${accountOf(peer).address}.${CURRENCY}`;
const slug = (name) => name.replace(/ /g, '-');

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

const openSheet = async (peer) => {
    await until(() => has(rowOf(peer), 2000), 90000, `the token row of the line to the ${peer}`);
    await tap(rowOf(peer));
    await until(() => has(SHEET), 15000, 'the token sheet');
    // the sheet asks the node for the line as the ledger has it now
    await sleep(2500);
};
const closeSheet = async () => {
    if (!(await has(SHEET, 500))) {
        return;
    }
    if (isAndroid()) {
        assert(await clickAndroidLabel('Close'), 'the token sheet has no Close button');
    } else {
        await element(by.text('Close')).atIndex(0).tap();
    }
    await until(async () => !(await has(SHEET, 500)), 10000, 'the token sheet to close');
};

/* Preparation ==================================================================== */
Then('I prepare an issuer that froze lines to its holders', { timeout: 12 * 60 * 1000 }, async () => {
    state.accounts = await prepareUnfreezeAccounts();
    // what the scenarios build on, as the ledger says it
    const { issuer, holder, second, third, deep } = state.accounts;
    const toHolder = await lineOf(issuer.address, holder.address);
    assert.strictEqual(toHolder.freeze, true, 'the issuer froze its line to the holder');
    assert.strictEqual(toHolder.balance, `-${ISSUED}`);
    assert.strictEqual(toHolder.limit, '0');
    assert.strictEqual(toHolder.limit_peer, HOLDER_LIMIT);
    assert.strictEqual(toHolder.no_ripple, true);
    assert.strictEqual(toHolder.quality_in, ISSUER_QUALITY_IN);
    assert.strictEqual(toHolder.quality_out, ISSUER_QUALITY_OUT);
    assert.strictEqual((await lineOf(holder.address, issuer.address)).freeze_peer, true);
    assert.strictEqual((await lineOf(issuer.address, second.address)).freeze, true);
    assert.strictEqual(!!(await lineOf(issuer.address, third.address)).freeze, false);
    assert.strictEqual((await lineOf(issuer.address, deep.address)).freeze, true);
    assert.strictEqual(await hasDeepFreeze(issuer.address, deep.address), true, 'the deep freeze of the issuer');
    assert.strictEqual(await hasDeepFreeze(issuer.address, holder.address), false);
    // the lines that must leave the token list of the issuer after the unfreeze: only the freeze on its side
    for (const account of [second, deep]) {
        const toAccount = await lineOf(issuer.address, account.address);
        assert.strictEqual(!!toAccount.no_ripple, false, 'the set-up: No Ripple on the side of the issuer');
    }
});

// hands the account to the account import steps ("I enter my seed in the input", "I read my account address")
Then('I use the {string} of the frozen lines', async (name) => {
    const { seed, address } = accountOf(name);
    accountSteps.seed = seed;
    accountSteps.address = address;
    accountSteps.mnemonic = undefined;
});

/* The token sheet ==================================================================== */
// the account in the app is the other account of the line
Then('I open the token sheet of its line to the {string}', { timeout: 3 * 60 * 1000 }, async (peer) => {
    await openSheet(peer);
});

Then('I close the token sheet of the line', { timeout: 60 * 1000 }, async () => {
    await closeSheet();
});

Given('the token sheet should say that the account froze the line, with "Unfreeze"', async () => {
    assert(await has(FROZEN_BOX, 5000), 'the token sheet does not say that the account froze the line');
    assert(await has(UNFREEZE, 2000), 'the token sheet has no "Unfreeze" button');
    takeNamedScreenshot('unfreeze-sheet-of-a-line-that-the-account-froze');
});

Given('the token sheet should not have "Unfreeze" for the {string}', async (role) => {
    assert(await has(SHEET), 'the token sheet is not open');
    // time for the answer of the node about the line
    await sleep(1500);
    assert(!(await has(FROZEN_BOX, 1500)), 'the token sheet says that the account froze the line');
    assert(!(await has(UNFREEZE, 800)), 'the token sheet has an "Unfreeze" button');
    takeNamedScreenshot(`unfreeze-sheet-without-the-button-${slug(role)}`);
});

// The dialog of "Unfreeze" for the line to `peer`: the explanation with the currency and the address of the other
// account of the line, then the paragraphs of `more`, and the two buttons.
const dialogShouldExplain = async (peer, more, picture) => {
    await until(() => has(DIALOG, 2000), 20000, 'the dialog of "Unfreeze"');
    await sleep(800);
    takeNamedScreenshot(picture);
    const { address } = accountOf(peer);
    const explanation = [
        english.asset.unfreezeExplanation.replace('%{address}', address).replace('%{currency}', CURRENCY),
        ...more,
    ].join('\n\n');
    if (isAndroid()) {
        const text = String((await androidReadTextByTestId(DIALOG)) || '');
        // the paragraphs, without the line breaks between them
        explanation.split('\n\n').forEach((paragraph) => {
            assert(text.includes(paragraph), `the dialog says "${text}", expected "${paragraph}"`);
        });
    } else {
        await waitFor(element(by.text(explanation))).toExist().withTimeout(5000);
    }
    assert(await has('token-unfreeze-cancel-button', 2000), 'the dialog has no Cancel button');
    assert(await has('token-unfreeze-proceed-button', 2000), 'the dialog has no Proceed button');
};

Given('the dialog should explain the unfreeze, with Cancel and Proceed', { timeout: 60 * 1000 }, async () => {
    await dialogShouldExplain('holder', [], 'unfreeze-dialog');
});

Given('the dialog should explain the unfreeze and the deep freeze of the line to the {string}', { timeout: 60 * 1000 },
    async (peer) => {
        await dialogShouldExplain(
            peer,
            [english.asset.unfreezeExplanationDeepFreeze.replace('%{currency}', CURRENCY)],
            'unfreeze-dialog-deep-freeze',
        );
    });

Given('the dialog should be closed, with no review screen', { timeout: 60 * 1000 }, async () => {
    await until(async () => !(await has(DIALOG, 500)), 10000, 'the dialog to close');
    // time for a review screen that should not come
    await sleep(3000);
    assert(!(await has('review-transaction-modal', 800)), 'a review screen opened after Cancel');
    assert(await has(SHEET), 'the token sheet is not there after Cancel');
});

// After the signed unfreeze the app reads the line again. The sheet shows the line of the moment it opened,
// so open it again until it does not offer "Unfreeze".
Then('I open the token sheet of its line to the {string} until it has no "Unfreeze"', { timeout: 4 * 60 * 1000 },
    async (peer) => {
        const deadline = Date.now() + 120000;
        for (;;) {
            await openSheet(peer);
            if (!(await has(FROZEN_BOX, 1500))) {
                takeNamedScreenshot('unfreeze-sheet-after-the-unfreeze');
                return;
            }
            assert(Date.now() < deadline, 'the token sheet still says that the account froze the line');
            await closeSheet();
            await sleep(4000);
        }
    });

Given('the line to the {string} should leave the token list', { timeout: 3 * 60 * 1000 }, async (peer) => {
    await until(async () => !(await has(rowOf(peer), 800)), 120000, `the row of the line to the ${peer} to go away`);
    takeNamedScreenshot('unfreeze-token-list-after-the-line-left');
});

/* The ledger ==================================================================== */
Given('the line to the {string} should still be frozen on the ledger', { timeout: 60 * 1000 }, async (peer) => {
    // time for a transaction that should not be there to get in a ledger
    await sleep(8000);
    const line = await lineOf(accounts().issuer.address, accountOf(peer).address);
    assert.strictEqual(line.freeze, true, 'the freeze is gone after Cancel');
});

Given('the line to the {string} should have no freeze on the ledger, and its other values as before',
    { timeout: 3 * 60 * 1000 }, async (peer) => {
        const { issuer } = accounts();
        const other = accountOf(peer);
        let line;
        await until(async () => {
            line = await lineOf(issuer.address, other.address);
            return !!line && !line.freeze;
        }, 90000, 'a line without the freeze of the issuer');
        assert.strictEqual(!!line.freeze, false);
        assert.strictEqual(await hasDeepFreeze(issuer.address, other.address), false, 'no deep freeze');
        assert.strictEqual(line.balance, `-${ISSUED}`);
        assert.strictEqual(line.limit, '0', 'the limit of the issuer');
        if (peer === 'holder') {
            assert.strictEqual(line.limit_peer, HOLDER_LIMIT, 'the limit of the holder');
            assert.strictEqual(line.no_ripple, true, 'No Ripple on the side of the issuer');
            assert.strictEqual(line.quality_in, ISSUER_QUALITY_IN);
            assert.strictEqual(line.quality_out, ISSUER_QUALITY_OUT);
        } else {
            assert.strictEqual(line.limit_peer, '1000', 'the limit of the holder');
            assert.strictEqual(!!line.no_ripple, false);
        }
        // the holder sees no freeze of the issuer any more
        const ofHolder = await lineOf(other.address, issuer.address);
        assert.strictEqual(!!ofHolder.freeze_peer, false);
        assert.strictEqual(ofHolder.balance, ISSUED);
        assert.strictEqual(ofHolder.no_ripple, true, 'No Ripple on the side of the holder');
    });
