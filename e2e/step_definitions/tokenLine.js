// The side of a trust line in the token list and the token sheet (issue 702): the same line as the holder
// sees it (a token, with the configuration warning and a Fix that the ledger takes) and as the issuer sees it
// (a line to a holder: no warning, no Fix). The accounts and the token are made on Xahau Testnet, see
// ../helpers/tokenLineLedger.
const assert = require('assert');
const { Given, Then } = require('@cucumber/cucumber');
const { element, by, waitFor, device } = require('detox');

const {
    androidHasTestId, androidReadTextByTestId, clickByTestId, clickAndroidLabel,
} = require('../helpers/tapById');
const { takeNamedScreenshot } = require('../helpers/artifacts');
const { openHolderSettings } = require('../helpers/holderPrompt');
const {
    CURRENCY, ISSUED, prepareTokenLineAccounts, prepareZeroBalanceLine, lineOf,
    addTokenHolders, freezeHolder, issueToHolder, holderCount, disableDefaultRipple, blockTransfers, holderPayment,
} = require('../helpers/tokenLineLedger');

// the account steps keep the account they work with on their module object (address, seed)
const accountSteps = require('./account');

const isAndroid = () => device.getPlatform() === 'android';
const sleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

const SHEET = 'currency-settings-overlay';
const WARNING = 'token-configuration-warning';
const BALANCE = 'token-settings-balance';
const LABEL = 'token-settings-issuer-label';
const FEE = 'token-settings-transfer-fee';

const state = { accounts: undefined };

const accounts = () => {
    assert(state.accounts, 'the accounts are not prepared: the scenario that prepares them did not run');
    return state.accounts;
};
const accountOf = (name) => {
    const account = accounts()[name];
    assert(account, `no account named "${name}"`);
    return account;
};
const other = (name) => (name === 'issuer' ? 'holder' : 'issuer');
// the row of a trust line in the token list: the other account of the line and the currency code
const rowOf = (peer, currency) => `${accountOf(peer).address}.${currency}`;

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
const textOf = async (testId) => {
    if (isAndroid()) {
        return String((await androidReadTextByTestId(testId)) || '');
    }
    const attributes = await element(by.id(testId)).getAttributes();
    return String(attributes.text || attributes.label || '');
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

const openSheet = async (peer, currency = CURRENCY) => {
    const fromHolders = peer === 'holder' && currency === CURRENCY;
    if (fromHolders) {
        const button = `holders-button-${currency}`;
        await until(() => has(button), 90000, 'the Holders button on the total');
        await tap(button);
    }
    const row = rowOf(peer, currency);
    await until(() => has(row, 2000), 90000, `the line to the ${peer}`);
    if (fromHolders) {
        // a line with nothing of the account on it has no Settings, and so no sheet
        if (!(await openHolderSettings(row, { has, tap, until }))) {
            return false;
        }
    } else {
        await tap(row);
    }
    await until(() => has(SHEET), 15000, 'the token sheet');
    // the sheet asks the node for the transfer fee
    await sleep(2500);
    return true;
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
Then('I prepare an issuer and a holder of its token', { timeout: 10 * 60 * 1000 }, async () => {
    state.accounts = await prepareTokenLineAccounts();
    // what the scenarios build on, as the ledger says it
    const { issuer, holder } = state.accounts;
    const ofIssuer = await lineOf(issuer.address, holder.address);
    const ofHolder = await lineOf(holder.address, issuer.address);
    assert.strictEqual(ofIssuer.balance, `-${ISSUED}`, 'the issuer owes the issued amount');
    assert.strictEqual(ofIssuer.limit, '0');
    assert.strictEqual(ofIssuer.no_ripple, true, 'No Ripple at the side of the issuer');
    assert.strictEqual(ofHolder.balance, ISSUED);
    assert.strictEqual(!!ofHolder.no_ripple, false, 'rippling is on at the side of the holder');
});

// hands the account to the account import steps ("I enter my seed in the input", "I read my account address")
Then('I use the {string} of the token line', async (name) => {
    const { seed, address } = accountOf(name);
    accountSteps.seed = seed;
    accountSteps.address = address;
    accountSteps.mnemonic = undefined;
});

/* The token sheet ==================================================================== */
// the account in the app is the other account of the line
Then('I open the token sheet of the line to the {string}', { timeout: 3 * 60 * 1000 }, async (peer) => {
    assert(await openSheet(peer), `the options of the ${peer} have no Settings`);
    takeNamedScreenshot(`token-line-sheet-of-the-${other(peer)}`);
});

Then('I close the token sheet', { timeout: 60 * 1000 }, async () => {
    await closeSheet();
});

Given('the token sheet should have the configuration warning', async () => {
    assert(await has(WARNING, 5000), 'the token sheet has no configuration warning');
});

Given('the token sheet should not have the configuration warning', async () => {
    assert(await has(SHEET), 'the token sheet is not open');
    assert(!(await has(WARNING, 1500)), 'the token sheet has a configuration warning (and so a Fix)');
});

// After the signed Fix the app reads the line again. The sheet shows the line of the moment it opened, so
// open it again until the warning is gone. A line of a holder that has nothing of the issuer on it after the
// Fix has no Settings in its options any more: that is the same result, with no sheet.
Then('I open the token sheet of the line to the {string} until it has no warning', { timeout: 4 * 60 * 1000 },
    async (peer) => {
        const deadline = Date.now() + 120000;
        for (;;) {
            if (!(await openSheet(peer)) || !(await has(WARNING, 1500))) {
                takeNamedScreenshot(`token-line-sheet-of-the-${other(peer)}-after-the-fix`);
                return;
            }
            assert(Date.now() < deadline, 'the token sheet still has the configuration warning after the Fix');
            await closeSheet();
            await sleep(4000);
        }
    });

// "issuer": the address of the other account, as for each token. "holder": the same address, named as a holder.
Given('the token sheet should name the other account as {string}', async (role) => {
    const label = await textOf(LABEL);
    assert(label, 'the token sheet has no label for the other account');
    if (role === 'holder') {
        assert(/^Holder: /.test(label), `the label is "${label}", expected "Holder: ..."`);
    } else {
        assert(!/Holder/.test(label), `the label is "${label}": the issuer is named as a holder`);
    }
    const peer = accountOf(role).address;
    // the label has the start and the end of the address
    const shown = label.replace(/^Holder: /, '');
    const [start, end] = shown.split('...');
    assert(
        start && end && peer.startsWith(start) && peer.endsWith(end),
        `the label "${label}" is not the address of the ${role}`,
    );
});

// the digits and the sign: the separators depend on the language of the device
Given('the token sheet should show the balance {string}', async (expected) => {
    const shown = await textOf(BALANCE);
    const plain = (value) => String(value).replace(/−/g, '-').replace(/[^0-9-]/g, '');
    assert.strictEqual(plain(shown), plain(expected), `the sheet shows the balance "${shown}"`);
});

Given('the token sheet should show the transfer fee of the {string}', async (name) => {
    const shown = await textOf(FEE);
    const expected = name === 'issuer' ? '1%' : '2%';
    assert(shown.replace(/\s/g, '').endsWith(`:${expected}`), `the sheet shows "${shown}", expected ${expected}`);
});

/* The ledger ==================================================================== */
Given('the ledger should have No Ripple and a limit at the side of the holder', { timeout: 2 * 60 * 1000 },
    async () => {
        const { issuer, holder } = accounts();
        let line;
        await until(async () => {
            line = await lineOf(holder.address, issuer.address);
            return !!(line && line.no_ripple);
        }, 90000, 'No Ripple at the side of the holder');
        assert.strictEqual(line.limit, '1000000000');
        assert.strictEqual(line.balance, ISSUED);
    });

Given('the line of the issuer should be as before on the ledger', { timeout: 60 * 1000 }, async () => {
    const { issuer, holder } = accounts();
    const line = await lineOf(issuer.address, holder.address);
    assert.strictEqual(line.balance, `-${ISSUED}`);
    assert.strictEqual(line.limit, '0', 'the issuer has no limit for its holder');
    assert.strictEqual(line.no_ripple, true);
});

Then('I prepare the zero-balance {string} line with own limit {string}', { timeout: 180000 },
    async (currency, limit) => {
        const { issuer, holder } = accounts();
        await prepareZeroBalanceLine({ issuer, holder }, currency, limit);
        const line = await lineOf(issuer.address, holder.address, currency);
        assert.strictEqual(line.balance, '0');
        assert.strictEqual(line.limit, limit);
        assert.strictEqual(line.limit_peer, '10000');
        assert.strictEqual(line.no_ripple, true);
    });

Then('the {string} token sheet should identify the holder account as the counterparty', { timeout: 150000 },
    async (currency) => {
        await openSheet('holder', currency);
        const label = await textOf(LABEL);
        const match = /^Counterparty: (.+)\.\.\.(.+)$/.exec(label);
        const { address } = accountOf('holder');
        assert(match && address.startsWith(match[1]) && address.endsWith(match[2]), `unexpected label: ${label}`);
        takeNamedScreenshot(`neutral-${currency}`);
        await closeSheet();
    });


Then('the issuer has three holders and one frozen line', { timeout: 5 * 60000 }, async () => {
    const { issuer } = accounts();
    state.extraHolders ||= await addTokenHolders(issuer, 2);
    const [, frozenHolder] = state.extraHolders;
    if ((await lineOf(issuer.address, frozenHolder.address)).freeze) return;
    await issueToHolder(issuer, frozenHolder, '7');
    await freezeHolder(issuer, frozenHolder);
    const frozen = await lineOf(issuer.address, frozenHolder.address);
    assert.strictEqual(frozen.freeze, true);
    assert.strictEqual(frozen.balance, '-7');
    assert.strictEqual(await holderCount(issuer), 3);
});

Then('the total opens its three holders and the frozen holder opens the existing sheet', { timeout: 180000 },
    async () => {
        const [otherHolder, frozenHolder] = state.extraHolders;
        const { holder } = accounts();
        const button = `holders-button-${CURRENCY}`;
        await until(() => has(button), 90000, 'Holders on the total');
        assert(!(await has(rowOf('holder', CURRENCY))), 'holder row is still on Home');
        await tap(button);
        await until(() => has('holder-count-3'), 90000, 'three holders in the latest account snapshot');
        for (const peer of [holder, otherHolder, frozenHolder]) {
            await until(() => has(`${peer.address}.${CURRENCY}`), 30000, 'holder in the list');
        }
        takeNamedScreenshot('issuer-list-three-holders');
        await tap('holders-balance');
        await until(async () => !(await has(`${otherHolder.address}.${CURRENCY}`, 500)), 10000, 'hide zero balances');
        await tap(rowOf('holder', CURRENCY));
        await until(() => has('holder-send-alert'), 10000, 'the issuer Send prompt');
        takeNamedScreenshot('issuer-send-to-holder');
        await tap('holder-cancel');
        await until(async () => !(await has('holder-send-alert', 500)), 10000, 'the prompt to close');
        assert(!(await has(`${otherHolder.address}.${CURRENCY}`)), 'Cancel reset the filter');
        assert(
            await openHolderSettings(`${frozenHolder.address}.${CURRENCY}`, { has, tap, until }),
            'the options of the frozen holder have no Settings',
        );
        await until(() => has('token-unfreeze-button'), 10000, 'Unfreeze on the frozen line');
        takeNamedScreenshot('issuer-frozen-holder-sheet');
        await closeSheet();
        await until(() => has(button), 15000, 'issuer Home');
        takeNamedScreenshot('issuer-home-three-holders');
    });

Then('the issuer turns off Default Ripple for this test', { timeout: 90000 }, async () => {
    await disableDefaultRipple(accounts().issuer);
});

Then('I open the issuer settings from the one-holder warning', { timeout: 120000 }, async () => {
    assert.strictEqual(await holderCount(accounts().issuer), 1);
    await until(() => has('issuer-settings-button'), 90000, 'issuer warning on Home');
    takeNamedScreenshot('default-ripple-one-holder');
    await tap('issuer-settings-button');
    await until(() => has('enable-default-ripple'), 15000, 'Default Ripple in account settings');
    takeNamedScreenshot('account-settings-enable-default-ripple');
});

Then('a payment between holders fails while both lines block transfers', { timeout: 120000 }, async () => {
    const { issuer, holder } = accounts();
    const [destination] = state.extraHolders;
    await blockTransfers(issuer, destination);
    await holderPayment(issuer, holder, destination, ['tecPATH_DRY', 'tecPATH_PARTIAL']);
});

Then('the same payment between holders succeeds', { timeout: 90000 }, async () => {
    const { issuer, holder } = accounts();
    const line = await lineOf(issuer.address, holder.address);
    assert.strictEqual(!!line.no_ripple, false);
    assert.strictEqual(line.limit, '0');
    await holderPayment(issuer, holder, state.extraHolders[0], ['tesSUCCESS']);
});
