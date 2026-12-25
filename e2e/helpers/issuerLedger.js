// The ledger side of the "issuer in the review" scenarios (issue 613): two issuers issue the same currency
// code, and the sender holds the same balance of both. A payment that spends the one token and a payment that
// spends the other differ in the issuer of SendMax only.
//
// On Xahau Testnet, like the rest of the suite (issue 658): the test issues these tokens itself, so nothing
// here needs XRPL. XRPL Testnet is only for what exists only there (Batch: ./batchLedger).
const AccountLib = require('xrpl-accountlib');

const { activateAccount } = require('./fixtures');
const { FEE, newAccount, accountSequence, submitAndWait, waitForTransaction } = require('./signRequests');
const testNetwork = require('./testNetwork');

const NODE = 'wss://xahau-test.net';
const NETWORK_ID = 21338;
const CURRENCY = 'USD';
const asfDefaultRipple = 8;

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

const token = (issuer, value) => ({ currency: CURRENCY, issuer: issuer.address, value: String(value) });

/**
 * sender       holds 110 USD of issuer A and 110 USD of issuer B
 * issuerA / B  two accounts that both issue "USD". Issuer B has a trust line to A (it takes USD of A) and an
 *              offer that sells its USD for USD of A: the cross-issuer payment needs the trust line, and the
 *              ledger may use either way.
 * destination  takes USD of issuer B only
 */
const prepareIssuerAccounts = async () => {
    const accounts = {
        sender: newAccount(),
        issuerA: newAccount(),
        issuerB: newAccount(),
        destination: newAccount(),
    };
    const { sender, issuerA, issuerB, destination } = accounts;

    // one after the other: each activation is a payment from the one funded account of the run
    for (const account of Object.values(accounts)) {
        await activateAccount(account.address);
    }

    // before the trust lines: balances of an issuer can then move between its holders
    await Promise.all(
        [issuerA, issuerB].map((issuer) => send(issuer, { TransactionType: 'AccountSet', SetFlag: asfDefaultRipple })),
    );

    await Promise.all([
        (async () => {
            await send(sender, { TransactionType: 'TrustSet', LimitAmount: token(issuerA, 1000) });
            await send(sender, { TransactionType: 'TrustSet', LimitAmount: token(issuerB, 1000) });
        })(),
        send(issuerB, { TransactionType: 'TrustSet', LimitAmount: token(issuerA, 1000) }),
        send(destination, { TransactionType: 'TrustSet', LimitAmount: token(issuerB, 1000) }),
    ]);

    await Promise.all([
        send(issuerA, { TransactionType: 'Payment', Destination: sender.address, Amount: token(issuerA, 110) }),
        (async () => {
            await send(issuerB, {
                TransactionType: 'Payment',
                Destination: sender.address,
                Amount: token(issuerB, 110),
            });
            // 1 USD of issuer B for 1 USD of issuer A
            await send(issuerB, {
                TransactionType: 'OfferCreate',
                TakerPays: token(issuerA, 500),
                TakerGets: token(issuerB, 500),
            });
        })(),
    ]);

    return accounts;
};

/** The balance of `address` in the USD of `issuer`, as the holder sees it. '0' when there is no trust line. */
const tokenBalance = (address, issuer) =>
    withLedger(async (request) => {
        const lines = await request({
            command: 'account_lines',
            account: address,
            peer: issuer,
            ledger_index: 'validated',
        });
        const line = (lines.lines || []).find((entry) => entry.currency === CURRENCY);
        return line ? String(line.balance) : '0';
    });

/** The Checks that `address` wrote and that are on the ledger now. */
const checksOf = (address) =>
    withLedger(async (request) => {
        const objects = await request({
            command: 'account_objects',
            account: address,
            type: 'check',
            ledger_index: 'validated',
        });
        return (objects.account_objects || []).filter((entry) => entry.Account === address);
    });

module.exports = {
    CURRENCY,
    token,
    prepareIssuerAccounts,
    tokenBalance,
    checksOf,
    waitForTransaction,
};
