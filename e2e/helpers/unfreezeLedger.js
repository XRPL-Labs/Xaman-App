// The ledger side of the "Unfreeze" scenarios (issue 746): one issuer that froze lines to its holders.
//
// On Xahau Testnet, like the rest of the suite (issue 658): the test issues the token itself.
const AccountLib = require('xrpl-accountlib');

const { activateAccount } = require('./fixtures');
const { FEE, newAccount, accountSequence, submitAndWait } = require('./signRequests');
const testNetwork = require('./testNetwork');

const NODE = 'wss://xahau-test.net';
const NETWORK_ID = 21338;
const CURRENCY = 'UFZ';
const ISSUED = '10';
// the limit of the first holder: a value with decimals, to see that the unfreeze does not touch it
const HOLDER_LIMIT = '1234567.891';
const ISSUER_QUALITY_IN = 990000000;
const ISSUER_QUALITY_OUT = 980000000;
const asfDefaultRipple = 8;
const asfNoFreeze = 6;
const tfSetNoRipple = 0x00020000;
const tfSetFreeze = 0x00100000;
const tfSetDeepFreeze = 0x00400000;
// the deep freeze flags of a RippleState entry, of the low and of the high account
const lsfLowDeepFreeze = 0x02000000;
const lsfHighDeepFreeze = 0x04000000;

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
 * issuer   DefaultRipple; the account that froze. Its lines:
 *            to `holder`  frozen, and its own side also has No Ripple and quality values: after the unfreeze
 *                         the line is still a line of the issuer (it stays in its token list), and the test
 *                         can see that these values did not change
 *            to `second`  frozen, and no other setting: with the unfreeze the side of the issuer is in the
 *                         default state again, and the line leaves its token list
 *            to `third`   not frozen; No Ripple on the own side, so it is in the token list of the issuer
 *            to `deep`    frozen, with a deep freeze on top, and no other setting: the ledger lifts the two
 *                         only together
 * holder   holds 10 UFZ with a limit of 1234567.891; its line is frozen by the issuer (the other side)
 * second   holds 10 UFZ
 * third    holds 10 UFZ
 * deep     holds 10 UFZ
 */
const prepareUnfreezeAccounts = async () => {
    const accounts = {
        issuer: newAccount(),
        holder: newAccount(),
        second: newAccount(),
        third: newAccount(),
        deep: newAccount(),
    };
    const { issuer, holder, second, third, deep } = accounts;

    // one after the other: each activation is a payment from the one funded account of the run
    for (const account of Object.values(accounts)) {
        await activateAccount(account.address);
    }

    // DefaultRipple first, and validated: a line that a holder makes before it gets No Ripple on the side of
    // the issuer, and that side is then not in the default state after the unfreeze
    await send(issuer, { TransactionType: 'AccountSet', SetFlag: asfDefaultRipple });

    await Promise.all([
        send(holder, { TransactionType: 'TrustSet', LimitAmount: limit(issuer, HOLDER_LIMIT), Flags: tfSetNoRipple }),
        send(second, { TransactionType: 'TrustSet', LimitAmount: limit(issuer, 1000), Flags: tfSetNoRipple }),
        send(third, { TransactionType: 'TrustSet', LimitAmount: limit(issuer, 1000), Flags: tfSetNoRipple }),
        send(deep, { TransactionType: 'TrustSet', LimitAmount: limit(issuer, 1000), Flags: tfSetNoRipple }),
    ]);

    // the settings of the issuer side, with a zero balance: the ledger refuses tfSetNoRipple from the side
    // that owes
    await send(issuer, {
        TransactionType: 'TrustSet',
        LimitAmount: limit(holder, 0),
        Flags: tfSetNoRipple,
        QualityIn: ISSUER_QUALITY_IN,
        QualityOut: ISSUER_QUALITY_OUT,
    });
    await send(issuer, { TransactionType: 'TrustSet', LimitAmount: limit(third, 0), Flags: tfSetNoRipple });

    for (const to of [holder, second, third, deep]) {
        await send(issuer, { TransactionType: 'Payment', Destination: to.address, Amount: limit(issuer, ISSUED) });
    }

    await send(issuer, { TransactionType: 'TrustSet', LimitAmount: limit(holder, 0), Flags: tfSetFreeze });
    await send(issuer, { TransactionType: 'TrustSet', LimitAmount: limit(second, 0), Flags: tfSetFreeze });
    await send(issuer, {
        TransactionType: 'TrustSet',
        LimitAmount: limit(deep, 0),
        // eslint-disable-next-line no-bitwise
        Flags: tfSetFreeze | tfSetDeepFreeze,
    });

    return accounts;
};

/**
 * `account` freezes its own side of its line to `peer`, with a deep freeze on top when `deep`. The limit is
 * the limit that the account has (a TrustSet always says a limit).
 */
const freezeOwnSide = (account, peer, ownLimit, deep = false) =>
    send(account, {
        TransactionType: 'TrustSet',
        LimitAmount: limit(peer, ownLimit),
        // eslint-disable-next-line no-bitwise
        Flags: deep ? tfSetFreeze | tfSetDeepFreeze : tfSetFreeze,
    });

/**
 * `account` gives up the freeze for good ("No Freeze"; the ledger takes this only with the master key, and
 * there is no way back). Answers the flags of the account as the validated ledger has them after it.
 */
const setNoFreeze = async (account) => {
    await send(account, { TransactionType: 'AccountSet', SetFlag: asfNoFreeze });
    return withLedger(async (request) => {
        const info = await request({ command: 'account_info', account: account.address, ledger_index: 'validated' });
        return info.account_flags || {};
    });
};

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

/** True when `address` has a deep freeze on its line to `peer` (its own side of the ledger entry). */
const hasOwnDeepFreeze = (address, peer) =>
    withLedger(async (request) => {
        const entry = await request({
            command: 'ledger_entry',
            ripple_state: { accounts: [address, peer], currency: CURRENCY },
            ledger_index: 'validated',
        });
        if (!entry.node) {
            throw new Error(`no ledger entry of the line ${address} / ${peer}: ${entry.error || 'no node'}`);
        }
        const own = entry.node.HighLimit.issuer === address ? lsfHighDeepFreeze : lsfLowDeepFreeze;
        // eslint-disable-next-line no-bitwise
        return (entry.node.Flags & own) !== 0;
    });

/** True when the line of the two accounts has a deep freeze of one of them (the ledger entry itself). */
const hasDeepFreeze = (address, peer) =>
    withLedger(async (request) => {
        const entry = await request({
            command: 'ledger_entry',
            ripple_state: { accounts: [address, peer], currency: CURRENCY },
            ledger_index: 'validated',
        });
        if (!entry.node) {
            throw new Error(`no ledger entry of the line ${address} / ${peer}: ${entry.error || 'no node'}`);
        }
        // eslint-disable-next-line no-bitwise
        return (entry.node.Flags & (lsfLowDeepFreeze | lsfHighDeepFreeze)) !== 0;
    });

module.exports = {
    CURRENCY,
    ISSUED,
    HOLDER_LIMIT,
    ISSUER_QUALITY_IN,
    ISSUER_QUALITY_OUT,
    prepareUnfreezeAccounts,
    freezeOwnSide,
    setNoFreeze,
    lineOf,
    hasDeepFreeze,
    hasOwnDeepFreeze,
};
