// The ledger side of the "side of a trust line" scenarios (issue 702): one issuer, one holder, one token.
// The same trust line is a token of the holder and, for the issuer, a line to a holder of what it issues.
//
// On Xahau Testnet, like the rest of the suite (issue 658): the test issues the token itself.
const AccountLib = require('xrpl-accountlib');

const { activateAccount } = require('./fixtures');
const { FEE, newAccount, accountSequence, submitAndWait } = require('./signRequests');
const testNetwork = require('./testNetwork');

const NODE = 'wss://xahau-test.net';
const NETWORK_ID = 21338;
const CURRENCY = 'ABC';
const ISSUED = '1234.56';
const asfDefaultRipple = 8;
const tfSetNoRipple = 0x00020000;
// 1 % and 2 %
const ISSUER_TRANSFER_RATE = 1010000000;
const HOLDER_TRANSFER_RATE = 1020000000;

// each command has a time limit (issue 655)
const withLedger = (work) => testNetwork.withLedger('the Xahau Testnet node', NODE, work);

/** Sign with the key of the account, send, and wait for the validated result. */
const send = async (account, fields, accepted = ['tesSUCCESS']) => {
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
    if (!accepted.includes(result.validated)) {
        throw new Error(
            `${fields.TransactionType} of ${account.address} failed: ` +
                `${result.validated || result.preliminary || 'not validated'}`,
        );
    }
};

const limit = (peer, value) => ({ currency: CURRENCY, issuer: peer.address, value: String(value) });

/**
 * issuer   DefaultRipple, transfer fee 1 %. Its own side of the line has No Ripple: with DefaultRipple that is
 *          not the default state, so the line is one of the lines of the issuer (it shows in its token list,
 *          with the holder as the other account). The issuer owes 1234.56 ABC on it.
 * holder   holds 1234.56 ABC; transfer fee 2 % (it says nothing about ABC). Its trust line is made without
 *          tfSetNoRipple, so rippling is on at its side: the state that the token sheet warns about, with a
 *          Fix that the ledger takes.
 */
const prepareTokenLineAccounts = async () => {
    const accounts = { issuer: newAccount(), holder: newAccount() };
    const { issuer, holder } = accounts;

    // one after the other: each activation is a payment from the one funded account of the run
    for (const account of Object.values(accounts)) {
        await activateAccount(account.address);
    }

    await Promise.all([
        (async () => {
            // before the trust line: the default state of the issuer side is then "rippling on"
            await send(issuer, { TransactionType: 'AccountSet', SetFlag: asfDefaultRipple });
            await send(issuer, { TransactionType: 'AccountSet', TransferRate: ISSUER_TRANSFER_RATE });
        })(),
        send(holder, { TransactionType: 'AccountSet', TransferRate: HOLDER_TRANSFER_RATE }),
    ]);

    await send(holder, { TransactionType: 'TrustSet', LimitAmount: limit(issuer, 10000) });
    // only with a zero balance: the ledger refuses tfSetNoRipple from the side that owes
    await send(issuer, { TransactionType: 'TrustSet', LimitAmount: limit(holder, 0), Flags: tfSetNoRipple });
    await send(issuer, { TransactionType: 'Payment', Destination: holder.address, Amount: limit(issuer, ISSUED) });

    return accounts;
};

/** The line as `address` sees it (`account_lines`), or undefined when there is none. */
const lineOf = (address, peer, currency = CURRENCY) =>
    withLedger(async (request) => {
        const lines = await request({
            command: 'account_lines',
            account: address,
            peer,
            ledger_index: 'validated',
        });
        return (lines.lines || []).find((entry) => entry.currency === currency);
    });

const holderCount = issuer => withLedger(async request => {
    const { lines, marker } = await request({ command: 'account_lines', account: issuer.address,
        ledger_index: 'validated', limit: 400 });
    if (marker) throw new Error('Unexpected paginated test fixture');
    return lines.filter(line => line.currency === CURRENCY).length;
});

const prepareZeroBalanceLine = async ({ issuer, holder }, currency, ownLimit) => {
    await send(holder, {
        TransactionType: 'TrustSet',
        LimitAmount: { currency, issuer: issuer.address, value: '10000' },
    });
    await send(issuer, {
        TransactionType: 'TrustSet', Flags: tfSetNoRipple,
        LimitAmount: { currency, issuer: holder.address, value: ownLimit },
    });
};

// Each holder funds its own side of the trust line. Most lines use no issuer reserve, which is
// the case that cannot be counted from the cached Home rows alone.
const addTokenHolders = async (issuer, count) => {
    const holders = [];
    for (let i = 0; i < count; i++) {
        const holder = newAccount();
        await activateAccount(holder.address);
        await send(holder, { TransactionType: 'TrustSet', LimitAmount: limit(issuer, 10000) });
        holders.push(holder);
    }
    return holders;
};

const freezeHolder = (issuer, holder) => send(issuer, {
    TransactionType: 'TrustSet', LimitAmount: limit(holder, 0), Flags: 0x00100000,
});

const issueToHolder = (issuer, holder, amount) => send(issuer, {
    TransactionType: 'Payment', Destination: holder.address, Amount: limit(issuer, amount),
});

module.exports = {
    CURRENCY,
    ISSUED,
    disableDefaultRipple: issuer => send(issuer, { TransactionType: 'AccountSet', ClearFlag: asfDefaultRipple }),
    blockTransfers: (issuer, holder) => send(issuer, {
        TransactionType: 'TrustSet', LimitAmount: limit(holder, 0), Flags: tfSetNoRipple,
    }),
    holderPayment: (issuer, from, to, accepted) => send(from, {
        TransactionType: 'Payment', Destination: to.address, Amount: limit(issuer, 1),
        // The issuer charges 1%. Keep this cap identical in the blocked and repaired payments.
        SendMax: limit(issuer, '1.01'),
    }, accepted),
    prepareTokenLineAccounts,
    addTokenHolders, freezeHolder, issueToHolder, holderCount,
    prepareZeroBalanceLine,
    lineOf,
};
