// Multi sign: which account the review signs as ("Sign as"), and what the ledger says about the result.
// The sign requests are real payloads of the Xaman platform API, see ../helpers/signRequests.
const assert = require('assert');
const { execFileSync } = require('child_process');
const { Given, Then } = require('@cucumber/cucumber');
const AccountLib = require('xrpl-accountlib');
const { element, by, waitFor, device } = require('detox');

const { androidSerial } = require('../helpers/androidSerial');
const {
    clickByTestId,
    waitUntilAndroidTestId,
    androidHasTestId,
    androidSwipeTestId,
    unlockAndroidPasscodeWhenItShows,
} = require('../helpers/tapById');
const {
    FEE,
    NETWORK_ID,
    apiCredentials,
    createSignRequest,
    readSignedRequest,
    newAccount,
    accountSequence,
    submitAndWait,
    combineSignatures,
    waitForTransaction,
    setUpSignersAndRegularKey,
} = require('../helpers/signRequests');

// the account steps keep the account they work with on their module object (address, seed)
const accountSteps = require('./account');

const isAndroid = () => device.getPlatform() === 'android';
const sleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });
// the account id of an address as hex: its order is the order of `Signers` on the ledger
const idOf = (address) =>
    Buffer.from(AccountLib.libraries.rippleAddressCodec.decodeAccountID(address)).toString('hex');

const state = {
    accounts: {}, // name -> { seed, address, publicKey }
    request: undefined, // { uuid, url, multisign }
    signed: undefined, // { blob, txid, dispatchedResult, multisignAccount, json }
    kept: [], // multi signed copies of one transaction, to combine
    outside: [], // signer accounts that are not in the app (issue 617)
};

const account = (name) => {
    const found = state.accounts[name];
    if (!found) {
        throw new Error(`no multi sign account ${name} was prepared`);
    }
    return found;
};
const accountsOf = (names) => names.split(',').map((name) => account(name.trim()));
const nameOf = (value) =>
    Object.keys(state.accounts).find(
        (name) => state.accounts[name].address === value || state.accounts[name].publicKey === value,
    ) || value;

const waitForId = async (testId, timeoutMs = 15000) => {
    if (isAndroid()) {
        await waitUntilAndroidTestId(testId, timeoutMs);
        return;
    }
    await waitFor(element(by.id(testId))).toExist().withTimeout(timeoutMs);
};

const hasId = async (testId, timeoutMs = 2500) => {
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

// A row of the account list of the review: scroll the list until the row is on screen.
const bringAccountRowOnScreen = async (address) => {
    const rowId = `select-account-${address}`;
    if (isAndroid()) {
        // the hierarchy dump only has what is on screen
        for (let i = 0; i < 12; i += 1) {
            if (await androidHasTestId(rowId)) {
                return rowId;
            }
            await androidSwipeTestId('select-account-list', 'up');
            await sleep(500);
        }
        throw new Error(`account ${nameOf(address)} is not in the account list of the review`);
    }
    await waitFor(element(by.id(rowId))).toExist().withTimeout(5000);
    await waitFor(element(by.id(rowId)))
        .toBeVisible(80)
        .whileElement(by.id('select-account-list'))
        .scroll(120, 'down');
    return rowId;
};

/* Preparation ==================================================================== */
Given('sign requests can be created through the Xaman API', async () => {
    if (!apiCredentials()) {
        // no key file (see e2e/helpers/signRequests.js): these scenarios can not run
        return 'skipped';
    }
    return undefined;
});

Then('I prepare the multi sign accounts {string}', async (names) => {
    names.split(',').forEach((name) => {
        state.accounts[name.trim()] = newAccount();
    });
});

// hands the account to the account import steps ("I enter my seed in the input", "I read my account address")
Then('I use the multi sign account {string}', async (name) => {
    const { seed, address } = account(name);
    accountSteps.seed = seed;
    accountSteps.address = address;
    accountSteps.mnemonic = undefined;
});

Then(
    'I give account {string} the signers {string} and the regular key {string} on the ledger',
    { timeout: 6 * 60 * 1000 },
    async (name, signers, regularKey) => {
        await setUpSignersAndRegularKey(account(name), accountsOf(signers), account(regularKey));
    },
);

Then(
    'I give account {string} the signers {string} on the ledger',
    { timeout: 6 * 60 * 1000 },
    async (name, signers) => {
        await setUpSignersAndRegularKey(account(name), accountsOf(signers));
    },
);

Then(
    'I give account {string} the signers {string} with quorum {int} on the ledger',
    { timeout: 6 * 60 * 1000 },
    async (name, signers, quorum) => {
        await setUpSignersAndRegularKey(account(name), accountsOf(signers), undefined, quorum);
    },
);

/* Sign requests ==================================================================== */
// A multi sign request: Account, Sequence and Fee are fixed by the requester, nothing is submitted by the app.
const createMultiSignRequest = async (name, signers) => {
    const from = account(name);
    state.signed = undefined;
    state.request = {
        multisign: true,
        ...(await createSignRequest(
            {
                TransactionType: 'AccountSet',
                Account: from.address,
                // an account that is not on the ledger: the request is only opened, never signed
                Sequence: await accountSequence(from.address).catch(() => 1),
                Fee: FEE,
            },
            {
                multisign: true,
                submit: false,
                ...(signers ? { signers: signers.map((signer) => signer.address) } : {}),
            },
        )),
    };
};

Then(
    'I create a multi sign request for account {string} with forced signers {string}',
    { timeout: 60 * 1000 },
    async (name, signers) => createMultiSignRequest(name, accountsOf(signers)),
);

Then(
    'I create a multi sign request for account {string} without forced signers',
    { timeout: 60 * 1000 },
    async (name) => createMultiSignRequest(name, undefined),
);

/* Signers that signed before (issue 704) ==================================================================== */
// Other names for accounts: the signers of an account in the order that the ledger needs for `Signers` (the
// number of the account id, low to high). Which account is the lowest differs per run.
Then('I name the signers {string} in the order of the ledger {string}', async (signers, names) => {
    const ordered = accountsOf(signers).sort((left, right) => (idOf(left.address) < idOf(right.address) ? -1 : 1));
    names.split(',').forEach((name, index) => {
        state.accounts[name.trim()] = ordered[index];
    });
});

// A request for one signer that has the signatures of other signers already. Those signatures are made here,
// with the keys of the run, over the transaction of the request.
Then(
    'I create a multi sign request for account {string} with forced signers {string} and the signatures of {string}',
    { timeout: 60 * 1000 },
    async (name, signers, others) => {
        const from = account(name);
        const transaction = {
            TransactionType: 'AccountSet',
            Account: from.address,
            Sequence: await accountSequence(from.address),
            Fee: FEE,
            NetworkID: NETWORK_ID,
            SigningPubKey: '',
        };
        const Signers = accountsOf(others).map(
            (signer) =>
                AccountLib.binary.decode(
                    AccountLib.sign(transaction, AccountLib.derive.familySeed(signer.seed).signAs(signer.address))
                        .signedTransaction,
                ).Signers[0],
        );
        state.signed = undefined;
        state.request = {
            multisign: true,
            ...(await createSignRequest(
                { ...transaction, Signers },
                { multisign: true, submit: false, signers: accountsOf(signers).map((signer) => signer.address) },
            )),
        };
    },
);

// The same transaction for the next signer: the request has the signatures of the signers before.
Then(
    'I create a multi sign request for the signed transaction with forced signers {string}',
    { timeout: 60 * 1000 },
    async (signers) => {
        const { json } = state.signed;
        assert.ok((json.Signers || []).length > 0, 'the signed transaction has no signature of a signer');
        state.signed = undefined;
        state.request = {
            multisign: true,
            ...(await createSignRequest(
                { ...json, SigningPubKey: '' },
                { multisign: true, submit: false, signers: accountsOf(signers).map((signer) => signer.address) },
            )),
        };
    },
);

// A normal request: the app sets the Sequence, signs and submits.
Then(
    'I create a sign request for account {string} with forced signers {string}',
    { timeout: 60 * 1000 },
    async (name, signers) => {
        state.signed = undefined;
        state.request = {
            multisign: false,
            ...(await createSignRequest(
                { TransactionType: 'AccountSet', Account: account(name).address, Fee: FEE },
                { submit: true, signers: accountsOf(signers).map((signer) => signer.address) },
            )),
        };
    },
);

Then('I open the sign request', async () => {
    const { url } = state.request;
    if (isAndroid()) {
        execFileSync(
            'adb',
            ['-s', androidSerial(), 'shell', 'am', 'start', '-W', '-a', 'android.intent.action.VIEW', '-d', url,
                'com.xrpllabs.xumm'],
            { timeout: 10000 },
        );
        // The intent brings the app to the front again: more than the auto lock time after the last
        // unlock that locks it a moment later, with the review behind the lock screen.
        await unlockAndroidPasscodeWhenItShows();
        return;
    }
    await device.openURL({ url });
});

/* The review: "Sign as" ==================================================================== */
Given('the review should sign as account {string}', { timeout: 60 * 1000 }, async (name) => {
    await waitForId('account-picker', 30000);
    await waitForId(`account-picker-selected-${account(name).address}`, 10000);
});

Given('the review should not sign as account {string}', { timeout: 60 * 1000 }, async (name) => {
    await waitForId('account-picker', 30000);
    assert.equal(
        await hasId(`account-picker-selected-${account(name).address}`, 1500),
        false,
        `the review starts with account ${name}`,
    );
});

// The signers that signed already (the `Signers` of the request): the review has a row with the account of
// each one (issue 733). The rows are near the end of the review.
Given('the review should show the signers {string}', { timeout: 2 * 60 * 1000 }, async (signers) => {
    for (const signer of accountsOf(signers)) {
        const rowId = `recipient-${signer.address}`;
        assert.equal(await hasId(rowId, 8000), true, `the review has no row for signer ${nameOf(signer.address)}`);
    }
    assert.equal(await hasId('recipient-undefined', 500), false, 'the review has a signer row without an account');
});

// with one account to sign with there is nothing to pick: the account list does not open
Given('the review should offer no other account', async () => {
    await clickByTestId('account-picker');
    assert.equal(await hasId('select-account-list', 2500), false, 'the review offers more than one account');
});

Then('I open the account list of the review', async () => {
    await clickByTestId('account-picker');
    await waitForId('select-account-list', 10000);
});

Given('the account list should offer account {string}', { timeout: 60 * 1000 }, async (name) => {
    await bringAccountRowOnScreen(account(name).address);
});

// only for a short list (forced signers): every row is on screen
Given('the account list should not offer account {string}', async (name) => {
    assert.equal(
        await hasId(`select-account-${account(name).address}`, 1500),
        false,
        `account ${name} is offered in the account list of the review`,
    );
});

Then('I pick account {string} in the account list', { timeout: 90 * 1000 }, async (name) => {
    const { address } = account(name);
    await clickByTestId(await bringAccountRowOnScreen(address));
    await waitForId(`account-picker-selected-${address}`, 10000);
});

// nobody in the app can sign the request: the review stops and says who can
Given('the review should say that none of my accounts can sign', { timeout: 60 * 1000 }, async () => {
    await waitForId('preflight-error-view', 30000);
    await waitForId('preflight-multi-sign-signers', 10000);
});

/* Many signers outside the app (issue 617) ==================================================================== */
// accounts that are not in the app and not on the ledger: only their addresses are used
Then('I prepare {int} signer accounts outside the app', async (count) => {
    state.outside = Array.from({ length: count }, () => newAccount());
});

// The forced signers are the transaction Account (in the app, it can not sign for itself) and the accounts
// outside the app: nobody in the app can sign, and the review names the accounts outside the app.
Then(
    'I create a multi sign request for account {string} with itself and the signers outside the app as forced signers',
    { timeout: 60 * 1000 },
    async (name) => createMultiSignRequest(name, [account(name), ...state.outside]),
);

// on screen: iOS at least 75 % visible; Android in the hierarchy dump (it only has what the user can see)
const isOnScreen = async (testId, timeoutMs = 10000) => {
    if (isAndroid()) {
        return hasId(testId, timeoutMs);
    }
    try {
        await waitFor(element(by.id(testId))).toBeVisible().withTimeout(timeoutMs);
        return true;
    } catch (e) {
        return false;
    }
};

const assertOnScreen = async (what, testId) => {
    assert.equal(await isOnScreen(testId), true, `${what} is not on screen`);
};

Given('the add account button and the first signer outside the app should be on screen', async () => {
    await assertOnScreen('the first signer outside the app', `recipient-${state.outside[0].address}`);
    await assertOnScreen('the add account button', 'preflight-add-account');
});

Then('I scroll the account list of the stopped review to the end', { timeout: 5 * 60 * 1000 }, async () => {
    const last = `recipient-${state.outside[state.outside.length - 1].address}`;
    if (isAndroid()) {
        for (let i = 0; i < 80 && !(await androidHasTestId(last)); i += 1) {
            await androidSwipeTestId('preflight-accounts-list', 'up');
            await sleep(500);
        }
        return;
    }
    // Start the scroll in the middle of the list. The default start point is near the bottom edge, under the
    // fade that shows there are more accounts: on a small screen (iPhone SE) Detox then says that the view is
    // not visible at that point and does not scroll. (A finger scrolls from any point: the fade takes no touch.)
    await element(by.id('preflight-accounts-list')).scrollTo('bottom', NaN, 0.5);
});

Given('the last signer outside the app and the add account button should be on screen', async () => {
    const last = state.outside[state.outside.length - 1];
    await assertOnScreen('the last signer outside the app', `recipient-${last.address}`);
    await assertOnScreen('the add account button', 'preflight-add-account');
});

// Close asks "Close or Decline" for a request of an application: decline it, so nothing stays open.
// On Android the sheet can be gone again before it is tapped (seen in the first run): then Close once more.
Then('I close the stopped review and decline the request', { timeout: 90 * 1000 }, async () => {
    const started = Date.now();
    const deadline = started + 60000;
    // what happened when, in the run log: shows whether the sheet came up after one Close
    const note = (text) => {
        // eslint-disable-next-line no-console
        console.error(`[multisign] +${Date.now() - started} ms ${text}`);
    };
    while (Date.now() < deadline) {
        if (await hasId('request-decline-decline-button', 4000)) {
            note('the Close or Decline sheet is up: Decline');
            await clickByTestId('request-decline-decline-button');
            await sleep(1500);
        } else if (await hasId('preflight-error-view', 1000)) {
            note('the stopped review is up without the sheet: Close');
            await clickByTestId('close-button');
        } else {
            note('the review is gone');
            return;
        }
    }
    throw new Error('the stopped review did not close');
});

/* The vault overlay: "Sign with" ==================================================================== */
// the selected account has a regular key in the app: the user picks which key signs
Then('I pick the regular key {string} to sign with', async (name) => {
    const rowId = `signer-delegate-${account(name).address}`;
    await waitForId(rowId, 15000);
    await clickByTestId(rowId);
    await clickByTestId('sign-button');
});

/* The result ==================================================================== */
Given(
    'the sign request should be multi signed as account {string} with the key of account {string}',
    { timeout: 90 * 1000 },
    async (signer, key) => {
        state.signed = await readSignedRequest(state.request.uuid);
        const { json } = state.signed;

        assert.equal(json.SigningPubKey, '', 'a multi signed transaction has no SigningPubKey of its own');
        assert.equal((json.Signers || []).length, 1, 'one Signer is expected');
        const { Signer } = json.Signers[0];
        assert.equal(nameOf(Signer.Account), signer, 'Signer.Account');
        assert.equal(nameOf(Signer.SigningPubKey), key, 'Signer.SigningPubKey');
        // what the app told the backend about the signer
        assert.equal(nameOf(state.signed.multisignAccount), signer, 'the signer account the app reported');
    },
);

// The request had the signatures of the signers before: the result has them and the signature of this signer,
// every account one time, in the order that the ledger needs (the number of the account id), each one valid.
Given(
    'the sign request should have the signatures of accounts {string}, the last one of account {string}',
    { timeout: 90 * 1000 },
    async (signers, last) => {
        state.signed = await readSignedRequest(state.request.uuid);
        const { json } = state.signed;
        const expected = accountsOf(signers)
            .map((signer) => signer.address)
            .sort((left, right) => (idOf(left) < idOf(right) ? -1 : 1));

        assert.equal(json.SigningPubKey, '', 'a multi signed transaction has no SigningPubKey of its own');
        assert.deepEqual(
            (json.Signers || []).map(({ Signer }) => nameOf(Signer.Account)),
            expected.map(nameOf),
            'the signers: every account one time, in the order of the ledger',
        );
        json.Signers.forEach(({ Signer }) => {
            const data = AccountLib.binary.encodeForMultisigning(json, Signer.Account);
            assert.equal(
                AccountLib.utils.verifySignature(data, Signer.TxnSignature, Signer.SigningPubKey),
                true,
                `the signature of ${nameOf(Signer.Account)}`,
            );
        });
        // what the app told the backend about the signer
        assert.equal(state.signed.multisignAccount, account(last).address, 'the signer account the app reported');
    },
);

/* Several signers for one transaction ==================================================================== */
Then('I start collecting signatures', async () => {
    state.kept = [];
});

Then('I keep the signed transaction', async () => {
    state.kept.push(state.signed.blob);
});

Given('the ledger should refuse one kept signature alone, below the quorum', { timeout: 2 * 60 * 1000 }, async () => {
    const result = await submitAndWait(state.kept[0]);
    assert.equal(result.validated, undefined, 'one signature alone is in a validated ledger');
    assert.equal(result.preliminary, 'tefBAD_QUORUM');
});

Given('the ledger should accept the kept signatures combined', { timeout: 3 * 60 * 1000 }, async () => {
    assert.ok(state.kept.length > 1, 'more than one signature is needed');
    const result = await submitAndWait(combineSignatures(state.kept));
    assert.equal(result.validated, 'tesSUCCESS', `the ledger said: ${result.validated || result.preliminary}`);
});

Given(
    'the sign request should have a normal signature for account {string} with the key of account {string}',
    { timeout: 90 * 1000 },
    async (name, key) => {
        state.signed = await readSignedRequest(state.request.uuid);
        const { json } = state.signed;

        assert.equal(json.Signers, undefined, 'no Signers are expected');
        assert.equal(nameOf(json.Account), name, 'Account');
        assert.equal(nameOf(json.SigningPubKey), key, 'SigningPubKey');
    },
);

// A multi signed request is not submitted by the app: submit it here. A normal request was submitted by the app.
Given('the ledger should accept the signed transaction', { timeout: 3 * 60 * 1000 }, async () => {
    const { blob, txid } = state.signed;
    if (state.request.multisign) {
        const result = await submitAndWait(blob);
        // the hash in the run log: the record of what the test network took (or did not take)
        // eslint-disable-next-line no-console
        console.error(`[multisign] ledger: ${result.hash} ${result.validated || result.preliminary}`);
        assert.equal(result.validated, 'tesSUCCESS', `the ledger said: ${result.validated || result.preliminary}`);
        return;
    }
    assert.equal(await waitForTransaction(txid), 'tesSUCCESS', 'the transaction the app submitted');
});
