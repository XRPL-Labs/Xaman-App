// The ledger side of the "frozen token" scenarios (issue 718): one issuer, two holders of its token. The
// issuer freezes the line of the first holder in the middle of the feature.
//
// On Xahau Testnet, like the rest of the suite (issue 658): the test issues the token itself.
const AccountLib = require('xrpl-accountlib');

const { activateAccount } = require('./fixtures');
const { FEE, newAccount, accountSequence, submitAndWait } = require('./signRequests');
const testNetwork = require('./testNetwork');

const NODE = 'wss://xahau-test.net';
const NETWORK_ID = 21338;
const CURRENCY = 'FRZ';
const ISSUED = '10';
const asfDefaultRipple = 8;
const tfSetNoRipple = 0x00020000;
const tfSetFreeze = 0x00100000;
const tfClearFreeze = 0x00200000;
const tfSetDeepFreeze = 0x00400000;
const tfClearDeepFreeze = 0x00800000;
const asfGlobalFreeze = 7;

// each command has a time limit (issue 655)
const withLedger = (work) => testNetwork.withLedger('the Xahau Testnet node', NODE, work);

/** Sign with the key of the account, send, and wait for the validated result. */
const send = async (account, fields) => {
    const signed = AccountLib.sign(
        {
            Account: account.address,
            NetworkID: NETWORK_ID,
            Fee: FEE,
            Sequence: await accountSequence(account.address),
            ...fields,
        },
        AccountLib.derive.familySeed(account.seed),
    );
    const result = await submitAndWait(signed.signedTransaction);
    if (result.validated !== 'tesSUCCESS') {
        throw new Error(
            `${fields.TransactionType} of ${account.address} failed: ` +
                `${result.validated || result.preliminary || 'not validated'}`,
        );
    }
};

const limit = (peer, value) => ({ currency: CURRENCY, issuer: peer.address, value: String(value) });

/**
 * issuer   DefaultRipple (so its token can go from one holder to the other), no transfer fee
 * holder   holds 10 FRZ; the account in the app
 * other    a second holder, with a trust line and no balance: the destination of the payments
 */
const prepareFrozenLineAccounts = async () => {
    const accounts = { issuer: newAccount(), holder: newAccount(), other: newAccount() };
    const { issuer, holder, other } = accounts;

    // one after the other: each activation is a payment from the one funded account of the run
    for (const account of Object.values(accounts)) {
        await activateAccount(account.address);
    }

    // before the trust lines: balances of the issuer can then move between its holders
    await send(issuer, { TransactionType: 'AccountSet', SetFlag: asfDefaultRipple });
    await Promise.all(
        [holder, other].map((account) =>
            send(account, { TransactionType: 'TrustSet', LimitAmount: limit(issuer, 1000), Flags: tfSetNoRipple }),
        ),
    );
    await send(issuer, { TransactionType: 'Payment', Destination: holder.address, Amount: limit(issuer, ISSUED) });

    return accounts;
};

/** The issuer freezes its line to `holder`. */
const freezeLine = (issuer, holder) =>
    send(issuer, { TransactionType: 'TrustSet', LimitAmount: limit(holder, 0), Flags: tfSetFreeze });

const setDeepFreeze = (issuer, holder, enabled) =>
    send(issuer, { TransactionType: 'TrustSet', LimitAmount: limit(holder, 0),
        Flags: enabled ? tfSetFreeze + tfSetDeepFreeze : tfClearFreeze + tfClearDeepFreeze });
const clearFreeze = (issuer, holder) =>
    send(issuer, { TransactionType: 'TrustSet', LimitAmount: limit(holder, 0), Flags: tfClearFreeze });
const setGlobalFreeze = (issuer) => send(issuer, { TransactionType: 'AccountSet', SetFlag: asfGlobalFreeze });

/** The line as `address` sees it (`account_lines`), or undefined when there is none. */
const lineOf = (address, peer) =>
    withLedger(async (request) => {
        const lines = await request({
            command: 'account_lines',
            account: address,
            peer,
            ledger_index: 'validated',
        });
        return (lines.lines || []).find((entry) => entry.currency === CURRENCY);
    });

module.exports = {
    CURRENCY,
    ISSUED,
    prepareFrozenLineAccounts,
    freezeLine,
    clearFreeze,
    setDeepFreeze,
    setGlobalFreeze,
    lineOf,
};
